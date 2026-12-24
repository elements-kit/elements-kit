import { describe, it, expect, vi, afterEach } from "vitest";
import { renderEffect, effectScope, signal, flush } from "@/signals/index.ts";
import { on } from "./event-listener.ts";

afterEach(() => {
  document.body.innerHTML = "";
});

describe("createEventListener", () => {
  it("fires once for the same handler added twice, as the browser does", () => {
    const el = document.createElement("div");
    const handler = vi.fn();
    const object = { handleEvent: vi.fn() };
    on(el, "click", handler);
    const stop = on(el, "click", handler);
    on(el, "click", object as unknown as EventListener);
    on(el, "click", object as unknown as EventListener);

    el.click();
    expect(handler).toHaveBeenCalledOnce();
    expect(object.handleEvent).toHaveBeenCalledOnce();

    stop();
    el.click();
    expect(handler).toHaveBeenCalledOnce();
  });

  it("fires the handler when the event is dispatched", () => {
    const el = document.createElement("div");
    document.body.appendChild(el);
    const handler = vi.fn();

    renderEffect(() => {
      on(el, "click", handler);
    });

    el.dispatchEvent(new MouseEvent("click", { bubbles: true }));
    expect(handler).toHaveBeenCalledOnce();
  });

  it("removes the listener when the enclosing effect is disposed", () => {
    const el = document.createElement("div");
    document.body.appendChild(el);
    const handler = vi.fn();

    const stop = renderEffect(() => {
      on(el, "click", handler);
    });

    stop();
    el.dispatchEvent(new MouseEvent("click", { bubbles: true }));
    expect(handler).not.toHaveBeenCalled();
  });

  it("removes the listener when the enclosing scope is disposed", () => {
    const el = document.createElement("div");
    document.body.appendChild(el);
    const handler = vi.fn();

    const stop = effectScope(() => {
      on(el, "click", handler);
    });

    stop();
    el.dispatchEvent(new MouseEvent("click", { bubbles: true }));
    expect(handler).not.toHaveBeenCalled();
  });

  it("re-registers the listener when a reactive target changes", () => {
    const el1 = document.createElement("div");
    const el2 = document.createElement("div");
    document.body.append(el1, el2);

    const target = signal<HTMLElement>(el1);
    const handler = vi.fn();

    effectScope(() => {
      on(() => target(), "click", handler);
    });

    el1.dispatchEvent(new MouseEvent("click"));
    expect(handler).toHaveBeenCalledTimes(1);

    target(el2);
    flush();

    el1.dispatchEvent(new MouseEvent("click"));
    expect(handler).toHaveBeenCalledTimes(1); // old listener removed

    el2.dispatchEvent(new MouseEvent("click"));
    expect(handler).toHaveBeenCalledTimes(2);
  });

  it("an effect that clicks re-runs when a signal the handler reads changes", () => {
    const button = document.createElement("button");
    const count = signal(0);
    const seen: number[] = [];
    const off = on(button, "click", () => seen.push(count()));
    const stop = renderEffect(() => button.click());

    count(1);
    flush();
    expect(seen).toEqual([0, 1]);

    stop();
    count(2);
    flush();
    expect(seen).toEqual([0, 1]);
    off();
  });

  it("an effect made in a handler ends when the effect that clicked re-runs", () => {
    const button = document.createElement("button");
    const count = signal(0);
    const open = signal(true);
    const seen: number[] = [];
    const off = on(button, "click", () => {
      renderEffect(() => void seen.push(count()));
    });
    const stop = renderEffect(() => {
      if (open()) button.click();
    });

    open(false);
    flush();
    count(1);
    flush();
    expect(seen).toEqual([0]);
    stop();
    off();
  });

  it("a listener added in a handler is replaced when the effect that clicked re-runs", () => {
    const button = document.createElement("button");
    const other = document.createElement("button");
    const run = signal(0);
    const inner = vi.fn();
    const off = on(button, "click", () => {
      on(other, "click", () => inner());
    });
    const stop = renderEffect(() => {
      run();
      button.click();
    });

    run(1);
    flush();
    other.click();
    expect(inner).toHaveBeenCalledTimes(1);

    stop();
    other.click();
    expect(inner).toHaveBeenCalledTimes(1);
    off();
  });

  it("removeEventListener with the same handler removes it", () => {
    const button = document.createElement("button");
    const handler = vi.fn();
    on(button, "click", handler);
    button.removeEventListener("click", handler);
    button.click();
    expect(handler).not.toHaveBeenCalled();
  });

  it("a listener added in an effect is replaced when the effect re-runs", () => {
    const button = document.createElement("button");
    const run = signal(0);
    const seen: number[] = [];
    const stop = renderEffect(() => {
      const n = run();
      on(button, "click", () => seen.push(n));
    });

    run(1);
    flush();
    button.click();
    expect(seen).toEqual([1]);

    stop();
    button.click();
    expect(seen).toEqual([1]);
  });
});
