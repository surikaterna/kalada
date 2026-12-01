import assert from "node:assert/strict";
import { EditorState } from "@codemirror/state";
import {
  kaladaExpressionHighlighting,
  refreshKaladaExpressionHighlighting,
} from "@kalada/expression-editor";
import { classifyKaladaV1Expression, parseKaladaV1Expression } from "@kalada/expression-syntax";

assert.equal(typeof globalThis.document, "undefined");
let state = EditorState.create({ doc: 'x == "s"', extensions: kaladaExpressionHighlighting() });
state = state.update({ changes: { from: 0, to: 1, insert: "true" } }).state;
assert.equal(state.doc.toString(), 'true == "s"');
assert.equal(refreshKaladaExpressionHighlighting.of(null).value, null);
assert.deepEqual(classifyKaladaV1Expression(parseKaladaV1Expression("1")).spans, [
  { kind: "number", range: { start: 0, end: 1 } },
]);
let received;
const facts = classifyKaladaV1Expression(parseKaladaV1Expression("x"));
const supplied = EditorState.create({
  doc: "x",
  extensions: kaladaExpressionHighlighting({
    mode: "supplied",
    provider: (context) => {
      received = context;
      return {
        document: context.document,
        regions: [
          { from: 0, to: 1, source: "x", classification: facts, sourceMapping: "identity" },
        ],
      };
    },
  }),
});
assert.equal(received.document, supplied.doc);
assert.deepEqual(Reflect.ownKeys(received), ["document"]);
assert.equal(Object.getPrototypeOf(received), Object.prototype);
assert.equal(Object.isFrozen(received), true);
assert.equal(received.facet, undefined);
