import { describe, it, expect } from "vitest";
import { effectScope, signal, flush } from "../signals/index.ts";
import { createPrevious } from "@/utilities/previous.ts";

describe("createPrevious", () => {
  it("starts as undefined", () => {
    const s = signal(1);
    let p!: ReturnType<typeof createPrevious<number>>;
    effectScope(() => {
      p = createPrevious(s);
    });
    expect(p()).toBeUndefined();
  });

  it("returns the previous value after a change", () => {
    const s = signal(1);
    let p!: ReturnType<typeof createPrevious<number>>;
    effectScope(() => {
      p = createPrevious(s);
    });

    s(2);
    flush();
    expect(p()).toBe(1);
  });

  it("tracks each successive previous value", () => {
    const s = signal("a");
    let p!: ReturnType<typeof createPrevious<string>>;
    effectScope(() => {
      p = createPrevious(s);
    });

    s("b");
    flush();
    expect(p()).toBe("a");

    s("c");
    flush();
    expect(p()).toBe("b");
  });

  it("does not update after scope disposal", () => {
    const s = signal(10);
    let p!: ReturnType<typeof createPrevious<number>>;
    const stop = effectScope(() => {
      p = createPrevious(s);
    });

    s(20);
    flush();
    stop();
    s(30);
    flush();
    expect(p()).toBe(10); // frozen at the value before disposal
  });
});

describe("createPrevious with isEqual (distinct mode)", () => {
  it("starts as undefined", () => {
    const s = signal(0);
    let prev!: ReturnType<typeof createPrevious<number>>;
    effectScope(() => {
      prev = createPrevious(s, Object.is);
    });
    expect(prev()).toBeUndefined();
  });

  it("updates previous when value changes", () => {
    const s = signal(0);
    let prev!: ReturnType<typeof createPrevious<number>>;
    effectScope(() => {
      prev = createPrevious(s, Object.is);
    });
    s(1);
    flush();
    expect(prev()).toBe(0);
  });

  it("does not update previous when value is the same", () => {
    const s = signal(0);
    let prev!: ReturnType<typeof createPrevious<number>>;
    effectScope(() => {
      prev = createPrevious(s, Object.is);
    });
    s(1);
    flush();
    expect(prev()).toBe(0);
    // Set to same value as current (1) — prev should stay 0
    s(1);
    flush();
    expect(prev()).toBe(0);
  });

  it("uses a custom equality function", () => {
    const s = signal({ id: 1 });
    let prev!: ReturnType<typeof createPrevious<{ id: number }>>;
    effectScope(() => {
      prev = createPrevious(s, (a, b) => a.id === b.id);
    });
    // Same id — should NOT update prev
    s({ id: 1 });
    flush();
    expect(prev()).toBeUndefined();
    // Different id — should update prev
    s({ id: 2 });
    flush();
    expect(prev()?.id).toBe(1);
  });
});

describe("createPrevious: read right after a write", () => {
  it("gives the previous value without a flush", () => {
    const count = signal(0);
    const prev = createPrevious(count);
    expect(prev()).toBeUndefined();
    count(1);
    expect(prev()).toBe(0);
    count(2);
    expect(prev()).toBe(1);
  });

  it("counts changes between two reads as one", () => {
    const count = signal(0);
    const prev = createPrevious(count);
    prev();
    count(1);
    count(2);
    expect(prev()).toBe(0);
  });

  it("follows changes nobody read", () => {
    const count = signal(0);
    const prev = createPrevious(count, (next) => next < 0);
    for (const n of [1, 2, 3, -1]) {
      count(n);
      flush();
    }
    expect(prev()).toBe(2);
  });

  it("keeps its value when read again with no change", () => {
    const count = signal(0);
    const prev = createPrevious(count);
    count(1);
    expect(prev()).toBe(0);
    expect(prev()).toBe(0);
  });
});
