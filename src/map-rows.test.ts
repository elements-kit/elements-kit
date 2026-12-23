import { describe, expect, it } from "vitest";
import { mapRows } from "./map-rows";
import { effectScope, onCleanup } from "./signals";

function rowsOf() {
  const log: string[] = [];
  const bad = new Set<string>();
  let map!: ReturnType<typeof mapRows<string, () => string>>;
  const stop = effectScope(() => {
    map = mapRows<string, () => string>((item, index, key) => {
      if (bad.has(item())) throw new Error(item());
      log.push(`+${key}`);
      onCleanup(() => log.push(`-${key}`));
      return () => `${index()}${item()}`;
    });
  });
  const pass = (items: string[]) => map(items, (item) => item[0]);
  return { log, bad, pass, read: (views: (() => string)[]) => views.map((v) => v()), stop };
}

describe("mapRows", () => {
  it("builds new rows in order, keeps the others, ends those that left", () => {
    const { log, pass, read, stop } = rowsOf();
    const first = pass(["a1", "b1"]);
    const second = pass(["c1", "b2"]);
    expect(second[1]).toBe(first[1]);
    expect(read(second)).toEqual(["0c1", "1b2"]);
    expect(log).toEqual(["+a", "+b", "+c", "-a"]);
    stop();
    expect(log.slice(4).sort()).toEqual(["-b", "-c"]);
  });

  it("a pass that throws changes nothing and ends the rows it made", () => {
    const { log, bad, pass, read, stop } = rowsOf();
    const views = pass(["a1", "b1"]);
    bad.add("x");
    expect(() => pass(["b2", "c1", "x"])).toThrow("x");
    expect(read(views)).toEqual(["0a1", "1b1"]);
    expect(log).toEqual(["+a", "+b", "+c", "-c"]);
    expect(pass(["b1", "a1"])).toEqual([views[1], views[0]]);
    stop();
  });

  it("items sharing a key each have a row", () => {
    const { log, pass, read, stop } = rowsOf();
    const [one, two] = pass(["a1", "a2"]);
    const views = pass(["a1", "b", "a2", "a3"]);
    expect([views[0], views[2]]).toEqual([one, two]);
    expect(read(views)).toEqual(["0a1", "1b", "2a2", "3a3"]);
    pass(["a1"]);
    expect(log.filter((l) => l === "-a")).toHaveLength(2);
    stop();
  });

  it("makes a row for each hole in the array", () => {
    let map!: ReturnType<typeof mapRows<unknown, number>>;
    const stop = effectScope(() => {
      map = mapRows<unknown, number>((_, index) => index());
    });
    expect(map(Array(3), (_, i) => i)).toEqual([0, 1, 2]);
    stop();
  });
});
