/**
 * Helicoptee controls
 *
 * Arrows     — move helicopter
 * Q / A      — left rope up / down
 * E / D      — right rope up / down
 * W / S      — both ropes up / down
 * Z          — drop left
 * C          — drop right
 * X          — drop both
 * Space      — equalize ropes (hold)
 */
export class Input {
  constructor() {
    this.keys = new Set();
    /** @type {Set<string>} */
    this._justPressed = new Set();

    this._block = new Set([
      "Space",
      "ArrowUp",
      "ArrowDown",
      "ArrowLeft",
      "ArrowRight",
    ]);

    this._onKeyDown = (e) => {
      const code = e.code;
      if (!this.keys.has(code)) {
        this._justPressed.add(code);
      }
      this.keys.add(code);
      if (this._block.has(code)) e.preventDefault();
      // Don't let browser steal game keys when focused
      if (
        code === "KeyZ" ||
        code === "KeyX" ||
        code === "KeyC" ||
        code === "KeyQ" ||
        code === "KeyE"
      ) {
        e.preventDefault();
      }
    };
    this._onKeyUp = (e) => {
      this.keys.delete(e.code);
    };
    this._onBlur = () => {
      this.keys.clear();
      this._justPressed.clear();
    };

    window.addEventListener("keydown", this._onKeyDown);
    window.addEventListener("keyup", this._onKeyUp);
    window.addEventListener("blur", this._onBlur);
  }

  down(code) {
    return this.keys.has(code);
  }

  pressed(code) {
    return this._justPressed.has(code);
  }

  getState() {
    let move = 0;
    let climb = 0;
    if (this.down("ArrowLeft")) move -= 1;
    if (this.down("ArrowRight")) move += 1;
    if (this.down("ArrowUp")) climb += 1;
    if (this.down("ArrowDown")) climb -= 1;

    let leftRope = 0;
    let rightRope = 0;

    if (this.down("KeyQ")) leftRope -= 1;
    if (this.down("KeyA")) leftRope += 1;
    if (this.down("KeyE")) rightRope -= 1;
    if (this.down("KeyD")) rightRope += 1;

    if (this.down("KeyW")) {
      leftRope -= 1;
      rightRope -= 1;
    }
    if (this.down("KeyS")) {
      leftRope += 1;
      rightRope += 1;
    }

    leftRope = Math.max(-1, Math.min(1, leftRope));
    rightRope = Math.max(-1, Math.min(1, rightRope));

    const equalize = this.down("Space");

    // Edge-triggered drops (Z left, C right, X both)
    const dropLeft = this.pressed("KeyZ");
    const dropRight = this.pressed("KeyC");
    const dropBoth = this.pressed("KeyX");
    // Held: block re-attach for that hook the whole time the key is down
    const dropLeftHeld = this.down("KeyZ") || this.down("KeyX");
    const dropRightHeld = this.down("KeyC") || this.down("KeyX");

    this._justPressed.clear();

    return {
      move,
      climb,
      leftRope,
      rightRope,
      equalize,
      dropLeft,
      dropRight,
      dropBoth,
      dropLeftHeld,
      dropRightHeld,
    };
  }

  getAxes() {
    return this.getState();
  }

  dispose() {
    window.removeEventListener("keydown", this._onKeyDown);
    window.removeEventListener("keyup", this._onKeyUp);
    window.removeEventListener("blur", this._onBlur);
  }
}
