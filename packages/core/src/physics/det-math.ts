/**
 * Cross-platform deterministic trigonometry for the simulation.
 *
 * Why: JavaScript's Math.sin, Math.cos, Math.atan2 (and exp, log, pow, …)
 * are only required to be approximately right, and V8 gives different last
 * bits on arm64 and x64 (checked: Node 24.22.3, macOS arm64 vs the x64 build
 * under Rosetta). Rapier's documentation warns about exactly this
 * (https://rapier.rs/docs/user_guides/javascript/determinism/). One different
 * bit in a robot's heading grows into a different match, so every value that
 * feeds a replayed simulation uses these functions instead.
 *
 * How: ports of the FreeBSD/Sun fdlibm kernels (k_sin.c, k_cos.c, s_atan.c,
 * e_atan2.c; "Developed at SunPro … Permission to use, copy, modify, and
 * distribute this software is freely granted, provided that this notice is
 * preserved") using only +, −, ×, ÷, comparisons, bit reads and
 * Math.abs/floor/trunc. IEEE-754 defines those exactly and JavaScript forbids
 * fusing them, so the results are bit-identical on every CPU, OS and engine.
 *
 * They reproduce V8's own Math results on x64 bit for bit (V8 also ports
 * fdlibm; on arm64 its C++ build fuses multiply-adds, which changes the last
 * bits). So simulation results on x64 machines, including every CI runner,
 * are unchanged by this module; arm64 machines now get the same results.
 *
 * Accuracy: fdlibm's (under 1 ulp) for |x| up to 2^19·π/2 ≈ 8e5 rad; larger
 * arguments stay deterministic but lose accuracy (no Payne–Hanek reduction).
 * Angles in the simulator are a few radians.
 *
 * ESLint bans the Math versions in packages/core/src/{physics,game,code}.
 */

// e_rem_pio2.c: π/2 in parts of 33 significant bits (pio2_1, pio2_2, pio2_3) and the tails after each
// (pio2_1t, pio2_2t, pio2_3t), so n × part is exact for the medium-size arguments handled here.
const PIO2_1 = 1.57079632673412561417e0;
const PIO2_1T = 6.07710050650619224932e-11;
const PIO2_2 = 6.07710050630396597660e-11;
const PIO2_2T = 2.02226624879595063154e-21;
const PIO2_3 = 2.02226624871116645580e-21;
const PIO2_3T = 8.47842766036889956997e-32;
const INV_PIO2 = 6.36619772367581382433e-1;

// k_sin.c
const S1 = -1.66666666666666324348e-1;
const S2 = 8.33333333332248946124e-3;
const S3 = -1.98412698298579493134e-4;
const S4 = 2.75573137070700676789e-6;
const S5 = -2.50507602534068634195e-8;
const S6 = 1.58969099521155010221e-10;

// k_cos.c
const C1 = 4.16666666666666019037e-2;
const C2 = -1.38888888888741095749e-3;
const C3 = 2.48015872894767294178e-5;
const C4 = -2.75573143513906633035e-7;
const C5 = 2.08757232129817482790e-9;
const C6 = -1.13596475577881948265e-11;

const words = new DataView(new ArrayBuffer(8));

/** High 32 bits of a double (sign, exponent, top of the mantissa), as fdlibm's GET_HIGH_WORD. */
function highWord(x: number): number {
  words.setFloat64(0, x);
  return words.getUint32(0);
}

/** A double from a high word and a zero low word, as fdlibm's INSERT_WORDS(x, high, 0). */
function fromHighWord(high: number): number {
  words.setUint32(0, high >>> 0);
  words.setUint32(4, 0);
  return words.getFloat64(0);
}

/** sin(x + y) for |x| ≤ π/4, where y is the tail of x (k_sin.c). */
function kernelSin(x: number, y: number, hasTail: boolean): number {
  if ((highWord(x) & 0x7fffffff) < 0x3e400000 && Math.trunc(x) === 0) return x; // |x| < 2^-27
  const z = x * x;
  const v = z * x;
  const r = S2 + z * (S3 + z * (S4 + z * (S5 + z * S6)));
  if (!hasTail) return x + v * (S1 + z * r);
  return x - (z * (0.5 * y - v * r) - y - v * S1);
}

