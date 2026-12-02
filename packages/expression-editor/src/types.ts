import type { Text } from "@codemirror/state";
import type { KaladaExpressionClassification, KaladaParseOptions } from "@kalada/expression-syntax";

export interface KaladaExpressionRegion {
  readonly from: number;
  readonly to: number;
  readonly source: string;
  readonly classification: KaladaExpressionClassification;
  readonly sourceMapping?: "identity" | "crlf-to-lf";
}

export interface KaladaExpressionProviderContext {
  readonly document: Text;
}

export interface KaladaExpressionSnapshot {
  readonly document: Text;
  readonly regions: readonly KaladaExpressionRegion[];
}

interface PaletteOptions {
  readonly palette?: boolean;
}

export type KaladaExpressionHighlightingOptions = PaletteOptions &
  (
    | {
        readonly mode?: "standalone";
        readonly parseOptions?: KaladaParseOptions;
        readonly provider?: never;
      }
    | {
        readonly mode: "supplied";
        readonly provider: (
          context: KaladaExpressionProviderContext,
        ) => KaladaExpressionSnapshot | null;
        readonly parseOptions?: never;
      }
  );

export const KALADA_EXPRESSION_HIGHLIGHTING_LIMITS = Object.freeze({
  maxRegions: 256,
  maxRegionSourceLength: 1_000_000,
  maxTotalSourceLength: 1_000_000,
  maxRegionSpans: 200_000,
  maxTotalSpans: 200_000,
});
