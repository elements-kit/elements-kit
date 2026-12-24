import { describe, it, expect, beforeEach } from "vitest";
import { renderEffect, isReactive, onCleanup, signal, flush } from "./signals";
import { For } from "./for";

// ─ Helpers ────────────────────────────────────────────────────────────────────

/** Mount a For into a real container and return that container. */
function mount<T>(
  each: T[] | (() => T[]),
  by: (item: T, i: number) => string | number,
  render: (item: T, i: number) => Element,
): HTMLDivElement {
  const container = document.createElement("div");
  const list = new For<T>();
  if (typeof each === "function")
    renderEffect(() => {
      list.each = each();
    });
  else {
    list.each = each as T[];
  }
  list.by = by;
  list.children = (item, i) => render(item(), i());
  container.appendChild(list.render());
  return container;
}

/** Text content of every <li> inside the container, in DOM order. */
function texts(container: Element): string[] {
  return Array.from(container.querySelectorAll("li")).map(
    (li) => li.textContent ?? "",
  );
}

/** IDs of every <li> inside the container, in DOM order. */
function ids(container: Element): string[] {
  return Array.from(container.querySelectorAll("li")).map((li) => li.id);
}

// ─ Tests ──────────────────────────────────────────────────────────────────────

describe("For", () => {
  describe("initial render", () => {
    it("renders an empty list", () => {
      const container = mount(
        () => [],
        (_, i) => i,
        (_, i) => {
          const li = document.createElement("li");
          li.textContent = String(i);
          return li;
        },
      );
      expect(texts(container)).toEqual([]);
    });

    it("renders items in order", () => {
      const items = ["a", "b", "c"];
      const container = mount(
        () => items,
        (item) => item,
        (item) => {
          const li = document.createElement("li");
          li.textContent = item;
          return li;
        },
      );
      expect(texts(container)).toEqual(["a", "b", "c"]);
    });
  });

  describe("reactive updates", () => {
    let src: ReturnType<typeof signal<{ id: string; label: string }[]>>;
    let container: HTMLDivElement;

    beforeEach(() => {
      src = signal([
        { id: "1", label: "one" },
        { id: "2", label: "two" },
        { id: "3", label: "three" },
      ]);
      container = mount(
        src,
        (item) => item.id,
        (item) => {
          const li = document.createElement("li");
          li.id = item.id;
          li.textContent = item.label;
          return li;
        },
      );
    });

    it("appends a new item at the end", () => {
      src([...src(), { id: "4", label: "four" }]);
      flush();
      expect(ids(container)).toEqual(["1", "2", "3", "4"]);
    });

    it("prepends a new item at the start", () => {
      src([{ id: "0", label: "zero" }, ...src()]);
      flush();
      expect(ids(container)).toEqual(["0", "1", "2", "3"]);
    });

    it("removes an item from the middle", () => {
      src(src().filter((x) => x.id !== "2"));
      flush();
      expect(ids(container)).toEqual(["1", "3"]);
    });

    it("removes the first item", () => {
      src(src().slice(1));
      flush();
      expect(ids(container)).toEqual(["2", "3"]);
    });

    it("removes the last item", () => {
      src(src().slice(0, -1));
      flush();
      expect(ids(container)).toEqual(["1", "2"]);
    });

    it("reverses the list", () => {
      src([...src()].reverse());
      flush();
      expect(ids(container)).toEqual(["3", "2", "1"]);
    });

    it("swaps two adjacent items", () => {
      const [a, b, c] = src();
      src([a, c, b]);
      flush();
      expect(ids(container)).toEqual(["1", "3", "2"]);
    });

    it("replaces the entire list", () => {
      src([
        { id: "a", label: "alpha" },
        { id: "b", label: "beta" },
      ]);
      flush();
      expect(ids(container)).toEqual(["a", "b"]);
    });

    it("clears the list", () => {
      src([]);
      flush();
      expect(ids(container)).toEqual([]);
    });

    it("does not recreate DOM nodes for unchanged keys", () => {
      const before = container.querySelector("li#2") as HTMLLIElement;
      // mutate only around key "2"
      src([src()[0], src()[1], { id: "3b", label: "three-b" }]);
      const after = container.querySelector("li#2") as HTMLLIElement;
      expect(after).toBe(before); // same node identity
    });

    it("common prefix is not moved", () => {
      const before1 = container.querySelector("li#1") as HTMLLIElement;
      const before2 = container.querySelector("li#2") as HTMLLIElement;
      // append to the end — prefix [1,2] should be untouched
      src([...src(), { id: "4", label: "four" }]);
      flush();
      expect(container.querySelector("li#1")).toBe(before1);
      expect(container.querySelector("li#2")).toBe(before2);
    });

    it("common suffix is not moved", () => {
      const before3 = container.querySelector("li#3") as HTMLLIElement;
      // prepend — suffix [3] should be untouched
      src([{ id: "0", label: "zero" }, ...src()]);
      flush();
      expect(container.querySelector("li#3")).toBe(before3);
    });
  });

  describe("per-item effectScope", () => {
    it("runs onCleanup registered inside render when that item is removed", () => {
      const cleaned: string[] = [];
      const container = document.createElement("div");
      const list = new For<{ id: string }>();
      list.by = (it) => it.id;
      list.children = (it) => {
        const { id } = it();
        onCleanup(() => cleaned.push(id));
        const li = document.createElement("li");
        li.id = id;
        return li;
      };
      list.each = [{ id: "a" }, { id: "b" }, { id: "c" }];
      container.appendChild(list.render());
      expect(cleaned).toEqual([]);
      list.each = [{ id: "a" }, { id: "c" }];
      flush();
      expect(cleaned).toEqual(["b"]);
      list.each = [{ id: "c" }];
      flush();
      expect(cleaned).toEqual(["b", "a"]);
    });
  });

  describe("a row whose render throws", () => {
    /** A list whose `bad` rows throw; each change is flushed and its error dropped. */
    function failing(initial: string[]) {
      const bad = new Set<string>();
      const src = signal(initial);
      const container = mount(
        src,
        (item) => item,
        (item) => {
          if (bad.has(item)) throw new Error(item);
          const li = document.createElement("li");
          li.textContent = item;
          return li;
        },
      );
      const set = (items: string[]) => {
        src(items);
        try {
          flush();
        } catch {
          // the row's error
        }
        return texts(container).join("");
      };
      return { bad, set };
    }

    it("rows added before the throw are not added twice", () => {
      const { bad, set } = failing(["1"]);
      bad.add("2");
      set(["1", "2", "3"]);
      bad.clear();
      expect(set(["1", "2", "3", "4"])).toBe("1234");
      expect(set(["4", "3", "2", "1"])).toBe("4321");
      expect(set([])).toBe("");
    });

    it("the list on screen stays as it was", () => {
      const { bad, set } = failing(["1", "2", "3"]);
      bad.add("x");
      expect(set(["3", "4", "x", "1"])).toBe("123");
      bad.clear();
      expect(set(["3", "4", "x", "1"])).toBe("34x1");
    });

    it("the order is right after a failed reorder", () => {
      const { bad, set } = failing(["1", "2", "3"]);
      bad.add("x");
      set(["3", "x", "1", "2"]);
      expect(set(["1", "2", "3"])).toBe("123");
    });
  });

  it("a removed row's disconnect callback isn't tracked by the list", () => {
    const other = signal(0);
    customElements.define(
      "x-for-gone",
      class extends HTMLElement {
        disconnectedCallback() {
          other();
        }
      },
    );
    const src = signal(["a", "b"]);
    let passes = 0;
    const container = mount(
      () => src(),
      (item, i) => {
        if (i === 0) passes++;
        return item;
      },
      () => document.createElement("x-for-gone"),
    );
    document.body.append(container);
    src(["a"]);
    flush();
    const before = passes;
    other(1);
    flush();
    expect(passes).toBe(before);
    container.remove();
  });

  describe("a kept row reads its new item and place", () => {
    function list(by?: (item: { id: number; text: string }) => number) {
      const src = signal([
        { id: 1, text: "a" },
        { id: 2, text: "b" },
        { id: 3, text: "c" },
      ]);
      const container = document.createElement("div");
      const list = new For<{ id: number; text: string }>();
      if (by) list.by = by;
      list.each = src;
      let renders = 0;
      list.children = (item, index) => {
        renders++;
        const li = document.createElement("li");
        renderEffect(() => {
          li.textContent = `${index()}${item().text}`;
        });
        return li;
      };
      container.append(list.render());
      return { src, container, renders: () => renders };
    }

    it("same key, new object: the node stays and shows the new item", () => {
      const { src, container, renders } = list((item) => item.id);
      const [, second] = container.querySelectorAll("li");
      src(src().map((x) => (x.id === 2 ? { id: 2, text: "B" } : x)));
      flush();
      expect(texts(container)).toEqual(["0a", "1B", "2c"]);
      expect(container.querySelectorAll("li")[1]).toBe(second);
      expect(renders()).toBe(3);
    });

    it("moved and removed rows leave the right places", () => {
      const { src, container } = list((item) => item.id);
      const [a, b, c] = src();
      src([c, b, a]);
      flush();
      expect(texts(container)).toEqual(["0c", "1b", "2a"]);
      src([b, a]);
      flush();
      expect(texts(container)).toEqual(["0b", "1a"]);
    });

    it("new rows go in at their places, in order, between kept and moved ones", () => {
      const src = signal([1, 2, 3]);
      const connected: string[] = [];
      class XOrder extends HTMLElement {
        connectedCallback() {
          connected.push(this.textContent!);
        }
      }
      customElements.define("x-for-order", XOrder);
      const parent = document.body.appendChild(document.createElement("div"));
      const view = new For<number>();
      (view as { each: unknown }).each = src;
      view.by = (n) => n;
      view.children = (n) => {
        const el = document.createElement("x-for-order");
        el.textContent = String(n());
        return el;
      };
      parent.append(view.render());
      const shown = () => [...parent.children].map((el) => Number(el.textContent));
      const [one, two, three] = parent.children;
      connected.length = 0;
      src([4, 5, 1, 6, 7, 2, 3, 8]);
      flush();
      expect(shown()).toEqual([4, 5, 1, 6, 7, 2, 3, 8]);
      expect([parent.children[2], parent.children[5], parent.children[6]]).toEqual([one, two, three]);
      expect(connected.sort()).toEqual(["4", "5", "6", "7", "8"]);
      src([3, 9, 10, 1]);
      flush();
      expect(shown()).toEqual([3, 9, 10, 1]);
      connected.length = 0;
      src([11, 12, 13]);
      flush();
      expect(connected).toEqual(["11", "12", "13"]);
      parent.remove();
    });

    it("without `by`, removing the first item shows the others", () => {
      const { src, container } = list();
      src(src().slice(1));
      flush();
      expect(texts(container)).toEqual(["0b", "1c"]);
    });
  });

  describe("index-based key (default)", () => {
    it("updates by index when no key fn is given", () => {
      const src = signal(["x", "y", "z"]);
      const container = mount(
        src,
        (_, i) => i,
        (item) => {
          const li = document.createElement("li");
          li.textContent = item;
          return li;
        },
      );
      src(["x", "y", "z", "w"]);
      flush();
      expect(texts(container)).toEqual(["x", "y", "z", "w"]);
    });
  });

  it("shows nothing while the list isn't there yet", () => {
    const src = signal<string[] | undefined>(undefined);
    const view = new For<string>();
    (view as { each: unknown }).each = src;
    view.children = (item) => {
      const li = document.createElement("li");
      li.textContent = item();
      return li;
    };
    const ul = document.createElement("ul");
    ul.append(view.render());
    expect(texts(ul)).toEqual([]);
    src(["a"]);
    flush();
    expect(texts(ul)).toEqual(["a"]);
    src(undefined);
    flush();
    expect(texts(ul)).toEqual([]);
  });
});
