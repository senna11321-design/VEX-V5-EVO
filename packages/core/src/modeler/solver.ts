import defaults from "../../data/modeler-defaults.json";
import { validateSketch } from "./sketch.js";
import type { Sketch, SketchConstraint, SketchEntity } from "./types.js";

export type SketchSolveState = "fully-constrained" | "under-constrained" | "over-constrained" | "inconsistent";

export interface SketchSolveResult {
  readonly sketch: Sketch;
  readonly state: SketchSolveState;
  /** Remaining degrees of freedom (free coordinates and radii minus independent equations). */
  readonly degreesOfFreedom: number;
  /** Largest equation residual after solving, metres. */
  readonly maxResidual_m: number;
  readonly iterations: number;
  readonly message: string;
}

export interface SketchSolveOptions {
  /** Points the user just moved; they are held in place when the constraints allow it. */
  readonly pinned?: readonly string[];
  /** @internal Points treated as fixed for this solve only. */
  readonly extraFixed?: readonly string[];
}

interface Equation {
  readonly constraintId: string;
  readonly evaluate: (values: Float64Array) => number;
}

const solverDefaults = defaults.solver;

/**
 * Solves sketch constraints with damped Gauss–Newton (Levenberg–Marquardt):
 * minimise ½‖r(x)‖² by solving (JᵀJ + λI) δ = −Jᵀr, where x holds free point
 * coordinates and circle radii and r holds one residual (metres) per scalar
 * equation. The Jacobian J uses central differences with step h:
 * ∂rᵢ/∂xⱼ ≈ (rᵢ(x + h eⱼ) − rᵢ(x − h eⱼ)) / 2h. Damping keeps
 * under-constrained points close to where the user placed them.
 * Degrees of freedom = variables − rank(J). Deterministic: no randomness.
 */
export function solveSketch(sketch: Sketch, options: SketchSolveOptions = {}): SketchSolveResult {
  const pinned = options.pinned ?? [];
  if (pinned.length > 0) {
    // Drag semantics: hold the edited points where the user put them; if that
    // conflicts with the constraints, fall back to an unpinned solve.
    const held = solveSketch(sketch, { ...options, pinned: [], extraFixed: pinned });
    // Re-solve from the held result without pins: it is already a solution, so
    // nothing moves, but the reported degrees of freedom are the sketch's own.
    if (held.state !== "inconsistent") return { ...solveSketch(held.sketch), iterations: held.iterations };
  }
  validateSketch(sketch, { geometry: false });
  const fixed = new Set([
    ...sketch.constraints.flatMap((constraint) => constraint.type === "fixed" ? [constraint.point] : []),
    ...(options.extraFixed ?? []),
  ]);
  const slots = new Map<string, number>();
  const initial: number[] = [];
  const constants = new Map<string, number>();
  const addSlot = (key: string, value: number, isFixed: boolean): void => {
    if (isFixed) constants.set(key, value);
    else {
      slots.set(key, initial.length);
      initial.push(value);
    }
  };
  for (const entity of sketch.entities) {
    if (entity.type === "point") {
      addSlot(`${entity.id}.x`, entity.x_m, fixed.has(entity.id));
      addSlot(`${entity.id}.y`, entity.y_m, fixed.has(entity.id));
    } else if (entity.type === "circle") {
      addSlot(`${entity.id}.r`, entity.radius_m, false);
    }
  }
  const read = (values: Float64Array, key: string): number => {
    const slot = slots.get(key);
    return slot === undefined ? constants.get(key)! : values[slot]!;
  };
  const entities = new Map<string, SketchEntity>(sketch.entities.map((entity) => [entity.id, entity]));
  const equations = buildEquations(sketch.constraints, sketch.entities, entities, read);

  let values = Float64Array.from(initial);
  let damping = solverDefaults.initialDamping;
  let residual = residuals(equations, values);
  let cost = sumSquares(residual);
  let iterations = 0;
  const n = values.length;
  while (iterations < solverDefaults.maxIterations && maxAbs(residual) > solverDefaults.tolerance_m && n > 0) {
    iterations += 1;
    const jacobian = numericJacobian(equations, values);
    const normal = multiplyTransposeSelf(jacobian, n);
    const gradient = multiplyTransposeVector(jacobian, residual, n);
    let improved = false;
    for (let attempt = 0; attempt < 30; attempt += 1) {
      const system = normal.map((row, i) => row.map((value, j) => value + (i === j ? damping * (1 + row[i]!) : 0)));
      const step = solveLinear(system, gradient.map((value) => -value));
      if (step === null) {
        damping *= 10;
        continue;
      }
      const candidate = Float64Array.from(values, (value, index) => value + step[index]!);
      const candidateResidual = residuals(equations, candidate);
      const candidateCost = sumSquares(candidateResidual);
      if (candidateCost < cost) {
        values = candidate;
        residual = candidateResidual;
        cost = candidateCost;
        damping = Math.max(damping / 10, 1e-15);
        improved = true;
        break;
      }
      damping *= 10;
    }
    if (!improved) break;
  }

  const maxResidual_m = maxAbs(residual);
  const rank = n === 0 || equations.length === 0 ? 0 : matrixRank(numericJacobian(equations, values));
  const degreesOfFreedom = n - rank;
  const solved = applyValues(sketch, values, slots);
  let state: SketchSolveState;
  let message: string;
  if (maxResidual_m > Math.max(solverDefaults.tolerance_m * 1e3, 1e-8)) {
    state = "inconsistent";
    message = `Constraints conflict (largest error ${(maxResidual_m * 1000).toFixed(4)} mm). Remove or change the last constraint you added.`;
    return { sketch, state, degreesOfFreedom, maxResidual_m, iterations, message };
  }
  if (rank < equations.length) {
    state = "over-constrained";
    message = `${equations.length - rank} constraint equation(s) are redundant. The sketch solves, but delete duplicate constraints so later edits stay predictable.`;
  } else if (degreesOfFreedom > 0) {
    state = "under-constrained";
    message = `${degreesOfFreedom} degree(s) of freedom remain. Add dimensions or a fixed point to lock the shape.`;
  } else {
    state = "fully-constrained";
    message = "Sketch is fully constrained.";
  }
  return { sketch: solved, state, degreesOfFreedom, maxResidual_m, iterations, message };
}

