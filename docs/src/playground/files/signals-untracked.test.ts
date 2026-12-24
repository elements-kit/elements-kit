import { signal, effect, untracked, flush } from "elements-kit/signals";

test("reads without creating a dependency", () => {
  const a = signal(0);
  const b = signal(0);
  let runs = 0;
  const stop = effect(() => {
    a();
    untracked(() => b());
    runs++;
  });
  flush(); // first run
  expect(runs).toBe(1);
  b(10);
  flush();
  expect(runs).toBe(1);
  a(1);
  flush();
  expect(runs).toBe(2);
  stop();
});

test("returns the current value", () => {
  const a = signal(42);
  expect(untracked(() => a())).toBe(42);
});
