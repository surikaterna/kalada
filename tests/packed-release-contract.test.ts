import { describe, expect, it } from "vitest";
import {
  assertPackedDependencies,
  assertPackedDependency,
  assertPackedVersion,
  assertRouterRelease,
} from "../scripts/packed-release-contract.js";

const router = (version: string) => ({ name: "@kalada/provider-routing", version });

it("rejects missing canonical edges and accidental expression dependencies in neutral routing", () => {
  const versions = new Map([
    ["@kalada/core", "0.6.0"],
    ["@kalada/expression-syntax", "0.1.0"],
  ]);
  expect(() =>
    assertPackedDependencies("@kalada/provider-routing", undefined, versions),
  ).not.toThrow();
  expect(() =>
    assertPackedDependencies("@kalada/host", { "@kalada/core": "^0.6.0" }, versions),
  ).toThrow();
  expect(() =>
    assertPackedDependencies("@kalada/provider-routing", { "@kalada/core": "^0.6.0" }, versions),
  ).toThrow();
});

describe("packed router release plan admission", () => {
  it("separately proves bootstrap advances to the first public floor", () => {
    expect(() => assertRouterRelease(router("0.0.0"), router("0.1.0"), "0.1.0")).not.toThrow();
    expect(() => assertRouterRelease(router("0.0.0"), router("0.0.0"), "0.0.0")).toThrow();
  });

  it("accepts unchanged routing only at the actual expected version", () => {
    expect(() => assertRouterRelease(router("0.1.0"), router("0.1.0"), "0.1.0")).not.toThrow();
    expect(() => assertRouterRelease(router("0.1.0"), router("0.1.0"), "0.1.1")).toThrow();
    expect(() => assertRouterRelease(router("0.1.0"), router("0.1.1"), "0.1.0")).toThrow();
  });

  it("rejects regressing, malformed and wrong-identity generated routers", () => {
    expect(() => assertRouterRelease(router("0.2.0"), router("0.1.0"), "0.1.0")).toThrow();
    expect(() => assertRouterRelease(router("invalid"), router("0.1.0"), "0.1.0")).toThrow();
    expect(() =>
      assertRouterRelease(router("0.1.0"), { name: "@kalada/core", version: "0.6.0" }, "0.6.0"),
    ).toThrow();
    expect(() =>
      assertPackedVersion("@kalada/provider-routing", "0.1.0-beta.1", "0.1.0-beta.1"),
    ).toThrow();
  });
});

it("accepts compatible existing floors for later patches without requiring unrelated bumps", () => {
  expect(() => assertPackedDependency("@kalada/core", "^0.6.0", "0.6.1")).not.toThrow();
  expect(() =>
    assertPackedDependency("@kalada/expression-syntax", "^0.1.0", "0.1.1"),
  ).not.toThrow();
});

it.each([
  ["@kalada/expression-syntax", "^0.0.0", "0.0.0"],
  ["@kalada/core", "^0.5.0", "0.5.0"],
  ["@kalada/expression-syntax", "^0.1.0", "0.2.0"],
  ["@kalada/expression-syntax", "workspace:*", "0.1.0"],
  ["@kalada/expression-syntax", "*", "0.1.0"],
  ["@kalada/syntax", "^0.2.0", "0.2.0"],
])("rejects a wrong graph or waived floor %s@%s", (name, range, version) => {
  expect(() => assertPackedDependency(name, range, version)).toThrow();
});
