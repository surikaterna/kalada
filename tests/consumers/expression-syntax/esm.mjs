import assert from "node:assert/strict";
import { createRequire } from "node:module";
import { compileKaladaV1Program, Option } from "@kalada/core";
import * as syntax from "@kalada/expression-syntax";
import {
  checkKaladaV1DirectLocation,
  experimentalParseKaladaV1GuestExpressionPrefix,
  formatKaladaV1Expression,
  lowerKaladaV1Expression,
  parseKaladaV1Expression,
  queryKaladaV1Semantics,
} from "@kalada/expression-syntax";

const expected = [
  "checkKaladaV1DirectLocation",
  "classifyKaladaV1Expression",
  "DEFAULT_KALADA_SYNTAX_LIMITS",
  "KALADA_SYNTAX_DIAGNOSTIC_MESSAGES",
  "MAXIMUM_KALADA_SYNTAX_LIMITS",
  "experimentalParseKaladaV1GuestExpressionPrefix",
  "formatKaladaV1Expression",
  "lowerKaladaV1Expression",
  "parseKaladaV1Expression",
  "queryKaladaV1Semantics",
].sort();
const require = createRequire(import.meta.url);
const cjs = require("@kalada/expression-syntax");
assert.deepEqual(Object.keys(syntax).sort(), expected, "ESM surface drifted");
assert.deepEqual(Object.keys(cjs).sort(), expected, "CJS surface drifted");
assert.equal(Option, require("@kalada/core").Option);

function assertProvenance(api, otherFormat) {
  const parsed = api.parseKaladaV1Expression("1 + 2");
  assert.ok(Object.isFrozen(parsed));
  assert.ok(Object.isFrozen(parsed.document.tokens));
  assert.equal(api.lowerKaladaV1Expression(parsed).ok, true);
  assert.ok(api.queryKaladaV1Semantics(parsed).nodes.length > 0);
  assert.ok(api.classifyKaladaV1Expression(parsed).spans.length > 0);
  assert.equal(api.lowerKaladaV1Expression(structuredClone(parsed)).ok, false);
  // Parse provenance is local to the ESM or CJS build, unlike core's brands.
  assert.equal(otherFormat.lowerKaladaV1Expression(parsed).ok, false);
}

assertProvenance(syntax, cjs);
assertProvenance(cjs, syntax);

const writeOptions = {
  bindings: {
    line: {
      target: { namespace: "data", scope: "line", segments: [] },
      type: { kind: "primitive-type", name: "json" },
      writable: true,
      properties: {
        quantity: { type: { kind: "primitive-type", name: "number" }, writable: true },
      },
    },
  },
};
const direct = checkKaladaV1DirectLocation("(line.quantity)", writeOptions);
if (
  !direct.ok ||
  direct.location.target.scope !== "line" ||
  direct.location.target.segments.join(".") !== "quantity" ||
  direct.location.type.name !== "number" ||
  direct.location.range.end !== 15 ||
  checkKaladaV1DirectLocation("line?.quantity", writeOptions).ok
)
  throw new Error("ESM WRITE check failed");
let coercions = 0;
const hostile = {
  ...writeOptions.bindings.line,
  type: {
    kind: "primitive-type",
    name: {
      toString() {
        coercions++;
        return "json";
      },
    },
  },
};
if (checkKaladaV1DirectLocation("line", { bindings: { line: hostile } }).ok || coercions !== 0)
  throw new Error("ESM WRITE accepted executable type metadata");
if (
  checkKaladaV1DirectLocation("line", {
    bindings: {
      line: {
        ...writeOptions.bindings.line,
        target: { namespace: "data", segments: Object.assign(["a"], { extra: 1 }) },
      },
    },
  }).ok
)
  throw new Error("ESM WRITE accepted extra segment metadata");

const parsed = parseKaladaV1Expression("value?.field ?? fallback");
const lowered = lowerKaladaV1Expression(parsed);
const semantics = queryKaladaV1Semantics(parsed);
if (
  !lowered.ok ||
  lowered.program.expression.kind !== "option-coalesce" ||
  lowered.resultType !== "dynamic"
) {
  throw new Error("ESM lowering failed");
}
const compiled = compileKaladaV1Program(lowered.program);
if (!compiled.ok) throw new Error(compiled.diagnostic.code);
const outcome = compiled.value.evaluate((reference) =>
  reference === "value" ? { found: true, value: { field: 0 } } : { found: true, value: 10 },
);
if (!outcome.ok || outcome.value !== 0 || !Option.none || semantics.nodes.length === 0)
  throw new Error("ESM evaluation failed");
const formatted = formatKaladaV1Expression(" value?.field??fallback ");
if (!formatted.ok || formatted.text !== "value?.field ?? fallback") {
  throw new Error("ESM formatting failed");
}

const source = "🚀\r\n$" + '{("}" == "}" ? (1 + 2) * 3 : 0)}TAIL';
const start = source.indexOf("{") + 1;
const guest = experimentalParseKaladaV1GuestExpressionPrefix(source, start);
if (
  !guest.ok ||
  guest.reason !== "outer-brace" ||
  source[guest.stop] !== "}" ||
  source.slice(guest.stop + 1) !== "TAIL" ||
  guest.range.start !== start ||
  guest.range.end !== guest.stop ||
  guest.parsed?.document.source !== source
) {
  throw new Error("ESM guest boundary failed");
}
const guestLowered = lowerKaladaV1Expression(guest.parsed);
if (
  !guestLowered.ok ||
  guestLowered.sourceMap.some(({ range }) => range.start < start || range.end > guest.stop)
) {
  throw new Error("ESM guest lowering provenance failed");
}
for (const text of ["{a // }TAIL", "{(a}TAIL", "{a b}TAIL", "{a + 1"]) {
  if (experimentalParseKaladaV1GuestExpressionPrefix(text, 1).ok)
    throw new Error("Partial guest accepted");
}
