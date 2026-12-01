# @kalada/syntax (deprecated compatibility package)

Use [`@kalada/expression-syntax`](../expression-syntax/README.md) for new code.
This package remains available during the migration window and directly re-exports
every public runtime API and type from the canonical package. No parser, provenance
store, or core value brand is duplicated here. Removal requires a future breaking
release; this additive minor release removes no public API.

Replace imports from `@kalada/syntax` with `@kalada/expression-syntax` and declare
the canonical package as a direct dependency. API names, CST shapes, UTF-16 offsets,
guest-prefix parsing, formatting, lowering, semantic queries, direct locations,
and classification are unchanged. Private source paths were never public exports.

Old and new imports of the same module format share the canonical implementation
and its immutable provenance. As before, ESM and CommonJS load separate parser
instances: parse results cannot cross that format boundary. Core's existing
cross-format value-brand wrapper remains unchanged. Do not serialize or clone
parse results to transfer provenance; parse and lower in the same format.

The source manifest remains at `0.1.0`; the pending Changeset plans compatibility
release `0.2.0`, depending on canonical `^0.1.0`. Version generation belongs to the
normal release workflow, not to this source migration.
