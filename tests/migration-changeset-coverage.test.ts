import { execFileSync } from "node:child_process";
import { readdir, readFile } from "node:fs/promises";
import { join, resolve } from "node:path";
import { parseChangesetFile } from "@changesets/parse";
import { expect, it } from "vitest";
import { affectedPackages } from "../scripts/changeset-policy/manifests.js";
import type { DiffEntry } from "../scripts/changeset-policy/types.js";

const root = resolve(import.meta.dirname, "..");

it("covers publishable changes in the actual tracked and untracked migration scope", async () => {
  const manifests = new Map<string, { name: string; path: string }>();
  for (const name of await readdir(join(root, "packages"))) {
    const path = `packages/${name}/package.json`;
    const manifest = JSON.parse(await readFile(join(root, path), "utf8"));
    if (!manifest.private) manifests.set(`packages/${name}`, { name: manifest.name, path });
  }
  const tracked = execFileSync("git", ["diff", "HEAD", "--name-only", "--no-renames", "-z"], {
    cwd: root,
    encoding: "utf8",
  });
  const untracked = execFileSync("git", ["ls-files", "--others", "--exclude-standard", "-z"], {
    cwd: root,
    encoding: "utf8",
  });
  const entries: DiffEntry[] = (tracked + untracked)
    .split("\0")
    .filter(Boolean)
    .map((path) => ({ path, status: "M", baseMode: "100644", headMode: "100644" }));
  const affected = affectedPackages(entries, manifests);
  const declared = new Set<string>();
  for (const file of (await readdir(join(root, ".changeset"))).filter((name) =>
    name.endsWith(".md"),
  )) {
    const changeset = parseChangesetFile(await readFile(join(root, ".changeset", file), "utf8"));
    for (const release of changeset.releases) declared.add(release.name);
  }
  expect([...affected].filter((name) => !declared.has(name))).toEqual([]);
  console.log(`Dirty-scope Changeset coverage: ${[...affected].sort().join(", ")}`);
});
