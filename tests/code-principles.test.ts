import { readdir, readFile } from "node:fs/promises";
import { extname, resolve } from "node:path";
import * as ts from "typescript";
import { describe, expect, it } from "vitest";

const sourceRoots = [
  resolve(import.meta.dirname, "../packages/adapter-scheman/src"),
  resolve(import.meta.dirname, "../packages/codemirror/src"),
  resolve(import.meta.dirname, "../packages/core/src"),
  resolve(import.meta.dirname, "../packages/expression-editor/src"),
  resolve(import.meta.dirname, "../packages/expression-syntax/src"),
  resolve(import.meta.dirname, "../packages/host/src"),
  resolve(import.meta.dirname, "../packages/language-service/src"),
  resolve(import.meta.dirname, "../packages/projection/src"),
  resolve(import.meta.dirname, "../packages/syntax/src"),
  resolve(import.meta.dirname, "../scripts/changeset-policy"),
];
const additionalSources = [
  resolve(import.meta.dirname, "../scripts/expression-editor-package-smoke.ts"),
  resolve(import.meta.dirname, "../scripts/read-release-plan.ts"),
  resolve(import.meta.dirname, "../scripts/expression-release-contract.ts"),
  resolve(import.meta.dirname, "../scripts/expression-release-evolution-smoke.ts"),
  resolve(import.meta.dirname, "../scripts/prepare-smoke-release.ts"),
  resolve(import.meta.dirname, "../scripts/packed-release-contract.ts"),
  resolve(import.meta.dirname, "../scripts/provider-routing-release-evolution-smoke.ts"),
  resolve(import.meta.dirname, "../scripts/provider-routing-packed-consumers.ts"),
  resolve(import.meta.dirname, "../scripts/syntax-package-smoke.ts"),
  resolve(import.meta.dirname, "../scripts/release-integrity.ts"),
  resolve(import.meta.dirname, "../scripts/release-plan-snapshot.ts"),
];
const nestedKinds = new Set([
  ts.SyntaxKind.ForStatement,
  ts.SyntaxKind.ForInStatement,
  ts.SyntaxKind.ForOfStatement,
  ts.SyntaxKind.IfStatement,
  ts.SyntaxKind.SwitchStatement,
  ts.SyntaxKind.TryStatement,
  ts.SyntaxKind.WhileStatement,
  ts.SyntaxKind.DoStatement,
]);

async function sourceFiles(directory: string): Promise<string[]> {
  const entries = await readdir(directory, { withFileTypes: true });
  const paths = await Promise.all(
    entries.map((entry) => {
      const path = resolve(directory, entry.name);
      return entry.isDirectory() ? sourceFiles(path) : [path];
    }),
  );
  return paths
    .flat()
    .filter((path) => [".ts", ".tsx"].includes(extname(path)))
    .filter((path) => !path.endsWith(".test.ts") && !path.includes("/__tests__/"));
}

function nestingDepth(node: ts.Node, depth = 0): number {
  const nextDepth = nestedKinds.has(node.kind) ? depth + 1 : depth;
  let maximum = nextDepth;
  node.forEachChild((child) => {
    maximum = Math.max(maximum, nestingDepth(child, nextDepth));
  });
  return maximum;
}

function functions(file: ts.SourceFile): ts.SignatureDeclaration[] {
  const found: ts.SignatureDeclaration[] = [];
  function visit(node: ts.Node): void {
    if (ts.isFunctionLike(node)) found.push(node);
    node.forEachChild(visit);
  }
  file.forEachChild(visit);
  return found;
}

describe("production code principles", () => {
  it("limits file and function size and nesting", async () => {
    const paths = [
      ...(await Promise.all(sourceRoots.map(sourceFiles))).flat(),
      ...additionalSources,
    ];
    for (const path of paths) {
      const text = await readFile(path, "utf8");
      const file = ts.createSourceFile(path, text, ts.ScriptTarget.Latest, true);
      expect(text.split("\n").length, `${path} lines`).toBeLessThanOrEqual(400);
      for (const fn of functions(file)) {
        const lines =
          file.getLineAndCharacterOfPosition(fn.end).line -
          file.getLineAndCharacterOfPosition(fn.getStart(file)).line +
          1;
        expect(lines, `${path} function lines`).toBeLessThanOrEqual(50);
        expect(nestingDepth(fn), `${path} nesting`).toBeLessThanOrEqual(3);
      }
    }
  });
});
