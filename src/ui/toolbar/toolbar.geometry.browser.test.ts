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

// Real Chromium. Every bar is checked against one formula, for every scaling, size, variant and position:
//
//   h   = control height of the bar's data-size: 24 | 32 | 40 | 48
//   cap = capsule padding: floating 4 at the top, 6 at the bottom, 4 around stacked tabs; 0 surface
//   row = h + 2·cap
//   bar = start + n·row + (n − 1)·gap + end        (n rows; all × scaling)
//
//   surface          start 12, gap 12, end 12
//   floating top     start 8,  gap 16, end 8
//   floating bottom  start 4,  gap 16, end 16

document.documentElement.dataset.neutral = "gray";
document.documentElement.dataset.accent = "mint";

type Variant = "surface" | "clean" | "soft";
type Position = "top" | "bottom";
type Size = 1 | 2 | 3 | 4;
type Control = "text" | "textIcon" | "icon" | "icons" | "field" | "segmented" | "title";

const SCALINGS = [["xs", 0.9], ["sm", 0.95], ["md", 1], ["lg", 1.05], ["xl", 1.1]] as const;
const SIZES: Size[] = [1, 2, 3, 4];
const VARIANTS: Variant[] = ["surface", "clean", "soft"];
const POSITIONS: Position[] = ["top", "bottom"];
const CONTROL: Record<Size, number> = { 1: 24, 2: 32, 3: 40, 4: 48 };
/** fields and segmented controls come in sizes 1–3 */
const hasSize = (kind: Control, size: Size) => size < 4 || (kind !== "field" && kind !== "segmented");

const floats = (variant: Variant) => variant !== "surface";

function params(variant: Variant, position: Position) {
  if (!floats(variant)) return { start: 12, gap: 12, end: 12, cap: 0 };
  return position === "top" ? { start: 16, gap: 16, end: 8, cap: 4 } : { start: 4, gap: 16, end: 16, cap: 6 };
}
/** a stacked track's capsule (a tab bar) pads 4 */
const tabParams = (variant: Variant, position: Position) => {
  const p = params(variant, position);
  return floats(variant) ? { ...p, cap: 4 } : p;
};

/** unscaled: a floating bottom bar centers its capsules in a tab capsule's band (h·48/32 + 8); 0 elsewhere */
const lift = (size: Size, variant: Variant, position: Position, content = CONTROL[size], cap = params(variant, position).cap) =>
  floats(variant) && position === "bottom" ? Math.max(0, (CONTROL[size] * 1.5 + 8 - (content + 2 * cap)) / 2) : 0;

/** unscaled px */
const rowHeight = (size: Size, variant: Variant, position: Position) =>
  CONTROL[size] + 2 * params(variant, position).cap;
const barHeight = (size: Size, variant: Variant, position: Position, rows = 1, content = CONTROL[size], p = params(variant, position)) => {
  return p.start + rows * (content + 2 * p.cap) + (rows - 1) * p.gap + p.end + lift(size, variant, position, content, p.cap);
};

// ── DOM ─────────────────────────────────────────────────────────────────────────────────────────

let host: HTMLElement | undefined;

afterEach(() => {
  host?.remove();
  host = undefined;
});

/** A 390×560 scroll container at a scaling. */
function mount(scaling: string, html: string): HTMLElement {
  host = document.createElement("div");
  // the frame opts in: it gets the bars' scroll padding
  host.className = "x-frame";
  host.dataset.scaling = scaling;
  host.style.cssText = "block-size: 560px; inline-size: 390px; overflow: auto";
  host.innerHTML = html;
  document.body.append(host);
  return host;
}

const rows = () => `<div>${"<p style='block-size: 48px; margin: 0'>Row</p>".repeat(40)}</div>`;
const q = (root: ParentNode, selector: string) => root.querySelector(selector) as HTMLElement;
const box = (el: Element) => el.getBoundingClientRect();
const middle = (r: { top: number; bottom: number }) => (r.top + r.bottom) / 2;

