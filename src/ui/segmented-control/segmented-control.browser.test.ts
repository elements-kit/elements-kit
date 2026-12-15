import { afterEach, describe, expect, it } from "vitest";

import "../styles/index.css";
import "../styles/palette/gray.css";
import "../styles/neutral/gray.css";
import "../styles/palette/mint.css";
import "../styles/accent/mint.css";
import "./segmented-control.css";

// Real Chromium: icon/label layout is geometry.

document.documentElement.dataset.neutral = "gray";
document.documentElement.dataset.accent = "mint";

let host: HTMLElement | undefined;

afterEach(() => {
  host?.remove();
  host = undefined;
});

function mount(attrs: string, labels = ["List", "Grid"]): HTMLElement {
  host = document.createElement("div");
  const segments = labels
    .map(
      (label, i) =>
        `<label><input type="radio" name="view" ${i === 0 ? "checked" : ""} /><svg width="1.25em" height="1.25em"></svg><span>${label}</span></label>`,
    )
    .join("");
  host.innerHTML = `<div class="unset x-segmented-control" ${attrs} role="radiogroup" aria-label="View">${segments}</div>`;
  document.body.append(host);
  return host.querySelector(".x-segmented-control")!;
}

const box = (el: Element) => el.getBoundingClientRect();
const middle = (a: number, b: number) => (a + b) / 2;
const separator = (control: Element) =>
  getComputedStyle(control.querySelectorAll("label")[1], "::after").content;

describe("x-segmented-control icons", () => {
  it("puts the icon before the label on one row, at the size's height", () => {
    const control = mount(`data-size="2"`);
    const icon = box(control.querySelector("svg")!);
    const label = box(control.querySelector("span")!);

    expect(box(control).height).toBe(32);
    expect(icon.right).toBeLessThanOrEqual(label.left);
    expect(Math.abs(middle(icon.top, icon.bottom) - middle(label.top, label.bottom))).toBeLessThanOrEqual(1);
  });
});

describe("x-segmented-control data-separators", () => {
  it("draws separators by default and removes them with none", () => {
    expect(separator(mount(`data-size="2"`))).not.toBe("none");
    expect(separator(mount(`data-size="2" data-separators="none"`))).toBe("none");
  });
});

describe("x-segmented-control data-layout=stacked", () => {
  it("puts the icon over the label inside an inset highlight, at size 2", () => {
    const control = mount(`data-size="2" data-layout="stacked"`);
    const segment = control.querySelector("label")!;
    const inset = parseFloat(getComputedStyle(segment).borderTopWidth);
    const highlight = { top: box(segment).top + inset, bottom: box(segment).bottom - inset };
    const icon = box(segment.querySelector("svg")!);
    const label = box(segment.querySelector("span")!);
    const labelStyle = getComputedStyle(segment.querySelector("span")!);

    // 52px: a 48px highlight 2px inside the track, a 24px icon box overlapping a --font-size-0 caption's 12px line by 1.5
    expect(box(control).height).toBe(52);
    expect(inset).toBe(2);
    expect(getComputedStyle(control, "::after").top).toBe("2px");
    expect(icon.width).toBe(24);
    expect(label.top - icon.bottom).toBe(-1.5);
    expect(labelStyle.fontSize).toBe("10px");
    expect(labelStyle.lineHeight).toBe("12px");
    expect(labelStyle.fontWeight).toBe("500");
    // centered across; 1.5 higher than centered down
    expect(highlight.bottom - label.bottom - (icon.top - highlight.top)).toBeCloseTo(1.5, 1);
    expect(Math.abs(middle(icon.left, icon.right) - middle(label.left, label.right))).toBeLessThanOrEqual(1);
  });

  it.each([
    ["1", 39, 18, "10px"],
    ["2", 52, 24, "10px"],
    ["3", 65, 30, "12px"],
  ])("size %s: %ipx tall with a %spx icon and a %s label", (size, height, iconSize, labelSize) => {
    const control = mount(`data-size="${size}" data-layout="stacked"`);

    expect(box(control).height).toBe(height);
    expect(box(control.querySelector("svg")!).width).toBe(iconSize);
    expect(getComputedStyle(control.querySelector("span")!).fontSize).toBe(labelSize);
  });

  it("has no separators", () => {
    expect(separator(mount(`data-size="2" data-layout="stacked"`))).toBe("none");
  });

  it("fits its container: equal-width segments, long labels truncate", () => {
    const control = mount(`data-size="2" data-layout="stacked" style="width: 160px"`, ["Home", "Notifications"]);
    const [first, second] = control.querySelectorAll("label");
    const long = second.querySelector("span")!;

    expect(box(control).width).toBe(160);
    expect(box(first).width).toBeCloseTo(box(second).width, 0);
    expect(long.scrollWidth).toBeGreaterThan(long.clientWidth);
  });
});

