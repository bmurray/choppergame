import { getNextLevelId } from "./levels.js?v=37";

/**
 * Menus: level select, complete, fail/retry.
 */
export class LevelUI {
  /**
   * @param {object} handlers
   * @param {(levelId: string) => void} handlers.onSelectLevel
   * @param {(levelId: string) => void} handlers.onNextLevel
   * @param {(levelId: string) => void} handlers.onRetryLevel
   * @param {() => void} handlers.onOpenSelect
   * @param {import("./progress.js").Progress} progress
   */
  constructor(handlers, progress) {
    this.handlers = handlers;
    this.progress = progress;

    this.root = document.getElementById("menu");
    this.selectPanel = document.getElementById("level-select");
    this.completePanel = document.getElementById("level-complete");
    this.failPanel = document.getElementById("level-fail");
    this.listEl = document.getElementById("level-list");
    this.completeTitle = document.getElementById("complete-title");
    this.completeSub = document.getElementById("complete-sub");
    this.failTitle = document.getElementById("fail-title");
    this.failSub = document.getElementById("fail-sub");
    this.nextBtn = document.getElementById("btn-next-level");
    this.selectBtn = document.getElementById("btn-level-select");
    this.failRetryBtn = document.getElementById("btn-fail-retry");
    this.failSelectBtn = document.getElementById("btn-fail-select");
    this.menuBtn = document.getElementById("btn-menu");

    this._completedId = null;
    this._failedId = null;

    this.nextBtn?.addEventListener("click", (e) => {
      e.preventDefault();
      const next = this._completedId
        ? getNextLevelId(this._completedId)
        : null;
      if (next && this.progress.isUnlocked(next)) {
        this.hide();
        this.handlers.onNextLevel(next);
      } else {
        this.showLevelSelect();
      }
    });

    this.selectBtn?.addEventListener("click", (e) => {
      e.preventDefault();
      this.showLevelSelect();
    });

    this.failRetryBtn?.addEventListener("click", (e) => {
      e.preventDefault();
      if (this._failedId) {
        this.hide();
        this.handlers.onRetryLevel(this._failedId);
      }
    });

    this.failSelectBtn?.addEventListener("click", (e) => {
      e.preventDefault();
      this.showLevelSelect();
    });

    this.menuBtn?.addEventListener("click", (e) => {
      e.preventDefault();
      this.handlers.onOpenSelect();
      this.showLevelSelect();
    });
  }

  _hideAllPanels() {
    this.selectPanel?.classList.add("is-hidden");
    this.completePanel?.classList.add("is-hidden");
    this.failPanel?.classList.add("is-hidden");
  }

  showLevelSelect() {
    this._renderList();
    this.root?.classList.remove("is-hidden");
    this._hideAllPanels();
    this.selectPanel?.classList.remove("is-hidden");
  }

  showLevelComplete(completedId, levelName) {
    this._completedId = completedId;
    const next = getNextLevelId(completedId);
    const hasNext = !!(next && this.progress.isUnlocked(next));

    if (this.completeTitle) this.completeTitle.textContent = "Level complete";
    if (this.completeSub) {
      this.completeSub.textContent = hasNext
        ? `${levelName} finished. Ready for the next one?`
        : `${levelName} finished. All available levels cleared!`;
    }
    if (this.nextBtn) {
      this.nextBtn.textContent = hasNext ? "Next level" : "Level select";
    }

    this.root?.classList.remove("is-hidden");
    this._hideAllPanels();
    this.completePanel?.classList.remove("is-hidden");
  }

  /**
   * @param {string} levelId
   * @param {string} levelName
   * @param {string} reason
   */
  showLevelFail(levelId, levelName, reason) {
    this._failedId = levelId;
    if (this.failTitle) this.failTitle.textContent = "Mission failed";
    if (this.failSub) {
      this.failSub.textContent = `${levelName}: ${reason}`;
    }
    this.root?.classList.remove("is-hidden");
    this._hideAllPanels();
    this.failPanel?.classList.remove("is-hidden");
  }

  hide() {
    this.root?.classList.add("is-hidden");
  }

  get isOpen() {
    return !!this.root && !this.root.classList.contains("is-hidden");
  }

  _renderList() {
    if (!this.listEl) return;
    this.listEl.replaceChildren();

    for (const row of this.progress.listWithStatus()) {
      const el = document.createElement("div");
      el.className = `level-row is-${row.status}`;
      el.setAttribute("role", "listitem");

      if (row.status === "locked") {
        el.classList.add("is-locked");
        el.setAttribute("aria-disabled", "true");
      } else {
        el.setAttribute("role", "button");
        el.tabIndex = 0;
        const activate = (e) => {
          e.preventDefault();
          this.hide();
          this.handlers.onSelectLevel(row.id);
        };
        el.addEventListener("click", activate);
        el.addEventListener("keydown", (e) => {
          if (e.key === "Enter" || e.key === " ") activate(e);
        });
      }

      const num = document.createElement("div");
      num.className = "level-num";
      num.textContent = String(row.index).padStart(2, "0");

      const body = document.createElement("div");
      body.className = "level-body";
      const name = document.createElement("div");
      name.className = "level-name";
      name.textContent = row.name;
      const desc = document.createElement("div");
      desc.className = "level-desc";
      desc.textContent = row.description;
      body.append(name, desc);

      const badge = document.createElement("div");
      badge.className = "level-badge";
      badge.textContent =
        row.status === "completed"
          ? "Done"
          : row.status === "unlocked"
            ? "Play"
            : "Locked";

      el.append(num, body, badge);
      this.listEl.appendChild(el);
    }
  }
}
