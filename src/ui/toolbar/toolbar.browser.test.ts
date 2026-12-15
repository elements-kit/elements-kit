import { afterEach, describe, expect, it } from "vitest";

import "../styles/index.css";
import "../styles/palette/gray.css";
import "../styles/neutral/gray.css";
import "../styles/palette/mint.css";
import "../styles/accent/mint.css";
import "../button/button.css";
import "../group/group.css";
import "../segmented-control/segmented-control.css";
import "../text-input/text-input.css";
import "./toolbar.css";

// Real Chromium: the toolbar is layout + scroll math, so these assert geometry and computed styles.

// color context on the root, like an app: tokens declared on :root resolve against it
document.documentElement.dataset.neutral = "gray";
document.documentElement.dataset.accent = "mint";

let host: HTMLElement | undefined;

afterEach(() => {
  host?.remove();
  host = undefined;
});

/** A 390×560 scroll container holding `html`. */
function mount(html: string): HTMLElement {
  host = document.createElement("div");
  // the frame opts in: it gets the bars' scroll padding
  host.className = "x-frame";
  host.style.cssText = "block-size: 560px; inline-size: 390px; overflow: auto";
  host.innerHTML = html;
  document.body.append(host);
  return host;
}

const rows = (count = 40) =>
  `<div>${"<p style='block-size: 48px; margin: 0'>Row</p>".repeat(count)}</div>`;

const button = (label: string) =>
  `<button class="unset x-button" data-variant="text" data-size="2">${label}</button>`;

const q = (root: ParentNode, selector: string) =>
  root.querySelector(selector) as HTMLElement;

const box = (el: Element) => el.getBoundingClientRect();
const centerX = (el: Element) => (box(el).left + box(el).right) / 2;
const opacity = (el: Element, pseudo?: string) =>
  Number(getComputedStyle(el, pseudo).opacity);

/**
 * Scroll for real and write --scroll-y as the scroll wiring does, so both paths agree: scroll-driven
 * animations where supported, the --scroll-y math elsewhere.
 */
const setScroll = async (el: HTMLElement, y: number) => {
  el.scrollTop = y;
  await new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r)));
  el.style.setProperty("--scroll-y", `${el.scrollTop}px`);
  await new Promise((r) => requestAnimationFrame(r));
  return el.scrollTop;
};

