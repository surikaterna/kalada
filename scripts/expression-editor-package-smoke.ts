import { spawnSync } from "node:child_process";
import { cp, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { createServer } from "node:http";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { chromium } from "playwright";
import { assertExpressionSyntaxDependency } from "./expression-release-contract.js";
import { readReleasePlan } from "./read-release-plan.js";
import { copyChangesetReleaseWorkspace, hasPendingReleases } from "./smoke-release-workspace.js";

const root = resolve(import.meta.dirname, "..");
const workspace = resolve(
  process.argv.find((arg) => arg.startsWith("--workspace="))?.slice(12) ?? root,
);
const names = ["core", "expression-syntax", "expression-editor"];

function run(command: string[], cwd: string): string {
  const [executable, ...args] = command;
  if (!executable) throw new Error("Missing executable");
  const result = spawnSync(executable, args, { cwd, encoding: "utf8", env: process.env });
  if (result.error) throw result.error;
  if (result.status !== 0)
    throw new Error(`${command.join(" ")} failed:\n${result.stdout}${result.stderr}`);
  return result.stdout;
}

async function releaseCopy(directory: string): Promise<Record<string, string>> {
  await copyChangesetReleaseWorkspace(workspace, directory);
  const cli = resolve(root, "node_modules/.bin/changeset");
  const releases = await readReleasePlan(directory);
  console.log(`Changesets plan: ${JSON.stringify(releases)}`);
  if (await hasPendingReleases(directory)) run([cli, "version"], directory);
  for (const release of releases) {
    if (release.type === "none") continue;
    const name = release.name.replace("@kalada/", "");
    const manifest = JSON.parse(
      await readFile(join(directory, "packages", name, "package.json"), "utf8"),
    );
    if (manifest.version !== release.newVersion)
      throw new Error(`Generated version differs from plan: ${name}`);
  }
  const versions: Record<string, string> = {};
  for (const name of names) {
    const manifest = JSON.parse(
      await readFile(join(directory, "packages", name, "package.json"), "utf8"),
    );
    if (manifest.version === "0.0.0") throw new Error(`Unversioned release: ${name}`);
    versions[name] = manifest.version;
    if (name === "expression-editor")
      assertExpressionSyntaxDependency(manifest.dependencies, versions["expression-syntax"]);
  }
  return versions;
}

function pack(directory: string, name: string, versions: Record<string, string>): string {
  const [packed] = JSON.parse(
    run(
      [
        "npm",
        "pack",
        "--json",
        join(directory, "release/packages", name),
        "--pack-destination",
        directory,
      ],
      root,
    ),
  );
  const archive = join(directory, packed.filename);
  if (name === "expression-editor")
    assertPackage(
      packed.files.map(({ path }: { path: string }) => path),
      archive,
      versions,
    );
  return archive;
}

function assertPackage(files: string[], archive: string, versions: Record<string, string>): void {
  for (const path of [
    "README.md",
    "package.json",
    "dist/index.js",
    "dist/index.cjs",
    "dist/index.d.ts",
    "dist/index.d.cts",
  ]) {
    if (!files.includes(path)) throw new Error(`Missing packed ${path}`);
  }
  if (files.some((path) => /src\/|\.test\./u.test(path)))
    throw new Error("Source/tests leaked into package");
  const manifest = JSON.parse(run(["tar", "-xOf", archive, "package/package.json"], root));
  if (
    manifest.name !== "@kalada/expression-editor" ||
    manifest.version !== versions["expression-editor"] ||
    manifest.sideEffects !== false ||
    JSON.stringify(Object.keys(manifest.dependencies)) !==
      JSON.stringify(["@kalada/expression-syntax"]) ||
    JSON.stringify(Object.keys(manifest.exports)) !== JSON.stringify([".", "./package.json"]) ||
    JSON.stringify(manifest.peerDependencies) !==
      JSON.stringify({ "@codemirror/state": "^6.7.6", "@codemirror/view": "^6.43.13" })
  ) {
    throw new Error("Packed manifest boundary drifted");
  }
  assertExpressionSyntaxDependency(manifest.dependencies, versions["expression-syntax"]);
  for (const file of ["index.js", "index.cjs"]) {
    const text = run(["tar", "-xOf", archive, `package/dist/${file}`], root);
    if (
      /['"]node:|\b(?:process|Buffer|document|window)\s*\.|\beval\s*\(|\bFunction\s*\(|@kalada\/(?:host|language-service|codemirror)|@codemirror\/(?:autocomplete|commands|lint)/u.test(
        text,
      )
    ) {
      throw new Error(`Forbidden runtime hook in ${file}`);
    }
  }
}

async function assertGraph(consumer: string, versions: Record<string, string>): Promise<void> {
  const lock = JSON.parse(await readFile(join(consumer, "package-lock.json"), "utf8"));
  const kalada = Object.keys(lock.packages).filter((path) =>
    path.includes("node_modules/@kalada/"),
  );
  const expected = names.map((name) => `node_modules/@kalada/${name}`).sort();
  if (JSON.stringify(kalada.sort()) !== JSON.stringify(expected))
    throw new Error(`Unexpected packed graph: ${kalada}`);
  for (const path of kalada) {
    if (!lock.packages[path].resolved.endsWith(".tgz"))
      throw new Error(`Registry/workspace fallback: ${path}`);
    const name = path.replace("node_modules/@kalada/", "");
    if (lock.packages[path].version !== versions[name])
      throw new Error(`Wrong installed version: ${name}`);
  }
  run(["npm", "ls", "--all"], consumer);
  console.log(`Packed graph: ${JSON.stringify(versions)}; state/view peers only`);
}

function types(consumer: string): void {
  for (const file of ["types.mts", "types.cts"]) {
    run(
      [
        resolve(root, "node_modules/.bin/tsc"),
        "--strict",
        "--noEmit",
        "--target",
        "ES2022",
        "--module",
        "NodeNext",
        "--moduleResolution",
        "NodeNext",
        file,
      ],
      consumer,
    );
  }
}

async function browserSmoke(consumer: string): Promise<void> {
  run(["bun", "build", "browser.mjs", "--target=browser", "--outfile=browser.js"], consumer);
  const bundle = await readFile(join(consumer, "browser.js"), "utf8");
  if (
    /['"]node:|\bprocess\s*\.|\bBuffer\b|\brequire\s*\(|@kalada\/(?:host|language-service|codemirror)/u.test(
      bundle,
    )
  )
    throw new Error("Browser contains forbidden dependency");
  const server = createServer(async (request, response) => {
    const script = request.url === "/browser.js";
    response.setHeader("content-type", script ? "text/javascript" : "text/html");
    response.end(await readFile(join(consumer, script ? "browser.js" : "index.html")));
  });
  await new Promise<void>((ready) => server.listen(0, "127.0.0.1", ready));
  try {
    const address = server.address();
    if (!address || typeof address === "string") throw new Error("Server failed to bind");
    const browser = await chromium.launch({
      headless: true,
      executablePath: process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE_PATH,
    });
    try {
      const page = await browser.newPage();
      const errors: string[] = [];
      page.on("pageerror", (error) => errors.push(error.message));
      await page.goto(`http://127.0.0.1:${address.port}`);
      await page.waitForFunction(
        () => (globalThis as unknown as { expressionSmoke?: string }).expressionSmoke !== undefined,
      );
      const result = await page.evaluate(
        () => (globalThis as unknown as { expressionSmoke: string }).expressionSmoke,
      );
      if (result !== "passed" || errors.length)
        throw new Error(`Browser failed: ${result}; ${errors}`);
      console.log(
        "Chromium: document-only local errors, canonical CRLF, standalone/embedded edit, refresh, stale rejection, palette and destroy passed",
      );
    } finally {
      await browser.close();
    }
  } finally {
    await new Promise<void>((closed) => server.close(() => closed()));
  }
}

async function main(): Promise<void> {
  const directory = await mkdtemp(join(tmpdir(), "kalada-expression-editor-smoke-"));
  try {
    const versions = await releaseCopy(join(directory, "release"));
    const archives = names.map((name) => pack(directory, name, versions));
    const consumer = join(directory, "consumer");
    await cp(join(root, "tests/consumers/expression-editor"), consumer, { recursive: true });
    await writeFile(
      join(consumer, "package.json"),
      JSON.stringify({ name: "expression-editor-smoke", private: true, type: "module" }),
    );
    run(
      [
        "npm",
        "install",
        "--ignore-scripts",
        "--no-audit",
        "--no-fund",
        ...archives,
        "@codemirror/state@6.7.6",
        "@codemirror/view@6.43.13",
      ],
      consumer,
    );
    await assertGraph(consumer, versions);
    if (process.argv.includes("--browser-only")) await browserSmoke(consumer);
    else {
      run(["node", "esm.mjs"], consumer);
      run(["node", "cjs.cjs"], consumer);
      types(consumer);
    }
    console.log("Packed expression-editor smoke passed");
  } finally {
    await rm(directory, { recursive: true, force: true });
  }
}

await main();
