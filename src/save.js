import { CONFIG } from './config.js';
import { mapFromData } from './map.js';
import { Enemy } from './enemy.js';
import { Tower, TOWER_TYPES, MAX_LEVEL, normalizeTypeName } from './tower.js';
import { meta } from './meta.js';

/**
 * Save/load (spec section 9): the whole game — gems, purchased
 * meta upgrades, and the active run (map, towers, enemies in flight,
 * economy) — lives in one versioned JSON blob under a single localStorage
 * key. Projectiles are NOT saved: they are transient, and towers simply
 * re-fire after a load.
 */

export const SAVE_VERSION = 1;
export const SAVE_INTERVAL_MS = 5000; // auto-save cadence (spec section 9)
const SAVE_KEY = 'tower-defense-save';

const inBounds = (t) =>
  t.x >= 0 && t.y >= 0 && t.x < CONFIG.GRID_W && t.y < CONFIG.GRID_H;

/** Serialize the full save blob from live game state. */
function buildSave(state) {
  return {
    saveVersion: SAVE_VERSION,
    savedAt: Date.now(),
    meta: {
      credits: meta.credits,
      levels: { ...meta.levels },
      records: { ...meta.records }, // personal bests (issue #13)
    },
    run: state.gameOver
      ? null // run is over: keep meta only, drop the run (spec section 9)
      : {
          map: {
            spawns: state.map.spawns.map((s) => ({ x: s.x, y: s.y })),
            base: { x: state.map.base.x, y: state.map.base.y },
            paths: state.map.paths.map((p) => p.map((t) => ({ x: t.x, y: t.y }))),
          },
          towers: state.towers.map((t) => ({
            typeName: t.typeName,
            tileX: t.tileX,
            tileY: t.tileY,
            level: t.level,
          })),
          enemies: state.enemies.map((e) => ({
            typeName: e.typeName,
            routeIndex: state.map.paths.indexOf(e.path),
            pathIndex: e.pathIndex,
            x: e.x,
            y: e.y,
            hp: e.hp,
            maxHp: e.maxHp,
          })),
          credits: state.credits,
          incomeLevel: state.incomeLevel,
          baseHp: state.baseHp,
          maxBaseHp: state.maxBaseHp,
          enemiesSpawned: state.enemiesSpawned,
          enemiesKilled: state.enemiesKilled,
          spawnTimer: state.spawnTimer,
          time: state.time,
        },
  };
}

/**
 * Structural + invariant validation. A save is usable when it carries the
 * right version, sane meta state, and (if a run is included) a map whose
 * paths all end at the base with in-bounds tiles, enemies pointing at real
 * routes, and known tower types.
 */
function isValidSave(obj) {
  if (!obj || obj.saveVersion !== SAVE_VERSION) return false;
  if (!obj.meta || typeof obj.meta.credits !== 'number' || !obj.meta.levels) return false;

  const run = obj.run;
  if (run == null) return true; // meta-only save: valid

  const { map } = run;
  if (!map || !Array.isArray(map.paths) || map.paths.length === 0) return false;
  if (!Array.isArray(map.spawns) || map.spawns.length === 0) return false;
  if (map.spawns.length > map.paths.length) return false;
  if (!map.base || !inBounds(map.base)) return false; // base may sit on any edge (issue #27)

  for (const p of map.paths) {
    if (!Array.isArray(p) || p.length === 0) return false;
    if (p.some((t) => !inBounds(t))) return false;
    const last = p[p.length - 1];
    if (last.x !== map.base.x || last.y !== map.base.y) return false; // base must be last
  }

  if (!Array.isArray(run.towers) || !Array.isArray(run.enemies)) return false;

  const towerOk = (t) => Number.isFinite(t.tileX) && Number.isFinite(t.tileY) &&
    inBounds({ x: t.tileX, y: t.tileY }) &&
    TOWER_TYPES[normalizeTypeName(t.typeName)] && t.level >= 1 && t.level <= MAX_LEVEL;
  if (run.towers.some((t) => !towerOk(t))) return false;
  if (run.enemies.some((e) => !ENEMY_KNOWN(e) || e.routeIndex < 0 || e.routeIndex >= map.paths.length)) return false;

  const numbers = ['credits', 'incomeLevel', 'baseHp', 'maxBaseHp', 'enemiesSpawned', 'enemiesKilled', 'spawnTimer', 'time'];
  if (numbers.some((k) => !Number.isFinite(run[k]))) return false;
  return true;
}

