import {
  mkdir,
  mkdtemp,
  readdir,
  readFile,
  realpath,
  rm,
  symlink,
  writeFile,
} from "node:fs/promises";
import { tmpdir } from "node:os";
import { dirname, isAbsolute, relative, resolve } from "node:path";
import * as ts from "typescript";
import { describe, expect, it } from "vitest";
import { assertWorkspaceCaret } from "../scripts/expression-release-contract.js";
import { importsModule, isModuleCall, moduleSpecifier } from "./module-specifiers.js";

const root = resolve(import.meta.dirname, "..");
const codeMirror = resolve(root, "packages/codemirror");
const core = resolve(root, "packages/core");
const expressionSyntax = resolve(root, "packages/expression-syntax");
const host = resolve(root, "packages/host");
const languageService = resolve(root, "packages/language-service");

function insidePackage(packageRoot: string, path: string): boolean {
  const offset = relative(packageRoot, path);
  return offset !== ".." && !offset.startsWith("../") && !isAbsolute(offset);
}

async function existingRealpath(path: string): Promise<string | undefined> {
  try {
    return await realpath(path);
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === "ENOENT") return undefined;
    throw error;
  }
}

async function routingSpecifierForbidden(
  specifier: string,
  filePath: string,
  packageRoot: string,
): Promise<boolean> {
  if (!specifier.startsWith(".") && !isAbsolute(specifier))
    return /@kalada\/|core|syntax|host|codemirror|editor|evaluate/iu.test(specifier);
  const target = resolve(dirname(filePath), specifier);
  if (!insidePackage(packageRoot, target)) return true;
  const root = await realpath(packageRoot);
  const parent = await existingRealpath(dirname(target));
  if (!parent || !insidePackage(root, parent)) return true;
  // NodeNext source imports use .js specifiers for .ts files; check either existing target.
  const sourceTarget = target.endsWith(".js") ? `${target.slice(0, -3)}.ts` : target;
  for (const path of [target, sourceTarget]) {
    const actual = await existingRealpath(path);
    if (actual && !insidePackage(root, actual)) return true;
  }
  return false;
}

async function forbiddenRoutingImport(
  filePath: string,
  source: string,
  packageRoot: string,
): Promise<boolean> {
  const file = ts.createSourceFile(filePath, source, ts.ScriptTarget.Latest, true);
  const specifiers: string[] = [];
  let nonliteral = false;
  function visit(node: ts.Node): void {
    const specifier = moduleSpecifier(node);
    if (isModuleCall(node) && !specifier) nonliteral = true;
    if (specifier) {
      if (ts.isStringLiteral(specifier)) specifiers.push(specifier.text);
      else nonliteral = true;
    }
    ts.forEachChild(node, visit);
  }
  visit(file);
  if (nonliteral) return true;
  for (const specifier of specifiers) {
    if (await routingSpecifierForbidden(specifier, filePath, packageRoot)) return true;
  }
  return false;
}

async function routingProductionFiles(directory: string): Promise<string[]> {
  const entries = await readdir(directory, { withFileTypes: true });
  const paths = await Promise.all(
    entries.map(async (entry) => {
      const path = resolve(directory, entry.name);
      if (entry.isDirectory()) return routingProductionFiles(path);
      return entry.name.endsWith(".ts") && !entry.name.endsWith(".test.ts") ? [path] : [];
    }),
  );
  return paths.flat();
}

async function readJson(path: string): Promise<Record<string, unknown>> {
  return JSON.parse(await readFile(path, "utf8")) as Record<string, unknown>;
}

async function assertInternalDependencies(
  dependencies: Record<string, string>,
  names: readonly string[],
): Promise<void> {
  expect(Object.keys(dependencies).sort()).toEqual(names.map((name) => `@kalada/${name}`).sort());
  await Promise.all(
    names.map(async (name) => {
      const manifest = await readJson(resolve(root, "packages", name, "package.json"));
      expect(manifest.name).toBe(`@kalada/${name}`);
      expect(manifest.version).toMatch(/^\d+\.\d+\.\d+$/u);
      assertWorkspaceCaret(
        dependencies[`@kalada/${name}`],
        String(manifest.version),
        name === "core" ? "0.6.0" : "0.1.0",
      );
    }),
  );
}

