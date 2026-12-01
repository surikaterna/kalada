import type { Text } from "@codemirror/state";
import { Decoration, type DecorationSet } from "@codemirror/view";
import { KALADA_EXPRESSION_HIGHLIGHTING_LIMITS as limits } from "./types.js";

const kinds = new Set([
  "identifier",
  "string",
  "number",
  "keyword",
  "operator",
  "punctuation",
  "invalid",
  "unsupported",
]);

export function data(value: unknown, key: PropertyKey): unknown {
  if (typeof value !== "object" || value === null) return undefined;
  const descriptor = Object.getOwnPropertyDescriptor(value, key);
  return descriptor && "value" in descriptor ? descriptor.value : undefined;
}

function integer(value: unknown): value is number {
  return typeof value === "number" && Number.isSafeInteger(value) && value >= 0;
}

function arrayLength(value: unknown, maximum: number): number | null {
  const length = data(value, "length");
  return Array.isArray(value) && integer(length) && length <= maximum ? length : null;
}

function boundary(source: string, offset: number): boolean {
  const before = source.charCodeAt(offset - 1);
  const after = source.charCodeAt(offset);
  return (
    !(before >= 0xd800 && before <= 0xdbff && after >= 0xdc00 && after <= 0xdfff) &&
    !(before === 13 && after === 10)
  );
}

function normalizedOffsets(source: string): number[] {
  const offsets = [0];
  let position = 0;
  for (let index = 0; index < source.length; index++) {
    if (source[index] !== "\r" || source[index + 1] !== "\n") position++;
    offsets.push(position);
  }
  return offsets;
}

function mappingMode(value: unknown): "identity" | "crlf-to-lf" | null {
  if (typeof value !== "object" || value === null) return null;
  if (Object.getOwnPropertyDescriptor(value, "mapRange")) return null;
  const descriptor = Object.getOwnPropertyDescriptor(value, "sourceMapping");
  if (!descriptor) return "identity";
  if (!("value" in descriptor)) return null;
  const mode = descriptor.value;
  if (mode === undefined) return "identity";
  return mode === "identity" || mode === "crlf-to-lf" ? mode : null;
}

function regionFact(value: unknown, doc: Text, previous: number) {
  const from = data(value, "from");
  const to = data(value, "to");
  const source = data(value, "source");
  const classification = data(value, "classification");
  const spans = data(classification, "spans");
  const count = arrayLength(spans, limits.maxRegionSpans);
  const mode = mappingMode(value);
  if (mode === null) return null;
  if (
    !integer(from) ||
    !integer(to) ||
    from < previous ||
    to < from ||
    to > doc.length ||
    typeof source !== "string" ||
    source.length > limits.maxRegionSourceLength ||
    to - from > source.length ||
    count === null ||
    typeof data(classification, "incomplete") !== "boolean"
  )
    return null;
  const mapped = mode === "crlf-to-lf";
  if (!regionTextMatches(doc, from, to, source, mapped)) return null;
  return {
    from,
    to,
    source,
    spans,
    count,
    offsets: mapped ? normalizedOffsets(source) : null,
  };
}

function regionTextMatches(
  doc: Text,
  from: number,
  to: number,
  source: string,
  mapped: boolean,
): boolean {
  const text = doc.sliceString(from, to, "\n");
  if ((mapped ? source.replace(/\r\n/gu, "\n") : source) !== text) return false;
  const seam = doc.sliceString(Math.max(0, from - 1), Math.min(doc.length, to + 1), "\n");
  if (!boundary(seam, from > 0 ? 1 : 0) || !boundary(seam, seam.length - (to < doc.length ? 1 : 0)))
    return false;
  return true;
}

function spanFact(
  value: unknown,
  region: NonNullable<ReturnType<typeof regionFact>>,
  previous: number,
) {
  const range = data(value, "range");
  const start = data(range, "start");
  const end = data(range, "end");
  const kind = data(value, "kind");
  if (
    !integer(start) ||
    !integer(end) ||
    start < previous ||
    end <= start ||
    end > region.source.length ||
    typeof kind !== "string" ||
    !kinds.has(kind) ||
    !boundary(region.source, start) ||
    !boundary(region.source, end)
  )
    return null;
  const from = region.from + (region.offsets?.[start] ?? start);
  const to = region.from + (region.offsets?.[end] ?? end);
  if (from < region.from || to > region.to || to <= from) return null;
  return { from, to, end, kind };
}

/** Invalid snapshots fail closed as a unit; no prefix is rendered after a guard fails. */
export function suppliedDecorations(snapshot: unknown, doc: Text): DecorationSet {
  try {
    if (data(snapshot, "document") !== doc) return Decoration.none;
    const regions = data(snapshot, "regions");
    const count = arrayLength(regions, limits.maxRegions);
    if (count === null) return Decoration.none;
    const ranges = [];
    let previous = 0;
    let sourceBudget = 0;
    let spanBudget = 0;
    for (let index = 0; index < count; index++) {
      const region = regionFact(data(regions, index), doc, previous);
      if (!region) return Decoration.none;
      previous = region.to;
      sourceBudget += region.source.length;
      spanBudget += region.count;
      if (sourceBudget > limits.maxTotalSourceLength || spanBudget > limits.maxTotalSpans)
        return Decoration.none;
      const additions = regionDecorations(region);
      if (!additions) return Decoration.none;
      for (const addition of additions) ranges.push(addition);
    }
    return Decoration.set(ranges);
  } catch {
    return Decoration.none;
  }
}

function regionDecorations(region: NonNullable<ReturnType<typeof regionFact>>) {
  const ranges = [];
  let previous = 0;
  for (let index = 0; index < region.count; index++) {
    const span = spanFact(data(region.spans, index), region, previous);
    if (!span) return null;
    previous = span.end;
    ranges.push(
      Decoration.mark({ class: `kalada-expression-${span.kind}` }).range(span.from, span.to),
    );
  }
  return ranges;
}
