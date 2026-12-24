import { createElement as h } from "react";
import { createRoot } from "react-dom/client";
import { expect, it } from "vitest";
import { userEvent } from "vitest/browser";
import { batch, computed, signal } from "@/signals/index.ts";
import { useScope, useSignal } from "./react.ts";

const wait = () => new Promise((r) => setTimeout(r, 50));

it.each(["signal", "computed", "batch", "useScope"])("typing keeps the caret: %s", async (kind) => {
  const text = signal("hello");
  const same = computed(() => text());
  const inScope = () => computed(() => text());
  const Field = () =>
    h("input", {
      value: kind === "useScope" ? (useScope<string>(inScope) as string) : useSignal<string>(kind === "computed" ? same : text),
      onChange: (e: { target: HTMLInputElement }) => {
        const next = e.target.value;
        if (kind === "batch") batch(() => text(next));
        else text(next);
      },
    });
  const host = document.body.appendChild(document.createElement("div"));
  const root = createRoot(host);
  root.render(h(Field));
  await wait();
  const input = host.querySelector("input")!;
  input.focus();
  input.setSelectionRange(2, 2);
  await userEvent.keyboard("XY");
  await wait();
  expect([input.value, input.selectionStart]).toEqual(["heXYllo", 4]);
  root.unmount();
});
