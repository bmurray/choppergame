import * as THREE from "three";

/**
 * @typedef {Object} LiftPointConfig
 * @property {string} [id]
 * @property {{ x: number, y: number, z?: number }} local
 */

/**
 * Side-scroller rigid body with lift points, fragility, and precision snap-lock.
 */
export class Liftable {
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
    fragility = 0,
    precision = null,
  }) {
    this.scene = scene;
    this.name = name;
    this.targetZone = targetZone;
    this.precision = precision
      ? {
          x: precision.x,
          y: precision.y ?? null,
          // Crates always sit upright (top up) — ignore sideways targets
          angle: 0,
          posTol: precision.posTol ?? 1.5,
          angleTol: precision.angleTol ?? 0.4,
          zoneId: precision.zoneId ?? null,
        }
      : null;

    this.delivered = false;
    this.locked = false;
    this.broken = false;
    this.fragility = Math.max(0, fragility);
    this.integrity = 1;
    this._peakY = y;
    this._baseColor = color;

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
    this.linearDrag = 0.999;
    this.angularDrag = 0.998;
    this.restitution = 0.28;
    this.friction = 0.55;
    this.rollingFriction = 0.04;
    this.slop = 0.01;
    this.baumgarte = 0.2;

    /** @type {{ id: string, local: THREE.Vector3, mesh: THREE.Object3D }[]} */
    this.liftPoints = [];
    /** @type {Map<string, import("./rope.js").Rope>} */
    this.attachments = new Map();
    this._prevLiftWorld = new Map();

    this.group = new THREE.Group();
    scene.add(this.group);

    this._tmp = new THREE.Vector3();
    this._tmp2 = new THREE.Vector3();
    this._ghost = null;
    this._bodyMat = null;

    this._buildMesh(color);
    this._setupLiftPoints(liftPoints);
    if (this.precision) this._buildPrecisionGhost();
    this._syncMesh();
  }

  get needsDelivery() {
    return !!(this.targetZone || this.precision);
  }

  get isStatic() {
    return this.locked || this.broken;
  }

  get isAttached() {
    return this.attachments.size > 0;
  }

  _buildMesh(color) {
    this._bodyMat = new THREE.MeshStandardMaterial({
      color,
      roughness: 0.75,
      metalness: 0.08,
      emissive: 0x000000,
      emissiveIntensity: 0,
    });
    const body = new THREE.Mesh(
      new THREE.BoxGeometry(this.size.x, this.size.y, this.size.z),
      this._bodyMat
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

  _buildPrecisionGhost() {
    const ghostMat = new THREE.MeshBasicMaterial({
      color: 0x7ec8ff,
      transparent: true,
      opacity: 0.28,
      depthWrite: false,
      wireframe: true,
    });
    this._ghost = new THREE.Mesh(
      new THREE.BoxGeometry(this.size.x * 1.02, this.size.y * 1.02, this.size.z * 1.02),
      ghostMat
    );
    this.scene.add(this._ghost);
    this.updatePrecisionGhost(() => 0);
  }

  /**
   * @param {(x: number) => number} getGroundHeight
   */
  /** Half-extent along world-up for orientation (COM height when resting). */
  restHalfHeight(angle = this.angle) {
    const c = Math.abs(Math.cos(angle));
    const s = Math.abs(Math.sin(angle));
    return s * this.half.x + c * this.half.y;
  }

  /**
   * Target COM Y for precision pose (on raised pad slab).
   * @param {(x: number) => number} getGroundHeight
   */
  /**
   * @param {(x: number) => number} getGroundHeight
   * @param {import("./zones.js").ZoneSystem | null} [zones]
   */
  precisionTargetY(getGroundHeight, zones = null) {
    if (this.precision.y != null) return this.precision.y;
    let padTop = getGroundHeight(this.precision.x);
    if (zones && this.precision.zoneId) {
      const zTop = zones.topYFor(this.precision.zoneId);
      if (zTop != null) padTop = zTop;
    } else if (zones) {
      padTop = Math.max(padTop, zones.supportHeight(this.precision.x));
    }
    return padTop + this.restHalfHeight(this.precision.angle);
  }

  updatePrecisionGhost(getGroundHeight, zones = null) {
    if (!this._ghost || !this.precision) return;
    const y = this.precisionTargetY(getGroundHeight, zones);
    this._ghost.position.set(this.precision.x, y, 0);
    this._ghost.rotation.z = this.precision.angle;
    this._ghost.visible = !this.locked && !this.broken;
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

  isLiftPointFree(id) {
    return !this.attachments.has(id);
  }

  attach(liftPointId, rope) {
    if (this.isStatic || this.locked) return false;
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

  detach(liftPointId, rope) {
    const attached = this.attachments.get(liftPointId);
    if (!attached) return;
    if (rope && attached !== rope) return;

    this.getLiftPointWorld(liftPointId, this._tmp);
    const prev = this._prevLiftWorld.get(liftPointId);
    if (prev && this.invMass > 0) {
      const vx = (this._tmp.x - prev.x) * 30;
      const vy = (this._tmp.y - prev.y) * 30;
      const c = Math.cos(this.angle);
      const s = Math.sin(this.angle);
      const lp = this.liftPoints.find((p) => p.id === liftPointId);
      if (lp) {
        const rx = lp.local.x * c - lp.local.y * s;
        const ry = lp.local.x * s + lp.local.y * c;
        this.velocity.x = this.velocity.x * 0.65 + vx * 0.35;
        this.velocity.y = this.velocity.y * 0.65 + vy * 0.35;
        const kick =
          (rx * (vy - this.velocity.y) - ry * (vx - this.velocity.x)) * 0.15;
        this.omega += kick * this.invInertia * this.mass;
      }
    }
    this._prevLiftWorld.delete(liftPointId);
    this.attachments.delete(liftPointId);
    if (attached.cargo?.liftable === this) attached.cargo = null;
  }

  detachAll() {
    for (const [id, rope] of [...this.attachments.entries()]) {
      this.detach(id, rope);
    }
  }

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
   * @param {number} impactSpeed
   */
  applyImpact(impactSpeed) {
    if (this.fragility <= 0 || this.locked || this.broken) return;
    const soft = 4.0;
    if (impactSpeed < soft) return;
    const over = impactSpeed - soft;
    const fallBonus = Math.max(0, this._peakY - this.position.y - 2.5) * 0.1;
    const dmg = (over * 0.1 + fallBonus) * this.fragility;
    this.integrity -= dmg;
    this._flashDamage();
    if (this.integrity <= 0) this.breakApart();
  }

  _flashDamage() {
    if (!this._bodyMat) return;
    const t = THREE.MathUtils.clamp(1 - this.integrity, 0, 1);
    const c = new THREE.Color(this._baseColor);
    c.lerp(new THREE.Color(0x3a1010), t * 0.9);
    this._bodyMat.color.copy(c);
    this._bodyMat.emissive.setHex(0x550000);
    this._bodyMat.emissiveIntensity = 0.12 + t * 0.6;
  }

  breakApart() {
    if (this.broken) return;
    this.broken = true;
    this.integrity = 0;
    this.detachAll();
    this.velocity.set(0, 0, 0);
    this.omega = 0;
    this.invMass = 0;
    this.invInertia = 0;
    if (this._bodyMat) {
      this._bodyMat.color.setHex(0x2a1212);
      this._bodyMat.emissive.setHex(0x330000);
      this._bodyMat.emissiveIntensity = 0.4;
      this._bodyMat.transparent = true;
      this._bodyMat.opacity = 0.8;
    }
    this.group.scale.set(1.04, 0.82, 1.04);
    if (this._ghost) this._ghost.visible = false;
  }

  lockAt(x, y, angle) {
    if (this.locked || this.broken) return;
    this.detachAll();
    this.locked = true;
    this.delivered = true;
    this.position.set(x, y, 0);
    this.angle = angle;
    this.velocity.set(0, 0, 0);
    this.omega = 0;
    this.invMass = 0;
    this.invInertia = 0;
    if (this._bodyMat) {
      this._bodyMat.emissive.setHex(0x145030);
      this._bodyMat.emissiveIntensity = 0.4;
    }
    if (this._ghost) this._ghost.visible = false;
    this._syncMesh();
  }

  /**
   * @param {(x: number) => number} getGroundHeight
   */
  /**
   * Extra drag while on a hook: air resistance when swinging, skid friction when grounded.
   * @param {(x: number) => number} getGroundHeight
   * @param {number} dt
   */
  applyHookedDrag(getGroundHeight, dt) {
    if (this.isStatic || !this.isAttached) return;

    const ground = getGroundHeight(this.position.x);
    const bottom = this.getWorldAABB().minY;
    const onGround = bottom <= ground + 0.3;

    if (onGround) {
      // Sliding on dirt while hooked — heavy friction (dragging)
      this.velocity.x *= Math.exp(-5.5 * dt);
      this.omega *= Math.exp(-4 * dt);
      if (this.velocity.y > 0) this.velocity.y *= Math.exp(-3 * dt);
    } else {
      // Swinging in air — quadratic-ish damping
      const spd = Math.hypot(this.velocity.x, this.velocity.y);
      const air = 0.9 + spd * 0.08;
      this.velocity.x *= Math.exp(-air * dt);
      this.velocity.y *= Math.exp(-air * 0.55 * dt);
      this.omega *= Math.exp(-1.8 * dt);
    }
  }

  /**
   * Upright-only precision: magnet + snap to (x, upright, pad).
   * @param {(x: number) => number} getGroundHeight
   * @param {import("./zones.js").ZoneSystem | null} [zones]
   */

  /**
   * If world point is inside this box, return push-out correction (world delta)
   * and surface normal. Otherwise null.
   * @param {THREE.Vector3} worldPoint
   * @returns {{ correction: THREE.Vector3, normal: THREE.Vector3, depth: number } | null}
   */
  resolvePointPenetration(worldPoint) {
    if (this.broken) return null;
    const c = Math.cos(this.angle);
    const s = Math.sin(this.angle);
    const dx = worldPoint.x - this.position.x;
    const dy = worldPoint.y - this.position.y;
    // world → local
    let lx = c * dx + s * dy;
    let ly = -s * dx + c * dy;
    const hx = this.half.x;
    const hy = this.half.y;

    // Outside expanded box (small skin)
    const skin = 0.04;
    if (Math.abs(lx) > hx + skin || Math.abs(ly) > hy + skin) return null;

    // Outside exact box but in skin: still push if deep enough into skin
    if (Math.abs(lx) >= hx && Math.abs(ly) >= hy) return null;
    if (Math.abs(lx) >= hx && Math.abs(ly) < hy) {
      // only in x-slab outside
      if (Math.abs(lx) > hx + skin) return null;
    }

    const inside =
      Math.abs(lx) <= hx + 0.001 && Math.abs(ly) <= hy + 0.001;
    if (!inside && Math.abs(lx) > hx && Math.abs(ly) > hy) return null;

    // Penetration depths (positive = how far inside)
    const penX = hx - Math.abs(lx);
    const penY = hy - Math.abs(ly);

    let nlx = 0;
    let nly = 0;
    let depth = 0;
    if (penX < penY) {
      depth = penX + 0.02;
      nlx = lx >= 0 ? 1 : -1;
      nly = 0;
      lx = nlx * hx;
    } else {
      depth = penY + 0.02;
      nlx = 0;
      nly = ly >= 0 ? 1 : -1;
      ly = nly * hy;
    }

    // local → world for out point and normal
    const outX = this.position.x + c * lx - s * ly;
    const outY = this.position.y + s * lx + c * ly;
    const nx = c * nlx - s * nly;
    const ny = s * nlx + c * nly;

    return {
      correction: new THREE.Vector3(outX - worldPoint.x, outY - worldPoint.y, 0),
      normal: new THREE.Vector3(nx, ny, 0),
      depth,
    };
  }

  tryPrecisionSnap(getGroundHeight, zones = null) {
    if (!this.precision || this.locked || this.broken || this.isAttached) {
      return false;
    }
    const tx = this.precision.x;
    const ty = this.precisionTargetY(getGroundHeight, zones);
    // Always upright — never lock on a side
    const ta = 0;
    const posTol = this.precision.posTol;
    const angTol = this.precision.angleTol;

    const adx = Math.abs(this.position.x - tx);
    const ady = Math.abs(this.position.y - ty);

    // Smallest angle to upright (0), not to sideways faces
    let dang = this.angle;
    while (dang > Math.PI) dang -= Math.PI * 2;
    while (dang < -Math.PI) dang += Math.PI * 2;
    // Map into [-π, π]; upright is 0 (top up). Reject near ±π/2 (on side).
    const dangAbs = Math.abs(dang);
    // Distance to nearest upright: 0 or ±π (upside-down still "vertical" but not top-up)
    // Only accept top-up: near 0
    const uprightErr = Math.min(dangAbs, Math.abs(dangAbs - Math.PI * 2));

    const floor = getGroundHeight(this.position.x);
    const bottom = this.getWorldAABB().minY;
    const nearPad = bottom <= floor + 0.75;

    // Magnet only when already roughly upright — don't spin crates 90°
    if (nearPad && adx < posTol * 1.25 && uprightErr < Math.max(0.55, angTol * 1.4)) {
      let toA = -this.angle; // toward 0
      while (toA > Math.PI) toA -= Math.PI * 2;
      while (toA < -Math.PI) toA += Math.PI * 2;
      this.position.x += (tx - this.position.x) * 0.2;
      this.position.y += (ty - this.position.y) * 0.16;
      this.angle += toA * 0.12;
      this.velocity.x *= 0.62;
      this.velocity.y *= 0.68;
      this.omega *= 0.5;
    }

    // Must be close on X — don't snap from the wrong side of the map
    if (adx > posTol) return false;
    if (ady > posTol * 0.9 + 0.5) return false;
    if (uprightErr > angTol) return false;
    if (!nearPad) return false;

    const speed = Math.hypot(this.velocity.x, this.velocity.y);
    if (speed > 6 || Math.abs(this.omega) > 5) return false;

    // Always lock upright
    this.lockAt(tx, ty, 0);
    return true;
  }

  /**
   * @param {number} dt
   * @param {(x: number) => number} [getGroundHeight]
   */
  integrate(dt, getGroundHeight) {
    if (this.isStatic) return;

    this.velocity.y -= this.gravity * dt;
    this.velocity.x *= Math.pow(this.linearDrag, dt * 60);
    this.velocity.y *= Math.pow(this.linearDrag, dt * 60);
    this.omega *= Math.pow(this.angularDrag, dt * 60);
    this.omega = THREE.MathUtils.clamp(this.omega, -18, 18);

    this.position.x += this.velocity.x * dt;
    this.position.y += this.velocity.y * dt;
    this.position.z = 0;
    this.angle += this.omega * dt;

    if (this.angle > Math.PI * 4 || this.angle < -Math.PI * 4) {
      this.angle = Math.atan2(Math.sin(this.angle), Math.cos(this.angle));
    }

    if (getGroundHeight && !this.isAttached) {
      const ground = getGroundHeight(this.position.x);
      if (this.getWorldAABB().minY > ground + 0.35) {
        this._peakY = Math.max(this._peakY, this.position.y);
      }
    } else if (this.isAttached) {
      this._peakY = this.position.y;
    }
  }

  applyRopeConstraintWithWinch(
    winchWorld,
    winchVel,
    liftPointId,
    maxLen,
    stiffness = 0.9
  ) {
    if (this.isStatic || maxLen <= 1e-4) return;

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

  _groundContacts(getGroundHeight) {
    const corners = [
      [-this.half.x, -this.half.y],
      [this.half.x, -this.half.y],
      [-this.half.x, this.half.y],
      [this.half.x, this.half.y],
    ];
    const c = Math.cos(this.angle);
    const s = Math.sin(this.angle);
    const hits = [];
    for (const [lx, ly] of corners) {
      const rx = lx * c - ly * s;
      const ry = lx * s + ly * c;
      const wx = this.position.x + rx;
      const wy = this.position.y + ry;
      const floor = getGroundHeight(wx) + 0.02;
      const pen = floor - wy;
      if (pen > 0) hits.push({ x: wx, y: floor, rx, ry, pen });
    }
    return hits;
  }

  correctGroundPenetration(getGroundHeight) {
    if (this.isStatic) return false;
    const hits = this._groundContacts(getGroundHeight);
    if (!hits.length) return false;
    let totalPen = 0;
    for (const h of hits) totalPen += h.pen;
    if (totalPen < 1e-8) return false;

    for (const h of hits) {
      const w = h.pen / totalPen;
      const pen = Math.max(0, h.pen - this.slop);
      if (pen <= 0) continue;
      const rCrossN = h.rx;
      const invM = this.invMass + rCrossN * rCrossN * this.invInertia;
      const corr = (pen * this.baumgarte * w) / invM;
      this.position.y += corr * this.invMass;
      this.angle += rCrossN * corr * this.invInertia;
    }
    return true;
  }

  resolveGroundVelocity(getGroundHeight) {
    if (this.isStatic) return;
    const hits = this._groundContacts(getGroundHeight);
    if (!hits.length) return;

    let worstImpact = 0;
    for (const h of hits) {
      const rvy = this.velocity.y + this.omega * h.rx;
      if (rvy < -worstImpact) worstImpact = -rvy;
    }
    if (worstImpact > 0.5) {
      this.applyImpact(worstImpact);
      this._peakY = this.position.y;
    }

    const nx = 0;
    const ny = 1;
    const tx = 1;
    const ty = 0;
    const scale = 1 / hits.length;

    for (const h of hits) {
      const rvx = this.velocity.x - this.omega * h.ry;
      const rvy = this.velocity.y + this.omega * h.rx;
      const vn = rvx * nx + rvy * ny;
      if (vn > 0.05) continue;

      const rCrossN = h.rx * ny - h.ry * nx;
      const invMn = this.invMass + rCrossN * rCrossN * this.invInertia;
      if (invMn < 1e-10) continue;

      let jn = (-(1 + this.restitution) * vn) / invMn;
      jn *= scale;
      if (jn < 0) jn = 0;

      this.velocity.x += nx * jn * this.invMass;
      this.velocity.y += ny * jn * this.invMass;
      this.omega += rCrossN * jn * this.invInertia;

      const rvx2 = this.velocity.x - this.omega * h.ry;
      const rvy2 = this.velocity.y + this.omega * h.rx;
      const vt = rvx2 * tx + rvy2 * ty;
      const rCrossT = h.rx * ty - h.ry * tx;
      const invMt = this.invMass + rCrossT * rCrossT * this.invInertia;
      let jt = (-vt / invMt) * scale;
      const maxF2 = Math.max(
        this.friction * jn,
        this.friction * this.mass * 2 * scale
      );
      jt = THREE.MathUtils.clamp(jt, -maxF2, maxF2);
      this.velocity.x += tx * jt * this.invMass;
      this.velocity.y += ty * jt * this.invMass;
      this.omega += rCrossT * jt * this.invInertia;
    }

    if (hits.length >= 1) {
      this.omega *= 1 - this.rollingFriction;
      const speed = Math.hypot(this.velocity.x, this.velocity.y);

      // Kill slow hillside creep from sampled ground heights
      if (speed < 1.6) {
        this.velocity.x *= 0.7;
        if (this.velocity.y > 0) this.velocity.y *= 0.8;
        this.omega *= 0.75;
      }
      if (speed < 0.45 && Math.abs(this.omega) < 0.9) {
        this.velocity.x = 0;
        this.velocity.y = 0;
        this.omega = 0;
        // Prefer upright (0) over lying on a side
        let snapped = 0;
        let best = Math.abs(this.angle);
        for (const cand of [0, Math.PI, -Math.PI]) {
          let d = this.angle - cand;
          while (d > Math.PI) d -= Math.PI * 2;
          while (d < -Math.PI) d += Math.PI * 2;
          if (Math.abs(d) < best) {
            best = Math.abs(d);
            snapped = cand === -Math.PI ? Math.PI : cand;
          }
        }
        // If nearly on side, still ease toward nearest flat upright/upside
        let diff = snapped - this.angle;
        while (diff > Math.PI) diff -= Math.PI * 2;
        while (diff < -Math.PI) diff += Math.PI * 2;
        if (Math.abs(diff) < 0.85) this.angle += diff * 0.3;
      }
    }
  }

  collideBox(other) {
    if (this.broken && other.broken) return;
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

    const staticA = this.isStatic;
    const staticB = other.isStatic;
    if (staticA && staticB) return;

    let wA = staticA ? 0 : other.mass;
    let wB = staticB ? 0 : this.mass;
    const sum = wA + wB || 1;
    wA /= sum;
    wB /= sum;

    if (overlapX < overlapY) {
      const push = overlapX;
      const dir = dx >= 0 ? 1 : -1;
      this.position.x -= dir * push * wA;
      other.position.x += dir * push * wB;
      if (staticA && !staticB) {
        if (Math.sign(other.velocity.x) === dir) other.velocity.x *= -0.25;
      } else if (staticB && !staticA) {
        if (Math.sign(this.velocity.x) === -dir) this.velocity.x *= -0.25;
      } else if (!staticA && !staticB) {
        const v1 = this.velocity.x;
        const v2 = other.velocity.x;
        this.velocity.x = v1 * 0.35 + v2 * 0.35;
        other.velocity.x = v2 * 0.35 + v1 * 0.35;
      }
    } else {
      const push = overlapY;
      const dir = dy >= 0 ? 1 : -1;
      this.position.y -= dir * push * wA;
      other.position.y += dir * push * wB;
      if (staticA && !staticB) {
        const impact = Math.max(0, -other.velocity.y);
        if (other.velocity.y < 0) other.velocity.y *= -0.12;
        other.applyImpact(impact);
      } else if (staticB && !staticA) {
        const impact = Math.max(0, -this.velocity.y);
        if (this.velocity.y < 0) this.velocity.y *= -0.12;
        this.applyImpact(impact);
      } else if (!staticA && !staticB) {
        if (dir > 0 && other.velocity.y < 0) other.velocity.y *= -0.15;
        if (dir < 0 && this.velocity.y < 0) this.velocity.y *= -0.15;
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
    if (this.isStatic) return null;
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
    if (!this.isStatic) this.recordLiftHistory();
    this._syncMesh();
  }

  dispose() {
    this.detachAll();
    if (this._ghost) {
      this._ghost.removeFromParent();
      this._ghost.geometry?.dispose();
      this._ghost.material?.dispose();
      this._ghost = null;
    }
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
