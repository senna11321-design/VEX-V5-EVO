import RAPIER from "@dimforge/rapier3d-deterministic-compat";
import {
  assessConnectionDamage,
  type ConnectionDamageResult,
  type ConnectionLoad,
  type DamagePreset,
  type FastenerStrength,
} from "./damage.js";
import {
  assertNonNegative,
  assertPositive,
  type PhysicsWorldConfig,
  type Vector3,
  validateWorldConfig,
} from "./types.js";

export type BodyMotion = "dynamic" | "fixed" | "kinematic";
export type ColliderShape =
  | { readonly type: "box"; readonly halfExtents_m: Vector3 }
  | { readonly type: "sphere"; readonly radius_m: number }
  /** Cylinder whose axis is the body's local +Z (Rapier's own axis is Y; the adapter rotates it). */
  | { readonly type: "cylinder"; readonly radius_m: number; readonly halfHeight_m: number }
  /** Flat ground: a square of side size_m through the body origin, outward normal local +Z (a flat heightfield). */
  | { readonly type: "ground"; readonly size_m: number }
  /** Convex hull of points in the body frame (for shapes such as a Pin's two cones). */
  | { readonly type: "convexHull"; readonly points_m: readonly Vector3[] };

export interface Quaternion {
  readonly x: number;
  readonly y: number;
  readonly z: number;
  readonly w: number;
}

export interface BodySpec {
  readonly id: string;
  readonly motion: BodyMotion;
  readonly position_m: Vector3;
  readonly mass_kg: number;
  readonly shape: ColliderShape;
  /** Offset from the geometric origin to the center of mass, in metres. */
  readonly centerOfMassOffset_m?: Vector3;
  /** Principal inertia values about the center of mass, in kg m^2. */
  readonly inertia_kg_m2?: Vector3;
  readonly frictionCoefficient: number;
  readonly restitutionCoefficient: number;
  /** Initial orientation; identity when omitted. */
  readonly rotation?: Quaternion;
  /**
   * How this collider's friction combines with the other surface's. Rapier
   * averages by default; "min" lets a frictionless chassis slide on any floor.
   */
  readonly frictionCombine?: "average" | "min" | "max" | "multiply";
  /** Velocity damping in 1/s (Rapier's linear damping); 0 when omitted. */
  readonly linearDamping_per_s?: number;
  /** Angular velocity damping in 1/s; 0 when omitted. */
  readonly angularDamping_per_s?: number;
  /** Continuous collision detection, for fast or thin bodies; off when omitted. */
  readonly ccd?: boolean;
}

export interface JointSpec {
  readonly id: string;
  readonly type: "fixed" | "revolute" | "prismatic";
  readonly bodyA: string;
  readonly bodyB: string;
  readonly anchorA_m: Vector3;
  readonly anchorB_m: Vector3;
  readonly axisA?: Vector3;
  /** Revolute limits are radians; prismatic limits are metres. */
  readonly limits?: readonly [number, number];
  readonly strength?: FastenerStrength;
  readonly damagePreset?: DamagePreset;
}

export interface BodyState {
  /** Rapier rigid-body origin, which stays on the modeled geometry origin. */
  readonly position_m: Vector3;
  /** World-space center of mass; it may differ from the rigid-body origin. */
  readonly centerOfMass_m: Vector3;
  readonly rotationQuaternion: {
    readonly x: number;
    readonly y: number;
    readonly z: number;
    readonly w: number;
  };
  readonly linearVelocity_m_s: Vector3;
  readonly angularVelocity_rad_s: Vector3;
}

export interface ContactForce {
  readonly colliderA: number;
  readonly colliderB: number;
  readonly totalForce_N: Vector3;
  readonly totalForceMagnitude_N: number;
  readonly maximumContactForce_N: number;
}

export interface ConnectionDamageEvent {
  readonly connectionId: string;
  readonly load: ConnectionLoad;
  readonly damage: ConnectionDamageResult;
}

