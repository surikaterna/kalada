import { spawnSync } from "node:child_process";
import { copyFile, cp, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { basename, join, resolve } from "node:path";
import { assertExpressionSyntaxDependency } from "./expression-release-contract.js";
import { plannedVersion, readReleasePlan } from "./read-release-plan.js";
import { copyChangesetReleaseWorkspace, hasPendingReleases } from "./smoke-release-workspace.js";

interface PackResult {
  readonly filename: string;
  readonly files: readonly { readonly path: string }[];
}

const root = resolve(import.meta.dirname, "..");
const fixtures = resolve(root, "tests/consumers/syntax");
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

async function createReleasePlan(directory: string): Promise<string> {
  await copyChangesetReleaseWorkspace(root, directory);
  const plan = await readReleasePlan(directory);
  const expectedSyntax = await plannedVersion(directory, "syntax", plan);
  const expectedCanonical = await plannedVersion(directory, "expression-syntax", plan);
  const expectedHost = await plannedVersion(directory, "host", plan);
  if (await hasPendingReleases(directory))
    run([resolve(root, "node_modules/.bin/changeset"), "version"], directory);
  const syntax = JSON.parse(
    await readFile(join(directory, "packages/syntax/package.json"), "utf8"),
  );
  const core = JSON.parse(await readFile(join(directory, "packages/core/package.json"), "utf8"));
  const host = JSON.parse(await readFile(join(directory, "packages/host/package.json"), "utf8"));
  if (
    syntax.version !== expectedSyntax ||
    core.version !== "0.6.0" ||
    host.version !== expectedHost
  ) {
    throw new Error(
      `Unexpected release versions: syntax ${syntax.version}, core ${core.version}, host ${host.version}`,
    );
  }
  assertExpressionSyntaxDependency(syntax.dependencies, expectedCanonical);
  assertExpressionSyntaxDependency(host.dependencies, expectedCanonical);
  if (host.dependencies["@kalada/core"] !== "^0.6.0")
    throw new Error("Host core dependency drifted");
  return expectedSyntax;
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

function assertManifest(archive: string, expectedVersion: string, canonicalVersion: string): void {
  const manifest = JSON.parse(run(["tar", "-xOf", archive, "package/package.json"], root));
  if (
    manifest.name !== "@kalada/syntax" ||
    manifest.version !== expectedVersion ||
    manifest.sideEffects !== false
  ) {
    throw new Error("Packed syntax identity metadata drifted");
  }
  if (JSON.stringify(Object.keys(manifest.exports)) !== JSON.stringify([".", "./package.json"])) {
    throw new Error("Packed syntax exports unintended entry points");
  }
  assertExpressionSyntaxDependency(manifest.dependencies, canonicalVersion);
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
  if (paths.some((path) => path.includes("src/") || path.includes(".test."))) {
    throw new Error("Packed syntax includes source or tests");
  }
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
    JSON.stringify({ name: "syntax-smoke", private: true, type: "module" }),
  );
  for (const file of [
    "esm.mjs",
    "cjs.cjs",
    "types.mts",
    "types.cts",
    "browser.mjs",
    "browser-runner.cjs",
  ]) {
    await copyFile(join(fixtures, file), join(directory, file));
  }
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
  run(["bun", "build", "browser.mjs", "--target=browser", "--outfile=browser.js"], directory);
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

function assertSingleCore(directory: string): void {
  const output = run(["npm", "ls", "@kalada/core", "--all", "--parseable"], directory);
  const installs = output
    .trim()
    .split("\n")
    .filter((path) => path.endsWith("node_modules/@kalada/core"));
  if (installs.length !== 1)
    throw new Error(`Expected one core installation, received ${installs.length}`);
  const canonical = run(
    ["npm", "ls", "@kalada/expression-syntax", "--all", "--parseable"],
    directory,
  )
    .trim()
    .split("\n")
    .filter((path) => path.endsWith("node_modules/@kalada/expression-syntax"));
  if (canonical.length !== 1)
    throw new Error(`Expected one canonical installation, received ${canonical.length}`);
}

function assertAliasArtifacts(archive: string): void {
  for (const file of ["index.js", "index.cjs", "index.d.ts", "index.d.cts"]) {
    const text = run(["tar", "-xOf", archive, `package/dist/${file}`], root);
    if (!text.includes("@kalada/expression-syntax") || /WeakMap|WeakSet|class Parser/u.test(text))
      throw new Error(`Compatibility artifact is not a pure canonical re-export: ${file}`);
    if (file.includes(".d.") && text.trim() !== "export * from '@kalada/expression-syntax';")
      throw new Error(`Compatibility declarations duplicated public types: ${file}`);
  }
}

async function artifacts(directory: string): Promise<string[]> {
  const release = join(directory, "release");
  const expectedVersion = await createReleasePlan(release);
  const core = pack(directory, join(release, "packages/core"));
  const syntax = pack(directory, join(release, "packages/syntax"));
  const canonical = pack(directory, join(release, "packages/expression-syntax"));
  const canonicalArchive = join(directory, canonical.filename);
  const canonicalManifest = JSON.parse(
    run(["tar", "-xOf", canonicalArchive, "package/package.json"], root),
  );
  if (
    canonicalManifest.name !== "@kalada/expression-syntax" ||
    canonicalManifest.dependencies["@kalada/core"] !== "^0.6.0"
  )
    throw new Error("Canonical identity/dependency drifted");
  const syntaxArchive = join(directory, syntax.filename);
  assertManifest(syntaxArchive, expectedVersion, canonicalManifest.version);
  for (const [result, archive] of [
    [syntax, syntaxArchive],
    [canonical, canonicalArchive],
  ] as const) {
    assertFiles(result);
    assertRuntime(archive);
  }
  assertAliasArtifacts(syntaxArchive);
  return [join(directory, core.filename), canonicalArchive, syntaxArchive];
}

async function main(): Promise<void> {
  const directory = await mkdtemp(join(tmpdir(), "kalada-syntax-smoke-"));
  try {
    const archives = await artifacts(directory);
    const consumer = join(directory, "consumer");
    await cp(fixtures, consumer, { recursive: true });
    await createConsumer(consumer);
    run(["npm", "install", "--ignore-scripts", "--no-audit", "--no-fund", ...archives], consumer);
    assertSingleCore(consumer);
    if (browserOnly) await runBrowser(consumer);
    else {
      run(["node", "esm.mjs"], consumer);
      run(["node", "cjs.cjs"], consumer);
      run(["node", "compatibility.mjs"], consumer);
      runTypes(consumer);
    }
    console.log(
      `Packed canonical/compatibility syntax smoke passed: ${archives.map((archive) => basename(archive)).join(", ")}`,
    );
  } finally {
    await rm(directory, { recursive: true, force: true });
  }
}

await main();
