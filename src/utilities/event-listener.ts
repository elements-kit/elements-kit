import { Computed, effect, onCleanup, runWithOwner } from "../signals/index.ts";

// One wrapper per handler, so the browser still ignores a handler added twice.
const wrappers = new WeakMap<EventListenerOrEventListenerObject, EventListener>();

// A synchronous dispatch can happen inside an effect: what the handler
// builds must not belong to it, or it dies on that effect's next run.
function wrap(handler: EventListenerOrEventListenerObject): EventListener {
  let listener = wrappers.get(handler);
  if (!listener) {
    listener = function (this: EventTarget, e: Event) {
      runWithOwner(undefined, () =>
        typeof handler === "function"
          ? handler.call(this, e)
          : handler?.handleEvent(e),
      );
    };
    if (handler) wrappers.set(handler, listener);
  }
  return listener;
}

/**
 * Attaches a type-safe event listener to a target, with automatic cleanup.
 *
 * When called inside an `effect` or `effectScope` the listener is removed
 * when the scope is disposed.  When the target is a reactive getter the
 * listener is re-registered whenever the target changes.
 *
 * Remove it with the returned function: `removeEventListener` with your handler
 * doesn't. The handler runs with no owner, so `onCleanup` in it does nothing.
 *
 * @example
 * ```ts
 * import { on } from "elements-kit/utilities/event-listener";
 *
 * // Static target — listener removed when the enclosing scope ends
 * on(window, "resize", () => console.log(window.innerWidth));
 *
 * // Reactive target — listener follows the current element
 * on(activeElement, "focus", () => console.log("focused"));
 * ```
 */
export function on<K extends keyof HTMLElementEventMap>(
  target: HTMLElement | Computed<HTMLElement | null>,
  type: K,
  handler: (e: HTMLElementEventMap[K]) => void,
  options?: AddEventListenerOptions,
): () => void;
export function on<K extends keyof DocumentEventMap>(
  target: Document | Computed<Document | null>,
  type: K,
  handler: (e: DocumentEventMap[K]) => void,
  options?: AddEventListenerOptions,
): () => void;
export function on<K extends keyof WindowEventMap>(
  target: Window | Computed<Window | null>,
  type: K,
  handler: (e: WindowEventMap[K]) => void,
  options?: AddEventListenerOptions,
): () => void;
export function on(
  target: EventTarget | Computed<EventTarget | null>,
  type: string,
  handler: EventListener,
  options?: AddEventListenerOptions,
): () => void;
export function on(
  target: EventTarget | Computed<EventTarget | null>,
  type: string,
  handler: EventListenerOrEventListenerObject,
  options?: AddEventListenerOptions,
): () => void {
  const listener = wrap(handler);
  const listen = (t: EventTarget) => {
    t.addEventListener(type, listener, options);
    const remove = () => t.removeEventListener(type, listener, options);
    onCleanup(remove);
    return remove;
  };

  if (typeof target !== "function") return listen(target);
  return effect(() => {
    const el = target();
    if (el) listen(el);
  });
}