/** cos(x + y) for |x| ≤ π/4, where y is the tail of x (k_cos.c, fdlibm 5.3). */
function kernelCos(x: number, y: number): number {
  const ix = highWord(x) & 0x7fffffff;
  if (ix < 0x3e400000 && Math.trunc(x) === 0) return 1; // |x| < 2^-27
  const z = x * x;
  const r = z * (C1 + z * (C2 + z * (C3 + z * (C4 + z * (C5 + z * C6)))));
  if (ix < 0x3fd33333) return 1 - (0.5 * z - (z * r - x * y)); // |x| < 0.3
  const qx = ix > 0x3fe90000 ? 0.28125 : fromHighWord(ix - 0x00200000); // x/4, or 0.28125 above 0.78125
  const hz = 0.5 * z - qx;
  const a = 1 - qx;
  return a - (hz - (z * r - x * y));
}

/**
 * Reduces x to y0 + y1 in [−π/4, π/4] with x = y0 + y1 + n·π/2 (e_rem_pio2.c, small and medium
 * arguments); returns [n, y0, y1]. Larger arguments (|x| > 2^19·π/2 ≈ 8e5 rad) reuse the medium path,
 * which stays deterministic but loses accuracy; the simulator's angles are a few radians.
 */
function remPio2(x: number): readonly [number, number, number] {
  const hx = highWord(x);
  const ix = hx & 0x7fffffff;
  const negative = (hx & 0x80000000) !== 0;
  if (ix < 0x4002d97c) {
    // |x| < 3π/4: n = ±1.
    if (!negative) {
      let z = x - PIO2_1;
      if (ix !== 0x3ff921fb) {
        const y0 = z - PIO2_1T;
        return [1, y0, z - y0 - PIO2_1T];
      }
      z -= PIO2_2; // Near π/2: use 33 + 33 + 53 bits of π.
      const y0 = z - PIO2_2T;
      return [1, y0, z - y0 - PIO2_2T];
    }
    let z = x + PIO2_1;
    if (ix !== 0x3ff921fb) {
      const y0 = z + PIO2_1T;
      return [-1, y0, z - y0 + PIO2_1T];
    }
    z += PIO2_2;
    const y0 = z + PIO2_2T;
    return [-1, y0, z - y0 + PIO2_2T];
  }
  const t = Math.abs(x);
  const n = Math.floor(t * INV_PIO2 + 0.5);
  let r = t - n * PIO2_1;
  let w = n * PIO2_1T; // First round: good to 85 bits.
  const j = ix >>> 20;
  let y0 = r - w;
  if (j - ((highWord(y0) >>> 20) & 0x7ff) > 16) {
    // Cancellation: second round, good to 118 bits.
    let u = r;
    w = n * PIO2_2;
    r = u - w;
    w = n * PIO2_2T - (u - r - w);
    y0 = r - w;
    if (j - ((highWord(y0) >>> 20) & 0x7ff) > 49) {
      // Third round: 151 bits.
      u = r;
      w = n * PIO2_3;
      r = u - w;
      w = n * PIO2_3T - (u - r - w);
      y0 = r - w;
    }
  }
  const y1 = r - y0 - w;
  return negative ? [-n, -y0, -y1] : [n, y0, y1];
}

/** Deterministic sine (radians); the same bits as fdlibm (and V8 on x64). */
export function dsin(x: number): number {
  if (!Number.isFinite(x)) return Number.NaN;
  if ((highWord(x) & 0x7fffffff) <= 0x3fe921fb) return kernelSin(x, 0, false); // |x| ≤ π/4
  const [n, y0, y1] = remPio2(x);
  switch (((n % 4) + 4) % 4) {
    case 0: return kernelSin(y0, y1, true);
    case 1: return kernelCos(y0, y1);
    case 2: return -kernelSin(y0, y1, true);
    default: return -kernelCos(y0, y1);
  }
}

