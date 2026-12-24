import { getOwner, type OwnerNode, untracked } from "../signals";

let setterOwner: OwnerNode | undefined;

/** Runs a property setter untracked. Elements made directly in it get no owner. */
export function inSetter(fn: () => void): void {
  const prev = setterOwner;
  setterOwner = getOwner();
  try {
    untracked(fn);
  } finally {
    setterOwner = prev;
  }
}

/** The owner for an element created now. */
export function elementOwner(): OwnerNode | undefined {
  const owner = getOwner();
  return owner === setterOwner ? undefined : owner;
}
