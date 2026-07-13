import * as THREE from "three";
import { Rope } from "./rope.js?v=16";

/**
 * Front-facing side-scroller helicopter.
 * Nose points at the camera (+Z). Moves on X (left/right) and Y (up/down).
 * Pitch: nose dips into lateral acceleration (realistic cyclic lean).
 */
export class Helicopter {
  constructor(scene) {
    this.group = new THREE.Group();
    this.velocity = new THREE.Vector3();

    // Flight model — momentum + rotor spool (no instant full speed)
    this.maxSpeedX = 24;
    this.maxSpeedY = 12; // climb
    this.maxDescent = 7; // sink rate cap — gentle, not freefall
    this.latThrust = 14; // horizontal accel at full spool / full cyclic
    this.climbThrust = 16; // up accel at full spool / full collective
    this.descendThrust = 6; // mild commanded descent
    this.latDrag = 0.75; // 1/s — lower top speed, still some coast
    this.vertDrag = 0.35;
    this.gravity = 22;
    this.hoverDamp = 5.5; // altitude hold strength when collective neutral
    this.hoverFactor = 1.0; // full spool supports weight
    this.minY = 0.95; // skid bottom sits on ground
    this.maxY = 36;
    this.playZ = 0;

    // Rotor spool 0..1 — cold start needs time before real thrust
    this.spool = 0.05;
    this.spoolUpRate = 0.42; // ~2.3s idle → full
    this.spoolDownRate = 0.55;
    this.minSpoolLift = 0.52; // below this, no takeoff

    // Lagged controls (stick doesn't snap)
    this.cyclic = 0; // -1..1 lateral
    this.collective = 0; // -1..1 vertical
    this.cyclicRate = 2.4; // units/s toward stick
    this.collectiveRate = 2.0;

    // Attitude (radians)
    this.pitch = 0;
    this.roll = 0;
    this.maxPitch = 0.55;
    this.maxRoll = 0.28;

    this._rotor = null;
    this._tailRotor = null;
    this._body = new THREE.Group();
    this.group.add(this._body);

    this._buildMesh();
    this.group.position.set(0, this.minY, this.playZ); // start on the pad

    // Winch hardpoints in body-local space (left / right of fuselage)
    this.leftAttachLocal = new THREE.Vector3(-1.15, -0.55, 0.15);
    this.rightAttachLocal = new THREE.Vector3(1.15, -0.55, 0.15);
    this._attachWorldL = new THREE.Vector3();
    this._attachWorldR = new THREE.Vector3();
    this._worldMatrix = new THREE.Matrix4();

    this.leftRope = new Rope({
      parent: scene,
      side: "left",
      minLength: 0,
      maxLength: 7,
      initialLength: 0,
    });
    this.rightRope = new Rope({
      parent: scene,
      side: "right",
      minLength: 0,
      maxLength: 7,
      initialLength: 0,
    });
  }

