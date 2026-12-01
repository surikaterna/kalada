# @kalada/expression-editor

Browser-neutral CodeMirror 6 expression highlighting. Runtime dependencies are
`@kalada/expression-syntax` and the `@codemirror/state` / `@codemirror/view` peers only.
Importing the package does not create a view or access the DOM. It does not provide
diagnostics, completion, hover, formatting, commands, evaluation, or host grammar.

## Standalone

```ts
import { EditorView } from "@codemirror/view";
import { kaladaExpressionHighlighting } from "@kalada/expression-editor";

const view = new EditorView({
  parent: document.querySelector("#editor")!,
  doc: 'user.age >= 18 ? "adult" : "child"',
  extensions: [kaladaExpressionHighlighting({
    parseOptions: { limits: { maxSourceLength: 100_000, maxTokens: 20_000 } },
  })],
});
// When the consumer unmounts:
view.destroy();
```

Standalone mode parses the serialized LF CodeMirror document on creation and
document changes, not on selection-only transactions. `parseOptions` uses the
public syntax parser's limits, including its validation and truncation semantics.
Documents beyond the adapter's aggregate source budget receive no marks.

The neutral session helper can also consume this extension. This is an optional
consumer composition, **not** a dependency of expression-editor:

```ts
import { createEditorSession } from "@kalada/codemirror/editor";
import { EditorView } from "@codemirror/view";
import { kaladaExpressionHighlighting } from "@kalada/expression-editor";

const session = createEditorSession({
  document: { uri: "memory:expression", version: 0, text: "count + 1" },
  extensions: [kaladaExpressionHighlighting()],
});
const view = new EditorView({
  parent: document.querySelector("#editor")!,
  doc: session.getSnapshot().text,
  extensions: [session.extension],
});
session.dispose();
view.destroy();
```

## Confirmed host regions

The host owns parsing, guest ownership, and publication. The adapter never
searches for braces, recognizes host delimiters, reparses supplied source, routes
edits, or grants semantic authority. `mode: "supplied"` requires a synchronous
provider and excludes `parseOptions`; it **never** falls back to standalone parsing.
Its argument is a new frozen plain `KaladaExpressionProviderContext` with only
`{ document: Text }`, never an EditorState. Supported providers perform synchronous,
pure document analysis or look up existing immutable host facts. They must not
capture or reenter state fields, facets, views, or transactions.

```ts
import { EditorState } from "@codemirror/state";
import { EditorView } from "@codemirror/view";
import { classifyKaladaV1Expression, parseKaladaV1Expression } from "@kalada/expression-syntax";
import {
  kaladaExpressionHighlighting, refreshKaladaExpressionHighlighting,
  type KaladaExpressionSnapshot,
} from "@kalada/expression-editor";

let published: KaladaExpressionSnapshot | null = null;
const state = EditorState.create({
  doc: "label {count + 1}",
  extensions: [kaladaExpressionHighlighting({
    mode: "supplied",
    provider: ({ document }) => published?.document === document ? published : null,
  })],
});
const view = new EditorView({ state, parent: document.querySelector("#editor")! });
// These extents are provided by the host's confirmed ownership result, not guessed by the adapter.
const from = 7, to = 16;
const source = view.state.doc.sliceString(from, to, "\n");
const parsed = parseKaladaV1Expression(source); // Existing host analysis, outside the provider.
published = Object.freeze({
  document: view.state.doc,
  regions: Object.freeze([Object.freeze({
    from, to, source,
    classification: classifyKaladaV1Expression(parsed),
  })]),
});
view.dispatch({ effects: refreshKaladaExpressionHighlighting.of(null) });
view.destroy();
```

`document` must be the **exact** `state.doc` Text identity, not an equal string or
new Text. Publication after an edit requires the refresh effect; selection changes
do not reread the provider. Doc changes immediately reread it and clear stale
marks. A synchronous provider can instead return current facts directly.
Snapshots should be immutable; the adapter reads but never mutates their facts.

Regions are ordered, nonoverlapping half-open CodeMirror UTF-16 ranges containing
guest text **only**, excluding host delimiters. `sourceMapping` is data-only:
`"identity"` (the default) or `"crlf-to-lf"`. In identity mode, `source` must
exactly equal `doc.sliceString(from, to, "\n")`; local offsets simply add `from`.
Explicit `"crlf-to-lf"` permits only raw-source CRLF to document LF differences.
The adapter computes canonical endpoints; there are no mapper callbacks. Other
text differences, unknown modes, split CRLF or surrogate-pair boundaries, and
out-of-region spans are rejected; nothing is clamped. A raw endpoint
after a CRLF subtracts one code unit for each preceding CRLF, then adds `from`.
Mapping is validation of presentation offsets, not projection/edit authority.
Any own legacy `mapRange` property is rejected, even `undefined` or an accessor,
without invoking it. There is no unpublished-API compatibility fallback.

## Failure and resource contract

`KALADA_EXPRESSION_HIGHLIGHTING_LIMITS` exports fixed ceilings: 256 regions,
1,000,000 code units per region and aggregate source, and 200,000 spans per region
and aggregate. No sorting or unbounded traversal is used. Over-budget snapshots
are rejected, not partially rendered. Regions and spans must be ordered and have
finite safe-integer bounds. Structural own-data facts are accepted without private
parser provenance; getters and function-shaped fact containers are not invoked.

Missing/stale snapshots, ordinary provider exceptions, invalid structure, unknown kinds,
overlap, source mismatch, mapping failures, and exceeded budgets all clear the
**whole snapshot** to no decorations. There is no silent stale retention or parse
fallback. `classification.incomplete` does not discard trustworthy partial spans;
it is the syntax classifier's evidence flag, not a host ownership confirmation.

This handles local callback errors and invalid returned facts, not arbitrary
external side effects. A provider that captures an actual EditorState and reenters
its fields/facets, or captures a view/transaction and dispatches, is **outside the
contract**. Document-only arguments cannot sandbox captured authority. The adapter
does not promise recovery from every exception, repair private CodeMirror caches,
or roll back external side effects.

## Palette

Marks use portable classes `kalada-expression-{identifier,string,number,keyword,
operator,punctuation,invalid,unsupported}`. A light/dark `EditorView.baseTheme`
palette is enabled by default and follows CodeMirror's dark-theme facet.
Set `palette: false` to disable it, or override classes using `EditorView.theme`:

```ts
EditorView.theme({ ".kalada-expression-string": { color: "#008060" } });
```

## Release boundary

The initial source manifest is `0.0.0`, with a minor Changeset producing `0.1.0`.
Its source dependency `@kalada/expression-syntax: ^0.0.0` resolves the development
workspace; the same release plan introduces canonical syntax `0.1.0` and rewrites
the **published** editor dependency to `^0.1.0`. The deprecated `@kalada/syntax`
compatibility package releases as `0.2.0`, depending on the same canonical floor.
Packed smoke tests derive versions from the actual Changesets plan, reject floors
below canonical `0.1.0` (where classification first exists), and install only release
tarballs. Later patch/minor plans are supported, not compared to bootstrap constants.
The unversioned source manifests are not publishable.
