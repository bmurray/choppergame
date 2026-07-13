import * as THREE from "three";
import { Rope } from "./rope.js?v=37";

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
    // Payload feel — driven by effective hanging mass (see getHangingPayload)
    this.heliMass = 3.5; // for rope reaction impulses
    // At payloadFullMass, LOAD HUD ≈ 100% and thrust is at floor
    this.payloadFullMass = 36; // slab (28) ≈ 78% load — heavy but not brick
    this.payloadAgilityFloor = 0.32; // keep some climb/strafe when fully loaded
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
   * Full tick (winches + flight). Prefer split calls from Game for payload order.
   */
  update(dt, state, getGroundHeight) {
    this.updateWinches(dt, state, getGroundHeight);
    this.updateFlight(dt, state, getGroundHeight);
  }

  /**
   * Attitude, winch attach points, rope length / sim only.
   */
  updateWinches(dt, state, getGroundHeight) {
    // Keep rotors spinning even between split calls — flight also spins; skip here
    this.group.updateMatrixWorld(true);
    this._attachWorldL
      .copy(this.leftAttachLocal)
      .applyMatrix4(this._body.matrixWorld);
    this._attachWorldR
      .copy(this.rightAttachLocal)
      .applyMatrix4(this._body.matrixWorld);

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

    // Z / C / X held → that hook cannot latch; drop if still attached
    const leftHeld = !!state.dropLeftHeld;
    const rightHeld = !!state.dropRightHeld;
    this.leftRope.releaseHeld = leftHeld;
    this.rightRope.releaseHeld = rightHeld;

    if (state.dropBoth || state.dropLeft || leftHeld) {
      if (this.leftRope.cargo || state.dropLeft || state.dropBoth) {
        this.leftRope.drop();
      }
    }
    if (state.dropBoth || state.dropRight || rightHeld) {
      if (this.rightRope.cargo || state.dropRight || state.dropBoth) {
        this.rightRope.drop();
      }
    }
  }

  /**
   * Spool, momentum flight, body attitude (uses current rope cargo mass).
   */
  updateFlight(dt, state, getGroundHeight) {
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

    // Thrust authority from spool
    const power = smoothstep(this.spool, 0.15, 1.0);
    const liftReady = this.spool >= this.minSpoolLift ? power : power * 0.15;

    // --- Payload from taut hang only (see _ropeSupportFraction) ---
    const payload = this.getHangingPayload(getGroundHeight);
    // Linear map: 0 mass → 0% load, payloadFullMass → 100%
    const load = THREE.MathUtils.clamp(payload / this.payloadFullMass, 0, 1);
    const agility = Math.max(this.payloadAgilityFloor, 1 - load * (1 - this.payloadAgilityFloor));
    this._payloadMass = payload;
    this._load = load;
    this._agility = agility;

    // Stick heaviness follows load
    const stickRate = 0.35 + 0.65 * agility;
    this.cyclic = moveToward(
      this.cyclic,
      state.move,
      this.cyclicRate * stickRate * dt
    );
    this.collective = moveToward(
      this.collective,
      state.climb,
      this.collectiveRate * stickRate * dt
    );

    // Direct thrust cut — no soft blends that hide the load
    const latThrust = this.latThrust * agility;
    const climbThrust = this.climbThrust * agility;
    const latDrag = this.latDrag * (1 + load * 1.1);
    const maxSpeedX = this.maxSpeedX * (0.4 + 0.6 * agility);
    const maxSpeedY = this.maxSpeedY * (0.4 + 0.6 * agility);

    // --- Horizontal ---
    this.velocity.x += this.cyclic * latThrust * liftReady * dt;
    this.velocity.x *= Math.exp(-latDrag * dt);

    // --- Vertical ---
    if (!onGround) {
      const downBleed = Math.max(0, -this.collective);
      const climbAmt = Math.max(0, this.collective); // 0..1 lagged stick

      // Light hangs: full auto-hover (no need to hold ↑).
      // Heavier hangs: mild sag that grows with load; climb still cancels it.
      const heavy = THREE.MathUtils.smoothstep(load, 0.28, 0.85);
      const loadBleed = heavy * 0.22 * (1 - climbAmt);
      const hoverSupport =
        this.hoverFactor *
        power *
        (1 - downBleed * 0.2) *
        (1 - loadBleed);
      this.velocity.y -= this.gravity * (1 - hoverSupport) * dt;

      // Altitude hold: strong when light; boost while strafing so side stick
      // doesn't dump height from cargo pendulum / attitude lean.
      const hold = 1 - THREE.MathUtils.smoothstep(
        Math.abs(this.collective),
        0.08,
        0.45
      );
      const strafe = Math.abs(this.cyclic);
      const holdStrength =
        this.hoverDamp *
        (1 - heavy * 0.25) *
        (1 - climbAmt * 0.45) *
        (1 + strafe * 0.45 * (1 - heavy));
      this.velocity.y *= Math.exp(-holdStrength * hold * power * dt);

      // Light load + not descending: kill residual sink (incl. after strafe starts)
      if (heavy < 0.35 && this.collective >= -0.05 && this.velocity.y < 0) {
        this.velocity.y *= Math.exp(-7.5 * (1 - heavy) * power * dt);
        if (this.velocity.y > -0.15) this.velocity.y = Math.min(0, this.velocity.y * 0.5);
      }

      if (climbAmt > 0) {
        const climbPower =
          this.spool < this.minSpoolLift ? this.spool * 0.2 : liftReady;
        // Base climb (slowed by agility under load)
        let up = climbAmt * climbThrust * climbPower;
        // Ensure net climb against residual gravity when stick is up hard
        const residualG = this.gravity * (1 - hoverSupport);
        // At full collective, guarantee positive climb even at high load
        const minNet = climbAmt * (2.8 + 4.0 * (1 - load));
        up = Math.max(up, residualG + minNet * climbPower);
        this.velocity.y += up * dt;
      } else if (this.collective < 0) {
        const desc =
          this.descendThrust * (1 + load * 0.3) * power;
        this.velocity.y += this.collective * desc * dt;
      }

      this.velocity.y *= Math.exp(-this.vertDrag * (1 + load * 0.2) * dt);
    } else {
      if (this.collective > 0) {
        const climbPower =
          this.spool < this.minSpoolLift ? this.spool * 0.2 : liftReady;
        this.velocity.y +=
          this.collective * climbThrust * climbPower * dt;
      }
    }

    // Soft speed caps (load-reduced)
    if (Math.abs(this.velocity.x) > maxSpeedX) {
      this.velocity.x = THREE.MathUtils.lerp(
        this.velocity.x,
        Math.sign(this.velocity.x) * maxSpeedX,
        1 - Math.exp(-4 * dt)
      );
    }
    if (this.velocity.y > maxSpeedY) {
      this.velocity.y = THREE.MathUtils.lerp(
        this.velocity.y,
        maxSpeedY,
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

    // Rope tension: pull heli toward hanging loads when cable is taut
    this.applyRopeReactions(dt, getGroundHeight);

    // Attitude from velocity + stick; load adds sag and lean
    const loadAmt = this._load ?? 0;
    const speedPitch = (-this.velocity.x / this.maxSpeedX) * this.maxPitch;
    const stickPitch = -this.cyclic * (0.18 + loadAmt * 0.12);
    // Asymmetric cargo: lean toward heavier hook (visual gravitas)
    const asym = this.getPayloadAsymmetry(getGroundHeight) * (0.12 + loadAmt * 0.1);
    const targetPitch = THREE.MathUtils.clamp(
      speedPitch * 0.75 + stickPitch + asym,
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

    // Winches handled in updateWinches()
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

  /**
   * @returns {{ rope: import("./rope.js").Rope, winch: THREE.Vector3, side: string }[]}
   */
  _cargoRopes() {
    return [
      { rope: this.leftRope, winch: this._attachWorldL, side: "left" },
      { rope: this.rightRope, winch: this._attachWorldR, side: "right" },
    ];
  }

  /**
   * How much of a cargo's weight is on the rope (0 = slack/grounded, 1 = fully hanging).
   * @param {import("./cargo.js").Liftable} item
   * @param {import("./rope.js").Rope} rope
   * @param {THREE.Vector3} winch
   * @param {(x: number) => number} getGroundHeight
   */
  _ropeSupportFraction(item, rope, winch, getGroundHeight) {
    if (!item || item.broken || item.locked || rope.length < 0.05) return 0;
    if (!rope.cargo?.liftPointId) return 0;

    const lift = item.getLiftPointWorld(
      rope.cargo.liftPointId,
      this._tmpLoad || (this._tmpLoad = new THREE.Vector3())
    );
    const dx = lift.x - winch.x;
    const dy = lift.y - winch.y;
    const dist = Math.hypot(dx, dy) || 1e-6;

    // Cable + hook tip = true reach
    const maxReach = rope.length + (rope.hookTipOffset || 0);
    const slack = maxReach - dist; // positive = loose

    // Clearly slack → no weight (leave a real deadband so climbing with
    // loose cable doesn't false-taut)
    if (slack > 0.28) return 0;

    // 0 at 28cm slack → 1 only when truly tight
    const taut = 1 - THREE.MathUtils.smoothstep(slack, 0.02, 0.28);
    if (taut < 0.12) return 0;

    const ground = getGroundHeight(item.position.x);
    const bottom = item.getWorldAABB().minY;
    const clearance = bottom - ground;

    // Clear of the surface → full hanging mass (this is the heavy-lift case)
    if (clearance > 0.45) {
      return taut; // ~1 when reeled tight
    }

    // Still touching / scraping ground: little load (don't pull heli down on latch)
    if (clearance < 0.12) {
      return taut * 0.05;
    }

    // Transition: leaving the ground
    const liftOff = THREE.MathUtils.smoothstep(clearance, 0.12, 0.45);
    return taut * liftOff;
  }

  /**
   * Effective hanging mass for agility (not raw attached mass).
   * @param {(x: number) => number} getGroundHeight
   */
  getHangingPayload(getGroundHeight) {
    /** @type {Map<object, number>} */
    const support = new Map();
    for (const { rope, winch } of this._cargoRopes()) {
      const item = rope?.cargo?.liftable;
      if (!item || item.broken) continue;
      const frac = this._ropeSupportFraction(item, rope, winch, getGroundHeight);
      const prev = support.get(item) || 0;
      // Multiple hooks share weight — take max support, don't double-count mass
      support.set(item, Math.max(prev, frac));
    }
    let mass = 0;
    for (const [item, frac] of support) {
      mass += (item.mass || 0) * frac;
    }
    return mass;
  }

  /** @deprecated use getHangingPayload */
  getPayloadMass() {
    return this.getHangingPayload(() => 0);
  }

  /**
   * Couple heli to taut cargo via soft spring-damper only.
   * Weight is NOT applied as F=mg on the heli (wrong mass scale — yanks
   * chopper+slab down after a brief lift). Feel heavy via agility/load;
   * cargo is lifted by the rope constraint on the crate.
   */
  applyRopeReactions(dt, getGroundHeight) {
    const invH = 1 / Math.max(0.5, this.heliMass);
    // While climbing, bias coupling so we lift cargo rather than yank heli down
    const climbBias = THREE.MathUtils.clamp(this.collective, 0, 1);

    for (const { rope, winch } of this._cargoRopes()) {
      const item = rope?.cargo?.liftable;
      if (!item || item.broken || item.locked) continue;

      const lift = item.getLiftPointWorld(
        rope.cargo.liftPointId,
        this._tmpLoad || (this._tmpLoad = new THREE.Vector3())
      );
      const dx = lift.x - winch.x;
      const dy = lift.y - winch.y;
      const dist = Math.hypot(dx, dy) || 1e-6;
      const maxReach = rope.length + (rope.hookTipOffset || 0);
      const slack = maxReach - dist;
      if (slack > 0.12) continue;

      const support = this._ropeSupportFraction(
        item,
        rope,
        winch,
        getGroundHeight
      );
      if (support < 0.05) continue;

      const nx = dx / dist;
      const ny = dy / dist;
      const stretch = Math.max(0, -slack);
      const relVel =
        (item.velocity.x - this.velocity.x) * nx +
        (item.velocity.y - this.velocity.y) * ny;

      const invC = item.invMass > 0 ? item.invMass : 1 / Math.max(0.5, item.mass);
      const invRed = Math.max(1e-6, invH + invC);

      let j = 0;
      if (stretch > 0) j += (stretch * 7) / invRed;
      if (relVel > 0) j += (relVel * 4) / invRed;
      j *= support;

      // Climbing: prefer lifting cargo over yanking heli down
      const heliShare = 1 - 0.75 * climbBias;
      j *= heliShare;

      const maxJ = (8 + 6 * (1 - climbBias)) * this.heliMass * dt;
      if (j > maxJ) j = maxJ;

      // Pendulum / side-strafe: mostly horizontal cable — don't steal altitude
      const verticality = Math.abs(ny);
      const loadNow = this._load ?? 0;
      const light = 1 - THREE.MathUtils.smoothstep(loadNow, 0.1, 0.5);
      // Light load while hovering: almost no downward rope reaction
      let vScale = 0.2 + 0.8 * verticality;
      if (ny < 0 && this.collective >= -0.05) {
        vScale *= 0.2 + 0.8 * (1 - light) * (0.35 + 0.65 * verticality);
      }

      this.velocity.x += nx * j * invH;
      this.velocity.y += ny * j * invH * vScale;
    }

    this.velocity.y = THREE.MathUtils.clamp(
      this.velocity.y,
      -this.maxDescent * 1.15,
      this.maxSpeedY
    );
  }

  getPayloadAsymmetry(getGroundHeight) {
    const gh = getGroundHeight || (() => 0);
    let left = 0;
    let right = 0;
    for (const { rope, winch, side } of this._cargoRopes()) {
      const item = rope?.cargo?.liftable;
      if (!item || item.broken) continue;
      const frac = this._ropeSupportFraction(item, rope, winch, gh);
      const w = (item.mass || 0) * frac;
      if (side === "left") left += w;
      else right += w;
    }
    const sum = left + right;
    if (sum < 1e-6) return 0;
    return (right - left) / sum;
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
