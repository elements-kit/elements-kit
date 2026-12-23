import {
  effect,
  onCleanup,
  runWithOwner,
  signal,
  trigger,
  untracked,
} from "@/signals";
import { disposeElement } from "@/jsx-runtime/element";
import type { MaybeReactiveProps } from "./jsx-runtime/infer";
import { type Key, type KeyFn, mapRows } from "./map-rows";

type RenderFn<T> = (
  item: () => T,
  index: () => number,
) => Element | DocumentFragment | null;

/** The comments around a row's nodes. */
interface RowRange {
  start: ChildNode;
  end: ChildNode;
}

/**
 * Props for `<For>`, derived from its public instance fields.
 * `each` and `children` are required; `by` is optional (the index by
 * default). Non-function props also accept a reactive getter — `each` takes a
 * signal of arrays.
 *
 * `children` runs once per key. It gets the item and index as functions: a row
 * that is kept reads its new item and place from them.
 *
 * @example
 * ```tsx
 * import { signal } from "elements-kit/signals";
 * import { For } from "elements-kit";
 *
 * const todos = signal([{ id: 1, text: "write docs" }]);
 *
 * const props: ForProps<{ id: number; text: string }> = {
 *   each: todos,
 *   by: (t) => t.id,
 *   children: (t) => <li>{() => t().text}</li>,
 * };
 * ```
 */
type ForProps<T> = MaybeReactiveProps<{
  each: T[];
  by?: KeyFn<T>;
  children: RenderFn<T>;
}>;

/**
 * Keyed list renderer. See {@link ForProps} for prop details.
 *
 * @example
 * ```tsx
 * import { signal } from "elements-kit/signals";
 * import { For } from "elements-kit";
 *
 * const todos = signal([{ id: 1, text: "write docs" }]);
 *
 * <For each={todos} by={(t) => t.id}>
 *   {(t) => <li>{() => t().text}</li>}
 * </For>
 * ```
 */
export class For<T = unknown> {
  // Phantom signature: JSX reads it to infer T from props. Runtime constructs
  // with no args — createElement assigns each prop via property set afterwards.
  constructor(_props?: ForProps<T>) {}

  readonly #each = signal<T[] | (() => T[])>([]);
  get each(): T[] {
    // Unwrap plain thunks here: the read happens inside the list's
    // effect, so signals the thunk touches are tracked — `each={() => sig()}`
    // stays live even though applyProps only unwraps branded reactives.
    const v = this.#each();
    return typeof v === "function" ? v() : v;
  }
  set each(v: T[] | (() => T[])) {
    if (v === untracked(this.#each)) {
      trigger(this.#each);
      return;
    }
    this.#each(v);
  }

  by: KeyFn<T> = (_, i) => i;
  children: RenderFn<T> = () => null;

  render(): DocumentFragment {
    const fragment = createRange("<For>", "</For>", null);
    this.follow(fragment.lastChild as Comment);
    return fragment;
  }

  /**
   * @internal Shows the list before `end`, now and on every change of `each`,
   * until the owner is disposed. `claim` gives the server-rendered row for a
   * key during the first pass, or nothing when the row must be built; then
   * `claimed` runs, before any row is placed.
   */
  follow(
    end: Comment,
    claim?: (key: Key, view: () => unknown) => RowRange | undefined,
    claimed?: () => void,
  ): void {
    const rows = mapRows<T, RowRange>((item, index, key) => {
      const view = () => this.children(item, index);
      const adopted = claim?.(key, view);
      if (adopted) return adopted;
      const range = createRange(`[${key}]`, `[/${key}]`, view());
      return { start: range.firstChild!, end: range.lastChild! };
    });
    let shown: RowRange[] = [];
    effect(() => {
      const next = rows(this.each, this.by);
      claimed?.();
      const parent = end.parentNode;
      if (!parent) return;
      // Connect and disconnect callbacks fire here: they must not belong to this effect.
      runWithOwner(undefined, () => place(parent, shown, next, end));
      shown = next;
    });
    // Later rows are always built: the server's nodes are used up.
    claim = claimed = undefined;
    // Leaves the DOM alone: whatever tears the list down removes it.
    onCleanup(() => shown.forEach(disposeRange));
  }
}

// ─ Ranges ─────────────────────────────────────────────────────────────────────

/** Makes the rows before `end` go from `shown` to `next`. */
function place(parent: Node, shown: RowRange[], next: RowRange[], end: Node): void {
  const kept = new Set(next);
  for (const row of shown) {
    if (kept.has(row)) continue;
    disposeRange(row);
    for (const node of rangeNodes(row)) node.remove();
  }
  // Last to first: a row already followed by the right node stays.
  let before = end;
  for (let i = next.length - 1; i >= 0; i--) {
    const row = next[i];
    if (row.end.nextSibling !== before) {
      // A new row is still in the fragment it was built in.
      let range = row.start.parentNode!;
      if (range === parent) {
        range = document.createDocumentFragment();
        for (const node of rangeNodes(row)) range.appendChild(node);
      }
      parent.insertBefore(range, before);
    }
    before = row.start;
  }
}

function createRange(
  start: string,
  end: string,
  content: Node | null,
): DocumentFragment {
  const fragment = document.createDocumentFragment();
  fragment.appendChild(document.createComment(start));
  if (content) fragment.appendChild(content);
  fragment.appendChild(document.createComment(end));
  return fragment;
}

/** Disposes elements made with no owner; the row's scope has the rest. */
function disposeRange(range: RowRange): void {
  for (const node of rangeNodes(range))
    if (node instanceof Element) disposeElement(node);
}

// A walk, not a DOM Range: its work grows with the number of rows.
function rangeNodes(range: RowRange): ChildNode[] {
  const nodes: ChildNode[] = [];
  let node: ChildNode | null = range.start;
  while (node) {
    nodes.push(node);
    if (node === range.end) break;
    node = node.nextSibling;
  }
  return nodes;
}

// Registry brand so duplicate runtime copies recognize each other's For.
const FOR_BRAND = Symbol.for("elements-kit.for");
(For as unknown as Record<symbol, boolean>)[FOR_BRAND] = true;

/** @internal Cross-instance-safe For check (identity or brand). */
export function isForComponent(type: unknown): boolean {
  return (
    type === For ||
    (typeof type === "function" &&
      (type as unknown as Record<symbol, boolean>)[FOR_BRAND] === true)
  );
}