export interface PhysicsStepReport {
  readonly tick: number;
  readonly contacts: readonly ContactForce[];
  readonly connectionsNearFailure: readonly ConnectionDamageEvent[];
  readonly connectionsBroken: readonly ConnectionDamageEvent[];
}

/**
 * Headless adapter over Rapier's JavaScript/WASM API. It owns body/joint maps,
 * enforces a constant SI timestep, and converts engine contact events to SI.
 */
export class RapierPhysicsWorld {
  private readonly world: InstanceType<typeof RAPIER.World>;
  private readonly eventQueue: InstanceType<typeof RAPIER.EventQueue>;
  private readonly bodies = new Map<string, InstanceType<typeof RAPIER.RigidBody>>();
  private readonly colliders = new Map<string, number>();
  private readonly joints = new Map<string, InstanceType<typeof RAPIER.ImpulseJoint>>();
  private readonly connections = new Map<string, {
    readonly strength: FastenerStrength;
    readonly preset: DamagePreset;
  }>();
  private readonly pendingLoads = new Map<string, ConnectionLoad>();
  private tick = 0;
  private closed = false;

  private constructor(private readonly config: PhysicsWorldConfig) {
    validateWorldConfig(config);
    if (config.schemaVersion !== 1) {
      throw new RangeError("unsupported physics world schemaVersion");
    }
    this.world = new RAPIER.World(config.gravity_m_s2);
    this.world.timestep = config.fixedTimestep_s;
    this.world.integrationParameters.numSolverIterations = config.solverIterations;
    this.world.integrationParameters.maxCcdSubsteps = config.maxCcdSubsteps;
    this.eventQueue = new RAPIER.EventQueue(true);
  }

  /** Initialize Rapier's WASM module once before creating a simulation world. */
  public static async create(config: PhysicsWorldConfig): Promise<RapierPhysicsWorld> {
    await initializeRapier();
    return new RapierPhysicsWorld(config);
  }

  public createBody(spec: BodySpec): void {
    this.assertOpen();
    if (spec.id.length === 0 || this.bodies.has(spec.id)) {
      throw new Error(`body id is empty or already exists: ${spec.id}`);
    }
    assertNonNegative(spec.mass_kg, "mass_kg");
    assertNonNegative(spec.frictionCoefficient, "frictionCoefficient");
    if (
      !Number.isFinite(spec.restitutionCoefficient) ||
      spec.restitutionCoefficient < 0 ||
      spec.restitutionCoefficient > 1
    ) {
      throw new RangeError("restitutionCoefficient must be between zero and one");
    }
    validateVector(spec.position_m, "position_m");
    const centerOfMassOffset_m = spec.centerOfMassOffset_m ?? { x: 0, y: 0, z: 0 };
    validateVector(centerOfMassOffset_m, "centerOfMassOffset_m");
    if (spec.inertia_kg_m2 !== undefined) {
      validateVector(spec.inertia_kg_m2, "inertia_kg_m2");
      assertPositive(spec.inertia_kg_m2.x, "inertia_kg_m2.x");
      assertPositive(spec.inertia_kg_m2.y, "inertia_kg_m2.y");
      assertPositive(spec.inertia_kg_m2.z, "inertia_kg_m2.z");
    }
    if (spec.motion === "dynamic") assertPositive(spec.mass_kg, "dynamic body mass_kg");

    const bodyDescription =
      spec.motion === "dynamic"
        ? RAPIER.RigidBodyDesc.dynamic()
        : spec.motion === "kinematic"
          ? RAPIER.RigidBodyDesc.kinematicPositionBased()
          : RAPIER.RigidBodyDesc.fixed();
    bodyDescription.setTranslation(
      spec.position_m.x,
      spec.position_m.y,
      spec.position_m.z,
    );
    if (spec.rotation !== undefined) bodyDescription.setRotation(normalizeQuaternion(spec.rotation));
    if (spec.linearDamping_per_s !== undefined) {
      assertNonNegative(spec.linearDamping_per_s, "linearDamping_per_s");
      bodyDescription.setLinearDamping(spec.linearDamping_per_s);
    }
    if (spec.angularDamping_per_s !== undefined) {
      assertNonNegative(spec.angularDamping_per_s, "angularDamping_per_s");
      bodyDescription.setAngularDamping(spec.angularDamping_per_s);
    }
    if (spec.ccd === true) bodyDescription.setCcdEnabled(true);
    const body = this.world.createRigidBody(bodyDescription);
    const collider = this.colliderDescription(spec);
    if (spec.motion === "dynamic") {
      if (spec.centerOfMassOffset_m !== undefined || spec.inertia_kg_m2 !== undefined) {
        // APPROXIMATION: Missing modeled inertia is derived from the bounding box, which fills holes and omits products of inertia.
        const inertia = spec.inertia_kg_m2 ?? boxInertia(spec.mass_kg, spec.shape);
        collider.setMassProperties(spec.mass_kg, centerOfMassOffset_m, inertia, identityRotation);
      } else {
        collider.setMass(spec.mass_kg);
      }
    }
    collider.setFriction(spec.frictionCoefficient);
    if (spec.frictionCombine !== undefined) {
      const rules = { average: RAPIER.CoefficientCombineRule.Average, min: RAPIER.CoefficientCombineRule.Min, max: RAPIER.CoefficientCombineRule.Max, multiply: RAPIER.CoefficientCombineRule.Multiply };
      collider.setFrictionCombineRule(rules[spec.frictionCombine]);
    }
    collider.setRestitution(spec.restitutionCoefficient);
    collider.setActiveEvents(RAPIER.ActiveEvents.CONTACT_FORCE_EVENTS);
    const colliderHandle = this.world.createCollider(collider, body).handle;
    this.bodies.set(spec.id, body);
    this.colliders.set(spec.id, colliderHandle);
  }

