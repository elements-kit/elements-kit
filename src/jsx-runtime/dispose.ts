import type { OwnerNode } from "../signals";

export type Disposer = () => void;

/** Who owns an element made by JSX: undefined when nothing was running. */
export const OWNER = Symbol.for("elements-kit.owner");

export type Owned = { [OWNER]?: OwnerNode } & Partial<Disposable>;

const DISPOSABLES = new WeakMap<object, Set<Disposer>>();

const sharedDispose = function (this: object) {
  const set = DISPOSABLES.get(this);
  if (!set) return;
  DISPOSABLES.delete(this);
  set.forEach((fn) => fn());
  set.clear();
};

export function attachDisposables(
  target: Element | DocumentFragment,
  disposers: Set<Disposer>,
): void {
  const existing = DISPOSABLES.get(target);
  if (existing) {
    disposers.forEach((d) => existing.add(d));
    return;
  }
  DISPOSABLES.set(target, disposers);
  // Bind here so callers that extract `node[Symbol.dispose]` and invoke later
  // (e.g. mountChild stashing it in onCleanup) still resolve `this` correctly.
  // Bound functions are smaller than closures — no captured environment.
  Object.defineProperty(target, Symbol.dispose, {
    value: sharedDispose.bind(target),
    configurable: true,
  });
}

/** Forgets a disposer that already ran, so a kept element doesn't collect them. */
export function detachDisposer(target: object, disposer: Disposer): void {
  DISPOSABLES.get(target)?.delete(disposer);
}
