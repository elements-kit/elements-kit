import { Activity, StrictMode, act, createElement as h, type ReactNode } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { computed, renderEffect, flush, signal } from "@/signals/index.ts";
import { useScope, useSignal } from "./react.ts";

let host: HTMLElement;
let root: Root;
const show = (node: ReactNode) => act(async () => root.render(node));
const write = (fn: () => void) => act(async () => (fn(), flush()));

beforeEach(() => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  host = document.createElement("div");
  root = createRoot(host);
});
afterEach(async () => {
  await act(async () => root.unmount());
  vi.unstubAllGlobals();
});

describe("useSignal", () => {
  it("takes a computed that returns a new object each time", async () => {
    const count = signal(1);
    const list = computed(() => [count()]);
    const List = (_: { n: number }) => h("p", null, String(useSignal(list)));
    await show(h(List, { n: 1 }));
    await show(h(List, { n: 2 }));
    await write(() => count(2));
    expect(host.textContent).toBe("2");
  });
});

describe("useScope", () => {
  function setup() {
    const count = signal(1);
    const seen: number[] = [];
    const callback = () => {
      renderEffect(() => {
        seen.push(count());
      });
      return computed(() => count() * 2);
    };
    const Double = () => h("p", null, useScope<number>(callback) as number);
    return { count, seen, Double };
  }

  it("follows its computed, and stops on unmount", async () => {
    const { count, seen, Double } = setup();
    await show(h(Double));
    expect(host.textContent).toBe("2");
    await write(() => count(2));
    expect(host.textContent).toBe("4");
    await show(null);
    await write(() => count(3));
    expect(seen).toEqual([1, 2]);
  });

  it("follows its computed in StrictMode", async () => {
    const { count, seen, Double } = setup();
    await show(h(StrictMode, null, h(Double)));
    await write(() => count(2));
    expect(host.textContent).toBe("4");
    await show(null);
    seen.length = 0;
    await write(() => count(3));
    expect(host.textContent).toBe("");
  });

  it("follows a computed from an inline callback in StrictMode", async () => {
    const count = signal(1);
    const Double = () => h("p", null, useScope(() => computed(() => count() * 2)) as number);
    await show(h(StrictMode, null, h(Double)));
    await write(() => count(2));
    expect(host.textContent).toBe("4");
    await write(() => count(3));
    expect(host.textContent).toBe("6");
  });

  it("switches to a new callback, and stops the old one", async () => {
    const count = signal(1);
    const log: string[] = [];
    const by = (n: number) => () => {
      renderEffect(() => {
        log.push(`x${n}: ${count()}`);
        return () => log.push(`x${n} stopped`);
      });
      return computed(() => count() * n);
    };
    const [double, triple] = [by(2), by(3)];
    const Times = (props: { callback: typeof double }) =>
      h("p", null, useScope<number>(props.callback) as number);
    await show(h(Times, { callback: double }));
    await show(h(Times, { callback: triple }));
    expect(host.textContent).toBe("3");
    expect(log).toEqual(["x2: 1", "x3: 1", "x2 stopped"]);

    await write(() => count(2));
    expect(host.textContent).toBe("6");
    expect(log.slice(3)).toEqual(["x3 stopped", "x3: 2"]);
  });

  it("runs effects alone when the callback returns nothing", async () => {
    const count = signal(1);
    const seen: number[] = [];
    let value: unknown = "unset";
    let renders = 0;
    const callback = () => {
      renderEffect(() => {
        seen.push(count());
      });
    };
    const Logger = () => {
      renders++;
      value = useScope(callback);
      return null;
    };
    await show(h(Logger));
    await write(() => count(2));
    expect(seen).toEqual([1, 2]);
    expect(value).toBeUndefined();
    expect(renders).toBe(1);

    await show(null);
    await write(() => count(3));
    expect(seen).toEqual([1, 2]);
  });

  it("goes on after it is hidden and shown again", async () => {
    const { count, seen, Double } = setup();
    const app = (mode: "visible" | "hidden") => h(Activity, { mode, children: h(Double) });
    await show(app("visible"));
    await show(app("hidden"));
    seen.length = 0;
    await write(() => count(2));
    expect(seen).toEqual([]);
    await show(app("visible"));
    expect(host.textContent).toBe("4");
    await write(() => count(3));
    expect(host.textContent).toBe("6");
    expect(seen).toEqual([2, 3]);
  });
});
