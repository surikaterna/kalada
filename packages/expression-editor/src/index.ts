import { type EditorState, type Extension, StateEffect, StateField } from "@codemirror/state";
import { Decoration, type DecorationSet, EditorView } from "@codemirror/view";
import { classifyKaladaV1Expression, parseKaladaV1Expression } from "@kalada/expression-syntax";
import { expressionPalette } from "./palette.js";
import { suppliedDecorations } from "./supplied.js";
import type { KaladaExpressionHighlightingOptions } from "./types.js";
import { KALADA_EXPRESSION_HIGHLIGHTING_LIMITS } from "./types.js";

export type {
  KaladaExpressionHighlightingOptions,
  KaladaExpressionProviderContext,
  KaladaExpressionRegion,
  KaladaExpressionSnapshot,
} from "./types.js";
export { KALADA_EXPRESSION_HIGHLIGHTING_LIMITS } from "./types.js";

/** Dispatch after publishing a snapshot for the current Text identity. */
export const refreshKaladaExpressionHighlighting = StateEffect.define<null>();

function decorations(
  state: EditorState,
  options: KaladaExpressionHighlightingOptions,
): DecorationSet {
  if (options.mode === "supplied") {
    try {
      const context = Object.freeze({ document: state.doc });
      return suppliedDecorations(options.provider(context), state.doc);
    } catch {
      return Decoration.none;
    }
  }
  if (options.mode !== undefined && options.mode !== "standalone") return Decoration.none;
  if (state.doc.length > KALADA_EXPRESSION_HIGHLIGHTING_LIMITS.maxTotalSourceLength)
    return Decoration.none;
  const source = state.doc.toString();
  const classification = classifyKaladaV1Expression(
    parseKaladaV1Expression(source, options.parseOptions),
  );
  return suppliedDecorations(
    { document: state.doc, regions: [{ from: 0, to: state.doc.length, source, classification }] },
    state.doc,
  );
}

export function kaladaExpressionHighlighting(
  options: KaladaExpressionHighlightingOptions = {},
): Extension {
  const field = StateField.define<DecorationSet>({
    create: (state) => decorations(state, options),
    update(value, transaction) {
      const refresh =
        options.mode === "supplied" &&
        transaction.effects.some((effect) => effect.is(refreshKaladaExpressionHighlighting));
      return transaction.docChanged || refresh ? decorations(transaction.state, options) : value;
    },
    provide: (value) => EditorView.decorations.from(value),
  });
  return options.palette === false ? [field] : [field, expressionPalette];
}
