/**
 * Level definitions for ChopperGame.
 *
 * Home helipad is at x ≈ 0. Drop zones should sit clear of that pad
 * (roughly |x| > 12) so objectives are not stacked on the spawn deck.
 */

/** @typedef {{ id: string, x: number, halfWidth: number, label?: string, color?: number }} LevelZone */
/** @typedef {object} LevelCargo */
/** @typedef {{
 *   id: string,
 *   name: string,
 *   description: string,
 *   heliX?: number,
 *   zones: LevelZone[],
 *   cargos: LevelCargo[],
 * }} LevelDef */

/** @type {LevelDef[]} */
export const LEVELS = [
  {
    id: "1",
    name: "First Lift",
    description: "Hook the supply crate to the right and set it on the blue drop pad.",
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
        targetZone: "pad",
        liftPoints: [{ id: "eye", local: { x: 0, y: 0.52, z: 0 } }],
      },
    ],
  },
  {
    id: "2",
    name: "Two Hooks",
    description: "Latch both winches on the dual-ring crate. Deliver to the far pad.",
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
    description: "Haul both crates east onto the shared drop pad.",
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
        targetZone: "pad",
        liftPoints: [{ id: "top", local: { x: 0, y: 0.6, z: 0 } }],
      },
      {
        name: "box-b",
        x: 16,
        size: { x: 1.0, y: 1.2, z: 1.0 },
        mass: 2.2,
        color: 0xb85050,
        targetZone: "pad",
        liftPoints: [{ id: "eye", local: { x: 0, y: 0.65, z: 0 } }],
      },
    ],
  },
  {
    id: "4",
    name: "Split Delivery",
    description: "Blue crate → blue pad (west). Gold crate → gold pad (east).",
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
        targetZone: "blue",
        liftPoints: [{ id: "top", local: { x: 0, y: 0.55, z: 0 } }],
      },
      {
        name: "gold-box",
        x: 12,
        size: { x: 1.2, y: 1.0, z: 1.1 },
        mass: 2,
        color: 0xc9a227,
        targetZone: "gold",
        liftPoints: [{ id: "top", local: { x: 0, y: 0.55, z: 0 } }],
      },
    ],
  },
  {
    id: "5",
    name: "Heavy Haul",
    description: "Dual-hook the heavy pallet and set it on the far yard pad.",
    heliX: 0,
    zones: [
      { id: "pad", x: 34, halfWidth: 5.5, label: "YARD", color: 0x3d8bfd },
    ],
    cargos: [
      {
        name: "pallet",
        x: 11,
        size: { x: 2.6, y: 0.9, z: 1.5 },
        mass: 5,
        color: 0x8b6914,
        targetZone: "pad",
        liftPoints: [
          { id: "left", local: { x: -1.05, y: 0.55, z: 0 } },
          { id: "right", local: { x: 1.05, y: 0.55, z: 0 } },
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
