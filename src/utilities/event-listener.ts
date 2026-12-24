import { Computed, renderEffect, onCleanup } from "../signals/index.ts";

/**
 * Attaches a type-safe event listener to a target, with automatic cleanup.
 *
 * When called inside an `effect` or `effectScope` the listener is removed
 * when the scope is disposed.  When the target is a reactive getter the
 * listener is re-registered whenever the target changes.
 *
 * An effect that dispatches the event itself runs the handler as part of its
 * run: it tracks what the handler reads, and owns what it creates.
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
  const listen = (t: EventTarget) => {
    t.addEventListener(type, handler, options);
    const remove = () => t.removeEventListener(type, handler, options);
    onCleanup(remove);
    return remove;
  };

  if (typeof target !== "function") return listen(target);
  return renderEffect(() => {
    const el = target();
    if (el) listen(el);
  });
}
