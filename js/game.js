import * as THREE from "three";
import { Input } from "./input.js?v=16";
import { Helicopter } from "./helicopter.js?v=16";
import { World } from "./world.js?v=16";
import { CargoSystem } from "./cargoSystem.js?v=16";
import { ZoneSystem } from "./zones.js?v=16";
import { Progress } from "./progress.js?v=16";
import { LevelUI } from "./levelUI.js?v=16";
import {
  getLevelById,
  getNextLevelId,
  getFirstLevelId,
} from "./levels.js?v=16";

export class Game {
  constructor(container = document.body) {
    this.container = container;
    this.clock = new THREE.Clock();
    this.input = new Input();
    /** Physics/play active (false while menu open) */
    this.playing = false;
    this.running = true;

    this.progress = new Progress();
    /** @type {string | null} */
    this.currentLevelId = null;
    this._completeArmed = false;
    this._completeHold = 0;

    this.scene = new THREE.Scene();

    this.camDistance = 48;
    this.camFixedY = 12;
    this.camLookY = 10;
    this._camFollowX = 0;

    this.camera = new THREE.PerspectiveCamera(
      40,
      window.innerWidth / window.innerHeight,
      0.1,
      400
    );
    this.camera.position.set(0, this.camFixedY, this.camDistance);
    this.camera.lookAt(0, this.camLookY, 0);

    this.renderer = new THREE.WebGLRenderer({
      antialias: true,
      powerPreference: "high-performance",
    });
    this.renderer.setPixelRatio(Math.min(window.devicePixelRatio, 2));
    this.renderer.setSize(window.innerWidth, window.innerHeight);
    this.renderer.shadowMap.enabled = true;
    this.renderer.shadowMap.type = THREE.PCFSoftShadowMap;
    this.renderer.toneMapping = THREE.ACESFilmicToneMapping;
    this.renderer.toneMappingExposure = 1.05;
    const mount =
      document.getElementById("game-root") || container;
    mount.appendChild(this.renderer.domElement);

    this.world = new World(this.scene);
    this.heli = new Helicopter(this.scene);
    this.scene.add(this.heli.group);
    this.cargo = new CargoSystem(this.scene, (x) =>
      this.world.getGroundHeight(x)
    );
    this.zones = new ZoneSystem(this.scene, (x) =>
      this.world.getGroundHeight(x)
    );

    this.ui = new LevelUI(
      {
        onSelectLevel: (id) => this.startLevel(id),
        onNextLevel: (id) => this.startLevel(id),
        onOpenSelect: () => {
          this.playing = false;
        },
      },
      this.progress
    );

    this._applyAltitudeCap();

    this._altEl = document.getElementById("altitude");
    this._spdEl = document.getElementById("speed");
    this._leftRopeEl = document.getElementById("left-rope");
    this._rightRopeEl = document.getElementById("right-rope");
    this._levelEl = document.getElementById("level-label");
    this._objEl = document.getElementById("objective");

    this._onResize = () => this._resize();
    window.addEventListener("resize", this._onResize);

    // Esc opens level select
    window.addEventListener("keydown", (e) => {
      if (e.code === "Escape") {
        this.playing = false;
        this.ui.showLevelSelect();
      }
    });

    this._raf = null;
    this._loop = this._loop.bind(this);

    // Start on level select
    this.ui.showLevelSelect();
  }

  start() {
    this.clock.start();
    this._raf = requestAnimationFrame(this._loop);
  }

  /**
   * @param {string} levelId
   */
  startLevel(levelId) {
    if (!this.progress.isUnlocked(levelId)) return;
    const level = getLevelById(levelId);
    if (!level) return;

    this.currentLevelId = levelId;
    this._completeArmed = false;
    this._completeHold = 0;

    // Drop any hooks before clearing cargo
    this.heli.leftRope.drop();
    this.heli.rightRope.drop();

    this.zones.load(level.zones);
    this.cargo.load(level.cargos);

    const hx = level.heliX ?? 0;
    const ground = this.world.getGroundHeight(hx);
    // Sit on the raised home deck when spawning on the helipad
    const padTop =
      Math.abs(hx) < 8 && this.world.helipadTopY != null
        ? this.world.helipadTopY
        : ground;
    const hy = padTop + this.heli.minY;
    this.heli.reset(hx, hy);
    this._camFollowX = hx;
    this.camera.position.x = hx;

    this._updateObjectiveHud();
    this.ui.hide();
    this.playing = true;
  }

  _resize() {
    const w = window.innerWidth;
    const h = window.innerHeight;
    this.camera.aspect = w / h;
    this.camera.updateProjectionMatrix();
    this.renderer.setSize(w, h);
    this._applyAltitudeCap();
  }

