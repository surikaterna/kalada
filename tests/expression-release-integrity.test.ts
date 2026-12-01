import { spawnSync } from "node:child_process";
import { mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { expect, it } from "vitest";
import { readReleasePlan } from "../scripts/read-release-plan.js";
import { validateReleaseIntegrity } from "../scripts/release-integrity.js";

const root = resolve(import.meta.dirname, "..");

function run(directory: string, command: string[]): string {
  const [executable, ...args] = command;
  if (!executable) throw new Error("Missing executable");
  const result = spawnSync(executable, args, { cwd: directory, encoding: "utf8" });
  if (result.error || result.status !== 0) throw new Error(result.stderr + result.stdout);
  return result.stdout.trim();
}

function commitFixture(directory: string, message: string): string {
  run(directory, ["git", "add", "--all"]);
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

async function writeManifest(path: string, manifest: object): Promise<void> {
  await writeFile(path, `${JSON.stringify(manifest, null, 2)}\n`);
}

async function fixture(directory: string, withCodeMirror = true): Promise<string> {
  await writeManifest(join(directory, "package.json"), {
    name: "expression-release-fixture",
    private: true,
    workspaces: ["packages/*"],
    packageManager: "bun@1.4.2",
    devDependencies: { "@changesets/cli": "3.0.3" },
  });
  await writeFile(join(directory, "bun.lock"), "{}\n");
  await mkdir(join(directory, ".changeset"));
  await writeManifest(join(directory, ".changeset/config.json"), {
    access: "public",
    baseBranch: "main",
    commit: false,
    updateInternalDependencies: "patch",
  });
  const canonical = { "@kalada/expression-syntax": "^0.0.0" };
  for (const [slug, version, dependencies] of [
    ["expression-syntax", "0.0.0", { "@kalada/core": "^0.6.0" }],
    ["syntax", "0.1.0", canonical],
    ["expression-editor", "0.0.0", canonical],
    ["host", "0.1.0", canonical],
    ["language-service", "0.1.0", { ...canonical, "@kalada/host": "^0.1.0" }],
    ["codemirror", "0.2.0", { "@kalada/language-service": "^0.1.0" }],
    ["adapter-scheman", "0.1.0", { "@kalada/host": "^0.1.0" }],
    ["provider-routing", "0.1.0", {}],
    ["core", "0.6.0", {}],
  ] as const) {
    const name = `@kalada/${slug}`;
    const path = join(directory, "packages", slug);
    await mkdir(path, { recursive: true });
    await writeManifest(join(path, "package.json"), { name, version, dependencies });
  }
  await writeFile(
    join(directory, "packages/host/CHANGELOG.md"),
    "# @kalada/host\n\n## 0.1.0\n\n### Minor Changes\n\n- Prior host release.\n",
  );
  await writeChangeset(directory, "migration", {
    syntax: "minor",
    "expression-syntax": "minor",
    "expression-editor": "minor",
    host: "patch",
    "language-service": "patch",
  });
  if (withCodeMirror) await writeChangeset(directory, "codemirror", { codemirror: "patch" });
  run(directory, ["git", "init", "-q"]);
  return commitFixture(directory, "source fixture");
}

async function writeChangeset(
  directory: string,
  name: string,
  releases: Record<string, "minor" | "patch">,
): Promise<void> {
  const entries = Object.entries(releases).map(([slug, bump]) => `"@kalada/${slug}": ${bump}`);
  await writeFile(
    join(directory, `.changeset/${name}.md`),
    `---\n${entries.join("\n")}\n---\n\nFixture release: ${name}.\n`,
  );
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
    await writeChangeset(directory, "canonical-patch", { "expression-syntax": "patch" });
    const nextBase = commitFixture(directory, "canonical patch source fixture");
    expect(Object.fromEntries(await generateAndValidate(directory, nextBase))).toEqual({
      "@kalada/expression-syntax": "0.1.1",
    });
    const ls = JSON.parse(
      await readFile(join(directory, "packages/language-service/package.json"), "utf8"),
    );
    expect(ls.dependencies["@kalada/expression-syntax"]).toBe("^0.1.0");
    const released = run(directory, ["git", "rev-parse", "HEAD"]);
    expect(await readReleasePlan(directory)).toEqual([]);
    expect(() => validateReleaseIntegrity(directory, released)).toThrow(
      "must consume at least one Changeset",
    );
  } finally {
    await rm(directory, { recursive: true, force: true });
  }
});

it("does not manufacture CodeMirror/adapter bumps for the original five-package plan", async () => {
  const directory = await mkdtemp(join(tmpdir(), "kalada-migration-no-dependent-bump-"));
  try {
    const base = await fixture(directory, false);
    const approved = await generateAndValidate(directory, base);
    expect([...approved.keys()].sort()).toEqual([
      "@kalada/expression-editor",
      "@kalada/expression-syntax",
      "@kalada/host",
      "@kalada/language-service",
      "@kalada/syntax",
    ]);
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
    await writeManifest(path, manifest);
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
    for (const [path, originalText, replacement] of [
      ["package.json", "^0.1.0", "^0.0.0"],
      ["CHANGELOG.md", "Updated dependencies [", "Updated dependencies [deadbee"],
      ["CHANGELOG.md", "Fixture release: migration.", "Unexpected release note."],
      ["CHANGELOG.md", "Prior host release.", "Rewritten host history."],
    ] as const) {
      const target = join(directory, "packages/host", path);
      const original = await readFile(target, "utf8");
      expect(original).toContain(originalText);
      await writeFile(target, original.replace(originalText, replacement));
      expect(() => validateReleaseIntegrity(directory, base)).toThrow();
      await writeFile(target, original);
    }
    await mkdir(join(directory, "packages/core/src"), { recursive: true });
    await writeFile(
      join(directory, "packages/core/src/unapproved.ts"),
      "export const unapproved = true;\n",
    );
    commitFixture(directory, "unauthorized fixture artifact");
    expect(() => validateReleaseIntegrity(directory, base)).toThrow(
      "missing or unexpected artifacts",
    );
  } finally {
    await rm(directory, { recursive: true, force: true });
  }
});
