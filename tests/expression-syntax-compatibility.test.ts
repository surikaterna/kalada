import { readdir, readFile } from "node:fs/promises";
import { resolve } from "node:path";
import * as canonical from "@kalada/expression-syntax";
import * as legacy from "@kalada/syntax";
import * as ts from "typescript";
import { expect, it } from "vitest";
import { assertWorkspaceCaret } from "../scripts/expression-release-contract.js";
import { isModuleCall, moduleSpecifier } from "./module-specifiers.js";

const root = resolve(import.meta.dirname, "..");

it("keeps canonical syntax headless and independent of the deprecated name", async () => {
  const directory = resolve(root, "packages/expression-syntax/src");
  for (const name of (await readdir(directory)).filter((name) => name.endsWith(".ts"))) {
    const source = await readFile(resolve(directory, name), "utf8");
    const file = ts.createSourceFile(name, source, ts.ScriptTarget.Latest, true);
    function visit(node: ts.Node): void {
      const specifier = moduleSpecifier(node);
      if (isModuleCall(node)) expect(specifier, name).toBeDefined();
      if (specifier) {
        expect(ts.isStringLiteral(specifier), name).toBe(true);
        const text = ts.isStringLiteral(specifier) ? specifier.text : "";
        expect(text.startsWith("./") || text === "@kalada/core", `${name}: ${text}`).toBe(true);
      }
      ts.forEachChild(node, visit);
    }
    visit(file);
    expect(source, name).not.toMatch(
      /\b(?:window|process|Buffer)\s*\.|\bdocument\.(?:createElement|querySelector|getElementById)|@codemirror/u,
    );
  }
});

it("keeps the compatibility source a public-only re-export with no implementation", async () => {
  expect(
    (await readdir(resolve(root, "packages/syntax/src"))).filter((name) => name !== "__tests__"),
  ).toEqual(["index.ts"]);
  expect(await readFile(resolve(root, "packages/syntax/src/index.ts"), "utf8")).toBe(
    'export * from "@kalada/expression-syntax";\n',
  );
  const manifest = JSON.parse(
    await readFile(resolve(root, "packages/syntax/package.json"), "utf8"),
  );
  const target = JSON.parse(
    await readFile(resolve(root, "packages/expression-syntax/package.json"), "utf8"),
  );
  expect(Object.keys(manifest.dependencies)).toEqual(["@kalada/expression-syntax"]);
  assertWorkspaceCaret(manifest.dependencies["@kalada/expression-syntax"], target.version, "0.1.0");
  expect(Object.keys(manifest.exports)).toEqual([".", "./package.json"]);
});

it("shares public functions and provenance across old and canonical source imports", () => {
  expect(Object.keys(legacy).sort()).toEqual(Object.keys(canonical).sort());
  expect(legacy.parseKaladaV1Expression).toBe(canonical.parseKaladaV1Expression);
  for (const [parser, consumer] of [
    [legacy, canonical],
    [canonical, legacy],
  ] as const) {
    const parsed = parser.parseKaladaV1Expression("1 + 2");
    expect(consumer.lowerKaladaV1Expression(parsed).ok).toBe(true);
    expect(consumer.queryKaladaV1Semantics(parsed).nodes.length).toBeGreaterThan(0);
    expect(consumer.lowerKaladaV1Expression(structuredClone(parsed)).ok).toBe(false);
    const guest = parser.experimentalParseKaladaV1GuestExpressionPrefix("{1 + 2}TAIL", 1);
    expect(guest.ok).toBe(true);
    if (!guest.parsed) throw new Error("Missing guest parse");
    expect(consumer.lowerKaladaV1Expression(guest.parsed).ok).toBe(true);
    expect(Object.isFrozen(guest.parsed)).toBe(true);
  }
});