const ICON = `<svg width="1.25em" height="1.25em" viewBox="0 -960 960 960" fill="currentColor" aria-hidden="true"><path d="M686-80q-47.5 0-80.75-33.25T572-194q0-8 5-34L278-403q-16.28 17.34-37.64 27.17Q219-366 194-366q-47.5 0-80.75-33T80-480q0-48 33.25-81T194-594q24 0 45 9.3 21 9.29 37 25.7l301-173q-2-8-3.5-16.5T572-766q0-47.5 33.25-80.75T686-880q47.5 0 80.75 33.25T800-766q0 47.5-33.25 80.75T686-652q-23.27 0-43.64-9Q622-670 606-685L302-516q3 8 4.5 17.5t1.5 18q0 8.5-1 16t-3 15.5l303 173q16-15 36.09-23.5 20.1-8.5 43.07-8.5Q734-308 767-274.75T800-194q0 47.5-33.25 80.75T686-80Z" /></svg>`;

const buttonVariant = (variant: Variant) => (floats(variant) ? "borderless" : "text");
const textButton = (label: string, size: Size, variant: Variant, icon = false) =>
  `<button class="unset x-button" data-variant="${buttonVariant(variant)}" data-size="${size}">${icon ? ICON : ""}${label}</button>`;
const iconButton = (label: string, size: Size, variant: Variant) =>
  `<button class="unset x-button" data-variant="${buttonVariant(variant)}" data-size="${size}" data-icon aria-label="${label}">${ICON}</button>`;
const capsule = (inner: string) => `<div class="x-group" data-variant="material">${inner}</div>`;
const field = (size: Size, variant: Variant) =>
  `<div class="x-text-input" data-variant="${floats(variant) ? "soft" : "surface"}" data-size="${size}"><span>${ICON}</span><input class="unset" type="search" aria-label="Search" /></div>`;

let radios = 0;
const segmented = (size: Size, variant: Variant, stacked = false) => {
  const name = `seg-${radios++}`;
  return `<div class="unset x-segmented-control" data-variant="${floats(variant) ? "soft" : "surface"}" data-size="${size}"${stacked ? ' data-layout="stacked"' : ""} role="radiogroup" aria-label="Filter">${["All", "Unread", "Flagged"]
    .map((o, i) => `<label><input type="radio" name="${name}" value="${o}"${i === 0 ? " checked" : ""} />${stacked ? ICON : ""}<span>${o}</span></label>`)
    .join("")}</div>`;
};

/** One region as the stories build it: floating bars put controls in a material capsule, surface bars in a plain wrapper. */
function region(kind: Control, size: Size, variant: Variant): string {
  const wrap = (html: string) => (floats(variant) ? capsule(html) : `<div>${html}</div>`);
  switch (kind) {
    case "text": return wrap(textButton("Edit", size, variant));
    case "textIcon": return wrap(textButton("Mailboxes", size, variant, true));
    case "icon": return wrap(iconButton("Back", size, variant));
    case "icons": return wrap(iconButton("Share", size, variant) + iconButton("More", size, variant));
    case "field": return floats(variant) ? capsule(field(size, variant)) : field(size, variant);
    case "segmented": return floats(variant) ? capsule(segmented(size, variant)) : segmented(size, variant);
    case "title": return `<span data-title>Title</span>`;
  }
}

const bar = (tag: string, size: Size | undefined, variant: Variant, position: Position, inner: string, extra = "") =>
  `<${tag} class="x-toolbar" data-variant="${variant}"${size ? ` data-size="${size}"` : ""}${position === "bottom" ? ' data-position="bottom"' : ""}${extra}>${inner}</${tag}>`;

// ── assertions ──────────────────────────────────────────────────────────────────────────────────

/** layout snaps to 1/64px */
function near(actual: number, expected: number, label: string, tolerance = 0.1) {
  expect(Math.abs(actual - expected), `${label}: ${actual} ≈ ${expected}`).toBeLessThanOrEqual(tolerance);
}

type Edges = { left: number; right: number; top: number; bottom: number };

/** What a button paints horizontally: its icon and its label text (not its padding or bleed). */
function contentBox(button: Element): Edges {
  const rects: DOMRect[] = [];
  const svg = button.querySelector("svg");
  if (svg) rects.push(svg.getBoundingClientRect());
  for (const node of button.childNodes) {
    if (node.nodeType !== Node.TEXT_NODE || !node.textContent?.trim()) continue;
    const range = document.createRange();
    range.selectNodeContents(node);
    rects.push(range.getBoundingClientRect());
  }
  return {
    left: Math.min(...rects.map((r) => r.left)),
    right: Math.max(...rects.map((r) => r.right)),
    top: Math.min(...rects.map((r) => r.top)),
    bottom: Math.max(...rects.map((r) => r.bottom)),
  };
}

