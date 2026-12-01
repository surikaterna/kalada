import { EditorView } from "@codemirror/view";

const light = {
  identifier: "#243746",
  string: "#176b35",
  number: "#805000",
  keyword: "#6941a5",
  operator: "#8a334a",
  punctuation: "#4b5563",
  invalid: "#b42318",
  unsupported: "#965000",
};
const dark = {
  identifier: "#d6e4ef",
  string: "#91d7a1",
  number: "#f5ce8b",
  keyword: "#c4a7ef",
  operator: "#f4a6bb",
  punctuation: "#bbc3ce",
  invalid: "#ff9990",
  unsupported: "#ffc078",
};

function rules(colors: typeof light, prefix: string) {
  return Object.fromEntries(
    Object.entries(colors).map(([kind, color]) => [
      `:where(${prefix}.kalada-expression-palette) .kalada-expression-${kind}`,
      { color },
    ]),
  );
}

export const expressionPalette = [
  EditorView.editorAttributes.of({ class: "kalada-expression-palette" }),
  EditorView.baseTheme({ ...rules(light, "&light"), ...rules(dark, "&dark") }),
];
