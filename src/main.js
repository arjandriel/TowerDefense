import { CONFIG } from './config.js';
import { generateMap, TILE } from './map.js';
import { Enemy } from './enemy.js';
import { Tower, TOWER_TYPES, MAX_LEVEL } from './tower.js';
import { updateProjectiles, drawProjectiles } from './projectile.js';
import { initShop, towerStatLines } from './ui.js';
import { initGameOver } from './gameover.js';
import { initResume } from './resume.js';
import { saveGame, saveMetaOnly, loadSave, clearSave, applyMeta, restoreRun, SAVE_INTERVAL_MS } from './save.js';
import { meta, metaAward, runStartCredits, runBaseHp, damageMul, spawnMul, hpScale, isTowerUnlocked, resetMeta, applyBoardSize } from './meta.js';
import { play, toggleMute } from './audio.js';

// --- Canvas setup -----------------------------------------------------------

const canvas = document.getElementById('game');
const ctx = canvas.getContext('2d');
// Canvas tracks the runtime grid size, which the Board size meta upgrade can
// grow (issue #35) — resizeCanvas() is called wherever that size changes.
function resizeCanvas() {
  canvas.width = CONFIG.GRID_W * CONFIG.TILE_SIZE;
  canvas.height = CONFIG.GRID_H * CONFIG.TILE_SIZE;
}
resizeCanvas();
const hudEl = document.getElementById('hud'); // stats strip above the canvas (issue #10)

// Tower type order for number-key selection (1-4, plus 5 for Pyro once
// unlocked with meta-credits — issue #14)
const BASE_TYPE_KEYS = ['gun', 'sniper', 'splash', 'slow'];
function typeKeys() {
  return isTowerUnlocked('pyro') ? [...BASE_TYPE_KEYS, 'pyro'] : BASE_TYPE_KEYS;
}

// --- Game state -------------------------------------------------------------

const state = {
  map: generateMap(), // procedural (M2)
  enemies: [],
  towers: [],
  projectiles: [],
  credits: 0,          // set in restartRun (base + meta bonus)
  incomeLevel: 0,      // global upgrade: credits/sec (spec section 7)
  baseHp: 0,           // set in restartRun (base + meta bonus)
  maxBaseHp: 0,
  enemiesSpawned: 0,
  enemiesKilled: 0,
  enemiesLeaked: 0,  // enemies that reached the base (HUD stat)
  spawnTimer: 0, // ms until the next spawn
  time: 0,       // seconds alive
  selectedType: null,   // tower type chosen for placement
  selectedTower: null,  // placed tower selected (upgrade/sell/range)
  hoverTile: null,      // tile under the cursor while placing (ghost preview, issue #5)
  hoverPos: null,       // cursor position in canvas px (enemy hover info, issue #38)
  gameOver: false,      // run ended: updates stop, overlay shows
  floaters: [],    // floating "+N cr" texts on kills (visual polish, M7)
};

function difficulty() {
  return 1 + (state.time / 60) * CONFIG.DIFFICULTY_PER_MINUTE;
}

/** Credits per second from the income global upgrade. */
function incomeRate() {
  return state.incomeLevel * CONFIG.INCOME_RATE_PER_LEVEL;
}

/** Tower already occupying a tile, if any. */
function towerAt(tileX, tileY) {
  return state.towers.find((t) => t.tileX === tileX && t.tileY === tileY) || null;
}

/**
 * Spawn interval in ms (spec sections 4 & 8): base interval shrinks with
 * difficulty (floor 0.5s), meta spawn-rate upgrade stretches it.
 */
function spawnIntervalMs() {
  return Math.max(CONFIG.SPAWN_INTERVAL_MIN_MS, CONFIG.SPAWN_INTERVAL_MS / difficulty()) * spawnMul();
}

/**
 * Weighted-random enemy type among those unlocked at the current difficulty
 * (spec section 4: Tank/Scout/Swarm unlock as difficulty rises).
 */
function pickEnemyType() {
  const available = ['grunt'];
  for (const [type, threshold] of Object.entries(CONFIG.UNLOCK_DIFFICULTY)) {
    if (difficulty() >= threshold) available.push(type);
  }
  let total = 0;
  for (const type of available) total += CONFIG.SPAWN_WEIGHTS[type];
  let roll = Math.random() * total;
  for (const type of available) {
    roll -= CONFIG.SPAWN_WEIGHTS[type];
    if (roll <= 0) return type;
  }
  return 'grunt';
}

