import {
  effect,
  isReactive,
  type MaybeReactive,
  onCleanup,
  reactive,
  resolve,
  signal,
  untracked,
} from "@/signals/index.ts";
import { scope } from "@/signals/scope";
import { on } from "@/utilities/event-listener.ts";
import { createMutationObserver } from "@/utilities/mutation-observer.ts";
import { type IDirection, type Origin, type ReadonlyBox, RegionBox } from "./box.ts";
import {
  createElementRect,
  type ElementRect,
} from "@/utilities/element-rect.ts";
import type { MaybeReactiveProps } from "@/jsx-runtime/infer.ts";
import type { Align } from "./area.ts";

/** A popover or dialog is shown while open; any other element always is. */
function isOpen(el: HTMLElement): boolean {
  if (el.hasAttribute("open")) return true;
  try {
    if (el.matches(":popover-open")) return true;
  } catch {
    // no Popover API: nothing is a popover
  }
  return !el.hasAttribute("popover") && !(el instanceof HTMLDialogElement);
}

export const AUTO = NaN;
class PartialBox implements Partial<ReadonlyBox> {
  @reactive() x: number | undefined;
  @reactive() y: number | undefined;
  @reactive() w: number | undefined;
  @reactive() h: number | undefined;

  constructor(
    x: number | undefined = undefined,
    y: number | undefined = undefined,
    w: number | undefined = undefined,
    h: number | undefined = undefined,
  ) {
    this.x = x;
    this.y = y;
    this.w = w;
    this.h = h;
  }
}

/** Where the box is: `x` and `y` can be a computed. */
interface Transform extends MaybeReactiveProps<{ x?: number; y?: number }> {
  w?: number;
  h?: number;
}

class TransformableBox extends RegionBox {
  readonly transform: Transform;
  readonly displacement: Displacement;

  constructor(transform: Transform = new PartialBox()) {
    super();
    this.transform = transform;
    this.displacement = new Displacement(this);
  }

  get x(): number {
    return (resolve(this.transform.x) ?? 0) + (this.displacement.x ?? 0);
  }
  set x(value: MaybeReactive<number>) {
    this.transform.x = value;
  }
  get y(): number {
    return (resolve(this.transform.y) ?? 0) + (this.displacement.y ?? 0);
  }
  set y(value: MaybeReactive<number>) {
    this.transform.y = value;
  }

  get w(): number {
    return (this.transform.w ?? 0) + (this.displacement.w ?? 0);
  }
  set w(value: number) {
    this.transform.w = value;
  }

  get h(): number {
    return (this.transform.h ?? 0) + (this.displacement.h ?? 0);
  }
  set h(value: number) {
    this.transform.h = value;
  }
}

class Displacement extends PartialBox {
  readonly box: TransformableBox;

  constructor(box: TransformableBox) {
    super();
    this.box = box;
  }

  apply() {
    const t = this.box.transform;
    // Read-then-write: untracked, so an effect calling it doesn't re-run.
    untracked(() => {
      for (const side of ["x", "y", "w", "h"] as const) {
        const by = this[side];
        if (by !== undefined) t[side] = (resolve(t[side]) ?? 0) + by;
      }
    });
    this.clear();
  }

  clear() {
    this.x = undefined;
    this.y = undefined;
    this.w = undefined;
    this.h = undefined;
  }
}

/** An align as a percentage of the box. */
const percent = (a: Align | undefined) => `${(a ?? 0) * 100}%`;

export class OverlayBox extends TransformableBox implements IDirection {
  readonly element: HTMLElement;
  readonly #rect: ElementRect;
  readonly #open: ReturnType<typeof signal<boolean>>;
  // Neutral: the channels place the top-left corner, so no shift.
  readonly #origin = signal<MaybeReactive<Origin>>({});

