import { afterEach, describe, expect, it } from "vitest";

import "../styles/index.css";
import "../styles/palette/gray.css";
import "../styles/neutral/gray.css";
import "../button/button.css";
import "../text-input/text-input.css";
import "./group.css";

// Real Chromium: seam side + flattened corners per group direction.

document.documentElement.dataset.neutral = "gray";

let host: HTMLElement | undefined;

afterEach(() => {
  host?.remove();
  host = undefined;
});

const btn = (label: string, dir = "") =>
  `<button class="unset x-button" data-variant="outline" data-size="2"${dir ? ` dir="${dir}"` : ""}>${label}</button>`;

/** Mounts `html` under a host with `dir`, returns the group's children. */
function mount(hostDir: "ltr" | "rtl", html: string): HTMLElement[] {
  host = document.createElement("div");
  host.dir = hostDir;
  host.innerHTML = html;
  document.body.append(host);
  return [...host.querySelector(".x-group")!.children] as HTMLElement[];
}

const radii = (el: Element) => {
  const s = getComputedStyle(el);
  return {
    tl: parseFloat(s.borderTopLeftRadius),
    tr: parseFloat(s.borderTopRightRadius),
    bl: parseFloat(s.borderBottomLeftRadius),
    br: parseFloat(s.borderBottomRightRadius),
  };
};

/** Asserts the first child is visually leftmost (LTR) or rightmost (RTL) with outer corners kept. */
function expectJoined(kids: HTMLElement[], visual: "ltr" | "rtl") {
  const [first, mid, last] = kids;
  const r1 = first.getBoundingClientRect();
  const r2 = mid.getBoundingClientRect();
  const r3 = last.getBoundingClientRect();

  // 1px borders overlap: neighbours share an edge pixel
  if (visual === "ltr") {
    expect(Math.round(r2.left)).toBe(Math.round(r1.right) - 1);
    expect(Math.round(r3.left)).toBe(Math.round(r2.right) - 1);
  } else {
    expect(Math.round(r2.right)).toBe(Math.round(r1.left) + 1);
    expect(Math.round(r3.right)).toBe(Math.round(r2.left) + 1);
  }

  const outerFirst = visual === "ltr" ? "tl" : "tr";
  const innerFirst = visual === "ltr" ? "tr" : "tl";
  expect(radii(first)[outerFirst]).toBeGreaterThan(0);
  expect(radii(first)[innerFirst]).toBe(0);
  expect(radii(mid)).toEqual({ tl: 0, tr: 0, bl: 0, br: 0 });
  expect(radii(last)[innerFirst === "tr" ? "tl" : "tr"]).toBe(0);
  expect(radii(last)[outerFirst === "tl" ? "tr" : "tl"]).toBeGreaterThan(0);
}

const group = (inner: string, dir = "") =>
  `<div class="x-group"${dir ? ` dir="${dir}"` : ""}>${inner}</div>`;

describe("x-group direction", () => {
  it("joins left-to-right in an LTR page", () => {
    expectJoined(mount("ltr", group(btn("A") + btn("B") + btn("C"))), "ltr");
  });

  it("joins right-to-left in an RTL page", () => {
    expectJoined(mount("rtl", group(btn("A") + btn("B") + btn("C"))), "rtl");
  });

  it("keeps RTL seams when children carry dir=ltr or dir=auto", () => {
    const kids = mount("rtl", group(btn("A", "ltr") + btn("B", "auto") + btn("C", "ltr")));
    expectJoined(kids, "rtl");
  });

  it("treats a dir=ltr group inside an RTL page as LTR", () => {
    expectJoined(mount("rtl", group(btn("A") + btn("B") + btn("C"), "ltr")), "ltr");
  });

  it("treats a dir=rtl group inside an LTR page as RTL", () => {
    expectJoined(mount("ltr", group(btn("A") + btn("B") + btn("C"), "rtl")), "rtl");
  });

  it("leaves material children unjoined in an RTL page", () => {
    const [a, b] = mount(
      "rtl",
      `<div class="x-group" data-variant="material">${btn("A")}${btn("B")}</div>`,
    );
    for (const el of [a, b]) {
      const s = getComputedStyle(el);
      expect(s.marginLeft).toBe("0px");
      expect(s.marginRight).toBe("0px");
      expect(Object.values(radii(el)).every((r) => r > 0)).toBe(true);
    }
  });

  it("follows the nearest dir ancestor (LTR wrapper inside an RTL page)", () => {
    const kids = mount(
      "rtl",
      `<div dir="ltr">${group(btn("A") + btn("B") + btn("C"))}</div>`,
    );
    expectJoined(kids, "ltr");
  });
});