/** The boxes a region shows: a capsule, field or track is one box; buttons each; a title its text. */
function shown(region: Element): Element[] {
  if (region.matches(".x-group, .x-text-input, .x-segmented-control, [data-title]")) return [region];
  const buttons = [...region.querySelectorAll(".x-button")];
  return buttons.length ? buttons : [region];
}

/** Horizontal extent of what a region paints. */
function painted(region: Element): Edges {
  const edges = shown(region).map((el) => (el.matches(".x-button") ? contentBox(el) : box(el)));
  if (region.matches("[data-title]")) {
    const range = document.createRange();
    range.selectNodeContents(region);
    edges[0] = range.getBoundingClientRect();
  }
  return {
    left: Math.min(...edges.map((e) => e.left)),
    right: Math.max(...edges.map((e) => e.right)),
    top: Math.min(...edges.map((e) => e.top)),
    bottom: Math.max(...edges.map((e) => e.bottom)),
  };
}

const fills = (kind: Control) => kind === "field" || kind === "segmented";
/** side padding in px: a floating bottom bar sits a fixed 21px in plus its (scaled) lift; else 16, scaled */
const side = (size: Size, variant: Variant, position: Position, k: number) =>
  floats(variant) && position === "bottom" ? 21 + lift(size, variant, position) * k : 16 * k;

/**
 * A row of regions inside `band` (the space between the bar's insets): every control centered on the band;
 * capsules, fields and tracks fill it; the first and last content sit on the side padding (`pad`, unscaled)
 * (a lone child centers instead).
 */
function expectRow(row: HTMLElement, band: { top: number; bottom: number }, layout: Control[], k: number, label: string, rtl = false, pad = 16 * k) {
  const b = box(row);
  const regions = [...row.children];
  expect(regions.length, `${label}: regions`).toBe(layout.length);

  for (const [i, r] of regions.entries()) {
    for (const el of shown(r)) near(middle(box(el)), middle(band), `${label}: region ${i + 1} centered`, 0.51);
    if (r.matches(".x-group, .x-text-input, .x-segmented-control")) {
      near(box(r).top, band.top, `${label}: region ${i + 1} fills the band (top)`);
      near(box(r).bottom, band.bottom, `${label}: region ${i + 1} fills the band (bottom)`);
    }
  }

  const startEdge = (p: Edges) => (rtl ? b.right - p.right : p.left - b.left);
  const endEdge = (p: Edges) => (rtl ? p.left - b.left : b.right - p.right);

  if (layout.length === 1 && !fills(layout[0])) {
    const p = painted(regions[0]);
    near((p.left + p.right) / 2, (b.left + b.right) / 2, `${label}: lone child centered`, 1);
    return;
  }
  if (layout[0] !== "title") near(startEdge(painted(regions[0])), pad, `${label}: start on the side padding`);
  if (layout.at(-1) !== "title") near(endEdge(painted(regions.at(-1)!)), pad, `${label}: end on the side padding`);
}

/** A material capsule of size-`size` children: h + 2·pad, children pad in, icon buttons h squares, corners concentric. */
function expectCapsule(cap: HTMLElement, size: Size, k: number, label: string, pad: number) {
  const c = box(cap);
  near(c.height, (CONTROL[size] + 2 * pad) * k, `${label}: capsule height`);
  const kids = [...cap.children];
  near(box(kids[0]).left - c.left, pad * k, `${label}: capsule start inset`);
  near(c.right - box(kids.at(-1)!).right, pad * k, `${label}: capsule end inset`);
  for (const kid of kids) {
    near(box(kid).top - c.top, pad * k, `${label}: child top inset`);
    near(c.bottom - box(kid).bottom, pad * k, `${label}: child bottom inset`);
    if (kid.matches(".x-button[data-icon]")) {
      near(box(kid).width, CONTROL[size] * k, `${label}: icon button width`);
      near(box(kid).height, CONTROL[size] * k, `${label}: icon button height`);
    }
  }
  const radius = (el: Element) => parseFloat(getComputedStyle(el).borderTopLeftRadius);
  near(radius(cap), radius(kids[0]) + pad * k, `${label}: concentric corners`);
}

