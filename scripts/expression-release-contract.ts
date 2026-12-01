import { createRequire } from "node:module";

const require = createRequire(import.meta.resolve("@changesets/cli"));
const { satisfies, gte, minVersion } = require("semver") as {
  satisfies(version: string, range: string): boolean;
  gte(version: string, minimum: string): boolean;
  minVersion(range: string): { version: string } | null;
};

/** Classification first ships in canonical 0.1.0; later release lines must retain that floor. */
export function assertExpressionSyntaxDependency(
  dependencies: Record<string, string>,
  canonicalVersion: string | undefined,
): void {
  const range = dependencies["@kalada/expression-syntax"];
  if (!range || !/^\^\d+\.\d+\.\d+$/u.test(range))
    throw new Error("Canonical dependency must be a versioned caret range");
  const minimum = minVersion(range);
  if (
    !minimum ||
    !canonicalVersion ||
    !gte(minimum.version, "0.1.0") ||
    !satisfies(canonicalVersion, range)
  )
    throw new Error(
      `Canonical dependency floor/installed version mismatch: ${range}, ${canonicalVersion}`,
    );
}

/** Bootstrap workspaces use 0.0.0; public caret floors must retain API availability. */
export function assertWorkspaceCaret(range: unknown, version: string, floor: string): void {
  if (version === "0.0.0") {
    if (range !== "^0.0.0") throw new Error("Invalid bootstrap workspace range");
    return;
  }
  if (typeof range !== "string" || !/^\^\d+\.\d+\.\d+$/u.test(range))
    throw new Error("Expected a versioned caret dependency");
  const minimum = minVersion(range);
  if (!minimum || !gte(minimum.version, floor) || !satisfies(version, range))
    throw new Error(`Dependency floor/version mismatch: ${range}, ${version}`);
}
