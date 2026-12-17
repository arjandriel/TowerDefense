import { CONFIG } from './config.js';

/**
 * Permanent meta state (spec section 7): gems earned at game over,
 * spent on upgrades that persist across runs. Persisted to localStorage
 * via save.js (saved at game over, on meta purchases, and by autosave).
 */
export const meta = {
  credits: 0,
  levels: {
    startCredits: 0,
    baseHp: 0,
    towerDamage: 0,
    spawnRate: 0,
    gunRate: 0,
    sniperRange: 0,
    splashSize: 0,
    frostFocus: 0,
    pyroUnlock: 0,
    boardSize: 0,
    teslaChain: 0,
    concussionStun: 0,
    venomPotency: 0,
  },
  // Personal-best tracking (issue #13): updated at game over, persisted with
  // the rest of the meta state. Old saves without `records` default to 0.
  records: {
    bestTime: 0,  // seconds survived
    bestKills: 0, // enemies killed in a single run
  },
};

/** Meta upgrade definition lookup. */
function def(key) {
  return CONFIG.META_UPGRADES[key];
}

/** Cost of the next level for a meta upgrade, or null when maxed. */
export function metaCost(key) {
  const d = def(key);
  if (meta.levels[key] >= d.maxLevel) return null;
  return d.costBase * (meta.levels[key] + 1);
}

/**
 * Factory reset of the permanent meta state (issue #23): credits, upgrade
 * levels and personal records all go back to zero. Called together with
 * clearSave() (storage) and restartRun() (fresh run) from the shop's
 * "Clear save data" button.
 */
export function resetMeta() {
  meta.credits = 0;
  for (const key of Object.keys(meta.levels)) meta.levels[key] = 0;
  meta.records.bestTime = 0;
  meta.records.bestKills = 0;
  applyBoardSize(); // factory reset shrinks the board back (issue #35)
}

/** Buy one level of a meta upgrade if affordable. Returns true on success. */
export function buyMeta(key) {
  const cost = metaCost(key);
  if (cost === null || meta.credits < cost) return false;
  meta.credits -= cost;
  meta.levels[key]++;
  applyBoardSize(); // board size changes the runtime grid (issue #35)
  return true;
}

/**
 * Sync the runtime grid size (CONFIG.GRID_W/H) with the Board size upgrade
 * level (issue #35): +1 tile per dimension per level. Must run whenever meta
 * levels change (load, purchase, factory reset) and BEFORE any map
 * generation, save validation or canvas sizing.
 */
export function applyBoardSize() {
  const lvl = meta.levels.boardSize || 0;
  CONFIG.GRID_W = CONFIG.BASE_GRID_W + lvl;
  CONFIG.GRID_H = CONFIG.BASE_GRID_H + lvl;
}

// --- Effects applied to a new run -------------------------------------------

/** Starting credits for a run (base + meta bonus). */
export function runStartCredits() {
  return CONFIG.START_CREDITS + def('startCredits').perLevel * meta.levels.startCredits;
}

/** Base HP for a run (base + meta bonus). */
export function runBaseHp() {
  return CONFIG.BASE_HP + def('baseHp').perLevel * meta.levels.baseHp;
}

/** Damage multiplier applied to all shooters. */
export function damageMul() {
  return 1 + def('towerDamage').perLevel * meta.levels.towerDamage;
}

/** Spawn-interval multiplier (meta lowers spawn rate, so > 1). */
export function spawnMul() {
  return Math.pow(1 / (1 - def('spawnRate').perLevel), meta.levels.spawnRate);
}

/** Enemy HP multiplier at a given time-alive in seconds (spec section 4). */
export function hpScale(timeSec) {
  const minutes = timeSec / 60;
  return Math.pow(1 + CONFIG.ENEMY_HP_SCALE_PER_MIN * minutes, CONFIG.ENEMY_HP_SCALE_EXP);
}

/**
 * Stat multiplier from the per-tower mastery upgrades (issue #14): linear in
 * level, like the global towerDamage bonus, and stacked on top of the
 * tower's own upgrade-level scaling in Tower.effectiveStats().
 */
export function masteryMul(typeName, stat) {
  let mul = 1;
  for (const [key, d] of Object.entries(CONFIG.META_UPGRADES)) {
    if (d.tower === typeName && d.stat === stat) {
      mul += d.perLevel * (meta.levels[key] || 0);
    }
  }
  return mul;
}

/**
 * Flat (additive) mastery bonus for a tower type + stat — the twin of
 * masteryMul for stats that count whole units (Tesla chain targets:
 * +1 per level). Entries opt in with `flat: true`.
 */
export function masteryAdd(typeName, stat) {
  let add = 0;
  for (const [key, d] of Object.entries(CONFIG.META_UPGRADES)) {
    if (d.tower === typeName && d.stat === stat && d.flat) {
      add += d.perLevel * (meta.levels[key] || 0);
    }
  }
  return add;
}

/**
 * Whether a tower type is available: types marked with an `unlock` meta
 * upgrade (Pyro) require it to be purchased; everything else is always
 * available.
 */
export function isTowerUnlocked(typeName) {
  for (const [key, d] of Object.entries(CONFIG.META_UPGRADES)) {
    if (d.unlock === typeName) return (meta.levels[key] || 0) >= 1;
  }
  return true;
}

/**
 * Meta credits awarded when a run ends (spec section 5).
 *
 * The time component is DIFFICULTY-WEIGHTED (issue #3): difficulty grows as
 * `1 + minutesAlive × 0.4`, so integrating it over the run gives
 * "difficulty-minutes" = M + (DIFFICULTY_PER_MINUTE/2)·M². A minute survived
 * at high difficulty is therefore worth more than a minute at low difficulty —
 * long, hard runs pay out disproportionately, short easy ones don't.
 */
export function metaAward(killed, timeSec) {
  const minutes = timeSec / 60;
  const difficultyMinutes = minutes + (CONFIG.DIFFICULTY_PER_MINUTE / 2) * minutes * minutes;
  return Math.floor(killed / CONFIG.META_CREDIT_KILL_DIV + difficultyMinutes * CONFIG.META_CREDIT_PER_MINUTE);
}

/** One-line summary of all meta upgrades (for the shop sidebar). */
export function metaSummary() {
  return Object.entries(CONFIG.META_UPGRADES)
    .map(([key, d]) => `${d.name} Lv ${meta.levels[key]}/${d.maxLevel}`)
    .join('\n');
}