  public createJoint(spec: JointSpec): void {
    this.assertOpen();
    if (this.joints.has(spec.id)) throw new Error(`joint id already exists: ${spec.id}`);
    const bodyA = this.requireBody(spec.bodyA);
    const bodyB = this.requireBody(spec.bodyB);
    validateVector(spec.anchorA_m, "anchorA_m");
    validateVector(spec.anchorB_m, "anchorB_m");
    if (
      (spec.strength === undefined) !== (spec.damagePreset === undefined)
    ) {
      throw new RangeError("joint damage requires both strength and damagePreset");
    }
    if (spec.strength !== undefined && spec.damagePreset !== undefined) {
      assessConnectionDamage(
        spec.strength,
        {},
        this.config.fixedTimestep_s,
        spec.damagePreset,
      );
    }
    if (spec.limits !== undefined) {
      if (spec.type === "fixed") {
        throw new RangeError("fixed joints do not accept motion limits");
      }
      if (spec.limits[0] >= spec.limits[1]) {
        throw new RangeError("joint lower limit must be below its upper limit");
      }
    }

    let data: ReturnType<typeof RAPIER.JointData.fixed>;
    if (spec.type === "fixed") {
      data = RAPIER.JointData.fixed(
        spec.anchorA_m,
        identityRotation,
        spec.anchorB_m,
        identityRotation,
      );
    } else {
      if (spec.axisA === undefined) {
        throw new RangeError(`${spec.type} joints require axisA`);
      }
      const normalizedAxis = normalizeAxis(spec.axisA, "axisA");
      data =
        spec.type === "revolute"
          ? RAPIER.JointData.revolute(spec.anchorA_m, spec.anchorB_m, normalizedAxis)
          : RAPIER.JointData.prismatic(spec.anchorA_m, spec.anchorB_m, normalizedAxis);
    }

    const joint = this.world.createImpulseJoint(data, bodyA, bodyB, true);
    if (spec.limits !== undefined) {
      (joint as InstanceType<typeof RAPIER.UnitImpulseJoint>).setLimits(
        spec.limits[0],
        spec.limits[1],
      );
    }
    this.joints.set(spec.id, joint);
    if (spec.strength !== undefined && spec.damagePreset !== undefined) {
      this.connections.set(spec.id, {
        strength: spec.strength,
        preset: spec.damagePreset,
      });
    }
  }

