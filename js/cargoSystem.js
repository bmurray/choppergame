import * as THREE from "three";
import { Liftable } from "./cargo.js?v=9";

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

    this._spawnDefaults();
  }

  _spawnDefaults() {
    this.spawn({
      name: "dual-crate",
      x: 10,
      size: { x: 2.2, y: 1.3, z: 1.4 },
      mass: 3.5,
      color: 0xc49a4a,
      liftPoints: [
        { id: "left", local: { x: -0.85, y: 0.72, z: 0 } },
        { id: "right", local: { x: 0.85, y: 0.72, z: 0 } },
      ],
    });

    this.spawn({
      name: "single-box",
      x: 16,
      size: { x: 1.1, y: 1.1, z: 1.1 },
      mass: 2,
      color: 0x6b8f71,
      liftPoints: [{ id: "top", local: { x: 0, y: 0.6, z: 0 } }],
    });

    this.spawn({
      name: "pallet",
      x: 22,
      size: { x: 2.6, y: 0.9, z: 1.5 },
      mass: 4.5,
      color: 0x8b6914,
      liftPoints: [
        { id: "left", local: { x: -1.05, y: 0.55, z: 0 } },
        { id: "right", local: { x: 1.05, y: 0.55, z: 0 } },
      ],
    });

    this.spawn({
      name: "supply",
      x: 5,
      size: { x: 0.9, y: 0.9, z: 0.9 },
      mass: 1.4,
      color: 0xb85050,
      liftPoints: [{ id: "eye", local: { x: 0, y: 0.52, z: 0 } }],
    });

    this.spawn({
      name: "far-crate",
      x: 40,
      size: { x: 1.8, y: 1.5, z: 1.3 },
      mass: 3,
      color: 0x4a6fa5,
      liftPoints: [
        { id: "left", local: { x: -0.7, y: 0.82, z: 0 } },
        { id: "right", local: { x: 0.7, y: 0.82, z: 0 } },
      ],
    });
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
      // Position only here — multi-pass friction was killing tumble
      for (const item of this.items) {
        item.correctGroundPenetration(this.getGroundHeight);
      }
    }

    // Once per frame: bounce + friction impulses (rolling / tipping)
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

    // Latch using the hook TIP, not the cable end above it
    rope.getHookTipPosition(this._hook);

    let best = null;
    let bestItem = null;

    for (const item of this.items) {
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

    // Snug cable to the hook tip so the load feels connected (tiny slack only)
    const cableNeeded = rope.cableLengthForTip(lift, winch);
    const snug = Math.min(rope.maxLength, Math.max(0, cableNeeded + 0.04));
    // Take up excess length on latch; only pay out if rope was too short
    rope.length = snug;

    bestItem.attach(best.id, rope);
    rope.pinCableEndForTip(lift, winch);
  }

  /**
   * Max distance winch → lift ring = cable length + hook tip length.
   * @param {import("./rope.js").Rope} rope
   * @param {import("./helicopter.js").Helicopter} heli
   */
  _applyRope(rope, heli) {
    if (!rope?.cargo) return;
    const { liftable, liftPointId } = rope.cargo;
    const winch =
      rope.side === "left" ? heli._attachWorldL : heli._attachWorldR;
    // Taut reach: cable + short hook. Slightly tight so it doesn't "float" on slack.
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
   * Pin cable end so the hook tip sits in the lift ring.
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

    // Take up obvious excess cable so it doesn't look disconnected while carrying
    const span = rope.cableLengthForTip(lift, winch);
    if (rope.length > span + 0.18) {
      rope.length += (span + 0.05 - rope.length) * 0.15;
    }
  }
}

