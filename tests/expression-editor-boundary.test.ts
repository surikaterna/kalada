import { readdir, readFile } from "node:fs/promises";
import { resolve } from "node:path";
import * as ts from "typescript";
import { describe, expect, it } from "vitest";
import { assertWorkspaceCaret } from "../scripts/expression-release-contract.js";
import { isModuleCall, moduleSpecifier } from "./module-specifiers.js";

const root = resolve(import.meta.dirname, "..");

async function production(directory: string): Promise<string[]> {
  const entries = await readdir(directory, { withFileTypes: true });
  const groups = await Promise.all(
    entries
      .filter((entry) => entry.name !== "__tests__")
      .map((entry) => {
        const path = resolve(directory, entry.name);
        return entry.isDirectory() ? production(path) : entry.name.endsWith(".ts") ? [path] : [];
      }),
  );
  return groups.flat();
}

describe("expression-editor package boundary", () => {
  it("has exactly the syntax runtime dependency and state/view peers", async () => {
    const manifest = JSON.parse(
      await readFile(resolve(root, "packages/expression-editor/package.json"), "utf8"),
    );
    expect(manifest.name).toBe("@kalada/expression-editor");
    const syntax = JSON.parse(
      await readFile(resolve(root, "packages/expression-syntax/package.json"), "utf8"),
    );
    expect(manifest.version).toMatch(/^\d+\.\d+\.\d+$/u);
    expect(Object.keys(manifest.dependencies)).toEqual(["@kalada/expression-syntax"]);
    assertWorkspaceCaret(
      manifest.dependencies["@kalada/expression-syntax"],
      syntax.version,
      "0.1.0",
    );
    expect(manifest.peerDependencies).toEqual({
      "@codemirror/state": "^6.7.6",
      "@codemirror/view": "^6.43.13",
    });
    expect(manifest.sideEffects).toBe(false);
    expect(manifest.optionalDependencies).toBeUndefined();
    expect(manifest.private).toBeUndefined();
  });

  it("allows only local modules and public syntax/state/view imports in all source forms", async () => {
    for (const path of await production(resolve(root, "packages/expression-editor/src"))) {
      const source = await readFile(path, "utf8");
      const file = ts.createSourceFile(path, source, ts.ScriptTarget.Latest, true);
      function visit(node: ts.Node) {
        const specifier = moduleSpecifier(node);
        if (isModuleCall(node)) expect(specifier, path).toBeDefined();
        if (specifier) {
          expect(ts.isStringLiteral(specifier), path).toBe(true);
          const text = ts.isStringLiteral(specifier) ? specifier.text : "";
          expect(
            text.startsWith("./") ||
              ["@kalada/expression-syntax", "@codemirror/state", "@codemirror/view"].includes(text),
            `${path}: ${text}`,
          ).toBe(true);
        }
        ts.forEachChild(node, visit);
      }
      visit(file);
      expect(source).not.toMatch(
        /\b(?:document|window|process|Buffer)\s*\.|\beval\s*\(|\bFunction\s*\(|\.evaluate\s*\(/u,
      );
    }
  });

  it("keeps classification headless and without parser, lexer, or semantic authority", async () => {
    const source = await readFile(
      resolve(root, "packages/expression-syntax/src/classification.ts"),
      "utf8",
    );
    expect(source).not.toMatch(
      /parseKalada|\blex\s*\(|\b(?:document|window|process|Buffer)\s*\.|@codemirror|\.evaluate\s*\(|new\s+Function/u,
    );
    const syntaxConfig = JSON.parse(
      await readFile(resolve(root, "packages/expression-syntax/tsconfig.json"), "utf8"),
    );
    expect(syntaxConfig.compilerOptions.lib).toBeUndefined();
  });

  it("gates the new publishable artifact in CI and before release", async () => {
    for (const name of ["ci.yml", "release.yml"]) {
      const workflow = await readFile(resolve(root, ".github/workflows", name), "utf8");
      for (const command of [
        "bun run expression-editor:smoke",
        "bun run expression-editor:browser-smoke",
        "bun run expression-syntax:smoke",
        "bun run expression-syntax:browser-smoke",
      ]) {
        expect(workflow.split(`${command}\n`)).toHaveLength(2);
        if (name === "release.yml")
          expect(workflow.indexOf(command)).toBeLessThan(workflow.indexOf("publish-script:"));
      }
      expect(workflow).not.toContain("bun run syntax:");
    }
    const manifest = JSON.parse(
      await readFile(resolve(root, "packages/expression-editor/package.json"), "utf8"),
    );
    if (manifest.version === "0.0.0") {
      const changeset = await readFile(
        resolve(root, ".changeset/expression-highlighting.md"),
        "utf8",
      );
      expect(changeset).not.toContain("@kalada/syntax");
      expect(changeset).toContain('"@kalada/expression-syntax": minor');
      expect(changeset).toContain('"@kalada/expression-editor": minor');
    }
  });
});
