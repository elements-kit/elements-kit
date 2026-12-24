/** @jsxRuntime automatic */
/** @jsxImportSource elements-kit */
// Hydration edge cases adapted from dom-expressions hydration scenarios.
import { describe, it, expect, vi } from "vitest";
import { renderToString } from "../server";
import { hydrate } from "./index";
import { renderEffect, errorBoundary, flush, signal } from "../signals";
import { For } from "../for";
import { Fragment } from "../jsx-runtime/fragment";

async function serve(app: () => unknown): Promise<HTMLElement> {
  const container = document.createElement("div");
  container.innerHTML = await renderToString(app);
  return container;
}

describe("hydrate edges — text claiming", () => {
  it("claims adjacent static text children merged into one server text node", async () => {
    const app = () => (
      <div>
        {"a"}
        {"b"}
      </div>
    );
    const container = await serve(app);
    const onMismatch = vi.fn();

    hydrate(container, app, { onMismatch });

    expect(onMismatch).not.toHaveBeenCalled();
    expect(container.querySelector("div")!.textContent).toBe("ab");
  });

  it("claims leading text before a dynamic sibling without touching it", async () => {
    const name = signal("wael");
    const app = () => <p>hello {() => name()}</p>;
    const container = await serve(app);
    const textNode = container.querySelector("p")!.firstChild;

    hydrate(container, app);

    expect(container.querySelector("p")!.firstChild).toBe(textNode);
    expect(container.querySelector("p")!.textContent).toBe("hello wael");
    name("world");
    flush();
    expect(container.querySelector("p")!.textContent).toBe("hello world");
  });

  it("renders zero text and claims it", async () => {
    const app = () => <span>{0}</span>;
    const container = await serve(app);
    const onMismatch = vi.fn();

    hydrate(container, app, { onMismatch });

    expect(onMismatch).not.toHaveBeenCalled();
    expect(container.textContent).toBe("0");
  });
});

describe("hydrate edges — nested dynamics", () => {
  it("claims a dynamic child that renders an element with its own binding", async () => {
    const s = signal("v");
    const app = () => <div>{() => <span>{() => s()}</span> as never}</div>;
    const container = await serve(app);

    hydrate(container, app);

    expect(container.querySelector("span")!.textContent).toBe("v");
    s("w");
    flush();
    expect(container.querySelector("span")!.textContent).toBe("w");
  });

  it("claims falsy conditional children as empty", async () => {
    const cond = false;
    const app = () => (
      <div>
        {cond && (<span>x</span> as never)}
        <b>tail</b>
      </div>
    );
    const container = await serve(app);
    const onMismatch = vi.fn();

    hydrate(container, app, { onMismatch });

    expect(onMismatch).not.toHaveBeenCalled();
    expect(container.querySelector("b")!.textContent).toBe("tail");
  });
});

describe("hydrate edges — For", () => {
  it("a claimed row that throws later shows the boundary's fallback", async () => {
    const bad = signal(false);
    const app = () => {
      const view = errorBoundary(
        () => (
          <ul>
            <For each={[1]} by={(n) => n}>
              {(n) => {
                renderEffect(() => {
                  if (bad()) throw new Error("row");
                });
                return <li>{n}</li>;
              }}
            </For>
          </ul>
        ),
        (error) => (error() as Error).message,
      );
      return <div>{view}</div>;
    };
    const container = await serve(app);
    hydrate(container, app);
    expect(container.textContent).toBe("1");

    bad(true);
    flush();
    expect(container.textContent).toBe("row");
  });

  it("claims an empty list and grows it afterwards", async () => {
    const items = signal<{ id: number; t: string }[]>([]);
    const app = () => (
      <ul>
        <For each={items} by={(x) => x.id}>
          {(x) => <li>{() => x().t}</li>}
        </For>
      </ul>
    );
    const container = await serve(app);

    hydrate(container, app);

    expect(container.querySelectorAll("li").length).toBe(0);
    items([{ id: 1, t: "a" }]);
    flush();
    expect(
      [...container.querySelectorAll("li")].map((li) => li.textContent),
    ).toEqual(["a"]);
  });

  it("reorders claimed entries in place, preserving node identity", async () => {
    const make = () => [
      { id: 1, t: "a" },
      { id: 2, t: "b" },
      { id: 3, t: "c" },
    ];
    const items = signal(make());
    const app = () => (
      <ul>
        <For each={items} by={(x) => x.id}>
          {(x) => <li>{() => x().t}</li>}
        </For>
      </ul>
    );
    const container = await serve(app);

    hydrate(container, app);
    const [a, b, c] = [...container.querySelectorAll("li")];

    items([...make()].reverse());

    flush();
    const after = [...container.querySelectorAll("li")];
    expect(after.map((li) => li.textContent)).toEqual(["c", "b", "a"]);
    expect(after[0]).toBe(c);
    expect(after[1]).toBe(b);
    expect(after[2]).toBe(a);
  });

  it("removes claimed entries and disposes their scopes", async () => {
    const make = () => [
      { id: 1, t: "a" },
      { id: 2, t: "b" },
    ];
    const items = signal(make());
    const app = () => (
      <ul>
        <For each={items} by={(x) => x.id}>
          {(x) => <li>{() => x().t}</li>}
        </For>
      </ul>
    );
    const container = await serve(app);

    hydrate(container, app);
    items([make()[1]!]);
    flush();

    expect(
      [...container.querySelectorAll("li")].map((li) => li.textContent),
    ).toEqual(["b"]);
  });
});

