import { EditorState } from "@codemirror/state";
import { EditorView } from "@codemirror/view";
import * as syntax from "@kalada/expression-syntax";
import { afterEach, describe, expect, it, vi } from "vitest";
import {
  type KaladaExpressionHighlightingOptions,
  type KaladaExpressionProviderContext,
  type KaladaExpressionSnapshot,
  kaladaExpressionHighlighting,
  refreshKaladaExpressionHighlighting,
} from "../index.js";

const facts = syntax.classifyKaladaV1Expression(syntax.parseKaladaV1Expression("x"));

function readMarks(state: EditorState) {
  const ranges: { from: number; to: number; class: string }[] = [];
  for (const set of state.facet(EditorView.decorations)) {
    if (typeof set === "function") throw new Error("Unexpected view-dependent decorations");
    set.between(0, state.doc.length, (from, to, mark) => {
      ranges.push({ from, to, class: mark.spec.class });
    });
  }
  return ranges;
}

function snapshot(context: KaladaExpressionProviderContext): KaladaExpressionSnapshot {
  return {
    document: context.document,
    regions: [{ from: 0, to: 1, source: context.document.toString(), classification: facts }],
  };
}

function assertContext(context: KaladaExpressionProviderContext, state: EditorState) {
  expect(context).not.toBeInstanceOf(EditorState);
  expect(Object.getPrototypeOf(context)).toBe(Object.prototype);
  expect(Reflect.ownKeys(context)).toEqual(["document"]);
  expect(Object.isFrozen(context)).toBe(true);
  expect(context.document).toBe(state.doc);
  expect(Object.getOwnPropertyDescriptor(context, "document")?.writable).toBe(false);
  expect("facet" in context).toBe(false);
  expect("field" in context).toBe(false);
}

afterEach(() => vi.restoreAllMocks());

