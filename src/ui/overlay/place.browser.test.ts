import { afterEach, describe, expect, it, vi } from "vitest";
import { batch, effect, effectScope, signal } from "@/signals/index.ts";
import { ElementBox, OverlayBox, PositionArea, place } from "./index.ts";

import "../styles/index.css";
import "./index.css";
import "./overlay.css";

// Real Chromium: open is having a size, and a closed overlay's anchor isn't measured.

let stop: (() => void) | undefined;
afterEach(() => {
  stop?.();
  stop = undefined;
  window.scrollTo({ top: 0, behavior: "instant" });
  document.body.innerHTML = "";
  vi.restoreAllMocks();
});

const frame = () => new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r)));

/** Scroll the page, then wait for the `scroll` event and a frame after it. */
async function scrollPage(y: number) {
  const scrolled = new Promise((r) => window.addEventListener("scroll", r, { once: true, capture: true }));
  window.scrollTo({ top: y, behavior: "instant" });
  await scrolled;
  await frame();
}

function setup(
  kind: "popover" | "dialog",
  { glide = false, first }: { glide?: boolean; first?: (overlay: OverlayBox) => void } = {},
) {
  // `.x-overlay` transitions `translate`: off by default, so a box that
  // follows its anchor is measured where it lands, not mid-way.
  document.body.innerHTML = `
    ${glide ? "" : "<style>.x-overlay { transition: none !important; }</style>"}
    <div style="block-size: 3000px">
      <button data-trigger style="margin-block-start: 200px">Open</button>
    </div>
    ${kind === "popover" ? `<div class="unset x-overlay" popover="manual" data-menu>Menu</div>` : `<dialog class="unset x-overlay" data-menu>Menu</dialog>`}`;
  const trigger = document.querySelector<HTMLElement>("[data-trigger]")!;
  const menu = document.querySelector<HTMLElement>("[data-menu]")!;
  const measure = vi.spyOn(trigger, "getBoundingClientRect");
  let overlay!: OverlayBox;
  stop = effectScope(() => {
    overlay = new OverlayBox(menu);
    const area = new PositionArea(new ElementBox(trigger), "block-end");
    first?.(overlay);
    effect(() => place(overlay, area));
  });
  return { trigger, menu, measure, overlay };
}

describe("place: a closed overlay", () => {
  it("doesn't measure its anchor on scroll", async () => {
    const { measure } = setup("popover");
    measure.mockClear();

    await scrollPage(150);

    expect(measure).not.toHaveBeenCalled();
  });

  it("opens under its anchor, not gliding in from where it was", async () => {
    // Transitions on: placed after its first style, it would glide from 0,0.
    const { trigger, menu } = setup("popover", { glide: true });

    menu.showPopover();
    await frame();

    expect(menu.getBoundingClientRect().top).toBeCloseTo(trigger.getBoundingClientRect().bottom, 0);
  });

  it("opens under its anchor when an effect shows it", async () => {
    const { trigger, menu } = setup("popover", { glide: true });
    const shown = signal(false);
    const end = effect(() => {
      if (shown()) menu.showPopover();
    });
    shown(true);
    await frame();
    end();

    expect(menu.getBoundingClientRect().top).toBeCloseTo(trigger.getBoundingClientRect().bottom, 0);
  });

  it("follows its anchor on scroll while open, and stops once closed", async () => {
    const { trigger, menu, measure } = setup("popover");
    menu.showPopover();
    await frame();

    await scrollPage(120);
    expect(menu.getBoundingClientRect().top).toBeCloseTo(trigger.getBoundingClientRect().bottom, 0);

    menu.hidePopover();
    await frame();
    measure.mockClear();
    await scrollPage(40);
    expect(measure).not.toHaveBeenCalled();
  });

  it("reads a dialog's open state, show() and close() alike", async () => {
    const { trigger, menu, measure, overlay } = setup("dialog");
    await frame();
    expect(overlay.open).toBe(false);

    (menu as HTMLDialogElement).show();
    await frame();
    expect(overlay.open).toBe(true);
    expect(menu.getBoundingClientRect().top).toBeCloseTo(trigger.getBoundingClientRect().bottom, 0);

    (menu as HTMLDialogElement).close();
    await frame();
    expect(overlay.open).toBe(false);
    measure.mockClear();
    await scrollPage(60);
    expect(measure).not.toHaveBeenCalled();
  });

  it("any element with a size is open", async () => {
    document.body.innerHTML = `<div data-plain>Tip</div>`;
    let overlay!: OverlayBox;
    stop = effectScope(() => {
      overlay = new OverlayBox(document.querySelector<HTMLElement>("[data-plain]")!);
    });
    await frame();
    expect(overlay.open).toBe(true);
  });
});

