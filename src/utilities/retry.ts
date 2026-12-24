import { renderEffect, signal, untracked } from "@/signals";

type RetryDelay = number | ((attempt: number) => number);

/**
 * Wraps `fn` to retry up to `attempts` times on failure.
 * Delay (if provided) is inserted between failures only — not after the last.
 * Each attempt runs in an effect scope so `onCleanup` inside `fn` fires before each retry.
 * Called in an effect or scope, it stops with it: the attempt under way is cleaned up and no other starts.
 * If more attempts were left, its promise never settles.
 *
 * @example
 * ```ts
 * import { retry } from "elements-kit/utilities/retry";
 *
 * // Constant 500ms delay between retries
 * const load = retry(() => fetch("/api").then(r => r.json()), 3, 500);
 *
 * // Exponential backoff
 * const loadBackoff = retry(
 *   () => fetch("/api").then(r => r.json()),
 *   5,
 *   (attempt) => 2 ** attempt * 100,
 * );
 * ```
 */
export function retry<T>(
  fn: () => Promise<T>,
  attempts: number,
  delay?: RetryDelay,
): () => Promise<T> {
  return () =>
    new Promise<T>((resolve, reject) => {
      const attempt = signal(0);
      // One effect runs every attempt, so none starts once its owner has stopped.
      const stop = renderEffect(() => {
        const i = attempt();
        const next = () => attempt(i + 1);
        new Promise<T>((done) => done(untracked(fn)))
          .then(
            (value) => {
              stop();
              resolve(value);
            },
            (error) => {
              if (i + 1 >= attempts) throw error;
              if (delay === undefined) next();
              else setTimeout(next, typeof delay === "function" ? delay(i) : delay);
            },
          )
          .catch((error) => {
            stop();
            reject(error);
          });
      });
    });
}
