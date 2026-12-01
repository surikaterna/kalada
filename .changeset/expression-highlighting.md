---
"@kalada/syntax": minor
"@kalada/expression-syntax": minor
"@kalada/host": patch
"@kalada/language-service": patch
"@kalada/expression-editor": minor
---

Introduce the canonical @kalada/expression-syntax package with the existing parser,
formatting, lowering, semantic, guest-prefix and direct-location APIs plus immutable
token classification. Keep @kalada/syntax as a deprecated public-only compatibility
re-export without removing APIs or duplicating parser/provenance authority. Migrate
host and language-service public imports to canonical syntax without changing contracts.

Add a standalone or host-supplied CodeMirror expression highlighting extension
depending only on canonical syntax and state/view peers. Generated release dependency
floors target canonical ^0.1.0; source bootstrap versions remain unversioned until release.
