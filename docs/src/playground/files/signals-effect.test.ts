import { signal, effect, flush, renderEffect } from "elements-kit/signals";

test("first runs in the flush after it is created", () => {
  const a = signal(1);
  let runs = 0;
  const stop = effect(() => {
    a();
    runs++;
  });
  expect(runs).toBe(0);
  flush();
  expect(runs).toBe(1);
  stop();
});

test("reruns when dependencies change", () => {
  const a = signal(0);
  const seen: number[] = [];
  const stop = effect(() => seen.push(a()));
  flush(); // first run
  a(1);
  flush();
  a(2);
  flush();
  stop();
  expect(seen).toEqual([0, 1, 2]);
});

test("stop() disposes — no more runs", () => {
  const a = signal(0);
  let runs = 0;
  const stop = effect(() => {
    a();
    runs++;
  });
  flush();
  stop();
  a(1);
  a(2);
  flush();
  expect(runs).toBe(1);
});

test("renderEffect runs right away, then before every effect", () => {
  const a = signal(0);
  const seen: string[] = [];
  const stops = [
    effect(() => void (a(), seen.push("effect"))),
    renderEffect(() => void (a(), seen.push("render"))),
  ];
  expect(seen).toEqual(["render"]);
  flush();
  seen.length = 0;
  a(1);
  flush();
  expect(seen).toEqual(["render", "effect"]);
  stops.forEach((stop) => stop());
});
