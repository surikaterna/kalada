import { createRequire } from "node:module";

const require = createRequire(import.meta.resolve("@changesets/cli"));
const { valid, gte, satisfies, minVersion } = require("semver") as {
  valid(version: string): string | null;
  gte(version: string, minimum: string): boolean;
  satisfies(version: string, range: string): boolean;
  minVersion(range: string): { version: string } | null;
};

const floors: Readonly<Record<string, string>> = {
  "@kalada/provider-routing": "0.1.0",
  "@kalada/core": "0.6.0",
  "@kalada/expression-syntax": "0.1.0",
  "@kalada/host": "0.1.0",
  "@kalada/language-service": "0.1.0",
};

const edges: Readonly<Record<string, readonly string[]>> = {
  "@kalada/provider-routing": [],
  "@kalada/core": [],
  "@kalada/expression-syntax": ["@kalada/core"],
  "@kalada/host": ["@kalada/core", "@kalada/expression-syntax"],
  "@kalada/language-service": ["@kalada/core", "@kalada/expression-syntax", "@kalada/host"],
};

export function assertPackedVersion(name: string, version: string, expected: string): void {
  const floor = floors[name];
  if (!floor || !/^\d+\.\d+\.\d+$/u.test(version) || !valid(version) || !gte(version, floor))
    throw new Error(`Invalid packed release identity/floor: ${name}@${version}`);
  if (version !== expected) throw new Error(`Packed version differs from Changesets plan: ${name}`);
}

export function assertRouterRelease(
  source: { name: string; version: string },
  generated: { name: string; version: string },
  expected: string,
): void {
  if (source.name !== "@kalada/provider-routing" || generated.name !== source.name)
    throw new Error("Unexpected router identity");
  assertPackedVersion(generated.name, generated.version, expected);
  if (!valid(source.version) || !gte(generated.version, source.version))
    throw new Error("Router release version regressed");
}

export function assertPackedDependency(name: string, range: unknown, version?: string): void {
  const floor = floors[name];
  if (!floor || typeof range !== "string" || !/^\^\d+\.\d+\.\d+$/u.test(range))
    throw new Error(`Unexpected dependency/range: ${name}@${range}`);
  const minimum = minVersion(range);
  if (!version || !minimum || !gte(minimum.version, floor) || !satisfies(version, range))
    throw new Error(`Dependency floor/installed version mismatch: ${name}@${range}, ${version}`);
}

export function assertPackedDependencies(
  name: string,
  dependencies: Record<string, string> | undefined,
  versions: ReadonlyMap<string, string>,
): void {
  const expected = edges[name];
  const actual = Object.keys(dependencies ?? {}).sort();
  if (!expected || JSON.stringify(actual) !== JSON.stringify(expected))
    throw new Error(`Unexpected packed dependency edges: ${name}`);
  for (const dependency of actual)
    assertPackedDependency(dependency, dependencies?.[dependency], versions.get(dependency));
}
