import * as THREE from "three";

/**
 * @typedef {Object} LiftPointConfig
 * @property {string} [id]
 * @property {{ x: number, y: number, z?: number }} local
 */

/**
 * Side-scroller rigid body with configurable lift points.
 * Physics in XY; Z locked. Ground uses impulse contacts so boxes
 * bounce, tip, and roll instead of skating flat.
 */
export class Liftable {
  /**
   * @param {object} opts
   * @param {THREE.Scene} opts.scene
   * @param {number} [opts.x]
   * @param {number} [opts.y]
   * @param {{ x: number, y: number, z?: number }} [opts.size]
   * @param {number} [opts.mass]
   * @param {number} [opts.color]
   * @param {LiftPointConfig[]} [opts.liftPoints]
   * @param {string} [opts.name]
   */
  constructor({
    scene,
    x = 0,
    y = 2,
    size = { x: 1.6, y: 1.2, z: 1.2 },
    mass = 2.5,
    color = 0xc2a05a,
    liftPoints = [{ id: "center", local: { x: 0, y: 0.55, z: 0 } }],
    name = "crate",
    targetZone = null,
  }) {
    this.name = name;
    /** @type {string | null} Zone id this cargo must be delivered to */
    this.targetZone = targetZone;
    this.delivered = false;
    this.size = {
      x: size.x,
      y: size.y,
      z: size.z ?? size.x,
    };
    this.half = {
      x: this.size.x * 0.5,
      y: this.size.y * 0.5,
      z: this.size.z * 0.5,
    };
    this.mass = mass;
    this.invMass = mass > 0 ? 1 / mass : 0;
    this.inertia =
      (mass * (this.size.x * this.size.x + this.size.y * this.size.y)) / 12;
    this.invInertia = this.inertia > 0 ? 1 / this.inertia : 0;

    this.position = new THREE.Vector3(x, y, 0);
    this.velocity = new THREE.Vector3();
    this.angle = 0;
    this.omega = 0;

    this.gravity = 28;
    // Light air drag — preserve free-fall spin
    this.linearDrag = 0.999;
    this.angularDrag = 0.998;
    this.restitution = 0.28;
    this.friction = 0.55; // Coulomb μ
    this.rollingFriction = 0.04; // small opposing torque when rolling
    this.slop = 0.01; // penetration allowance
    this.baumgarte = 0.2; // positional bias factor

    /** @type {{ id: string, local: THREE.Vector3, mesh: THREE.Object3D }[]} */
    this.liftPoints = [];
    /** @type {Map<string, import("./rope.js").Rope>} */
    this.attachments = new Map();

    /** Last world velocity of a lift point (for drop impulse). */
    this._prevLiftWorld = new Map();

    this.group = new THREE.Group();
    scene.add(this.group);

    this._tmp = new THREE.Vector3();
    this._tmp2 = new THREE.Vector3();

    this._buildMesh(color);
    this._setupLiftPoints(liftPoints);
    this._syncMesh();
  }

  _buildMesh(color) {
    const bodyMat = new THREE.MeshStandardMaterial({
      color,
      roughness: 0.75,
      metalness: 0.08,
    });
    const body = new THREE.Mesh(
      new THREE.BoxGeometry(this.size.x, this.size.y, this.size.z),
      bodyMat
    );
    body.castShadow = true;
    body.receiveShadow = true;
    this.group.add(body);

    const edge = new THREE.LineSegments(
      new THREE.EdgesGeometry(
        new THREE.BoxGeometry(this.size.x, this.size.y, this.size.z)
      ),
      new THREE.LineBasicMaterial({ color: 0x2a2010 })
    );
    this.group.add(edge);
  }

