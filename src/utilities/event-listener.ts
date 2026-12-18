import { Computed, effect, onCleanup, runWithOwner } from "../signals/index.ts";

/**
 * Attaches a type-safe event listener to a target, with automatic cleanup.
 *
 * When called inside an `effect` or `effectScope` the listener is removed
 * when the scope is disposed.  When the target is a reactive getter the
 * listener is re-registered whenever the target changes.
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
  // A synchronous dispatch can happen inside an effect: what the handler
  // builds must not belong to it, or it dies on that effect's next run.
  const listener = function (this: EventTarget, e: Event) {
    runWithOwner(undefined, () =>
      typeof handler === "function"
        ? handler.call(this, e)
        : handler?.handleEvent(e),
    );
  };
  const add = (t: EventTarget) =>
    options !== undefined
      ? t.addEventListener(type, listener, options)
      : t.addEventListener(type, listener);
  const del = (t: EventTarget) =>
    options !== undefined
      ? t.removeEventListener(type, listener, options)
      : t.removeEventListener(type, listener);

  if (typeof target === "function") {
    let currentRemove: () => void = () => {};
    const stopEffect = effect(() => {
      const el = target();
      if (!el) return;
      add(el);
      const remove = () => del(el);
      onCleanup(remove);
      currentRemove = remove;
    });
    return () => {
      stopEffect();
      currentRemove();
    };
  } else {
    const remove = () => del(target);
    add(target);
    onCleanup(remove);
    return remove;
  }
}
