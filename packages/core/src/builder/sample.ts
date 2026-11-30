import type { Vector3 } from "../physics/types.js";
import { placeAssembly, positionToMate, type AssemblyInstance, type Fastener, type QuarterTurns, type RobotAssembly, type ShaftLink } from "./assembly.js";
import { findPart, holePitch_m, partGeometry, type PartGeometry } from "./library.js";

const BASE = "kit.15x30-base-plates";
const DECK = "kit.5x15-plate";
const MOTOR = "kit.v5-smart-motors";
const WHEEL = "kit.4in-omni-directional-wheels";
const SHAFT = "kit.3in-shafts";
const GEAR = "kit.60t-high-strength-gears";
const STANDOFF = "kit.2in-standoffs";
const ANGLE = "kit.2x2x20-steel-angles";
const PLATE = "extra.license-plate";
const SHORT_SCREW = "kit.no8-32-x-1-4in-star-drive-screws";
const LONG_SCREW = "kit.no8-32-x-3-8in-star-drive-screws";
const NUT = "kit.no8-32-keps-nuts";

/**
 * Builds the sample robot entirely by mating holes, so every fastener and
 * shaft lines up by construction: a 15×30 base plate drive base with four
 * 4 in omni wheels (Subsystem 2), one mechanism motor with a 60T gear
 * (Subsystem 3), a 5×15 deck on 2 in standoffs carrying the Brain and radio,
 * the battery on the base, and license plates on angles cut to 13 holes.
 * This is our own design, not a VEX build guide.
 */
