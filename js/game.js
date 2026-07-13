import * as THREE from "three";
import { Input } from "./input.js?v=9";
import { Helicopter } from "./helicopter.js?v=9";
import { World } from "./world.js?v=9";
import { CargoSystem } from "./cargoSystem.js?v=9";

export class Game {
  constructor(container = document.body) {
    this.container = container;
    this.clock = new THREE.Clock();
    this.input = new Input();
    this.running = true;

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
    container.appendChild(this.renderer.domElement);

    this.world = new World(this.scene);
    this.heli = new Helicopter(this.scene);
    this.scene.add(this.heli.group);
    this.cargo = new CargoSystem(this.scene, (x) =>
      this.world.getGroundHeight(x)
    );

    this._applyAltitudeCap();

    this._altEl = document.getElementById("altitude");
    this._spdEl = document.getElementById("speed");
    this._leftRopeEl = document.getElementById("left-rope");
    this._rightRopeEl = document.getElementById("right-rope");

    this._onResize = () => this._resize();
    window.addEventListener("resize", this._onResize);

    this._raf = null;
    this._loop = this._loop.bind(this);
  }

  start() {
    this.clock.start();
    this._raf = requestAnimationFrame(this._loop);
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

  _loop() {
    this._raf = requestAnimationFrame(this._loop);
    const dt = Math.min(this.clock.getDelta(), 0.05);
    const t = this.clock.elapsedTime;

    if (this.running) {
      const state = this.input.getState();
      this.heli.update(dt, state, (x) => this.world.getGroundHeight(x));
      this.cargo.update(dt, this.heli);
      // Refresh rope mesh after cargo constraints moved lift points
      this.heli.leftRope.refreshPinned(this.heli._attachWorldL);
      this.heli.rightRope.refreshPinned(this.heli._attachWorldR);
      this._updateCamera(dt);
      this.world.follow(this._camFollowX, this.camFixedY);
      this.world.update(t);
      this._updateHud();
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