/** End the run: award gems, update personal records, show the game-over overlay. */
function endRun() {
  state.gameOver = true;
  const earned = metaAward(state.enemiesKilled, state.time);
  meta.credits += earned;
  // Personal bests (issue #13): compare against the stored records BEFORE
  // updating them, so the game-over screen can report a new record.
  const prevBestTime = meta.records.bestTime;
  const isRecord = state.time > prevBestTime;
  if (isRecord) meta.records.bestTime = state.time;
  if (state.enemiesKilled > meta.records.bestKills) meta.records.bestKills = state.enemiesKilled;
  saveMetaOnly(); // bank the award immediately; drop the dead run from the save
  play('gameover');
  gameover.show({
    time: state.time,
    killed: state.enemiesKilled,
    leaked: state.enemiesLeaked,
    earned,
    isRecord,
    prevBestTime,
  });
}

// --- Shop actions -----------------------------------------------------------

const actions = {
  selectType(name) {
    state.selectedType = (state.selectedType === name) ? null : name;
    state.selectedTower = null;
  },
  upgradeSelected() {
    const tw = state.selectedTower;
    if (!tw) return;
    const cost = tw.upgradeCost();
    if (cost === null || state.credits < cost) { play('error'); return; }
    state.credits -= cost;
    tw.upgrade();
    play('upgrade');
  },
  sellSelected() {
    const tw = state.selectedTower;
    if (!tw) return;
    sellTower(tw);
  },
  buyIncome() {
    if (state.incomeLevel >= CONFIG.INCOME_MAX_LEVEL) return;
    const cost = CONFIG.INCOME_COST_BASE * (state.incomeLevel + 1);
    if (state.credits < cost) { play('error'); return; }
    state.credits -= cost;
    state.incomeLevel++;
    play('upgrade');
  },
  repairBase() {
    if (state.baseHp >= state.maxBaseHp) return;
    if (state.credits < CONFIG.REPAIR_COST) { play('error'); return; }
    state.credits -= CONFIG.REPAIR_COST;
    state.baseHp = Math.min(state.maxBaseHp, state.baseHp + CONFIG.REPAIR_AMOUNT);
    play('repair');
  },
  toggleSound() {
    return toggleMute();
  },
  newMap() {
    // Spec section 10: confirm if a run is already active
    if (!state.gameOver && state.time > 1 && !window.confirm('Restart the current run?')) return;
    restartRun();
  },
  // Factory reset (issue #23): wipe meta state, the save blob and the active
  // run. Destructive, so it asks first; restartRun() then persists the clean
  // state immediately.
  clearSave() {
    if (!window.confirm('Clear ALL save data? Meta-credits, upgrades, records and the current run will be lost.')) return;
    resetMeta();
    clearSave();
    restartRun();
  },
};

/** Start a fresh run: new map, meta-boosted credits and base HP. */
function restartRun() {
  // Board size upgrade (issue #35): sync the runtime grid + canvas BEFORE
  // generating the map.
  applyBoardSize();
  resizeCanvas();
  state.map = generateMap();
  state.enemies = [];
  state.towers = [];
  state.projectiles = [];
  state.credits = runStartCredits();
  state.incomeLevel = 0;
  state.baseHp = runBaseHp();
  state.maxBaseHp = state.baseHp;
  state.enemiesSpawned = 0;
  state.enemiesKilled = 0;
  state.enemiesLeaked = 0;
  state.floaters = [];
  // First enemy arrives after the setup delay (issue #21), giving the player
  // a head start to place initial towers. The countdown shows in the HUD.
  state.spawnTimer = CONFIG.SPAWN_START_DELAY_MS;
  state.time = 0;
  state.selectedType = null;
  state.selectedTower = null;
  state.hoverTile = null;
  state.hoverPos = null;
  state.gameOver = false;
  resumePending = false;
  resume.hide();
  gameover.hide();
  saveGame(state); // persist the fresh run right away (spec section 9)
}

/** Sell a tower for the configured refund and remove it. */
function sellTower(tw) {
  const refund = Math.round(tw.invested() * CONFIG.SELL_REFUND);
  state.credits += refund;
  state.towers = state.towers.filter((t) => t !== tw);
  if (state.selectedTower === tw) state.selectedTower = null;
  play('sell');
}

// --- Canvas input -----------------------------------------------------------

