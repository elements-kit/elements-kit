import { signal, effect, flush } from "elements-kit/signals";

test("reads and writes", () => {
  const count = signal(0);
  expect(count()).toBe(0);
  count(5);
  expect(count()).toBe(5);
});

test("effects see the latest write on the next flush", () => {
  const count = signal(0);
  const seen: number[] = [];
  const stop = effect(() => seen.push(count()));
  flush(); // first run
  count(1);
  count(2);
  expect(count()).toBe(2); // the value itself is already there
  flush();
  stop();
  expect(seen).toEqual([0, 2]);
});

test("dedupes equal writes (===)", () => {
  const count = signal(0);
  let runs = 0;
  const stop = effect(() => {
    count();
    runs++;
  });
  flush(); // first run
  count(0); // same value
  flush();
  stop();
  expect(runs).toBe(1);
});