describe("x-toolbar regions", () => {
  it("places children start | center | end, with the title centered on the bar", () => {
    const el = mount(`
      <header class="x-toolbar">${button("Back")}<span data-title>Inbox</span>${button("Edit")}</header>
      ${rows()}`);
    const bar = q(el, ".x-toolbar");
    const [back, edit] = bar.querySelectorAll(".x-button");
    const title = q(bar, "[data-title]");

    expect(Math.abs(centerX(title) - centerX(bar))).toBeLessThanOrEqual(1);
    expect(box(back).right).toBeLessThanOrEqual(box(title).left);
    expect(box(edit).left).toBeGreaterThanOrEqual(box(title).right);
  });

  it("with only start and end, start takes the free space (title next to back)", () => {
    const el = mount(`
      <header class="x-toolbar">
        <div>${button("Back")}<span data-title>Design Team</span></div>
        <div>${button("More")}</div>
      </header>`);
    const bar = q(el, ".x-toolbar");
    const [start, end] = bar.children;

    expect(box(start).left - box(bar).left).toBeCloseTo(16, 0);
    expect(box(bar).right - box(end).right).toBeCloseTo(16, 0);
  });

  it("puts the end of a two-region bar in the second column, not an implicit third", () => {
    const el = mount(`<header class="x-toolbar"><div>${button("Back")}</div><div>${button("More")}</div></header>`);
    const bar = q(el, ".x-toolbar");

    expect(getComputedStyle(bar.lastElementChild!).gridColumnStart).toBe("2");
    expect(getComputedStyle(bar).gridTemplateColumns.split(" ")).toHaveLength(2);
  });

  it("puts the end of a three-region bar in the third column", () => {
    const el = mount(`
      <header class="x-toolbar">${button("Back")}<span data-title>Inbox</span>${button("Edit")}</header>`);

    expect(getComputedStyle(q(el, ".x-toolbar").lastElementChild!).gridColumnStart).toBe("3");
  });

  it("a start title with one end item: title | end in two columns", () => {
    const el = mount(`
      <header class="x-toolbar"><span data-title data-align="start">Inbox</span>${button("Edit")}</header>`);
    const bar = q(el, ".x-toolbar");

    expect(getComputedStyle(bar.lastElementChild!).gridColumnStart).toBe("2");
    expect(getComputedStyle(bar).gridTemplateColumns.split(" ")).toHaveLength(2);
    expect(box(bar.lastElementChild!).left).toBeGreaterThan(box(q(bar, "[data-title]")).right);
  });

  it("a nested bar lays out its own regions, not the outer bar's", () => {
    const el = mount(`
      <header class="x-toolbar">
        <div class="x-toolbar">${button("Back")}<span data-title>Inbox</span>${button("Edit")}</div>
        <div>${button("More")}</div>
      </header>`);
    const inner = q(el, ".x-toolbar .x-toolbar");

    expect(getComputedStyle(inner.lastElementChild!).gridColumnStart).toBe("3");
  });

  it("centers a lone child", () => {
    const el = mount(`<header class="x-toolbar"><div>${button("Pen")}${button("Text")}</div></header>`);
    const bar = q(el, ".x-toolbar");

    expect(Math.abs(centerX(bar.firstElementChild!) - centerX(bar))).toBeLessThanOrEqual(1);
  });

  it("stretches a region holding an input across the bar", () => {
    const el = mount(`
      <header class="x-toolbar">
        <div class="x-text-input" data-size="2"><input class="unset" aria-label="Search" /></div>
      </header>`);
    const bar = q(el, ".x-toolbar");

    expect(box(bar.firstElementChild!).width).toBeCloseTo(box(bar).width - 32, 0);
  });

  it("truncates a long title and keeps the buttons whole", () => {
    const el = mount(`
      <header class="x-toolbar">
        ${button("Back")}<span data-title>${"Notifications and Privacy Preferences ".repeat(3)}</span>${button("Edit")}
      </header>`);
    const bar = q(el, ".x-toolbar");
    const title = q(bar, "[data-title]");
    const edit = bar.lastElementChild!;

    expect(title.scrollWidth).toBeGreaterThan(title.clientWidth);
    expect(box(title).right).toBeLessThanOrEqual(box(edit).left);
    expect(box(edit).right).toBeLessThanOrEqual(box(bar).right);
  });
});

describe("x-toolbar large title collapse", () => {
  const screen = () =>
    mount(`
      <header class="x-toolbar"><span data-title>Settings</span></header>
      <h1 class="x-large-title">Settings</h1>
      ${rows()}`);

  it("sits right under the bar: one line plus bottom padding, 40 + 8 = 48px", () => {
    const el = screen();
    const title = q(el, ".x-large-title");

    expect(box(title).top).toBe(box(q(el, ".x-toolbar")).bottom);
    expect(box(title).height).toBe(48);
  });

  it("expanded: large title shown, bar background and bar title hidden", async () => {
    const el = screen();
    await setScroll(el, 0);
    const bar = q(el, ".x-toolbar");

    expect(opacity(q(el, ".x-large-title"))).toBe(1);
    expect(opacity(bar, "::before")).toBe(0);
    expect(opacity(q(bar, "[data-title]"))).toBe(0);
  });

  it("midway: the large title is half faded", async () => {
    const el = screen();
    await setScroll(el, 24);

    expect(opacity(q(el, ".x-large-title"))).toBeCloseTo(0.5, 2);
  });

  it("collapsed: large title gone, bar background and bar title shown", async () => {
    const el = screen();
    await setScroll(el, 48);
    const bar = q(el, ".x-toolbar");

    expect(opacity(q(el, ".x-large-title"))).toBe(0);
    expect(opacity(bar, "::before")).toBe(1);
    expect(opacity(q(bar, "[data-title]"))).toBe(1);
  });

  it("without JS: the title's view timeline drives the collapse; without view timelines, a plain bar and a static title", async () => {
    const el = screen();
    const bar = q(el, ".x-toolbar");
    const frames = () => new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r)));
    await frames();

    const timelines = CSS.supports("animation-timeline: view()");
    expect(opacity(q(el, ".x-large-title"))).toBe(1);
    expect(opacity(bar, "::before")).toBe(timelines ? 0 : 1);
    expect(opacity(q(bar, "[data-title]"))).toBe(timelines ? 0 : 1);
    if (timelines) {
      el.scrollTop = 24;
      await frames();
      expect(opacity(q(el, ".x-large-title")), "half faded by the scroll alone").toBeCloseTo(0.5, 2);
      el.scrollTop = 48;
      await frames();
      expect(opacity(q(el, ".x-large-title"))).toBe(0);
      expect(opacity(bar, "::before")).toBe(1);
      expect(opacity(q(bar, "[data-title]"))).toBe(1);
    }
  });

  it("doesn't snap (a touch fling keeps its momentum); the container stops focus below the bar", () => {
    const el = screen();
    const style = getComputedStyle(el);

    expect(style.scrollSnapType).toBe("none");
    expect(style.scrollPaddingTop).toBe("56px");
    expect(getComputedStyle(q(el, ".x-large-title")).scrollSnapAlign).toBe("none");
  });

  it("keeps the bar at the top while content scrolls", () => {
    const el = screen();
    el.scrollTop = 300;

    expect(box(q(el, ".x-toolbar")).top).toBeCloseTo(box(el).top, 0);
  });
});

