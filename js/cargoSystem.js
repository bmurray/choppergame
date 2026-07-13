import * as THREE from "three";
import { Liftable } from "./cargo.js?v=37";

/**
 * Spawns and simulates liftable objects; latch, precision snap, fragility.
 */
export class CargoSystem {
  /**
   * @param {THREE.Scene} scene
   * @param {(x: number) => number} getGroundHeight
   */
  constructor(scene, getGroundHeight) {
    this.scene = scene;
    this.getGroundHeight = getGroundHeight;
    /** @type {import("./cargo.js").Liftable[]} */
    this.items = [];
    this.attachRadius = 0.5;
    this.constraintIterations = 6;
    this._hook = new THREE.Vector3();
    this._winch = new THREE.Vector3();
    this._tip = new THREE.Vector3();
    this._corr = new THREE.Vector3();
  }

  clear() {
    for (const item of this.items) item.dispose();
    this.items = [];
  }

  /**
   * @param {object[]} cargos
   */
  load(cargos) {
    this.clear();
    for (const opts of cargos) this.spawn(opts);
  }

  spawn(opts) {
    const ground = this.getGroundHeight(opts.x ?? 0);
    const halfY = (opts.size?.y ?? 1.2) * 0.5;
    const item = new Liftable({
      scene: this.scene,
      ...opts,
      y: opts.y ?? ground + halfY + 0.03,
    });
    this.items.push(item);
    return item;
  }

  /** @returns {boolean} true if any cargo is broken */
  anyBroken() {
    return this.items.some((i) => i.broken);
  }

  /**
   * @param {number} dt
   * @param {import("./helicopter.js").Helicopter} heli
   * @param {import("./zones.js").ZoneSystem} [zones]
   */
  update(dt, heli, zones = null) {
    const left = heli.leftRope;
    const right = heli.rightRope;
    const gh = this.getGroundHeight;
    this._zones = zones;

    this._tryAttach(left, heli);
    this._tryAttach(right, heli);
    // Immediately depenetrate free hooks so they don't integrate through boxes
    this._collideFreeHooks(left, dt);
    this._collideFreeHooks(right, dt);

    for (const item of this.items) {
      item.integrate(dt, gh);
    }

    for (let i = 0; i < this.constraintIterations; i++) {
      this._applyRope(left, heli);
      this._applyRope(right, heli);
      for (let a = 0; a < this.items.length; a++) {
        for (let b = a + 1; b < this.items.length; b++) {
          this.items[a].collideBox(this.items[b]);
        }
      }
      for (const item of this.items) {
        item.correctGroundPenetration(gh);
      }
    }

    for (const item of this.items) {
      item.resolveGroundVelocity(gh);
      item.applyHookedDrag(gh, dt);
      item.tryPrecisionSnap(gh, zones);
      item.updatePrecisionGhost(gh, zones);
      item.finalize();
    }

    this._syncRopeEnd(left, heli);
    this._syncRopeEnd(right, heli);

    // Free hooks collide with crate bodies (drag, no clipping)
    this._collideFreeHooks(left, dt);
    this._collideFreeHooks(right, dt);
  }

  /**
   * Push free hook tips out of cargo OBBs and apply drag along the surface.
   * Skips near lift rings so latching still works.
   */
  _collideFreeHooks(rope, dt) {
    if (!rope || rope.cargo || rope.releaseHeld || rope.isStowed) return;
    if (rope.length < 0.25) return;

    rope.getHookTipPosition(this._tip);

    for (const item of this.items) {
      if (item.broken) continue;

      // Don't block latching near a free eye
      const near = item.nearestFreeLiftPoint(this._tip, 0.42);
      if (near) continue;

      const hit = item.resolvePointPenetration(this._tip);
      if (!hit || hit.depth < 0.01) continue;

      rope.applyTipWorldCorrection(hit.correction, hit.normal);

      // Drag the crate if the hook is scraping it
      if (!item.isStatic && item.invMass > 0) {
        const nx = hit.normal.x;
        const ny = hit.normal.y;
        // push cargo slightly opposite the correction (hook shoves the box)
        const push = Math.min(hit.depth, 0.15);
        item.position.x -= nx * push * 0.35;
        item.position.y -= ny * push * 0.35;

        // Friction: damp relative tangential motion
        const tvx = item.velocity.x;
        const tvy = item.velocity.y;
        const vn = tvx * nx + tvy * ny;
        const tx = tvx - vn * nx;
        const ty = tvy - vn * ny;
        item.velocity.x = vn * nx * 0.15 + tx * 0.82;
        item.velocity.y = vn * ny * 0.15 + ty * 0.82;
        item.omega *= 0.9;

        // Small tangential drag impulse from hook sweeping
        item.velocity.x += tx * -0.08;
        item.velocity.y += ty * -0.08;
      }

      // Re-sample tip after correction for multi-body
      rope.getHookTipPosition(this._tip);
    }
  }

  _tryAttach(rope, heli) {
    if (!rope?.canAttach || rope.releaseHeld) return;
    rope.getHookTipPosition(this._hook);

    let best = null;
    let bestItem = null;
    for (const item of this.items) {
      if (item.isStatic || item.locked) continue;
      const hit = item.nearestFreeLiftPoint(this._hook, this.attachRadius);
      if (hit && (!best || hit.dist < best.dist)) {
        best = hit;
        bestItem = item;
      }
    }
    if (!best || !bestItem) return;

    const winch =
      rope.side === "left" ? heli._attachWorldL : heli._attachWorldR;
    const lift = bestItem.getLiftPointWorld(best.id, this._winch);
    const cableNeeded = rope.cableLengthForTip(lift, winch);
    const snug = Math.min(rope.maxLength, Math.max(0, cableNeeded + 0.85));
    rope.length = snug;
    bestItem.attach(best.id, rope);
    rope.pinCableEndForTip(lift, winch);
  }

  _applyRope(rope, heli) {
    if (!rope?.cargo) return;
    const { liftable, liftPointId } = rope.cargo;
    if (liftable.isStatic) {
      rope.drop();
      return;
    }
    const winch =
      rope.side === "left" ? heli._attachWorldL : heli._attachWorldR;
    const maxReach = rope.length + rope.hookTipOffset * 0.92;
    liftable.applyRopeConstraintWithWinch(
      winch,
      heli.velocity,
      liftPointId,
      maxReach,
      0.55
    );
  }

  _syncRopeEnd(rope, heli) {
    if (!rope?.cargo) {
      rope?.setEndPin?.(null);
      return;
    }
    const { liftable, liftPointId } = rope.cargo;
    if (liftable.isStatic) {
      rope.drop();
      return;
    }
    const lift = liftable.getLiftPointWorld(liftPointId, this._hook);
    const winch =
      rope.side === "left" ? heli._attachWorldL : heli._attachWorldR;
    // Visual pin only — never change rope.length here (that caused
    // uncommanded shortening and climb→taut→jerk).
    rope.pinCableEndForTip(lift, winch);
  }
}