/** Tile coordinates under the mouse pointer for a canvas event. */
function tileFromEvent(e) {
  const rect = canvas.getBoundingClientRect();
  const scaleX = canvas.width / rect.width;
  const scaleY = canvas.height / rect.height;
  return {
    x: Math.floor((e.clientX - rect.left) * scaleX / CONFIG.TILE_SIZE),
    y: Math.floor((e.clientY - rect.top) * scaleY / CONFIG.TILE_SIZE),
  };
}

canvas.addEventListener('click', (e) => {
  const { x: tileX, y: tileY } = tileFromEvent(e);

  const existing = towerAt(tileX, tileY);
  if (existing) {
    // Clicking a tower selects it (shows range + shop panel); toggle off
    state.selectedTower = (state.selectedTower === existing) ? null : existing;
    return;
  }

  // Empty tile: place the selected tower type if buildable & affordable
  if (state.selectedType) {
    const cost = TOWER_TYPES[state.selectedType].cost;
    if (state.map.canBuildAt(tileX, tileY) && state.credits >= cost) {
      state.credits -= cost;
      const tw = new Tower(state.selectedType, tileX, tileY);
      state.towers.push(tw);
      state.selectedTower = tw; // auto-select: upgrade/sell panel shows immediately
      play('place');
    } else {
      play('error'); // not buildable or not affordable
    }
  }
});

// Right-click a tower to sell it (spec section 6)
canvas.addEventListener('contextmenu', (e) => {
  e.preventDefault();
  const { x: tileX, y: tileY } = tileFromEvent(e);
  const tw = towerAt(tileX, tileY);
  if (tw) sellTower(tw);
});

// Hover preview (issue #5): track the tile under the cursor so the renderer
// can ghost the selected tower + its range before committing to a placement.
// The raw cursor position (hoverPos) also feeds the enemy hover tooltip
// (issue #38) — recomputed every frame, so enemies walk in and out from
// under a still cursor.
canvas.addEventListener('mousemove', (e) => {
  const t = tileFromEvent(e);
  const inside = t.x >= 0 && t.y >= 0 && t.x < CONFIG.GRID_W && t.y < CONFIG.GRID_H;
  state.hoverTile = inside ? t : null;
  const rect = canvas.getBoundingClientRect();
  state.hoverPos = {
    x: (e.clientX - rect.left) * (canvas.width / rect.width),
    y: (e.clientY - rect.top) * (canvas.height / rect.height),
  };
});
canvas.addEventListener('mouseleave', () => {
  state.hoverTile = null;
  state.hoverPos = null;
});

window.addEventListener('keydown', (e) => {
  const keys = typeKeys();
  const idx = parseInt(e.key, 10) - 1;
  if (idx >= 0 && idx < keys.length) {
    actions.selectType(keys[idx]);
    return;
  }
  if (e.key === 'Escape') {
    state.selectedType = null;
    state.selectedTower = null;
    return;
  }
  if (e.key.toLowerCase() === 'm') {
    toggleMute();
    return;
  }
  if (e.key.toLowerCase() === 'r') {
    actions.newMap();
  }
});

// --- Shop sidebar + game-over + resume overlays ------------------------------

const shop = initShop(document.getElementById('shop'), state, actions);
const gameover = initGameOver(document.getElementById('gameover'), {
  newRun() {
    restartRun();
  },
  onMetaBuy() {
    saveMetaOnly(); // bank meta purchases immediately (spec section 9)
  },
});

// While the resume overlay is up, the game is paused (no updates, no autosave).
let resumePending = false;

const resume = initResume(document.getElementById('resume'), {
  continueRun() {
    resumePending = false;
    resume.hide();
    restoreRun(savedRun, state);
  },
  newRun() {
    clearSave();
    restartRun();
  },
});

// --- Boot (spec section 9) ----------------------------------------------------
// Restore meta state first; then either offer to continue a saved run or
// start a fresh one (meta-boosted credits / base HP).

let savedRun = null;
const save = loadSave(); // derives the board size from the save's own meta before validating (issue #35)
if (save && save.meta) applyMeta(save.meta);
applyBoardSize(); // runtime grid matches the restored meta (issue #35)
resizeCanvas();

if (save && save.run) {
  savedRun = save.run;
  resumePending = true;
  resume.show({
    time: savedRun.time,
    killed: savedRun.enemiesKilled,
    credits: Math.round(savedRun.credits),
    routes: savedRun.map.paths.length,
  });
} else {
  restartRun();
}