describe("x-toolbar without a large title", () => {
  it("shows the title always and the background once content scrolls under", async () => {
    const el = mount(`<header class="x-toolbar"><span data-title>Chat</span></header>${rows()}`);
    const bar = q(el, ".x-toolbar");

    await setScroll(el, 0);
    expect(opacity(q(bar, "[data-title]"))).toBe(1);
    expect(opacity(bar, "::before")).toBe(0);

    await setScroll(el, 20);
    expect(opacity(bar, "::before")).toBe(1);
  });

  it("does not snap", () => {
    const el = mount(`<header class="x-toolbar"><span data-title>Chat</span></header>${rows()}`);

    expect(getComputedStyle(el).scrollSnapType).toBe("none");
  });
});

describe("x-toolbar after the large title", () => {
  const screen = () =>
    mount(`
      <h1 class="x-large-title">Settings</h1>
      <header class="x-toolbar">
        <div class="x-text-input" data-size="2"><input class="unset" aria-label="Search" /></div>
      </header>
      ${rows()}`);

  it("reveals its background over the title's collapse", async () => {
    const el = screen();
    const bar = q(el, ".x-toolbar");

    await setScroll(el, 0);
    expect(opacity(bar, "::before")).toBe(0);
    await setScroll(el, 64);
    expect(opacity(bar, "::before")).toBe(1);
  });

  it("pins at the top once the title has scrolled away", () => {
    const el = screen();
    el.scrollTop = 300;

    expect(box(q(el, ".x-toolbar")).top).toBeCloseTo(box(el).top, 0);
  });
});

describe("x-toolbar data-position=bottom", () => {
  const footer = `<footer class="x-toolbar" data-position="bottom">${button("Share")}</footer>`;

  it("sits at the bottom with short content", () => {
    const el = mount(`<div><p>One row</p></div>${footer}`);

    expect(box(q(el, "footer")).bottom).toBeCloseTo(box(el).bottom, 0);
  });

  it("stays at the bottom while long content scrolls", () => {
    const el = mount(`${rows()}${footer}`);
    el.scrollTop = 300;

    expect(box(q(el, "footer")).bottom).toBeCloseTo(box(el).bottom, 0);
  });

  it("always shows its background and stops focus above it", async () => {
    const el = mount(`${rows()}${footer}`);
    await setScroll(el, 0);

    expect(opacity(q(el, "footer"), "::before")).toBe(1);
    expect(getComputedStyle(el).scrollPaddingBottom).toBe("56px");
  });

  it("keeps every child of its container from shrinking: before, the bar, and after", () => {
    const el = mount(`<div data-before></div>${footer}<div data-after></div>`);

    for (const child of el.children) expect(getComputedStyle(child).flexShrink).toBe("0");
  });

  it("leaves elements outside its container alone", () => {
    const el = mount(`<div data-content><p>Row</p></div>${footer}`);

    expect(getComputedStyle(q(el, "p")).flexShrink).toBe("1");
  });
});

