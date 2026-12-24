import { signal, effect, batch, flush } from "elements-kit/signals";

test("writes before a flush run the effect once", () => {
  const x = signal(0);
  const y = signal(0);
  let runs = 0;
  const stop = effect(() => {
    x();
    y();
    runs++;
  });
  flush(); // first run
  expect(runs).toBe(1);
  x(1);
  y(2);
  flush();
  expect(runs).toBe(2);
  stop();
});

test("batch holds effects across a flush inside it", () => {
  const x = signal(0);
  const y = signal(0);
  const seen: string[] = [];
  const stop = effect(() => seen.push(`${x()},${y()}`));
  flush(); // first run
  batch(() => {
    x(1);
    flush(); // held until the batch ends
    y(2);
  });
  flush();
  expect(seen).toEqual(["0,0", "1,2"]);
  stop();
});
