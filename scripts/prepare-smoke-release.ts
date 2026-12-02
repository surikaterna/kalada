import { spawnSync } from "node:child_process";
import { readFile } from "node:fs/promises";
import { join, resolve } from "node:path";
import { assertExpressionSyntaxDependency } from "./expression-release-contract.js";
import { readReleasePlan } from "./read-release-plan.js";
import { copyChangesetReleaseWorkspace, hasPendingReleases } from "./smoke-release-workspace.js";

/** Generate only in a disposable copy, including every pending package and propagated bump. */
export async function prepareSmokeRelease(root: string, directory: string): Promise<void> {
  await copyChangesetReleaseWorkspace(root, directory);
  const plan = await readReleasePlan(directory);
  if (await hasPendingReleases(directory)) {
    const result = spawnSync(resolve(root, "node_modules/.bin/changeset"), ["version"], {
      cwd: directory,
      encoding: "utf8",
    });
    if (result.error) throw result.error;
    if (result.status !== 0) throw new Error(result.stdout + result.stderr);
  }
  for (const release of plan) {
    const name = release.name.replace("@kalada/", "");
    if (release.type === "none") continue;
    const manifest = JSON.parse(
      await readFile(join(directory, "packages", name, "package.json"), "utf8"),
    );
    if (manifest.version !== release.newVersion) throw new Error(`Release plan mismatch: ${name}`);
  }
  const canonical = JSON.parse(
    await readFile(join(directory, "packages/expression-syntax/package.json"), "utf8"),
  );
  const host = JSON.parse(await readFile(join(directory, "packages/host/package.json"), "utf8"));
  assertExpressionSyntaxDependency(host.dependencies, canonical.version);
}
