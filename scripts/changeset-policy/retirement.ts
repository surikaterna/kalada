import { readFileSync } from "node:fs";
import { hasPendingChangeset } from "./changesets.js";
import { git, readAt, trackedPaths } from "./git.js";
import { parseManifest } from "./manifests.js";
import { retirementPin } from "./retirement-pin.js";

// PR #169 only. This waives Changeset coverage for removal, not any registry action.
// After #169 merges, remove this waiver, its pin and retirement tests; keep the
// ordinary gate fail-closed for disappearing publishable package identities.
const retirement = {
  repository: "surikaterna/kalada",
  pullRequest: 169,
  root: "packages/syntax",
  name: "@kalada/syntax",
  version: "0.1.0",
  replacement: "@kalada/expression-syntax",
};

export function validateRetirement(
  repository: string,
  base: string,
  head: string,
  repositoryName: string,
  name: string,
  bumped: Set<string>,
): void {
  if (
    name !== retirement.name ||
    repositoryName !== retirement.repository ||
    base !== retirementPin.base
  ) {
    throw new Error(`No authorized retirement for ${name}; package name is no longer publishable`);
  }
  if (!matchesPullRequest(base, head)) {
    throw new Error(`Retirement of ${name} requires the exact PR #169 event`);
  }
  const { root, replacement } = retirement;
  assertReviewedPackage(repository, base);
  if (git(repository, ["ls-tree", head, "--", root]).length !== 0) {
    throw new Error(`Retirement requires complete removal of ${root}`);
  }
  assertUnchangedReleaseInputs(repository, base, head);
  assertNoRetiredManifestReferences(repository, head, name);
  if (hasPendingChangeset(repository, head, name)) {
    throw new Error(`A pending Changeset still declares ${name}`);
  }
  if (!bumped.has(replacement)) {
    throw new Error(`Retirement requires a Changeset bump for ${replacement}`);
  }
  const path = "packages/expression-syntax/package.json";
  const manifest = parseManifest(readAt(repository, head, path), path);
  if (manifest.name !== replacement || manifest.private || manifest.version !== "0.0.0") {
    throw new Error(`Retirement requires ${path} to declare publishable ${replacement} at 0.0.0`);
  }
}

function assertReviewedPackage(repository: string, base: string): void {
  const { root, name, version } = retirement;
  const baseEntry = git(repository, ["ls-tree", base, "--", root]).toString().trimEnd();
  const path = `${root}/package.json`;
  const manifest = parseManifest(readAt(repository, base, path), path);
  if (
    baseEntry !== `040000 tree ${retirementPin.tree}\t${root}` ||
    manifest.name !== name ||
    manifest.version !== version
  ) {
    throw new Error(`Retirement of ${name} does not match the reviewed base package`);
  }
}

function assertUnchangedReleaseInputs(repository: string, base: string, head: string): void {
  const path = "package.json";
  const before = parseManifest(readAt(repository, base, path), path);
  const after = parseManifest(readAt(repository, head, path), path);
  if (JSON.stringify(before.workspaces) !== JSON.stringify(after.workspaces)) {
    throw new Error("Retirement requires the reviewed workspace layout");
  }
  // Changesets discovers Yarn, pnpm and npm before Bun.
  for (const input of [
    ".changeset/config.json",
    ".changeset/pre.json",
    "yarn.lock",
    "pnpm-workspace.yaml",
    "package-lock.json",
  ]) {
    const beforeEntry = git(repository, ["ls-tree", base, "--", input]);
    const afterEntry = git(repository, ["ls-tree", head, "--", input]);
    if (!beforeEntry.equals(afterEntry)) {
      throw new Error(`Retirement requires unchanged ${input} from the reviewed base`);
    }
  }
  // Keep the reviewed Bun marker without requiring unchanged lockfile contents.
  const lock = git(repository, ["ls-tree", head, "--", "bun.lock"]).toString();
  if (!/^100(?:644|755) blob /u.test(lock)) {
    throw new Error("Retirement requires the root bun.lock file");
  }
}

function matchesPullRequest(base: string, head: string): boolean {
  const eventPath = process.env.GITHUB_EVENT_PATH;
  if (!eventPath || process.env.GITHUB_EVENT_NAME !== "pull_request") return false;
  try {
    const event = JSON.parse(readFileSync(eventPath, "utf8")) as {
      number?: number;
      repository?: { full_name?: string };
      pull_request?: {
        number?: number;
        base?: { sha?: string; repo?: { full_name?: string } };
        head?: { sha?: string };
      };
    };
    const pr = event.pull_request;
    return (
      event.number === retirement.pullRequest &&
      pr?.number === retirement.pullRequest &&
      event.repository?.full_name === retirement.repository &&
      pr.base?.repo?.full_name === retirement.repository &&
      pr.base?.sha === base &&
      pr.head?.sha === head
    );
  } catch {
    return false;
  }
}

function assertNoRetiredManifestReferences(repository: string, head: string, name: string): void {
  // Scan all tracked manifests so a relocation or a new workspace glob cannot hide a reference.
  const paths = trackedPaths(repository, head).filter((path) => /(^|\/)package\.json$/u.test(path));
  for (const path of paths) {
    const manifest = parseManifest(readAt(repository, head, path), path);
    if (manifest.name === name) throw new Error(`${path} still uses the retired identity ${name}`);
    for (const key of [
      "dependencies",
      "devDependencies",
      "peerDependencies",
      "optionalDependencies",
    ]) {
      if (Object.entries(manifest[key] ?? {}).some(([id, spec]) => refersTo(id, spec, name))) {
        throw new Error(`${path} still depends on retired package ${name} in ${key}`);
      }
    }
  }
}

function refersTo(id: string, spec: unknown, name: string): boolean {
  if (id === name) return true;
  if (typeof spec !== "string") return false;
  const target = spec.trim();
  return [`npm:${name}`, `workspace:${name}`].some(
    (alias) => target === alias || target.startsWith(`${alias}@`),
  );
}
