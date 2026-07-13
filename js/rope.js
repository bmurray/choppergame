import * as THREE from "three";

/**
 * Verlet rope with hook. Collides with ground; can pin end to cargo lift points.
 */
export class Rope {
  constructor({
    parent,
    side = "left",
    segments = 12,
    minLength = 0,
    maxLength = 7,
    initialLength = 0,
  }) {
    this.side = side;
    this.segmentCount = segments;
    this.minLength = minLength;
    this.maxLength = maxLength;
    this.length = initialLength;
    this.extendSpeed = 5;
    this.equalizeSpeed = 7;
    this.freewheelSpeed = 12;

    this.freewheeling = false;
    /** Seconds before a free hook can latch again after drop. */
    this.attachCooldown = 0;
    /** While true (release key held), this hook will not latch. */
    this.releaseHeld = false;
    /** Distance from cable end (last point) to grab tip along rope. */
    this.hookTipOffset = 0.22;
    /** @type {{ liftable: import("./cargo.js").Liftable, liftPointId: string } | null} */
    this.cargo = null;
    this.hookOpen = false;

    /** Optional world-space pin for the free end (lift point). */
    this._endPin = null;
    this._tipTarget = null;

    this.gravity = new THREE.Vector3(0, -28, 0);
    this.damping = 0.97;
    this.constraintIterations = 8;
    this.groundOffset = 0.08;

    /** @type {THREE.Vector3[]} */
    this.points = [];
    /** @type {THREE.Vector3[]} */
    this.prev = [];

    this.group = new THREE.Group();
    parent.add(this.group);

    this._tmp = new THREE.Vector3();
    this._tmp2 = new THREE.Vector3();
    this._up = new THREE.Vector3(0, 1, 0);
    this._down = new THREE.Vector3(0, -1, 0);
    this._deployedVisible = true;

    this._initPoints(new THREE.Vector3(0, 2, 0));
    this._buildVisuals();
    if (this.length <= 1e-4) this._setDeployedVisible(false);
  }

  _initPoints(attach) {
    this.points = [];
    this.prev = [];
    const n = this.segmentCount + 1;
    for (let i = 0; i < n; i++) {
      const t = i / this.segmentCount;
      const p = attach
        .clone()
        .add(new THREE.Vector3(0, -Math.max(this.length, 0) * t, 0));
      this.points.push(p);
      this.prev.push(p.clone());
    }
  }

  _buildVisuals() {
    const positions = new Float32Array((this.segmentCount + 1) * 3);
    this._ropeGeo = new THREE.BufferGeometry();
    this._ropeGeo.setAttribute(
      "position",
      new THREE.BufferAttribute(positions, 3)
    );
    this._ropeLine = new THREE.Line(
      this._ropeGeo,
      new THREE.LineBasicMaterial({ color: 0x2a2418 })
    );
    this.group.add(this._ropeLine);

    this._links = [];
    const linkMat = new THREE.MeshStandardMaterial({
      color: 0x3a3228,
      metalness: 0.35,
      roughness: 0.65,
    });
    for (let i = 0; i < this.segmentCount; i++) {
      const link = new THREE.Mesh(
        new THREE.CylinderGeometry(0.035, 0.035, 1, 6),
        linkMat
      );
      link.castShadow = true;
      this.group.add(link);
      this._links.push(link);
    }

    this.hook = new THREE.Group();
    const hookMat = new THREE.MeshStandardMaterial({
      color: 0x888888,
      metalness: 0.75,
      roughness: 0.3,
    });
    // Compact hook: tip at (0, -hookTipOffset, 0), mount at origin.
    // Short body so the cable end sits close to the lift ring.
    const tipY = -this.hookTipOffset;
    const stem = new THREE.Mesh(
      new THREE.CylinderGeometry(0.035, 0.04, this.hookTipOffset * 0.45, 8),
      hookMat
    );
    stem.position.y = tipY * 0.22;
    this.hook.add(stem);

    const curve = new THREE.Mesh(
      new THREE.TorusGeometry(0.1, 0.028, 8, 14, Math.PI * 1.15),
      hookMat
    );
    curve.rotation.x = Math.PI / 2;
    curve.rotation.z = Math.PI * 0.12;
    curve.position.set(0.06, tipY + 0.07, 0);
    this.hook.add(curve);

    const tip = new THREE.Mesh(new THREE.SphereGeometry(0.04, 8, 8), hookMat);
    tip.position.set(0.02, tipY, 0);
    this.hook.add(tip);

    this.hook.traverse((o) => {
      if (o.isMesh) o.castShadow = true;
    });
    this.group.add(this.hook);
  }

