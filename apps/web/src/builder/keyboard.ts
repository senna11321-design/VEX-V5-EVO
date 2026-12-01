import type { Axis } from "./commands.js";

/** What a builder shortcut does to the selected part. */
export type KeyCommand =
  | { readonly kind: "move"; readonly axis: Axis; readonly sign: 1 | -1; readonly coarse: boolean }
  | { readonly kind: "rotate"; readonly index: 0 | 1 | 2 }
  | { readonly kind: "attach" }
  | { readonly kind: "delete" };

/**
 * Builder shortcuts for the selected part: arrows move in X/Y, Page Up/Down in
 * Z (Shift for a 0.5 in step), R rotates about Z (Shift+R about X, Alt+R about
 * Y), F opens attach, Delete removes. Null for any other key.
 */
export function keyCommand(event: Pick<KeyboardEvent, "key" | "shiftKey" | "altKey">): KeyCommand | null {
  const coarse = event.shiftKey;
  const move = (axis: Axis, sign: 1 | -1): KeyCommand => ({ kind: "move", axis, sign, coarse });
  switch (event.key) {
    case "ArrowLeft": return move("x", -1);
    case "ArrowRight": return move("x", 1);
    case "ArrowUp": return move("y", 1);
    case "ArrowDown": return move("y", -1);
    case "PageUp": return move("z", 1);
    case "PageDown": return move("z", -1);
    case "r": case "R": return { kind: "rotate", index: event.altKey ? 1 : event.shiftKey ? 0 : 2 };
    case "f": case "F": return { kind: "attach" };
    case "Delete": return { kind: "delete" };
    default: return null;
  }
}

/** True when keys typed here are text, not shortcuts. */
export function isTyping(target: EventTarget | null): boolean {
  return target instanceof HTMLInputElement || target instanceof HTMLSelectElement || target instanceof HTMLTextAreaElement || (target instanceof HTMLElement && target.isContentEditable);
}