  _buildMesh() {
    const bodyMat = new THREE.MeshStandardMaterial({
      color: 0x2a6f4e,
      metalness: 0.35,
      roughness: 0.45,
    });
    const accentMat = new THREE.MeshStandardMaterial({
      color: 0xd4a017,
      metalness: 0.4,
      roughness: 0.4,
    });
    const glassMat = new THREE.MeshStandardMaterial({
      color: 0x88ccee,
      metalness: 0.85,
      roughness: 0.12,
      transparent: true,
      opacity: 0.72,
    });
    const darkMat = new THREE.MeshStandardMaterial({
      color: 0x1a1a1a,
      metalness: 0.5,
      roughness: 0.6,
    });
    const rotorMat = new THREE.MeshStandardMaterial({
      color: 0x2c2c2c,
      metalness: 0.65,
      roughness: 0.35,
    });

    // Fuselage — long axis along Z (nose +Z toward camera)
    const body = new THREE.Mesh(
      new THREE.CapsuleGeometry(0.72, 1.6, 6, 14),
      bodyMat
    );
    body.rotation.x = Math.PI / 2;
    body.castShadow = true;
    this._body.add(body);

    // Nose bubble (toward camera)
    const nose = new THREE.Mesh(
      new THREE.SphereGeometry(0.62, 16, 14, 0, Math.PI * 2, 0, Math.PI * 0.55),
      glassMat
    );
    nose.position.set(0, 0.05, 1.15);
    nose.rotation.x = Math.PI / 2;
    nose.castShadow = true;
    this._body.add(nose);

    // Chin / lower nose
    const chin = new THREE.Mesh(
      new THREE.SphereGeometry(0.45, 12, 10, 0, Math.PI * 2, 0, Math.PI * 0.5),
      bodyMat
    );
    chin.position.set(0, -0.25, 0.95);
    chin.rotation.x = Math.PI / 2;
    chin.castShadow = true;
    this._body.add(chin);

    // Tail boom (away from camera)
    const boom = new THREE.Mesh(
      new THREE.CylinderGeometry(0.1, 0.2, 2.6, 8),
      bodyMat
    );
    boom.rotation.x = Math.PI / 2;
    boom.position.set(0, 0.2, -1.9);
    boom.castShadow = true;
    this._body.add(boom);

    // Vertical fin
    const fin = new THREE.Mesh(
      new THREE.BoxGeometry(0.12, 1.0, 0.55),
      accentMat
    );
    fin.position.set(0, 0.65, -3.15);
    fin.castShadow = true;
    this._body.add(fin);

    // Horizontal stabilizers
    const stab = new THREE.Mesh(
      new THREE.BoxGeometry(1.4, 0.08, 0.35),
      bodyMat
    );
    stab.position.set(0, 0.25, -3.0);
    stab.castShadow = true;
    this._body.add(stab);

    // Landing skids (left / right)
    for (const x of [-0.7, 0.7]) {
      const skid = new THREE.Mesh(
        new THREE.CylinderGeometry(0.06, 0.06, 2.4, 6),
        darkMat
      );
      skid.rotation.x = Math.PI / 2;
      skid.position.set(x, -0.9, 0.1);
      skid.castShadow = true;
      this._body.add(skid);

      for (const z of [-0.7, 0.7]) {
        const strut = new THREE.Mesh(
          new THREE.CylinderGeometry(0.04, 0.04, 0.55, 6),
          darkMat
        );
        strut.position.set(x, -0.6, z);
        strut.castShadow = true;
        this._body.add(strut);
      }

      // Winch drum visual at hardpoint
      const winch = new THREE.Mesh(
        new THREE.CylinderGeometry(0.1, 0.1, 0.18, 10),
        darkMat
      );
      winch.rotation.z = Math.PI / 2;
      winch.position.set(x < 0 ? -1.15 : 1.15, -0.5, 0.15);
      winch.castShadow = true;
      this._body.add(winch);
    }

    // Accent stripe across nose
    const stripe = new THREE.Mesh(
      new THREE.BoxGeometry(1.5, 0.14, 1.4),
      accentMat
    );
    stripe.position.set(0, 0.05, 0.2);
    this._body.add(stripe);

    // Main rotor (disc in XZ, spin around Y)
    this._rotor = new THREE.Group();
    this._rotor.position.set(0, 1.0, -0.1);
    const hub = new THREE.Mesh(
      new THREE.CylinderGeometry(0.14, 0.14, 0.22, 12),
      darkMat
    );
    this._rotor.add(hub);
    const mast = new THREE.Mesh(
      new THREE.CylinderGeometry(0.06, 0.08, 0.45, 8),
      darkMat
    );
    mast.position.y = -0.25;
    this._rotor.add(mast);

    const bladeGeo = new THREE.BoxGeometry(5.6, 0.04, 0.3);
    for (let i = 0; i < 2; i++) {
      const blade = new THREE.Mesh(bladeGeo, rotorMat);
      blade.rotation.y = (i * Math.PI) / 2;
      blade.castShadow = true;
      this._rotor.add(blade);
    }
    this._body.add(this._rotor);

    // Tail rotor (on fin, spin around X)
    this._tailRotor = new THREE.Group();
    this._tailRotor.position.set(0.2, 0.55, -3.15);
    const tHub = new THREE.Mesh(
      new THREE.CylinderGeometry(0.05, 0.05, 0.12, 8),
      darkMat
    );
    tHub.rotation.z = Math.PI / 2;
    this._tailRotor.add(tHub);
    const tBlade = new THREE.Mesh(
      new THREE.BoxGeometry(0.08, 0.95, 0.12),
      rotorMat
    );
    this._tailRotor.add(tBlade);
    this._body.add(this._tailRotor);

    // Door-side detail so front read is clear
    for (const x of [-0.72, 0.72]) {
      const door = new THREE.Mesh(
        new THREE.BoxGeometry(0.06, 0.7, 0.9),
        new THREE.MeshStandardMaterial({
          color: 0x245a40,
          metalness: 0.3,
          roughness: 0.5,
        })
      );
      door.position.set(x, 0.05, 0.05);
      this._body.add(door);
    }
  }

