import { overrideGame, type Alliance, type CupState, type FieldState, type HalfColor, type Nesting, type PinState, type QuadrantId } from "./override.js";

/**
 * Field zones and the starting layout in field coordinates (metres; origin
 * at the bottom-left inside corner seen from the audience, +y away from the
 * audience; data/games/override-v2.1.json).
 */

const field = overrideGame.field;
const S = field.insideSize_m;
const centre = field.midfield.vertices[0]!.y_m; // the diamond is centred on (70.20 in, 70.20 in)
// Diamond half-diagonal of the tape centreline (L1 radius), from the vertex at (46.66, 70.20) in.
const diamondL1 = centre - field.midfield.vertices[0]!.x_m;

/**
 * Midfield volume: inside the inner edges of the diamond tape (glossary "Midfield").
 *
 * APPROXIMATION:
 * - Description: the tape width (0.76 in) is derived from Appendix A's
 *   34.05 in outer side length, not printed on the drawing.
 * - Reason: TapeLineSpecs.png gives no width for the Midfield tape.
 * - Impact: the Midfield boundary may be off by a few hundredths of an inch (SC6).
 */
export function inMidfield(x_m: number, y_m: number): boolean {
  // A tape of width w offset perpendicular to a 45° edge shrinks the L1 radius by (w/2)·√2.
  const inner = diamondL1 - (field.midfield.tapeWidth_m / 2) * Math.SQRT2;
  return Math.abs(x_m - centre) + Math.abs(y_m - centre) < inner;
}

/** Side of the Autonomous Line (centreline x + y = field size; band 2.50 in wide). */
export function autonomousSide(x_m: number, y_m: number): Alliance | "line" {
  const d = (x_m + y_m - S) / Math.SQRT2;
  const half = field.autonomousLine.widthOverall_m / 2;
  return d < -half ? "red" : d > half ? "blue" : "line";
}

/** Quadrant by the two field diagonals (Figure Q-1); null inside the Midfield. */
export function quadrantAt(x_m: number, y_m: number): QuadrantId | null {
  if (inMidfield(x_m, y_m)) return null;
  const aboveMain = y_m - x_m > 0;
  const beyondAnti = x_m + y_m - S > 0;
  if (aboveMain && !beyondAnti) return "red1";
  if (!aboveMain && !beyondAnti) return "red2";
  if (!aboveMain && beyondAnti) return "blue1";
  return "blue2";
}

const colours = (text: string): [HalfColor, HalfColor] => text.split("/") as [HalfColor, HalfColor];

/**
 * The Head-to-Head starting field as scoring state. Pin half 0 is the lower
 * half and Cup half 1 the upper half at the start. An upright Pin standing in
 * a Cup has its lower half in the Cup's upper half; Pins in Goals have their
 * lower half in the Goal. Toggles start neutral (yellow up; ToggleOrientation).
 */
export function startingFieldState(): FieldState & { readonly positions: ReadonlyMap<string, { readonly x_m: number; readonly y_m: number }> } {
  const pins: PinState[] = [];
  const cups: CupState[] = [];
  const nestings: Nesting[] = [];
  const positions = new Map<string, { x_m: number; y_m: number }>();
  for (const object of overrideGame.startingLayout.objects) {
    positions.set(object.id, { x_m: object.x_m, y_m: object.y_m });
    if (object.type === "cup") {
      cups.push({ id: object.id, opaqueHalf: object.up === "opaque" ? 1 : 0 });
      continue;
    }
    const pin = object as typeof object & { halves: string; orientation: string; in?: string };
    let halves = colours(pin.halves);
    // "upright-red-up": the named colour is the upper half (half 1).
    const up = /^upright-(red|blue)-up$/.exec(pin.orientation)?.[1] as HalfColor | undefined;
    if (up !== undefined) halves = halves[1] === up ? halves : [halves[1], halves[0]];
    pins.push({ id: pin.id, halves });
    if (pin.in !== undefined) {
      nestings.push({ pin: pin.id, half: 0, container: pin.in.startsWith("goal.") ? { goal: pin.in } : { cup: pin.in, half: 1 } });
    }
  }
  return { pins, cups, nestings, toggles: { red1: "neutral", red2: "neutral", blue1: "neutral", blue2: "neutral" }, robots: [], positions };
}
