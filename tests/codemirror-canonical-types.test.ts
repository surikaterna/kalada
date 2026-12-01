import { resolve } from "node:path";
import * as ts from "typescript";
import { expect, it } from "vitest";

it("typechecks CodeMirror's transitive source types without canonical build artifacts", () => {
  const directory = resolve(import.meta.dirname, "../packages/codemirror");
  const path = resolve(directory, "tsconfig.json");
  const raw = ts.readConfigFile(path, ts.sys.readFile);
  const config = ts.parseJsonConfigFileContent(raw.config, ts.sys, directory);
  const host = ts.createCompilerHost(config.options);
  const exists = host.fileExists.bind(host);
  const read = host.readFile.bind(host);
  const hidden = (path: string) => path.includes("packages/expression-syntax/dist/");
  host.fileExists = (path) => !hidden(path) && exists(path);
  host.readFile = (path) => (hidden(path) ? undefined : read(path));
  const diagnostics = ts.getPreEmitDiagnostics(
    ts.createProgram(config.fileNames, config.options, host),
  );
  expect(
    diagnostics.map(({ messageText }) => ts.flattenDiagnosticMessageText(messageText, "\n")),
  ).toEqual([]);
});