describe("x-toolbar data-position=start | end", () => {
  const item = (label: string) =>
    `<a class="unset x-button" data-layout="stacked-icon" data-size="2" data-variant="borderless" href="#"><svg viewBox="0 0 24 24"></svg><span>${label}</span></a>`;
  const rail = (position = "start", attrs = "") =>
    `<nav class="x-toolbar" data-position="${position}" ${attrs}><div data-start>${item("Logo")}</div><div data-middle>${item("Home")}${item("Orders")}</div><div data-end>${item("Settings")}</div></nav>`;
  const content = `<div class="x-frame" data-content style="flex: 1; min-inline-size: 0; overflow: auto"><header class="x-toolbar"><span data-title>Orders</span></header>${rows()}</div>`;

  /** The page's layout: a flex row of `height` holding the rail and a content column. */
  const page = (html: string, height = 560, dir = "ltr") => {
    const el = mount(html);
    el.className = "";
    el.style.cssText = `display: flex; block-size: ${height}px; inline-size: 600px`;
    el.dir = dir;
    return el;
  };

  it("is as tall as the row it's in, not the screen", () => {
    for (const height of [560, 320]) {
      const el = page(`${rail()}${content}`, height);
      expect(box(q(el, "nav")).height).toBe(height);
      host!.remove();
    }
  });

  it("stacks its regions: start at the top, middle under it, end at the bottom", () => {
    const el = page(`${rail()}${content}`);
    const nav = box(q(el, "nav"));

    expect(box(q(el, "[data-start]")).top).toBe(nav.top + 12);
    expect(box(q(el, "[data-middle]")).top).toBe(box(q(el, "[data-start]")).bottom + 24);
    expect(box(q(el, "[data-end]")).bottom).toBe(nav.bottom - 12);
  });

  it("stacks the items of a region 16 apart, each the rail's width less its 8px padding", () => {
    const el = page(`${rail()}${content}`);
    const [home, orders] = q(el, "[data-middle]").children;

    expect(box(orders!).top - box(home!).bottom).toBe(16);
    expect(box(home!).width).toBe(box(q(el, "nav")).width - 16);
  });

  it("sits beside the content, which scrolls in its own column while the rail stays", () => {
    const el = page(`${rail()}${content}`);
    const column = q(el, "[data-content]");
    column.scrollTop = 300;

    expect(box(column).left).toBe(box(q(el, "nav")).right);
    expect(box(column).right).toBe(box(el).right);
    expect(box(q(el, "nav")).top).toBe(box(el).top);
  });

  it("end: after the content, at the inline end", () => {
    const el = page(`${content}${rail("end")}`);

    expect(box(q(el, "nav")).right).toBe(box(el).right);
    expect(box(q(el, "[data-content]")).right).toBe(box(q(el, "nav")).left);
  });

  it("right to left: start is on the right", () => {
    const el = page(`${rail()}${content}`, 560, "rtl");

    expect(box(q(el, "nav")).right).toBe(box(el).right);
  });

  it("shows its background from the start, with a hairline on the content side", async () => {
    const el = page(`${rail()}${content}${rail("end")}`);
    const [start, end] = el.querySelectorAll("nav");
    await new Promise((r) => requestAnimationFrame(r));

    expect(opacity(start!, "::before")).toBe(1);
    expect(getComputedStyle(start!, "::before").borderRightWidth).toBe("1px");
    expect(getComputedStyle(end!, "::before").borderLeftWidth).toBe("1px");
  });

  it("lines its controls up with the top bar's beside it, in every variant", () => {
    for (const variant of ["surface", "clean", "soft"]) {
      const back = `<button class="unset x-button" data-variant="${variant === "surface" ? "text" : "borderless"}" data-size="2" data-back data-icon aria-label="Back"><svg viewBox="0 0 24 24"></svg></button>`;
      const region = variant === "surface" ? `<div>${back}</div>` : `<div class="x-group" data-variant="material">${back}</div>`;
      const el = page(
        `<nav class="x-toolbar" data-position="start" data-variant="${variant}">${region}</nav><div class="x-frame" style="flex: 1"><header class="x-toolbar" data-variant="${variant}">${region}<span data-title>Title</span><div></div></header>${rows()}</div>`,
      );
      const [inRail, inBar] = el.querySelectorAll("button");

      expect(box(inRail!).top).toBe(box(inBar!).top);
      host!.remove();
    }
  });

  it("clean and soft: no background or hairline (nothing scrolls under a rail to blur)", () => {
    for (const variant of ["clean", "soft"]) {
      const el = page(`${rail("start", `data-variant="${variant}"`)}${content}`);
      expect(getComputedStyle(q(el, "nav"), "::before").content).toBe("none");
      host!.remove();
    }
  });

  it("clean / soft: a capsule 16 from both sides, its controls stacked across it", () => {
    for (const variant of ["clean", "soft"]) {
      const el = page(
        `<nav class="x-toolbar" data-position="start" data-variant="${variant}"><div class="x-group" data-variant="material" data-orientation="vertical">${item("Home")}${item("Orders")}</div></nav>${content}`,
      );
      const nav = box(q(el, "nav"));
      const capsule = box(q(el, ".x-group"));
      const [home, orders] = q(el, ".x-group").children;

      expect(capsule.left - nav.left).toBe(16);
      expect(nav.right - capsule.right).toBe(16);
      expect(box(home!).left - capsule.left).toBe(4);
      expect(box(home!).width).toBe(capsule.width - 8);
      expect(box(orders!).top - box(home!).bottom).toBe(8);
      // the first highlight as far from the capsule's top as from its sides (concentric in a pill)
      const highlight = box(home!.querySelector("svg")!);
      expect(highlight.top - capsule.top).toBe(highlight.left - capsule.left);
      expect(capsule.bottom - box(orders!).bottom).toBe(highlight.left - capsule.left);
      host!.remove();
    }
  });

  it("data-reveal=none: no background", () => {
    const el = page(`${rail("start", `data-reveal="none"`)}${content}`);

    expect(opacity(q(el, "nav"), "::before")).toBe(0);
  });

  it("is not a top bar: no bar height, and no scroll padding on a frame holding it", () => {
    const el = page(`${rail()}${content}`);
    el.className = "x-frame";

    expect(getComputedStyle(el).scrollPaddingTop).toBe("auto");
    expect(getComputedStyle(q(el, "[data-content]")).scrollPaddingTop).toBe("56px");
  });

  it("scrolls its own items in a frame shorter than them", () => {
    const el = page(`${rail()}${content}`, 160);
    const nav = q(el, "nav");

    expect(box(nav).height).toBe(160);
    expect(nav.scrollHeight).toBeGreaterThan(nav.clientHeight);
  });

  it("keeps a button placed straight in the rail laid out as a button", () => {
    const el = page(`<nav class="x-toolbar" data-position="start">${button("Back")}</nav>${content}`);

    expect(getComputedStyle(q(el, "nav > .x-button")).flexDirection).toBe("row");
  });
});