function buildEquations(
  constraints: readonly SketchConstraint[],
  allEntities: readonly SketchEntity[],
  entities: ReadonlyMap<string, SketchEntity>,
  read: (values: Float64Array, key: string) => number,
): Equation[] {
  const x = (v: Float64Array, id: string) => read(v, `${id}.x`);
  const y = (v: Float64Array, id: string) => read(v, `${id}.y`);
  const lineEnds = (id: string): [string, string] => {
    const entity = entities.get(id);
    if (entity?.type !== "line") throw new RangeError(`constraint needs a line, but ${id} is ${entity?.type ?? "missing"}`);
    return [entity.start, entity.end];
  };
  const length = (v: Float64Array, id: string): number => {
    const [a, b] = lineEnds(id);
    return Math.hypot(x(v, b) - x(v, a), y(v, b) - y(v, a));
  };
  const equations: Equation[] = [];
  for (const entity of allEntities) {
    if (entity.type === "arc") {
      // Implicit: both arc end points lie on one circle, |s − c| = |e − c|.
      equations.push({
        constraintId: `${entity.id}.radius-consistency`,
        evaluate: (v) => Math.hypot(x(v, entity.start) - x(v, entity.center), y(v, entity.start) - y(v, entity.center)) -
          Math.hypot(x(v, entity.end) - x(v, entity.center), y(v, entity.end) - y(v, entity.center)),
      });
    }
  }
  for (const constraint of constraints) {
    const id = constraint.id;
    switch (constraint.type) {
      case "fixed":
        break;
      case "coincident":
        equations.push({ constraintId: id, evaluate: (v) => x(v, constraint.b) - x(v, constraint.a) });
        equations.push({ constraintId: id, evaluate: (v) => y(v, constraint.b) - y(v, constraint.a) });
        break;
      case "horizontal": {
        const [a, b] = lineEnds(constraint.line);
        equations.push({ constraintId: id, evaluate: (v) => y(v, b) - y(v, a) });
        break;
      }
      case "vertical": {
        const [a, b] = lineEnds(constraint.line);
        equations.push({ constraintId: id, evaluate: (v) => x(v, b) - x(v, a) });
        break;
      }
      case "distance":
        equations.push({ constraintId: id, evaluate: (v) => Math.hypot(x(v, constraint.b) - x(v, constraint.a), y(v, constraint.b) - y(v, constraint.a)) - constraint.value_m });
        break;
      case "horizontalDistance":
        // Signed so the residual stays smooth: b is to the right of a.
        equations.push({ constraintId: id, evaluate: (v) => x(v, constraint.b) - x(v, constraint.a) - constraint.value_m });
        break;
      case "verticalDistance":
        // Signed: b is above a.
        equations.push({ constraintId: id, evaluate: (v) => y(v, constraint.b) - y(v, constraint.a) - constraint.value_m });
        break;
      case "radius": {
        const entity = entities.get(constraint.entity);
        if (entity?.type === "circle") {
          equations.push({ constraintId: id, evaluate: (v) => read(v, `${entity.id}.r`) - constraint.value_m });
        } else if (entity?.type === "arc") {
          equations.push({ constraintId: id, evaluate: (v) => Math.hypot(x(v, entity.start) - x(v, entity.center), y(v, entity.start) - y(v, entity.center)) - constraint.value_m });
        } else {
          throw new RangeError(`radius constraint ${id} needs an arc or circle`);
        }
        break;
      }
      case "equalLength":
        equations.push({ constraintId: id, evaluate: (v) => length(v, constraint.a) - length(v, constraint.b) });
        break;
    }
  }
  return equations;
}

