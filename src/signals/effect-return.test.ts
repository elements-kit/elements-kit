import { describe, expect, it, vi } from "vitest";
import { renderEffect, flush, onCleanup, effect, signal } from "./index.ts";

describe.each([["renderEffect", renderEffect], ["effect", effect]] as const)("%s: a returned function", (_, make) => {
  it("runs before the next run and on stop", () => {
    const s = signal(1);
    const log: string[] = [];
    const stop = make(() => {
      const v = s();
      log.push(`run ${v}`);
      return () => log.push(`clean ${v}`);
    });
    flush();
    s(2);
    flush();
    stop();
    stop();
    expect(log).toEqual(["run 1", "clean 1", "run 2", "clean 2"]);
  });

  it("runs with the other cleanups, newest first", () => {
    const log: string[] = [];
    const stop = make(() => {
      onCleanup(() => log.push("onCleanup"));
      return () => log.push("returned");
    });
    flush();
    stop();
    expect(log).toEqual(["returned", "onCleanup"]);
  });

  it("isn't tracked", () => {
    const s = signal(0);
    const other = signal(0);
    const run = vi.fn(() => {
      s();
      return () => other();
    });
    const stop = make(run);
    flush();
    s(1);
    flush();
    other(1);
    flush();
    expect(run).toHaveBeenCalledTimes(2);
    stop();
  });

  it("runs when the effect stops itself", () => {
    const s = signal(0);
    const clean = vi.fn();
    const stop: () => void = make(() => {
      if (s()) stop();
      return clean;
    });
    flush();
    s(1);
    flush();
    expect(clean).toHaveBeenCalledTimes(2);
  });

  it("ignores any other value", () => {
    const s = signal(0);
    const run = vi.fn(() => s() + 1);
    const stop = make(run);
    flush();
    s(1);
    flush();
    stop();
    expect(run).toHaveBeenCalledTimes(2);
  });
});