  /**
   * @param {LiftPointConfig[]} defs
   */
  _setupLiftPoints(defs) {
    const ringMat = new THREE.MeshStandardMaterial({
      color: 0xdddddd,
      metalness: 0.7,
      roughness: 0.35,
    });
    const postMat = new THREE.MeshStandardMaterial({
      color: 0x555555,
      metalness: 0.5,
      roughness: 0.5,
    });

    defs.forEach((def, i) => {
      const id = def.id ?? `lift_${i}`;
      const local = new THREE.Vector3(
        def.local.x,
        def.local.y,
        def.local.z ?? 0
      );

      const marker = new THREE.Group();
      const post = new THREE.Mesh(
        new THREE.CylinderGeometry(0.04, 0.05, 0.18, 8),
        postMat
      );
      post.position.y = 0.02;
      marker.add(post);
      const ring = new THREE.Mesh(
        new THREE.TorusGeometry(0.14, 0.035, 8, 16),
        ringMat
      );
      ring.rotation.x = Math.PI / 2;
      ring.position.y = 0.16;
      marker.add(ring);
      marker.position.copy(local);
      this.group.add(marker);

      this.liftPoints.push({ id, local, mesh: marker });
    });
  }

  getLiftPointWorld(idOrIndex, out = new THREE.Vector3()) {
    const lp =
      typeof idOrIndex === "number"
        ? this.liftPoints[idOrIndex]
        : this.liftPoints.find((p) => p.id === idOrIndex);
    if (!lp) return out.copy(this.position);
    return this.localToWorld(lp.local, out);
  }

  localToWorld(local, out = new THREE.Vector3()) {
    const c = Math.cos(this.angle);
    const s = Math.sin(this.angle);
    out.set(
      this.position.x + local.x * c - local.y * s,
      this.position.y + local.x * s + local.y * c,
      this.position.z + (local.z || 0)
    );
    return out;
  }

  /** World velocity of a body point (local offset). */
  pointVelocityLocal(local, out = { x: 0, y: 0 }) {
    const c = Math.cos(this.angle);
    const s = Math.sin(this.angle);
    const rx = local.x * c - local.y * s;
    const ry = local.x * s + local.y * c;
    // v + ω × r  (ω out of plane): (-ω*ry, ω*rx)
    out.x = this.velocity.x - this.omega * ry;
    out.y = this.velocity.y + this.omega * rx;
    return out;
  }

  isLiftPointFree(id) {
    return !this.attachments.has(id);
  }

  /**
   * @param {string} liftPointId
   * @param {import("./rope.js").Rope} rope
   */
  attach(liftPointId, rope) {
    if (this.attachments.has(liftPointId)) return false;
    if (rope.cargo) return false;
    this.attachments.set(liftPointId, rope);
    rope.cargo = { liftable: this, liftPointId };
    rope.hookOpen = false;
    rope.freewheeling = false;
    this.getLiftPointWorld(liftPointId, this._tmp);
    this._prevLiftWorld.set(liftPointId, this._tmp.clone());
    return true;
  }

  /**
   * @param {string} liftPointId
   * @param {import("./rope.js").Rope} [rope]
   */
  detach(liftPointId, rope) {
    const attached = this.attachments.get(liftPointId);
    if (!attached) return;
    if (rope && attached !== rope) return;

    // Preserve swing: add residual lift-point motion as a parting impulse
    this.getLiftPointWorld(liftPointId, this._tmp);
    const prev = this._prevLiftWorld.get(liftPointId);
    if (prev) {
      const vx = (this._tmp.x - prev.x) * 30; // ~1/dt-ish boost from recent motion
      const vy = (this._tmp.y - prev.y) * 30;
      const c = Math.cos(this.angle);
      const s = Math.sin(this.angle);
      const lp = this.liftPoints.find((p) => p.id === liftPointId);
      if (lp) {
        const rx = lp.local.x * c - lp.local.y * s;
        const ry = lp.local.x * s + lp.local.y * c;
        // Blend COM velocity toward point velocity (release snap)
        this.velocity.x = this.velocity.x * 0.65 + vx * 0.35;
        this.velocity.y = this.velocity.y * 0.65 + vy * 0.35;
        // Torque from lateral release at the ring
        const kick = (rx * (vy - this.velocity.y) - ry * (vx - this.velocity.x)) * 0.15;
        this.omega += kick * this.invInertia * this.mass;
      }
    }
    this._prevLiftWorld.delete(liftPointId);

    this.attachments.delete(liftPointId);
    if (attached.cargo?.liftable === this) {
      attached.cargo = null;
    }
  }

