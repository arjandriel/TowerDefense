import { CONFIG } from './config.js';
import { createHandmadeMap } from './map.js';

// --- Canvas setup -----------------------------------------------------------

const canvas = document.getElementById('game');
const ctx = canvas.getContext('2d');
canvas.width = CONFIG.GRID_W * CONFIG.TILE_SIZE;
canvas.height = CONFIG.GRID_H * CONFIG.TILE_SIZE;

// --- Game state -------------------------------------------------------------

const state = {
  map: createHandmadeMap(), // M1: hand-authored. M2: procedural.
  time: 0,                  // seconds alive
  tick: 0,
};

// --- Game loop ---------------------------------------------------------------
// Fixed-timestep update + render each animation frame (spec section 2).

const TICK_MS = 1000 / CONFIG.TICK_FPS;
let lastTime = performance.now();
let accumulator = 0;

function update(dtMs) {
  state.time += dtMs / 1000;
  state.tick++;
  // M1: nothing to update yet. Enemies, towers, economy come in later milestones.
}

function render() {
  state.map.draw(ctx);

  // HUD placeholder (full HUD in M7): time alive
  ctx.fillStyle = CONFIG.COLORS.hudText;
  ctx.font = '14px monospace';
  ctx.fillText(`Time alive: ${state.time.toFixed(1)}s`, 8, 20);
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