  /**
   * Release cargo (if any) and freewheel the winch.
   */
  drop() {
    if (this.cargo?.liftable) {
      this.cargo.liftable.detach(this.cargo.liftPointId, this);
    }
    this.cargo = null;
    this._endPin = null;
    this._tipTarget = null;
    this.hookOpen = true;
    this.freewheeling = false; // don't pay out; just release
    // Prevent instant re-latch while still overlapping the ring
    this.attachCooldown = 0.65;
  }

  /** True when this hook is allowed to pick up cargo. */
  get canAttach() {
    return (
      !this.cargo &&
      !this.releaseHeld &&
      !this.isStowed &&
      this.attachCooldown <= 0 &&
      this.length >= 0.35
    );
  }

  /**
   * @param {THREE.Vector3 | null} worldPos
   */
  setEndPin(worldPos) {
    if (!worldPos) {
      this._endPin = null;
      this._tipTarget = null;
      return;
    }
    if (!this._endPin) this._endPin = new THREE.Vector3();
    this._endPin.copy(worldPos);
  }

  winchToward(target, dt, speed = this.equalizeSpeed) {
    this.freewheeling = false;
    const goal = THREE.MathUtils.clamp(target, this.minLength, this.maxLength);
    const delta = goal - this.length;
    const step = Math.sign(delta) * speed * dt;
    if (Math.abs(step) >= Math.abs(delta)) {
      this.length = goal;
    } else {
      this.length += step;
    }
  }

