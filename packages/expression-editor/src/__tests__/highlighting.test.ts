import { EditorState, Text } from "@codemirror/state";
import { EditorView } from "@codemirror/view";
import * as syntax from "@kalada/expression-syntax";
import { afterEach, describe, expect, it, vi } from "vitest";
import {
  type KaladaExpressionSnapshot,
  kaladaExpressionHighlighting,
  refreshKaladaExpressionHighlighting,
} from "../index.js";
import { suppliedDecorations } from "../supplied.js";

function classification(source: string) {
  return syntax.classifyKaladaV1Expression(syntax.parseKaladaV1Expression(source));
}

function marks(state: EditorState) {
  const result: { from: number; to: number; class: string }[] = [];
  for (const set of state.facet(EditorView.decorations)) {
    if (typeof set === "function") throw new Error("Unexpected view-dependent decorations");
    set.between(0, state.doc.length, (from, to, value) => {
      result.push({ from, to, class: value.spec.class });
    });
  }
  return result;
}

function snapshot(state: EditorState, source = state.doc.toString()): KaladaExpressionSnapshot {
  return {
    document: state.doc,
    regions: [{ from: 0, to: state.doc.length, source, classification: classification(source) }],
  };
}

afterEach(() => vi.restoreAllMocks());

describe("expression highlighting state", () => {
  it("matches canonical syntax facts in standalone and supplied modes", () => {
    const source = 'x?.field in 12 xor true ? "😀" : null';
    const standalone = EditorState.create({
      doc: source,
      extensions: kaladaExpressionHighlighting(),
    });
    const parse = vi.spyOn(syntax, "parseKaladaV1Expression");
    const facts = classification(source);
    parse.mockClear();
    const supplied = EditorState.create({
      doc: source,
      extensions: kaladaExpressionHighlighting({
        mode: "supplied",
        provider: ({ document }) => ({
          document,
          regions: [{ from: 0, to: source.length, source, classification: facts }],
        }),
      }),
    });
    expect(marks(supplied)).toEqual(marks(standalone));
    expect(marks(supplied)).toHaveLength(facts.spans.length);
    expect(parse).not.toHaveBeenCalled();
  });

  it("parses doc changes, not selection-only transactions", () => {
    const parse = vi.spyOn(syntax, "parseKaladaV1Expression");
    let state = EditorState.create({
      doc: "x",
      extensions: kaladaExpressionHighlighting({ parseOptions: { limits: { maxTokens: 1 } } }),
    });
    expect(parse).toHaveBeenCalledTimes(1);
    state = state.update({ selection: { anchor: 1 } }).state;
    expect(parse).toHaveBeenCalledTimes(1);
    state = state.update({ effects: refreshKaladaExpressionHighlighting.of(null) }).state;
    expect(parse).toHaveBeenCalledTimes(1);
    state = state.update({ changes: { from: 0, to: 1, insert: '"ok"' } }).state;
    expect(parse).toHaveBeenCalledTimes(2);
    expect(marks(state)[0]?.class).toBe("kalada-expression-string");
  });

  it("requires exact Text identity and refresh to read published snapshots", () => {
    let published: KaladaExpressionSnapshot | null = null;
    const provider = vi.fn(() => published);
    let state = EditorState.create({
      doc: "x",
      extensions: kaladaExpressionHighlighting({ mode: "supplied", provider }),
    });
    const facts = classification("x");
    const parse = vi.spyOn(syntax, "parseKaladaV1Expression");
    published = {
      document: state.doc,
      regions: [{ from: 0, to: 1, source: "x", classification: facts }],
    };
    state = state.update({ selection: { anchor: 1 } }).state;
    expect(marks(state)).toEqual([]);
    expect(provider).toHaveBeenCalledTimes(1);
    state = state.update({ effects: refreshKaladaExpressionHighlighting.of(null) }).state;
    expect(marks(state)).toHaveLength(1);
    state = state.update({ changes: { from: 0, to: 1, insert: "x" } }).state;
    expect(marks(state)).toEqual([]);
    published = { ...published, document: Text.of(["x"]) };
    state = state.update({ effects: refreshKaladaExpressionHighlighting.of(null) }).state;
    expect(marks(state)).toEqual([]);
    expect(parse).not.toHaveBeenCalled();
  });

  it("fails closed for missing and throwing providers with zero fallback parsing", () => {
    const parse = vi.spyOn(syntax, "parseKaladaV1Expression");
    for (const provider of [
      () => null,
      () => {
        throw new Error("unavailable");
      },
    ]) {
      const state = EditorState.create({
        doc: "x",
        extensions: kaladaExpressionHighlighting({ mode: "supplied", provider }),
      });
      expect(marks(state)).toEqual([]);
    }
    expect(parse).not.toHaveBeenCalled();
  });

  it("highlights only multiple confirmed guest extents, excluding host delimiters", () => {
    const identifier = classification("x");
    const number = classification("12");
    const state = EditorState.create({
      doc: "host {x} tail {12}",
      extensions: kaladaExpressionHighlighting({
        mode: "supplied",
        provider: ({ document }) => ({
          document,
          regions: [
            { from: 6, to: 7, source: "x", classification: identifier },
            { from: 15, to: 17, source: "12", classification: number },
          ],
        }),
      }),
    });
    expect(marks(state).map(({ from, to }) => [from, to])).toEqual([
      [6, 7],
      [15, 17],
    ]);
  });

  it("can disable the palette while retaining namespaced marks", () => {
    const state = EditorState.create({
      doc: "12",
      extensions: kaladaExpressionHighlighting({ palette: false }),
    });
    expect(marks(state)).toEqual([{ from: 0, to: 2, class: "kalada-expression-number" }]);
  });
});

