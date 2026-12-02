import { spawnSync } from "node:child_process";
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from "node:fs";
import { createRequire } from "node:module";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";

const toolingRoot = resolve(import.meta.dirname, "..");
const require = createRequire(import.meta.resolve("@changesets/cli"));

export interface ReleaseSnapshot {
  readonly versions: Map<string, { previous: string; current: string }>;
  readonly files: Map<string, Buffer | undefined>;
}

function run(
  command: string[],
  cwd: string,
  options: { input?: Buffer; env?: NodeJS.ProcessEnv } = {},
): Buffer {
  const [executable, ...args] = command;
  if (!executable) throw new Error("Missing executable");
  const result = spawnSync(executable, args, { cwd, maxBuffer: 64 * 1024 * 1024, ...options });
  if (result.error) throw result.error;
  if (result.status !== 0) throw new Error(result.stderr.toString() || result.stdout.toString());
  return result.stdout;
}

function files(directory: string, prefix = ""): Map<string, Buffer> {
  const result = new Map<string, Buffer>();
  for (const entry of readdirSync(join(directory, prefix), { withFileTypes: true })) {
    if (entry.name === "node_modules" || entry.name === ".git") continue;
    const path = prefix ? `${prefix}/${entry.name}` : entry.name;
    if (entry.isSymbolicLink()) throw new Error(`Unexpected release snapshot symlink: ${path}`);
    if (entry.isDirectory()) {
      for (const [name, data] of files(directory, path)) result.set(name, data);
    } else {
      result.set(path, readFileSync(join(directory, path)));
    }
  }
  return result;
}

function assertPinnedConfig(directory: string): void {
  const manifest = JSON.parse(readFileSync(join(directory, "package.json"), "utf8"));
  const installed = require("@changesets/cli/package.json").version;
  if (manifest.devDependencies?.["@changesets/cli"] !== installed)
    throw new Error(
      "Release planning requires the base revision's pinned installed Changesets CLI",
    );
  const config = JSON.parse(readFileSync(join(directory, ".changeset/config.json"), "utf8"));
  if (config.commit !== false) throw new Error("Release planning requires commit: false");
}

function generate(
  directory: string,
  repository: string,
  base: string,
): readonly {
  name: string;
  oldVersion: string;
  newVersion: string;
  type: string;
}[] {
  assertPinnedConfig(directory);
  symlinkSync(join(toolingRoot, "node_modules"), join(directory, "node_modules"), "dir");
  const gitDirectory = pinGitBase(directory, repository, base);
  // Both version writes and the Git metadata view are isolated; provenance is pinned to base.
  const env = {
    ...process.env,
    GIT_DIR: gitDirectory,
    GIT_COMMON_DIR: gitDirectory,
    GIT_WORK_TREE: directory,
  };
  const code = `import { readReleasePlan } from ${JSON.stringify(join(toolingRoot, "scripts/read-release-plan.ts"))}; console.log(JSON.stringify(await readReleasePlan(process.cwd())));`;
  const plan = JSON.parse(run(["bun", "-e", code], directory, { env }).toString());
  run([join(toolingRoot, "node_modules/.bin/changeset"), "version"], directory, { env });
  return plan;
}

function pinGitBase(directory: string, repository: string, base: string): string {
  const common = run(["git", "rev-parse", "--git-common-dir"], repository).toString().trim();
  const hash = run(["git", "rev-parse", "--verify", `${base}^{commit}`], repository)
    .toString()
    .trim();
  const gitDirectory = join(directory, ".git");
  mkdirSync(join(gitDirectory, "refs"), { recursive: true });
  symlinkSync(resolve(repository, common, "objects"), join(gitDirectory, "objects"), "dir");
  writeFileSync(join(gitDirectory, "HEAD"), `${hash}\n`);
  writeFileSync(
    join(gitDirectory, "config"),
    "[core]\nrepositoryformatversion = 0\nbare = false\n",
  );
  return gitDirectory;
}

/** Replay the installed assembler/config/versioner against all manifests at the trusted base. */
export function plannedReleaseSnapshot(repository: string, base: string): ReleaseSnapshot {
  const directory = mkdtempSync(join(tmpdir(), "kalada-release-integrity-"));
  try {
    const archive = run(["git", "archive", base], repository);
    run(["tar", "-x", "-C", directory], repository, { input: archive });
    const before = files(directory);
    const plan = generate(directory, repository, base);
    const after = files(directory);
    const changed = new Map<string, Buffer | undefined>();
    for (const path of new Set([...before.keys(), ...after.keys()])) {
      const previous = before.get(path);
      const current = after.get(path);
      if (!previous || !current || !previous.equals(current)) changed.set(path, current);
    }
    const versions = new Map<string, { previous: string; current: string }>();
    for (const release of plan) {
      if (release.type === "none") continue;
      versions.set(release.name, { previous: release.oldVersion, current: release.newVersion });
    }
    return { versions, files: changed };
  } finally {
    if (existsSync(directory)) rmSync(directory, { recursive: true, force: true });
  }
}
