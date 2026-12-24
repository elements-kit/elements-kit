import { describe, it, expect } from "vitest";
import { renderEffect, onCleanup, signal, flush } from "./signals";
import { render } from "./render";
import { createElement } from "./jsx-runtime/element";

describe("render", () => {
  it("appends the node and unmount removes + disposes the scope", () => {
    const target = document.createElement("div");
    const log: string[] = [];
    const count = signal(0);

    const unmount = render(target, () => {
      renderEffect(() => log.push(`count:${count()}`));
      onCleanup(() => log.push("cleanup"));
      const el = document.createElement("span");
      el.textContent = "hi";
      return el;
    });

    expect(target.children.length).toBe(1);
    expect(target.firstElementChild?.textContent).toBe("hi");
    expect(log).toEqual(["count:0"]);

    count(1);
    flush();
    expect(log).toEqual(["count:0", "count:1"]);

    unmount();
    expect(target.children.length).toBe(0);
    expect(log).toEqual(["count:0", "count:1", "cleanup"]);

    // effects stop after unmount
    count(2);
    flush();
    expect(log).toEqual(["count:0", "count:1", "cleanup"]);
  });

  it("handles setup returning null (no append, scope still managed)", () => {
    const target = document.createElement("div");
    const log: string[] = [];
    const count = signal(0);

    const unmount = render(target, () => {
      renderEffect(() => log.push(`count:${count()}`));
      return null;
    });

    expect(target.children.length).toBe(0);
    expect(log).toEqual(["count:0"]);
    count(1);
    flush();
    expect(log).toEqual(["count:0", "count:1"]);

    unmount();
    count(2);
    flush();
    expect(log).toEqual(["count:0", "count:1"]);
  });

  it("an element it connects from inside an effect doesn't belong to that effect", () => {
    const text = signal("a");
    const other = signal(0);
    class XConn extends HTMLElement {
      connectedCallback() {
        this.append(createElement("span", { children: () => text() }) as Node);
      }
    }
    customElements.define("x-render-conn", XConn);
    const target = document.createElement("div");
    document.body.append(target);
    let unmount: (() => void) | undefined;
    const stop = renderEffect(() => {
      other();
      unmount ??= render(target, () => document.createElement("x-render-conn"));
    });
    other(1);
    flush();
    text("b");
    flush();
    expect(target.textContent).toBe("b");
    stop();
    unmount?.();
    target.remove();
  });

  it("an effect that unmounts doesn't follow what a disconnect callback reads", () => {
    const text = signal("a");
    class XGone extends HTMLElement {
      disconnectedCallback() {
        text();
      }
    }
    customElements.define("x-render-gone", XGone);
    document.body.append(document.createElement("main"));
    const target = document.querySelector("main")!;
    const unmount = render(target, () => document.createElement("x-render-gone"));
    let runs = 0;
    const stop = renderEffect(() => {
      runs++;
      unmount();
    });
    text("b");
    flush();
    expect(runs).toBe(1);
    stop();
    target.remove();
  });
});