  /**
   * Apply a measured/derived connection load before the next fixed tick.
   */
  public recordConnectionLoad(connectionId: string, load: ConnectionLoad): void {
    this.assertOpen();
    // APPROXIMATION: The JS binding exposes contact forces, not joint reaction impulses.
    if (!this.connections.has(connectionId)) {
      throw new Error(`connection has no damage model: ${connectionId}`);
    }
    this.pendingLoads.set(
      connectionId,
      addLoads(this.pendingLoads.get(connectionId), load),
    );
  }

  public setBodyLinearVelocity(bodyId: string, velocity_m_s: Vector3): void {
    validateVector(velocity_m_s, "velocity_m_s");
    this.requireBody(bodyId).setLinvel(velocity_m_s, true);
  }

  /** Applies force in newtons for the next fixed tick; call again to sustain it. */
  public applyBodyForce(bodyId: string, force_N: Vector3): void {
    validateVector(force_N, "force_N");
    this.requireBody(bodyId).addForce(force_N, true);
  }

  /** Applies force for the next tick at a world-space point in metres. */
  public applyBodyForceAtPoint(
    bodyId: string,
    force_N: Vector3,
    point_m: Vector3,
  ): void {
    validateVector(force_N, "force_N");
    validateVector(point_m, "point_m");
    this.requireBody(bodyId).addForceAtPoint(force_N, point_m, true);
  }

  /** Moves a kinematic body to a pose for the next tick (used for objects a robot is holding). */
  public setKinematicPose(bodyId: string, position_m: Vector3, rotation: Quaternion): void {
    validateVector(position_m, "position_m");
    const body = this.requireBody(bodyId);
    body.setNextKinematicTranslation(position_m);
    body.setNextKinematicRotation(normalizeQuaternion(rotation));
  }

  /** Teleports a body (any motion type) and clears its velocity. */
  public setBodyPose(bodyId: string, position_m: Vector3, rotation: Quaternion): void {
    validateVector(position_m, "position_m");
    const body = this.requireBody(bodyId);
    body.setTranslation(position_m, true);
    body.setRotation(normalizeQuaternion(rotation), true);
    body.setLinvel({ x: 0, y: 0, z: 0 }, true);
    body.setAngvel({ x: 0, y: 0, z: 0 }, true);
  }

  /** Switches a body between dynamic, kinematic and fixed (e.g. picked up, dropped, stacked). */
  public setBodyMotion(bodyId: string, motion: BodyMotion): void {
    const type = motion === "dynamic" ? RAPIER.RigidBodyType.Dynamic : motion === "kinematic" ? RAPIER.RigidBodyType.KinematicPositionBased : RAPIER.RigidBodyType.Fixed;
    this.requireBody(bodyId).setBodyType(type, true);
  }

  public setBodyAngularVelocity(bodyId: string, velocity_rad_s: Vector3): void {
    validateVector(velocity_rad_s, "velocity_rad_s");
    this.requireBody(bodyId).setAngvel(velocity_rad_s, true);
  }

  /** Body id for a collider handle reported in contact events, if any. */
  public bodyIdForCollider(handle: number): string | undefined {
    for (const [id, collider] of this.colliders) if (collider === handle) return id;
    return undefined;
  }

  public bodyState(bodyId: string): BodyState {
    const body = this.requireBody(bodyId);
    return {
      position_m: body.translation(),
      centerOfMass_m: body.worldCom(),
      rotationQuaternion: body.rotation(),
      linearVelocity_m_s: body.linvel(),
      angularVelocity_rad_s: body.angvel(),
    };
  }