describe("document-only provider boundary", () => {
  it.each(["creation", "edit", "refresh"] as const)(
    "contains direct untyped facet misuse during %s without poisoning fields",
    (phase) => {
      const parse = vi.spyOn(syntax, "parseKaladaV1Expression");
      const received: KaladaExpressionProviderContext[] = [];
      let failing = phase === "creation";
      const provider = (context: KaladaExpressionProviderContext) => {
        received.push(context);
        if (failing) (context as unknown as EditorState).facet(EditorView.decorations);
        return snapshot(context);
      };
      let state = EditorState.create({
        doc: "x",
        extensions: kaladaExpressionHighlighting({ mode: "supplied", provider }),
      });
      if (phase !== "creation") {
        expect(readMarks(state)).toHaveLength(1);
        failing = true;
        state =
          phase === "edit"
            ? state.update({ changes: { from: 0, to: 1, insert: "y" } }).state
            : state.update({ effects: refreshKaladaExpressionHighlighting.of(null) }).state;
      }
      const captured = received[received.length - 1];
      if (!captured) throw new Error("Provider did not receive context");
      assertContext(captured, state);
      expect(() => state.facet(EditorView.decorations)).not.toThrow();
      expect(readMarks(state)).toEqual([]);
      state = state.update({ changes: { from: 0, to: 1, insert: "z" } }).state;
      expect(() => state.facet(EditorView.decorations)).not.toThrow();
      expect(readMarks(state)).toEqual([]);
      failing = false;
      state = state.update({ effects: refreshKaladaExpressionHighlighting.of(null) }).state;
      expect(readMarks(state)).toHaveLength(1);
      expect(state.facet(EditorView.decorations)).toHaveLength(1);
      expect(new Set(received).size).toBe(received.length);
      expect(parse).not.toHaveBeenCalled();
    },
  );

  it.each([
    ["throw", "creation"],
    ["throw", "edit"],
    ["throw", "refresh"],
    ["null", "creation"],
    ["null", "edit"],
    ["null", "refresh"],
  ] as const)("clears and restores ordinary %s responses during %s", (failure, phase) => {
    let available = phase !== "creation";
    const provider = (context: KaladaExpressionProviderContext) => {
      if (available) return snapshot(context);
      if (failure === "throw") throw new Error("analysis unavailable");
      return null;
    };
    let state = EditorState.create({
      doc: "x",
      extensions: kaladaExpressionHighlighting({ mode: "supplied", provider }),
    });
    expect(readMarks(state)).toHaveLength(available ? 1 : 0);
    if (phase !== "creation") {
      available = false;
      state =
        phase === "edit"
          ? state.update({ changes: { from: 0, to: 1, insert: "y" } }).state
          : state.update({ effects: refreshKaladaExpressionHighlighting.of(null) }).state;
    }
    expect(readMarks(state)).toEqual([]);
    state = state.update({ changes: { from: 0, to: 1, insert: "y" } }).state;
    expect(readMarks(state)).toEqual([]);
    state = state.update({ effects: refreshKaladaExpressionHighlighting.of(null) }).state;
    expect(readMarks(state)).toEqual([]);
    available = true;
    state = state.update({ effects: refreshKaladaExpressionHighlighting.of(null) }).state;
    expect(readMarks(state)).toHaveLength(1);
    state = state.update({ selection: { anchor: 1 } }).state;
    expect(readMarks(state)).toHaveLength(1);
  });

  it("rejects any own legacy mapper without invoking its externally captured state closure", () => {
    let external = EditorState.create({ doc: "x" });
    const mapper = vi.fn(() => {
      external.facet(EditorView.decorations);
      return { from: 0, to: 1 };
    });
    const getter = vi.fn(() => mapper);
    let region: unknown = { from: 0, to: 1, source: "x", classification: facts };
    const provider = ({ document }: KaladaExpressionProviderContext) =>
      ({ document, regions: [region] }) as KaladaExpressionSnapshot;
    let state = EditorState.create({
      doc: "x",
      extensions: kaladaExpressionHighlighting({ mode: "supplied", provider }),
    });
    expect(readMarks(state)).toHaveLength(1);
    external = state;
    for (const descriptor of [{ value: mapper }, { get: getter }, { value: undefined }]) {
      region = Object.defineProperty(
        { from: 0, to: 1, source: "x", classification: facts, sourceMapping: "identity" },
        "mapRange",
        descriptor,
      );
      state = state.update({ effects: refreshKaladaExpressionHighlighting.of(null) }).state;
      expect(readMarks(state)).toEqual([]);
      state = state.update({ changes: { from: 0, to: 1, insert: "x" } }).state;
      expect(() => state.facet(EditorView.decorations)).not.toThrow();
      expect(readMarks(state)).toEqual([]);
    }
    expect(mapper).not.toHaveBeenCalled();
    expect(getter).not.toHaveBeenCalled();
  });

  it("computes multiple CRLF and astral offsets inside a nonzero confirmed guest extent", () => {
    const source = 'x\r\n== "😀"\r\n+ "🛰️"';
    const classification = syntax.classifyKaladaV1Expression(
      syntax.parseKaladaV1Expression(source),
    );
    const parse = vi.spyOn(syntax, "parseKaladaV1Expression");
    const from = 7;
    const to = from + source.replace(/\r\n/gu, "\n").length;
    const state = EditorState.create({
      doc: `prefix ${source} suffix`,
      extensions: kaladaExpressionHighlighting({
        mode: "supplied",
        provider: ({ document }) => ({
          document,
          regions: [{ from, to, source, classification, sourceMapping: "crlf-to-lf" }],
        }),
      }),
    });
    expect(readMarks(state).map(({ from, to }) => [from, to])).toEqual([
      [7, 8],
      [9, 11],
      [12, 16],
      [17, 18],
      [19, 24],
    ]);
    expect(parse).not.toHaveBeenCalled();
  });

  it("rejects an unknown runtime highlighting mode without standalone fallback", () => {
    const parse = vi.spyOn(syntax, "parseKaladaV1Expression");
    const state = EditorState.create({
      doc: "x",
      extensions: kaladaExpressionHighlighting({
        mode: "unknown",
      } as unknown as KaladaExpressionHighlightingOptions),
    });
    expect(readMarks(state)).toEqual([]);
    expect(parse).not.toHaveBeenCalled();
  });
});
