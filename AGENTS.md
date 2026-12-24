# AGENTS.md

- [ARCHITECTURE.md](ARCHITECTURE.md) — how the library works (reactive model, JSX, custom elements, cleanup, glossary).
- [CONTRIBUTING.md](CONTRIBUTING.md) — quick start, build & test, quality bars, versioning, extending utilities, PR checklist.
- [DOCS.md](DOCS.md) — doc-authoring rules (file ownership, page template, playground conventions, terminology).
- [README.md](README.md) — overview and module map; full API lives in the docs ([docs/content/docs/](docs/content/docs/)).

## Repo map

| Path | Role |
|------|------|
| [src/index.ts](src/index.ts) | Root barrel — `For`, re-exports |
| [src/signals/](src/signals/) | `signal`, `computed`, `effect`, `renderEffect`, `effectScope`, `batch`, `flush`, `onFlush`, `untracked`, `trigger`, `onCleanup`, `errorBoundary`, `getOwner`, `runWithOwner`, `@reactive`. `system.ts` + `lib.ts` are the engine; kit code goes in `index.ts` / `mode.ts` |
| [src/jsx-runtime/](src/jsx-runtime/) | JSX factory, `createElement`, `For`, slots, fragments |
| [src/attributes.ts](src/attributes.ts) | `@attributes` decorator |
| [src/slot.ts](src/slot.ts) | `Slot` class |
| [src/server/](src/server/) | `renderToStream`, `renderToString` — streaming HTML renderer (no DOM, edge-safe) |
| [src/hydrate/](src/hydrate/) | `hydrate` — claim-mode adoption of server-rendered DOM |
| [src/integrations/react.ts](src/integrations/react.ts) | `useSignal`, `useScope` |
| [src/utilities/](src/utilities/) | Reactive browser-API helpers — [catalog](src/utilities/README.md) |
| [src/utilities/environment.ts](src/utilities/environment.ts) | `isBrowser` guard |
| [src/polyfill.ts](src/polyfill.ts) | `Symbol.dispose` shim only |
| [docs/](docs/) | Astro + fumadocs docs |
| [docs/content/docs/](docs/content/docs/) | `.mdx` guides |
| [docs/src/playground/files/](docs/src/playground/files/) | Playground examples (`?raw` imports; registry in `examples.ts`) |
| [example/](example/) | Vite sandbox |
| [tsdown.config.ts](tsdown.config.ts) | Build config |
| [vitest.config.ts](vitest.config.ts) | Tests |

## Conventions

- **Naming**: `createX` for factories, verbs for listeners (`on`, `onClickOutside`), imperatives for triggers (`retry`, `async`, `promise`, `navigate`), pre-instantiated singletons for page state (`online`, `windowFocused`, `activeElement`, `currentLocation`). One primary export per module; filename = primary export.
- **Reactive children in JSX**: `{() => count()}` or pass the signal — never `{count()}`. ([ARCHITECTURE §4](ARCHITECTURE.md))
- **`onCleanup`**: works in `effect` / `effectScope` / `computed`. Any depth. ([ARCHITECTURE §3, §6](ARCHITECTURE.md))
- **Effects are queued**: `effect` is the default and runs after the DOM is updated, its first run too. `renderEffect` runs right away, then with the updates: library DOM writes, or code that can't wait. A write re-runs both on a microtask. Call `flush()` before reading what an effect produces — in tests too. ([ARCHITECTURE §3](ARCHITECTURE.md))
- **Detach with `runWithOwner(undefined, …)`**: `untracked` keeps the owner, so it does not detach a scope or a computed.
- **`Disposable`**: on struct returns only. Never on raw `Signal` / `Computed`. ([ARCHITECTURE §6](ARCHITECTURE.md))
- **Factory assumes a scope**. Cleanup routes through `onCleanup`.
- **Utility-to-utility deps**: import only foundation modules — `event-listener` (`on`), `event-driven` (`fromEvent` / `sync`), `resize-observer`, `intersection-observer`, `mutation-observer`. No cycles. Update [dep graph](src/utilities/README.md) on add.
- **Node import safety**: module-level reads of `window` / `document` / `screen` / `navigator` / `location` / `history` gate through `isBrowser`. Factories touching globals inside their body are fine.
- **No wrapper elements**: JSX + Slot emit direct DOM.

## Do-not

- No VDOM, no diffing.
- No React wrappers in core — bridge hooks only in `integrations/react`.
- No runtime deps beyond `dom-expressions`, imported only under `src/ui/overlay/` (fallback for browsers without CSS anchor positioning; drop when Firefox ships `position-area`).
- SSR/hydration live only in `src/server/` + `src/hydrate/` — the client runtime's sole SSR touchpoint is the renderer-dispatch check in `createElement`. Server code must never land in client bundles.
- No `console.*` under [src/](src/). Brand symbols (`SIGNAL` / `COMPUTED` / `EFFECT` / `EFFECT_SCOPE`) don't log. Playground, example, tests, JSDoc may log.
- No `Symbol.dispose` on `Signal` / `Computed`.
- No cycles in utilities graph.
- No swallowing effect errors — let them propagate.
- No new barrel files. Import from the owning file; don't add re-export `index.ts` files beyond the existing subpath entries.
