import * as THREE from "three";

const WORLD_LENGTH = 500;

/**
 * Side-scroller landscape. Terrain and near-camera facade occupy
 * non-overlapping Z bands to avoid z-fighting.
 *
 *   far / playfield  z ≲ NEAR_EDGE
 *   facade face      z  = NEAR_EDGE
 *   apron / under    z  > NEAR_EDGE  (toward camera)
 */
const NEAR_EDGE = 12;

export class World {
  constructor(scene) {
    this.scene = scene;
    this._beacon = null;
    this._facade = null;
    this.helipadTopY = null;
    this._addLights();
    this._addSky();
    this._addTerrain();
    this._addFacade();
    this._addProps();
  }

  _addLights() {
    this.scene.add(new THREE.AmbientLight(0x99bbdd, 0.5));

    const sun = new THREE.DirectionalLight(0xfff2dd, 1.3);
    sun.position.set(30, 80, 50);
    sun.castShadow = true;
    sun.shadow.mapSize.set(2048, 2048);
    sun.shadow.camera.near = 5;
    sun.shadow.camera.far = 200;
    sun.shadow.camera.left = -60;
    sun.shadow.camera.right = 60;
    sun.shadow.camera.top = 40;
    sun.shadow.camera.bottom = -20;
    sun.shadow.bias = -0.0004;
    this.sun = sun;
    this.scene.add(sun);

    this.scene.add(new THREE.HemisphereLight(0x87b8e8, 0x3a5a30, 0.4));
  }

  _addSky() {
    this.scene.background = new THREE.Color(0x6eb6e0);
    this.scene.fog = new THREE.Fog(0x8ec4e0, 50, 180);
  }

  getGroundHeight(x) {
    const hills =
      Math.sin(x * 0.035) * 2.2 +
      Math.sin(x * 0.09 + 1.3) * 0.9 +
      Math.cos(x * 0.02) * 1.1;
    const flat = 1 - THREE.MathUtils.smoothstep(12, 28, Math.abs(x));
    let y = Math.max(0, hills * (1 - flat));
    // Raised home helipad deck (set in _addTerrain)
    if (this.helipadTopY != null && Math.abs(x) <= 7.1) {
      y = Math.max(y, this.helipadTopY);
    }
    return y;
  }

