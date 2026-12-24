import { onCleanup } from "../signals";

/** Selects the options of `value`: several for an array, none for null. False when one is missing. */
function selectOptions(select: HTMLSelectElement, value: unknown): boolean {
  if (value == null) {
    select.selectedIndex = -1;
    return false;
  }
  if (!Array.isArray(value)) {
    select.value = String(value);
    return select.selectedIndex > -1;
  }
  const wanted = new Set(value.map(String));
  const missing = new Set(wanted);
  for (const option of select.options) {
    option.selected = wanted.has(option.value);
    missing.delete(option.value);
  }
  return missing.size === 0;
}

// Values whose options aren't all there yet. Made on first use.
let waiting: WeakMap<Node, unknown> | undefined;

/** Call after adding children to `parent`: a select there may wait for an option. */
export function childrenAdded(parent: Node): void {
  if (!waiting) return;
  // An option can also be in an optgroup.
  const select = waiting.has(parent) ? parent : parent.parentNode;
  if (!select || !waiting.has(select)) return;
  if (selectOptions(select as HTMLSelectElement, waiting.get(select)))
    waiting.delete(select);
}

/** Sets a select's value, and again as options are added until all are there. */
export function setSelectValue(select: HTMLSelectElement, value: unknown): void {
  const values = (waiting ??= new WeakMap());
  values.set(select, value);
  const stop = () => {
    values.delete(select);
    select.removeEventListener("change", stop);
  };
  // With several values, some may be selected already: the user's change wins.
  if (Array.isArray(value)) select.addEventListener("change", stop);
  onCleanup(stop);
  childrenAdded(select);
  // For options added in this update by other code. Null has no option to wait for.
  queueMicrotask(() => {
    childrenAdded(select);
    if (values.get(select) == null) values.delete(select);
  });
}
