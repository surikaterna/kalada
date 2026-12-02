---
"@kalada/codemirror": patch
---

Resolve transitive host/language-service expression syntax types from the canonical
workspace source during clean typechecks and declaration builds. This changes only
the build/declaration source mapping, not the generic editor runtime or its public APIs.
