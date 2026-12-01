// @vitest-environment jsdom
import { emptyAssembly, findAttachCandidates, holePitch_m, placeAssembly, type RobotAssembly, type Vector3 } from "@evo/core";
import type { PlatformServices } from "@evo/platform";
import { describe, expect, it } from "vitest";
import { BUILDER_AUTOSAVE_KEY, mountBuilder } from "../src/builder/app.js";
import { addInstance, newInstance } from "../src/builder/commands.js";
import { dropPlacement, isVerticalHole, snapToHoleLattice } from "../src/builder/drop.js";
import { tourSeenKey } from "../src/help/tour.js";
import type { BuilderViewport } from "../src/builder/viewport.js";

const IN = 0.0254;
const PLATE = "kit.5x15-plate";
/** A 15x30 base plate on its own, 30 mm up. */
const baseOnly = (): RobotAssembly => addInstance({ ...emptyAssembly(), name: "Base only" }, newInstance("base", "kit.15x30-base-plates", { x: 0, y: 0, z: 0.03 }));

describe("snapToHoleLattice", () => {
  it("rounds to the 0.5 in lattice through the nearest hole (hand-worked)", () => {
    // Hole at (0.25, 0.25) in; point (1.1, 0.3) in → 0.85 in east = 1.7 pitches → 2 pitches → x = 1.25 in; y stays 0.25 in.
    const snapped = snapToHoleLattice({ x: 1.1 * IN, y: 0.3 * IN }, [{ x: 0.25 * IN, y: 0.25 * IN, z: 0 }, { x: 9 * IN, y: 9 * IN, z: 0 }]);
    expect(snapped.x / IN).toBeCloseTo(1.25, 9);
    expect(snapped.y / IN).toBeCloseTo(0.25, 9);
  });

  it("uses a lattice through the origin when there are no holes", () => {
    const snapped = snapToHoleLattice({ x: 0.74 * IN, y: -0.26 * IN }, []);
    expect(snapped.x / IN).toBeCloseTo(0.5, 9);
    expect(snapped.y / IN).toBeCloseTo(-0.5, 9);
    expect(holePitch_m).toBeCloseTo(0.5 * IN, 12);
  });
});

describe("dropPlacement", () => {
  it("rests a plate on the base plate with its holes over the base's holes, ready to attach", () => {
    const robot = baseOnly();
    const placement = dropPlacement(robot, PLATE, { x: 0.101, y: 0.052 });
    expect(placement.restingOn).toBe("base");
    const next = addInstance(robot, newInstance("plate-1", PLATE, placement.position_m));
    const placed = placeAssembly(next);
    const base = placed.find((item) => item.instance.id === "base")!;
    const plate = placed.find((item) => item.instance.id === "plate-1")!;
    // Lowest face of the plate on a top face of the base (its floor, between the base's raised flanges).
    const underside = Math.min(...plate.worldBoxes.map((box) => box.min.z));
    expect(base.worldBoxes.some((box) => Math.abs(box.max.z - underside) < 1e-9)).toBe(true);
    // Every vertical plate hole is a whole number of pitches from a base hole.
    const baseHole = [...base.worldHoles.values()].find(isVerticalHole)!.center;
    for (const hole of [...plate.worldHoles.values()].filter(isVerticalHole)) {
      const steps = (hole.center.x - baseHole.x) / holePitch_m;
      expect(Math.abs(steps - Math.round(steps))).toBeLessThan(1e-6);
    }
    expect(findAttachCandidates(next, "plate-1").length).toBeGreaterThan(0);
  });

  it("drops on the floor (z = 0 underside) away from the robot", () => {
    const placement = dropPlacement(baseOnly(), PLATE, { x: 0.8, y: 0.8 });
    expect(placement.restingOn).toBeNull();
    const placed = placeAssembly(addInstance(baseOnly(), newInstance("plate-1", PLATE, placement.position_m))).find((item) => item.instance.id === "plate-1")!;
    expect(Math.min(...placed.worldBoxes.map((box) => box.min.z))).toBeCloseTo(0, 9);
  });
});

