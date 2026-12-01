import assert from "node:assert/strict";
import { createRequire } from "node:module";
import * as canonical from "@kalada/expression-syntax";
import * as legacy from "@kalada/syntax";

const require = createRequire(import.meta.url);
const legacyCjs = require("@kalada/syntax");
const canonicalCjs = require("@kalada/expression-syntax");

function mixedNames(oldApi, newApi) {
  assert.deepEqual(Object.keys(oldApi).sort(), Object.keys(newApi).sort());
  for (const key of Object.keys(oldApi)) assert.equal(oldApi[key], newApi[key], key);
  for (const [parser, lowerer] of [
    [oldApi, newApi],
    [newApi, oldApi],
  ]) {
    const parsed = parser.parseKaladaV1Expression("1 + 2");
    assert.ok(Object.isFrozen(parsed));
    assert.ok(Object.isFrozen(parsed.document.tokens));
    assert.equal(lowerer.lowerKaladaV1Expression(parsed).ok, true);
    assert.ok(lowerer.queryKaladaV1Semantics(parsed).nodes.length > 0);
    assert.ok(lowerer.classifyKaladaV1Expression(parsed).spans.length > 0);
    assert.equal(lowerer.lowerKaladaV1Expression(structuredClone(parsed)).ok, false);
    const guest = parser.experimentalParseKaladaV1GuestExpressionPrefix("🚀{1 + 2}TAIL", 3);
    assert.equal(guest.ok, true);
    assert.equal(guest.stop, 8);
    assert.equal(lowerer.lowerKaladaV1Expression(guest.parsed).ok, true);
    assert.ok(lowerer.queryKaladaV1Semantics(guest.parsed).nodes.length > 0);
    assert.equal(parser.formatKaladaV1Expression(" 1+2 ").text, "1 + 2");
  }
}

mixedNames(legacy, canonical);
mixedNames(legacyCjs, canonicalCjs);

// The existing dual builds intentionally keep parser provenance format-local.
for (const [parser, lowerer] of [
  [legacy, canonicalCjs],
  [canonicalCjs, legacy],
]) {
  assert.notEqual(parser.parseKaladaV1Expression, lowerer.parseKaladaV1Expression);
  assert.equal(lowerer.lowerKaladaV1Expression(parser.parseKaladaV1Expression("1 + 2")).ok, false);
}
const coreEsm = await import("@kalada/core");
const coreCjs = require("@kalada/core");
assert.equal(coreEsm.Option, coreCjs.Option);
assert.equal(coreEsm.Option.none, coreCjs.Option.none);
console.log(
  "Alias identity, private immutable provenance, guest semantics, and format-local admission passed",
);
