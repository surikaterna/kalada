import type { KaladaSourceRange } from "./cst-types.js";
import { MAXIMUM_KALADA_SYNTAX_LIMITS, ownDataProperty } from "./limits.js";
import type { KaladaParseResult } from "./public-types.js";

export type KaladaExpressionSpanKind =
  | "identifier"
  | "string"
  | "number"
  | "keyword"
  | "operator"
  | "punctuation"
  | "invalid"
  | "unsupported";

export interface KaladaExpressionSpan {
  readonly range: KaladaSourceRange;
  readonly kind: KaladaExpressionSpanKind;
}

export interface KaladaExpressionClassification {
  readonly spans: readonly KaladaExpressionSpan[];
  readonly incomplete: boolean;
}

const kinds = new Map<string, KaladaExpressionSpanKind>([
  ["identifier", "identifier"],
  ["string", "string"],
  ["number", "number"],
  ["true", "keyword"],
  ["false", "keyword"],
  ["null", "keyword"],
  ["in", "operator"],
  ["xor", "operator"],
  ["operator", "operator"],
  ["left-parenthesis", "punctuation"],
  ["right-parenthesis", "punctuation"],
  ["dot", "punctuation"],
  ["optional-dot", "punctuation"],
  ["question", "punctuation"],
  ["colon", "punctuation"],
  ["invalid", "invalid"],
  ["unsupported", "unsupported"],
]);

function data(value: unknown, key: PropertyKey): unknown {
  if (typeof value !== "object" || value === null) return undefined;
  const property = ownDataProperty(value, key);
  return property.ok ? property.value : undefined;
}

function finish(
  spans: KaladaExpressionSpan[],
  incomplete: boolean,
): KaladaExpressionClassification {
  return Object.freeze({ spans: Object.freeze(spans), incomplete });
}

function tokenFact(value: unknown, source: string, previous: number, work: { remaining: number }) {
  const range = data(value, "range");
  const start = data(range, "start");
  const end = data(range, "end");
  const text = data(value, "text");
  const kind = data(value, "kind");
  if (
    typeof start !== "number" ||
    typeof end !== "number" ||
    typeof text !== "string" ||
    typeof kind !== "string" ||
    !Number.isSafeInteger(start) ||
    !Number.isSafeInteger(end) ||
    start < previous ||
    end < start ||
    end > source.length ||
    text.length !== end - start
  )
    return null;
  work.remaining -= text.length;
  if (work.remaining < 0 || source.slice(start, end) !== text) return null;
  if (kind === "eof") return start === end && end === source.length ? { start, end, kind } : null;
  return end > start ? { start, end, kind } : null;
}

function hasLimitDiagnostic(value: unknown): boolean {
  const length = data(value, "length");
  if (
    !Array.isArray(value) ||
    typeof length !== "number" ||
    length > MAXIMUM_KALADA_SYNTAX_LIMITS.maxDiagnostics + 1
  )
    return true;
  for (let index = 0; index < length; index++) {
    if (data(data(value, index), "code") === "KALADA_SYNTAX_LIMIT_EXCEEDED") return true;
  }
  return false;
}

/** Classifies supplied public token facts without reparsing or resolving references. */
export function classifyKaladaV1Expression(
  parsed: KaladaParseResult,
): KaladaExpressionClassification {
  try {
    return classify(parsed);
  } catch {
    return finish([], true);
  }
}

function classify(parsed: KaladaParseResult): KaladaExpressionClassification {
  const document = data(parsed, "document");
  const source = data(document, "source");
  const tokens = data(document, "tokens");
  const length = data(tokens, "length");
  if (
    typeof source !== "string" ||
    source.length > MAXIMUM_KALADA_SYNTAX_LIMITS.maxSourceLength ||
    !Array.isArray(tokens) ||
    typeof length !== "number" ||
    length > MAXIMUM_KALADA_SYNTAX_LIMITS.maxTokens + 2
  )
    return finish([], true);
  const spans: KaladaExpressionSpan[] = [];
  let incomplete = hasLimitDiagnostic(data(parsed, "diagnostics"));
  let previous = 0;
  let eof = false;
  const work = { remaining: source.length };
  for (let index = 0; index < length; index++) {
    const fact = tokenFact(data(tokens, index), source, previous, work);
    if (work.remaining < 0) return finish(spans, true);
    if (!fact || eof) {
      incomplete = true;
      continue;
    }
    incomplete ||= fact.start !== previous;
    previous = fact.end;
    eof = fact.kind === "eof";
    if (eof || fact.kind === "whitespace") continue;
    const kind = kinds.get(fact.kind);
    if (!kind) {
      incomplete = true;
      continue;
    }
    incomplete ||= kind === "invalid";
    spans.push(Object.freeze({ kind, range: Object.freeze({ start: fact.start, end: fact.end }) }));
  }
  return finish(spans, incomplete || !eof || previous !== source.length);
}