  /**
   * @param {THREE.Vector3} attachWorld
   * @param {number} dt
   * @param {number} ropeAxis
   * @param {THREE.Vector3} [heliVelocity]
   * @param {(x: number, z: number) => number} [getGroundHeight]
   */
  update(attachWorld, dt, ropeAxis, heliVelocity, getGroundHeight) {
    if (this.releaseHeld) {
      // Keep blocked the whole time the release key is held
      this.attachCooldown = Math.max(this.attachCooldown, 0.15);
    } else if (this.attachCooldown > 0) {
      this.attachCooldown = Math.max(0, this.attachCooldown - dt);
    }

    let maxNow = this.maxLength;
    // Only clamp by hang-room when not carrying (cargo can be off the ground under winch)
    if (getGroundHeight && !this.cargo) {
      const gy = getGroundHeight(attachWorld.x, attachWorld.z);
      const hangRoom = Math.max(0, attachWorld.y - gy - this.groundOffset);
      maxNow = Math.min(this.maxLength, hangRoom + 0.35);
    }

    if (ropeAxis !== 0) {
      this.freewheeling = false;
      this.length = THREE.MathUtils.clamp(
        this.length + ropeAxis * this.extendSpeed * dt,
        this.minLength,
        maxNow
      );
    } else if (this.freewheeling) {
      this.length = THREE.MathUtils.clamp(
        this.length + this.freewheelSpeed * dt,
        this.minLength,
        maxNow
      );
      if (this.length >= maxNow - 1e-4) this.freewheeling = false;
    } else if (!this.cargo && this.length > maxNow + 1.5) {
      // Only trim empty ropes that are wildly longer than hang room —
      // never nibble length during normal flight.
      this.length = THREE.MathUtils.lerp(this.length, maxNow + 0.5, 1 - Math.exp(-1.2 * dt));
    }

    if (this.length <= 1e-4) {
      // Auto-drop if reeled all the way in while carrying
      if (this.cargo) this.drop();
      this.length = 0;
      for (let i = 0; i < this.points.length; i++) {
        this.points[i].copy(attachWorld);
        this.prev[i].copy(attachWorld);
      }
      this._setDeployedVisible(false);
      this._updateVisuals();
      return;
    }

    this._setDeployedVisible(true);

    const n = this.points.length;
    const rest = this.length / this.segmentCount;

    this.points[0].copy(attachWorld);
    this.prev[0].copy(attachWorld);

    for (let i = 1; i < n; i++) {
      const p = this.points[i];
      const prev = this.prev[i];

      let vx = (p.x - prev.x) * this.damping;
      let vy = (p.y - prev.y) * this.damping;
      let vz = (p.z - prev.z) * this.damping;

      prev.copy(p);

      // If end is pinned to cargo, skip free integration on last point
      if (this._endPin && i === n - 1) {
        p.copy(this._endPin);
        continue;
      }

      // Less belly when carrying (pin will straighten further if taut)
      const gScale = this._endPin ? 0.25 : 1;
      p.x += vx + this.gravity.x * dt * dt * gScale;
      p.y += vy + this.gravity.y * dt * dt * gScale;
      p.z += vz + this.gravity.z * dt * dt * gScale;

      if (heliVelocity) {
        const couple = 0.015 * (i / (n - 1));
        p.x += heliVelocity.x * couple * dt;
        p.y += heliVelocity.y * couple * dt;
      }

      p.z += (attachWorld.z - p.z) * 0.08;
    }

    for (let iter = 0; iter < this.constraintIterations; iter++) {
      this.points[0].copy(attachWorld);
      if (this._endPin) {
        this.points[n - 1].copy(this._endPin);
      }

      for (let i = 0; i < this.segmentCount; i++) {
        const a = this.points[i];
        const b = this.points[i + 1];
        this._tmp.subVectors(b, a);
        const dist = this._tmp.length() || 0.0001;
        const corr = (dist - rest) / dist;

        const pinnedA = i === 0;
        const pinnedB = this._endPin && i + 1 === n - 1;

        if (pinnedA && pinnedB) {
          // both fixed — skip (length mismatch handled by cargo constraint)
        } else if (pinnedA) {
          b.x -= this._tmp.x * corr;
          b.y -= this._tmp.y * corr;
          b.z -= this._tmp.z * corr;
        } else if (pinnedB) {
          a.x += this._tmp.x * corr;
          a.y += this._tmp.y * corr;
          a.z += this._tmp.z * corr;
        } else {
          const hx = this._tmp.x * corr * 0.5;
          const hy = this._tmp.y * corr * 0.5;
          const hz = this._tmp.z * corr * 0.5;
          a.x += hx;
          a.y += hy;
          a.z += hz;
          b.x -= hx;
          b.y -= hy;
          b.z -= hz;
        }
      }

      if (this._endPin) {
        this.points[n - 1].copy(this._endPin);
      }

      // Ground only for free ropes (not when pinned to cargo)
      if (getGroundHeight && !this._endPin) {
        for (let i = 1; i < n; i++) {
          const p = this.points[i];
          const floor = getGroundHeight(p.x, p.z) + this.groundOffset;
          if (p.y < floor) {
            p.y = floor;
            if (this.prev[i].y < floor) this.prev[i].y = floor;
            this.prev[i].x = THREE.MathUtils.lerp(this.prev[i].x, p.x, 0.35);
            this.prev[i].z = THREE.MathUtils.lerp(this.prev[i].z, p.z, 0.35);
          }
        }
      }
    }

    this._tightenVisual(attachWorld);
    this._updateVisuals();
  }

