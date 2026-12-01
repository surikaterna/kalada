import { describe, expect, it, vi } from "vitest";
import {
  classifyKaladaV1Expression,
  type KaladaParseResult,
  parseKaladaV1Expression,
} from "../index.js";

const classify = (source: string) => classifyKaladaV1Expression(parseKaladaV1Expression(source));

describe("public expression classification", () => {
  it("classifies every public token kind without resolving references", () => {
    const source = 'name "str" 12 true false null in xor + ( ) . ?. ? : @ //comment';
    const result = classify(source);
    expect(
      result.spans.map(({ range, kind }) => [source.slice(range.start, range.end), kind]),
    ).toEqual([
      ["name", "identifier"],
      ['"str"', "string"],
      ["12", "number"],
      ["true", "keyword"],
      ["false", "keyword"],
      ["null", "keyword"],
      ["in", "operator"],
      ["xor", "operator"],
      ["+", "operator"],
      ["(", "punctuation"],
      [")", "punctuation"],
      [".", "punctuation"],
      ["?.", "punctuation"],
      ["?", "punctuation"],
      [":", "punctuation"],
      ["@", "invalid"],
      ["//comment", "unsupported"],
    ]);
    expect(result.incomplete).toBe(true);
  });

  it.each(['"unfinished', "1e+", "01", '"bad\\q"'])(
    "retains malformed token facts: %s",
    (source) => {
      const result = classify(source);
      expect(result.spans).toEqual([{ kind: "invalid", range: { start: 0, end: source.length } }]);
      expect(result.incomplete).toBe(true);
    },
  );

  it("omits whitespace/EOF and preserves raw UTF-16 CRLF and astral literal offsets", () => {
    const source = 'a\r\n== "😀"';
    expect(classify(source)).toEqual({
      spans: [
        { kind: "identifier", range: { start: 0, end: 1 } },
        { kind: "operator", range: { start: 3, end: 5 } },
        { kind: "string", range: { start: 6, end: 10 } },
      ],
      incomplete: false,
    });
    expect(classify("")).toEqual({ spans: [], incomplete: false });
    expect(classify("/*a*/ 1").spans[0]?.kind).toBe("unsupported");
  });

  it("keeps parser recovery spans and reports custom limit truncation", () => {
    const recovered = classify("a + ) b");
    expect(recovered.spans.map(({ kind }) => kind)).toEqual([
      "identifier",
      "operator",
      "punctuation",
      "identifier",
    ]);
    const result = classifyKaladaV1Expression(
      parseKaladaV1Expression("a + b", { limits: { maxTokens: 2 } }),
    );
    expect(result.incomplete).toBe(true);
    expect(result.spans[0]).toEqual({ kind: "identifier", range: { start: 0, end: 1 } });
    expect(
      classifyKaladaV1Expression(parseKaladaV1Expression("abc", { limits: { maxSourceLength: 1 } }))
        .incomplete,
    ).toBe(true);
  });

  it("accepts structural supplied token facts, rejects unknown/overlap/mismatched facts without repair", () => {
    const parsed = parseKaladaV1Expression("a + b");
    const structural = JSON.parse(JSON.stringify(parsed)) as KaladaParseResult;
    expect(classifyKaladaV1Expression(structural)).toEqual(classify("a + b"));
    const tokens = [
      { kind: "identifier", text: "a", range: { start: 0, end: 1 } },
      { kind: "alien", text: " ", range: { start: 1, end: 2 } },
      { kind: "operator", text: "+", range: { start: 2, end: 3 } },
      { kind: "string", text: "b", range: { start: 2, end: 5 } },
      { kind: "eof", text: "", range: { start: 5, end: 5 } },
    ];
    const result = classifyKaladaV1Expression({
      ...parsed,
      document: { ...parsed.document, tokens },
    } as KaladaParseResult);
    expect(result.spans.map(({ kind }) => kind)).toEqual(["identifier", "operator"]);
    expect(result.incomplete).toBe(true);
  });

  it("guards descriptors, functions, bounds, and sparse arrays without invoking getters", () => {
    const getter = vi.fn(() => {
      throw new Error("not called");
    });
    const bad = Object.defineProperty({}, "document", { get: getter });
    const forgedFunction = Object.assign(() => null, parseKaladaV1Expression("x"));
    for (const input of [
      bad,
      forgedFunction,
      null,
      () => null,
      { document: { source: "x", tokens: new Array(200_003) } },
    ]) {
      expect(classifyKaladaV1Expression(input as KaladaParseResult)).toEqual({
        spans: [],
        incomplete: true,
      });
    }
    expect(getter).not.toHaveBeenCalled();
    const parsed = parseKaladaV1Expression("a");
    for (const start of [-1, NaN, Infinity, 0.5]) {
      const token = { kind: "identifier", text: "a", range: { start, end: 1 } };
      expect(
        classifyKaladaV1Expression({
          ...parsed,
          document: { ...parsed.document, tokens: [token] },
        } as KaladaParseResult).spans,
      ).toEqual([]);
    }
  });

  it("freezes all returned facts without mutating caller data", () => {
    const input = JSON.parse(JSON.stringify(parseKaladaV1Expression("x")));
    const result = classifyKaladaV1Expression(input);
    expect(Object.isFrozen(result)).toBe(true);
    expect(Object.isFrozen(result.spans)).toBe(true);
    expect(Object.isFrozen(result.spans[0])).toBe(true);
    expect(Object.isFrozen(result.spans[0]?.range)).toBe(true);
    expect(Object.isFrozen(input)).toBe(false);
  });

  it("retains valid token spans when advisory diagnostics exceed the inspection ceiling", () => {
    const parsed = parseKaladaV1Expression("x");
    const supplied = {
      ...parsed,
      diagnostics: new Array(1_002).fill({ code: "KALADA_SYNTAX_UNEXPECTED_TOKEN" }),
    } as KaladaParseResult;
    expect(classifyKaladaV1Expression(supplied)).toEqual({
      spans: [{ kind: "identifier", range: { start: 0, end: 1 } }],
      incomplete: true,
    });
  });

  it("bounds near-maximum structural work without native argument expansion", () => {
    const source = "x".repeat(199_999);
    const tokens = Array.from({ length: source.length }, (_, start) => ({
      kind: "identifier",
      text: "x",
      range: { start, end: start + 1 },
    }));
    tokens.push({ kind: "eof", text: "", range: { start: source.length, end: source.length } });
    const result = classifyKaladaV1Expression({
      document: { source, tokens },
      diagnostics: [],
    } as unknown as KaladaParseResult);
    expect(result.spans).toHaveLength(199_999);
    expect(result.incomplete).toBe(false);
  });

  it("bounds aggregate text comparisons for repeatedly forged overlapping ranges", () => {
    const source = "x".repeat(1_000_000);
    const forged = {
      kind: "identifier",
      text: `${source.slice(0, -1)}y`,
      range: { start: 0, end: source.length },
    };
    const tokens = new Array(200_000).fill(forged);
    expect(
      classifyKaladaV1Expression({
        document: { source, tokens },
        diagnostics: [],
      } as unknown as KaladaParseResult),
    ).toEqual({ spans: [], incomplete: true });
  });
});
