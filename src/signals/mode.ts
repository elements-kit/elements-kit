// Mode flags live on globalThis so every runtime copy sees the same value.
interface SharedModeState {
  deferAsyncRuns: boolean;
  inertEffects: boolean;
}
const MODE_STATE = Symbol.for("elements-kit.mode-state");
const modeState: SharedModeState = ((
  globalThis as Record<symbol, SharedModeState | undefined>
)[MODE_STATE] ??= { deferAsyncRuns: false, inertEffects: false });

/**
 * @internal While true (hydrate evaluation phase), `Async.run()` records
 * intent instead of executing. Returns the previous flag.
 */
export function setDeferAsyncRuns(value: boolean): boolean {
  const prev = modeState.deferAsyncRuns;
  modeState.deferAsyncRuns = value;
  return prev;
}

/** @internal */
export function shouldDeferAsyncRuns(): boolean {
  return modeState.deferAsyncRuns;
}

/** @internal True while a server render is in progress. */
export function effectsInert(): boolean {
  return modeState.inertEffects;
}

/**
 * @internal Set by the server renderer for the length of a render: `effect()`
 * and `renderEffect()` then return a no-op stop without running. Returns the previous flag.
 */
export function setInertEffects(value: boolean): boolean {
  const prev = modeState.inertEffects;
  modeState.inertEffects = value;
  return prev;
}