const scrollPadding = (el: HTMLElement, position: Position) =>
  parseFloat(getComputedStyle(el)[position === "top" ? "scrollPaddingTop" : "scrollPaddingBottom"]);

/** The band between a bar's insets. */
function band(el: HTMLElement, size: Size, variant: Variant, position: Position, k: number) {
  const p = params(variant, position);
  const b = box(el);
  return { top: b.top + p.start * k, bottom: b.bottom - (p.end + lift(size, variant, position)) * k };
}

// ── single bars ─────────────────────────────────────────────────────────────────────────────────

const LAYOUTS: Control[][] = [
  ["textIcon", "title", "text"],
  ["icon", "title", "icons"],
  ["text", "title", "icon"],
  ["icon", "icons"],
  ["title"],
  ["icons"],
  ["field"],
  ["segmented"],
  ["field", "icon"],
];

describe.each(SCALINGS)("x-toolbar geometry, scaling %s", (scaling, k) => {
  describe.each(SIZES)("data-size=%s", (size) => {
    describe.each(VARIANTS)("%s", (variant) => {
      describe.each(POSITIONS)("%s bar", (position) => {
        const layouts = LAYOUTS.filter((layout) => layout.every((kind) => hasSize(kind, size)));

        it.each(layouts.map((layout) => [layout.join(" | "), layout] as const))("%s", (name, layout) => {
          const tag = position === "top" ? "header" : "footer";
          const html = bar(tag, size, variant, position, layout.map((kind) => region(kind, size, variant)).join(""));
          const el = mount(scaling, position === "top" ? html + rows() : rows() + html);
          const b = q(el, tag);
          const label = `${scaling} size ${size} ${variant} ${position} [${name}]`;

          near(box(b).height, barHeight(size, variant, position) * k, `${label}: bar height`);
          near(scrollPadding(el, position), box(b).height, `${label}: scroll padding`);
          if (position === "bottom") near(box(b).bottom, box(el).bottom, `${label}: at the bottom`);
          else near(box(b).top, box(el).top, `${label}: at the top`);
          expectRow(b, band(b, size, variant, position, k), layout, k, label, false, side(size, variant, position, k));
          for (const cap of b.querySelectorAll<HTMLElement>(".x-group"))
            expectCapsule(cap, size, k, label, params(variant, position).cap);
        });
      });

      it("rtl: start content on the right padding, end content on the left", () => {
        const layout: Control[] = ["textIcon", "title", "icon"];
        const el = mount(scaling, bar("header", size, variant, "top", layout.map((kind) => region(kind, size, variant)).join(""), ' dir="rtl"') + rows());
        const b = q(el, "header");

        expectRow(b, band(b, size, variant, "top", k), layout, k, `${scaling} size ${size} ${variant} rtl`, true, side(size, variant, "top", k));
      });
    });
  });
});

describe("x-toolbar geometry: data-size", () => {
  it.each(VARIANTS)("%s: no data-size is size 2", (variant) => {
    const el = mount("md", bar("header", undefined, variant, "top", region("icons", 2, variant)) + rows() + bar("footer", undefined, variant, "bottom", region("icons", 2, variant)));

    near(box(q(el, "header")).height, barHeight(2, variant, "top"), "top");
    near(box(q(el, "footer")).height, barHeight(2, variant, "bottom"), "bottom");
    near(scrollPadding(el, "top"), barHeight(2, variant, "top"), "top scroll padding");
    near(scrollPadding(el, "bottom"), barHeight(2, variant, "bottom"), "bottom scroll padding");
  });

  it.each(VARIANTS)("%s: smaller controls center in a larger bar", (variant) => {
    const layout: Control[] = ["icon", "title", "icons"];
    const el = mount("md", bar("header", 3, variant, "top", layout.map((kind) => region(kind, 2, variant)).join("")) + rows());
    const b = q(el, "header");

    near(box(b).height, barHeight(3, variant, "top"), "bar height");
    for (const r of b.children) for (const s of shown(r)) near(middle(box(s)), middle(band(b, 3, variant, "top", 1)), "centered", 0.51);
  });

  it.each(VARIANTS)("%s: top and bottom bars take their own sizes", (variant) => {
    const el = mount("md", bar("header", 3, variant, "top", region("icons", 3, variant)) + rows() + bar("footer", 1, variant, "bottom", region("icons", 1, variant)));

    near(scrollPadding(el, "top"), barHeight(3, variant, "top"), "top");
    near(scrollPadding(el, "bottom"), barHeight(1, variant, "bottom"), "bottom");
  });
});