export function sampleRobot(): RobotAssembly {
  const p = holePitch_m;
  const geometry = (partId: string, cut?: number): PartGeometry => partGeometry(findPart(partId)!, cut);
  const instances: AssemblyInstance[] = [];
  const fasteners: Fastener[] = [];
  const shafts: ShaftLink[] = [];
  const add = (instance: AssemblyInstance) => {
    instances.push(instance);
    return instance;
  };
  const world = () => new Map(placeAssembly(draft()).map((item) => [item.instance.id, item]));
  const hole = (instance: string, id: string) => {
    const found = world().get(instance)?.worldHoles.get(id);
    if (found === undefined) throw new Error(`sample: ${instance}:${id} missing`);
    return found;
  };
  const draft = (): RobotAssembly => ({ schemaVersion: 3, documentType: "evo-robot-assembly", id: "sample.drivebase", name: "Sample drive base", kit: "276-7120", ruleset: "v5rc.override.v2.1", mode: "competition", instances: [...instances], fasteners: [...fasteners], shafts: [...shafts], joints: [], mechanisms: [], customParts: [], poses: [] });
  const mate = (id: string, partId: string, partHole: string, rotation: QuarterTurns, target: { instance: string; hole: string }, side: 1 | -1, extra: Partial<AssemblyInstance> = {}) =>
    add({ id, partId, rotation, position_m: positionToMate(geometry(partId, extra.cutToHoles), partHole, rotation, hole(target.instance, target.hole), side), ...extra });
  const screw = (id: string, screwPartId: string, holes: Fastener["holes"], nut?: string) => fasteners.push({ id, screwPartId, holes, nutPartId: nut });

  // Base plate height puts the motor output axle at the 4 in wheel radius above the ground (z = 0).
  const wheel = geometry(WHEEL);
  const radius = (wheel.boxes[0]!.max.z - wheel.boxes[0]!.min.z) / 2;
  const motor = geometry(MOTOR);
  const motorHeight = motor.boxes[0]!.max.z;
  const t = geometry(BASE).holes[0]!.depth_m;
  add({ id: "base", partId: BASE, rotation: [0, 0, 0], position_m: { x: 0, y: 0, z: radius - t - motorHeight / 2 } });

  // Drive motors: right side faces +Y (no turn), left side faces −Y (half turn about Z).
  const driveMotors: [string, number, number, QuarterTurns][] = [
    ["motor-front-right", 2, 10, [0, 0, 0]], ["motor-back-right", 21, 10, [0, 0, 0]],
    ["motor-front-left", 7, 4, [0, 0, 2]], ["motor-back-left", 26, 4, [0, 0, 2]],
  ];
  for (const [id, i, j, rotation] of driveMotors) {
    mate(id, MOTOR, "m0", rotation, { instance: "base", hole: `p${i}-${j}` }, 1, { subsystem: 2 });
    screw(`screw-${id}`, SHORT_SCREW, [{ instance: "base", hole: `p${i}-${j}` }, { instance: id, hole: "m0" }]);
  }
  mate("motor-lift", MOTOR, "m0", [0, 0, 0], { instance: "base", hole: "p8-5" }, 1, { subsystem: 3, label: "Mechanism motor" });
  screw("screw-motor-lift", SHORT_SCREW, [{ instance: "base", hole: "p8-5" }, { instance: "motor-lift", hole: "m0" }]);

  // Wheels and gear on 3 in shafts from each motor output.
  const shaftLength = geometry(SHAFT).boxes[0]!.max.z;
  const insert = p / 2; // shaft reaches half a pitch into the motor socket
  const axle = (motorId: string, wheelId: string, partId: string, outward: 1 | -1, gap: number) => {
    const out = hole(motorId, "out").center;
    const part = geometry(partId);
    const halfWidth = (part.boxes[0]!.max.y - part.boxes[0]!.min.y) / 2;
    add({ id: wheelId, partId, rotation: [0, 0, 0], position_m: { x: out.x, y: out.y + outward * (gap + halfWidth), z: out.z } });
    const shaftId = `shaft-${wheelId}`;
    const start: Vector3 = { x: out.x, y: out.y - outward * insert, z: out.z };
    // A shaft runs along its local +Z; a quarter turn about X points it along +Y (3 turns) or −Y (1 turn).
    add({ id: shaftId, partId: SHAFT, rotation: [outward === 1 ? 3 : 1, 0, 0], position_m: start });
    shafts.push({ id: `axle-${wheelId}`, shaftInstance: shaftId, holes: [{ instance: motorId, hole: "out" }, { instance: wheelId, hole: "hub" }] });
    return shaftLength;
  };
  const W = 15 * p;
  for (const [motorId, side] of [["motor-front-right", 1], ["motor-back-right", 1], ["motor-front-left", -1], ["motor-back-left", -1]] as const) {
    const out = hole(motorId, "out").center;
    // Wheel clears the plate edge (y = 0 or W) by one eighth of an inch.
    const edge = side === 1 ? W - out.y : out.y;
    axle(motorId, `wheel-${motorId.slice(6)}`, WHEEL, side, edge + p / 4);
  }
  axle("motor-lift", "gear-lift", GEAR, 1, p * 0.4);

  // Battery on the base plate.
  mate("battery", "kit.v5-robot-battery-li-ion-1100mah", "m0", [0, 0, 0], { instance: "base", hole: "p15-5" }, 1);
  screw("screw-battery", SHORT_SCREW, [{ instance: "base", hole: "p15-5" }, { instance: "battery", hole: "m0" }]);

  // Deck on two 2 in standoffs, then the Brain and radio on the deck.
  for (const [id, i, j] of [["standoff-1", 5, 5], ["standoff-2", 19, 9]] as const) {
    mate(id, STANDOFF, "bottom", [0, 0, 0], { instance: "base", hole: `p${i}-${j}` }, 1);
    screw(`screw-${id}-bottom`, SHORT_SCREW, [{ instance: "base", hole: `p${i}-${j}` }, { instance: id, hole: "bottom" }]);
  }
  mate("deck", DECK, "p0-0", [0, 0, 0], { instance: "standoff-1", hole: "top" }, 1);
  screw("screw-deck-1", SHORT_SCREW, [{ instance: "deck", hole: "p0-0" }, { instance: "standoff-1", hole: "top" }]);
  screw("screw-deck-2", SHORT_SCREW, [{ instance: "deck", hole: "p14-4" }, { instance: "standoff-2", hole: "top" }]);
  mate("brain", "kit.v5-robot-brain", "m0", [0, 0, 1], { instance: "deck", hole: "p11-0" }, 1);
  screw("screw-brain", SHORT_SCREW, [{ instance: "deck", hole: "p11-0" }, { instance: "brain", hole: "m0" }]);
  mate("radio", "kit.v5-robot-radio", "m0", [0, 0, 1], { instance: "deck", hole: "p13-0" }, 1);
  screw("screw-radio", SHORT_SCREW, [{ instance: "deck", hole: "p13-0" }, { instance: "radio", hole: "m0" }]);

  // License plate angles, cut to 13 holes so they fit between the base plate lips.
  mate("angle-front", ANGLE, "w12-0", [0, 0, 3], { instance: "base", hole: "p0-1" }, 1, { cutToHoles: 13 });
  screw("screw-angle-front-1", LONG_SCREW, [{ instance: "base", hole: "p0-1" }, { instance: "angle-front", hole: "w12-0" }], NUT);
  screw("screw-angle-front-2", LONG_SCREW, [{ instance: "base", hole: "p0-13" }, { instance: "angle-front", hole: "w0-0" }], NUT);
  mate("angle-back", ANGLE, "w0-0", [0, 0, 1], { instance: "base", hole: "p29-1" }, 1, { cutToHoles: 13 });
  screw("screw-angle-back-1", LONG_SCREW, [{ instance: "base", hole: "p29-1" }, { instance: "angle-back", hole: "w0-0" }], NUT);
  screw("screw-angle-back-2", LONG_SCREW, [{ instance: "base", hole: "p29-13" }, { instance: "angle-back", hole: "w12-0" }], NUT);
  mate("plate-front", PLATE, "m0", [0, 0, 1], { instance: "angle-front", hole: "a11-0" }, -1);
  screw("screw-plate-front-1", LONG_SCREW, [{ instance: "plate-front", hole: "m0" }, { instance: "angle-front", hole: "a11-0" }], NUT);
  screw("screw-plate-front-2", LONG_SCREW, [{ instance: "plate-front", hole: "m1" }, { instance: "angle-front", hole: "a4-0" }], NUT);
  mate("plate-back", PLATE, "m0", [0, 0, 1], { instance: "angle-back", hole: "a4-0" }, -1);
  screw("screw-plate-back-1", LONG_SCREW, [{ instance: "plate-back", hole: "m0" }, { instance: "angle-back", hole: "a4-0" }], NUT);
  screw("screw-plate-back-2", LONG_SCREW, [{ instance: "plate-back", hole: "m1" }, { instance: "angle-back", hole: "a11-0" }], NUT);

  const gear = instances.find((instance) => instance.id === "gear-lift")!;
  return {
    ...draft(),
    poses: [{ id: "gear-turned", name: "Mechanism gear turned a quarter", overrides: [{ instance: gear.id, position_m: gear.position_m, rotation: [0, 1, 0] }] }],
  };
}
