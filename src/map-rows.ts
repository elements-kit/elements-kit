import {
  effectScope,
  getOwner,
  runWithOwner,
  signal,
  type Signal,
} from "@/signals";

export type Key = string | number;
export type KeyFn<T> = (item: T, index: number) => Key;

interface Row<T, R> {
  key: Key;
  item: Signal<T>;
  index: Signal<number>;
  /** What `build` returned. */
  view: R;
  dispose: () => void;
  /** The next row with the same key, while matching. */
  twin: Row<T, R> | undefined;
}

/**
 * Maps a changing list to rows, one per key. A new key calls `build` in a scope
 * of its own, a kept row reads its new item and index, and a key that leaves
 * ends its scope. New rows come first: if one throws, no row has changed.
 * The rows belong to the owner running now, not to the caller of a pass.
 */
export function mapRows<T, R>(
  build: (item: () => T, index: () => number, key: Key) => R,
): (items: readonly T[], by: KeyFn<T>) => R[] {
  const owner = getOwner();
  let rows: Row<T, R>[] = [];

  function create(key: Key, value: T, place: number): Row<T, R> {
    const item = signal(value);
    const index = signal(place);
    let view!: R;
    const dispose = runWithOwner(owner, () =>
      effectScope(() => {
        view = build(item, index, key);
      }),
    );
    return { key, item, index, view, dispose, twin: undefined };
  }

  return (items, by) => {
    // What is left here after matching has left the list.
    const old = new Map<Key, Row<T, R>>();
    for (let i = rows.length - 1; i >= 0; i--) {
      rows[i].twin = old.get(rows[i].key);
      old.set(rows[i].key, rows[i]);
    }

    const made: Row<T, R>[] = [];
    let next: Row<T, R>[];
    try {
      // Not `items.map`: it skips holes, as in `Array(3)`.
      next = Array.from(items, (item, i) => {
        const key = by(item, i);
        let row = old.get(key);
        if (!row) made.push((row = create(key, item, i)));
        else if (row.twin) old.set(key, row.twin);
        else old.delete(key);
        return row;
      });
    } catch (error) {
      for (const row of made) row.dispose();
      throw error;
    }

    rows = next;
    for (let row of old.values())
      for (; row; row = row.twin!) row.dispose();
    return next.map((row, i) => {
      row.item(items[i]);
      row.index(i);
      return row.view;
    });
  };
}
