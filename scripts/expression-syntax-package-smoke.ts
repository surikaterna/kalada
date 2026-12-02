import { spawnSync } from "node:child_process";
import { cp, lstat, mkdtemp, readdir, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { basename, join, resolve } from "node:path";
import { assertPackedDependencies, assertPackedVersion } from "./packed-release-contract.js";
import { plannedVersion, readReleasePlan } from "./read-release-plan.js";
import { copyChangesetReleaseWorkspace, hasPendingReleases } from "./smoke-release-workspace.js";

interface PackResult {
  readonly filename: string;
  readonly files: readonly { readonly path: string }[];
}

const root = resolve(import.meta.dirname, "..");
const fixtures = resolve(root, "tests/consumers/expression-syntax");
const names = ["core", "expression-syntax"] as const;
const browserOnly = process.argv.includes("--browser-only");

function run(command: string[], cwd: string): string {
  const [executable, ...args] = command;
  if (!executable) throw new Error("A command is required");
  const result = spawnSync(executable, args, {
    cwd,
    encoding: "utf8",
    env: process.env,
    stdio: ["ignore", "pipe", "pipe"],
  });
  if (result.error) throw result.error;
  if (result.status !== 0) {
    throw new Error(`${command.join(" ")} failed:\n${result.stdout}${result.stderr}`);
  }
  return result.stdout;
}

async function prepareRelease(directory: string): Promise<Map<string, string>> {
  await copyChangesetReleaseWorkspace(root, directory);
  const plan = await readReleasePlan(directory);
  const versions = new Map<string, string>();
  for (const name of names)
    versions.set(`@kalada/${name}`, await plannedVersion(directory, name, plan));
  if (await hasPendingReleases(directory))
    run([resolve(root, "node_modules/.bin/changeset"), "version"], directory);
  return versions;
}

function pack(directory: string, packageDirectory: string): PackResult {
  const output = run(
    ["npm", "pack", "--json", packageDirectory, "--pack-destination", directory],
    root,
  );
  const [result] = JSON.parse(output) as PackResult[];
  if (!result) throw new Error(`npm pack returned no artifact for ${packageDirectory}`);
  return result;
}

function assertManifest(archive: string, name: string, versions: Map<string, string>): void {
  const manifest = JSON.parse(run(["tar", "-xOf", archive, "package/package.json"], root));
  if (manifest.name !== name) throw new Error(`Unexpected packed identity: ${manifest.name}`);
  assertPackedVersion(name, manifest.version, versions.get(name) ?? "");
  assertPackedDependencies(name, manifest.dependencies, versions);
  if (name !== "@kalada/expression-syntax") return;
  const expected = {
    ".": {
      import: { types: "./dist/index.d.ts", default: "./dist/index.js" },
      require: { types: "./dist/index.d.cts", default: "./dist/index.cjs" },
    },
    "./package.json": "./package.json",
  };
  if (
    manifest.sideEffects !== false ||
    JSON.stringify(manifest.exports) !== JSON.stringify(expected)
  )
    throw new Error("Packed expression-syntax entry points or side-effects metadata drifted");
  if (manifest.optionalDependencies || manifest.peerDependencies || manifest.bundledDependencies)
    throw new Error("Packed expression-syntax has unintended additional dependencies");
}

function assertFiles(result: PackResult): void {
  const paths = result.files.map(({ path }) => path);
  for (const required of [
    "README.md",
    "dist/index.js",
    "dist/index.cjs",
    "dist/index.d.ts",
    "dist/index.d.cts",
    "package.json",
  ]) {
    if (!paths.includes(required)) throw new Error(`Packed syntax is missing ${required}`);
  }
  if (
    paths.some(
      (path) =>
        !/^(?:README\.md|CHANGELOG\.md|LICENSE|package\.json|dist\/index\.(?:js|cjs|d\.ts|d\.cts)(?:\.map)?)$/u.test(
          path,
        ),
    )
  )
    throw new Error(`Packed expression-syntax exposes internals: ${paths.join(", ")}`);
}

function assertRuntime(archive: string): void {
  for (const file of ["dist/index.js", "dist/index.cjs"]) {
    const text = run(["tar", "-xOf", archive, `package/${file}`], root);
    for (const pattern of [
      /["']node:/u,
      /\bprocess\s*\./u,
      /\bBuffer\b/u,
      /\beval\s*\(/u,
      /\bFunction\s*\(/u,
    ]) {
      if (pattern.test(text)) throw new Error(`${file} contains a forbidden runtime hook`);
    }
  }
}

async function createConsumer(directory: string): Promise<void> {
  await writeFile(
    join(directory, "package.json"),
    JSON.stringify({ name: "expression-syntax-smoke", private: true, type: "module" }),
  );
}

function runTypes(directory: string): void {
  for (const file of ["types.mts", "types.cts"]) {
    run(
      [
        resolve(root, "node_modules/.bin/tsc"),
        "--strict",
        "--noEmit",
        "--lib",
        "ES2024",
        "--target",
        "ES2022",
        "--module",
        "NodeNext",
        "--moduleResolution",
        "NodeNext",
        file,
      ],
      directory,
    );
  }
}

async function runBrowser(directory: string): Promise<void> {
  run(
    [
      "bun",
      "build",
      "browser.mjs",
      "--target=browser",
      "--reject-unresolved",
      "--metafile=browser-meta.json",
      "--outfile=browser.js",
    ],
    directory,
  );
  await assertBrowserGraph(directory);
  const bundle = await readFile(join(directory, "browser.js"), "utf8");
  for (const pattern of [
    /["']node:/u,
    /\bprocess\s*\./u,
    /\bBuffer\b/u,
    /\brequire\s*\(/u,
    /\bmodule\s*\./u,
  ]) {
    if (pattern.test(bundle)) throw new Error("Browser bundle contains a Node runtime hook");
  }
  run(["node", "browser-runner.cjs"], directory);
}

async function assertBrowserGraph(directory: string): Promise<void> {
  const meta = JSON.parse(await readFile(join(directory, "browser-meta.json"), "utf8"));
  const inputs = Object.keys(meta.inputs).sort();
  const expected = [
    "browser.mjs",
    "node_modules/@kalada/core/dist/index.cjs",
    "node_modules/@kalada/core/dist/index.js",
    "node_modules/@kalada/expression-syntax/dist/index.js",
  ].sort();
  if (JSON.stringify(inputs) !== JSON.stringify(expected) || Object.keys(meta.outputs).length !== 1)
    throw new Error(`Unexpected browser input/output graph: ${inputs.join(", ")}`);
  for (const { imports } of Object.values(meta.inputs) as { imports: { external?: boolean }[] }[]) {
    if (imports.some(({ external }) => external)) throw new Error("External browser dependency");
  }
}

async function assertInstalledGraph(directory: string): Promise<void> {
  const installs = run(["npm", "ls", "--all", "--parseable"], directory).trim().split("\n");
  const lock = JSON.parse(await readFile(join(directory, "package-lock.json"), "utf8"));
  const expected = names.map((name) => `node_modules/@kalada/${name}`);
  const physicalPaths = expected.map((path) => join(directory, path));
  if (JSON.stringify(installs.sort()) !== JSON.stringify([directory, ...physicalPaths]))
    throw new Error(`Unexpected npm installation paths: ${installs.join(", ")}`);
  const actual = Object.keys(lock.packages).filter(Boolean).sort();
  if (JSON.stringify(actual) !== JSON.stringify(expected))
    throw new Error(`Unexpected installed dependency graph: ${actual.join(", ")}`);
  const installed = (await readdir(join(directory, "node_modules/@kalada"))).sort();
  if (JSON.stringify(installed) !== JSON.stringify(names))
    throw new Error(`Unexpected physical @kalada packages: ${installed.join(", ")}`);
  for (const path of expected) {
    if (!(await lstat(join(directory, path))).isDirectory() || lock.packages[path].link)
      throw new Error(`Expected a physical tarball install: ${path}`);
  }
}

async function artifacts(directory: string): Promise<string[]> {
  const release = join(directory, "release");
  const versions = await prepareRelease(release);
  return names.map((name) => {
    const result = pack(directory, join(release, "packages", name));
    const archive = join(directory, result.filename);
    assertManifest(archive, `@kalada/${name}`, versions);
    if (name === "expression-syntax") {
      assertFiles(result);
      assertRuntime(archive);
    }
    return archive;
  });
}

async function main(): Promise<void> {
  const directory = await mkdtemp(join(tmpdir(), "kalada-expression-syntax-smoke-"));
  try {
    const archives = await artifacts(directory);
    const consumer = join(directory, "consumer");
    await cp(fixtures, consumer, { recursive: true });
    await createConsumer(consumer);
    run(["npm", "install", "--ignore-scripts", "--no-audit", "--no-fund", ...archives], consumer);
    await assertInstalledGraph(consumer);
    if (browserOnly) await runBrowser(consumer);
    else {
      run(["node", "esm.mjs"], consumer);
      run(["node", "cjs.cjs"], consumer);
      runTypes(consumer);
    }
    console.log(
      `Packed expression-syntax smoke passed: ${archives.map((archive) => basename(archive)).join(", ")}`,
    );
  } finally {
    await rm(directory, { recursive: true, force: true });
  }
}

await main();
