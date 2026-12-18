import type { Children } from "@/jsx-runtime/children";
import type { Props } from "@/jsx-runtime/infer";
import { effectsInert } from "@/signals/mode";
import { isReactivePromiseLike, promise } from "@/utilities/promise";
import { isAsyncLike } from "@/utilities/async";

/** @internal Brand on a region the server rendered as an async insertion point. */
export const ASYNC_REGION = Symbol.for("elements-kit.async-region");

interface AwaitableLike {
  state: "idle" | "pending" | "fulfilled" | "rejected";
}

/** @internal Metadata stamped on an Await region getter (see claim walk). */
export interface AsyncRegionMeta {
  /** ek-data ids the server consumed for this region. */
  ids: number;
  /** True while any of the region's awaitables is pending. */
  pending(): boolean;
}

function isThenable(value: unknown): value is PromiseLike<unknown> {
  return (
    value != null &&
    (typeof value === "object" || typeof value === "function") &&
    typeof (value as PromiseLike<unknown>).then === "function"
  );
}

function toAwaitables(
  value: unknown,
): (AwaitableLike & PromiseLike<unknown>)[] {
  const list = Array.isArray(value)
    ? (value as unknown[]).flat(Infinity)
    : [value];
  const out: (AwaitableLike & PromiseLike<unknown>)[] = [];
  for (const item of list) {
    if (isReactivePromiseLike(item) || isAsyncLike(item)) {
      out.push(item as unknown as AwaitableLike & PromiseLike<unknown>);
    } else if (isThenable(item)) {
      out.push(promise(item as Promise<unknown>));
    }
  }
  return out;
}

/**
 * Loading boundary for async children — elements-kit's `Suspense` equivalent.
 *
 * Direct async children (`promise`/`async` values — including the
 * code-splitting pattern `async(() => import("./chart"))`) are detected
 * automatically; pass `when` to gate on arbitrary awaitables instead. While
 * anything is pending the client renders `fallback`; once everything settles
 * the children show. The server never renders the fallback — the stream
 * awaits and emits the real content. During hydration the server content
 * stays visible while the region is pending (no fallback flash).
 *
 * Prefer a thunk fallback (`fallback={() => <Spinner/>}`) so it renders
 * fresh each time the boundary re-enters a pending state.
 *
 * @example Code splitting with `async` + dynamic import:
 * ```tsx
 * const chart = async(() => import("./chart").then((m) => m.default));
 *
 * function Panel() {
 *   chart.run(); // server: awaited · hydration: deferred · client: import
 *   return (
 *     <Await fallback={() => <em>loading…</em>}>{chart}</Await>
 *   );
 * }
 * ```
 *
 * @example Passing props to a code-split component:
 * ```tsx
 * const chart = async(() => import("./chart").then((m) => m.default));
 * chart.run();
 *
 * <Await fallback={() => <em>loading…</em>}>
 *   {promise(chart.then((C) => () => <C data={data} />))}
 * </Await>
 * ```
 */
// Await's children may also be raw awaitables (promise()/async() values, or
// arrays mixing them with regular children) — `toAwaitables` picks them out.
type AwaitChildren =
  | Children
  | PromiseLike<Children>
  | (Children | PromiseLike<Children>)[];

export function Await(
  props: Props<{
    fallback?: Children;
    when?: unknown;
    children?: AwaitChildren;
  }>,
): Element {
  // Props arrive exactly as written, so an awaitable child, a signal, or a
  // plain value is already the thing itself — nothing to unwrap.
  const children = props.children;
  const when = props.when;
  const fromChildren = toAwaitables(children);
  const awaitables = when != null ? toAwaitables(when) : fromChildren;

  if (awaitables.length === 0) return children as Element;

  if (effectsInert()) {
    // Server render: never show the fallback — the stream awaits everything,
    // then emits the children (settled async children resolve instantly).
    return promise(
      Promise.all(awaitables).then(() => () => children),
    ) as unknown as Element;
  }

  const fallback = props.fallback as unknown;
  // Not-yet-settled counts as pending — an idle async child (deferred run not
  // yet fired during hydration) must keep the server content, not swap it out.
  const pending = () =>
    awaitables.some((a) => a.state !== "fulfilled" && a.state !== "rejected");
  // A thunk fallback stays a thunk: `mountChild` calls it, so the fallback
  // renders fresh each time the boundary re-enters a pending state.
  const region = () =>
    pending() ? (fallback as Children) : (children as Children);
  // Hydration metadata: the server consumed one ek-data id for the boundary
  // (it renders as an async insertion point when awaitables exist) plus one
  // per async child re-emitted inside; the claim walk advances its counter
  // by `ids` and keeps the server content while `pending()` holds.
  (region as unknown as Record<symbol, AsyncRegionMeta>)[ASYNC_REGION] = {
    ids: 1 + fromChildren.length,
    pending,
  };
  return region as unknown as Element;
}
