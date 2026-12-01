import { describe, expect, it } from "vitest";
import golden from "./golden/determinism-replay.json";
import { datan, datan2, dcos, dsin, hashPoses, wrapAngle } from "../src/index.js";
import { PINS, play, recording } from "./determinism-scenario.js";

// packages/core is typechecked without Node or DOM types; the test runs in Node and only needs these.
declare const process: { readonly platform: string; readonly arch: string; readonly env: Readonly<Record<string, string | undefined>> };
declare const console: { log(...values: unknown[]): void };

/**
 * Cross-OS determinism (Step 1): the same start and the same input recording
 * must give the same quantised state hash on Ubuntu, Windows and macOS. CI
 * runs this file as its own step on every OS (.github/workflows/ci.yml).
 *
 * If a deliberate physics change moves the hash, rerun this file locally with
 * UPDATE_DETERMINISM_GOLDEN=1 to print the new values, paste them into
 * test/golden/determinism-replay.json, and say why in the pull request. A hash
 * that differs between OS (not between commits) is a real bug: do not update
 * the golden to make one OS pass.
 */

/** Bit patterns of dsin, dcos and datan2 over a fixed spread of inputs, FNV-1a 64 (same on every CPU). */
function mathFingerprint(): string {
  let seed = 12345;
  const next = () => {
    seed = (Math.imul(seed, 1103515245) + 12345) >>> 0;
    return seed / 4294967296;
  };
  const bits = new Float64Array(1);
  const words = new Uint32Array(bits.buffer);
  let hash = 0xcbf29ce484222325n;
  const feed = (value: number) => {
    bits[0] = value;
    for (const word of words) {
      hash ^= BigInt(word);
      hash = (hash * 0x100000001b3n) & 0xffffffffffffffffn;
    }
  };
  for (let i = 0; i < 100_000; i += 1) {
    const a = (next() - 0.5) * 40;
    feed(dsin(a));
    feed(dcos(a));
    feed(datan2(next() - 0.5, next() - 0.5));
  }
  return hash.toString(16).padStart(16, "0");
}

describe("deterministic trigonometry (physics/det-math.ts)", () => {
  it("agrees with Math to within 2 ulp-scale error over ±20 rad", () => {
    let worst = 0;
    let worstAtan2 = 0;
    for (let i = -20000; i <= 20000; i += 1) {
      const a = i / 1000 + 0.000123;
      worst = Math.max(worst, Math.abs(dsin(a) - Math.sin(a)), Math.abs(dcos(a) - Math.cos(a)), Math.abs(datan(a) - Math.atan(a)), Math.abs(datan2(a, 1.7) - Math.atan2(a, 1.7)));
      worstAtan2 = Math.max(worstAtan2, Math.abs(datan2(-1.3, a) - Math.atan2(-1.3, a)), Math.abs(datan2(1.3, a) - Math.atan2(1.3, a)));
    }
    expect(worst).toBeLessThan(5e-16);
    expect(worstAtan2).toBeLessThan(1e-15);
  });

  it("handles exact angles, signed zeros, infinities and NaN like Math", () => {
    expect(dsin(0)).toBe(0);
    expect(Object.is(dsin(-0), -0)).toBe(true);
    expect(dcos(0)).toBe(1);
    expect(dsin(Math.PI / 2)).toBe(1);
    expect(dcos(Math.PI)).toBe(-1);
    for (const [y, x] of [[0, 1], [-0, 1], [0, -1], [-0, -1], [0, 0], [-0, -0], [1, 0], [-1, 0], [Infinity, Infinity], [-Infinity, -Infinity], [1, Infinity], [1, -Infinity], [Infinity, 1]] as const) {
      expect(Object.is(datan2(y, x), Math.atan2(y, x)), `atan2(${y}, ${x})`).toBe(true);
    }
    expect(dsin(Infinity)).toBeNaN();
    expect(datan2(Number.NaN, 1)).toBeNaN();
    expect(wrapAngle(3 * Math.PI / 2)).toBeCloseTo(-Math.PI / 2, 15);
  });

  it("gives the committed bit patterns (recorded on arm64; CI checks x64)", () => {
    expect(mathFingerprint(), `platform ${process.platform}/${process.arch}`).toBe(golden.mathFingerprint);
  });
});

describe("cross-OS determinism (Step 1)", () => {
  it("hashes poses independently of order, of -0, and of q versus -q", () => {
    const a = { id: "a", position_m: { x: 1, y: -0, z: 0.5 }, rotation: { x: 0, y: 0, z: 0.6, w: 0.8 } };
    const b = { id: "b", position_m: { x: 0, y: 0, z: 0 }, rotation: { x: 0, y: 0, z: 0, w: 1 } };
    const flipped = { ...a, position_m: { x: 1, y: 0, z: 0.5 }, rotation: { x: -0, y: -0, z: -0.6, w: -0.8 } };
    expect(hashPoses([a, b])).toBe(hashPoses([b, flipped]));
    // A 1 µm move changes the hash; a move well under half a quantum does not.
    expect(hashPoses([{ ...a, position_m: { x: 1 + 1e-6, y: 0, z: 0.5 } }])).not.toBe(hashPoses([a]));
    expect(hashPoses([{ ...a, position_m: { x: 1 + 1e-8, y: 0, z: 0.5 } }])).toBe(hashPoses([a]));
    expect(() => hashPoses([{ ...a, position_m: { x: Number.NaN, y: 0, z: 0 } }])).toThrow(/non-finite/);
  });

  it("a fixed input recording gives the committed state hashes", async () => {
    const replay = recording();
    const first = await play(replay);
    // The robot really pushed the Pins (each moved more than 5 cm from where it was placed).
    for (const [id, x, y] of PINS) {
      const pin = first.pins.find((p) => p.id === id)!;
      expect(Math.hypot(pin.position_m.x - x, pin.position_m.y - y), id).toBeGreaterThan(0.05);
    }
    // Same process, same inputs: identical (catches state leaking between runs).
    expect((await play(replay)).hashes).toEqual(first.hashes);
    if (process.env.UPDATE_DETERMINISM_GOLDEN === "1") console.log(JSON.stringify({ hashesPerSecond: first.hashes, mathFingerprint: mathFingerprint() }));
    // Same inputs on another OS or CPU: identical to the golden recorded on macOS arm64.
    expect(first.hashes, `platform ${process.platform}/${process.arch}`).toEqual(golden.hashesPerSecond);
  }, 120_000);
});