  /**
   * Pull intermediate points onto the winch→cable-end chord when taut.
   */
  _tightenVisual(attachWorld) {
    if (!this._endPin || this.length < 1e-4) return;
    const n = this.points.length;
    const span = attachWorld.distanceTo(this._endPin);
    if (span < 1e-4) return;

    const ratio = span / Math.max(this.length, 1e-4);
    // 0 loose → 1 bar-straight
    const taut = THREE.MathUtils.smoothstep(ratio, 0.78, 0.97);
    if (taut < 0.04) return;

    // Use span-based rest so segments don't force a longer catenary than the chord
    const rest = span / this.segmentCount;
    for (let iter = 0; iter < 5; iter++) {
      this.points[0].copy(attachWorld);
      this.points[n - 1].copy(this._endPin);
      for (let i = 0; i < this.segmentCount; i++) {
        const a = this.points[i];
        const b = this.points[i + 1];
        this._tmp.subVectors(b, a);
        const dist = this._tmp.length() || 1e-6;
        const corr = (dist - rest) / dist;
        if (i === 0) {
          b.x -= this._tmp.x * corr;
          b.y -= this._tmp.y * corr;
          b.z -= this._tmp.z * corr;
        } else if (i + 1 === n - 1) {
          a.x += this._tmp.x * corr;
          a.y += this._tmp.y * corr;
          a.z += this._tmp.z * corr;
        } else {
          const hx = this._tmp.x * corr * 0.5;
          const hy = this._tmp.y * corr * 0.5;
          const hz = this._tmp.z * corr * 0.5;
          a.x += hx;
          a.y += hy;
          a.z += hz;
          b.x -= hx;
          b.y -= hy;
          b.z -= hz;
        }
      }
    }
    this.points[0].copy(attachWorld);
    this.points[n - 1].copy(this._endPin);

    for (let i = 1; i < n - 1; i++) {
      const u = i / (n - 1);
      this._tmp.lerpVectors(attachWorld, this._endPin, u);
      this.points[i].lerp(this._tmp, taut * 0.95);
      this.prev[i].copy(this.points[i]);
    }
  }

  /**
   * After cargo moved, re-pin and refresh mesh without re-simulating winch.
   * @param {THREE.Vector3} attachWorld
   */
  refreshPinned(attachWorld) {
    if (this.length <= 1e-4) return;
    this.points[0].copy(attachWorld);
    if (this._endPin) {
      this.points[this.points.length - 1].copy(this._endPin);
      this._tightenVisual(attachWorld);
    }
    this._updateVisuals();
  }

  _updateVisuals() {
    const pos = this._ropeGeo.attributes.position;
    for (let i = 0; i < this.points.length; i++) {
      const p = this.points[i];
      pos.setXYZ(i, p.x, p.y, p.z);
    }
    pos.needsUpdate = true;
    this._ropeGeo.computeBoundingSphere();

    for (let i = 0; i < this._links.length; i++) {
      const a = this.points[i];
      const b = this.points[i + 1];
      const link = this._links[i];
      const mid = this._tmp.addVectors(a, b).multiplyScalar(0.5);
      link.position.copy(mid);
      const dir = this._tmp2.subVectors(b, a);
      const len = dir.length() || 0.001;
      link.scale.set(1, len, 1);
      link.quaternion.setFromUnitVectors(this._up, dir.normalize());
    }

    const last = this.points[this.points.length - 1];
    const prev = this.points[this.points.length - 2];
    // Hook body mounts at cable end; tip points at lift ring when carrying
    this.hook.position.copy(last);
    if (this._tipTarget && this.cargo) {
      this._tmp.subVectors(this._tipTarget, last);
    } else {
      this._tmp.subVectors(last, prev);
    }
    if (this._tmp.lengthSq() < 1e-8) {
      this._tmp.set(0, -1, 0);
    } else {
      this._tmp.normalize();
    }
    this.hook.quaternion.setFromUnitVectors(this._down, this._tmp);
  }

  _setDeployedVisible(visible) {
    if (this._deployedVisible === visible) return;
    this._deployedVisible = visible;
    this._ropeLine.visible = visible;
    for (const link of this._links) link.visible = visible;
    this.hook.visible = visible;
  }