describe("x-toolbar outside a frame", () => {
  // A bar sizes itself from its own attributes; only the scroll padding needs a frame.
  const cases = [
    ["surface", `<header class="x-toolbar"><span data-title>Title</span></header>`],
    ["size 1", `<header class="x-toolbar" data-size="1"><span data-title>Title</span></header>`],
    ["soft, size 4", `<header class="x-toolbar" data-variant="soft" data-size="4"><span data-title>Title</span></header>`],
    ["clean bottom", `<footer class="x-toolbar" data-variant="clean" data-position="bottom">${button("OK")}</footer>`],
    ["a group of two rows", `<header class="x-toolbar"><div class="x-toolbar"><span data-title>Title</span></div><div class="x-toolbar">${button("Search")}</div></header>`],
    ["a stacked button", `<footer class="x-toolbar" data-position="bottom"><button class="unset x-button" data-layout="stacked" data-size="2">Share</button></footer>`],
  ] as const;

  it.each(cases)("%s: the same height as in a frame", (_, html) => {
    const framed = mount(`${html}${rows()}`);
    const expected = box(q(framed, ".x-toolbar")).height;
    const { scrollPaddingTop, scrollPaddingBottom } = getComputedStyle(framed);
    expect([scrollPaddingTop, scrollPaddingBottom]).not.toEqual(["auto", "auto"]);
    host!.remove();

    const plain = mount(`${html}${rows()}`);
    plain.className = "";
    expect(box(q(plain, ".x-toolbar")).height).toBe(expected);
    // …and no scroll padding: the container didn't opt in
    expect([getComputedStyle(plain).scrollPaddingTop, getComputedStyle(plain).scrollPaddingBottom]).toEqual(["auto", "auto"]);
  });
});