describe("x-segmented-control data-orientation=vertical", () => {
  const labels = ["List", "Grid", "Board"];
  const check = (control: Element, i: number) => {
    control.querySelectorAll("input")[i]!.checked = true;
  };

  it("stacks the segments in one column, each the size's height and the control's width", () => {
    const control = mount(`data-size="2" data-orientation="vertical"`, labels);
    const segments = [...control.querySelectorAll("label")].map(box);

    expect(box(control).height).toBe(3 * 32);
    for (const [i, segment] of segments.entries()) {
      expect(segment.height).toBe(32);
      expect(segment.left).toBe(box(control).left);
      expect(segment.width).toBe(box(control).width);
      if (i) expect(segment.top).toBe(segments[i - 1]!.bottom);
    }
  });

  it("slides the indicator down to the checked segment, inset like across", () => {
    const control = mount(`data-size="2" data-orientation="vertical"`, labels);
    check(control, 2);
    const slider = getComputedStyle(control, "::after");
    const third = box(control.querySelectorAll("label")[2]!);

    expect(parseFloat(slider.top)).toBe(third.top - box(control).top + 1);
    expect(parseFloat(slider.bottom)).toBe(1);
    expect([slider.left, slider.right]).toEqual(["1px", "1px"]);
  });

  it("draws the separators across, between rows", () => {
    const control = mount(`data-size="2" data-orientation="vertical"`, labels);
    const hairline = getComputedStyle(control.querySelectorAll("label")[1]!, "::after");

    expect(hairline.height).toBe("1px");
    expect(parseFloat(hairline.width)).toBeCloseTo(box(control).width - 2, 1);
  });

  it("rounds the first segment's top corners and the last's bottom ones", () => {
    const control = mount(`data-size="2" data-orientation="vertical" data-radius="large"`, labels);
    const [first, , last] = [...control.querySelectorAll("label")].map((l) => getComputedStyle(l));

    expect(first!.borderTopLeftRadius).not.toBe("0px");
    expect(first!.borderTopRightRadius).not.toBe("0px");
    expect([first!.borderBottomLeftRadius, first!.borderBottomRightRadius]).toEqual(["0px", "0px"]);
    expect([last!.borderTopLeftRadius, last!.borderTopRightRadius]).toEqual(["0px", "0px"]);
    expect(last!.borderBottomRightRadius).not.toBe("0px");
  });

  it("stacked: each row a stacked segment's height", () => {
    const control = mount(`data-size="2" data-layout="stacked" data-orientation="vertical"`, labels);

    expect(box(control).height).toBe(3 * 52);
    for (const segment of control.querySelectorAll("label")) expect(box(segment).height).toBe(52);
  });
});

describe("x-segmented-control state", () => {
  it("colors the checked segment and hides the slider without a selection", () => {
    const control = mount(`data-size="2"`);
    const [first, second] = control.querySelectorAll("label");

    expect(getComputedStyle(first).color).not.toBe(getComputedStyle(second).color);
    expect(getComputedStyle(control, "::after").display).not.toBe("none");

    first.querySelector("input")!.checked = false;
    expect(getComputedStyle(control, "::after").display).toBe("none");
  });

  it("mutes the slider when the checked segment is disabled", () => {
    const control = mount(`data-size="2"`);
    const enabled = getComputedStyle(control, "::after").boxShadow;
    control.querySelector("input")!.disabled = true;

    expect(enabled).not.toBe("none");
    expect(getComputedStyle(control, "::after").boxShadow).toBe("none");
  });
});
