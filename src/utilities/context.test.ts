import { afterEach, describe, expect, it, vi } from "vitest";
import { renderEffect, effectScope, signal, flush } from "@/signals/index.ts";
import { getContext, setContext } from "./context.ts";

afterEach(() => {
  document.body.innerHTML = "";
});

describe("context", () => {
  it("returns undefined when no provider exists above the consumer", () => {
    const el = document.createElement("div");
    document.body.appendChild(el);

    expect(getContext(el, "missing")).toBeUndefined();
  });

  it("resolves a value across one parent boundary", () => {
    const host = document.createElement("section");
    const child = document.createElement("span");
    host.appendChild(child);
    document.body.appendChild(host);

    effectScope(() => {
      setContext(host, "k", 42);
    });

    expect(getContext<number>(child, "k")).toBe(42);
  });

  it("propagates updates when the value is a Signal", () => {
    const host = document.createElement("section");
    const child = document.createElement("span");
    host.appendChild(child);
    document.body.appendChild(host);

    const value = signal(1);
    const seen = vi.fn();

    effectScope(() => {
      setContext(host, "n", value);
    });

    renderEffect(() => {
      const sig = getContext<() => number>(child, "n");
      seen(sig?.());
    });

    expect(seen).toHaveBeenLastCalledWith(1);
    value(2);
    flush();
    expect(seen).toHaveBeenLastCalledWith(2);
  });

  it("innermost provider wins when nested with the same key", () => {
    const outer = document.createElement("section");
    const inner = document.createElement("section");
    const leaf = document.createElement("span");
    outer.appendChild(inner);
    inner.appendChild(leaf);
    document.body.appendChild(outer);

    effectScope(() => {
      setContext(outer, "k", "outer");
      setContext(inner, "k", "inner");
    });

    expect(getContext<string>(leaf, "k")).toBe("inner");
  });

  it("disposing the provider's scope removes the entry and falls through", () => {
    const outer = document.createElement("section");
    const inner = document.createElement("section");
    const leaf = document.createElement("span");
    outer.appendChild(inner);
    inner.appendChild(leaf);
    document.body.appendChild(outer);

    const stopOuter = effectScope(() => {
      setContext(outer, "k", "outer");
    });
    const stopInner = effectScope(() => {
      setContext(inner, "k", "inner");
    });

    expect(getContext<string>(leaf, "k")).toBe("inner");
    stopInner();
    expect(getContext<string>(leaf, "k")).toBe("outer");
    stopOuter();
    expect(getContext<string>(leaf, "k")).toBeUndefined();
  });

  it("distinct keys do not cross-talk", () => {
    const host = document.createElement("section");
    const child = document.createElement("span");
    host.appendChild(child);
    document.body.appendChild(host);

    const A = Symbol("a");
    const B = Symbol("b");

    effectScope(() => {
      setContext(host, A, "value-a");
      setContext(host, B, "value-b");
    });

    expect(getContext<string>(child, A)).toBe("value-a");
    expect(getContext<string>(child, B)).toBe("value-b");
    expect(getContext<string>(child, "c")).toBeUndefined();
  });

  it("crosses an open shadow root via getRootNode().host", () => {
    const host = document.createElement("section");
    const shadow = host.attachShadow({ mode: "open" });
    const inner = document.createElement("span");
    shadow.appendChild(inner);
    document.body.appendChild(host);

    effectScope(() => {
      setContext(host, "k", "from-host");
    });

    expect(getContext<string>(inner, "k")).toBe("from-host");
  });

  it("moving the consumer picks up the new ancestor on next get", () => {
    const a = document.createElement("section");
    const b = document.createElement("section");
    const leaf = document.createElement("span");
    a.appendChild(leaf);
    document.body.append(a, b);

    effectScope(() => {
      setContext(a, "k", "a");
      setContext(b, "k", "b");
    });

    expect(getContext<string>(leaf, "k")).toBe("a");
    b.appendChild(leaf);
    expect(getContext<string>(leaf, "k")).toBe("b");
  });

  it("returns undefined for an orphan element not in any tree", () => {
    const orphan = document.createElement("div");
    expect(getContext(orphan, "k")).toBeUndefined();
  });


  it("two providers with different keys in the same subtree both resolve", () => {
    const host = document.createElement("section");
    const leaf = document.createElement("span");
    host.appendChild(leaf);
    document.body.appendChild(host);

    effectScope(() => {
      setContext(host, "x", 1);
      setContext(host, "y", 2);
    });

    expect(getContext<number>(leaf, "x")).toBe(1);
    expect(getContext<number>(leaf, "y")).toBe(2);
  });

  describe("with <dom-lifecycle> as wrapper", () => {
    it("descendants resolve a context set on the lifecycle wrapper itself", () => {
      const wrapper = document.createElement("dom-lifecycle");
      const consumer = document.createElement("button");
      wrapper.appendChild(consumer);
      document.body.appendChild(wrapper);

      effectScope(() => {
        setContext(wrapper, "theme", "dark");
      });

      expect(getContext<string>(consumer, "theme")).toBe("dark");
    });

    it("the wrapper is transparent in the ancestor walk — outer providers still resolve", () => {
      const provider = document.createElement("section");
      document.body.appendChild(provider);

      effectScope(() => {
        setContext(provider, "theme", "outer");
      });

      const wrapper = document.createElement("dom-lifecycle");
      const consumer = document.createElement("button");
      wrapper.appendChild(consumer);
      provider.appendChild(wrapper);

      // Walk: consumer → wrapper (no context here) → provider.
      expect(getContext<string>(consumer, "theme")).toBe("outer");
    });

    it("the wrapper shadows an outer provider when both register the same key", () => {
      const provider = document.createElement("section");
      document.body.appendChild(provider);

      effectScope(() => {
        setContext(provider, "theme", "outer");
      });

      const wrapper = document.createElement("dom-lifecycle");
      const consumer = document.createElement("button");
      wrapper.appendChild(consumer);
      provider.appendChild(wrapper);

      effectScope(() => {
        setContext(wrapper, "theme", "inner");
      });

      // Walk hits the wrapper first.
      expect(getContext<string>(consumer, "theme")).toBe("inner");
    });
  });
});

describe("setContext inside an effect", () => {
  it("a depth counter (read and provide the same key) runs once", () => {
    const KEY = Symbol("depth");
    const outer = document.createElement("div");
    const inner = document.createElement("div");
    outer.append(inner);
    document.body.append(outer);
    setContext(outer, KEY, 1);
    let runs = 0;
    renderEffect(() => {
      if (++runs > 50) throw new Error("runaway");
      setContext(inner, KEY, (getContext<number>(inner, KEY) ?? 0) + 1);
    });
    expect(runs).toBe(1);
    expect(getContext(inner, KEY)).toBe(2);
  });

  it("a reader re-runs when an ancestor's provider changes", () => {
    const KEY = Symbol("k");
    const outer = document.createElement("div");
    const inner = document.createElement("div");
    outer.append(inner);
    document.body.append(outer);
    const v = signal("a");
    effectScope(() => renderEffect(() => void setContext(outer, KEY, v())));
    const seen: unknown[] = [];
    renderEffect(() => seen.push(getContext(inner, KEY)));
    v("b");
    flush();
    // The removal and the new entry land in one pass: the gap is never seen.
    expect(seen).toEqual(["a", "b"]);
  });

  it("runs the effect once", () => {
    const host = document.createElement("div");
    let runs = 0;
    renderEffect(() => {
      runs++;
      setContext(host, "k", 1);
    });
    expect(runs).toBe(1);
  });
});