// ── grouped bars: rows that stick as one ────────────────────────────────────────────────────────

const ROWS: Record<2 | 3, Control[][]> = {
  2: [["icon", "title", "icons"], ["field"]],
  3: [["icon", "title", "icons"], ["field"], ["segmented"]],
};

describe.each(SCALINGS)("x-toolbar geometry: grouped, scaling %s", (scaling, k) => {
  describe.each(SIZES)("data-size=%s", (size) => {
    describe.each(VARIANTS)("%s", (variant) => {
      describe.each(POSITIONS)("%s", (position) => {
        it.each([2, 3] as const)("%s rows", (n) => {
          const layouts = ROWS[n].map((layout) => (layout.every((kind) => hasSize(kind, size)) ? layout : (["text", "title", "icon"] as Control[])));
          const tag = position === "top" ? "header" : "footer";
          const inner = layouts.map((layout) => `<div class="x-toolbar">${layout.map((kind) => region(kind, size, variant)).join("")}</div>`).join("");
          const html = bar(tag, size, variant, position, inner);
          const el = mount(scaling, position === "top" ? html + rows() : rows() + html);
          const group = q(el, tag);
          const p = params(variant, position);
          const row = rowHeight(size, variant, position);
          const label = `${scaling} size ${size} ${variant} ${position} ${n} rows`;

          near(box(group).height, barHeight(size, variant, position, n) * k, `${label}: group height`);
          near(scrollPadding(el, position), box(group).height, `${label}: scroll padding`);
          if (position === "bottom") near(box(group).bottom, box(el).bottom, `${label}: at the bottom`);

          for (const [i, r] of [...group.querySelectorAll<HTMLElement>(":scope > .x-toolbar")].entries()) {
            const top = box(group).top + (p.start + i * (row + p.gap)) * k;
            near(box(r).top, top, `${label}: row ${i + 1} top`);
            near(box(r).height, row * k, `${label}: row ${i + 1} height`);
            expectRow(r, box(r), layouts[i], k, `${label}: row ${i + 1}`, false, side(size, variant, position, k));
          }
          for (const cap of group.querySelectorAll<HTMLElement>(".x-group")) expectCapsule(cap, size, k, label, p.cap);
        });
      });
    });
  });
});

// ── stacked controls: a tab bar ─────────────────────────────────────────────────────────────────

describe.each(SCALINGS)("x-toolbar geometry: stacked tab bar, scaling %s", (scaling, k) => {
  describe.each([1, 2, 3] as Size[])("data-size=%s", (size) => {
    describe.each(VARIANTS)("%s", (variant) => {
      it.each(POSITIONS)("%s", (position) => {
        const tag = position === "top" ? "header" : "footer";
        const track = segmented(size, variant, true);
        const html = bar(tag, size, variant, position, floats(variant) ? capsule(track) : track);
        const el = mount(scaling, position === "top" ? html + rows() : rows() + html);
        const b = q(el, tag);
        // a stacked track is 52 units tall, 48 in a capsule (no inset, capsule pads 4); a unit is h / 32
        const stacked = (CONTROL[size] * (floats(variant) ? 48 : 52)) / 32;
        const p = tabParams(variant, position);
        const label = `${scaling} size ${size} ${variant} ${position} tab bar`;

        near(box(q(b, ".x-segmented-control")).height, stacked * k, `${label}: track height`);
        near(box(b).height, barHeight(size, variant, position, 1, stacked, p) * k, `${label}: bar height`);
        if (floats(variant)) near(box(q(b, ".x-group")).height, (stacked + 2 * p.cap) * k, `${label}: capsule height`);
        near(scrollPadding(el, position), box(b).height, `${label}: scroll padding`);
      });
    });
  });
});

// ── with a large title ──────────────────────────────────────────────────────────────────────────

