const assert = require("node:assert/strict");
const { EditorState } = require("@codemirror/state");
const { EditorView } = require("@codemirror/view");
const {
  kaladaExpressionHighlighting,
  refreshKaladaExpressionHighlighting,
} = require("@kalada/expression-editor");
const {
  classifyKaladaV1Expression,
  parseKaladaV1Expression,
} = require("@kalada/expression-syntax");
assert.equal(typeof globalThis.document, "undefined");
let failing = true;
let received;
const classification = classifyKaladaV1Expression(parseKaladaV1Expression("12"));
const initial = EditorState.create({
  doc: "12",
  extensions: kaladaExpressionHighlighting({
    mode: "supplied",
    provider: (context) => {
      received = context;
      if (failing) context.field();
      return {
        document: context.document,
        regions: [{ from: 0, to: 2, source: "12", classification, sourceMapping: "identity" }],
      };
    },
  }),
});
assert.equal(received.document, initial.doc);
assert.deepEqual(Reflect.ownKeys(received), ["document"]);
assert.equal(Object.getPrototypeOf(received), Object.prototype);
assert.equal(Object.isFrozen(received), true);
assert.equal(initial.facet(EditorView.decorations)[0].size, 0);

failing = false;
const recovered = initial.update({ effects: refreshKaladaExpressionHighlighting.of(null) }).state;
assert.equal(
  recovered.facet(EditorView.decorations)[0].iter().value?.spec.class,
  "kalada-expression-number",
);