describe("x-toolbar variants", () => {
  it("surface: 56px bar with a material background and hairline", () => {
    const el = mount(`<header class="x-toolbar"><span data-title>Title</span></header>${rows()}`);
    const bar = q(el, ".x-toolbar");

    expect(box(bar).height).toBe(56);
    expect(getComputedStyle(bar, "::before").boxShadow).not.toBe("none");
  });

  it("clean: 64px bar with no background", () => {
    const el = mount(`<header class="x-toolbar" data-variant="clean"><span data-title>Title</span></header>${rows()}`);
    const bar = q(el, ".x-toolbar");

    expect(box(bar).height).toBe(64);
    expect(getComputedStyle(bar, "::before").content).toBe("none");
    expect(getComputedStyle(el).scrollPaddingTop).toBe("64px");
  });

  it("soft: 64px bar with a gradient blur edge, flipped for the bottom bar", () => {
    const el = mount(`
      <header class="x-toolbar" data-variant="soft"><span data-title>Title</span></header>
      ${rows()}
      <footer class="x-toolbar" data-variant="soft" data-position="bottom">${button("Share")}</footer>`);
    const top = q(el, "header");
    const edge = getComputedStyle(top, "::before");

    expect(box(top).height).toBe(64);
    expect(edge.backdropFilter).toContain("blur");
    expect(edge.maskImage).toContain("gradient");
    expect(getComputedStyle(top).getPropertyValue("--x-toolbar-edge").trim()).toBe("to bottom");
    expect(getComputedStyle(q(el, "footer")).getPropertyValue("--x-toolbar-edge").trim()).toBe("to top");
  });
});

// Geometry for every scaling, size, variant, position and grouping: toolbar.geometry.browser.test.ts

describe("x-large-title scrolling (real scroll)", () => {
  const wait = (ms: number) => new Promise((r) => setTimeout(r, ms));
  const field = (variant: string) =>
    variant === "surface"
      ? `<div class="x-text-input" data-size="2"><input class="unset" aria-label="Search" /></div>`
      : `<div class="x-group" data-variant="material"><div class="x-text-input" data-variant="soft" data-size="2"><input class="unset" aria-label="Search" /></div></div>`;

  const screens = {
    "title first": (variant: string) => `<h1 class="x-large-title">Settings</h1><header class="x-toolbar" data-variant="${variant}">${field(variant)}</header>${rows()}`,
    "bar first": (variant: string) => `<header class="x-toolbar" data-variant="${variant}"><span data-title>Inbox</span></header><h1 class="x-large-title">Inbox</h1>${rows()}`,
  };

  // no snapping: a scroll rests where it ends, so nothing cuts a touch fling short
  describe.each(Object.keys(screens) as (keyof typeof screens)[])("%s", (layout) => {
    it.each(["surface", "clean", "soft"])("%s: renders expanded and rests wherever a scroll ends", async (variant) => {
      const el = mount(screens[layout](variant));
      const collapse = box(q(el, ".x-large-title")).height;

      await wait(300);
      expect(el.scrollTop, "render stays expanded").toBe(0);
      for (const y of [1, 10, Math.round(collapse / 2), Math.round(collapse) - 1, 300, 60]) {
        el.scrollTop = y;
        await wait(300);
        expect(el.scrollTop, `rests at ${y}`).toBe(y);
      }
    });
  });
});

describe("x-large-title with an accessory", () => {
  const accessory = `<button class="unset" style="display: flex; inline-size: 40px; block-size: 40px" aria-label="Profile"></button>`;

  it("truncates the title and keeps the accessory's size", () => {
    const el = mount(`<div class="x-large-title"><h1 data-title>${"Very long title ".repeat(6)}</h1>${accessory}</div>${rows()}`);
    const title = q(el, "h1");

    expect(title.scrollWidth).toBeGreaterThan(title.clientWidth);
    expect(box(q(el, ".x-large-title button")).width).toBe(40);
  });

  it("centered: the text centers on the whole row, not beside the accessory", () => {
    const el = mount(`<div class="x-large-title" data-align="center"><h1 data-title>Today</h1>${accessory}</div>${rows()}`);
    const row = q(el, ".x-large-title");
    const range = document.createRange();
    range.selectNodeContents(q(el, "h1"));
    const text = range.getBoundingClientRect();
    const style = getComputedStyle(row);
    const rowCenter =
      (box(row).left + parseFloat(style.paddingLeft) + box(row).right - parseFloat(style.paddingRight)) / 2;

    expect(Math.abs((text.left + text.right) / 2 - rowCenter)).toBeLessThanOrEqual(1);
  });
});