const opacity = (el: Element, pseudo?: string) => Number(getComputedStyle(el, pseudo).opacity);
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
describe.each(SCALINGS)("x-toolbar geometry: large title, scaling %s", (scaling, k) => {
  describe.each(SIZES)("data-size=%s", (size) => {
    describe.each(VARIANTS)("%s", (variant) => {
      const layout: Control[] = size < 4 ? ["field"] : ["icon", "title", "icons"];
      const inner = layout.map((kind) => region(kind, size, variant)).join("");

      it("title first: 56px title right above the bar, collapse over the title", async () => {
        const el = mount(scaling, `<h1 class="x-large-title">Settings</h1>${bar("header", size, variant, "top", inner)}${rows()}`);
        const title = q(el, ".x-large-title");
        const b = q(el, "header");
        const label = `${scaling} size ${size} ${variant} title first`;

        near(box(title).height, 56 * k, `${label}: title height`);
        near(box(b).top, box(title).bottom, `${label}: bar right under the title`);
        near(box(b).height, barHeight(size, variant, "top") * k, `${label}: bar height`);
        near(scrollPadding(el, "top"), box(b).height, `${label}: scroll padding`);
        const height = box(title).height;
        const half = await setScroll(el, height / 2);
        near(opacity(title), 1 - half / height, `${label}: half faded`, 0.01);
        // past the title: a fractional height rounds to a whole scroll position
        await setScroll(el, height + 1);
        near(opacity(title), 0, `${label}: gone`, 0.001);
        near(opacity(b, "::before"), 1, `${label}: bar background shown`, 0.001);
      });

      it("bar first: 48px title right under the bar, collapse over the title", async () => {
        const el = mount(scaling, `${bar("header", size, variant, "top", inner)}<h1 class="x-large-title">Inbox</h1>${rows()}`);
        const title = q(el, ".x-large-title");
        const b = q(el, "header");
        const label = `${scaling} size ${size} ${variant} bar first`;

        near(box(b).height, barHeight(size, variant, "top") * k, `${label}: bar height`);
        near(box(title).top, box(b).bottom, `${label}: title right under the bar`);
        near(box(title).height, 48 * k, `${label}: title height`);
        const height = box(title).height;
        const half = await setScroll(el, height / 2);
        near(opacity(title), 1 - half / height, `${label}: half faded`, 0.01);
      });
    });
  });
});

// ── safe areas (a notch / home indicator) ───────────────────────────────────────────────────────
// env(safe-area-inset-*) is 0 outside a phone; the toolbar reads it through --x-safe-top / --x-safe-bottom,
// which these tests set to a notched phone's insets. An inset replaces the edge gap (max), not adds to it: both
// insets here are larger than any gap.

const TOP_INSET = 47;
const BOTTOM_INSET = 34;
// a floating bar (clean, soft) ends above the home indicator's 13px band, inside the inset
const bottomInset = (variant: Variant) => (floats(variant) ? BOTTOM_INSET - 13 : BOTTOM_INSET);

function mountPhone(html: string, scaling = "md"): HTMLElement {
  const el = mount(scaling, html);
  el.style.setProperty("--x-safe-top", `${TOP_INSET}px`);
  el.style.setProperty("--x-safe-bottom", `${BOTTOM_INSET}px`);
  return el;
}

