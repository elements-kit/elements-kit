import { signal, effect, untracked, trigger } from "elements-kit/signals";

export const x = signal(1);
export const y = signal(2);
export const batchLogs = signal<string[]>([]);

effect(() => {
  untracked(batchLogs).push(`x: ${x()}, y: ${y()}`);
  trigger(batchLogs);
});

// Effects run after the current code, so both writes give one log, not two.
export function addTenToBoth() {
  x(x() + 10);
  y(y() + 10);
}
