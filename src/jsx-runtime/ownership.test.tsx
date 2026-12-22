/** @jsxRuntime automatic */
/** @jsxImportSource elements-kit */
import { describe, it, expect } from "vitest";
import {
  signal,
  effect,
  effectScope,
  errorBoundary,
  flush,
  onCleanup,
  type Signal,
} from "../signals";
import { For } from "../for";
import { on } from "../utilities/event-listener";
import { createElement, disposeElement } from "./element";

// An element's life follows the scope that created it, not its DOM position.

describe("ownership — element lifetime follows its creating scope", () => {
  it("a thunk that swaps elements created elsewhere keeps them alive", () => {
    let count!: Signal<number>;
    const compact = signal(false);
    function Header() {
      const n = signal(0);
      count = n;
      return <header>{() => n()}</header>;
    }
    function Top() {
      return <nav>top</nav>;
    }
    function App() {
      const header = <Header />;
      const top = <Top />;
      return <div>{() => (compact() ? top : header)}</div>;
    }

    const app = (<App />) as HTMLElement;
    document.body.appendChild(app);
    compact(true);
    flush();
    expect(app.textContent).toBe("top");
    compact(false);
    flush();
    count(5);
    flush();
    const header = app.querySelector("header")!;
    expect(header.textContent).toBe("5");

    disposeElement(app);
    app.remove();
    count(9);
    flush();
    expect(header.textContent).not.toBe("9");
  });

  it("a node built inside a thunk is disposed when the thunk re-runs", () => {
    const flag = signal(true);
    let cleanups = 0;
    function Leaf() {
      onCleanup(() => cleanups++);
      return <span>leaf</span>;
    }
    const el = (
      <div>{() => (flag() ? <Leaf /> : <em>other</em>)}</div>
    ) as HTMLElement;
    expect(cleanups).toBe(0);
    flag(false);
    flush();
    expect(cleanups).toBe(1);
    expect(el.textContent).toBe("other");
    disposeElement(el);
  });

  it("disposing a parent disposes nested components it created, attached or not", () => {
    const log: string[] = [];
    const tick = signal(0);
    function Child(props: { name: string }) {
      effect(() => {
        tick();
        log.push(props.name);
      });
      onCleanup(() => log.push(`${props.name}:cleanup`));
      return <i>{props.name}</i>;
    }
    function Parent() {
      // Never attached to the DOM.
      void (<Child name="detached" />);
      return (
        <section>
          <Child name="attached" />
        </section>
      );
    }
    const el = (<Parent />) as HTMLElement;
    log.length = 0;
    disposeElement(el);
    expect(log).toContain("detached:cleanup");
    expect(log).toContain("attached:cleanup");
    log.length = 0;
    tick(1);
    flush();
    expect(log).toEqual([]);
  });

  it("reads in a component body don't re-run the owning thunk", () => {
    const outer = signal(0);
    const inner = signal(0);
    let runs = 0;
    function Reader() {
      inner(); // body read: owned, not tracked
      return <b />;
    }
    const el = (
      <div>
        {() => {
          runs++;
          outer();
          return <Reader />;
        }}
      </div>
    ) as HTMLElement;
    expect(runs).toBe(1);
    inner(1);
    flush();
    expect(runs).toBe(1);
    outer(1);
    flush();
    expect(runs).toBe(2);
    disposeElement(el);
  });

  it("an element moved between parents keeps its owner", () => {
    const flag = signal(true);
    const tick = signal(0);
    let seen = -1;
    function Live() {
      effect(() => (seen = tick()));
      return <p />;
    }
    function App() {
      const live = <Live />;
      // A thunk-created wrapper holds `live`; the wrapper dies on re-run.
      return <div>{() => (flag() ? <article>{live}</article> : live)}</div>;
    }
    const el = (<App />) as HTMLElement;
    flag(false);
    flush();
    tick(3);
    flush();
    expect(seen).toBe(3);
    disposeElement(el);
    tick(4);
    flush();
    expect(seen).toBe(3);
  });
});

describe("ownership — an effect run owns what it creates", () => {
  it("an element built in an effect dies on the effect's next run", () => {
    const run = signal(0);
    const tick = signal(0);
    const built: HTMLElement[] = [];
    const stop = effectScope(() => {
      effect(() => {
        run();
        built.push((<p>{() => tick()}</p>) as HTMLElement);
      });
    });
    run(1);
    flush();
    tick(1);
    flush();
    expect(built[0]!.textContent).not.toBe("1");
    expect(built[1]!.textContent).toBe("1");
    stop();
    tick(2);
    flush();
    expect(built[1]!.textContent).not.toBe("2");
  });
});

describe("ownership — teardown is the reverse of setup", () => {
  it("an element tears down before its owner's cleanups", () => {
    const log: string[] = [];
    function Header() {
      onCleanup(() => log.push("header"));
      return <header />;
    }
    function App() {
      onCleanup(() => log.push("db.close"));
      const header = <Header />;
      onCleanup(() => log.push("timer"));
      return <div>{header}</div>;
    }
    const el = (<App />) as HTMLElement;
    disposeElement(el);
    expect(log).toEqual(["header", "timer", "db.close"]);
  });
});

describe("ownership — For rows", () => {
  it("a removed row is disposed right away", () => {
    const items = signal([1, 2, 3]);
    const cleaned: number[] = [];
    function Row(props: { n: number }) {
      onCleanup(() => cleaned.push(props.n));
      return <li>{props.n}</li>;
    }
    const el = (
      <ul>
        <For each={items} by={(n: number) => n}>{(n) => <Row n={n()} />}</For>
      </ul>
    ) as HTMLElement;
    document.body.appendChild(el);
    items([1, 3]);
    flush();
    expect(cleaned).toEqual([2]);
    expect(el.textContent).toBe("13");
    items([1, 3, 4]);
    flush();
    expect(cleaned).toEqual([2]);
    disposeElement(el);
    el.remove();
    expect(cleaned.sort()).toEqual([1, 2, 3, 4]);
  });
});