/** Deterministic cosine (radians); the same bits as fdlibm (and V8 on x64). */
export function dcos(x: number): number {
  if (!Number.isFinite(x)) return Number.NaN;
  if ((highWord(x) & 0x7fffffff) <= 0x3fe921fb) return kernelCos(x, 0);
  const [n, y0, y1] = remPio2(x);
  switch (((n % 4) + 4) % 4) {
    case 0: return kernelCos(y0, y1);
    case 1: return -kernelSin(y0, y1, true);
    case 2: return -kernelCos(y0, y1);
    default: return kernelSin(y0, y1, true);
  }
}

// s_atan.c
const ATAN_HI = [4.63647609000806093515e-1, 7.85398163397448278999e-1, 9.82793723247329054082e-1, 1.57079632679489655800e0] as const;
const ATAN_LO = [2.26987774529616870924e-17, 3.06161699786838301793e-17, 1.39033110312309984516e-17, 6.12323399573676603587e-17] as const;
const AT = [
  3.33333333333329318027e-1, -1.99999999998764832476e-1, 1.42857142725034663711e-1, -1.11111104054623557880e-1,
  9.09088713343650656196e-2, -7.69187620504482999495e-2, 6.66107313738753120669e-2, -5.83357013379057348645e-2,
  4.97687799461593236017e-2, -3.65315727442169155270e-2, 1.62858201153657823623e-2,
] as const;

/** Deterministic arctangent (radians, in [−π/2, π/2]). */
export function datan(x: number): number {
  if (Number.isNaN(x)) return Number.NaN;
  const sign = x < 0 || Object.is(x, -0) ? -1 : 1;
  let a = Math.abs(x);
  if (a >= 7.378697629483821e19) return sign * (ATAN_HI[3] + ATAN_LO[3]); // 2^66: atan = ±π/2.
  let id: number;
  if (a < 0.4375) {
    if (a < 3.725290298461914e-9) return x; // 2^-28: atan x = x.
    id = -1;
  } else if (a < 1.1875) {
    if (a < 0.6875) {
      id = 0;
      a = (2 * a - 1) / (2 + a);
    } else {
      id = 1;
      a = (a - 1) / (a + 1);
    }
  } else if (a < 2.4375) {
    id = 2;
    a = (a - 1.5) / (1 + 1.5 * a);
  } else {
    id = 3;
    a = -1 / a;
  }
  const z = a * a;
  const w = z * z;
  const s1 = z * (AT[0] + w * (AT[2] + w * (AT[4] + w * (AT[6] + w * (AT[8] + w * AT[10])))));
  const s2 = w * (AT[1] + w * (AT[3] + w * (AT[5] + w * (AT[7] + w * AT[9]))));
  if (id < 0) return sign * (a - a * (s1 + s2));
  return sign * (ATAN_HI[id]! - (a * (s1 + s2) - ATAN_LO[id]! - a));
}

// e_atan2.c
const PI = 3.1415926535897931160e0;
const PI_LO = 1.2246467991473532e-16; // fdlibm pi_lo (1.2246467991473531772e-16) as a shortest literal
const PI_O_2 = 1.5707963267948966; // 0x3FF921FB54442D18, fdlibm pi_o_2
const PI_O_4 = 7.8539816339744827900e-1;

/** Deterministic two-argument arctangent: the angle of (x, y), in [−π, π]. */
export function datan2(y: number, x: number): number {
  if (Number.isNaN(x) || Number.isNaN(y)) return Number.NaN;
  const yNegative = y < 0 || Object.is(y, -0);
  const xNegative = x < 0 || Object.is(x, -0);
  const signed = (v: number) => (yNegative ? -v : v);
  if (y === 0) return xNegative ? signed(PI) : y; // ±0 keeps its sign for x ≥ +0.
  if (x === 0) return signed(PI_O_2);
  if (!Number.isFinite(x)) {
    if (!Number.isFinite(y)) return signed(xNegative ? 3 * PI_O_4 : PI_O_4);
    return xNegative ? signed(PI) : signed(0);
  }
  if (!Number.isFinite(y)) return signed(PI_O_2);
  const z = datan(Math.abs(y / x));
  if (!xNegative) return signed(z);
  return signed(PI - (z - PI_LO));
}

/** Wraps an angle to (−π, π] deterministically (atan2(sin a, cos a)). */
export function wrapAngle(a: number): number {
  return datan2(dsin(a), dcos(a));
}
