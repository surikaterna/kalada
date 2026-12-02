import { execFileSync } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, renameSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";
import { validateChangesetPolicy } from "../scripts/changeset-policy/validate.js";

// The full-history ordinary PR check on the cutover uses the real pins.
// These fixtures exercise the policy with their own Git objects.
const pin = vi.hoisted(() => ({ base: "", tree: "" }));
vi.mock("../scripts/changeset-policy/retirement-pin.js", () => ({ retirementPin: pin }));

const repositoryName = "surikaterna/kalada";
const oldName = "@kalada/syntax";
const replacement = "@kalada/expression-syntax";
const changesetPath = ".changeset/retirement-test.md";
const replacementManifest = "packages/expression-syntax/package.json";
let directory: string | undefined;

function git(path: string, ...args: string[]): string {
  return execFileSync("git", args, { cwd: path, encoding: "utf8" }).trim();
}

function write(path: string, file: string, content: string): void {
  const target = join(path, file);
  mkdirSync(dirname(target), { recursive: true });
  writeFileSync(target, content);
}

function changeset(name: string, type = "minor"): string {
  return `---\n"${name}": ${type}\n---\n\nRetirement fixture.\n`;
}

function fixture() {
  const tempRoot = existsSync("/tmp/opencode") ? "/tmp/opencode" : tmpdir();
  directory = mkdtempSync(join(tempRoot, "kalada-retirement-"));
  const path = directory;
  git(path, "init", "-q");
  write(path, "package.json", '{"private":true,"workspaces":["packages/*","apps/*"]}');
  write(path, "bun.lock", "{}\n");
  write(path, ".changeset/config.json", '{"ignore":[]}');
  write(path, "packages/syntax/package.json", `{"name":"${oldName}","version":"0.1.0"}`);
  write(path, "packages/core/package.json", '{"name":"@kalada/core","version":"0.1.0"}');
  write(
    path,
    "apps/demo/package.json",
    `{"name":"@kalada/demo","private":true,"dependencies":{"${oldName}":"*"}}`,
  );
  const base = commit(path);
  pin.base = base;
  pin.tree = git(path, "rev-parse", `${base}:packages/syntax`);
  rmSync(join(path, "packages/syntax"), { recursive: true });
  write(path, replacementManifest, `{"name":"${replacement}","version":"0.0.0"}`);
  write(
    path,
    "apps/demo/package.json",
    `{"name":"@kalada/demo","private":true,"dependencies":{"${replacement}":"*"}}`,
  );
  write(path, changesetPath, changeset(replacement, "patch"));
  return { path, base };
}

function commit(path: string): string {
  git(path, "add", "-A");
  git(path, "-c", "user.name=Test", "-c", "user.email=test@example.com", "commit", "-qm", "test");
  return git(path, "rev-parse", "HEAD");
}

function event(path: string, head: string, number = 169, eventBase = pin.base): void {
  const repo = { full_name: repositoryName };
  const file = join(path, ".git/event.json");
  writeFileSync(
    file,
    JSON.stringify({
      number,
      repository: repo,
      pull_request: { number, base: { sha: eventBase, repo }, head: { sha: head } },
    }),
  );
  vi.stubEnv("GITHUB_EVENT_NAME", "pull_request");
  vi.stubEnv("GITHUB_EVENT_PATH", file);
}

afterEach(() => {
  vi.unstubAllEnvs();
  if (directory) rmSync(directory, { recursive: true, force: true });
  directory = undefined;
});