  public step(): PhysicsStepReport {
    this.assertOpen();
    this.world.step(this.eventQueue);
    const contacts: ContactForce[] = [];
    this.eventQueue.drainContactForceEvents((event) => {
      contacts.push({
        colliderA: event.collider1(),
        colliderB: event.collider2(),
        totalForce_N: event.totalForce(),
        totalForceMagnitude_N: event.totalForceMagnitude(),
        maximumContactForce_N: event.maxForceMagnitude(),
      });
    });
    // Rapier retains user-applied forces and torques until explicitly reset.
    // Treat adapter force calls as one-tick inputs so the same command must be
    // submitted again on the next simulation tick.
    for (const body of this.bodies.values()) {
      body.resetForces(false);
      body.resetTorques(false);
    }

    const connectionsNearFailure: ConnectionDamageEvent[] = [];
    const connectionsBroken: ConnectionDamageEvent[] = [];
    for (const [id, connection] of this.connections) {
      const damage = assessConnectionDamage(
        connection.strength,
        this.pendingLoads.get(id) ?? {},
        this.config.fixedTimestep_s,
        connection.preset,
      );
      const event = {
        connectionId: id,
        load: this.pendingLoads.get(id) ?? {},
        damage,
      };
      if (damage.state === "broken") {
        const joint = this.joints.get(id);
        if (joint !== undefined) this.world.removeImpulseJoint(joint, true);
        this.joints.delete(id);
        this.connections.delete(id);
        connectionsBroken.push(event);
      } else if (damage.state === "near-failure") {
        connectionsNearFailure.push(event);
      }
    }
    this.pendingLoads.clear();
    this.tick += 1;
    return {
      tick: this.tick,
      contacts,
      connectionsNearFailure,
      connectionsBroken,
    };
  }

  public snapshot(): Uint8Array {
    this.assertOpen();
    return this.world.takeSnapshot();
  }

  public dispose(): void {
    if (this.closed) return;
    this.eventQueue.free();
    this.world.free();
    this.closed = true;
  }

  private colliderDescription(spec: BodySpec): InstanceType<typeof RAPIER.ColliderDesc> {
    if (spec.shape.type === "sphere") {
      assertPositive(spec.shape.radius_m, "radius_m");
      return RAPIER.ColliderDesc.ball(spec.shape.radius_m);
    }
    if (spec.shape.type === "cylinder") {
      assertPositive(spec.shape.radius_m, "radius_m");
      assertPositive(spec.shape.halfHeight_m, "halfHeight_m");
      // Rapier cylinders run along local Y; a quarter turn about X puts the axis on +Z.
      return RAPIER.ColliderDesc.cylinder(spec.shape.halfHeight_m, spec.shape.radius_m).setRotation({ x: Math.SQRT1_2, y: 0, z: 0, w: Math.SQRT1_2 });
    }
    if (spec.shape.type === "ground") {
      if (spec.motion !== "fixed") throw new RangeError("ground must be a fixed body");
      assertPositive(spec.shape.size_m, "size_m");
      // Rapier heightfields lie in local x–z with heights along +y; a quarter turn about x puts +y on +z.
      return RAPIER.ColliderDesc.heightfield(1, 1, new Float32Array([0, 0, 0, 0]), { x: spec.shape.size_m, y: 1, z: spec.shape.size_m }, RAPIER.HeightFieldFlags.FIX_INTERNAL_EDGES)
        .setRotation({ x: Math.SQRT1_2, y: 0, z: 0, w: Math.SQRT1_2 });
    }
    if (spec.shape.type === "convexHull") {
      if (spec.shape.points_m.length < 4) throw new RangeError("convexHull needs at least four points");
      spec.shape.points_m.forEach((p, i) => validateVector(p, `points_m[${i}]`));
      const hull = RAPIER.ColliderDesc.convexHull(new Float32Array(spec.shape.points_m.flatMap((p) => [p.x, p.y, p.z])));
      if (hull === null) throw new RangeError("convexHull points are degenerate (flat or coincident)");
      return hull;
    }
    validateVector(spec.shape.halfExtents_m, "halfExtents_m");
    assertPositive(spec.shape.halfExtents_m.x, "halfExtents_m.x");
    assertPositive(spec.shape.halfExtents_m.y, "halfExtents_m.y");
    assertPositive(spec.shape.halfExtents_m.z, "halfExtents_m.z");
    return RAPIER.ColliderDesc.cuboid(
      spec.shape.halfExtents_m.x,
      spec.shape.halfExtents_m.y,
      spec.shape.halfExtents_m.z,
    );
  }