  detachAll() {
    for (const [id, rope] of [...this.attachments.entries()]) {
      this.detach(id, rope);
    }
  }

  get isAttached() {
    return this.attachments.size > 0;
  }

  /**
   * Track lift-point positions so drop can impart spin/velocity.
   * Call once per frame after constraints.
   */
  recordLiftHistory() {
    for (const [id] of this.attachments) {
      this.getLiftPointWorld(id, this._tmp);
      let prev = this._prevLiftWorld.get(id);
      if (!prev) {
        prev = this._tmp.clone();
        this._prevLiftWorld.set(id, prev);
      } else {
        prev.copy(this._tmp);
      }
    }
  }

  /**
   * @param {number} dt
   */
  integrate(dt) {
    this.velocity.y -= this.gravity * dt;

    // Less damping when free (in air / tumbling); a bit more when settled later
    this.velocity.x *= Math.pow(this.linearDrag, dt * 60);
    this.velocity.y *= Math.pow(this.linearDrag, dt * 60);
    this.omega *= Math.pow(this.angularDrag, dt * 60);

    // Cap wild spin a little for stability
    this.omega = THREE.MathUtils.clamp(this.omega, -18, 18);

    this.position.x += this.velocity.x * dt;
    this.position.y += this.velocity.y * dt;
    this.position.z = 0;
    this.angle += this.omega * dt;

    // Keep angle in a reasonable range for numeric comfort
    if (this.angle > Math.PI * 4 || this.angle < -Math.PI * 4) {
      this.angle = Math.atan2(Math.sin(this.angle), Math.cos(this.angle));
    }
  }

  applyRopeConstraintWithWinch(
    winchWorld,
    winchVel,
    liftPointId,
    maxLen,
    stiffness = 0.9
  ) {
    if (maxLen <= 1e-4) return;

    const lift = this.getLiftPointWorld(liftPointId, this._tmp);
    const dx = lift.x - winchWorld.x;
    const dy = lift.y - winchWorld.y;
    const dist = Math.hypot(dx, dy);
    if (dist <= maxLen || dist < 1e-6) return;

    const excess = dist - maxLen;
    const nx = dx / dist;
    const ny = dy / dist;
    const rx = lift.x - this.position.x;
    const ry = lift.y - this.position.y;
    const rCrossN = rx * ny - ry * nx;
    const invM = this.invMass + rCrossN * rCrossN * this.invInertia;
    if (invM < 1e-8) return;

    const corr = (excess * stiffness) / invM;
    this.position.x += -nx * corr * this.invMass;
    this.position.y += -ny * corr * this.invMass;
    this.angle += (rx * (-ny) - ry * (-nx)) * corr * this.invInertia;

    const lvX = this.velocity.x - this.omega * ry;
    const lvY = this.velocity.y + this.omega * rx;
    const relN = (lvX - winchVel.x) * nx + (lvY - winchVel.y) * ny;
    if (relN > 0) {
      const j = (-relN * 0.95) / invM;
      this.velocity.x += nx * j * this.invMass;
      this.velocity.y += ny * j * this.invMass;
      this.omega += rCrossN * j * this.invInertia;
    }
  }

  /**
   * Gather penetrating corners.
   * @param {(x: number) => number} getGroundHeight
   * @returns {{ x: number, y: number, rx: number, ry: number, pen: number }[]}
   */
  _groundContacts(getGroundHeight) {
    const corners = [
      [-this.half.x, -this.half.y],
      [this.half.x, -this.half.y],
      [-this.half.x, this.half.y],
      [this.half.x, this.half.y],
    ];
    const c = Math.cos(this.angle);
    const s = Math.sin(this.angle);
    /** @type {{ x: number, y: number, rx: number, ry: number, pen: number }[]} */
    const hits = [];

    for (const [lx, ly] of corners) {
      const rx = lx * c - ly * s;
      const ry = lx * s + ly * c;
      const wx = this.position.x + rx;
      const wy = this.position.y + ry;
      const floor = getGroundHeight(wx) + 0.02;
      const pen = floor - wy;
      if (pen > 0) {
        hits.push({ x: wx, y: floor, rx, ry, pen });
      }
    }
    return hits;
  }

