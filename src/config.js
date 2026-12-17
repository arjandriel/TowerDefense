// All tuning constants live here (spec section 12: easy to change).
//
// Balance provenance (M7): verified with `node tools/balance-sim.mjs` — a
// headless sim of the update loop with two bot policies. A greedy gun-spammer
// survives a median of ~7 min (p10 ~4, p90 ~8.3); a human-like upgrader
// (few guns + income + upgrades) ~6 min. First leaks land around t=3.5-5 min,
// driven by scout speed, and difficulty keeps compounding after that — a
// healthy endless curve that meta upgrades stretch further. Constants below
// were left as specced; re-run the sim after any change here.
export const CONFIG = {
  // Grid / rendering
  TILE_SIZE: 32,
  GRID_W: 24,
  GRID_H: 16,

  // Game loop
  TICK_FPS: 60,

  // Colors
  COLORS: {
    bg: '#1b2330',
    buildable: '#2e3d4f',
    buildableAlt: '#334459',
    path: '#5c5145',
    base: '#3f8f5f',
    spawn: '#b04a4a',
    gridLine: '#0d1420',
    hudText: '#e8eef5',
    enemy: {
      grunt: '#d8a24a',
      tank: '#8f4a9e',
      scout: '#4aa6d8',
      swarm: '#d84a4a',
    },
  },

  // Base (spec sections 4-5)
  BASE_HP: 100,
  ENEMY_BASE_DAMAGE: 5, // HP lost when an enemy reaches the base

  // Enemies (spec section 4)
  SPAWN_INTERVAL_MS: 2000, // new enemy every 2s (shrinks with difficulty, M5)
  ENEMY_SPEED: 40,         // px/sec at difficulty 1
  ENEMY_HP: 20,            // baseline HP at difficulty 1

  // Difficulty (M5 hook: difficulty = 1 + minutesAlive * 0.4)
  DIFFICULTY_PER_MINUTE: 0.4,

  // Economy (spec sections 6-7)
  START_CREDITS: 200,        // credits at run start (meta "+100/level" stacks on top)
  CREDIT_PER_KILL_DIV: 10,  // credits = ceil(enemyHp / 10)
  SELL_REFUND: 0.6,         // selling returns 60% of invested cost

  // Global upgrades (run-scoped, spec section 7)
  INCOME_MAX_LEVEL: 5,      // income upgrade cap
  INCOME_COST_BASE: 50,     // level N costs INCOME_COST_BASE * N
  INCOME_RATE_PER_LEVEL: 0.5, // credits/sec gained per income level
  REPAIR_COST: 30,          // base repair purchase cost (repeatable)
  REPAIR_AMOUNT: 25,        // HP healed per repair

  // Difficulty scaling (spec sections 4 & 8)
  ENEMY_HP_SCALE_PER_MIN: 0.25, // hp multiplier = (1 + 0.25*minutes)^EXP
  ENEMY_HP_SCALE_EXP: 1.5,      // steepens forever, never caps
  SPAWN_INTERVAL_MIN_MS: 500,   // spawn interval floor as difficulty rises
  UNLOCK_DIFFICULTY: { tank: 1.5, scout: 2.0, swarm: 2.5 }, // type unlock thresholds
  SPAWN_WEIGHTS: { grunt: 3, scout: 2, tank: 1, swarm: 1.5 }, // relative pick weights
  SWARM_BURST_SIZE: 4,          // swarms spawn in bursts of N

  // Meta upgrades (spec section 7) — permanent, saved in M6
  META_CREDIT_KILL_DIV: 10,     // game-over award = kills/DIV + difficultyMinutes*PER_MINUTE
  META_CREDIT_PER_MINUTE: 3,    // per "difficulty-minute" (issue #3: time is weighted by
                                // difficulty, so this replaced the old flat 5/min rate)
  META_UPGRADES: {
    startCredits: { name: 'Start credits', maxLevel: 5, costBase: 50, perLevel: 100, unit: 'cr' },
    baseHp:       { name: 'Base HP',       maxLevel: 5, costBase: 50, perLevel: 25,  unit: 'hp' },
    towerDamage:  { name: 'Tower damage',  maxLevel: 8, costBase: 50, perLevel: 0.05, unit: '%' },
    spawnRate:    { name: 'Enemy spawn rate', maxLevel: 5, costBase: 50, perLevel: 0.05, unit: '%', invert: true },
  },
};