describe("one-time syntax retirement", () => {
  it("accepts only the authorized complete removal with covered replacement", () => {
    const { path, base } = fixture();
    const head = commit(path);
    const check = () => validateChangesetPolicy(path, base, head, repositoryName);
    vi.stubEnv("GITHUB_EVENT_PATH", undefined);
    expect(check).toThrow(/requires the exact PR #169 event/u);
    event(path, head, 170);
    expect(check).toThrow(/requires the exact PR #169 event/u);
    event(path, base);
    expect(check).toThrow(/requires the exact PR #169 event/u);
    event(path, head, 169, head);
    expect(check).toThrow(/requires the exact PR #169 event/u);
    event(path, head);
    expect(() => validateChangesetPolicy(path, base, head, "other/kalada")).toThrow(
      /No authorized retirement/u,
    );
    const reviewedTree = pin.tree;
    pin.tree = base;
    expect(check).toThrow(/does not match the reviewed base package/u);
    pin.tree = reviewedTree;
    expect(check).not.toThrow();
  });

  it("rejects retirement from a different commit even with the reviewed subtree", () => {
    const { path, base } = fixture();
    const alternate = git(
      path,
      "-c",
      "user.name=Test",
      "-c",
      "user.email=test@example.com",
      "commit-tree",
      `${base}^{tree}`,
      "-p",
      base,
      "-m",
      "alternate base",
    );
    const head = commit(path);
    event(path, head, 169, alternate);
    expect(() => validateChangesetPolicy(path, alternate, head, repositoryName)).toThrow(
      /No authorized retirement for @kalada\/syntax/u,
    );
  });

  it("does not accept a replacement bump in a Changesets-ignored file", () => {
    const { path, base } = fixture();
    renameSync(join(path, changesetPath), join(path, ".changeset/README.md"));
    const head = commit(path);
    event(path, head);
    expect(() => validateChangesetPolicy(path, base, head, repositoryName)).toThrow(
      /requires a Changeset bump/u,
    );
  });

  it.each([
    ["partial deletion", "packages/syntax/README.md", "Leftover\n", /complete removal/u],
    [
      "relocation",
      "apps/renamed/package.json",
      `{"name":"${oldName}","private":true}`,
      /still uses the retired identity/u,
    ],
    ["pending Changeset", ".changeset/pre/old.md", changeset(oldName), /pending Changeset/u],
    [
      "added old-name Changeset",
      ".changeset/old.md",
      changeset(oldName),
      /not in the publishable workspace/u,
    ],
    [
      "no replacement bump",
      changesetPath,
      changeset(replacement, "none"),
      /requires a Changeset bump/u,
    ],
    [
      "a non-publishable replacement",
      replacementManifest,
      `{"name":"${replacement}","private":true}`,
      /not in the publishable workspace/u,
    ],
    [
      "a replacement not starting at 0.0.0",
      replacementManifest,
      `{"name":"${replacement}","version":"0.0.0-beta.0"}`,
      /at 0\.0\.0/u,
    ],
    [
      "an ignore list covering the replacement",
      ".changeset/config.json",
      `{"ignore":["${replacement}","@kalada/demo"]}`,
      /requires unchanged \.changeset\/config\.json/u,
    ],
    [
      "new prerelease state",
      ".changeset/pre.json",
      `{"mode":"pre","tag":"beta","initialVersions":{"${replacement}":"0.0.0"},"changesets":["retirement-test"]}`,
      /requires unchanged \.changeset\/pre\.json/u,
    ],
    [
      "replacement excluded from workspace",
      "package.json",
      '{"workspaces":["apps/*"]}',
      /requires the reviewed workspace layout/u,
    ],
    [
      "replacement excluded by a pnpm workspace override",
      "pnpm-workspace.yaml",
      'packages:\n  - "packages/*"\n  - "apps/*"\n  - "!packages/expression-syntax"\n',
      /requires unchanged pnpm-workspace\.yaml/u,
    ],
    [
      "unrelated uncovered change",
      "packages/core/src/index.ts",
      "export {};\n",
      /Missing Changeset for @kalada\/core/u,
    ],
    [
      "another disappearing identity",
      "packages/core/package.json",
      '{"name":"@kalada/renamed-core"}',
      /No authorized retirement for @kalada\/core/u,
    ],
  ])("rejects %s", (_label, file, content, error) => {
    const { path, base } = fixture();
    write(path, file, content);
    const head = commit(path);
    event(path, head);
    expect(() => validateChangesetPolicy(path, base, head, repositoryName)).toThrow(error);
  });

  it.each([
    ["dependencies", oldName, "workspace:*"],
    ["devDependencies", "alias", `npm:${oldName}@^0.1.0`],
    ["peerDependencies", oldName, "^0.1.0"],
    ["optionalDependencies", "alias", `workspace:${oldName}@*`],
  ])("rejects surviving app edges in %s", (key, id, spec) => {
    const { path, base } = fixture();
    write(path, "apps/demo/package.json", JSON.stringify({ [key]: { [id]: spec } }));
    const head = commit(path);
    event(path, head);
    expect(() => validateChangesetPolicy(path, base, head, repositoryName)).toThrow(
      /apps\/demo\/package\.json still depends on retired package/u,
    );
  });
});
