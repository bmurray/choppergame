/**
 * Level definitions.
 *
 * Cargo fields:
 * - targetZone: loose pad delivery (wide)
 * - precision: { x, y?, angle, posTol, angleTol } — snap-lock placement
 * - fragility: 0 invincible … 1 very fragile (impact/fall fails level)
 */

/** @type {import('./levels.js').LevelDef[] | object[]} */
export const LEVELS = [
  {
    id: "1",
    name: "First Lift",
    description: "Tutorial: haul the invincible crate to the blue pad.",
    heliX: 0,
    zones: [
      { id: "pad", x: 22, halfWidth: 4.5, label: "DROP", color: 0x3d8bfd },
    ],
    cargos: [
      {
        name: "supply",
        x: 11,
        size: { x: 0.9, y: 0.9, z: 0.9 },
        mass: 1.4,
        color: 0xb85050,
        fragility: 0,
        targetZone: "pad",
        liftPoints: [{ id: "eye", local: { x: 0, y: 0.52, z: 0 } }],
      },
    ],
  },
  {
    id: "2",
    name: "Two Hooks",
    description: "Use both winches. Still tough as nails.",
    heliX: 0,
    zones: [
      { id: "pad", x: 26, halfWidth: 5, label: "DROP", color: 0x3d8bfd },
    ],
    cargos: [
      {
        name: "dual-crate",
        x: 12,
        size: { x: 2.2, y: 1.3, z: 1.4 },
        mass: 3.5,
        color: 0xc49a4a,
        fragility: 0,
        targetZone: "pad",
        liftPoints: [
          { id: "left", local: { x: -0.85, y: 0.72, z: 0 } },
          { id: "right", local: { x: 0.85, y: 0.72, z: 0 } },
        ],
      },
    ],
  },
  {
    id: "3",
    name: "Double Drop",
    description: "Two crates. Nearly indestructible — still, land gently.",
    heliX: 0,
    zones: [
      { id: "pad", x: 30, halfWidth: 6, label: "PAD", color: 0x3d8bfd },
    ],
    cargos: [
      {
        name: "box-a",
        x: 10,
        size: { x: 1.1, y: 1.1, z: 1.1 },
        mass: 2,
        color: 0x6b8f71,
        fragility: 0.12,
        targetZone: "pad",
        liftPoints: [{ id: "top", local: { x: 0, y: 0.6, z: 0 } }],
      },
      {
        name: "box-b",
        x: 16,
        size: { x: 1.0, y: 1.2, z: 1.0 },
        mass: 2.2,
        color: 0xb85050,
        fragility: 0.12,
        targetZone: "pad",
        liftPoints: [{ id: "eye", local: { x: 0, y: 0.65, z: 0 } }],
      },
    ],
  },
  {
    id: "4",
    name: "Handle with Care",
    description: "Fragile loads. High drops will wreck them and fail the level.",
    heliX: 0,
    zones: [
      { id: "blue", x: -20, halfWidth: 4.5, label: "BLUE", color: 0x3d8bfd },
      { id: "gold", x: 24, halfWidth: 4.5, label: "GOLD", color: 0xd4a017 },
    ],
    cargos: [
      {
        name: "blue-box",
        x: -10,
        size: { x: 1.2, y: 1.0, z: 1.1 },
        mass: 2,
        color: 0x4a7ab5,
        fragility: 0.55,
        targetZone: "blue",
        liftPoints: [{ id: "top", local: { x: 0, y: 0.55, z: 0 } }],
      },
      {
        name: "gold-box",
        x: 12,
        size: { x: 1.2, y: 1.0, z: 1.1 },
        mass: 2,
        color: 0xc9a227,
        fragility: 0.55,
        targetZone: "gold",
        liftPoints: [{ id: "top", local: { x: 0, y: 0.55, z: 0 } }],
      },
    ],
  },
  {
    id: "5",
    name: "Precision Fit",
    description:
      "Seat the crate in the marked slot — position and orientation. Ghost shows the target.",
    heliX: 0,
    zones: [
      {
        id: "slot",
        x: 28,
        halfWidth: 2.2,
        label: "SLOT",
        color: 0x7ec8ff,
        type: "precision",
        angle: 0,
      },
    ],
    cargos: [
      {
        name: "module",
        x: 12,
        size: { x: 1.6, y: 1.2, z: 1.3 },
        mass: 3.2,
        color: 0x6a8faf,
        fragility: 0.35,
        precision: {
          x: 28,
          angle: 0,
          posTol: 1.5,
          angleTol: 0.4,
          zoneId: "slot",
        },
        liftPoints: [
          { id: "left", local: { x: -0.6, y: 0.65, z: 0 } },
          { id: "right", local: { x: 0.6, y: 0.65, z: 0 } },
        ],
      },
    ],
  },
  {
    id: "6",
    name: "Glass Run",
    description:
      "Fragile + precision. Soft landings, upright only — match the ghost (top up).",
    heliX: 0,
    zones: [
      {
        id: "dock",
        x: 32,
        halfWidth: 2.2,
        label: "DOCK",
        color: 0xff88aa,
        type: "precision",
        angle: 0,
      },
    ],
    cargos: [
      {
        name: "glass",
        x: 11,
        size: { x: 1.4, y: 1.5, z: 1.0 },
        mass: 2.4,
        color: 0xaaccff,
        fragility: 0.75,
        precision: {
          x: 32,
          angle: 0,
          posTol: 1.6,
          angleTol: 0.4,
          zoneId: "dock",
        },
        liftPoints: [
          { id: "left", local: { x: -0.55, y: 0.8, z: 0 } },
          { id: "right", local: { x: 0.55, y: 0.8, z: 0 } },
        ],
      },
    ],
  },
  {
    id: "7",
    name: "Heavy Lift",
    description:
      "Haul the concrete slab with BOTH hooks. It will sag hard — keep climb in and go slow.",
    heliX: 0,
    zones: [
      { id: "yard", x: 36, halfWidth: 6, label: "YARD", color: 0x8899aa },
    ],
    cargos: [
      {
        name: "slab",
        x: 12,
        size: { x: 3.4, y: 0.85, z: 1.9 },
        mass: 28,
        color: 0x5a6068,
        fragility: 0,
        targetZone: "yard",
        liftPoints: [
          { id: "left", local: { x: -1.35, y: 0.42, z: 0 } },
          { id: "right", local: { x: 1.35, y: 0.42, z: 0 } },
        ],
      },
    ],
  },
];

export function getLevelById(id) {
  return LEVELS.find((l) => l.id === id) ?? null;
}

export function getNextLevelId(id) {
  const i = LEVELS.findIndex((l) => l.id === id);
  if (i < 0 || i >= LEVELS.length - 1) return null;
  return LEVELS[i + 1].id;
}

export function getFirstLevelId() {
  return LEVELS[0]?.id ?? null;
}