  /**
   * Positional correction only (safe to run multiple times per frame).
   * @param {(x: number) => number} getGroundHeight
   */
  correctGroundPenetration(getGroundHeight) {
    const hits = this._groundContacts(getGroundHeight);
    if (!hits.length) return false;

    // Push out using average normal impulse direction (up) with torque
    // so a single-corner dig tips the box rather than floating the COM level.
    let totalPen = 0;
    for (const h of hits) totalPen += h.pen;
    if (totalPen < 1e-8) return false;

    for (const h of hits) {
      const w = h.pen / totalPen;
      const pen = Math.max(0, h.pen - this.slop);
      if (pen <= 0) continue;

      // Effective mass for normal (0,1)
      const nx = 0;
      const ny = 1;
      const rCrossN = h.rx * ny - h.ry * nx; // = rx
      const invM = this.invMass + rCrossN * rCrossN * this.invInertia;
      const corr = (pen * this.baumgarte * w) / invM;

      this.position.x += nx * corr * this.invMass;
      this.position.y += ny * corr * this.invMass;
      this.angle += rCrossN * corr * this.invInertia;
    }
    return true;
  }

  /**
   * Velocity-level ground response with friction → rolling / tipping.
   * Call once per frame after penetration fixes.
   * @param {(x: number) => number} getGroundHeight
   */
  resolveGroundVelocity(getGroundHeight) {
    const hits = this._groundContacts(getGroundHeight);
    if (!hits.length) return;

    const nx = 0;
    const ny = 1;
    const tx = 1;
    const ty = 0;

    // Resolve each contact; scale by 1/n so multi-corner doesn't explode
    const scale = 1 / hits.length;

    for (const h of hits) {
      // Relative velocity at contact: v + ω×r
      const rvx = this.velocity.x - this.omega * h.ry;
      const rvy = this.velocity.y + this.omega * h.rx;

      const vn = rvx * nx + rvy * ny;
      // Only when closing or resting with penetration bias already applied
      if (vn > 0.05) continue;

      const rCrossN = h.rx * ny - h.ry * nx;
      const invMn = this.invMass + rCrossN * rCrossN * this.invInertia;
      if (invMn < 1e-10) continue;

      // Normal impulse (bounce)
      let jn = (-(1 + this.restitution) * vn) / invMn;
      jn *= scale;
      if (jn < 0) jn = 0;

      this.velocity.x += nx * jn * this.invMass;
      this.velocity.y += ny * jn * this.invMass;
      this.omega += rCrossN * jn * this.invInertia;

      // Recompute tangential after normal
      const rvx2 = this.velocity.x - this.omega * h.ry;
      const rvy2 = this.velocity.y + this.omega * h.rx;
      const vt = rvx2 * tx + rvy2 * ty;

      const rCrossT = h.rx * ty - h.ry * tx; // = -ry
      const invMt = this.invMass + rCrossT * rCrossT * this.invInertia;

      // Friction impulse — this is what makes boxes roll/tumble instead of skate
      let jt = -vt / invMt;
      jt *= scale;
      const maxF = this.friction * jn;
      // Static friction floor so slow contacts still couple spin
      const maxF2 = Math.max(maxF, this.friction * this.mass * 2 * scale);
      jt = THREE.MathUtils.clamp(jt, -maxF2, maxF2);

      this.velocity.x += tx * jt * this.invMass;
      this.velocity.y += ty * jt * this.invMass;
      this.omega += rCrossT * jt * this.invInertia;
    }

    // Light rolling resistance when mostly on the ground and spinning
    if (hits.length >= 1) {
      this.omega *= 1 - this.rollingFriction;
      // If nearly stopped and nearly flat-ish, gently settle (not a hard snap)
      const speed = Math.hypot(this.velocity.x, this.velocity.y);
      if (speed < 0.35 && Math.abs(this.omega) < 0.8 && hits.length >= 2) {
        const snapped =
          Math.round(this.angle / (Math.PI / 2)) * (Math.PI / 2);
        const diff = snapped - this.angle;
        // Only ease when already close to a face
        if (Math.abs(diff) < 0.2) {
          this.angle += diff * 0.08;
          this.omega *= 0.85;
          this.velocity.x *= 0.9;
        }
      }
    }
  }

