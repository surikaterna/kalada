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

function checkStandalone() {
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
  return standalone;
}

function checkEmbeddedRefresh() {
  let published = null;
  const hostParent = document.querySelector("#embedded");
  const embedded = new EditorView({
    parent: hostParent,
    doc: "host {12}\nTAIL",
    extensions: kaladaExpressionHighlighting({
      mode: "supplied",
      provider: () => published,
    }),
  });
  check(markTexts(hostParent).length === 0, "Missing snapshot must clear");
  published = Object.freeze({
    document: embedded.state.doc,
    regions: [{ from: 6, to: 8, source: "12", classification: facts("12") }],
  });
  embedded.dispatch({ effects: refreshKaladaExpressionHighlighting.of(null) });
  check(markTexts(hostParent).join() === "12", "Embedded marks exclude delimiters");
  // Change only host text so snapshot identity, not guest source validation, must clear marks.
  embedded.dispatch({ changes: { from: 10, to: 14, insert: "tail" } });
  check(markTexts(hostParent).length === 0, "Stale snapshot must clear on host-only edit");
  published = { ...published, document: embedded.state.doc };
  embedded.dispatch({ effects: refreshKaladaExpressionHighlighting.of(null) });
  check(markTexts(hostParent).join() === "12", "Embedded refresh after edit");
  return embedded;
}

function checkCrlfMapping() {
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
  return mapped;
}

function checkThemes(light) {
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
  return themed;
}

async function smoke() {
  const standalone = checkStandalone();
  const embedded = checkEmbeddedRefresh();
  const mapped = checkCrlfMapping();
  const light = getComputedStyle(standalone.dom.querySelector(".kalada-expression-string")).color;
  const themed = checkThemes(light);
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