describe("hydrate edges — raw Node children", () => {
  it("inserts a pre-built DOM node via fallback instead of stringifying it", async () => {
    const onMismatch = vi.fn();
    const container = document.createElement("div");
    container.innerHTML = "<div><span>old</span></div>";
    const fresh = document.createElement("span");
    fresh.textContent = "new";

    hydrate(container, () => <div>{fresh}</div>, { onMismatch });

    const span = container.querySelector("span")!;
    expect(span).toBe(fresh);
    expect(container.textContent).not.toContain("[object");
  });
});

describe("hydrate edges — isolation", () => {
  it("hydrates two containers independently", async () => {
    const s1 = signal("a");
    const s2 = signal("x");
    const app1 = () => <div>{() => s1()}</div>;
    const app2 = () => <div>{() => s2()}</div>;
    const c1 = await serve(app1);
    const c2 = await serve(app2);

    hydrate(c1, app1);
    const { dispose } = hydrate(c2, app2);

    s1("b");
    s2("y");
    flush();
    expect(c1.textContent).toBe("b");
    expect(c2.textContent).toBe("y");

    dispose();
    s1("c");
    s2("z");
    flush();
    expect(c1.textContent).toBe("c");
    expect(c2.textContent).toBe("");
  });
});

describe("hydrate edges — raw HTML regions", () => {
  it("keeps server content for a static Fragment html", async () => {
    const app = () => (
      <div>
        <Fragment html>{"<b>bold</b>"}</Fragment>
      </div>
    );
    const container = await serve(app);
    const before = container.querySelector("b");

    const onMismatch = vi.fn();
    hydrate(container, app, { onMismatch });

    expect(onMismatch).not.toHaveBeenCalled();
    expect(container.querySelector("b")).toBe(before);
  });

  it("keeps server content on first run, re-renders on change (reactive html)", async () => {
    const src = signal("<b>bold</b>");
    const app = () => (
      <div>
        <Fragment html>{src}</Fragment>
      </div>
    );
    const container = await serve(app);
    const before = container.querySelector("b");

    hydrate(container, app);
    expect(container.querySelector("b")).toBe(before); // first run: adopted

    src("<i>italic</i>");
    flush();
    expect(container.querySelector("b")).toBeNull();
    expect(container.querySelector("i")!.textContent).toBe("italic");
  });


});

describe("hydrate edges — For rows that differ from the server", () => {
  it("adopts rows up to the first difference and builds the rest", async () => {
    const list = signal(["a", "b", "c"]);
    const app = () => (
      <ul>
        <For each={list} by={(x) => x}>
          {(x) => <li>{x}</li>}
        </For>
      </ul>
    );
    const container = await serve(app);
    const [a] = container.querySelectorAll("li");
    list(["a", "x", "c"]);

    hydrate(container, app);

    const now = [...container.querySelectorAll("li")];
    expect(now.map((li) => li.textContent)).toEqual(["a", "x", "c"]);
    expect(now[0]).toBe(a);
    list(["c", "a"]);
    flush();
    expect(container.textContent).toBe("ca");
  });

  it("drops the rows the client doesn't have and keeps the others", async () => {
    const list = signal(["a", "b"]);
    const app = () => (
      <ul>
        <For each={list} by={(x) => x}>
          {(x) => <li>{x}</li>}
        </For>
      </ul>
    );
    const container = await serve(app);
    const [a] = container.querySelectorAll("li");
    list(["a"]);

    hydrate(container, app);
    expect([...container.querySelectorAll("li")]).toEqual([a]);

    list(["b", "a"]);
    flush();
    expect(container.textContent).toBe("ba");
    expect(container.querySelectorAll("li")[1]).toBe(a);
  });

  it("builds a row that was empty on the server inside its own markers", async () => {
    const list = signal(["a", "b"]);
    let shown = false;
    const app = () => (
      <ul>
        <For each={list} by={(x) => x}>
          {(x) => (shown ? <li>{x}</li> : null)}
        </For>
      </ul>
    );
    const container = await serve(app);
    shown = true;

    hydrate(container, app);
    expect(container.textContent).toBe("ab");

    list(["b", "c"]);
    flush();
    expect(container.textContent).toBe("bc");
  });

  it("adopts a list directly inside a row, with the same keys", async () => {
    const list = signal([
      ["a", "b"],
      ["c", "d"],
    ]);
    const app = () => (
      <ul>
        <For each={list}>
          {(row) => <For each={row}>{(x) => <li>{x}</li>}</For>}
        </For>
      </ul>
    );
    const container = await serve(app);
    const before = [...container.querySelectorAll("li")];
    const onMismatch = vi.fn();

    hydrate(container, app, { onMismatch });
    expect(onMismatch).not.toHaveBeenCalled();
    expect([...container.querySelectorAll("li")]).toEqual(before);

    list([["a", "x"]]);
    flush();
    expect(container.textContent).toBe("ax");
  });
});

describe("hydrate edges — values and refs", () => {
  it("sets the fixed value of a select and a textarea", async () => {
    const app = () => (
      <form>
        <select value="b">
          <option value="a">a</option>
          <option value="b">b</option>
        </select>
        <textarea value="hi" />
      </form>
    );
    const container = await serve(app);
    const { dispose } = hydrate(container, app);
    expect(container.querySelector("select")!.value).toBe("b");
    expect(container.querySelector("textarea")!.value).toBe("hi");
    dispose();
  });

  it("runs the cleanup a ref returns when it is disposed", async () => {
    const ended = vi.fn();
    const app = () => <p ref={() => ended}>text</p>;
    const container = await serve(app);
    const { dispose } = hydrate(container, app);
    expect(ended).not.toHaveBeenCalled();
    dispose();
    expect(ended).toHaveBeenCalledOnce();
  });
});
