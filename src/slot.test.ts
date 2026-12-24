import { describe, it, expect } from "vitest";
import { Slot } from "./slot";
import { resolveNode } from "./jsx-runtime/children";
import { createElement } from "./jsx-runtime/element";
import { renderEffect, effectScope, flush, signal } from "./signals";

// ---------------------------------------------------------------------------
// Slot — direct API tests
//
// Pinned behaviour for the lazy-marker refactor:
//   - markers are created on first render(), not in the constructor
//   - set() before render() buffers in #pending
//   - the buffered value is applied when render() finally runs
//   - clear() / get() / isMounted() / parent() are safe before mount
// ---------------------------------------------------------------------------

describe("Slot — pre-mount (markers not yet created)", () => {
  it("isMounted() is false on a fresh Slot", () => {
    const s = new Slot();
    expect(s.isMounted()).toBe(false);
  });

  it("parent() returns null before render()", () => {
    const s = new Slot();
    expect(s.parent()).toBeNull();
  });

  it("get() returns null before render()", () => {
    const s = new Slot();
    expect(s.current()).toBeNull();
  });

  it("clear() is a no-op before render()", () => {
    const s = new Slot();
    expect(() => s.clear()).not.toThrow();
  });

  it("set() before render() buffers the value", () => {
    const s = new Slot();
    const node = document.createTextNode("buffered");
    s.set(node);
    // Still not mounted — markers haven't been created.
    expect(s.isMounted()).toBe(false);
    expect(s.parent()).toBeNull();

    // First render() flushes the buffer between fresh markers.
    const host = document.createElement("div");
    host.appendChild(s.get());
    expect(host.textContent).toBe("buffered");
    expect(s.isMounted()).toBe(true);
  });
});

describe("Slot — render() lazily creates markers", () => {
  it("first render() inserts the '{' / '}' marker comments", () => {
    const s = new Slot();
    const host = document.createElement("div");
    host.appendChild(s.get());
    const start = Array.from(host.childNodes).find(
      (n) => n.nodeType === Node.COMMENT_NODE && (n as Comment).data === "{",
    );
    const end = Array.from(host.childNodes).find(
      (n) => n.nodeType === Node.COMMENT_NODE && (n as Comment).data === "}",
    );
    expect(start).toBeDefined();
    expect(end).toBeDefined();
    // Markers must bracket any default placeholder.
    const idxStart = Array.from(host.childNodes).indexOf(start as ChildNode);
    const idxEnd = Array.from(host.childNodes).indexOf(end as ChildNode);
    expect(idxStart).toBeLessThan(idxEnd);
  });

  it("second render() extracts current content and reuses the same markers", () => {
    const s = new Slot();
    const host = document.createElement("div");
    host.appendChild(s.get());
    s.set(document.createTextNode("v1"));
    expect(host.textContent).toBe("v1");

    const extracted = s.get();
    expect(extracted).toBeInstanceOf(DocumentFragment);
    expect(extracted.textContent).toBe("v1");

    // Markers stay attached to host even though content was extracted.
    const remaining = Array.from(host.childNodes).filter(
      (n) => n.nodeType === Node.COMMENT_NODE,
    );
    expect(remaining.length).toBe(2);
  });

  it("default content is used when no value buffered", () => {
    const s = new Slot();
    const host = document.createElement("div");
    host.appendChild(s.get(resolveNode("fallback")));
    expect(host.textContent).toBe("fallback");
  });

  it("buffered set() takes precedence over render()'s default content", () => {
    const s = new Slot();
    s.set(document.createTextNode("buffered"));
    const host = document.createElement("div");
    host.appendChild(s.get(document.createTextNode("fallback")));
    expect(host.textContent).toBe("buffered");
  });
});

describe("Slot — set() after mount", () => {
  it("replaces content between markers", () => {
    const s = new Slot();
    const host = document.createElement("div");
    host.appendChild(s.get());

    s.set(document.createTextNode("a"));
    expect(host.textContent).toBe("a");
    s.set(document.createTextNode("b"));
    expect(host.textContent).toBe("b");
  });

  it("set() with the same node is a no-op (identity guard)", () => {
    const s = new Slot();
    const host = document.createElement("div");
    host.appendChild(s.get());

    const node = document.createTextNode("x");
    s.set(node);
    const before = node.parentNode;
    s.set(node);
    expect(node.parentNode).toBe(before);
  });
});

