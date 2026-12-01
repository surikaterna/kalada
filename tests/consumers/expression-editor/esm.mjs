import assert from "node:assert/strict";
import { EditorState } from "@codemirror/state";
import { EditorView } from "@codemirror/view";
import { kaladaExpressionHighlighting } from "@kalada/expression-editor";

assert.equal(typeof globalThis.document, "undefined");
const initial = EditorState.create({
  doc: "x",
  extensions: kaladaExpressionHighlighting(),
});
assert.equal(
  initial.facet(EditorView.decorations)[0].iter().value?.spec.class,
  "kalada-expression-identifier",
);
const edited = initial.update({ changes: { from: 0, to: 1, insert: "true" } }).state;
assert.equal(
  edited.facet(EditorView.decorations)[0].iter().value?.spec.class,
  "kalada-expression-keyword",
);
