import { spawnSync } from "node:child_process";
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { prepareSmokeRelease } from "./prepare-smoke-release.js";

const root = resolve(import.meta.dirname, "..");
const directory = await mkdtemp(join(tmpdir(), "kalada-router-evolution-"));

try {
  await prepareSmokeRelease(root, directory);
  await writeFile(
    join(directory, ".changeset/subsequent-canonical.md"),
    '---\n"@kalada/expression-syntax": patch\n---\n\nExercise an unrelated subsequent release with unchanged routing.\n',
  );
  const result = spawnSync(
    "bun",
    [
      resolve(root, "scripts/provider-routing-packed-consumers.ts"),
      `--workspace=${directory}`,
      "--expect-unchanged-router",
    ],
    { cwd: root, encoding: "utf8", env: process.env },
  );
  if (result.error) throw result.error;
  if (result.status !== 0) throw new Error(result.stdout + result.stderr);
  console.log(result.stdout.trim());
  console.log("Subsequent canonical patch, unchanged router packed consumer boundary passed");
} finally {
  await rm(directory, { recursive: true, force: true });
}