  /**
   * @param {number} dt
   * @param {ReturnType<import("./input.js").Input["getState"]>} state
   * @param {(x: number) => number} getGroundHeight
   */
  update(dt, state, getGroundHeight) {
    const ground = getGroundHeight(this.group.position.x) + this.minY;
    const onGround =
      this.group.position.y <= ground + 0.08 && this.velocity.y <= 0.35;

    // --- Rotor spool ---
    // Climb demand or being airborne spins up; grounded idle winds down slowly
    let spoolTarget = 0.12;
    if (!onGround) spoolTarget = 1;
    else if (state.climb > 0) spoolTarget = 1;
    else if (Math.abs(state.move) > 0) spoolTarget = 0.75;
    else if (state.climb < 0) spoolTarget = 0.25;

    const spoolRate =
      spoolTarget > this.spool ? this.spoolUpRate : this.spoolDownRate;
    this.spool = THREE.MathUtils.clamp(
      this.spool + Math.sign(spoolTarget - this.spool) * spoolRate * dt,
      0,
      1
    );
    // Ease last bit of approach
    if (Math.abs(spoolTarget - this.spool) < spoolRate * dt) {
      this.spool = spoolTarget;
    }

    // Visual rotors track spool (blur when hot)
    const spin = 6 + this.spool * 38 + Math.abs(this.velocity.x) * 0.25;
    this._rotor.rotation.y += spin * dt;
    this._tailRotor.rotation.x += spin * 1.7 * dt;

    // --- Lagged stick (momentum in the controls themselves) ---
    this.cyclic = moveToward(this.cyclic, state.move, this.cyclicRate * dt);
    this.collective = moveToward(
      this.collective,
      state.climb,
      this.collectiveRate * dt
    );

    // Thrust authority from spool (smoothstep so early spool feels weak)
    const power = smoothstep(this.spool, 0.15, 1.0);
    const liftReady = this.spool >= this.minSpoolLift ? power : power * 0.15;

    // --- Horizontal: thrust vs drag (coasts with momentum) ---
    this.velocity.x += this.cyclic * this.latThrust * liftReady * dt;
    this.velocity.x *= Math.exp(-this.latDrag * dt);

    // --- Vertical: auto-hover, controlled climb/descent (no freefall) ---
    if (!onGround) {
      // Keep nearly full weight support while descending — rate comes from
      // commanded descend thrust, not dumping gravity.
      const downBleed = Math.max(0, -this.collective);
      const hoverSupport =
        this.hoverFactor * power * (1 - downBleed * 0.2);
      this.velocity.y -= this.gravity * (1 - hoverSupport) * dt;

      // Altitude hold when collective near neutral
      const hold = 1 - THREE.MathUtils.smoothstep(
        Math.abs(this.collective),
        0.08,
        0.45
      );
      this.velocity.y *= Math.exp(-this.hoverDamp * hold * power * dt);

      if (this.collective > 0) {
        const climbPower =
          this.spool < this.minSpoolLift ? this.spool * 0.2 : liftReady;
        this.velocity.y +=
          this.collective * this.climbThrust * climbPower * dt;
      } else if (this.collective < 0) {
        // Gentle commanded sink only
        this.velocity.y += this.collective * this.descendThrust * power * dt;
      }

      this.velocity.y *= Math.exp(-this.vertDrag * dt);
    } else {
      if (this.collective > 0) {
        const climbPower =
          this.spool < this.minSpoolLift ? this.spool * 0.2 : liftReady;
        this.velocity.y +=
          this.collective * this.climbThrust * climbPower * dt;
      }
    }

    // Soft speed caps
    if (Math.abs(this.velocity.x) > this.maxSpeedX) {
      this.velocity.x = THREE.MathUtils.lerp(
        this.velocity.x,
        Math.sign(this.velocity.x) * this.maxSpeedX,
        1 - Math.exp(-4 * dt)
      );
    }
    if (this.velocity.y > this.maxSpeedY) {
      this.velocity.y = THREE.MathUtils.lerp(
        this.velocity.y,
        this.maxSpeedY,
        1 - Math.exp(-3 * dt)
      );
    }
    // Harder, lower cap on descent so it never rocks down
    if (this.velocity.y < -this.maxDescent) {
      this.velocity.y = THREE.MathUtils.lerp(
        this.velocity.y,
        -this.maxDescent,
        1 - Math.exp(-8 * dt)
      );
      if (this.velocity.y < -this.maxDescent) {
        this.velocity.y = -this.maxDescent;
      }
    }
    this.velocity.z = 0;

    this.group.position.x += this.velocity.x * dt;
    this.group.position.y += this.velocity.y * dt;
    this.group.position.z = this.playZ;

    // Ground contact — kill downward momentum, slight slide friction
    if (this.group.position.y < ground) {
      this.group.position.y = ground;
      if (this.velocity.y < 0) this.velocity.y = 0;
      // Skid friction while planted
      if (onGround || this.velocity.y <= 0) {
        this.velocity.x *= Math.exp(-2.5 * dt);
      }
    }
    if (this.group.position.y > this.maxY) {
      this.group.position.y = this.maxY;
      if (this.velocity.y > 0) this.velocity.y = 0;
    }

    // Attitude from velocity + stick (heavier craft = slower lean follow)
    const speedPitch = (-this.velocity.x / this.maxSpeedX) * this.maxPitch;
    const stickPitch = -this.cyclic * 0.18;
    const targetPitch = THREE.MathUtils.clamp(
      speedPitch * 0.75 + stickPitch,
      -this.maxPitch,
      this.maxPitch
    );
    const targetRoll = THREE.MathUtils.clamp(
      (this.velocity.y / this.maxSpeedY) * this.maxRoll +
        this.collective * 0.1,
      -this.maxRoll,
      this.maxRoll
    );

    const follow = 1 - Math.exp(-5 * dt);
    this.pitch = THREE.MathUtils.lerp(this.pitch, targetPitch, follow);
    this.roll = THREE.MathUtils.lerp(this.roll, targetRoll, follow);

    this._body.rotation.order = "ZYX";
    this._body.rotation.z = this.pitch;
    this._body.rotation.x = this.roll;
    this._body.rotation.y = 0;

    // World-space winch attachments
    this.group.updateMatrixWorld(true);
    this._attachWorldL
      .copy(this.leftAttachLocal)
      .applyMatrix4(this._body.matrixWorld);
    this._attachWorldR
      .copy(this.rightAttachLocal)
      .applyMatrix4(this._body.matrixWorld);

    // Winch / equalize
    const groundAt = (x, z) => getGroundHeight(x);
    if (state.equalize) {
      const target = (this.leftRope.length + this.rightRope.length) * 0.5;
      this.leftRope.winchToward(target, dt);
      this.rightRope.winchToward(target, dt);
      this.leftRope.update(this._attachWorldL, dt, 0, this.velocity, groundAt);
      this.rightRope.update(this._attachWorldR, dt, 0, this.velocity, groundAt);
    } else {
      this.leftRope.update(
        this._attachWorldL,
        dt,
        state.leftRope,
        this.velocity,
        groundAt
      );
      this.rightRope.update(
        this._attachWorldR,
        dt,
        state.rightRope,
        this.velocity,
        groundAt
      );
    }

    // Drops after winch sim — cooldown prevents same-frame re-latch in cargo
    if (state.dropBoth) {
      this.leftRope.drop();
      this.rightRope.drop();
    } else {
      if (state.dropLeft) this.leftRope.drop();
      if (state.dropRight) this.rightRope.drop();
    }
  }

