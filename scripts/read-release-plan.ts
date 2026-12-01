import { readFile } from "node:fs/promises";
import { createRequire } from "node:module";
import { join } from "node:path";

interface Release {
  readonly name: string;
  readonly oldVersion: string;
  readonly newVersion: string;
  readonly type: string;
}

/** Uses the installed CLI's own planning dependencies, without Git status or version writes. */
export async function readReleasePlan(directory: string): Promise<readonly Release[]> {
  const require = createRequire(import.meta.resolve("@changesets/cli"));
  const { getPackages } = require("@manypkg/get-packages");
  const { readConfig } = require("@changesets/config");
  const { readChangesets } = require("@changesets/read");
  const { assembleReleasePlan } = require("@changesets/assemble-release-plan");
  const { readPreState } = require("@changesets/pre");
  const packages = await getPackages(directory);
  const validation = await readConfig(directory, packages);
  if (validation.errors) throw new Error(`Invalid Changesets config: ${validation.errors}`);
  const config = validation.config;
  const changesets = await readChangesets(directory);
  return assembleReleasePlan(changesets, packages, config, await readPreState(directory)).releases;
}

export async function plannedVersion(
  directory: string,
  name: string,
  releases: readonly Release[],
): Promise<string> {
  const manifest = JSON.parse(
    await readFile(join(directory, "packages", name, "package.json"), "utf8"),
  );
  return releases.find((release) => release.name === manifest.name)?.newVersion ?? manifest.version;
}