// --- Game loop ---------------------------------------------------------------
// Fixed-timestep update + render each animation frame (spec section 2).

const TICK_MS = 1000 / CONFIG.TICK_FPS;
let lastTime = performance.now();
let accumulator = 0;
let lastSaveAt = performance.now();

// Auto-save every 5 seconds while a run is active (spec section 9).
window.addEventListener('beforeunload', () => {
  if (!state.gameOver && !resumePending) saveGame(state);
});

const FLOATER_LIFE_S = 0.9; // seconds a "+N cr" text lives (M7 polish)

function update(dtMs) {
  state.time += dtMs / 1000;

  // Income global upgrade accrues credits over time (spec section 7)
  state.credits += incomeRate() * (dtMs / 1000);

  // Floating credit texts drift up and fade out
  for (const f of state.floaters) f.age += dtMs / 1000;
  state.floaters = state.floaters.filter((f) => f.age < FLOATER_LIFE_S);

  // Enemy spawning: interval shrinks with difficulty, types unlock with
  // difficulty, swarms arrive in bursts (spec sections 4 & 8).
  state.spawnTimer -= dtMs;
  if (state.spawnTimer <= 0) {
    const path = state.map.paths[Math.floor(Math.random() * state.map.paths.length)];
    const type = pickEnemyType();
    const scale = hpScale(state.time); // (1 + 0.25*min)^1.5 HP growth
    const count = type === 'swarm' ? CONFIG.SWARM_BURST_SIZE : 1;
    for (let i = 0; i < count; i++) {
      state.enemies.push(new Enemy(type, path, scale));
      state.enemiesSpawned++;
    }
    state.spawnTimer += spawnIntervalMs();
  }

  // Reset slow each tick so slow towers re-apply it fresh
  for (const enemy of state.enemies) enemy.slowMul = 1;

  // Towers act: slows slow enemies, shooters fire projectiles (meta damage bonus)
  const dmgMul = damageMul();
  for (const tower of state.towers) tower.update(dtMs, state.enemies, state.projectiles, dmgMul);

  // Move projectiles; apply damage on impact
  state.projectiles = updateProjectiles(state.projectiles, state.enemies);

  // Resolve enemy fates: killed => credits; reached base => base damage
  state.enemies = state.enemies.filter((enemy) => {
    if (enemy.hp <= 0) {
      const reward = enemy.reward; // sub-linear in time-scaled HP (issue #1)
      state.credits += reward;
      state.enemiesKilled++;
      state.floaters.push({ x: enemy.x, y: enemy.y, text: `+${reward}`, age: 0 });
      play('kill');
      return false;
    }
    if (enemy.update(dtMs, difficulty())) {
      state.baseHp = Math.max(0, state.baseHp - enemy.type.damage);
      state.enemiesLeaked++;
      play('leak');
      return false;
    }
    return true;
  });

  // Base destroyed => run over (spec section 5)
  if (state.baseHp <= 0 && !state.gameOver) endRun();
}

/** Nearest enemy within the pick radius of a canvas point, or null (issue #38). */
function enemyAt(x, y) {
  let best = null;
  let bestD = 15; // pick radius: enemy body max r=10 + margin
  for (const e of state.enemies) {
    const d = Math.hypot(e.x - x, e.y - y);
    if (d <= bestD) {
      bestD = d;
      best = e;
    }
  }
  return best;
}

/**
 * Shared info box (issue #38): dark panel beside an anchor point with styled
 * text lines — used by the enemy and tower hover tooltips. Flips to the left
 * of the anchor near the right edge and stays inside the canvas.
 */
function drawInfoBox(ctx, lines, anchorX, anchorY) {
  const pad = 5;
  const lh = 13;
  let w = 0;
  for (const ln of lines) {
    ctx.font = ln.font;
    w = Math.max(w, ctx.measureText(ln.text).width);
  }
  w += pad * 2;
  const h = lines.length * lh + 6;
  let bx = anchorX + 16;
  if (bx + w > canvas.width - 2) bx = anchorX - 16 - w;
  const by = Math.max(2, Math.min(canvas.height - h - 2, anchorY - h / 2));

  ctx.fillStyle = 'rgba(13, 20, 32, 0.92)';
  ctx.fillRect(bx, by, w, h);
  ctx.lineWidth = 1;
  ctx.strokeStyle = '#2e3d4f';
  ctx.strokeRect(bx + 0.5, by + 0.5, w - 1, h - 1);
  lines.forEach((ln, i) => {
    ctx.font = ln.font;
    ctx.fillStyle = ln.color;
    ctx.fillText(ln.text, bx + pad, by + 13 + i * lh);
  });
}

