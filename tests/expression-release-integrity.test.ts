import { spawnSync } from "node:child_process";
import { mkdir, mkdtemp, readFile, rm, symlink, unlink, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { expect, it } from "vitest";
import { readReleasePlan } from "../scripts/read-release-plan.js";
import { validateReleaseIntegrity } from "../scripts/release-integrity.js";
import { copyChangesetReleaseWorkspace } from "../scripts/smoke-release-workspace.js";

const root = resolve(import.meta.dirname, "..");

function run(directory: string, command: string[]): string {
  const [executable, ...args] = command;
  if (!executable) throw new Error("Missing executable");
  const result = spawnSync(executable, args, { cwd: directory, encoding: "utf8" });
  if (result.error || result.status !== 0) throw new Error(result.stderr + result.stdout);
  return result.stdout.trim();
}

function commitFixture(directory: string, message: string): string {
  run(directory, [
    "git",
    "add",
    ".changeset",
    "package.json",
    "bun.lock",
    "packages/*/package.json",
    "packages/*/CHANGELOG.md",
    "apps/*/package.json",
  ]);
  run(directory, [
    "git",
    "-c",
    "user.name=Release Fixture",
    "-c",
    "user.email=fixture@example.com",
    "commit",
    "-qm",
    message,
  ]);
  return run(directory, ["git", "rev-parse", "HEAD"]);
}

async function fixture(directory: string, withoutCodeMirror = false): Promise<string> {
  await copyChangesetReleaseWorkspace(root, directory);
  if (withoutCodeMirror) await unlink(join(directory, ".changeset/codemirror-canonical-types.md"));
  await symlink(join(root, "node_modules"), join(directory, "node_modules"), "dir");
  run(directory, ["git", "init", "-q"]);
  return commitFixture(directory, "source fixture");
}

async function generateAndValidate(directory: string, base: string): Promise<Map<string, string>> {
  const plan = await readReleasePlan(directory);
  run(directory, [join(root, "node_modules/.bin/changeset"), "version"]);
  commitFixture(directory, "CLI-generated release fixture");
  const approved = validateReleaseIntegrity(directory, base);
  expect(approved).toEqual(
    new Map(
      plan.filter(({ type }) => type !== "none").map(({ name, newVersion }) => [name, newVersion]),
    ),
  );
  return approved;
}

it("validates actual migration and canonical-only patch releases without unrelated bumps", async () => {
  const directory = await mkdtemp(join(tmpdir(), "kalada-migration-integrity-"));
  try {
    const base = await fixture(directory);
    const first = await generateAndValidate(directory, base);
    expect(Object.fromEntries(first)).toEqual({
      "@kalada/syntax": "0.2.0",
      "@kalada/expression-syntax": "0.1.0",
      "@kalada/expression-editor": "0.1.0",
      "@kalada/host": "0.1.1",
      "@kalada/language-service": "0.1.1",
      "@kalada/codemirror": "0.2.1",
    });
    for (const name of ["adapter-scheman", "provider-routing", "core"])
      expect(first.has(`@kalada/${name}`)).toBe(false);
    await writeFile(
      join(directory, ".changeset/canonical-patch.md"),
      '---\n"@kalada/expression-syntax": patch\n---\n\nSubsequent canonical patch.\n',
    );
    const nextBase = commitFixture(directory, "canonical patch source fixture");
    expect(Object.fromEntries(await generateAndValidate(directory, nextBase))).toEqual({
      "@kalada/expression-syntax": "0.1.1",
    });
    const ls = JSON.parse(
      await readFile(join(directory, "packages/language-service/package.json"), "utf8"),
    );
    expect(ls.dependencies["@kalada/expression-syntax"]).toBe("^0.1.0");
  } finally {
    await rm(directory, { recursive: true, force: true });
  }
});

it("does not manufacture CodeMirror/adapter bumps for the original five-package plan", async () => {
  const directory = await mkdtemp(join(tmpdir(), "kalada-migration-no-dependent-bump-"));
  try {
    const base = await fixture(directory, true);
    const approved = await generateAndValidate(directory, base);
    expect([...approved.keys()].sort()).toEqual([
      "@kalada/expression-editor",
      "@kalada/expression-syntax",
      "@kalada/host",
      "@kalada/language-service",
      "@kalada/syntax",
    ]);
    expect(approved.has("@kalada/codemirror")).toBe(false);
    expect(approved.has("@kalada/adapter-scheman")).toBe(false);
  } finally {
    await rm(directory, { recursive: true, force: true });
  }
});

it("requires the base revision to pin the installed planner rather than falling back", async () => {
  const directory = await mkdtemp(join(tmpdir(), "kalada-migration-pin-"));
  try {
    await fixture(directory);
    const path = join(directory, "package.json");
    const manifest = JSON.parse(await readFile(path, "utf8"));
    manifest.devDependencies["@changesets/cli"] = `^${manifest.devDependencies["@changesets/cli"]}`;
    await writeFile(path, `${JSON.stringify(manifest, null, 2)}\n`);
    const base = commitFixture(directory, "mismatched planner fixture");
    run(directory, [join(root, "node_modules/.bin/changeset"), "version"]);
    commitFixture(directory, "CLI-generated mismatched-pin fixture");
    expect(() => validateReleaseIntegrity(directory, base)).toThrow(
      "pinned installed Changesets CLI",
    );
  } finally {
    await rm(directory, { recursive: true, force: true });
  }
});

it("rejects tampered metadata, notes, history, and unplanned artifacts after actual generation", async () => {
  const directory = await mkdtemp(join(tmpdir(), "kalada-migration-tamper-"));
  try {
    const base = await fixture(directory);
    await generateAndValidate(directory, base);
    for (const path of ["packages/host/package.json", "packages/host/CHANGELOG.md"]) {
      const target = join(directory, path);
      const original = await readFile(target, "utf8");
      await writeFile(
        target,
        path.endsWith(".json")
          ? original.replace("^0.1.0", "^0.0.0")
          : original.replace("Updated dependencies [", "Updated dependencies [deadbee"),
      );
      expect(() => validateReleaseIntegrity(directory, base)).toThrow();
      await writeFile(target, original);
    }
    await mkdir(join(directory, "packages/core/src"), { recursive: true });
    await writeFile(
      join(directory, "packages/core/src/unapproved.ts"),
      "export const unapproved = true;\n",
    );
    run(directory, ["git", "add", "packages/core/src/unapproved.ts"]);
    run(directory, [
      "git",
      "-c",
      "user.name=Release Fixture",
      "-c",
      "user.email=fixture@example.com",
      "commit",
      "-qm",
      "unauthorized fixture artifact",
    ]);
    expect(() => validateReleaseIntegrity(directory, base)).toThrow(
      "missing or unexpected artifacts",
    );
  } finally {
    await rm(directory, { recursive: true, force: true });
  }
});