function applyValues(sketch: Sketch, values: Float64Array, slots: ReadonlyMap<string, number>): Sketch {
  const value = (key: string, fallback: number): number => {
    const slot = slots.get(key);
    return slot === undefined ? fallback : values[slot]!;
  };
  return {
    ...sketch,
    entities: sketch.entities.map((entity) => {
      if (entity.type === "point") return { ...entity, x_m: value(`${entity.id}.x`, entity.x_m), y_m: value(`${entity.id}.y`, entity.y_m) };
      if (entity.type === "circle") return { ...entity, radius_m: value(`${entity.id}.r`, entity.radius_m) };
      return entity;
    }),
  };
}

const residuals = (equations: readonly Equation[], values: Float64Array): number[] => equations.map((equation) => equation.evaluate(values));
const sumSquares = (values: readonly number[]): number => values.reduce((sum, value) => sum + value * value, 0);
const maxAbs = (values: readonly number[]): number => values.reduce((max, value) => Math.max(max, Math.abs(value)), 0);

function numericJacobian(equations: readonly Equation[], values: Float64Array): number[][] {
  const h = solverDefaults.jacobianStep_m;
  const rows = equations.map(() => new Array<number>(values.length).fill(0));
  const probe = Float64Array.from(values);
  for (let column = 0; column < values.length; column += 1) {
    const original = probe[column]!;
    probe[column] = original + h;
    const plus = residuals(equations, probe);
    probe[column] = original - h;
    const minus = residuals(equations, probe);
    probe[column] = original;
    for (let row = 0; row < equations.length; row += 1) rows[row]![column] = (plus[row]! - minus[row]!) / (2 * h);
  }
  return rows;
}

function multiplyTransposeSelf(jacobian: readonly number[][], n: number): number[][] {
  const result = Array.from({ length: n }, () => new Array<number>(n).fill(0));
  for (const row of jacobian) {
    for (let i = 0; i < n; i += 1) {
      const ri = row[i]!;
      if (ri === 0) continue;
      for (let j = 0; j < n; j += 1) result[i]![j]! += ri * row[j]!;
    }
  }
  return result;
}

function multiplyTransposeVector(jacobian: readonly number[][], vector: readonly number[], n: number): number[] {
  const result = new Array<number>(n).fill(0);
  jacobian.forEach((row, r) => {
    for (let i = 0; i < n; i += 1) result[i]! += row[i]! * vector[r]!;
  });
  return result;
}

/** Gaussian elimination with partial pivoting; returns null for a singular system. */
function solveLinear(matrix: number[][], rhs: number[]): number[] | null {
  const n = rhs.length;
  const a = matrix.map((row, index) => [...row, rhs[index]!]);
  for (let column = 0; column < n; column += 1) {
    let pivot = column;
    for (let row = column + 1; row < n; row += 1) if (Math.abs(a[row]![column]!) > Math.abs(a[pivot]![column]!)) pivot = row;
    if (Math.abs(a[pivot]![column]!) < 1e-300) return null;
    [a[column], a[pivot]] = [a[pivot]!, a[column]!];
    for (let row = column + 1; row < n; row += 1) {
      const factor = a[row]![column]! / a[column]![column]!;
      if (factor === 0) continue;
      for (let k = column; k <= n; k += 1) a[row]![k]! -= factor * a[column]![k]!;
    }
  }
  const x = new Array<number>(n).fill(0);
  for (let row = n - 1; row >= 0; row -= 1) {
    let sum = a[row]![n]!;
    for (let k = row + 1; k < n; k += 1) sum -= a[row]![k]! * x[k]!;
    x[row] = sum / a[row]![row]!;
  }
  return x.every(Number.isFinite) ? x : null;
}

/** Numerical rank by row reduction with a relative pivot tolerance. */
function matrixRank(matrix: readonly number[][]): number {
  const a = matrix.map((row) => [...row]);
  const rows = a.length;
  const columns = a[0]?.length ?? 0;
  const scale = a.reduce((max, row) => row.reduce((inner, value) => Math.max(inner, Math.abs(value)), max), 0);
  const tolerance = solverDefaults.rankTolerance * Math.max(scale, 1);
  let rank = 0;
  for (let column = 0; column < columns && rank < rows; column += 1) {
    let pivot = rank;
    for (let row = rank + 1; row < rows; row += 1) if (Math.abs(a[row]![column]!) > Math.abs(a[pivot]![column]!)) pivot = row;
    if (Math.abs(a[pivot]![column]!) <= tolerance) continue;
    [a[rank], a[pivot]] = [a[pivot]!, a[rank]!];
    for (let row = rank + 1; row < rows; row += 1) {
      const factor = a[row]![column]! / a[rank]![column]!;
      for (let k = column; k < columns; k += 1) a[row]![k]! -= factor * a[rank]![k]!;
    }
    rank += 1;
  }
  return rank;
}