  _addTerrain() {
    // Playfield only — stops at NEAR_EDGE so facade owns everything camera-side
    const segs = 200;
    const depth = 40; // covers z in [-depth/2, +depth/2] before position shift
    const geo = new THREE.PlaneGeometry(WORLD_LENGTH, depth, segs, 10);
    geo.rotateX(-Math.PI / 2);

    const pos = geo.attributes.position;
    const colors = new Float32Array(pos.count * 3);
    const color = new THREE.Color();

    // Place so far edge is distant and near edge ≈ NEAR_EDGE
    // local z ∈ [-20, 20]; position.z = NEAR_EDGE - 20 → world z ∈ [NEAR_EDGE-40, NEAR_EDGE]
    const groundZ = NEAR_EDGE - depth / 2;

    for (let i = 0; i < pos.count; i++) {
      const x = pos.getX(i);
      const zLocal = pos.getZ(i);
      const zWorld = zLocal + groundZ;
      let y = this.getGroundHeight(x);
      y += Math.max(0, -zWorld) * 0.015;
      pos.setY(i, y);

      const t = THREE.MathUtils.clamp(y / 5, 0, 1);
      const depthT = THREE.MathUtils.clamp((zLocal + depth / 2) / depth, 0, 1);
      color.setHSL(0.28 - t * 0.1, 0.42, 0.26 + t * 0.18 + depthT * 0.05);
      colors[i * 3] = color.r;
      colors[i * 3 + 1] = color.g;
      colors[i * 3 + 2] = color.b;
    }
    geo.setAttribute("color", new THREE.BufferAttribute(colors, 3));
    geo.computeVertexNormals();

    const ground = new THREE.Mesh(
      geo,
      new THREE.MeshStandardMaterial({
        vertexColors: true,
        roughness: 0.92,
        metalness: 0.04,
      })
    );
    ground.receiveShadow = true;
    ground.position.z = groundZ;
    this.scene.add(ground);

    // Home helipad — raised deck so it never z-fights the terrain mesh
    const padY = 0.18;
    const pad = new THREE.Mesh(
      new THREE.CylinderGeometry(7.2, 7.4, 0.16, 48),
      new THREE.MeshStandardMaterial({
        color: 0x4a5560,
        roughness: 0.82,
        metalness: 0.08,
        polygonOffset: true,
        polygonOffsetFactor: -2,
        polygonOffsetUnits: -2,
      })
    );
    pad.position.set(0, padY * 0.5, 0);
    pad.receiveShadow = true;
    pad.castShadow = true;
    this.scene.add(pad);

    const deck = new THREE.Mesh(
      new THREE.CircleGeometry(7.0, 48),
      new THREE.MeshStandardMaterial({
        color: 0x5a6570,
        roughness: 0.78,
        metalness: 0.06,
        polygonOffset: true,
        polygonOffsetFactor: -3,
        polygonOffsetUnits: -3,
      })
    );
    deck.rotation.x = -Math.PI / 2;
    deck.position.set(0, padY + 0.01, 0);
    deck.receiveShadow = true;
    this.scene.add(deck);

    const ring = new THREE.Mesh(
      new THREE.RingGeometry(5.0, 5.9, 48),
      new THREE.MeshStandardMaterial({
        color: 0xd4a017,
        side: THREE.DoubleSide,
        roughness: 0.5,
        metalness: 0.2,
        polygonOffset: true,
        polygonOffsetFactor: -4,
        polygonOffsetUnits: -4,
      })
    );
    ring.rotation.x = -Math.PI / 2;
    ring.position.set(0, padY + 0.025, 0);
    this.scene.add(ring);

    // Center H mark
    const hMat = new THREE.MeshStandardMaterial({
      color: 0xf0f4f8,
      roughness: 0.55,
      polygonOffset: true,
      polygonOffsetFactor: -5,
      polygonOffsetUnits: -5,
    });
    const hBar = new THREE.Mesh(new THREE.BoxGeometry(2.4, 0.04, 0.45), hMat);
    hBar.position.set(0, padY + 0.04, 0);
    this.scene.add(hBar);
    const hCross = new THREE.Mesh(new THREE.BoxGeometry(0.45, 0.04, 2.4), hMat);
    hCross.position.set(0, padY + 0.04, 0);
    this.scene.add(hCross);

    // Skids rest a bit higher on the deck
    this.helipadTopY = padY + 0.05;

    // Background hills (well behind playfield — no overlap)
    const bgGeo = new THREE.PlaneGeometry(WORLD_LENGTH * 1.2, 40, 80, 1);
    const bgPos = bgGeo.attributes.position;
    for (let i = 0; i < bgPos.count; i++) {
      const x = bgPos.getX(i);
      const y = bgPos.getY(i);
      if (y > 0) {
        bgPos.setY(
          i,
          8 +
            Math.sin(x * 0.03) * 6 +
            Math.sin(x * 0.07 + 2) * 3 +
            Math.abs(Math.sin(x * 0.02)) * 4
        );
      }
    }
    bgGeo.computeVertexNormals();
    const bg = new THREE.Mesh(
      bgGeo,
      new THREE.MeshStandardMaterial({
        color: 0x4a7a55,
        roughness: 1,
        flatShading: true,
      })
    );
    bg.position.set(0, 0, -45);
    this.scene.add(bg);

    const far = bg.clone();
    far.material = new THREE.MeshStandardMaterial({
      color: 0x6a9aaa,
      roughness: 1,
    });
    far.position.set(20, 4, -70);
    far.scale.set(1.3, 1.4, 1);
    this.scene.add(far);
  }

  /**
   * Camera-side fill only. Strictly z > NEAR_EDGE so it never co-planar
   * with the playfield ground.
   */
  _addFacade() {
    this._facade = new THREE.Group();

    const grass = new THREE.MeshStandardMaterial({
      color: 0x3a6b35,
      roughness: 0.95,
      metalness: 0.02,
      // Bias so apron wins cleanly if anything ever grazes it
      polygonOffset: true,
      polygonOffsetFactor: 1,
      polygonOffsetUnits: 1,
    });
    const dirt = new THREE.MeshStandardMaterial({
      color: 0x5a4030,
      roughness: 1,
      metalness: 0,
      polygonOffset: true,
      polygonOffsetFactor: 1,
      polygonOffsetUnits: 1,
    });
    const deep = new THREE.MeshStandardMaterial({
      color: 0x2a2218,
      roughness: 1,
      metalness: 0,
    });

    // Vertical earth face sitting just camera-side of NEAR_EDGE
    const faceH = 80;
    const face = new THREE.Mesh(new THREE.PlaneGeometry(240, faceH), dirt);
    // Top of face at y≈0 (ground line); extends downward
    face.position.set(0, -faceH / 2, NEAR_EDGE + 0.15);
    this._facade.add(face);

    // Apron only in camera half-space — starts at NEAR_EDGE, goes toward camera
    const apronDepth = 45;
    const apron = new THREE.Mesh(
      new THREE.PlaneGeometry(240, apronDepth),
      grass
    );
    apron.rotation.x = -Math.PI / 2;
    // Center so near edge of apron is at NEAR_EDGE + small gap
    apron.position.set(0, -0.02, NEAR_EDGE + apronDepth / 2 + 0.2);
    apron.receiveShadow = true;
    this._facade.add(apron);

    // Deep underfloor — well below apron, no coplanar fight
    const under = new THREE.Mesh(new THREE.PlaneGeometry(280, 90), deep);
    under.rotation.x = -Math.PI / 2;
    under.position.set(0, -4, NEAR_EDGE + 40);
    this._facade.add(under);

    // Grass lip on the cliff top (box, not coplanar with apron or face)
    const cap = new THREE.Mesh(new THREE.BoxGeometry(240, 0.4, 0.8), grass);
    cap.position.set(0, 0.15, NEAR_EDGE + 0.4);
    this._facade.add(cap);

    this.scene.add(this._facade);
  }

