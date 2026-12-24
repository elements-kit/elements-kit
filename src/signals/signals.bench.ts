import { bench, describe } from "vitest";
import { computed, effect, flush, signal } from "@/signals/index.ts";
import { watch } from "./lib.ts";

describe("signals — updates", () => {
  const count = signal(0);
  const double = computed(() => count() * 2);
  effect(() => void double());
  let n = 0;
  bench("10,000 writes, each reaching an effect through a computed", () => {
    for (let i = 0; i < 10_000; i++) {
      count(++n);
      flush();
    }
  });

  const alone = signal(0);
  const next = computed(() => alone() + 1);
  bench("10,000 writes, each followed by a read of a computed", () => {
    for (let i = 0; i < 10_000; i++) {
      alone(++n);
      next();
    }
  });
});

describe("signals — creation", () => {
  bench("create and read 10,000 computeds", () => {
    const source = signal(1);
    for (let i = 0; i < 10_000; i++) computed(() => source() + i)();
  });
});

// Ten times the watchers should take about ten times as long.
describe("signals — one write, N watchers", () => {
  for (const N of [4_000, 40_000]) {
    const source = signal(0);
    for (let i = 0; i < N; i++) watch(source, () => {});
    let n = 0;
    bench(`${N} watchers`, () => source(++n));
  }
});
