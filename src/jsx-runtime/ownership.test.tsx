/** @jsxRuntime automatic */
/** @jsxImportSource elements-kit */
import { describe, it, expect } from "vitest";
import {
  computed,
  signal,
  renderEffect,
  effectScope,
  errorBoundary,
  flush,
  onCleanup,
  type Signal,
} from "../signals";
import { For } from "../for";
import { render } from "../render";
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

  it("an owned element can be stopped by hand, but hiding it doesn't stop it", () => {
    const name = signal("Ann");
    const shown = signal(true);
    let panel!: HTMLElement;
    function App() {
      panel = (<b>{name}</b>) as HTMLElement;
      // In a wrapper too: the wrapper ends, the panel doesn't.
      return <div>{() => (shown() ? <p>{panel}</p> : null)}</div>;
    }
    const app = (<App />) as HTMLElement;

    shown(false);
    flush();
    name("Bob");
    shown(true);
    flush();
    expect(app.textContent).toBe("Bob");

    (panel as unknown as Disposable)[Symbol.dispose]();
    name("Cat");
    flush();
    expect(app.textContent).not.toContain("Cat");
    expect(() => disposeElement(app)).not.toThrow();
  });

  it("a For row's element made by the component survives leaving the list", () => {
    const name = signal("Ann");
    const items = signal([1]);
    let panel!: HTMLElement;
    function App() {
      panel = (<b>{name}</b>) as HTMLElement;
      return (
        <div>
          <For each={items} by={(n: number) => n}>{() => panel}</For>
        </div>
      );
    }
    const app = (<App />) as HTMLElement;
    items([]);
    flush();
    name("Bob");
    items([1]);
    flush();
    expect(app.textContent).toBe("Bob");
    disposeElement(app);
  });

  it("a For row and render don't stop an element nobody owns", () => {
    const name = signal("Ann");
    const items = signal([1]);
    const panel = (<b>{name}</b>) as HTMLElement; // made with nothing running
    const target = document.createElement("div");
    const list = () => (
      <For each={items} by={(n: number) => n}>{() => panel}</For>
    );
    const unmountList = render(target, () => list() as Node);
    items([]);
    flush();
    name("Bob");
    items([1]);
    flush();
    expect(target.textContent).toBe("Bob");
    unmountList();

    const unmount = render(target, () => panel);
    unmount();
    name("Cat");
    flush();
    expect(panel.textContent).toBe("Cat");
    disposeElement(panel);
  });

  it("stopping an element stops the ones inside it that nobody owns", () => {
    let ended = 0;
    function Page() {
      onCleanup(() => ended++);
      return <i>page</i>;
    }
    const box = (<div><p><Page /></p></div>) as HTMLElement;
    disposeElement(box);
    expect(ended).toBe(1);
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
      renderEffect(() => {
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
      renderEffect(() => (seen = tick()));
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
      renderEffect(() => {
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

describe("ownership — callbacks the DOM runs synchronously", () => {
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

  it("an element a handler builds when fired inside an effect ends when it re-runs", () => {
    const run = signal(0);
    const text = signal("a");
    const target = new EventTarget();
    const log = document.createElement("div");
    const off = on(target, "ping", () => log.append(<b>{() => text()}</b>));
    const stop = renderEffect(() => {
      if (run() === 0) target.dispatchEvent(new Event("ping"));
    });
    flush();
    run(1);
    flush();
    text("b");
    flush();
    expect(log.textContent).toBe("");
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
            renderEffect(() => {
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
  it("an element a prop setter builds once keeps updating after the next change", () => {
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
  });

  /** An element whose `val` setter runs `setter`, and a way to end it. */
  function withSetter(tag: string, val: unknown, setter: (v: any) => void) {
    class XSetter extends HTMLElement {
      set val(v: unknown) {
        setter(v);
      }
    }
    customElements.define(tag, XSetter);
    return effectScope(() => {
      createElement(tag as "div", { "prop:val": val });
    });
  }

  it("effects and listeners from a prop setter end at the next change", () => {
    const text = signal("a");
    const clicked: string[] = [];
    const seen: string[] = [];
    const [one, two] = ["1", "2"].map((id) => Object.assign(document.createElement("i"), { id }));
    const target = signal(one);
    const stop = withSetter("x-own-replace", target, (el: Element) => {
      on(el, "click", () => clicked.push(el.id));
      renderEffect(() => void seen.push(el.id + text()));
    });
    target(two);
    flush();
    one.click();
    two.click();
    expect(clicked).toEqual(["2"]);
    seen.length = 0;
    text("b");
    flush();
    expect(seen).toEqual(["2b"]);
    stop();
    two.click();
    text("c");
    flush();
    expect(clicked).toEqual(["2"]);
    expect(seen).toEqual(["2b"]);
  });

  it("a prop setter's effects end with the element's owner when the value is static", () => {
    const text = signal("a");
    const seen: string[] = [];
    const stop = withSetter("x-own-static", 1, () => {
      renderEffect(() => void seen.push(text()));
    });
    text("b");
    flush();
    stop();
    text("c");
    flush();
    expect(seen).toEqual(["a", "b"]);
  });

  it("a prop setter's reads are not tracked", () => {
    const val = signal("a");
    const list = signal<string[]>([]);
    const stop = withSetter("x-own-reads", val, (v: string) => list([...list(), v]));
    val("b");
    flush();
    expect(list()).toEqual(["a", "b"]);
    stop();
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
                renderEffect(() => {
                  if (bad() === n) throw new Error(`row ${n}`);
                });
                return <li>{n}</li>;
              }}
            </For>
          </ul>
        ),
        (error) => (error() as Error).message,
      );
      renderEffect(() => {
        shown = view();
      });
      renderEffect(() => {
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

describe("ownership — components", () => {
  it("errorBoundary shows a fragment and a list again after an error", () => {
    const bad = signal(false);
    const Page = () => {
      renderEffect(() => {
        if (bad()) throw new Error("bad");
      });
      return (<i>page</i>) as Element;
    };
    const content = [
      () => (<><Page /><b>two</b></>) as Node,
      () => (<For each={["two"]}>{(item) => (<b><Page />{item}</b>) as Element}</For>) as Node,
    ];
    for (const make of content) {
      const target = document.createElement("div");
      const unmount = render(target, () => (<div>{errorBoundary(make, () => "fallback")}</div>) as Node);
      bad(true);
      flush();
      expect(target.textContent).toBe("fallback");
      bad(false);
      flush();
      expect(target.textContent).toBe("pagetwo");
      unmount();
    }
  });

  it("what a constructor creates in a property setter lives with the element", () => {
    const src = signal(1);
    const data = signal(1);
    class XCtorInner extends HTMLElement {
      ten = computed(() => src() * 10);
    }
    class XCtorOuter extends HTMLElement {
      inner?: XCtorInner;
      set data(_: number) {
        this.inner ??= createElement("x-ctor-inner" as "div", {}) as unknown as XCtorInner;
      }
    }
    customElements.define("x-ctor-inner", XCtorInner);
    customElements.define("x-ctor-outer", XCtorOuter);
    const el = createElement("x-ctor-outer" as "div", { "prop:data": data }) as unknown as XCtorOuter;
    expect(el.inner!.ten()).toBe(10);
    data(2);
    flush();
    src(2);
    expect(el.inner!.ten()).toBe(20);
  });

  it("a component that returns a function runs until its owner ends", () => {
    const n = signal(1);
    let runs = 0;
    const Text = (() => {
      const twice = computed(() => n() * 2);
      renderEffect(() => {
        n();
        runs++;
      });
      return () => twice();
    }) as unknown as () => Element;
    const target = document.createElement("div");
    const unmount = render(target, () => (<div><Text /></div>) as Node);
    n(2);
    flush();
    expect(target.textContent).toBe("4");
    expect(runs).toBe(2);
    unmount();
    n(3);
    flush();
    expect(runs).toBe(2);
  });

  const Wrap = (props: { children?: unknown }) => props.children as Element;

  it("a child made with no owner ends with the page, also through a component that returns it", () => {
    const n = signal(1);
    const child = (<b>{n}</b>) as HTMLElement;
    const unmount = render(document.createElement("div"), () => (<div><Wrap>{child}</Wrap></div>) as Node);
    unmount();
    n(2);
    flush();
    expect(child.textContent).not.toBe("2");
  });

  it("a child someone owns keeps its owner through a component that returns it", () => {
    const n = signal(1);
    let child!: HTMLElement;
    const stop = effectScope(() => {
      child = (<b>{n}</b>) as HTMLElement;
    });
    const box = (<div><Wrap>{child}</Wrap></div>) as HTMLElement;
    disposeElement(box);
    n(2);
    flush();
    expect(child.textContent).toBe("2");
    stop();
  });

  it("stopping an element by hand ends the component that returned it", () => {
    let ended = 0;
    const Ending = (props: { children?: unknown }) => {
      onCleanup(() => ended++);
      return props.children as Element;
    };
    const stop = effectScope(() => {
      disposeElement((<Ending><b /></Ending>) as Element);
    });
    expect(ended).toBe(1);
    stop();
    expect(ended).toBe(1);
  });
});

describe("ownership — ref", () => {
  it("a function the ref returns runs once, when the element ends", () => {
    let ended = 0;
    const Page = (_: { ref?: unknown }) => (<i>page</i>) as Element;
    const stop = effectScope(() => {
      (<b ref={() => () => ended++} />);
      (<Page ref={() => () => ended++} />);
    });
    expect(ended).toBe(0);
    stop();
    expect(ended).toBe(2);
  });
});
