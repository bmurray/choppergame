import { Game } from "./game.js?v=9";

const overlay = document.getElementById("overlay");
const game = new Game();

function hideOverlay() {
  overlay?.classList.add("hidden");
}

overlay?.addEventListener("click", hideOverlay);
window.addEventListener(
  "keydown",
  () => {
    hideOverlay();
  },
  { once: true }
);

game.start();
