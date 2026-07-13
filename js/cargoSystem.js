import * as THREE from "three";
import { Liftable } from "./cargo.js?v=16";

/**
 * Spawns and simulates liftable objects; handles hook latching at the hook tip.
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
  }

  clear() {
    for (const item of this.items) {
      item.dispose();
    }
    this.items = [];
  }

  /**
   * @param {object[]} cargos
   */
  load(cargos) {
    this.clear();
    for (const opts of cargos) {
      this.spawn(opts);
    }
  }

  /**
   * @param {ConstructorParameters<typeof Liftable>[0]} opts
   */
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

  /**
   * @param {number} dt
   * @param {import("./helicopter.js").Helicopter} heli
   */
  update(dt, heli) {
    const left = heli.leftRope;
    const right = heli.rightRope;

    this._tryAttach(left, heli);
    this._tryAttach(right, heli);

    for (const item of this.items) {
      item.integrate(dt);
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
        item.correctGroundPenetration(this.getGroundHeight);
      }
    }

    for (const item of this.items) {
      item.resolveGroundVelocity(this.getGroundHeight);
    }

    this._syncRopeEnd(left, heli);
    this._syncRopeEnd(right, heli);

    for (const item of this.items) {
      item.finalize();
    }
  }

  /**
   * @param {import("./rope.js").Rope} rope
   * @param {import("./helicopter.js").Helicopter} heli
   */
  _tryAttach(rope, heli) {
    if (!rope?.canAttach) return;

    rope.getHookTipPosition(this._hook);

    let best = null;
    let bestItem = null;

    for (const item of this.items) {
      if (item.delivered) continue;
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
    const snug = Math.min(rope.maxLength, Math.max(0, cableNeeded + 0.04));
    rope.length = snug;

    bestItem.attach(best.id, rope);
    rope.pinCableEndForTip(lift, winch);
  }

  /**
   * @param {import("./rope.js").Rope} rope
   * @param {import("./helicopter.js").Helicopter} heli
   */
  _applyRope(rope, heli) {
    if (!rope?.cargo) return;
    const { liftable, liftPointId } = rope.cargo;
    const winch =
      rope.side === "left" ? heli._attachWorldL : heli._attachWorldR;
    const maxReach = rope.length + rope.hookTipOffset * 0.92;
    liftable.applyRopeConstraintWithWinch(
      winch,
      heli.velocity,
      liftPointId,
      maxReach,
      0.97
    );
  }

  /**
   * @param {import("./rope.js").Rope} rope
   * @param {import("./helicopter.js").Helicopter} heli
   */
  _syncRopeEnd(rope, heli) {
    if (!rope?.cargo) {
      rope?.setEndPin?.(null);
      return;
    }
    const { liftable, liftPointId } = rope.cargo;
    const lift = liftable.getLiftPointWorld(liftPointId, this._hook);
    const winch =
      rope.side === "left" ? heli._attachWorldL : heli._attachWorldR;
    rope.pinCableEndForTip(lift, winch);

    const span = rope.cableLengthForTip(lift, winch);
    if (rope.length > span + 0.18) {
      rope.length += (span + 0.05 - rope.length) * 0.15;
    }
  }
}
