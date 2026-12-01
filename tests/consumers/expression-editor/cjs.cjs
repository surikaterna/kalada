const assert = require("node:assert/strict");
const { EditorState } = require("@codemirror/state");
const {
  kaladaExpressionHighlighting,
  refreshKaladaExpressionHighlighting,
} = require("@kalada/expression-editor");
const {
  classifyKaladaV1Expression,
  parseKaladaV1Expression,
} = require("@kalada/expression-syntax");
assert.equal(typeof globalThis.document, "undefined");
const state = EditorState.create({ doc: "12", extensions: kaladaExpressionHighlighting() });
assert.equal(state.doc.toString(), "12");
assert.equal(refreshKaladaExpressionHighlighting.of(null).value, null);
assert.equal(classifyKaladaV1Expression(parseKaladaV1Expression("12")).spans[0].kind, "number");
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
assert.equal(received.field, undefined);