function ENEMY_KNOWN(e) {
  return typeof e.typeName === 'string' &&
    Number.isFinite(e.pathIndex) && Number.isFinite(e.x) && Number.isFinite(e.y) &&
    Number.isFinite(e.hp) && Number.isFinite(e.maxHp) && e.maxHp > 0;
}

/** Read and validate the save. Returns null when missing/corrupt (corrupt is cleared). */
export function loadSave() {
  let raw;
  try {
    raw = localStorage.getItem(SAVE_KEY);
  } catch {
    return null; // storage unavailable (private mode etc.): play without saves
  }
  if (!raw) return null;
  let obj;
  try {
    obj = JSON.parse(raw);
  } catch {
    clearSave();
    return null;
  }
  // Board size (issue #35) affects bounds validation: derive it from the
  // save's own meta levels BEFORE checking, clamped like applyMeta does.
  const rawLvl = obj?.meta?.levels?.boardSize;
  const boardLvl = Number.isFinite(rawLvl)
    ? Math.max(0, Math.min(CONFIG.META_UPGRADES.boardSize.maxLevel, Math.floor(rawLvl)))
    : 0;
  CONFIG.GRID_W = CONFIG.BASE_GRID_W + boardLvl;
  CONFIG.GRID_H = CONFIG.BASE_GRID_H + boardLvl;
  if (!isValidSave(obj)) {
    clearSave();
    return null;
  }
  return obj;
}

/** Write the full save (meta + active run). Silently ignores storage errors. */
export function saveGame(state) {
  try {
    localStorage.setItem(SAVE_KEY, JSON.stringify(buildSave(state)));
  } catch {
    // storage full/unavailable: the run simply won't persist
  }
}

/** Persist meta state and drop the run (called at game over / meta purchase). */
export function saveMetaOnly() {
  try {
    localStorage.setItem(SAVE_KEY, JSON.stringify({
      saveVersion: SAVE_VERSION,
      savedAt: Date.now(),
      meta: {
        credits: meta.credits,
        levels: { ...meta.levels },
        records: { ...meta.records },
      },
      run: null,
    }));
  } catch {
    // ignore
  }
}

/** Remove the save entirely. */
export function clearSave() {
  try {
    localStorage.removeItem(SAVE_KEY);
  } catch {
    // ignore
  }
}

/** Restore permanent meta state from a save blob (clamped to valid ranges). */
export function applyMeta(savedMeta) {
  if (!savedMeta) return;
  meta.credits = Number.isFinite(savedMeta.credits) && savedMeta.credits >= 0 ? Math.floor(savedMeta.credits) : 0;
  for (const key of Object.keys(meta.levels)) {
    const defLevel = savedMeta.levels?.[key];
    if (Number.isFinite(defLevel)) {
      meta.levels[key] = Math.max(0, Math.min(Math.floor(defLevel), CONFIG.META_UPGRADES[key].maxLevel));
    }
  }
  // Personal bests (issue #13): optional — saves from before records existed
  // simply start from 0.
  const rec = savedMeta.records;
  if (rec) {
    meta.records.bestTime = Number.isFinite(rec.bestTime) && rec.bestTime >= 0 ? rec.bestTime : 0;
    meta.records.bestKills = Number.isFinite(rec.bestKills) && rec.bestKills >= 0 ? Math.floor(rec.bestKills) : 0;
  }
}

/**
 * Rebuild live game state from a serialized run: map (grid derived from
 * paths/spawns/base), towers, enemies in flight, and the economy numbers.
 */
export function restoreRun(run, state) {
  state.map = mapFromData(run.map);

  state.towers = run.towers.map((t) => {
    const tw = new Tower(normalizeTypeName(t.typeName), t.tileX, t.tileY);
    tw.level = t.level;
    return tw;
  });

  state.enemies = run.enemies.map((e) => {
    const en = new Enemy(e.typeName, state.map.paths[e.routeIndex], 1);
    en.x = e.x;
    en.y = e.y;
    en.pathIndex = e.pathIndex;
    en.hp = e.hp;
    en.maxHp = e.maxHp;
    return en;
  });

  state.credits = run.credits;
  state.incomeLevel = run.incomeLevel;
  state.baseHp = run.baseHp;
  state.maxBaseHp = run.maxBaseHp;
  state.enemiesSpawned = run.enemiesSpawned;
  state.enemiesKilled = run.enemiesKilled;
  state.spawnTimer = run.spawnTimer;
  state.time = run.time;

  // Selections and projectiles are UI/transient: reset them.
  state.selectedType = null;
  state.selectedTower = null;
  state.hoverTile = null;
  state.hoverPos = null;
  state.projectiles = [];
  state.gameOver = false;
}