describe("Slot — clear() after mount", () => {
  it("removes everything between markers but keeps the markers", () => {
    const s = new Slot();
    const host = document.createElement("div");
    host.appendChild(s.get());
    s.set(document.createTextNode("content"));
    expect(host.textContent).toBe("content");

    s.clear();
    expect(host.textContent).toBe("");
    const comments = Array.from(host.childNodes).filter(
      (n) => n.nodeType === Node.COMMENT_NODE,
    );
    expect(comments.length).toBe(2);
    expect(s.isMounted()).toBe(true); // markers still attached
  });
});

describe("Slot — get()", () => {
  it("returns a DocumentFragment with the slot's current content", () => {
    const s = new Slot();
    const host = document.createElement("div");
    host.appendChild(s.get());
    s.set(document.createTextNode("hello"));

    const got = s.current();
    expect(got).toBeInstanceOf(DocumentFragment);
    expect(got!.textContent).toBe("hello");
    // get() extracts — host now empty (between markers).
    const between = Array.from(host.childNodes).filter(
      (n) => n.nodeType !== Node.COMMENT_NODE,
    );
    expect(between.length).toBe(0);
  });
});

describe("Slot — replaced content keeps running", () => {
  it("doesn't stop an element with no owner; you do", () => {
    const x = signal(0);
    const s = new Slot();
    const host = document.createElement("div");
    host.appendChild(s.get());
    const el = createElement("span", { children: () => x() }) as Element;
    s.set(el);
    x(1); flush();
    expect(el.textContent).toBe("1");
    s.set(document.createTextNode("other"));
    x(2); flush();
    s.set(el);
    expect(host.textContent).toBe("2");
    (el as unknown as Disposable)[Symbol.dispose]();
    x(3); flush();
    expect(el.textContent).not.toBe("3");
  });

  it("doesn't dispose an owned element; its owner does", () => {
    const x = signal(0);
    const s = new Slot();
    const host = document.createElement("div");
    host.appendChild(s.get());
    let el!: Element;
    const stop = effectScope(() => {
      el = createElement("span", { children: () => x() }) as Element;
    });
    s.set(el);
    s.set(document.createTextNode("other"));
    x(1); flush();
    expect(el.textContent).toBe("1");
    stop();
    x(2); flush();
    expect(el.textContent).not.toBe("2");
  });

  it("content that builds itself on connect doesn't belong to the running effect", () => {
    const text = signal("a");
    const again = signal(0);
    class XSlotConn extends HTMLElement {
      connectedCallback() {
        this.append(createElement("span", { children: () => text() }) as Node);
      }
    }
    customElements.define("x-slot-conn", XSlotConn);
    const s = new Slot();
    document.body.append(s.get());
    const el = document.createElement("x-slot-conn");
    const stop = renderEffect(() => {
      again();
      if (!el.isConnected) s.set(el);
    });
    again(1); flush();
    text("b"); flush();
    expect(el.textContent).toBe("b");
    stop();
    el.remove();
  });

  it("a removed element's disconnect callback isn't tracked by the running effect", () => {
    const other = signal(0);
    customElements.define(
      "x-slot-gone",
      class extends HTMLElement {
        disconnectedCallback() {
          other();
        }
      },
    );
    const s = new Slot();
    const host = document.createElement("div");
    document.body.append(host);
    host.append(s.get(document.createElement("x-slot-gone")));
    let runs = 0;
    const stop = renderEffect(() => {
      runs++;
      s.set("text");
    });
    other(1); flush();
    expect(runs).toBe(1);
    stop();
    host.remove();
  });
});

describe("Slot — a fragment shown again", () => {
  function shownIn(fragment: DocumentFragment) {
    const host = document.createElement("div");
    const slot = new Slot();
    host.append(slot.get());
    slot.set(fragment);
    return { host, slot };
  }
  const two = () => {
    const fragment = document.createDocumentFragment();
    fragment.append("a", document.createElement("b"));
    return fragment;
  };

  it("shows its nodes again after it was hidden", () => {
    const fragment = two();
    const { host, slot } = shownIn(fragment);
    slot.clear();
    expect(host.childElementCount).toBe(0);
    slot.set(fragment);
    expect(host.textContent).toContain("a");
    expect(host.childElementCount).toBe(1);
  });

  it("stays when set again while it is shown", () => {
    const fragment = two();
    const { host, slot } = shownIn(fragment);
    slot.set(fragment);
    expect(host.childElementCount).toBe(1);
  });

  it("shows only the new nodes when it was filled again", () => {
    const fragment = two();
    const { host, slot } = shownIn(fragment);
    fragment.append(document.createElement("i"));
    slot.set(fragment);
    expect(host.innerHTML).toContain("<i></i>");
    expect(host.innerHTML).not.toContain("<b></b>");
  });
});