/** A stand-in 3D view: every screen point is over `point`. Records the drop marker. */
function fakeViewport(point: Vector3 | null) {
  const markers: (Vector3 | null)[] = [];
  const viewport: BuilderViewport = { update() {}, setDetailed() {}, pointAt: () => point, setDropMarker: (value) => { markers.push(value); }, dispose() {} };
  return { viewport, markers };
}

function memoryStorage(seed: Record<string, string>) {
  const values = new Map(Object.entries(seed));
  const platform: PlatformServices = {
    storage: { read: async (key) => values.get(key) ?? null, write: async (key, value) => { values.set(key, value); }, remove: async (key) => { values.delete(key); } },
    input: { readGamepads: async () => [] },
    files: { open: async () => null, save: async () => {} },
  };
  return platform;
}

/** jsdom has no DragEvent or DataTransfer: build the event the browser would send. */
function dragEvent(type: string, data: Map<string, string>): Event {
  const event = new Event(type, { bubbles: true, cancelable: true });
  Object.defineProperties(event, {
    clientX: { value: 100 },
    clientY: { value: 80 },
    relatedTarget: { value: null },
    dataTransfer: { value: { setData: (format: string, value: string) => data.set(format, value), getData: (format: string) => data.get(format) ?? "", effectAllowed: "", dropEffect: "" } },
  });
  return event;
}

describe("Robot builder drag-and-drop", () => {
  it("dragging a library part onto the 3D view drops it on the nearest hole as one undoable edit", async () => {
    document.body.innerHTML = `<main id="app"></main>`;
    const root = document.querySelector<HTMLElement>("#app")!;
    const { viewport, markers } = fakeViewport({ x: 0.101, y: 0.052, z: 0.031 });
    const handle = await mountBuilder({
      root,
      platform: memoryStorage({ [BUILDER_AUTOSAVE_KEY]: JSON.stringify(baseOnly()), [tourSeenKey("builder")]: "seen" }),
      viewportFactory: async () => viewport,
    });
    const row = root.querySelector<HTMLElement>(`[data-action="add-part"][data-part="${PLATE}"]`)!;
    expect(row.getAttribute("draggable")).toBe("true");
    const data = new Map<string, string>();
    row.dispatchEvent(dragEvent("dragstart", data));
    const view = root.querySelector<HTMLElement>("#b-viewport")!;
    const over = dragEvent("dragover", data);
    view.dispatchEvent(over);
    // Accepting the drop is what lets the browser deliver it.
    expect(over.defaultPrevented).toBe(true);
    const expected = dropPlacement(baseOnly(), PLATE, { x: 0.101, y: 0.052 });
    expect(markers.at(-1)).toEqual(expected.anchor_m);
    view.dispatchEvent(dragEvent("drop", data));
    const added = handle.history.current.instances.find((instance) => instance.partId === PLATE)!;
    expect(added.position_m).toEqual(expected.position_m);
    expect(markers.at(-1)).toBeNull();
    expect(root.querySelector("#b-status")!.textContent).toBe("Selected plate-1.");
    // The dropped part is selected, so the keyboard shortcuts act on it straight away; undo removes it.
    expect(root.querySelector('[data-action="select"][data-id="plate-1"]')!.getAttribute("aria-current")).toBe("true");
    root.querySelector<HTMLElement>("#b-undo")!.click();
    expect(handle.history.current.instances.some((instance) => instance.partId === PLATE)).toBe(false);
  });

  it("does not accept drops without a 3D view; pressing the part still adds it", async () => {
    document.body.innerHTML = `<main id="app"></main>`;
    const root = document.querySelector<HTMLElement>("#app")!;
    const handle = await mountBuilder({ root, platform: memoryStorage({ [BUILDER_AUTOSAVE_KEY]: JSON.stringify(baseOnly()), [tourSeenKey("builder")]: "seen" }) });
    const data = new Map<string, string>();
    const row = root.querySelector<HTMLElement>(`[data-action="add-part"][data-part="${PLATE}"]`)!;
    row.dispatchEvent(dragEvent("dragstart", data));
    const over = dragEvent("dragover", data);
    root.querySelector("#b-viewport")!.dispatchEvent(over);
    expect(over.defaultPrevented).toBe(false);
    row.click();
    expect(handle.history.current.instances.filter((instance) => instance.partId === PLATE)).toHaveLength(1);
  });
});
