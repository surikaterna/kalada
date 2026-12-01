import { spawnSync } from "node:child_process";
import { cp, mkdtemp, rm, symlink, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { copyChangesetReleaseWorkspace, hasPendingReleases } from "./smoke-release-workspace.js";

const root = resolve(import.meta.dirname, "..");

function run(command: string[], cwd: string): void {
  const [executable, ...args] = command;
  if (!executable) throw new Error("Missing executable");
  const result = spawnSync(executable, args, { cwd, encoding: "utf8", env: process.env });
  if (result.error) throw result.error;
  if (result.status !== 0)
    throw new Error(`${command.join(" ")} failed:\n${result.stdout}${result.stderr}`);
  console.log(result.stdout.trim());
}

async function exerciseBoundaries(directory: string): Promise<void> {
  for (const name of ["scripts", "tests", ".github", "tsconfig.json", "vitest.config.ts"])
    await cp(join(root, name), join(directory, name), { recursive: true });
  await symlink(join(root, "node_modules"), join(directory, "node_modules"), "dir");
  run(
    [
      resolve(root, "node_modules/.bin/vitest"),
      "run",
      "tests/architecture.test.ts",
      "tests/expression-editor-boundary.test.ts",
      "tests/expression-syntax-compatibility.test.ts",
    ],
    directory,
  );
  run(
    ["bun", resolve(root, "scripts/language-service-package-smoke.ts"), `--workspace=${directory}`],
    root,
  );
}

async function subsequentRelease(bump: "patch" | "minor", editorPatch = true): Promise<void> {
  const directory = await mkdtemp(join(tmpdir(), "kalada-expression-evolution-"));
  try {
    await copyChangesetReleaseWorkspace(root, directory);
    if (await hasPendingReleases(directory))
      run([resolve(root, "node_modules/.bin/changeset"), "version"], directory);
    await writeFile(
      join(directory, ".changeset/subsequent-expression.md"),
      `---\n"@kalada/expression-syntax": ${bump}\n${editorPatch ? '"@kalada/expression-editor": patch\n' : ""}---\n\nExercise a subsequent release without changing APIs.\n`,
    );
    run([resolve(root, "node_modules/.bin/changeset"), "version"], directory);
    await exerciseBoundaries(directory);
    run(
      [
        "bun",
        resolve(root, "scripts/expression-editor-package-smoke.ts"),
        `--workspace=${directory}`,
      ],
      root,
    );
    console.log(
      `Subsequent canonical ${bump}${editorPatch ? "/editor patch" : " only"} boundary/LS/editor gates passed`,
    );
  } finally {
    await rm(directory, { recursive: true, force: true });
  }
}

await subsequentRelease("patch");
await subsequentRelease("minor");
await subsequentRelease("patch", false);