  private requireBody(id: string): InstanceType<typeof RAPIER.RigidBody> {
    const body = this.bodies.get(id);
    if (body === undefined) throw new Error(`unknown body: ${id}`);
    return body;
  }

  private assertOpen(): void {
    if (this.closed) throw new Error("physics world has been disposed");
  }
}

const identityRotation = { x: 0, y: 0, z: 0, w: 1 };

function boxInertia(mass_kg: number, shape: ColliderShape): Vector3 {
  if (shape.type === "ground") throw new RangeError("ground has no inertia (it must be fixed)");
  if (shape.type === "convexHull") {
    const span = (axis: "x" | "y" | "z") => Math.max(...shape.points_m.map((p) => p[axis])) - Math.min(...shape.points_m.map((p) => p[axis]));
    const [x, y, z] = [span("x"), span("y"), span("z")];
    return { x: (mass_kg * (y * y + z * z)) / 12, y: (mass_kg * (x * x + z * z)) / 12, z: (mass_kg * (x * x + y * y)) / 12 };
  }
  const x = shape.type === "box" ? shape.halfExtents_m.x * 2 : shape.radius_m * 2;
  const y = shape.type === "box" ? shape.halfExtents_m.y * 2 : shape.radius_m * 2;
  const z = shape.type === "box" ? shape.halfExtents_m.z * 2 : shape.type === "cylinder" ? shape.halfHeight_m * 2 : shape.radius_m * 2;
  return {
    x: (mass_kg * (y * y + z * z)) / 12,
    y: (mass_kg * (x * x + z * z)) / 12,
    z: (mass_kg * (x * x + y * y)) / 12,
  };
}

function normalizeQuaternion(q: Quaternion): Quaternion {
  const n = Math.hypot(q.x, q.y, q.z, q.w);
  if (!Number.isFinite(n) || n === 0) throw new RangeError("rotation must be a non-zero finite quaternion");
  return { x: q.x / n, y: q.y / n, z: q.z / n, w: q.w / n };
}

function validateVector(value: Vector3, name: string): void {
  if (![value.x, value.y, value.z].every(Number.isFinite)) {
    throw new RangeError(`${name} must contain finite components`);
  }
}

function normalizeAxis(axis: Vector3, name: string): Vector3 {
  validateVector(axis, name);
  const magnitude = Math.hypot(axis.x, axis.y, axis.z);
  if (magnitude === 0) {
    throw new RangeError(`${name} must be non-zero`);
  }
  return { x: axis.x / magnitude, y: axis.y / magnitude, z: axis.z / magnitude };
}

let rapierInitialization: Promise<void> | undefined;

function initializeRapier(): Promise<void> {
  rapierInitialization ??= RAPIER.init();
  return rapierInitialization;
}

function addLoads(
  current: ConnectionLoad | undefined,
  next: ConnectionLoad,
): ConnectionLoad {
  return {
    tension_N: (current?.tension_N ?? 0) + (next.tension_N ?? 0),
    shear_N: (current?.shear_N ?? 0) + (next.shear_N ?? 0),
    torque_Nm: (current?.torque_Nm ?? 0) + (next.torque_Nm ?? 0),
    tensionImpulse_Ns:
      (current?.tensionImpulse_Ns ?? 0) + (next.tensionImpulse_Ns ?? 0),
    shearImpulse_Ns:
      (current?.shearImpulse_Ns ?? 0) + (next.shearImpulse_Ns ?? 0),
    torqueImpulse_Nms:
      (current?.torqueImpulse_Nms ?? 0) + (next.torqueImpulse_Nms ?? 0),
  };
}
