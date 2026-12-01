import { spawnSync } from "node:child_process";
import { mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { expect, it } from "vitest";
import {
  assertExpressionSyntaxDependency,
  assertWorkspaceCaret,
} from "../scripts/expression-release-contract.js";
import { plannedVersion, readReleasePlan } from "../scripts/read-release-plan.js";

const root = resolve(import.meta.dirname, "..");

it("retains a compatible public caret floor while rejecting bootstrap floors after release", () => {
  expect(() => assertWorkspaceCaret("^0.1.0", "0.1.1", "0.1.0")).not.toThrow();
  for (const range of ["^0.0.0", "*", "workspace:*", "^0.2.0"])
    expect(() => assertWorkspaceCaret(range, "0.1.1", "0.1.0")).toThrow();
});

it("plans the bootstrap release read-only without changing source versions", async () => {
  const path = resolve(root, "packages/expression-editor/package.json");
  const before = await readFile(path, "utf8");
  const manifest = JSON.parse(before);
  const plan = await readReleasePlan(root);
  if (manifest.version === "0.0.0") {
    const versions = Object.fromEntries(plan.map(({ name, newVersion }) => [name, newVersion]));
    expect(versions).toMatchObject({
      "@kalada/expression-syntax": "0.1.0",
      "@kalada/syntax": "0.2.0",
      "@kalada/expression-editor": "0.1.0",
      "@kalada/host": "0.1.1",
      "@kalada/language-service": "0.1.1",
    });
    expect(manifest.dependencies).toEqual({ "@kalada/expression-syntax": "^0.0.0" });
  }
  expect(await readFile(path, "utf8")).toBe(before);
});

async function subsequentFixture(directory: string, bump: string): Promise<void> {
  await mkdir(join(directory, ".changeset"));
  await writeFile(
    join(directory, "package.json"),
    JSON.stringify({
      name: "fixture",
      private: true,
      packageManager: "bun@1.4.2",
      workspaces: ["packages/*"],
    }),
  );
  await writeFile(join(directory, "bun.lock"), await readFile(join(root, "bun.lock")));
  await writeFile(
    join(directory, ".changeset/config.json"),
    await readFile(join(root, ".changeset/config.json")),
  );
  for (const [name, version, dependencies] of [
    ["expression-syntax", "0.1.3", {}],
    ["expression-editor", "0.1.2", { "@kalada/expression-syntax": "^0.1.3" }],
    ["syntax", "0.2.1", { "@kalada/expression-syntax": "^0.1.3" }],
  ] as const) {
    await mkdir(join(directory, "packages", name), { recursive: true });
    await writeFile(
      join(directory, "packages", name, "package.json"),
      JSON.stringify({ name: `@kalada/${name}`, version, dependencies }),
    );
  }
  await writeFile(
    join(directory, ".changeset/next.md"),
    `---\n"@kalada/expression-syntax": ${bump}\n"@kalada/expression-editor": patch\n---\n\nNext release.\n`,
  );
}

it.each(["patch", "minor"])(
  "accepts a subsequent canonical %s and editor patch release",
  async (bump) => {
    const directory = await mkdtemp(join(tmpdir(), "kalada-expression-plan-"));
    try {
      await subsequentFixture(directory, bump);
      const plan = await readReleasePlan(directory);
      const canonicalVersion = await plannedVersion(directory, "expression-syntax", plan);
      expect(canonicalVersion).toBe(bump === "patch" ? "0.1.4" : "0.2.0");
      expect(await plannedVersion(directory, "expression-editor", plan)).toBe("0.1.3");
      const result = spawnSync(resolve(root, "node_modules/.bin/changeset"), ["version"], {
        cwd: directory,
        encoding: "utf8",
      });
      expect(result.status, result.stdout + result.stderr).toBe(0);
      for (const name of ["expression-editor", "syntax"]) {
        const manifest = JSON.parse(
          await readFile(join(directory, "packages", name, "package.json"), "utf8"),
        );
        expect(() =>
          assertExpressionSyntaxDependency(manifest.dependencies, canonicalVersion),
        ).not.toThrow();
      }
    } finally {
      await rm(directory, { recursive: true, force: true });
    }
  },
);

it.each(["^0.0.0", "*", "workspace:*", "^0.1.0 || ^0.0.0", "file:canonical.tgz", "^0.2.0"])(
  "rejects an unavailable or waived public floor %s",
  (range) =>
    expect(() =>
      assertExpressionSyntaxDependency({ "@kalada/expression-syntax": range }, "0.1.4"),
    ).toThrow(),
);
