import { type Computed, computed, untracked } from "../signals/index.ts";

/**
 * Returns a `Computed` that always holds the *previous* value of `source`.
 * Starts as `undefined` until the source changes for the first time.
 *
 * When `ignore` is provided, the previous value only updates when the ignore check fails.
 * It updates when read; changes between two reads count as one.
 *
 * @example
 * ```ts
 * import { signal } from "elements-kit/signals";
 * import { createPrevious } from "elements-kit/utilities/previous";
 *
 * const count = signal(0);
 * const prev = createPrevious(count);
 *
 * count(1); prev(); // 0
 * count(2); prev(); // 1
 * ```
 */
export function createPrevious<T>(
  source: Computed<T>,
  ignore?: (a: T, b: T) => boolean,
): Computed<T | undefined> {
  // Taken now, so a change before the first read still counts.
  let current = untracked(source);

  return computed<T | undefined>((shown) => {
    const next = source();
    // Unchanged, or a change the caller ignores: keep what was shown.
    if (next === current || ignore?.(next, current)) return shown;
    const previous = current;
    current = next;
    return previous;
  });
}