describe("package boundaries", () => {
  it("creates only the intended packages", async () => {
    const entries = await readdir(resolve(root, "packages"), { withFileTypes: true });
    expect(
      entries
        .filter((entry) => entry.isDirectory())
        .map((entry) => entry.name)
        .sort(),
    ).toEqual([
      "adapter-scheman",
      "codemirror",
      "core",
      "expression-editor",
      "expression-syntax",
      "host",
      "language-service",
      "projection",
      "provider-routing",
    ]);
  });

  it("keeps core free of runtime dependencies", async () => {
    const manifest = await readJson(resolve(core, "package.json"));
    for (const field of ["dependencies", "optionalDependencies", "peerDependencies"]) {
      expect(manifest[field], field).toBeUndefined();
    }
  });

  it("keeps the published diagnostic router expression-optional and headless", async () => {
    const directory = resolve(root, "packages/provider-routing");
    const manifest = await readJson(resolve(directory, "package.json"));
    expect(manifest.name).toBe("@kalada/provider-routing");
    expect(manifest.private).toBeUndefined();
    expect(manifest.exports).toEqual({
      ".": {
        import: { types: "./dist/index.d.ts", default: "./dist/index.js" },
        require: { types: "./dist/index.d.cts", default: "./dist/index.cjs" },
      },
      "./package.json": "./package.json",
    });
    for (const field of [
      "dependencies",
      "optionalDependencies",
      "peerDependencies",
      "bundledDependencies",
    ]) {
      expect(manifest[field]).toBeUndefined();
    }
    const files = await routingProductionFiles(resolve(directory, "src"));
    expect(files.length).toBeGreaterThan(0);
    for (const filePath of files) {
      const source = await readFile(filePath, "utf8");
      expect(await forbiddenRoutingImport(filePath, source, directory), filePath).toBe(false);
      expect(source, filePath).not.toMatch(/from\s+["'].*expressions/iu);
    }
  });

  it("checks real source files in the graph, including an escaping symlink", async () => {
    const fixture = await mkdtemp(resolve(tmpdir(), "routing-boundary-"));
    try {
      const directory = resolve(fixture, "provider-routing");
      const sourceDirectory = resolve(directory, "src");
      const outside = resolve(fixture, "projection/src");
      await mkdir(sourceDirectory, { recursive: true });
      await mkdir(outside, { recursive: true });
      await writeFile(resolve(outside, "index.ts"), "export const outside = true;\n");
      await writeFile(
        resolve(sourceDirectory, "index.ts"),
        'import "../../projection/src/index.js";\n',
      );
      await symlink(outside, resolve(sourceDirectory, "linked"), "dir");
      const files = await routingProductionFiles(sourceDirectory);
      expect(files).toEqual([resolve(sourceDirectory, "index.ts")]);
      for (const filePath of files) {
        expect(
          await forbiddenRoutingImport(filePath, await readFile(filePath, "utf8"), directory),
        ).toBe(true);
      }
      const source = 'import "./linked/index.js";';
      expect(
        await forbiddenRoutingImport(resolve(sourceDirectory, "index.ts"), source, directory),
      ).toBe(true);
      for (const specifier of [
        resolve(outside, "index.js"),
        resolve(sourceDirectory, "linked/index.js"),
      ]) {
        expect(
          await forbiddenRoutingImport(
            resolve(sourceDirectory, "index.ts"),
            `module.require(${JSON.stringify(specifier)});`,
            directory,
          ),
          specifier,
        ).toBe(true);
      }
      expect(
        await forbiddenRoutingImport(
          resolve(sourceDirectory, "index.ts"),
          `require(${JSON.stringify(resolve(sourceDirectory, "index.ts"))});`,
          directory,
        ),
      ).toBe(false);
    } finally {
      await rm(fixture, { recursive: true, force: true });
    }
  });

  it("detects all production import forms without blocking unrelated modules", async () => {
    const directory = resolve(root, "packages/provider-routing");
    const filePath = resolve(directory, "src/index.ts");
    for (const source of [
      'import "@kalada/core";',
      'import thing from "@kalada/expression-syntax";',
      'export { thing } from "@kalada/host";',
      'require("@kalada/core");',
      'import("@kalada/core");',
      'import name = require("@kalada/core");',
      'type Outside = import("@kalada/core").Outside;',
      "require(variable);",
      "require();",
      'import "../../projection/src/index.js";',
      'export * from "../../projection/src/index.js";',
      'import("../../projection/src/index.js");',
      'require("../../projection/src/index.js");',
      'module.require("../../projection/src/index.js");',
      'require("/tmp/outside/projection/src/index.js");',
      'import "/tmp/outside/projection/src/index.js";',
      'export * from "/tmp/outside/projection/src/index.js";',
      'import("/tmp/outside/projection/src/index.js");',
      'module.require("/tmp/outside/projection/src/index.js");',
      'import name = require("/tmp/outside/projection/src/index.js");',
      'type Outside = import("/tmp/outside/projection/src/index.js").Outside;',
      "module.require(variable);",
      'import name = require("../../projection/src/index.js");',
      'type Outside = import("../../projection/src/index.js").Outside;',
      'import "./../../projection/src/index.js";',
      'import "./missing/../../../projection/src/index.js";',
    ])
      expect(await forbiddenRoutingImport(filePath, source, directory), source).toBe(true);
    for (const source of [
      'import "node:assert";',
      'import thing from "./local.js";',
      'export * from "./index.js";',
      'import("./index.js");',
      'import name = require("./index.js");',
      'type Local = import("./index.js").Local;',
      'require("node:assert");',
      'module.require("node:assert");',
      'const text = "require(\\"@kalada/core\\")";',
      '// import "../../projection/src/index.js";',
    ])
      expect(await forbiddenRoutingImport(filePath, source, directory), source).toBe(false);
  });

  it("keeps host limited to Kalada dependencies and free of schema vendors", async () => {
    const manifest = await readJson(resolve(host, "package.json"));
    await assertInternalDependencies(manifest.dependencies as Record<string, string>, [
      "core",
      "expression-syntax",
    ]);
    for (const field of ["optionalDependencies", "peerDependencies"]) {
      expect(manifest[field], field).toBeUndefined();
    }
    expect(JSON.stringify(manifest)).not.toMatch(/@scheman\/core|zod/iu);
  });

  it("keeps expression syntax headless with only public core or local source imports", async () => {
    const manifest = await readJson(resolve(expressionSyntax, "package.json"));
    await assertInternalDependencies(manifest.dependencies as Record<string, string>, ["core"]);
    for (const field of ["optionalDependencies", "peerDependencies", "bundledDependencies"]) {
      expect(manifest[field], field).toBeUndefined();
    }
    const paths = await routingProductionFiles(resolve(expressionSyntax, "src"));
    for (const path of paths.filter((path) => !path.includes("/__tests__/"))) {
      const source = await readFile(path, "utf8");
      const file = ts.createSourceFile(path, source, ts.ScriptTarget.Latest, true);
      function visit(node: ts.Node): void {
        const specifier = moduleSpecifier(node);
        if (isModuleCall(node)) expect(specifier, path).toBeDefined();
        if (specifier) {
          expect(ts.isStringLiteral(specifier), path).toBe(true);
          const text = ts.isStringLiteral(specifier) ? specifier.text : "";
          const local =
            text.startsWith("./") && insidePackage(expressionSyntax, resolve(dirname(path), text));
          expect(local || text === "@kalada/core", `${path}: ${text}`).toBe(true);
        }
        ts.forEachChild(node, visit);
      }
      visit(file);
      expect(source, path).not.toMatch(
        /\b(?:window|process|Buffer)\s*\.|\bdocument\.(?:createElement|querySelector|getElementById)|@codemirror/u,
      );
    }
  });

  it("keeps language service on public Kalada dependencies", async () => {
    const manifest = await readJson(resolve(languageService, "package.json"));
    await assertInternalDependencies(manifest.dependencies as Record<string, string>, [
      "core",
      "host",
      "expression-syntax",
    ]);
    const hostSource = await readFile(resolve(host, "src/index.ts"), "utf8");
    expect(hostSource).not.toContain("@kalada/language-service");
    const source = await productionSource(resolve(languageService, "src"));
    expect(importsModule(source, "@kalada/provider-routing")).toBe(false);
  });

  it("keeps the language-service source graph headless and evaluation-free", async () => {
    const sourceDirectory = resolve(languageService, "src");
    const names = (await readdir(sourceDirectory)).filter((name) => name.endsWith(".ts"));
    const production = names.filter(
      (name) => !name.endsWith(".test.ts") && name !== "test-support.ts",
    );
    const source = (
      await Promise.all(production.map((name) => readFile(resolve(sourceDirectory, name), "utf8")))
    ).join("\n");
    expect(source).not.toMatch(/codemirror|vscode|json-rpc|node:fs|node:net|\.evaluate\s*\(/iu);
    const imports = [...source.matchAll(/from\s+["']([^"']+)["']/gu)].map((match) => match[1]);
    expect(imports.filter((name) => name?.startsWith("@"))).toEqual(
      expect.arrayContaining(["@kalada/core", "@kalada/host", "@kalada/expression-syntax"]),
    );
    expect(imports.every((name) => name?.startsWith(".") || name?.startsWith("@kalada/"))).toBe(
      true,
    );
  });

  it("keeps CodeMirror dependencies and translation logic in the adapter", async () => {
    const manifest = await readJson(resolve(codeMirror, "package.json"));
    expect(Object.keys(manifest.peerDependencies as object).sort()).toEqual([
      "@codemirror/autocomplete",
      "@codemirror/commands",
      "@codemirror/lint",
      "@codemirror/state",
      "@codemirror/view",
    ]);
    const sourceDirectory = resolve(codeMirror, "src");
    const source = (
      await Promise.all(
        (
          await readdir(sourceDirectory)
        )
          .filter((name) => name.endsWith(".ts") && !name.endsWith(".test.ts"))
          .map((name) => readFile(resolve(sourceDirectory, name), "utf8")),
      )
    ).join("\n");
    expect(source).not.toMatch(/parseKalada|editorGraph|evaluate\s*\(/u);
  });

  it("keeps DOM ambient types and imports out of headless packages", async () => {
    const rootConfig = await readJson(resolve(root, "tsconfig.json"));
    const rootCompiler = rootConfig.compilerOptions as { readonly lib?: readonly string[] };
    expect(rootCompiler.lib).toEqual(["ES2024"]);
    const codeMirrorConfig = await readJson(resolve(codeMirror, "tsconfig.json"));
    const codeMirrorCompiler = codeMirrorConfig.compilerOptions as {
      readonly lib?: readonly string[];
    };
    expect(codeMirrorCompiler.lib).toContain("DOM");
    for (const directory of [
      core,
      host,
      languageService,
      resolve(root, "packages/expression-syntax"),
    ]) {
      const config = await readJson(resolve(directory, "tsconfig.json"));
      const compiler = config.compilerOptions as { readonly lib?: readonly string[] };
      expect(compiler.lib).toBeUndefined();
      const source = await productionSource(resolve(directory, "src"));
      expect(source).not.toMatch(/from\s+["'](?:@codemirror\/|codemirror|@kalada\/codemirror)/u);
    }
  });

  it("keeps compiler, evaluator, and profile APIs off the root entry point", async () => {
    const source = await readFile(resolve(core, "src/index.ts"), "utf8");
    const file = ts.createSourceFile("index.ts", source, ts.ScriptTarget.Latest, true);
    const text = file.getText();
    for (const forbidden of ["compileExpression", "evaluateCompiled", "ExpressionProfile"]) {
      expect(text).not.toContain(forbidden);
    }
  });

  it("uses the continuation stack as the only evaluator call-stack authority", async () => {
    const state = await readFile(resolve(core, "src/kalada-v1/evaluation-state.ts"), "utf8");
    const delivery = await readFile(resolve(core, "src/kalada-v1/evaluation-delivery.ts"), "utf8");
    expect(state.match(/readonly stack:/gu)).toHaveLength(1);
    expect(state).not.toContain("readonly calls:");
    expect(delivery).not.toContain("calls.push");
    expect(delivery).not.toContain("calls.pop");
  });
});

async function productionSource(directory: string): Promise<string> {
  const entries = await readdir(directory, { withFileTypes: true });
  const chunks = await Promise.all(
    entries.map(async (entry) => {
      const path = resolve(directory, entry.name);
      if (entry.isDirectory()) return productionSource(path);
      if (!entry.name.endsWith(".ts") || entry.name.endsWith(".test.ts")) return "";
      return readFile(path, "utf8");
    }),
  );
  return chunks.join("\n");
}