  /**
   * @deprecated use correctGroundPenetration + resolveGroundVelocity
   * @param {(x: number) => number} getGroundHeight
   */
  collideGround(getGroundHeight) {
    this.correctGroundPenetration(getGroundHeight);
    this.resolveGroundVelocity(getGroundHeight);
  }

  /**
   * @param {Liftable} other
   */
  collideBox(other) {
    const dx = other.position.x - this.position.x;
    const dy = other.position.y - this.position.y;
    const r =
      Math.hypot(this.half.x, this.half.y) +
      Math.hypot(other.half.x, other.half.y);
    if (dx * dx + dy * dy > r * r) return;

    const a = this.getWorldAABB();
    const b = other.getWorldAABB();
    const overlapX = Math.min(a.maxX, b.maxX) - Math.max(a.minX, b.minX);
    const overlapY = Math.min(a.maxY, b.maxY) - Math.max(a.minY, b.minY);
    if (overlapX <= 0 || overlapY <= 0) return;

    const totalMass = this.mass + other.mass;
    if (overlapX < overlapY) {
      const push = overlapX * 0.5;
      const dir = dx >= 0 ? 1 : -1;
      const w1 = other.mass / totalMass;
      const w2 = this.mass / totalMass;
      this.position.x -= dir * push * w1 * 2;
      other.position.x += dir * push * w2 * 2;

      // Impart spin when sideswipe
      const relVx = this.velocity.x - other.velocity.x;
      this.omega -= relVx * 0.15 * w1;
      other.omega += relVx * 0.15 * w2;

      const v1 = this.velocity.x;
      const v2 = other.velocity.x;
      this.velocity.x = v1 * 0.35 + v2 * 0.35;
      other.velocity.x = v2 * 0.35 + v1 * 0.35;
    } else {
      const push = overlapY * 0.5;
      const dir = dy >= 0 ? 1 : -1;
      const w1 = other.mass / totalMass;
      const w2 = this.mass / totalMass;
      this.position.y -= dir * push * w1 * 2;
      other.position.y += dir * push * w2 * 2;

      // Top impact offset from centers → tumble
      const offset = dx * 0.5;
      if (dir > 0) {
        if (other.velocity.y < 0) other.velocity.y *= -0.15;
        other.omega += -offset * Math.abs(other.velocity.y) * 0.08;
        this.omega += offset * 0.05;
      } else {
        if (this.velocity.y < 0) this.velocity.y *= -0.15;
        this.omega += offset * Math.abs(this.velocity.y) * 0.08;
        other.omega -= offset * 0.05;
      }
    }
  }

  getWorldAABB() {
    const c = Math.cos(this.angle);
    const s = Math.sin(this.angle);
    const hx = this.half.x;
    const hy = this.half.y;
    const ex = Math.abs(c) * hx + Math.abs(s) * hy;
    const ey = Math.abs(s) * hx + Math.abs(c) * hy;
    return {
      minX: this.position.x - ex,
      maxX: this.position.x + ex,
      minY: this.position.y - ey,
      maxY: this.position.y + ey,
    };
  }

  nearestFreeLiftPoint(worldPos, radius = 0.55) {
    let best = null;
    for (const lp of this.liftPoints) {
      if (this.attachments.has(lp.id)) continue;
      this.getLiftPointWorld(lp.id, this._tmp2);
      const d = this._tmp2.distanceTo(worldPos);
      if (d <= radius && (!best || d < best.dist)) {
        best = { id: lp.id, dist: d };
      }
    }
    return best;
  }

  _syncMesh() {
    this.group.position.copy(this.position);
    this.group.rotation.set(0, 0, this.angle);
  }

  finalize() {
    this.recordLiftHistory();
    this._syncMesh();
  }

  dispose() {
    this.detachAll();
    this.group.removeFromParent();
    this.group.traverse((o) => {
      if (o.geometry) o.geometry.dispose();
      if (o.material) {
        if (Array.isArray(o.material)) o.material.forEach((m) => m.dispose());
        else o.material.dispose();
      }
    });
  }
}