/**
 * Enemy hover tooltip (issue #38): name, current/max HP and its EFFECTIVE
 * speed + damage. The speed tracks difficulty live (speedMul × difficulty)
 * and max HP shows the time scaling enemies spawn with — both answer
 * "does it change with difficulty?" visibly, per enemy.
 */
function drawEnemyInfo(ctx, e) {
  const diff = difficulty();
  const frac = e.maxHp > 0 ? e.hp / e.maxHp : 0;
  const hpColor = frac > 0.5 ? '#5fd068' : frac > 0.25 ? '#d8a24a' : '#d84a4a';
  drawInfoBox(ctx, [
    { text: e.type.name, font: 'bold 11px monospace', color: CONFIG.COLORS.hudText },
    { text: `HP ${Math.ceil(e.hp)}/${Math.ceil(e.maxHp)}`, font: '11px monospace', color: hpColor },
    { text: `Speed ${(e.type.speedMul * diff).toFixed(1)}x  Dmg ${e.type.damage}`, font: '11px monospace', color: CONFIG.COLORS.hudText },
  ], e.x, e.y);
}

/**
 * Tower hover tooltip (issue #38 follow-up): name + level and the tower's
 * stats — damage, fire rate, range and its special (splash/slow/burn) —
 * the same lines the sidebar panel shows, including mastery bonuses.
 */
function drawTowerInfo(ctx, tw) {
  drawInfoBox(ctx, [
    { text: `${tw.type.name} — Lv ${tw.level}`, font: 'bold 11px monospace', color: CONFIG.COLORS.hudText },
    ...towerStatLines(tw).map((text) => ({ text, font: '11px monospace', color: CONFIG.COLORS.hudText })),
  ], tw.x, tw.y);
}

