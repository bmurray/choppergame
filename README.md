# ChopperGame

A browser-based **side-scrolling** 3D helicopter rescue game built with static HTML/CSS/JS and [Three.js](https://threejs.org/).

Fly a front-facing chopper, lower dual winch ropes with hooks, and pick up crates that have configurable single or dual lift points.

Inspired by **Air Transporter**, the classic Flash game originally from [LudoBox.com](https://www.ludobox.com/).

## Cargo rules

- **Fragility** (`0`–`1`): early levels are invincible; later crates take impact/fall damage and can **fail the level**
- **Loose pads**: set cargo in a wide zone
- **Precision**: align with the ghost outline (position + orientation); snaps locked as static scenery when close enough

## Levels

Five starter levels with drop pads. Progress (unlocked / completed / locked) is stored in **localStorage**.

- Open **Levels** (or press `Esc`) to pick any unlocked stage
- Finish a level → **Next level** or return to the list

## Run

Serve the folder over HTTP (ES modules + CDN import map):

```bash
cd choppergame
python3 -m http.server 8080
```

Open http://localhost:8080

## Controls

| Key | Action |
|-----|--------|
| `←` `→` `↑` `↓` | Move helicopter |
| `Q` / `A` | Left rope up / down |
| `E` / `D` | Right rope up / down |
| `W` / `S` | Both ropes up / down |
| `Z` | Drop left |
| `C` | Drop right |
| `X` | Drop both |
| `Space` | Equalize ropes (hold) |

Hooks auto-latch onto lift rings when the tip is close enough.

## Project layout

```
├── index.html          # Entry + Three.js import map
├── css/style.css
├── js/
│   ├── main.js         # Boot
│   ├── game.js         # Loop, camera, HUD
│   ├── helicopter.js   # Craft + pitch
│   ├── rope.js         # Verlet ropes + hooks
│   ├── cargo.js        # Liftable rigid bodies
│   ├── cargoSystem.js  # Spawns, latch, constraints
│   ├── world.js        # Landscape + facade
│   └── input.js        # Controls
└── assets/             # Future models/textures
```

No build step — Three.js is loaded from jsDelivr via an import map.

## License

MIT
