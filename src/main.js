import { CONFIG } from './config.js';
import { generateMap } from './map.js';
import { Enemy } from './enemy.js';

// --- Canvas setup -----------------------------------------------------------

const canvas = document.getElementById('game');
const ctx = canvas.getContext('2d');
canvas.width = CONFIG.GRID_W * CONFIG.TILE_SIZE;
canvas.height = CONFIG.GRID_H * CONFIG.TILE_SIZE;

// --- Game state -------------------------------------------------------------

const state = {
  map: generateMap(), // M2: procedural. (createHandmadeMap() kept for debugging)
  enemies: [],
  baseHp: CONFIG.BASE_HP,
  enemiesSpawned: 0,
  spawnTimer: 0, // ms until the next spawn
  time: 0,       // seconds alive
  // M5 will add: difficulty scaling, towers, economy, game over.
};

// Difficulty stays 1 until M5 wires the time-based curve.
function difficulty() {
  return 1 + (state.time / 60) * CONFIG.DIFFICULTY_PER_MINUTE;
}

// --- Game loop ---------------------------------------------------------------
// Fixed-timestep update + render each animation frame (spec section 2).

const TICK_MS = 1000 / CONFIG.TICK_FPS;
let lastTime = performance.now();
let accumulator = 0;

function update(dtMs) {
  state.time += dtMs / 1000;

  // Enemy spawning (spec section 4): one enemy every SPAWN_INTERVAL_MS on a
  // random path. Interval shrinking and enemy variety arrive in M5.
  state.spawnTimer -= dtMs;
  if (state.spawnTimer <= 0) {
    const path = state.map.paths[Math.floor(Math.random() * state.map.paths.length)];
    state.enemies.push(new Enemy('grunt', path));
    state.enemiesSpawned++;
    state.spawnTimer += CONFIG.SPAWN_INTERVAL_MS;
  }

  // Enemy movement; enemies that reach the base damage it and are removed.
  const diff = difficulty();
  state.enemies = state.enemies.filter((enemy) => {
    const reached = enemy.update(dtMs, diff);
    if (reached) {
      state.baseHp = Math.max(0, state.baseHp - enemy.type.damage);
    }
    return !reached;
  });
}

function render() {
  state.map.draw(ctx);

  // Enemies
  for (const enemy of state.enemies) enemy.draw(ctx);

  // HUD (placeholder; full HUD + shop panels in M4/M7):
  //   base HP bar, enemies spawned, time alive, difficulty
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

  ctx.fillText(`Spawned: ${state.enemiesSpawned}  Alive: ${state.enemies.length}`, bx, by + barH + 26);
  ctx.fillText(`Time: ${state.time.toFixed(1)}s  Difficulty: ${difficulty().toFixed(2)}x`, bx, by + barH + 40);
}

function frame(now) {
  accumulator += now - lastTime;
  lastTime = now;

  // Cap the accumulator so a slow tab doesn't spiral
  const maxTicks = 5;
  let ticks = 0;
  while (accumulator >= TICK_MS && ticks < maxTicks) {
    update(TICK_MS);
    accumulator -= TICK_MS;
    ticks++;
  }
  if (accumulator >= TICK_MS) accumulator = 0; // dropped frames after a stall

  render();
  requestAnimationFrame(frame);
}

requestAnimationFrame(frame);