describe.each([["md", 1], ["xl", 1.1]] as const)("x-toolbar geometry: safe areas, scaling %s", (scaling, k) => {
  describe.each([2, 3] as Size[])("data-size=%s", (size) => {
    describe.each(VARIANTS)("%s", (variant) => {
      const inner = region("field", size, variant);

      it("bar first: the top inset replaces the bar's start gap; the title sits right under it", () => {
        const el = mountPhone(`${bar("header", size, variant, "top", inner)}<h1 class="x-large-title">Inbox</h1>${rows()}`, scaling);
        const b = q(el, "header");
        const p = params(variant, "top");
        const label = `${scaling} size ${size} ${variant} bar first`;

        near(box(b).top, box(el).top, `${label}: at the top edge`);
        near(box(b).height, TOP_INSET + (barHeight(size, variant, "top") - p.start) * k, `${label}: bar height`);
        near(box(b.firstElementChild!).top, box(el).top + TOP_INSET, `${label}: controls at the inset`);
        near(scrollPadding(el, "top"), box(b).height, `${label}: scroll padding`);
        near(box(q(el, ".x-large-title")).top, box(b).bottom, `${label}: title right under the bar`);
      });

      it("title first: the title takes the top inset; the bar pins with its controls at the inset and paints over it", async () => {
        const el = mountPhone(`<h1 class="x-large-title">Settings</h1>${bar("header", size, variant, "top", inner)}${rows()}`, scaling);
        const title = q(el, ".x-large-title");
        const b = q(el, "header");
        const label = `${scaling} size ${size} ${variant} title first`;
        const pin = TOP_INSET - params(variant, "top").start * k;

        near(box(title).height, TOP_INSET + 40 * k, `${label}: title height`);
        near(box(b).top, box(title).bottom, `${label}: bar right under the title`);
        near(box(b).height, barHeight(size, variant, "top") * k, `${label}: bar has no inset while expanded`);
        near(scrollPadding(el, "top"), pin + box(b).height, `${label}: scroll padding`);

        // collapsed: the title has scrolled away
        el.scrollTop = box(title).height + 300;
        near(box(b).top, box(el).top + pin, `${label}: pinned with its controls at the inset`);
        if (variant !== "clean") {
          const before = parseFloat(getComputedStyle(b, "::before").top);
          near(before, -pin, `${label}: background reaches over the inset`);
        }
      });

      it("bottom: the bottom inset replaces the bar's end gap (a floating bar's, less the indicator band)", () => {
        const el = mountPhone(`${rows()}${bar("footer", size, variant, "bottom", inner)}`, scaling);
        const b = q(el, "footer");
        const p = params(variant, "bottom");
        const label = `${scaling} size ${size} ${variant} bottom`;

        near(box(b).bottom, box(el).bottom, `${label}: at the bottom edge`);
        near(box(b).height, (barHeight(size, variant, "bottom") - p.end) * k + bottomInset(variant), `${label}: bar height`);
        near(box(b.firstElementChild!).bottom, box(el).bottom - bottomInset(variant) - lift(size, variant, "bottom") * k, `${label}: controls at the inset, lifted`);
        near(scrollPadding(el, "bottom"), box(b).height, `${label}: scroll padding`);
      });

      it.each(POSITIONS)("grouped %s: the group's edge gap takes the inset once", (position) => {
        const tag = position === "top" ? "header" : "footer";
        const inner2 = `<div class="x-toolbar">${region("icons", size, variant)}</div><div class="x-toolbar">${inner}</div>`;
        const html = bar(tag, size, variant, position, inner2);
        const el = mountPhone(position === "top" ? html + rows() : rows() + html, scaling);
        const group = q(el, tag);
        const inset = position === "top" ? TOP_INSET : bottomInset(variant);
        const p = params(variant, position);
        const gap = position === "top" ? p.start : p.end;
        const label = `${scaling} size ${size} ${variant} grouped ${position}`;

        near(box(group).height, inset + (barHeight(size, variant, position, 2) - gap) * k, `${label}: group height`);
        near(scrollPadding(el, position), box(group).height, `${label}: scroll padding`);
      });
    });
  });

  it("a title with no bar takes the top inset", () => {
    const el = mountPhone(`<h1 class="x-large-title">Today</h1>${rows()}`, scaling);

    near(box(q(el, ".x-large-title")).height, TOP_INSET + 40 * k + 8 * k, `${scaling}: title height`);
  });

  // a dialog or sheet: its card sits off the screen edges, so its bars and title take no inset
  it.each(VARIANTS)("%s in a card: no inset", (variant) => {
    const inner = region("field", 2, variant);
    const card = `<div class="x-card x-frame" style="block-size: 400px; overflow: auto">${bar("header", 2, variant, "top", inner)}<h1 class="x-large-title">Inbox</h1>${rows()}${bar("footer", 2, variant, "bottom", inner)}</div>`;
    const el = mountPhone(card, scaling);
    const label = `${scaling} ${variant} in a card`;

    near(box(q(el, "header")).height, barHeight(2, variant, "top") * k, `${label}: top bar height`);
    near(box(q(el, "footer")).height, barHeight(2, variant, "bottom") * k, `${label}: bottom bar height`);
    near(box(q(el, ".x-large-title")).height, 48 * k, `${label}: title height`);
  });
});
