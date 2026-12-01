import { EditorState, type Extension } from "@codemirror/state";
import {
  type KaladaExpressionProviderContext,
  type KaladaExpressionRegion,
  type KaladaExpressionSnapshot,
  kaladaExpressionHighlighting,
  refreshKaladaExpressionHighlighting,
} from "@kalada/expression-editor";
import {
  classifyKaladaV1Expression,
  type KaladaExpressionClassification,
  parseKaladaV1Expression,
} from "@kalada/expression-syntax";

const facts: KaladaExpressionClassification = classifyKaladaV1Expression(
  parseKaladaV1Expression("x"),
);
const region: KaladaExpressionRegion = {
  from: 0,
  to: 1,
  source: "x",
  classification: facts,
  sourceMapping: "identity",
};
const extension: Extension = kaladaExpressionHighlighting({
  mode: "supplied",
  provider: (context: KaladaExpressionProviderContext): KaladaExpressionSnapshot => ({
    document: context.document,
    regions: [region],
  }),
});
EditorState.create({ doc: "x", extensions: extension }).update({
  effects: refreshKaladaExpressionHighlighting.of(null),
});