/** The `--x`/`--y` the menu had when it was about to show. */
function placedAt(menu: HTMLElement) {
  const seen: { x: string; y: string }[] = [];
  menu.addEventListener("beforetoggle", (event) => {
    if ((event as ToggleEvent).newState !== "open") return;
    seen.push({ x: menu.style.getPropertyValue("--x"), y: menu.style.getPropertyValue("--y") });
  });
  return seen;
}

function expectPlaced(
  trigger: HTMLElement,
  menu: HTMLElement,
  seen: ReturnType<typeof placedAt>,
) {
  const anchor = trigger.getBoundingClientRect();
  expect(seen).toHaveLength(1);
  expect(parseFloat(seen[0]!.x)).toBeCloseTo(anchor.left + anchor.width / 2, 0);
  expect(parseFloat(seen[0]!.y)).toBeCloseTo(anchor.bottom, 0);
  expect(menu.getBoundingClientRect().top).toBeCloseTo(anchor.bottom, 0);
}

describe("overlay.open =", () => {
  it("opens placed from plain code", async () => {
    const { trigger, menu, overlay } = setup("popover", { glide: true });
    const seen = placedAt(menu);

    overlay.open = true;
    await frame();

    expect(menu.matches(":popover-open")).toBe(true);
    expect(overlay.open).toBe(true);
    expectPlaced(trigger, menu, seen);
  });

  it("opens placed from an effect", async () => {
    const { trigger, menu, overlay } = setup("popover", { glide: true });
    const seen = placedAt(menu);
    const want = signal(false);
    const run = vi.fn(() => {
      overlay.open = want();
    });
    const end = effect(run);

    want(true);
    await frame();
    end();

    expect(run).toHaveBeenCalledTimes(2);
    expectPlaced(trigger, menu, seen);
  });

  it("opens placed from inside a batch", async () => {
    const { trigger, menu, overlay } = setup("popover", { glide: true });
    const seen = placedAt(menu);

    batch(() => {
      overlay.open = true;
    });
    await frame();

    expectPlaced(trigger, menu, seen);
  });

  it("opens placed from an effect older than the one placing it", async () => {
    const want = signal(false);
    const { trigger, menu } = setup("popover", {
      glide: true,
      first: (overlay) => {
        effect(() => {
          overlay.open = want();
        });
      },
    });
    const seen = placedAt(menu);

    want(true);
    await frame();

    expectPlaced(trigger, menu, seen);
  });

  it("opens a dialog as modal at its anchor", async () => {
    const { trigger, menu, overlay } = setup("dialog", { glide: true });
    const seen = placedAt(menu);

    overlay.open = true;
    await frame();

    expect(menu.matches(":modal")).toBe(true);
    expectPlaced(trigger, menu, seen);
  });

  it("reopens a dialog closed in the same task", async () => {
    const { menu, overlay } = setup("dialog", { glide: true });
    overlay.open = true;
    await frame();

    (menu as HTMLDialogElement).close();
    overlay.open = true;
    await frame();

    expect(menu.matches(":modal")).toBe(true);
    expect(overlay.open).toBe(true);
  });

  it("shows nothing when set true then false", async () => {
    const { menu, overlay } = setup("popover", { glide: true });
    const seen = placedAt(menu);

    overlay.open = true;
    overlay.open = false;
    await frame();

    expect(seen).toHaveLength(0);
    expect(menu.matches(":popover-open")).toBe(false);
    expect(overlay.open).toBe(false);
  });

  it.each(["popover", "dialog"] as const)("closes a %s", async (kind) => {
    const { menu, overlay } = setup(kind, { glide: true });
    overlay.open = true;
    await frame();

    overlay.open = false;
    await frame();

    expect(menu.matches(kind === "popover" ? ":popover-open" : "[open]")).toBe(false);
    expect(overlay.open).toBe(false);
  });

  it("reads a native close", async () => {
    const { menu, overlay } = setup("popover", { glide: true });
    overlay.open = true;
    await frame();

    menu.hidePopover();

    expect(overlay.open).toBe(false);
  });

  it("stays false when the opening is cancelled", async () => {
    const { menu, overlay } = setup("popover", { glide: true });
    menu.addEventListener("beforetoggle", (event) => event.preventDefault());

    overlay.open = true;
    await frame();

    expect(menu.matches(":popover-open")).toBe(false);
    expect(overlay.open).toBe(false);
  });

  it("shows nothing after dispose", async () => {
    const { menu, overlay } = setup("popover", { glide: true });
    const seen = placedAt(menu);

    overlay.open = true;
    overlay.dispose();
    await frame();

    expect(seen).toHaveLength(0);
    expect(menu.matches(":popover-open")).toBe(false);
  });
});
