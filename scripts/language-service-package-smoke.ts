import { spawnSync } from "node:child_process";
import { cp, mkdtemp, readFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { basename, join, resolve } from "node:path";
import { assertPackedDependencies } from "./packed-release-contract.js";
import { plannedVersion, readReleasePlan } from "./read-release-plan.js";
import { copyChangesetReleaseWorkspace, hasPendingReleases } from "./smoke-release-workspace.js";

interface PackResult {
  readonly filename: string;
  readonly files: readonly { readonly path: string }[];
}

const root = resolve(import.meta.dirname, "..");
const workspace = resolve(
  process.argv.find((arg) => arg.startsWith("--workspace="))?.slice(12) ?? root,
);
const fixtures = resolve(root, "tests/consumers/language-service");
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

async function createReleasePlan(directory: string): Promise<void> {
  await copyChangesetReleaseWorkspace(workspace, directory);
  const plan = await readReleasePlan(directory);
  const expectedVersion = await plannedVersion(directory, "language-service", plan);
  const hostVersion = await plannedVersion(directory, "host", plan);
  const syntaxVersion = await plannedVersion(directory, "expression-syntax", plan);
  const coreVersion = await plannedVersion(directory, "core", plan);
  if (await hasPendingReleases(directory))
    run([resolve(root, "node_modules/.bin/changeset"), "version"], directory);
  const manifest = JSON.parse(
    await readFile(join(directory, "packages/language-service/package.json"), "utf8"),
  );
  if (manifest.version !== expectedVersion)
    throw new Error("Unexpected language-service release version");
  assertPackedDependencies(
    manifest.name,
    manifest.dependencies,
    new Map([
      ["@kalada/core", coreVersion],
      ["@kalada/host", hostVersion],
      ["@kalada/expression-syntax", syntaxVersion],
    ]),
  );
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

function assertPackage(result: PackResult, archive: string): void {
  const paths = result.files.map(({ path }) => path);
  for (const required of [
    "README.md",
    "dist/index.js",
    "dist/index.cjs",
    "dist/index.d.ts",
    "dist/index.d.cts",
    "package.json",
  ]) {
    if (!paths.includes(required))
      throw new Error(`Packed language service is missing ${required}`);
  }
  if (paths.some((path) => path.includes("src/") || path.includes(".test."))) {
    throw new Error("Packed language service includes source or tests");
  }
  const manifest = JSON.parse(run(["tar", "-xOf", archive, "package/package.json"], root));
  if (manifest.name !== "@kalada/language-service" || manifest.sideEffects !== false) {
    throw new Error("Packed language-service metadata drifted");
  }
}

function assertHeadless(text: string, source: string): void {
  const forbidden = [
    /["']node:/u,
    /\bprocess\s*\./u,
    /\bBuffer\b/u,
    /\b(?:CodeMirror|vscode|JSON-RPC|LanguageClient)\b/iu,
    /\b(?:fetch|XMLHttpRequest|WebSocket)\s*\(/u,
    /\beval\s*\(/u,
    /\bFunction\s*\(/u,
  ];
  for (const pattern of forbidden) {
    if (pattern.test(text)) throw new Error(`${source} contains forbidden hook ${pattern.source}`);
  }
}

function assertRuntime(archive: string): void {
  for (const file of ["dist/index.js", "dist/index.cjs"]) {
    const text = run(["tar", "-xOf", archive, `package/${file}`], root);
    assertHeadless(text, file);
    if (evaluationHookCount(text) !== 0) {
      throw new Error(`${file} invokes an evaluator`);
    }
  }
}

function assertBrowserEvaluationBoundary(text: string): void {
  const expected = ["core.evaluate(resolve, inputs)", "core.evaluateWithClock(resolve, clock)"];
  const hostBind = "compiled.coreCompilation.evaluate((reference)";
  if (evaluationHookCount(text) !== 3 || !expected.every((hook) => text.includes(hook))) {
    throw new Error("Browser bundle evaluation boundary drifted");
  }
  if (!text.includes(hostBind)) throw new Error("Browser bundle is missing the host bind boundary");
}

function evaluationHookCount(text: string): number {
  return text.match(/\.evaluate(?:WithClock)?\s*\(/gu)?.length ?? 0;
}

function runTypes(directory: string): void {
  for (const file of ["types.mts", "types.cts"]) {
    run(
      [
        resolve(root, "node_modules/.bin/tsc"),
        "--strict",
        "--noEmit",
        "--skipLibCheck",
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
  assertHeadless(bundle, "browser bundle");
  assertBrowserEvaluationBoundary(bundle);
  run(["node", "browser-runner.cjs"], directory);
}

async function main(): Promise<void> {
  const directory = await mkdtemp(join(tmpdir(), "kalada-language-service-smoke-"));
  try {
    const release = join(directory, "release");
    await createReleasePlan(release);
    const packages = ["core", "expression-syntax", "host", "language-service"].map((name) =>
      pack(directory, join(release, "packages", name)),
    );
    const archive = join(directory, (packages[3] as PackResult).filename);
    assertPackage(packages[3] as PackResult, archive);
    assertRuntime(archive);
    const consumer = join(directory, "consumer");
    await cp(fixtures, consumer, { recursive: true });
    run(
      [
        "npm",
        "install",
        "--ignore-scripts",
        "--no-audit",
        "--no-fund",
        ...packages.map(({ filename }) => join(directory, filename)),
      ],
      consumer,
    );
    if (browserOnly) await runBrowser(consumer);
    else {
      run(["node", "esm.mjs"], consumer);
      run(["node", "cjs.cjs"], consumer);
      runTypes(consumer);
    }
    console.log(`Packed language-service smoke passed: ${basename(archive)}`);
  } finally {
    await rm(directory, { recursive: true, force: true });
  }
}

await main();
