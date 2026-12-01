import { EditorState } from "@codemirror/state";
import { EditorView } from "@codemirror/view";
import {
  kaladaExpressionHighlighting,
  refreshKaladaExpressionHighlighting,
} from "@kalada/expression-editor";
import { classifyKaladaV1Expression, parseKaladaV1Expression } from "@kalada/expression-syntax";

function check(condition, reason) {
  if (!condition) throw new Error(reason);
}
function facts(source) {
  return classifyKaladaV1Expression(parseKaladaV1Expression(source));
}
function markTexts(parent) {
  return [...parent.querySelectorAll('.cm-content [class*="kalada-expression-"]')].map(
    (node) => node.textContent,
  );
}

function contextLifecycle() {
  const classification = facts("x");
  let failing = true;
  let received;
  const extension = kaladaExpressionHighlighting({
    mode: "supplied",
    provider: (context) => {
      received = context;
      check(
        Object.getPrototypeOf(context) === Object.prototype && Object.isFrozen(context),
        "Plain frozen provider context",
      );
      check(Reflect.ownKeys(context).join() === "document", "Document-only provider argument");
      if (failing) context.facet(EditorView.decorations);
      return {
        document: context.document,
        regions: [{ from: 0, to: 1, source: "x", classification }],
      };
    },
  });
  let state = EditorState.create({ doc: "x", extensions: extension });
  check(received.document === state.doc, "Exact Text in context");
  check(state.facet(EditorView.decorations)[0].size === 0, "Creation error clears without poison");
  state = state.update({ changes: { from: 0, to: 1, insert: "x" } }).state;
  check(state.facet(EditorView.decorations)[0].size === 0, "Edit error clears without poison");
  state = state.update({ effects: refreshKaladaExpressionHighlighting.of(null) }).state;
  check(state.facet(EditorView.decorations)[0].size === 0, "Refresh error clears without poison");
  failing = false;
  state = state.update({ effects: refreshKaladaExpressionHighlighting.of(null) }).state;
  check(
    state.facet(EditorView.decorations)[0].size === 1,
    "Provider facts restore after local error",
  );
}

async function smoke() {
  contextLifecycle();
  const parent = document.querySelector("#standalone");
  const standalone = new EditorView({
    parent,
    doc: 'x == "😀"',
    extensions: kaladaExpressionHighlighting(),
  });
  check(markTexts(parent).join("|") === 'x|==|"😀"', "Standalone initial marks");
  standalone.dispatch({ changes: { from: 0, to: 1, insert: "true" } });
  check(
    parent.querySelector(".kalada-expression-keyword")?.textContent === "true",
    "Standalone edit",
  );
  const light = getComputedStyle(parent.querySelector(".kalada-expression-string")).color;
  let published = null;
  const hostParent = document.querySelector("#embedded");
  const embedded = new EditorView({
    parent: hostParent,
    doc: "host {12}\nTAIL",
    extensions: kaladaExpressionHighlighting({
      mode: "supplied",
      provider: ({ document }) => (published?.document === document ? published : null),
    }),
  });
  check(markTexts(hostParent).length === 0, "Missing snapshot must clear");
  published = Object.freeze({
    document: embedded.state.doc,
    regions: [{ from: 6, to: 8, source: "12", classification: facts("12") }],
  });
  embedded.dispatch({ effects: refreshKaladaExpressionHighlighting.of(null) });
  check(markTexts(hostParent).join() === "12", "Embedded marks exclude delimiters");
  embedded.dispatch({ changes: { from: 6, to: 8, insert: "true" } });
  check(markTexts(hostParent).length === 0, "Stale snapshot must clear on edit");
  published = {
    document: embedded.state.doc,
    regions: [{ from: 6, to: 10, source: "true", classification: facts("true") }],
  };
  embedded.dispatch({ effects: refreshKaladaExpressionHighlighting.of(null) });
  check(markTexts(hostParent).join() === "true", "Embedded refresh after edit");
  const raw = 'x\r\n== "😀"\r\n+ 12';
  const mappedFacts = facts(raw);
  const mappedParent = document.querySelector("#mapped");
  const mapped = new EditorView({
    parent: mappedParent,
    doc: `host {${raw}} tail`,
    extensions: kaladaExpressionHighlighting({
      mode: "supplied",
      provider: ({ document }) => ({
        document,
        regions: [
          {
            from: 6,
            to: 6 + raw.replace(/\r\n/gu, "\n").length,
            source: raw,
            classification: mappedFacts,
            sourceMapping: "crlf-to-lf",
          },
        ],
      }),
    }),
  });
  check(markTexts(mappedParent).join("|") === 'x|==|"😀"|+|12', "Canonical data-only CRLF mapping");
  const themeParent = document.querySelector("#theme");
  const themed = new EditorView({
    parent: themeParent,
    doc: '"s"',
    extensions: [kaladaExpressionHighlighting(), EditorView.theme({}, { dark: true })],
  });
  const dark = getComputedStyle(themeParent.querySelector(".kalada-expression-string")).color;
  check(light !== dark, "Light/dark palette");
  themed.setState(
    EditorState.create({
      doc: '"s"',
      extensions: [
        kaladaExpressionHighlighting(),
        EditorView.theme({ ".kalada-expression-string": { color: "rgb(4, 5, 6)" } }),
      ],
    }),
  );
  check(
    getComputedStyle(themeParent.querySelector(".kalada-expression-string")).color ===
      "rgb(4, 5, 6)",
    "Default palette can be overridden",
  );
  themed.setState(
    EditorState.create({
      doc: '"s"',
      extensions: kaladaExpressionHighlighting({ palette: false }),
    }),
  );
  check(
    getComputedStyle(themeParent.querySelector(".kalada-expression-string")).color !== light,
    "Disabled palette must not leak from other view",
  );
  themed.setState(
    EditorState.create({
      doc: '"s"',
      extensions: [
        kaladaExpressionHighlighting({ palette: false }),
        EditorView.theme({ ".kalada-expression-string": { color: "rgb(1, 2, 3)" } }),
      ],
    }),
  );
  const overridden = getComputedStyle(themeParent.querySelector(".kalada-expression-string")).color;
  check(overridden === "rgb(1, 2, 3)", `Palette disable/override: ${overridden}`);
  for (const view of [standalone, embedded, mapped, themed]) view.destroy();
  check(document.querySelectorAll(".cm-editor").length === 0, "Destroy releases all views");
}

smoke()
  .then(() => {
    globalThis.expressionSmoke = "passed";
  })
  .catch((error) => {
    globalThis.expressionSmoke = error.message;
  });
