import { signal, effect, flush, postEffect } from "elements-kit/signals";

test("runs immediately on creation", () => {
  const a = signal(1);
  let runs = 0;
  const stop = effect(() => {
    a();
    runs++;
  });
  expect(runs).toBe(1);
  stop();
});

test("reruns when dependencies change", () => {
  const a = signal(0);
  const seen: number[] = [];
  const stop = effect(() => seen.push(a()));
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
  stop();
  a(1);
  a(2);
  flush();
  expect(runs).toBe(1);
});

test("effect runs before every postEffect", () => {
  const a = signal(0);
  const seen: string[] = [];
  const stops = [
    postEffect(() => void (a(), seen.push("post"))),
    effect(() => void (a(), seen.push("effect"))),
  ];
  seen.length = 0;
  a(1);
  flush();
  expect(seen).toEqual(["effect", "post"]);
  stops.forEach((stop) => stop());
});