describe("supplied snapshot boundary", () => {
  it("rejects overlap, invalid coordinates/source, unknown kinds, and out-of-region spans", () => {
    const state = EditorState.create({ doc: "x + y" });
    const valid = snapshot(state);
    const region = valid.regions[0];
    if (!region) throw new Error("Missing test region");
    const invalid = [
      { ...valid, regions: [region, region] },
      { ...valid, regions: [{ ...region, from: -1 }] },
      { ...valid, regions: [{ ...region, to: Infinity }] },
      { ...valid, regions: [{ ...region, source: "x + z" }] },
      {
        ...valid,
        regions: [
          {
            ...region,
            classification: {
              incomplete: false,
              spans: [{ range: { start: 0, end: 6 }, kind: "identifier" }],
            },
          },
        ],
      },
      {
        ...valid,
        regions: [
          {
            ...region,
            classification: {
              incomplete: false,
              spans: [{ range: { start: 0, end: 1 }, kind: "alien" }],
            },
          },
        ],
      },
    ];
    for (const value of invalid) expect(suppliedDecorations(value, state.doc).size).toBe(0);
  });

  it("computes canonical CRLF endpoints and rejects mismatched mapping modes", () => {
    const source = 'x\r\n== "😀"';
    const state = EditorState.create({ doc: `prefix ${source} suffix` });
    const region = { from: 7, to: 16, source, classification: classification(source) };
    expect(suppliedDecorations({ document: state.doc, regions: [region] }, state.doc).size).toBe(0);
    expect(
      suppliedDecorations(
        { document: state.doc, regions: [{ ...region, sourceMapping: "crlf-to-lf" }] },
        state.doc,
      ).size,
    ).toBe(3);
    for (const sourceMapping of ["identity", "unknown", null, () => "crlf-to-lf"]) {
      expect(
        suppliedDecorations(
          { document: state.doc, regions: [{ ...region, sourceMapping }] },
          state.doc,
        ).size,
      ).toBe(0);
    }
    expect(
      suppliedDecorations(
        {
          document: state.doc,
          regions: [{ ...region, source: source.replace("x", "z"), sourceMapping: "crlf-to-lf" }],
        },
        state.doc,
      ).size,
    ).toBe(0);
  });

  it("rejects split surrogate pairs and CRLF boundaries", () => {
    for (const [source, start, end] of [
      ['"😀"', 1, 2],
      ["x\r\ny", 1, 2],
    ] as const) {
      const state = EditorState.create({ doc: source });
      const value = snapshot(state, source);
      const region = {
        ...value.regions[0],
        sourceMapping: "crlf-to-lf",
        classification: { incomplete: false, spans: [{ kind: "invalid", range: { start, end } }] },
      };
      expect(suppliedDecorations({ document: state.doc, regions: [region] }, state.doc).size).toBe(
        0,
      );
    }
    const state = EditorState.create({ doc: "😀" });
    expect(
      suppliedDecorations(
        {
          document: state.doc,
          regions: [{ from: 1, to: 2, source: "\ude00", classification: classification("\ude00") }],
        },
        state.doc,
      ).size,
    ).toBe(0);
  });

  it("guards getter/function facts without invoking accessors", () => {
    const state = EditorState.create({ doc: "x" });
    const getter = vi.fn(() => {
      throw new Error("forbidden");
    });
    const value = Object.defineProperty({}, "document", { get: getter });
    const valid = snapshot(state);
    const region = Object.defineProperty({ ...valid.regions[0] }, "mapRange", { get: getter });
    const mode = Object.defineProperty({ ...valid.regions[0] }, "sourceMapping", { get: getter });
    for (const input of [
      value,
      () => valid,
      { ...valid, regions: [region] },
      { ...valid, regions: [mode] },
    ]) {
      expect(suppliedDecorations(input, state.doc).size).toBe(0);
    }
    expect(getter).not.toHaveBeenCalled();
  });

  it("enforces region, per-region, and aggregate work budgets", () => {
    const state = EditorState.create({ doc: "x" });
    const valid = snapshot(state);
    for (const regions of [
      new Array(257),
      [{ ...valid.regions[0], source: "x".repeat(1_000_001) }],
      [{ ...valid.regions[0], classification: { incomplete: false, spans: new Array(200_001) } }],
    ]) {
      expect(suppliedDecorations({ document: state.doc, regions }, state.doc).size).toBe(0);
    }
    const large = EditorState.create({ doc: "x".repeat(1_000_002) });
    const regions = [0, 500_001].map((from) => ({
      from,
      to: from + 500_001,
      source: "x".repeat(500_001),
      classification: { spans: [], incomplete: false },
    }));
    expect(suppliedDecorations({ document: large.doc, regions }, large.doc).size).toBe(0);
  });

  it("handles near-maximum supplied spans without native spread overflow", () => {
    const source = "x".repeat(199_999);
    const state = EditorState.create({ doc: source });
    const spans = Array.from({ length: source.length }, (_, start) => ({
      kind: "identifier",
      range: { start, end: start + 1 },
    }));
    expect(
      suppliedDecorations(
        {
          document: state.doc,
          regions: [
            { from: 0, to: source.length, source, classification: { spans, incomplete: false } },
          ],
        },
        state.doc,
      ).size,
    ).toBe(199_999);
  });

  it("rejects an aggregate span budget overflow even when each region is valid", () => {
    const source = "x".repeat(100_001);
    const state = EditorState.create({ doc: source + source });
    const spans = Array.from({ length: source.length }, (_, start) => ({
      kind: "identifier",
      range: { start, end: start + 1 },
    }));
    const regions = [0, source.length].map((from) => ({
      from,
      to: from + source.length,
      source,
      classification: { spans, incomplete: false },
    }));
    expect(suppliedDecorations({ document: state.doc, regions }, state.doc).size).toBe(0);
  });

  it("retains incomplete trustworthy classifications, not host syntax guesses", () => {
    const state = EditorState.create({ doc: "{not-owned}" });
    expect(suppliedDecorations({ document: state.doc, regions: [] }, state.doc).size).toBe(0);
    const partial = classification("x +");
    const malformed = EditorState.create({
      doc: "x +",
      extensions: kaladaExpressionHighlighting({
        mode: "supplied",
        provider: ({ document }) => ({
          document,
          regions: [
            { from: 0, to: 3, source: "x +", classification: { ...partial, incomplete: true } },
          ],
        }),
      }),
    });
    expect(marks(malformed).map(({ class: name }) => name)).toEqual([
      "kalada-expression-identifier",
      "kalada-expression-operator",
    ]);
  });
});