function render() {
  // The base tile's color tracks the base's remaining life (issue #31)
  state.map.draw(ctx, state.maxBaseHp > 0 ? state.baseHp / state.maxBaseHp : 0);

  // Towers (and the selected tower's range)
  for (const tower of state.towers) tower.draw(ctx);
  if (state.selectedTower) state.selectedTower.drawRange(ctx);

  // Placement ghost + range preview (issue #5): while a tower type is
  // selected, show it semi-transparent on the hovered tile together with the
  // range it would cover. White ring + normal ghost when the tile is
  // buildable and affordable; red wash + red ring otherwise.
  if (state.selectedType && state.hoverTile) {
    const { x: hx, y: hy } = state.hoverTile;
    const T = CONFIG.TILE_SIZE;
    const ok = state.map.canBuildAt(hx, hy) && state.credits >= TOWER_TYPES[state.selectedType].cost;
    ctx.globalAlpha = 0.6;
    if (!ok) {
      ctx.fillStyle = 'rgba(216, 74, 74, 0.4)';
      ctx.fillRect(hx * T, hy * T, T, T);
    }
    const ghost = new Tower(state.selectedType, hx, hy); // cheap; only while hovering
    ghost.draw(ctx);
    // Ring at full opacity (not under the ghost alpha) so it reads clearly
    ctx.globalAlpha = 1;
    ctx.lineWidth = 1;
    const stats = ghost.effectiveStats();
    const aura = ghost.typeName === 'slow' || ghost.typeName === 'pyro';
    ctx.strokeStyle = ok ? 'rgba(232, 238, 245, 0.5)' : 'rgba(216, 74, 74, 0.7)';
    ctx.beginPath();
    ctx.arc(ghost.x, ghost.y, aura ? stats.radius : stats.range, 0, Math.PI * 2);
    ctx.stroke();
  }

  // Enemies + projectiles
  for (const enemy of state.enemies) enemy.draw(ctx);
  drawProjectiles(ctx, state.projectiles);

  // Floating "+N cr" kill texts (drift up, fade out)
  ctx.font = 'bold 12px monospace';
  for (const f of state.floaters) {
    const t = f.age / FLOATER_LIFE_S;
    ctx.fillStyle = `rgba(232, 201, 106, ${1 - t})`;
    ctx.fillText(f.text, f.x - 8, f.y - 14 - 16 * t);
  }

  // Hover info (issue #38): with no type selected and a run active, the
  // cursor reveals what it's over — an enemy tooltip (name/HP/speed/damage)
  // or, when no enemy is under the cursor, a placed tower's stats tooltip
  // (name+level, damage, fire rate, range/special). Cursor position is
  // re-picked every frame, so moving enemies walk in and out from under a
  // still cursor.
  if (!state.selectedType && !state.gameOver && state.hoverPos) {
    const e = enemyAt(state.hoverPos.x, state.hoverPos.y);
    if (e) {
      drawEnemyInfo(ctx, e);
    } else {
      const T = CONFIG.TILE_SIZE;
      const tw = towerAt(Math.floor(state.hoverPos.x / T), Math.floor(state.hoverPos.y / T));
      if (tw) drawTowerInfo(ctx, tw);
    }
  }

  // HUD strip (DOM, above the canvas — issue #10): run stats at a glance;
  // shop lives in the sidebar. The markup is only rewritten when it changes,
  // so the strip costs nothing on idle frames.
  const mm = Math.floor(state.time / 60);
  const ss = Math.floor(state.time % 60);
  const clock = `${mm}:${ss.toString().padStart(2, '0')}`;
  // Live record indicator (issue #13): once this run passes the previous
  // best time, the clock turns green and a ★ marker appears.
  const beatingRecord = meta.records.bestTime > 0 && state.time > meta.records.bestTime;
  // Setup-delay countdown (issue #21): until the first enemy spawns.
  const firstSpawnIn = state.enemiesSpawned === 0 && state.spawnTimer > 0
    ? `  first enemy in ${Math.ceil(state.spawnTimer / 1000)}s`
    : '';
  const hudHtml =
    (beatingRecord ? `<span class="rec">${clock}</span>  ★ record  ` : `${clock}  `) +
    `diff x${difficulty().toFixed(2)}  ` +
    `kills ${state.enemiesKilled}  leaks ${state.enemiesLeaked}  ` +
    `alive ${state.enemies.length}  income +${incomeRate().toFixed(1)}/s` +
    firstSpawnIn;
  if (hudEl.innerHTML !== hudHtml) hudEl.innerHTML = hudHtml;

  // Base HP bar (bottom-left of canvas)
  ctx.font = '12px monospace'; // explicit: the canvas no longer paints a HUD strip above
  const barW = 120, barH = 10, bx = 8, by = canvas.height - 22;
  const frac = state.baseHp / state.maxBaseHp;
  ctx.fillStyle = '#0d1420';
  ctx.fillRect(bx, by, barW, barH);
  ctx.fillStyle = frac > 0.5 ? '#5fd068' : frac > 0.25 ? '#d8a24a' : '#d84a4a';
  ctx.fillRect(bx, by, barW * frac, barH);
  ctx.fillText(`Base ${Math.ceil(state.baseHp)}/${state.maxBaseHp}`, bx + barW + 8, by + barH - 1);

  // Placement hint
  ctx.fillText(
    state.selectedType
      ? `Placing: ${TOWER_TYPES[state.selectedType].name} — click a free tile (Esc to cancel)`
      : isTowerUnlocked('pyro')
        ? 'Select a tower (1-5 or shop), then click a free tile'
        : 'Select a tower (1-4 or shop), then click a free tile',
    8, canvas.height - 34
  );

  // Keep the shop sidebar in sync
  shop.refresh();
}

function frame(now) {
  accumulator += now - lastTime;
  lastTime = now;

  if (!state.gameOver && !resumePending) {
    const maxTicks = 5;
    let ticks = 0;
    while (accumulator >= TICK_MS && ticks < maxTicks) {
      update(TICK_MS);
      accumulator -= TICK_MS;
      ticks++;
    }
    if (accumulator >= TICK_MS) accumulator = 0; // drop time after a stall

    // Autosave cadence (spec section 9)
    if (now - lastSaveAt >= SAVE_INTERVAL_MS) {
      lastSaveAt = now;
      saveGame(state);
    }
  } else {
    accumulator = 0; // run frozen (or awaiting resume choice); discard accumulated time
  }

  render();
  requestAnimationFrame(frame);
}

requestAnimationFrame(frame);

// Dev/test hook (used by headless browser checks; harmless in production)
window.__debug = { state, meta, gameover, resume, restartRun, saveGame, saveMetaOnly, loadSave, clearSave };