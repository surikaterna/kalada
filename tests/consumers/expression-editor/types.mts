import { EditorState, type Extension, StateField } from "@codemirror/state";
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
const extension: Extension = kaladaExpressionHighlighting({
  mode: "supplied",
  provider: (context: KaladaExpressionProviderContext): KaladaExpressionSnapshot => ({
    document: context.document,
    regions: [
      {
        from: 0,
        to: 1,
        source: "x",
        classification: facts,
        sourceMapping: "identity",
      },
    ],
  }),
});
EditorState.create({ doc: "x", extensions: extension }).update({
  effects: refreshKaladaExpressionHighlighting.of(null),
});
// @ts-expect-error Supplied mode cannot parse or fall back.
kaladaExpressionHighlighting({ mode: "supplied", provider: () => null, parseOptions: {} });
// @ts-expect-error Supplied mode requires a provider.
kaladaExpressionHighlighting({ mode: "supplied" });
// @ts-expect-error Standalone mode cannot take a provider.
kaladaExpressionHighlighting({ provider: () => null });
const field = StateField.define<number>({ create: () => 0, update: (value) => value });
kaladaExpressionHighlighting({
  mode: "supplied",
  provider: (context) => {
    // @ts-expect-error Document-only providers cannot read facets.
    context.facet(null);
    // @ts-expect-error Document-only providers cannot read state fields.
    context.field(field);
    return null;
  },
});
// @ts-expect-error An EditorState callback is not a document-only provider.
kaladaExpressionHighlighting({ mode: "supplied", provider: (_state: EditorState) => null });
const legacy: KaladaExpressionRegion = {
  from: 0,
  to: 1,
  source: "x",
  classification: facts,
  // @ts-expect-error Callback mapping is no longer part of the region API.
  mapRange: () => ({ from: 0, to: 1 }),
};
void legacy;