describe("ownership — callbacks the DOM runs synchronously have no owner", () => {
  it("an element built by a handler dispatched inside an effect survives its re-run", () => {
    class XVal extends HTMLElement {
      set val(_n: number) {
        this.dispatchEvent(new Event("change"));
      }
    }
    customElements.define("x-own-val", XVal);
    const v = signal(0);
    const text = signal("x");
    const log = document.createElement("div");
    const el = createElement("x-own-val" as "div", {
      "prop:val": v,
      "on:change": () => log.append(<b>{() => text()}</b>),
    }) as HTMLElement;
    document.body.appendChild(el);
    v(1);
    flush();
    v(2);
    flush();
    text("y");
    flush();
    expect([...log.children].map((b) => b.textContent)).toEqual(["y", "y"]);
    disposeElement(el);
    el.remove();
  });

  it("content a For row builds when connected survives later reconciles", () => {
    const label = signal("a");
    class XRow extends HTMLElement {
      connectedCallback() {
        if (!this.firstChild) this.append(<span>{() => label()}</span>);
      }
    }
    customElements.define("x-own-row", XRow);
    const items = signal([1]);
    const el = (
      <ul>
        <For each={items} by={(n: number) => n}>{() => createElement("x-own-row" as "div") as Element}</For>
      </ul>
    ) as HTMLElement;
    document.body.appendChild(el);
    items([1, 2]);
    flush();
    items([1, 2, 3]);
    flush();
    items([3, 2, 1]);
    flush();
    label("b");
    flush();
    expect(el.textContent).toBe("bbb");
    disposeElement(el);
    el.remove();
  });

  it("what a handler builds when fired directly inside an effect survives its re-run", () => {
    const run = signal(0);
    const text = signal("a");
    const target = new EventTarget();
    const log = document.createElement("div");
    const off = on(target, "ping", () => log.append(<b>{() => text()}</b>));
    const stop = effect(() => {
      if (run() === 0) target.dispatchEvent(new Event("ping"));
    });
    flush();
    run(1);
    flush();
    text("b");
    flush();
    expect(log.textContent).toBe("b");
    stop();
    off();
  });

  it("content a moved For row rebuilds on connect survives later reconciles", () => {
    const label = signal("a");
    class XMove extends HTMLElement {
      connectedCallback() {
        this.replaceChildren(<span>{() => label()}</span>);
      }
    }
    customElements.define("x-own-move", XMove);
    const items = signal([1, 2, 3]);
    const el = (
      <ul>
        <For each={items} by={(n: number) => n}>{() => createElement("x-own-move" as "div") as Element}</For>
      </ul>
    ) as HTMLElement;
    document.body.appendChild(el);
    items([3, 2, 1]);
    flush();
    items([3, 2, 1, 4]);
    flush();
    label("b");
    flush();
    expect(el.textContent).toBe("bbbb");
    disposeElement(el);
    el.remove();
  });

  it("row effects stay live across reorders and run once per write", () => {
    const s = signal(0);
    const runs: number[] = [];
    const items = signal([1, 2]);
    const el = (
      <ul>
        <For each={items} by={(n: number) => n}>
          {(item) => {
            const n = item();
            effect(() => {
              s();
              runs.push(n);
            });
            return <li>{n}</li>;
          }}
        </For>
      </ul>
    ) as HTMLElement;
    document.body.appendChild(el);
    items([2, 1]);
    flush();
    runs.length = 0;
    s(1);
    flush();
    expect(runs.sort()).toEqual([1, 2]);
    disposeElement(el);
    el.remove();
  });
});

describe("ownership — reactive props", () => {
  it("what a prop setter builds lives with the element, not until the next change", () => {
    class XBuild extends HTMLElement {
      #built?: Element;
      set val(_n: number) {
        this.#built ??= this.appendChild(<b>{() => text()}</b>) as Element;
      }
    }
    customElements.define("x-own-build", XBuild);
    const v = signal(0);
    const text = signal("a");
    const el = createElement("x-own-build" as "div", { "prop:val": v }) as HTMLElement;
    v(1);
    flush();
    text("b");
    flush();
    expect(el.textContent).toBe("b");
    disposeElement(el);
    text("c");
    flush();
    expect(el.textContent).not.toBe("c");
  });
});

describe("ownership — errors", () => {
  it("a throwing For row shows the boundary's fallback, first render or later", () => {
    const items = signal([1]);
    const bad = signal(0);
    const other = signal(0);
    let shown: unknown;
    let runs = 0;
    const stop = effectScope(() => {
      const view = errorBoundary(
        () => (
          <ul>
            <For each={items} by={(n: number) => n}>
              {(item) => {
                const n = item();
                effect(() => {
                  if (bad() === n) throw new Error(`row ${n}`);
                });
                return <li>{n}</li>;
              }}
            </For>
          </ul>
        ),
        (error) => (error() as Error).message,
      );
      effect(() => {
        shown = view();
      });
      effect(() => {
        other();
        runs++;
      });
    });
    items([1, 2]);
    flush();
    bad(2);
    flush();
    expect(shown).toBe("row 2");
    other(1);
    flush();
    expect(runs).toBe(2);
    bad(0);
    flush();
    expect(shown).toBeInstanceOf(HTMLUListElement);
    stop();
  });
});
