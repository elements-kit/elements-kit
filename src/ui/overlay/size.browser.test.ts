import { afterEach, describe, expect, it } from "vitest";

import "../styles/index.css";
import "./index.css";
import "./overlay.css";

// Real Chromium: `--overlay-w/-h` size only the overlay that sets them.
// Layout size (offset*), not the rect: the open animation scales the box.

afterEach(() => {
  document.body.innerHTML = "";
});

function setup() {
  document.body.innerHTML = `
    <dialog class="unset x-overlay" data-sheet style="--overlay-w: 240px; --overlay-h: 160px">
      <div class="unset x-overlay" popover="manual" data-menu>
        <div style="inline-size: 100px; block-size: 40px"></div>
      </div>
    </dialog>`;
  const sheet = document.querySelector<HTMLDialogElement>("[data-sheet]")!;
  const menu = document.querySelector<HTMLElement>("[data-menu]")!;
  sheet.showModal();
  menu.showPopover();
  return { sheet, menu };
}

describe("overlay size", () => {
  it("comes from the overlay's own --overlay-w/-h", () => {
    const { sheet } = setup();
    expect([sheet.offsetWidth, sheet.offsetHeight]).toEqual([240, 160]);
  });

  it("isn't inherited by an overlay inside a sized one", () => {
    const { menu } = setup();
    expect([menu.offsetWidth, menu.offsetHeight]).toEqual([100, 40]);
  });
});
