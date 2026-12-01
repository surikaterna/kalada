# Kalada

Kalada is a deterministic, expression-oriented language designed for portable, versioned
evaluation contracts. The dependency-free `@kalada/core` package exposes the native Kalada v1 API
at its canonical root. The native profile
supports typed lexical functions, bounded recursion, and the `map`, `filter`, `some`, and `every`
core function values in addition to Option, Result, temporal values, and exhaustive matches.

See the [experimental neutral diagnostic routing guide](packages/provider-routing/README.md),
[core API guide](packages/core/README.md),
[expression syntax API guide](packages/expression-syntax/README.md),
[expression highlighting guide](packages/expression-editor/README.md), and
[projection API and migration guide](packages/projection/README.md) for executable examples,
limits, security boundaries, omission semantics, and public entry points. Projection v1 constructs
JSON with explicit core expression ASTs and the five bounded `value`, `object`, `array`, `if`, and
`map` nodes. It does not execute source strings, interpolation, arbitrary JavaScript, truthiness,
merge/flatten/include/let, or implicit loops.

Modules and imports remain explicitly deferred to
[#21](https://github.com/surikaterna/kalada/issues/21); this release does not add module loading,
host effects, or asynchronous evaluation. See
[ADR-0001](docs/adr/0001-kalada-language-architecture.md) for the accepted boundaries and
[ADR-0004](docs/adr/0004-deterministic-projection-v1.md) for the complete projection-v1 contract.

## Development

### Package map

| Package | Responsibility |
| --- | --- |
| `@kalada/core` | Deterministic expression AST evaluation and value brands |
| `@kalada/expression-syntax` | Canonical parser, CST, formatting, lowering, semantic queries, direct locations and classification |
| `@kalada/syntax` | Deprecated public compatibility re-export; [migration guide](packages/syntax/README.md) |
| `@kalada/expression-editor` | Standalone/host-supplied expression highlighting with state/view peers only |
| `@kalada/host` / `@kalada/language-service` | Host contracts and headless language services using canonical syntax |
| `@kalada/codemirror` | Existing generic editor integration (runtime unchanged; canonical declaration source mapping) |
| `@kalada/provider-routing` | Expression-optional diagnostic routing |
| `@kalada/projection` / `@kalada/adapter-scheman` | Projection and schema adapter contracts (unchanged) |

The repository pins Bun in `package.json` and uses a Bun workspace.

```sh
bun install --frozen-lockfile
bun run lint
bun run typecheck
bun run test
bun run build
bun run package:smoke
bun run projection:smoke
bun run syntax:smoke
bun run syntax:browser-smoke
bun run expression-editor:smoke
bun run expression-editor:browser-smoke
```

The two `syntax:*smoke` commands cover both canonical and compatibility packages.

Changes to publishable packages require a Changeset. Publication is owned by the protected
GitHub Actions release workflow and npm trusted publishing; local or manual publication is not
part of the development workflow. The one-time projection 0.1.0 bootstrap is closed and must not
be repeated; its immutable release record is
[docs/releases/kalada-projection-0.1.0-bootstrap.md](docs/releases/kalada-projection-0.1.0-bootstrap.md).
