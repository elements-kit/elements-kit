import { afterEach, describe, expect, it } from "vitest";
import { For } from "../for.ts";
import { render } from "../render.ts";
import { flush, type Signal, signal } from "../signals/index.ts";
import { createElement } from "./element.ts";

type Act = (c: {
  value: Signal<unknown>;
  options: Signal<string[]>;
  select: HTMLSelectElement;
  settle: () => Promise<void>;
}) => void | Promise<void>;

const settle = async () => {
  flush();
  await new Promise((r) => setTimeout(r));
};
const changed = (select: HTMLSelectElement) =>
  select.dispatchEvent(new Event("change", { bubbles: true }));

let unmount = () => {};
afterEach(() => {
  unmount();
  document.body.replaceChildren();
});

/** Mounts a select, runs `act`, and gives the values of the selected options. */
async function selected(multiple: boolean, first: unknown, list: string[], act?: Act) {
  const value = signal<unknown>(first);
  const options = signal(list);
  unmount = render(document.body, () =>
    createElement("select", {
      multiple,
      value,
      children: createElement(For as never, {
        each: options,
        by: (o: string) => o,
        children: (o: () => string) => createElement("option", { value: o(), children: o() }),
      }),
    }) as Element,
  );
  const select = document.querySelector("select")!;
  await settle();
  await act?.({ value, options, select, settle });
  await settle();
  return [...select.selectedOptions].map((o) => o.value);
}

type Case = [name: string, first: unknown, options: string[], expected: string[], act?: Act];

const single: Case[] = [
  ["selects its first value", "b", ["a", "b", "c"], ["b"]],
  ["options, then value", "a", ["a"], ["b"], ({ value, options }) => {
    options(["a", "b"]);
    value("b");
  }],
  ["value, then options", "a", ["a"], ["b"], ({ value, options }) => {
    value("b");
    options(["a", "b"]);
  }],
  ["cleared, options, then value", "a", ["a"], ["b"], ({ value, options }) => {
    value("");
    options(["a", "b"]);
    value("b");
  }],
  ["options that come later", "b", [], ["b"], ({ options }) => {
    options(["a", "b", "c"]);
  }],
  ["options that come later, in two steps", "c", [], ["c"], async ({ options, settle }) => {
    options(["a", "b"]);
    await settle();
    options(["a", "b", "c"]);
  }],
  ["a number", 2, ["1", "2", "3"], ["2"]],
  ["a number, options later", 2, [], ["2"], ({ options }) => {
    options(["1", "2", "3"]);
  }],
  ["null selects nothing", null, ["a", "b"], []],
  ["undefined selects nothing", undefined, ["a", "b"], []],
  ["null, options later: the browser's default", null, [], ["a"], ({ options }) => {
    options(["a", "b"]);
  }],
  ["changed to null", "b", ["a", "b"], [], ({ value }) => {
    value(null);
  }],
  ["changed to null with new options", "a", ["a"], [], ({ value, options }) => {
    value(null);
    options(["x", "y"]);
  }],
  ["an empty value without its option", "", ["a", "b"], []],
  ["an empty value, options later", "", [], [], ({ options }) => {
    options(["a", "b"]);
  }],
  ["an unknown value", "z", ["a", "b"], []],
  ["changed to an unknown value", "a", ["a", "b"], [], ({ value }) => {
    value("z");
  }],
  ["the user's choice stays when an option is added", "a", ["a", "b", "c"], ["c"], ({ options, select }) => {
    select.value = "c";
    options(["a", "b", "c", "d"]);
  }],
  ["a waiting value wins over a choice made meanwhile", "z", ["a", "b"], ["z"], async ({ options, select, settle }) => {
    select.value = "b";
    changed(select);
    await settle();
    options(["a", "b", "z"]);
  }],
  ["a selected option that goes and comes back", "b", ["a", "b"], ["a"], async ({ options, settle }) => {
    options(["a"]);
    await settle();
    options(["a", "b"]);
  }],
];

const multiple: Case[] = [
  ["selects its first values", ["a", "c"], ["a", "b", "c"], ["a", "c"]],
  ["options that come later", ["a", "c"], [], ["a", "c"], ({ options }) => {
    options(["a", "b", "c"]);
  }],
  ["options that come later, in two steps", ["a", "c"], [], ["a", "c"], async ({ options, settle }) => {
    options(["a", "b"]);
    await settle();
    options(["a", "b", "c"]);
  }],
  ["changed values", ["a"], ["a", "b", "c"], ["b", "c"], ({ value }) => {
    value(["b", "c"]);
  }],
  ["changed to an empty array", ["a"], ["a", "b"], [], ({ value }) => {
    value([]);
  }],
  ["changed to null", ["a"], ["a", "b"], [], ({ value }) => {
    value(null);
  }],
  ["numbers", [1, 3], ["1", "2", "3"], ["1", "3"]],
  ["an unknown value among others", ["a", "z"], ["a", "b"], ["a"]],
  ["the user's choice stays when an option is added", ["a"], ["a", "b"], ["a", "b"], ({ options, select }) => {
    select.options[1].selected = true;
    changed(select);
    options(["a", "b", "c"]);
  }],
  ["the user's change ends the wait for the rest", ["a", "z"], ["a", "b"], ["b"], async ({ options, select, settle }) => {
    select.options[0].selected = false;
    select.options[1].selected = true;
    changed(select);
    await settle();
    options(["a", "b", "z"]);
  }],
];

describe("select value", () => {
  it.each(single)("%s", async (_name, first, options, expected, act) => {
    expect(await selected(false, first, options, act)).toEqual(expected);
  });
});

describe("select multiple value", () => {
  it.each(multiple)("%s", async (_name, first, options, expected, act) => {
    expect(await selected(true, first, options, act)).toEqual(expected);
  });
});

describe("select value, right away", () => {
  it.each(["For", "a reactive child", "an optgroup"])("is set as soon as the options are, from %s", (from) => {
    const value = signal<string | null>("a");
    const options = signal(["a"]);
    const list = () => options().map((o) => createElement("option", { value: o, children: o }));
    const children =
      from === "For"
        ? createElement(For as never, {
            each: options,
            by: (o: string) => o,
            children: (o: () => string) => createElement("option", { value: o(), children: o() }),
          })
        : from === "an optgroup"
          ? createElement("optgroup", { label: "g", children: list })
          : list;
    unmount = render(document.body, () => createElement("select", { value, children }) as Element);
    const select = document.querySelector("select")!;
    expect(select.value).toBe("a");
    value("b");
    options(["a", "b", "c"]);
    flush();
    expect(select.value).toBe("b");
    value(null);
    options(["x", "y"]);
    flush();
    expect(select.selectedIndex).toBe(-1);
  });
});

describe("select value, not from a signal", () => {
  it("waits for its options too, and stops with its owner", async () => {
    const options = signal<string[]>([]);
    const make = () =>
      createElement("select", {
        value: "b",
        children: () => options().map((o) => createElement("option", { value: o, children: o })),
      }) as HTMLSelectElement;
    unmount = render(document.body, make);
    const select = document.querySelector("select")!;
    options(["a", "b", "c"]);
    await settle();
    expect(select.value).toBe("b");
    unmount();

    options([]);
    unmount = render(document.body, make);
    const gone = document.querySelector("select")!;
    unmount();
    gone.append(new Option("a", "a"), new Option("b", "b"));
    await settle();
    expect(gone.value).toBe("a");
  });
});