  _addProps() {
    const rng = mulberry32(7);
    const trunkMat = new THREE.MeshStandardMaterial({ color: 0x4a3220 });
    const leafMat = new THREE.MeshStandardMaterial({ color: 0x2d5a27 });

    for (let i = 0; i < 50; i++) {
      const x = (rng() - 0.5) * WORLD_LENGTH * 0.9;
      if (Math.abs(x) < 14) continue;
      const z = -6 - rng() * 18;
      const y = this.getGroundHeight(x);
      const tree = new THREE.Group();
      const trunk = new THREE.Mesh(
        new THREE.CylinderGeometry(0.12, 0.2, 1.2, 5),
        trunkMat
      );
      trunk.position.y = 0.6;
      trunk.castShadow = true;
      tree.add(trunk);
      const leaf = new THREE.Mesh(
        new THREE.ConeGeometry(0.9 + rng() * 0.5, 2 + rng(), 6),
        leafMat
      );
      leaf.position.y = 2.1;
      leaf.castShadow = true;
      tree.add(leaf);
      tree.position.set(x, y, z);
      this.scene.add(tree);
    }

    const towerX = 55;
    const tower = new THREE.Group();
    const pole = new THREE.Mesh(
      new THREE.CylinderGeometry(0.12, 0.2, 16, 6),
      new THREE.MeshStandardMaterial({ color: 0x777777, metalness: 0.7 })
    );
    pole.position.y = 8;
    pole.castShadow = true;
    tower.add(pole);
    const beacon = new THREE.Mesh(
      new THREE.SphereGeometry(0.3, 10, 10),
      new THREE.MeshStandardMaterial({
        color: 0xff2222,
        emissive: 0xff0000,
        emissiveIntensity: 0.9,
      })
    );
    beacon.position.y = 16.2;
    tower.add(beacon);
    tower.add(new THREE.PointLight(0xff3333, 1.5, 30).translateY(16.2));
    tower.position.set(towerX, this.getGroundHeight(towerX), -2);
    this.scene.add(tower);
    this._beacon = beacon;

    for (let i = 0; i < 8; i++) {
      const x = -120 + i * 38 + rng() * 8;
      if (Math.abs(x) < 20) continue;
      const h = 4 + rng() * 10;
      const b = new THREE.Mesh(
        new THREE.BoxGeometry(3 + rng() * 2, h, 3 + rng() * 2),
        new THREE.MeshStandardMaterial({
          color: new THREE.Color().setHSL(0.08, 0.15, 0.35 + rng() * 0.2),
          roughness: 0.85,
        })
      );
      b.position.set(x, this.getGroundHeight(x) + h / 2, -12 - rng() * 8);
      b.castShadow = true;
      b.receiveShadow = true;
      this.scene.add(b);
    }
  }

  follow(x, y) {
    if (this.sun) {
      this.sun.position.set(x + 30, y + 70, 50);
      this.sun.target.position.set(x, y, 0);
      this.sun.target.updateMatrixWorld();
      if (!this.sun.target.parent) this.scene.add(this.sun.target);
    }
    if (this._facade) {
      this._facade.position.x = x;
      this._facade.position.y = this.getGroundHeight(x);
    }
  }

  update(t) {
    if (this._beacon) {
      this._beacon.material.emissiveIntensity =
        0.45 + 0.55 * (0.5 + 0.5 * Math.sin(t * 4));
    }
  }
}

function mulberry32(a) {
  return function () {
    let t = (a += 0x6d2b79f5);
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}
