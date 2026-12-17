// Headless balance simulation (M7 tuning tool).
// Replicates main.js's update loop with two bot policies and reports how
// long a run survives across random maps.
//
//   spammer  — buys a gun whenever affordable (coverage-greedy placement)
//   upgrader — caps guns, then buys income upgrades and tower upgrades
//
// Usage: node tools/balance-sim.mjs [runs] [seed] [policy]

import { CONFIG } from '../src/config.js';
import { generateMap, TILE } from '../src/map.js';
import { Enemy } from '../src/enemy.js';
import { Tower, TOWER_TYPES } from '../src/tower.js';
import { updateProjectiles } from '../src/projectile.js';
import { hpScale } from '../src/meta.js';

const runs = Number(process.argv[2] || 60);
const seed0 = Number(process.argv[3] || 1);
const policy = process.argv[4] || 'spammer';

// Deterministic PRNG (mulberry32) so runs are reproducible
function makeRng(seed) {
  let a = seed >>> 0;
  return () => {
    a |= 0; a = (a + 0x6D2B79F5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

const TICK_MS = 1000 / CONFIG.TICK_FPS;

function difficulty(timeSec) {
  return 1 + (timeSec / 60) * CONFIG.DIFFICULTY_PER_MINUTE;
}

function spawnIntervalMs(diff) {
  return Math.max(CONFIG.SPAWN_INTERVAL_MIN_MS, CONFIG.SPAWN_INTERVAL_MS / diff);
}

function pickEnemyType(diff, rng) {
  const available = ['grunt'];
  for (const [type, threshold] of Object.entries(CONFIG.UNLOCK_DIFFICULTY)) {
    if (diff >= threshold) available.push(type);
  }
  const total = available.reduce((s, t) => s + CONFIG.SPAWN_WEIGHTS[t], 0);
  let roll = rng() * total;
  for (const t of available) {
    roll -= CONFIG.SPAWN_WEIGHTS[t];
    if (roll <= 0) return t;
  }
  return available[available.length - 1];
}

/** Buildable tiles that touch a path tile — the bot's placement pool. */
function placementSpots(map) {
  const spots = [];
  for (let y = 0; y < CONFIG.GRID_H; y++) {
    for (let x = 0; x < CONFIG.GRID_W; x++) {
      if (map.grid[y][x] !== TILE.BUILDABLE) continue;
      const nearPath =
        (map.grid[y - 1]?.[x] === TILE.PATH) ||
        (map.grid[y + 1]?.[x] === TILE.PATH) ||
        (map.grid[y][x - 1] === TILE.PATH) ||
        (map.grid[y][x + 1] === TILE.PATH);
      if (nearPath) spots.push({ x, y });
    }
  }
  return spots;
}

/** How many path tiles fall within `range` px of tile (x, y)? */
function coverage(map, x, y, range) {
  const T = CONFIG.TILE_SIZE;
  const cx = x * T + T / 2, cy = y * T + T / 2;
  let n = 0;
  for (const path of map.paths) {
    for (const t of path) {
      const d = Math.hypot(t.x * T + T / 2 - cx, t.y * T + T / 2 - cy);
      if (d <= range) n++;
    }
  }
  return n;
}

/**
 * One simulated run. Two bot policies (deliberately simple, but not dumb):
 *  - spammer: buys a coverage-greedy gun whenever affordable
 *  - upgrader: 4 guns, then income upgrades, then tower upgrades
 *  Both repair the base when badly hurt and flush.
 */
function simulate(seed, policy = 'spammer') {
  const rng = makeRng(seed);
  const map = generateMap(rng);
  const gunCap = policy === 'upgrader' ? 4 : Infinity;
  const state = {
    map,
    enemies: [],
    towers: [],
    projectiles: [],
    credits: CONFIG.START_CREDITS,
    incomeLevel: 0,
    baseHp: CONFIG.BASE_HP,
    maxBaseHp: CONFIG.BASE_HP,
    enemiesSpawned: 0,
    enemiesKilled: 0,
    spawnTimer: CONFIG.SPAWN_START_DELAY_MS, // same setup delay as the game (issue #21)
    time: 0,
  };
  const spots = placementSpots(map);
  const used = new Set(); // "x,y" tiles already holding a bot gun
  const incomeRate = () => state.incomeLevel * CONFIG.INCOME_RATE_PER_LEVEL;
  const incomeCost = () => CONFIG.INCOME_COST_BASE * (state.incomeLevel + 1);
  const gunRange = TOWER_TYPES.gun.range;

  let towerFires = 0; // count shots for sanity
  const leaks = [];   // enemies that reached the base

  while (state.baseHp > 0 && state.time < 60 * 30) { // cap 30 min
    state.time += TICK_MS / 1000;
    state.credits += incomeRate() * (TICK_MS / 1000);

    // --- Spawn (same logic as main.js update()) ---
    state.spawnTimer -= TICK_MS;
    if (state.spawnTimer <= 0) {
      const path = map.paths[Math.floor(rng() * map.paths.length)];
      const type = pickEnemyType(difficulty(state.time), rng);
      const scale = hpScale(state.time);
      const count = type === 'swarm' ? CONFIG.SWARM_BURST_SIZE : 1;
      for (let i = 0; i < count; i++) {
        state.enemies.push(new Enemy(type, path, scale));
        state.enemiesSpawned++;
      }
      state.spawnTimer += spawnIntervalMs(difficulty(state.time));
    }

    // --- Bot purchases (run before towers act, like a player would) ---
    let bought = true;
    while (bought) {
      bought = false;
      if (state.towers.length < gunCap && state.credits >= TOWER_TYPES.gun.cost) {
        // Greedy coverage: place the gun covering the most path tiles
        let best = null, bestCov = -1;
        for (const s of spots) {
          const key = `${s.x},${s.y}`;
          if (used.has(key)) continue;
          const cov = coverage(map, s.x, s.y, gunRange);
          if (cov > bestCov) { bestCov = cov; best = s; }
        }
        if (best) {
          used.add(`${best.x},${best.y}`);
          state.credits -= TOWER_TYPES.gun.cost;
          state.towers.push(new Tower('gun', best.x, best.y));
          bought = true;
        }
      } else if (state.credits >= incomeCost() && state.incomeLevel < CONFIG.INCOME_MAX_LEVEL) {
        state.credits -= incomeCost();
        state.incomeLevel++;
        bought = true;
      } else if (state.credits >= CONFIG.REPAIR_COST && state.baseHp <= state.maxBaseHp * 0.5 && state.credits >= CONFIG.REPAIR_COST + TOWER_TYPES.gun.cost) {
        state.credits -= CONFIG.REPAIR_COST;
        state.baseHp = Math.min(state.maxBaseHp, state.baseHp + CONFIG.REPAIR_AMOUNT);
        bought = true;
      } else if (policy === 'upgrader') {
        // Upgrade the cheapest non-maxed gun
        let target = null, cheap = Infinity;
        for (const tw of state.towers) {
          const c = tw.upgradeCost();
          if (c !== null && c < cheap) { cheap = c; target = tw; }
        }
        if (target && state.credits >= cheap) {
          state.credits -= cheap;
          target.upgrade();
          bought = true;
        }
      }
    }

    // --- Combat (same order as main.js) ---
    for (const enemy of state.enemies) enemy.slowMul = 1;
    const before = state.projectiles.length;
    for (const tower of state.towers) tower.update(TICK_MS, state.enemies, state.projectiles, 1);
    towerFires += state.projectiles.length - before;
    state.projectiles = updateProjectiles(state.projectiles, state.enemies);

    state.enemies = state.enemies.filter((enemy) => {
      if (enemy.hp <= 0) {
        state.credits += enemy.reward; // same formula as main.js
        state.enemiesKilled++;
        return false;
      }
      if (enemy.update(TICK_MS, difficulty(state.time))) {
        state.baseHp = Math.max(0, state.baseHp - enemy.type.damage);
        leaks.push({ t: +state.time.toFixed(1), type: enemy.typeName, hp: Math.round(enemy.maxHp), path: enemy.pathIndex });
        return false;
      }
      return true;
    });
  }

  return {
    seed,
    policy,
    routes: map.paths.length,
    minutes: +(state.time / 60).toFixed(2),
    killed: state.enemiesKilled,
    spawned: state.enemiesSpawned,
    towers: state.towers.length,
    income: state.incomeLevel,
    shots: towerFires,
    leaks,
  };
}

const results = [];
for (let i = 0; i < runs; i++) results.push(simulate(seed0 + i, policy));

const minutes = results.map((r) => r.minutes).sort((a, b) => a - b);
const median = minutes[Math.floor(minutes.length / 2)];
const pct = (n) => Math.round((n / results.length) * 100);

console.log(`policy=${policy} runs=${runs} seed=${seed0}`);
console.log(`median survival: ${median.toFixed(2)} min`);
console.log(`mean:            ${(minutes.reduce((a, b) => a + b, 0) / minutes.length).toFixed(2)} min`);
console.log(`p10:             ${minutes[Math.floor(minutes.length * 0.1)].toFixed(2)} min`);
console.log(`p90:             ${minutes[Math.floor(minutes.length * 0.9)].toFixed(2)} min`);
console.log(`survive >=2min:  ${pct(results.filter((r) => r.minutes >= 2).length)}%`);
console.log(`survive >=4min:  ${pct(results.filter((r) => r.minutes >= 4).length)}%`);
console.log(`survive >=8min:  ${pct(results.filter((r) => r.minutes >= 8).length)}%`);
const killed = results.reduce((a, r) => a + r.killed, 0) / results.length;
console.log(`avg kills:       ${killed.toFixed(0)}`);
console.log(`avg towers:      ${(results.reduce((a, r) => a + r.towers, 0) / results.length).toFixed(1)}`);
console.log(`avg income lvl:  ${(results.reduce((a, r) => a + r.income, 0) / results.length).toFixed(1)}`);

// Leak profile of the first run: when does defense start failing?
const r0 = results[0];
console.log(`\nrun seed=${r0.seed}: ${r0.routes} routes, died at ${r0.minutes} min, ` +
  `killed ${r0.killed}/${r0.spawned}, ${r0.towers} guns, income lvl ${r0.income}`);
console.log('leaks (t, type, hp, pathLen):');
for (const l of r0.leaks.slice(0, 12)) console.log(`  t=${l.t}s ${l.type} hp=${l.hp}`);