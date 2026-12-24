import { describe, expect, it, vi } from "vitest";
import { batch, computed, renderEffect, flush, getOwner, signal, trigger } from "./index.ts";
import { watch } from "./lib.ts";

describe("watch", () => {
  it("tells at the end of each write that reaches its source, with the new value", () => {
    const a = signal(1);
    const other = signal(1);
    const double = computed(() => a() * 2);
    const seen: number[] = [];
    const stop = watch(double, () => seen.push(double()));
    expect(seen).toEqual([]);

    a(2);
    a(3);
    other(2);
    expect(seen).toEqual([4, 6]);

    stop();
    stop();
    a(4);
    flush();
    expect(seen).toEqual([4, 6]);
  });

  it("tells once when the outermost batch ends, and never sees it half done", () => {
    const items = signal(["a", "b"]);
    const at = signal(1);
    const read = vi.fn(() => items()[at()].toUpperCase());
    const item = computed(read);
    const tell = vi.fn(() => item());
    watch(item, tell);
    read.mockClear();
    batch(() => {
      batch(() => items(["z"]));
      at(0);
      expect(tell).not.toHaveBeenCalled();
    });
    expect(tell).toHaveBeenCalledOnce();
    expect(tell).toHaveReturnedWith("Z");
    expect(read).toHaveBeenCalledOnce();
  });

  it("tells inside an effect, which neither tracks nor owns what it does", () => {
    const go = signal(0);
    const a = signal(0);
    const read = signal(0);
    const owners: unknown[] = [];
    watch(a, () => {
      read();
      owners.push(getOwner());
    });
    const run = vi.fn(() => {
      if (go()) a(go());
    });
    renderEffect(run);
    go(1);
    flush();
    expect(owners).toEqual([undefined]);

    read(1);
    flush();
    expect(run).toHaveBeenCalledTimes(2);
  });

  it("goes on after its source throws, and follows what it reads now", () => {
    const a = signal(0);
    const b = signal(0);
    const source = computed(() => {
      if (a() === 1) throw new Error("boom");
      return a() === 2 ? b() : a();
    });
    const tell = vi.fn();
    watch(source, tell);
    a(1);
    a(2);
    b(1);
    expect(tell).toHaveBeenCalledTimes(3);
  });

  it("tells on trigger", () => {
    const list = signal<number[]>([]);
    const tell = vi.fn();
    watch(list, tell);
    list().push(1);
    trigger(list);
    expect(tell).toHaveBeenCalledOnce();
  });

  it("isn't told once another one stopped it", () => {
    const a = signal(0);
    const second = vi.fn();
    let stop = () => {};
    watch(a, () => stop());
    stop = watch(a, second);
    a(1);
    expect(second).not.toHaveBeenCalled();
  });

  it("a write inside one tells each of the rest once", () => {
    const a = signal(0);
    const b = signal(0);
    const told: string[] = [];
    watch(a, () => {
      told.push("first");
      b(1);
    });
    watch(a, () => told.push("second"));
    watch(b, () => told.push("b"));
    a(1);
    expect(told.sort()).toEqual(["b", "first", "second"]);
    a(2);
    expect(told.length).toBe(5);
  });
});
