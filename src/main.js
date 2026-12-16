import { CONFIG } from './config.js';
import { generateMap, TILE } from './map.js';
import { Enemy } from './enemy.js';
import { Tower, TOWER_TYPES, MAX_LEVEL } from './tower.js';
import { updateProjectiles, drawProjectiles } from './projectile.js';

// --- Canvas setup -----------------------------------------------------------

const canvas = document.getElementById('game');
const ctx = canvas.getContext('2d');
canvas.width = CONFIG.GRID_W * CONFIG.TILE_SIZE;
canvas.height = CONFIG.GRID_H * CONFIG.TILE_SIZE;

// Tower type order for number-key selection (1-4)
const TYPE_KEYS = ['gun', 'sniper', 'splash', 'field'];

// --- Game state -------------------------------------------------------------

const state = {
  map: generateMap(), // M2: procedural
  enemies: [],
  towers: [],
  projectiles: [],
  credits: CONFIG.START_CREDITS,
  baseHp: CONFIG.BASE_HP,
  enemiesSpawned: 0,
  enemiesKilled: 0,
  spawnTimer: 0, // ms until the next spawn
  time: 0,       // seconds alive
  selectedType: null,   // tower type chosen for placement (via keys 1-4)
  selectedTower: null,  // placed tower selected to show its range
  // M5 will add: enemy variety unlock, game over screen, meta shop.
};

function difficulty() {
  return 1 + (state.time / 60) * CONFIG.DIFFICULTY_PER_MINUTE;
}

/** Tower already occupying a tile, if any. */
function towerAt(tileX, tileY) {
  return state.towers.find((t) => t.tileX === tileX && t.tileY === tileY) || null;
}

// --- Input handling ---------------------------------------------------------

canvas.addEventListener('click', (e) => {
  const rect = canvas.getBoundingClientRect();
  const scaleX = canvas.width / rect.width;
  const scaleY = canvas.height / rect.height;
  const tileX = Math.floor((e.clientX - rect.left) * scaleX / CONFIG.TILE_SIZE);
  const tileY = Math.floor((e.clientY - rect.top) * scaleY / CONFIG.TILE_SIZE);

  const existing = towerAt(tileX, tileY);
  if (existing) {
    // Clicking a tower selects it (shows range); deselect on second click
    state.selectedTower = (state.selectedTower === existing) ? null : existing;
    return;
  }

  // Empty tile: place the selected tower type if buildable & affordable
  if (state.selectedType && state.map.canBuildAt(tileX, tileY)) {
    const cost = TOWER_TYPES[state.selectedType].cost;
    if (state.credits >= cost) {
      state.credits -= cost;
      state.towers.push(new Tower(state.selectedType, tileX, tileY));
      state.selectedTower = null;
    }
  }
});

window.addEventListener('keydown', (e) => {
  // Number keys 1-4 select a tower type to place
  const idx = parseInt(e.key, 10) - 1;
  if (idx >= 0 && idx < TYPE_KEYS.length) {
    state.selectedType = TYPE_KEYS[idx];
    state.selectedTower = null;
    return;
  }
  if (e.key === 'Escape') {
    state.selectedType = null;
    state.selectedTower = null;
  }
});

// --- Game loop ---------------------------------------------------------------
// Fixed-timestep update + render each animation frame (spec section 2).

const TICK_MS = 1000 / CONFIG.TICK_FPS;
let lastTime = performance.now();
let accumulator = 0;

function update(dtMs) {
  state.time += dtMs / 1000;

  // Enemy spawning (M2). Interval shrinking + variety arrive in M5.
  state.spawnTimer -= dtMs;
  if (state.spawnTimer <= 0) {
    const path = state.map.paths[Math.floor(Math.random() * state.map.paths.length)];
    state.enemies.push(new Enemy('grunt', path));
    state.enemiesSpawned++;
    state.spawnTimer += CONFIG.SPAWN_INTERVAL_MS;
  }

  // Reset slow each tick so field towers re-apply it fresh
  for (const enemy of state.enemies) enemy.slowMul = 1;

  // Towers act: fields slow, shooters fire projectiles
  for (const tower of state.towers) tower.update(dtMs, state.enemies, state.projectiles);

  // Move projectiles; apply damage on impact
  state.projectiles = updateProjectiles(state.projectiles, state.enemies);

  // Resolve enemy fates: killed => credits; reached base => base damage
  state.enemies = state.enemies.filter((enemy) => {
    if (enemy.hp <= 0) {
      state.credits += Math.ceil(enemy.maxHp / CONFIG.CREDIT_PER_KILL_DIV);
      state.enemiesKilled++;
      return false;
    }
    if (enemy.update(dtMs, difficulty())) {
      // reached base
      state.baseHp = Math.max(0, state.baseHp - enemy.type.damage);
      return false;
    }
    return true;
  });
}

function render() {
  state.map.draw(ctx);

  // Towers (and the selected tower's range)
  for (const tower of state.towers) tower.draw(ctx);
  if (state.selectedTower) state.selectedTower.drawRange(ctx);

  // Enemies + projectiles
  for (const enemy of state.enemies) enemy.draw(ctx);
  drawProjectiles(ctx, state.projectiles);

  // HUD (placeholder; full HUD + shop panels in M4/M7)
  ctx.fillStyle = CONFIG.COLORS.hudText;
  ctx.font = '13px monospace';

  // Base HP bar (top-left)
  const barW = 120, barH = 10, bx = 8, by = 8;
  const frac = state.baseHp / CONFIG.BASE_HP;
  ctx.fillStyle = '#0d1420';
  ctx.fillRect(bx, by, barW, barH);
  ctx.fillStyle = frac > 0.5 ? '#5fd068' : frac > 0.25 ? '#d8a24a' : '#d84a4a';
  ctx.fillRect(bx, by, barW * frac, barH);
  ctx.fillText(`Base ${Math.ceil(state.baseHp)}/${CONFIG.BASE_HP}`, bx, by + barH + 12);

  ctx.fillText(`Credits: ${state.credits}   Killed: ${state.enemiesKilled}   Alive: ${state.enemies.length}`, bx, by + barH + 26);
  ctx.fillText(`Time: ${state.time.toFixed(1)}s   Difficulty: ${difficulty().toFixed(2)}x`, bx, by + barH + 40);

  // Placement hint (bottom-left)
  ctx.fillText(
    state.selectedType
      ? `Placing: ${TOWER_TYPES[state.selectedType].name} (${TOWER_TYPES[state.selectedType].cost}cr) — click a free tile. Esc to cancel.`
      : 'Keys 1-4 pick a tower type, then click a free tile to build. Click a tower to see its range.',
    8, canvas.height - 10
  );
}

function frame(now) {
  accumulator += now - lastTime;
  lastTime = now;

  const maxTicks = 5;
  let ticks = 0;
  while (accumulator >= TICK_MS && ticks < maxTicks) {
    update(TICK_MS);
    accumulator -= TICK_MS;
    ticks++;
  }
  if (accumulator >= TICK_MS) accumulator = 0;

  render();
  requestAnimationFrame(frame);
}

requestAnimationFrame(frame);