  _applyAltitudeCap() {
    const vFov = THREE.MathUtils.degToRad(this.camera.fov);
    const dist = this.camDistance;
    const halfH = Math.tan(vFov / 2) * dist;
    const topY = this.camLookY + halfH;
    const rotorMargin = 2.8;
    this.heli.maxY = Math.max(this.heli.minY + 2, topY - rotorMargin);
  }

  _updateCamera(dt) {
    const p = this.heli.group.position;
    const follow = 1 - Math.pow(0.12, dt);
    this._camFollowX = THREE.MathUtils.lerp(this._camFollowX, p.x, follow);
    this.camera.position.set(
      this._camFollowX,
      this.camFixedY,
      this.camDistance
    );
    this.camera.lookAt(this._camFollowX, this.camLookY, 0);
  }

  _updateHud() {
    if (this._altEl) {
      this._altEl.textContent = `ALT ${this.heli.altitude.toFixed(0)}`;
    }
    if (this._spdEl) {
      this._spdEl.textContent = `SPD ${this.heli.speed.toFixed(0)}`;
    }
    if (this._leftRopeEl) {
      const pct = Math.round(this.heli.leftRope.lengthRatio * 100);
      const tag = this.heli.leftRope.isCarrying ? "●" : "";
      this._leftRopeEl.textContent = `L-ROPE ${pct}%${tag}`;
    }
    if (this._rightRopeEl) {
      const pct = Math.round(this.heli.rightRope.lengthRatio * 100);
      const tag = this.heli.rightRope.isCarrying ? "●" : "";
      this._rightRopeEl.textContent = `R-ROPE ${pct}%${tag}`;
    }
  }

  _updateObjectiveHud() {
    const level = this.currentLevelId
      ? getLevelById(this.currentLevelId)
      : null;
    if (this._levelEl) {
      this._levelEl.textContent = level
        ? `LVL ${level.id} · ${level.name}`
        : "LVL —";
    }
    if (this._objEl) {
      if (!level) {
        this._objEl.textContent = "";
        return;
      }
      let done = 0;
      let total = 0;
      for (const item of this.cargo.items) {
        if (!item.targetZone) continue;
        total++;
        if (item.delivered) done++;
      }
      this._objEl.textContent =
        total > 0 ? `DELIVERED ${done}/${total}` : level.description;
    }
  }

  _checkObjectives(dt) {
    if (!this.currentLevelId || this._completeArmed) return;

    let total = 0;
    let done = 0;
    for (const item of this.cargo.items) {
      if (!item.targetZone) continue;
      total++;
      if (
        !item.delivered &&
        this.zones.isDelivered(item, item.targetZone)
      ) {
        item.delivered = true;
        // Soft snap visual: dim? keep for now
      }
      if (item.delivered) done++;
    }

    this._updateObjectiveHud();

    if (total > 0 && done >= total) {
      this._completeHold += dt;
      // Brief settle so a bounce doesn't false-trigger
      if (this._completeHold >= 0.65) {
        this._onLevelComplete();
      }
    } else {
      this._completeHold = 0;
    }
  }

  _onLevelComplete() {
    if (this._completeArmed || !this.currentLevelId) return;
    this._completeArmed = true;
    this.playing = false;

    const level = getLevelById(this.currentLevelId);
    const next = getNextLevelId(this.currentLevelId);
    this.progress.completeLevel(this.currentLevelId, next);

    this.ui.showLevelComplete(
      this.currentLevelId,
      level?.name ?? "Level"
    );
  }

  _loop() {
    this._raf = requestAnimationFrame(this._loop);
    const dt = Math.min(this.clock.getDelta(), 0.05);
    const t = this.clock.elapsedTime;

    if (this.playing) {
      const state = this.input.getState();
      this.heli.update(dt, state, (x) => this.world.getGroundHeight(x));
      this.cargo.update(dt, this.heli);
      this.heli.leftRope.refreshPinned(this.heli._attachWorldL);
      this.heli.rightRope.refreshPinned(this.heli._attachWorldR);
      this._updateCamera(dt);
      this.world.follow(this._camFollowX, this.camFixedY);
      this.world.update(t);
      this._updateHud();
      this._checkObjectives(dt);
    } else {
      // Idle render: keep world beacon / camera soft-follow
      this.world.follow(this._camFollowX, this.camFixedY);
      this.world.update(t);
    }

    this.renderer.render(this.scene, this.camera);
  }

  dispose() {
    cancelAnimationFrame(this._raf);
    window.removeEventListener("resize", this._onResize);
    this.input.dispose();
    this.renderer.dispose();
    this.renderer.domElement.remove();
  }
}
