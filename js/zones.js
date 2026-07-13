import * as THREE from "three";

/**
 * Drop zones: visuals + solid support height for cargo physics.
 */
export class ZoneSystem {
  /**
   * @param {THREE.Scene} scene
   * @param {(x: number) => number} getGroundHeight
   */
  constructor(scene, getGroundHeight) {
    this.scene = scene;
    this.getTerrainHeight = getGroundHeight;
    /** @type {{ def: object, mesh: THREE.Group, topY: number }[]} */
    this.zones = [];
    this._group = new THREE.Group();
    scene.add(this._group);
    /** Pad deck height above terrain */
    this.padRise = 0.16;
  }

  /** Terrain only (no pads). */
  getGroundHeight(x) {
    return this.getTerrainHeight(x);
  }

  /**
   * Solid floor for physics: terrain or pad top if over a zone.
   * @param {number} x
   */
  supportHeight(x) {
    let y = this.getTerrainHeight(x);
    for (const z of this.zones) {
      if (Math.abs(x - z.def.x) <= z.def.halfWidth + 0.15) {
        y = Math.max(y, z.topY);
      }
    }
    return y;
  }

  clear() {
    while (this._group.children.length) {
      const c = this._group.children[0];
      this._group.remove(c);
      c.traverse((o) => {
        if (o.geometry) o.geometry.dispose();
        if (o.material) {
          if (Array.isArray(o.material)) o.material.forEach((m) => m.dispose());
          else o.material.dispose();
        }
      });
    }
    this.zones = [];
  }

  /**
   * @param {object[]} defs
   */
  load(defs) {
    this.clear();
    for (const def of defs) {
      const groundY = this.getTerrainHeight(def.x);
      const topY = groundY + this.padRise;
      const g = new THREE.Group();
      const color = def.color ?? 0x3d8bfd;
      const w = def.halfWidth * 2;
      const depth = 5.5;
      const slabH = this.padRise;

      const slab = new THREE.Mesh(
        new THREE.BoxGeometry(w, slabH, depth),
        new THREE.MeshStandardMaterial({
          color: 0x3a4550,
          roughness: 0.88,
          metalness: 0.05,
        })
      );
      slab.position.set(def.x, groundY + slabH * 0.5, 0);
      slab.receiveShadow = true;
      slab.castShadow = true;
      g.add(slab);

      const paint = new THREE.Mesh(
        new THREE.PlaneGeometry(w * 0.92, depth * 0.85),
        new THREE.MeshStandardMaterial({
          color,
          transparent: true,
          opacity: 0.45,
          roughness: 0.85,
          metalness: 0.08,
          side: THREE.DoubleSide,
          depthWrite: false,
          polygonOffset: true,
          polygonOffsetFactor: -2,
          polygonOffsetUnits: -2,
        })
      );
      paint.rotation.x = -Math.PI / 2;
      paint.position.set(def.x, topY + 0.02, 0);
      g.add(paint);

      const ring = new THREE.Mesh(
        new THREE.RingGeometry(def.halfWidth * 0.45, def.halfWidth * 0.62, 40),
        new THREE.MeshStandardMaterial({
          color: 0xffffff,
          transparent: true,
          opacity: 0.85,
          side: THREE.DoubleSide,
          roughness: 0.55,
          depthWrite: false,
          polygonOffset: true,
          polygonOffsetFactor: -3,
          polygonOffsetUnits: -3,
        })
      );
      ring.rotation.x = -Math.PI / 2;
      ring.position.set(def.x, topY + 0.03, 0);
      g.add(ring);

      for (const sx of [-def.halfWidth + 0.15, def.halfWidth - 0.15]) {
        const post = new THREE.Mesh(
          new THREE.BoxGeometry(0.18, 1.0, 0.18),
          new THREE.MeshStandardMaterial({
            color,
            emissive: color,
            emissiveIntensity: 0.3,
            roughness: 0.55,
          })
        );
        post.position.set(def.x + sx, groundY + 0.56, depth * 0.35);
        post.castShadow = true;
        g.add(post);
      }

      if (def.type === "precision") {
        const chev = new THREE.Mesh(
          new THREE.ConeGeometry(0.35, 0.9, 3),
          new THREE.MeshStandardMaterial({
            color: 0xffffff,
            emissive: color,
            emissiveIntensity: 0.35,
            roughness: 0.4,
          })
        );
        chev.position.set(def.x, topY + 0.2, 0);
        chev.rotation.z = (def.angle ?? 0) - Math.PI / 2;
        g.add(chev);
      }

      this._group.add(g);
      this.zones.push({ def, mesh: g, topY });
    }
  }

  getById(id) {
    return this.zones.find((z) => z.def.id === id)?.def ?? null;
  }

  getEntry(id) {
    return this.zones.find((z) => z.def.id === id) ?? null;
  }

  /**
   * Pad top Y for a zone id, or null.
   * @param {string} id
   */
  topYFor(id) {
    return this.getEntry(id)?.topY ?? null;
  }

  isDelivered(item, zoneId) {
    const entry = this.getEntry(zoneId);
    if (!entry) return false;
    const zone = entry.def;
    if (item.isAttached) return false;

    const x = item.position.x;
    if (Math.abs(x - zone.x) > zone.halfWidth) return false;

    const floor = this.supportHeight(x);
    const bottom = item.getWorldAABB().minY;
    if (bottom > floor + 0.55) return false;

    const speed = Math.hypot(item.velocity.x, item.velocity.y);
    if (speed > 2.5) return false;
    if (Math.abs(item.omega) > 3) return false;

    return true;
  }
}
