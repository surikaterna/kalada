# Expression highlighting boundary

`@kalada/expression-syntax` owns the sole public token classification authority:
`classifyKaladaV1Expression(KaladaParseResult)`. The expression-editor package
renders those immutable presentation facts via CodeMirror state/view peers, with
no language-service, generic editor, FSX, completion, lint, or command dependency.
No classification implementation is added to the language service. Historical
PR #97 ideas are not an alternate permanent owner; #93 coordination and PR #97
delivery/merge remain outside this implementation.

Standalone mode parses document changes. Supplied mode takes only confirmed host
regions tied to the current Text identity, and never calls the parser. The host
owns guest discovery, ownership, and snapshot publication; classifications and
data-only `sourceMapping: "identity" | "crlf-to-lf"` modes confer no semantic or edit-routing authority. The
adapter does not guess host grammar, delimiters, or guest seams.

Providers receive a newly allocated, frozen plain `{ document: Text }` context,
not EditorState or a state-bearing prototype. They are synchronous pure document
analysis/lookups of existing facts, with no captured state-field/facet/view/transaction
reentry. Canonical CRLF endpoint mapping is computed by the adapter; legacy own
`mapRange` properties are rejected without invocation. Ordinary provider errors
clear decorations, but externally captured state reentry is outside the contract:
the adapter cannot sandbox that authority or roll back its side effects, and does
not manipulate private CodeMirror caches or promise blanket poison recovery.

Source and packed release manifests have intentionally different syntax floors:
canonical syntax and editor start at source `0.0.0`; source `^0.0.0` resolves the
workspace. Changesets generates both at `0.1.0`, with editor depending on canonical
`^0.1.0`. The old `@kalada/syntax` package stays at source `0.1.0`, with an additive
minor Changeset producing compatibility `0.2.0` on canonical `^0.1.0`. Host and
language-service move to the canonical public imports and receive normal patches.
CodeMirror receives an explicit patch Changeset for the transitive canonical source
mapping needed by clean typechecks/declaration builds. Its runtime and API are unchanged;
no adapter patch or unrelated propagation is manufactured.
No actual source version mutation, override, union range, or publication is required.

The compatibility entry is only `export * from "@kalada/expression-syntax"`; its
dual declarations also re-export the canonical types. Parser limits (`WeakMap`),
token provenance (`WeakSet`), grammar, semantics and direct-location authority
exist only in the canonical source. Within each format, old/new names share the
same parser and provenance. Existing ESM/CJS parser isolation is preserved, so
cross-format parse/lower fails closed; core's cross-format brand wrapper is unchanged.
Removal of the old name requires a future breaking release, not this migration.

Release gates derive artifact versions from the actual Changesets plan, validate
the canonical classification floor semantically, and prove API availability from
packed ESM/CJS imports and NodeNext declarations. Separate bootstrap assertions
and subsequent patch/minor fixtures prevent hardcoded first-release CI gates.
The normal `expression-editor:smoke` command also runs the actual packed gate on
disposable subsequent canonical patch/minor + editor patch release workspaces.
The shared `provider-routing:packed-consumers` gate derives its exact artifact
versions from that plan as well. An unchanged router is admitted only when the
plan leaves it unchanged; regression, below-API floors, wrong dependency edges,
non-local artifacts and duplicate physical installations remain rejected. A
separate subsequent canonical patch fixture exercises both neutral and opt-in
boundaries without manufacturing a routing Changeset.

Boundary and LS gates preserve exact dependency edges, caret format, API floors,
and compatibility with the planned installed version, not a fresh floor for every
compatible patch. Evolution fixtures run the actual boundary tests and packed LS
consumer, including a canonical-only patch with consumers remaining on `^0.1.0`.
Release integrity replays the pinned Changesets assembler/config/versioner on an
isolated trusted-base snapshot. It verifies the actual artifact set, versions,
dependency metadata and changelog provenance rather than bumping every dependent.

Implementation is original to this repository and uses existing public parser
tokens and CodeMirror APIs, not copied external grammar, lexer, or theme sources.
There is no new vendored provenance artifact. Architecture tests enforce the
dependency/import boundary; packed strict ESM/CJS consumers and Chromium fixtures
exercise standalone and host-supplied rendering, edit/refresh, theme, and destruction.