describe("x-group data-orientation=vertical", () => {
  const vertical = (attrs = "") =>
    `<div class="x-group" data-orientation="vertical" ${attrs}>${btn("One")}${btn("Two")}${btn("Three")}</div>`;

  it.each(["ltr", "rtl"] as const)("joins top to bottom, the same in %s", (dir) => {
    const [first, mid, last] = mount(dir, vertical());
    const [r1, r2, r3] = [first!, mid!, last!].map((el) => el.getBoundingClientRect());

    // 1px borders overlap: neighbours share an edge pixel; one column, one width
    expect(Math.round(r2!.top)).toBe(Math.round(r1!.bottom) - 1);
    expect(Math.round(r3!.top)).toBe(Math.round(r2!.bottom) - 1);
    expect([r2!.left, r3!.left]).toEqual([r1!.left, r1!.left]);
    expect([r2!.width, r3!.width]).toEqual([r1!.width, r1!.width]);

    // outer corners kept: the first's top, the last's bottom
    expect(radii(first!).tl).toBeGreaterThan(0);
    expect(radii(first!).tr).toBeGreaterThan(0);
    expect([radii(first!).bl, radii(first!).br]).toEqual([0, 0]);
    expect(radii(mid!)).toEqual({ tl: 0, tr: 0, bl: 0, br: 0 });
    expect([radii(last!).tl, radii(last!).tr]).toEqual([0, 0]);
    expect(radii(last!).bl).toBeGreaterThan(0);
    expect(radii(last!).br).toBeGreaterThan(0);
  });

  it("gives up the bottom seam pixel, not a side one", () => {
    const [first] = mount("ltr", vertical());

    expect(getComputedStyle(first!).clipPath).toMatch(/^inset\(-\S+ -\S+ 1px( -\S+)?\)$/);
  });

  it("material: a capsule of stacked, unjoined controls, one width", () => {
    const [first, second] = mount("ltr", vertical(`data-variant="material"`));

    expect(second!.getBoundingClientRect().top).toBe(first!.getBoundingClientRect().bottom);
    expect(second!.getBoundingClientRect().left).toBe(first!.getBoundingClientRect().left);
    expect(second!.getBoundingClientRect().width).toBe(first!.getBoundingClientRect().width);
    expect(radii(first!).bl).toBeGreaterThan(0);
  });

  it("material, stacked-icon: the first highlight as far from the top as from the sides, items 8 apart", () => {
    const link = (label: string) =>
      `<a class="unset x-button" data-layout="stacked-icon" data-size="2" data-variant="borderless" href="#"><svg viewBox="0 0 24 24"></svg><span>${label}</span></a>`;
    mount("ltr", `<div class="x-group" data-orientation="vertical" data-variant="material">${link("Home")}${link("Library")}</div>`);
    const capsule = host!.querySelector(".x-group")!.getBoundingClientRect();
    const highlight = host!.querySelector("svg")!.getBoundingClientRect();
    const [first, last] = [...host!.querySelectorAll("a")].map((a) => a.getBoundingClientRect());

    expect(highlight.top - capsule.top).toBe(14);
    expect(highlight.left - capsule.left).toBe(14);
    expect(last!.top - first!.bottom).toBe(8);
    expect(capsule.bottom - last!.bottom).toBe(14);
  });
});
