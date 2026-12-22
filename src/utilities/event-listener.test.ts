import { describe, it, expect, vi, afterEach } from "vitest";
import { effect, effectScope, signal, flush } from "@/signals/index.ts";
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

    effect(() => {
      on(el, "click", handler);
    });

    el.dispatchEvent(new MouseEvent("click", { bubbles: true }));
    expect(handler).toHaveBeenCalledOnce();
  });

  it("removes the listener when the enclosing effect is disposed", () => {
    const el = document.createElement("div");
    document.body.appendChild(el);
    const handler = vi.fn();

    const stop = effect(() => {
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
});
