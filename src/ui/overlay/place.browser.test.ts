import { afterEach, describe, expect, it, vi } from "vitest";
import { batch, computed, renderEffect, effectScope, flush, signal } from "@/signals/index.ts";
import { on } from "@/utilities/event-listener.ts";
import { ElementBox, MutableArea, OverlayBox, PositionArea, PositionTry, place } from "./index.ts";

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
  { glide = false }: { glide?: boolean } = {},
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
    renderEffect(() => place(overlay, area));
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

  it.each(["effect", "handler in an effect", "batch"])("opens under its anchor from: %s", async (from) => {
    const { trigger, menu } = setup("popover", { glide: true });
    const shown = signal(false);
    const off = on(trigger, "click", () => menu.showPopover());
    const end = renderEffect(() => {
      if (!shown()) return;
      if (from === "effect") menu.showPopover();
      else trigger.click();
    });
    if (from === "batch") batch(() => menu.showPopover());
    else shown(true);
    await frame();
    end();
    off();

    expect(menu.getBoundingClientRect().top).toBeCloseTo(trigger.getBoundingClientRect().bottom, 0);
  });

  it("reopens at a new alignment without gliding, from an effect", async () => {
    const { menu, overlay } = setup("popover", { glide: true });
    stop!();
    const area = new MutableArea({ xmin: 400, xmax: 400, ymin: 300, ymax: 300, xalign: 0, yalign: 0 });
    stop = effectScope(() => {
      const box = new OverlayBox(overlay.element);
      renderEffect(() => place(box, area));
    });
    menu.showPopover();
    await frame();
    menu.hidePopover();
    await new Promise((r) => setTimeout(r, 400)); // the exit animation

    renderEffect(() => {
      area.xalign = 1;
      menu.showPopover();
    })();
    await frame();

    expect(menu.getAnimations().map((a) => (a as CSSTransition).transitionProperty)).not.toContain("translate");
  });

  it("plays your own enter slide", async () => {
    const { menu } = setup("popover", { glide: true });
    const style = document.createElement("style");
    style.textContent = ".x-overlay:popover-open { --dy: 0px; @starting-style { --dy: 40px; } }";
    document.body.append(style);

    menu.showPopover();
    await new Promise((r) => requestAnimationFrame(r));

    expect(menu.getAnimations().map((a) => (a as CSSTransition).transitionProperty)).toContain("translate");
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

describe("place: a box that opens", () => {
  const SLIDE = `<style>
    .x-overlay:is([open], :popover-open) { --dy: 0px; @starting-style { --dy: 40px; } }
  </style>`;
  const wait = (ms: number) => new Promise((r) => setTimeout(r, ms));
  const slideOf = (el: Element) =>
    el.getAnimations().find((a) => (a as CSSTransition).transitionProperty === "translate");
  const slides = (el: Element) => slideOf(el) !== undefined;
  const gap = (el: Element, anchor: Element) =>
    el.getBoundingClientRect().top - anchor.getBoundingClientRect().bottom;

  function follow(el: HTMLElement, anchor: HTMLElement) {
    const overlay = new OverlayBox(el);
    const area = new PositionArea(new ElementBox(anchor), "block-end");
    renderEffect(() => place(overlay, area));
    return overlay;
  }

  function openFrom(from: string, open: () => void) {
    if (from === "batch") return batch(open);
    if (from === "click") {
      const button = document.createElement("button");
      button.onclick = open;
      return button.click();
    }
    const shown = signal(false);
    renderEffect(() => {
      if (shown()) open();
    });
    shown(true);
  }

  const cases = (["showPopover", "show", "showModal"] as const).flatMap((how) =>
    ["click", "effect", "batch"].map((from) => [how, from] as const),
  );

  function menuFor(how: string, style = "") {
    document.body.innerHTML = `${style}<button style="margin-block-start: 200px">Open</button>${
      how === "showPopover"
        ? `<div class="unset x-overlay" popover="manual">Menu</div>`
        : `<dialog class="unset x-overlay">Menu</dialog>`
    }`;
    const trigger = document.querySelector("button")!;
    const menu = document.querySelector<HTMLDialogElement>(".x-overlay")!;
    let overlay!: OverlayBox;
    stop = effectScope(() => {
      overlay = follow(menu, trigger);
    });
    return { trigger, menu, overlay };
  }

  it.each(cases)("is in place at once: %s() from: %s", async (how, from) => {
    const { trigger, menu } = menuFor(how);
    await frame();
    openFrom(from, () => menu[how]());
    await frame();

    expect(slides(menu)).toBe(false);
    expect(gap(menu, trigger)).toBeCloseTo(0, 0);
  });

  it.each(cases)("plays your own enter slide: %s() from: %s", async (how, from) => {
    const { trigger, menu } = menuFor(how, SLIDE);
    await frame();
    openFrom(from, () => menu[how]());
    await frame();

    const slide = slideOf(menu)!;
    expect(slide).toBeDefined();
    // Back to its start: a slow machine is already far into it.
    slide.pause();
    slide.currentTime = 0;
    expect(gap(menu, trigger)).toBeCloseTo(40, 0);
    slide.play();
    await wait(400);
    expect(gap(menu, trigger)).toBeCloseTo(0, 0);
  });

  it.each(["click", "effect", "batch"])("lands on a parent opened with it, from: %s", async (from) => {
    document.body.innerHTML = `
      <button data-a style="margin-block-start: 200px">Open</button>
      <div class="unset x-overlay" popover="manual" data-parent>Parent<br /><button data-b>More</button></div>
      <div class="unset x-overlay" popover="manual" data-child>Child</div>`;
    const get = (name: string) => document.querySelector<HTMLElement>(`[data-${name}]`)!;
    stop = effectScope(() => {
      follow(get("parent"), get("a"));
      follow(get("child"), get("b"));
    });
    await frame();
    openFrom(from, () => {
      get("parent").showPopover();
      get("child").showPopover();
    });
    await frame();

    // The parent is still scaling in: a few pixels off, not a glide from afar.
    expect(Math.abs(gap(get("child"), get("b")))).toBeLessThan(5);
  });

  it("is in place when another effect throws in the same flush", async () => {
    const { trigger, menu } = menuFor("showPopover");
    await frame();
    const broken = signal(false);
    const end = renderEffect(() => {
      if (broken()) throw new Error("broken");
    });
    broken(true);
    menu.showPopover();
    expect(() => flush()).toThrow("broken");
    await frame();
    end();

    expect(slides(menu)).toBe(false);
    expect(gap(menu, trigger)).toBeCloseTo(0, 0);
  });

  it("an effect that opens it doesn't re-run when it moves", async () => {
    const { menu, overlay } = menuFor("showPopover");
    await frame();
    let runs = 0;
    const end = renderEffect(() => {
      runs++;
      menu.showPopover();
    });
    await frame();
    overlay.y = 400;
    await frame();
    end();

    expect(runs).toBe(1);
  });

  it("holds still once the effect that placed it ends", async () => {
    const { menu, overlay } = menuFor("showPopover", "<style>.x-overlay { transition: none !important; }</style>");
    const area = new MutableArea({ xmin: 40, ymin: 50, xalign: 0, yalign: 0 });
    const end = renderEffect(() => place(overlay, area));
    menu.showPopover();
    await frame();
    end();
    area.ymin = 200;
    await frame();
    expect(menu.getBoundingClientRect().top).toBeCloseTo(50, 0);
  });

  it("holds still once unplaced, also when it opens again, until placed again", async () => {
    const { menu, overlay } = menuFor("showPopover", "<style>.x-overlay { transition: none !important; }</style>");
    const area = new MutableArea({ xmin: 40, ymin: 50, xalign: 0, yalign: 0 });
    const top = () => menu.getBoundingClientRect().top;
    const unplace = place(overlay, area);
    menu.showPopover();
    await frame();
    area.ymin = 80;
    await frame();
    expect(top()).toBeCloseTo(80, 0);

    unplace();
    area.ymin = 200;
    await frame();
    expect(top()).toBeCloseTo(80, 0);
    menu.hidePopover();
    menu.showPopover();
    await frame();
    expect(top()).toBeCloseTo(80, 0);

    place(overlay, area);
    unplace(); // the old one: no effect on the new
    area.ymin = 220;
    await frame();
    expect(top()).toBeCloseTo(220, 0);
  });

  it("measures again each time it opens", async () => {
    const { trigger, menu } = menuFor("showPopover");
    menu.showPopover();
    await wait(400);
    menu.hidePopover();
    await wait(400);
    trigger.style.marginBlockStart = "320px"; // no scroll, no resize
    openFrom("effect", () => menu.showPopover());
    await frame();
    expect(slides(menu)).toBe(false);
    await wait(400);
    expect(gap(menu, trigger)).toBeCloseTo(0, 0);
  });

  it("stays where a drag left it, until placed again", async () => {
    const { trigger, menu, overlay } = menuFor("showPopover", "<style>.x-overlay { transition: none !important; } body { min-height: 3000px; }</style>");
    menu.showPopover();
    await frame();
    overlay.displacement.y = 80;
    overlay.displacement.apply();
    await frame();
    expect(gap(menu, trigger)).toBeCloseTo(80, 0);
    const { top } = menu.getBoundingClientRect();
    await scrollPage(60);
    expect(menu.getBoundingClientRect().top).toBeCloseTo(top, 0);
    follow(menu, trigger);
    await frame();
    expect(gap(menu, trigger)).toBeCloseTo(0, 0);
  });

  it("keeps its x on a free axis, and follows the axis a drag left alone", async () => {
    const { menu, overlay } = menuFor("showPopover", "<style>.x-overlay { transition: none !important; }</style>");
    overlay.x = 120;
    const area = new MutableArea({ ymin: 50, yalign: 0 });
    place(overlay, area);
    menu.showPopover();
    await frame();
    expect(menu.getBoundingClientRect().left).toBeCloseTo(120, 0);
    overlay.displacement.x = 30;
    overlay.displacement.apply();
    area.ymin = 90;
    await frame();
    expect(menu.getBoundingClientRect().left).toBeCloseTo(150, 0);
    expect(menu.getBoundingClientRect().top).toBeCloseTo(90, 0);
    expect(menu.getBoundingClientRect().width).toBeGreaterThan(5);
  });

  it("goes to a computed or an area set while it's open", async () => {
    const { menu, overlay } = menuFor("showPopover", "<style>.x-overlay { transition: none !important; }</style>");
    menu.showPopover();
    await frame();
    overlay.y = computed(() => 300);
    await frame();
    expect(menu.getBoundingClientRect().top).toBeCloseTo(300, 0);
    place(overlay, new MutableArea({ xmin: 40, ymin: 50, xalign: 0, yalign: 0 }));
    await frame();
    expect(menu.getBoundingClientRect().top).toBeCloseTo(50, 0);
  });

  it.each(["click", "effect", "batch"])("follows its area with no effect, from: %s", async (from) => {
    const { trigger, menu } = menuFor("showPopover", "<style>body { min-height: 3000px; }</style>");
    stop!();
    stop = effectScope(() => {
      const overlay = new OverlayBox(menu);
      place(overlay, new PositionArea(new ElementBox(trigger), "block-end"));
    });
    await frame();
    openFrom(from, () => menu.showPopover());
    await frame();
    expect(slides(menu)).toBe(false);
    await scrollPage(60);
    await wait(400);
    expect(gap(menu, trigger)).toBeCloseTo(0, 0);
  });

  it("the last x and y set win", async () => {
    const { menu, overlay } = menuFor("showPopover");
    await frame();
    overlay.y = 300;
    menu.showPopover();
    await wait(400);
    expect(menu.getBoundingClientRect().top).toBeCloseTo(300, 0);
  });

  it.each(["click", "effect", "batch"])("takes a computed, from: %s", async (from) => {
    const { menu, overlay } = menuFor("showPopover");
    stop!();
    let box!: OverlayBox;
    stop = effectScope(() => {
      box = new OverlayBox(overlay.element);
    });
    box.y = computed(() => 300);
    await frame();
    openFrom(from, () => menu.showPopover());
    await frame();
    expect(slides(menu)).toBe(false);
    await wait(400); // scaled in
    expect(menu.getBoundingClientRect().top).toBeCloseTo(300, 0);
  });

  it.each(["click", "effect", "batch"])("x and y set just before it opens, from: %s", async (from) => {
    const { menu, overlay } = menuFor("showPopover");
    stop!();
    let box!: OverlayBox;
    stop = effectScope(() => {
      box = new OverlayBox(overlay.element);
    });
    await frame();
    openFrom(from, () => {
      box.y = 300;
      menu.showPopover();
    });
    await frame();
    expect(slides(menu)).toBe(false);
    await wait(400); // scaled in
    expect(menu.getBoundingClientRect().top).toBeCloseTo(300, 0);
  });
});

describe("place: nothing old when it opens", () => {
  const CASES = ["PositionTry", "after opening and closing at once"] as const;

  it.each(CASES)("opens at an anchor that moved while it was closed: %s", async (what) => {
    document.body.innerHTML = `
      <style>.x-overlay { transition: none !important; }</style>
      <button style="position: absolute; left: 100px; top: 200px">Open</button>
      <div class="unset x-overlay" popover="manual">Menu</div>`;
    const trigger = document.querySelector("button")!;
    const menu = document.querySelector<HTMLElement>(".x-overlay")!;
    const measure = vi.spyOn(trigger, "getBoundingClientRect");
    stop = effectScope(() => {
      const overlay = new OverlayBox(menu);
      const anchor = new ElementBox(trigger);
      const below = new PositionArea(anchor, "bottom span-right");
      const area =
        what === "PositionTry"
          ? new PositionTry(overlay, [below, new PositionArea(anchor, "top span-right")])
          : below;
      renderEffect(() => place(overlay, area));
    });
    await frame();
    if (what !== "PositionTry") {
      menu.showPopover();
      menu.hidePopover();
      await frame();
    }
    measure.mockClear();
    window.dispatchEvent(new Event("scroll"));
    await frame();
    expect(measure).not.toHaveBeenCalled();

    trigger.style.left = "300px";
    await frame();
    menu.showPopover();
    await frame();
    expect(menu.getBoundingClientRect().left).toBeCloseTo(300, 0);
  });

  it("doesn't slide in from a drag that was cleared", async () => {
    document.body.innerHTML = `
      <style>.x-overlay { transition: translate 300ms !important; }</style>
      <div class="unset x-overlay" popover="manual">Menu</div>`;
    const menu = document.querySelector<HTMLElement>(".x-overlay")!;
    let overlay!: OverlayBox;
    stop = effectScope(() => {
      overlay = new OverlayBox(menu);
    });
    overlay.x = 100;
    overlay.displacement.x = 200;
    menu.showPopover();
    await frame();
    menu.hidePopover();
    await frame();

    overlay.displacement.clear();
    overlay.w = 150;
    menu.showPopover();
    expect(menu.style.getPropertyValue("--dx")).toBe("");
    expect(menu.style.width).toBe("150px");
    await frame();
    expect(menu.getAnimations()).toEqual([]);
    expect(menu.getBoundingClientRect().left).toBeCloseTo(100, 0);
  });
});