  /**
   * Cable end (where the hook is mounted) — last verlet point.
   */
  getCableEndPosition(out = new THREE.Vector3()) {
    return out.copy(this.points[this.points.length - 1]);
  }

  /**
   * World position of the grab tip (below / past the cable end along the rope).
   * This is what should meet lift rings — not the cable end itself.
   */
  getHookTipPosition(out = new THREE.Vector3()) {
    if (this._tipTarget && this.cargo) {
      return out.copy(this._tipTarget);
    }
    const n = this.points.length;
    const last = this.points[n - 1];
    const prev = this.points[Math.max(0, n - 2)];
    out.copy(last);
    this._tmp.subVectors(last, prev);
    if (this._tmp.lengthSq() < 1e-8) {
      this._tmp.set(0, -1, 0);
    } else {
      this._tmp.normalize();
    }
    out.addScaledVector(this._tmp, this.hookTipOffset);
    return out;
  }

  /** @deprecated use getHookTipPosition for latching */
  getHookPosition(out = new THREE.Vector3()) {
    return this.getHookTipPosition(out);
  }

  /**
   * Place cable end so the hook tip sits on a world point (lift ring).
   * @param {THREE.Vector3} tipWorld
   * @param {THREE.Vector3} winchWorld
   */
  /**
   * Move free hook tip by world delta (surface collision). Adjusts last verlet point.
   * @param {THREE.Vector3} corr
   * @param {THREE.Vector3} [normal]
   */
  applyTipWorldCorrection(corr, normal = null) {
    if (this.cargo || this.isStowed || this.length < 0.15) return;
    const n = this.points.length;
    const last = this.points[n - 1];
    const prev = this.prev[n - 1];
    last.x += corr.x;
    last.y += corr.y;
    last.z += corr.z;
    // Kill velocity into the surface (verlet: prev tracks position)
    if (normal && normal.lengthSq() > 1e-8) {
      const vx = last.x - prev.x;
      const vy = last.y - prev.y;
      const vn = vx * normal.x + vy * normal.y;
      if (vn < 0) {
        prev.x = last.x - (vx - vn * normal.x);
        prev.y = last.y - (vy - vn * normal.y);
      } else {
        // friction: damp tangential
        prev.x = last.x - vx * 0.55;
        prev.y = last.y - vy * 0.55;
      }
    } else {
      prev.x = last.x - (last.x - prev.x) * 0.4;
      prev.y = last.y - (last.y - prev.y) * 0.4;
    }
    // Keep a couple of nearby segments from staying buried
    if (n > 2) {
      this.points[n - 2].x += corr.x * 0.35;
      this.points[n - 2].y += corr.y * 0.35;
    }
  }

  pinCableEndForTip(tipWorld, winchWorld) {
    if (!this._endPin) this._endPin = new THREE.Vector3();
    if (!this._tipTarget) this._tipTarget = new THREE.Vector3();
    this._tipTarget.copy(tipWorld);

    this._tmp.subVectors(tipWorld, winchWorld);
    const dist = this._tmp.length();
    if (dist < 1e-5) {
      this._endPin.copy(tipWorld);
      return;
    }
    this._tmp.multiplyScalar(1 / dist);
    // Cable mount sits exactly hookTipOffset back from the ring along the chord
    const back = Math.min(this.hookTipOffset, dist * 0.95);
    this._endPin.copy(tipWorld).addScaledVector(this._tmp, -back);
  }

  /** Ideal taut cable length for a tip at tipWorld (winch → cable end). */
  cableLengthForTip(tipWorld, winchWorld) {
    const reach = winchWorld.distanceTo(tipWorld);
    return Math.max(0, reach - this.hookTipOffset);
  }

  get lengthRatio() {
    if (this.maxLength <= 0) return 0;
    return this.length / this.maxLength;
  }

  get isStowed() {
    return this.length <= 1e-4;
  }

  get isCarrying() {
    return !!this.cargo;
  }
}
