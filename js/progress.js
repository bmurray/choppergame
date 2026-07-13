import { LEVELS, getFirstLevelId } from "./levels.js?v=37";

const STORAGE_KEY = "choppergame.progress.v1";

/**
 * Browser progress: which levels are locked / unlocked / completed.
 * Persisted in localStorage.
 */
export class Progress {
  constructor() {
    /** @type {Set<string>} */
    this.unlocked = new Set();
    /** @type {Set<string>} */
    this.completed = new Set();
    this._load();
  }

  _default() {
    const first = getFirstLevelId();
    this.unlocked = new Set(first ? [first] : []);
    this.completed = new Set();
  }

  _load() {
    try {
      const raw = localStorage.getItem(STORAGE_KEY);
      if (!raw) {
        this._default();
        this.save();
        return;
      }
      const data = JSON.parse(raw);
      this.unlocked = new Set(
        Array.isArray(data.unlocked) ? data.unlocked.map(String) : []
      );
      this.completed = new Set(
        Array.isArray(data.completed) ? data.completed.map(String) : []
      );
      // Always keep level 1 unlocked
      const first = getFirstLevelId();
      if (first) this.unlocked.add(first);
      // Completed implies unlocked; unlock next after each completed
      for (const id of this.completed) this.unlocked.add(id);
      for (let i = 0; i < LEVELS.length - 1; i++) {
        if (this.completed.has(LEVELS[i].id)) {
          this.unlocked.add(LEVELS[i + 1].id);
        }
      }
      this.save();
    } catch {
      this._default();
    }
  }

  save() {
    try {
      localStorage.setItem(
        STORAGE_KEY,
        JSON.stringify({
          unlocked: [...this.unlocked],
          completed: [...this.completed],
        })
      );
    } catch {
      // private mode / quota — ignore
    }
  }

  /**
   * @param {string} id
   * @returns {"locked" | "unlocked" | "completed"}
   */
  status(id) {
    if (this.completed.has(id)) return "completed";
    if (this.unlocked.has(id)) return "unlocked";
    return "locked";
  }

  isUnlocked(id) {
    return this.unlocked.has(id);
  }

  isCompleted(id) {
    return this.completed.has(id);
  }

  isLocked(id) {
    return !this.unlocked.has(id);
  }

  /**
   * Mark level complete and unlock the next one (if any).
   * @param {string} id
   * @param {string | null} nextId
   */
  completeLevel(id, nextId) {
    this.completed.add(id);
    this.unlocked.add(id);
    if (nextId) this.unlocked.add(nextId);
    this.save();
  }

  unlock(id) {
    this.unlocked.add(id);
    this.save();
  }

  /** Full list with status for UI. */
  listWithStatus() {
    return LEVELS.map((level, index) => ({
      ...level,
      index: index + 1,
      status: this.status(level.id),
    }));
  }

  resetAll() {
    this._default();
    this.save();
  }
}