  /**
   * Reset craft for a new level.
   * @param {number} x
   * @param {number} y  World Y for skids-on-ground (minY offset already applied by caller)
   */
  reset(x = 0, y = null) {
    this.leftRope.drop();
    this.rightRope.drop();
    this.leftRope.length = 0;
    this.rightRope.length = 0;
    this.leftRope.freewheeling = false;
    this.rightRope.freewheeling = false;
    this.leftRope.attachCooldown = 0;
    this.rightRope.attachCooldown = 0;
    this.leftRope.setEndPin(null);
    this.rightRope.setEndPin(null);

    this.velocity.set(0, 0, 0);
    this.spool = 0.05;
    this.cyclic = 0;
    this.collective = 0;
    this.pitch = 0;
    this.roll = 0;
    this._body.rotation.set(0, 0, 0);
    this.group.position.set(x, y ?? this.minY, this.playZ);
  }

  get speed() {
    return Math.hypot(this.velocity.x, this.velocity.y);
  }

  get altitude() {
    return this.group.position.y;
  }
}

/** Move `current` toward `target` by at most `maxDelta`. */
function moveToward(current, target, maxDelta) {
  const d = target - current;
  if (Math.abs(d) <= maxDelta) return target;
  return current + Math.sign(d) * maxDelta;
}

/** Hermite smoothstep between edges. */
function smoothstep(x, edge0, edge1) {
  const t = THREE.MathUtils.clamp((x - edge0) / (edge1 - edge0), 0, 1);
  return t * t * (3 - 2 * t);
}