  constructor(element: HTMLElement) {
    super();
    this.element = element;
    this.#rect = createElementRect(element);
    this.#open = signal(isOpen(element));

    element.style.setProperty("top", "0");
    element.style.setProperty("left", "0");
    // `--_ox/--_oy` are percentages of this box, so the shift needs no
    // measurement. Subtracted: the channels place the top-left corner.
    // `--dx/--dy` is the offset from the placed spot: a drag writes it inline;
    // at rest it's unset, so CSS uses it for the enter/exit slide.
    element.style.setProperty(
      "translate",
      "calc(var(--x, 0px) + var(--dx, 0px) - var(--_ox, 0%)) " +
        "calc(var(--y, 0px) + var(--dy, 0px) - var(--_oy, 0%))",
    );

    // Project the reactive base into its CSS channels — needs `effect`, or
    // the scope body runs once and never re-projects on a baseX change.
    const [, stop] = scope(() => {
      effect(() => this.#move());
      effect(() => {
        this.#project("width", this.transform.w, this.displacement.w);
      });
      effect(() => {
        this.#project("height", this.transform.h, this.displacement.h);
      });
      effect(() => {
        this.#project("--dx", this.displacement.x);
      });
      effect(() => {
        this.#project("--dy", this.displacement.y);
      });

      // Set before the first style of an opening box, so it's placed there
      // rather than gliding in from where it was. `beforetoggle` for popovers;
      // a dialog's `open` attribute (a microtask, still before render) for
      // browsers that fire no toggle events on dialogs.
      // Untracked: an effect that opens it doesn't re-run when it moves.
      const toggle = (open: boolean) =>
        untracked(() => {
          this.#open(open);
          // Written now: the effect above may only run once it's shown.
          this.#move();
        });
      on(element, "beforetoggle", (event) =>
        toggle((event as ToggleEvent).newState === "open"),
      );
      if (element instanceof HTMLDialogElement)
        createMutationObserver(
          element,
          { attributes: true, attributeFilter: ["open"] },
          () => toggle(isOpen(element)),
        );
    });
    let disposed = false;
    this.dispose = () => {
      if (disposed) return;
      disposed = true;
      stop();
      this.#rect[Symbol.dispose]();
    };
    // Its effects and resize observer live in a scope of their own, which the
    // creator's teardown can't reach: tie them to it here. Outside any scope
    // (a page-lifetime overlay) this does nothing, and `dispose` stays manual.
    onCleanup(this.dispose);
  }

  /** Whether the element is shown — reactive. A closed popover or dialog
   * doesn't read the computeds it was set to, so nothing is measured. Create
   * the box before it opens: its `beforetoggle` is what it listens to. */
  get open(): boolean {
    return this.#open();
  }

  /** The box point that lands on (x, y), and the scale's origin. */
  get origin(): Origin {
    return resolve(this.#origin());
  }
  set origin(value: MaybeReactive<Origin>) {
    this.#origin(value);
    if (!isReactive(value)) this.#pivot(value);
  }
  #pivot({ x, y }: Origin): void {
    // Percentages of this box: the shift needs no measurement.
    this.element.style.setProperty("--_ox", percent(x));
    this.element.style.setProperty("--_oy", percent(y));
    this.element.style.transformOrigin = `${percent(x)} ${percent(y)}`;
  }

  /** Write its place. A computed is read only while open. */
  #move(): void {
    const { x, y } = this.transform;
    const origin = this.#origin();
    const read = (value: unknown) => !isReactive(value) || this.open;
    if (isReactive(origin) && this.open) this.#pivot(origin());
    if (read(x)) this.#project("--x", resolve(x));
    if (read(y)) this.#project("--y", resolve(y));
  }

  /** What this box last wrote, per property: AUTO removes a value only while
   * it's still the box's, so an inline `width`/`height` you wrote survives. */
  readonly #written = new Map<string, string>();

  /** Write a channel or size property, or remove it when the axis is AUTO
   * (NaN) so the element falls back to its own sizing. */
  #project(name: string, ...value: (number | undefined)[]): void {
    const style = this.element.style;
    if (value.every((v) => v === undefined || Number.isNaN(v))) {
      const mine = this.#written.get(name);
      this.#written.delete(name);
      if (mine !== undefined && style.getPropertyValue(name) === mine) style.removeProperty(name);
      return;
    }
    const sum = value.reduce<number>((a, b) => a + (b ?? 0), 0);
    style.setProperty(name, `${sum}px`);
    this.#written.set(name, style.getPropertyValue(name));
  }

  get w(): number {
    return this.#rect.width();
  }
  set w(value: number) {
    this.transform.w = value;
  }

  get h(): number {
    return this.#rect.height();
  }
  set h(value: number) {
    this.transform.h = value;
  }

  get x(): number {
    return this.#rect.x();
  }
  set x(value: MaybeReactive<number>) {
    super.x = value;
  }

  get y(): number {
    return this.#rect.y();
  }
  set y(value: MaybeReactive<number>) {
    super.y = value;
  }

  /** The element's computed direction, read at call time. */
  get direction(): "ltr" | "rtl" {
    return getComputedStyle(this.element).direction === "rtl" ? "rtl" : "ltr";
  }

  dispose: () => void;
  [Symbol.dispose]() {
    this.dispose();
  }
}
