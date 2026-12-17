// All tuning constants live here (spec section 12: easy to change).
//
// Balance provenance (M7 + issue #1): verified with `node tools/balance-sim.mjs`
// — a headless sim of the update loop with two bot policies. A greedy
// gun-spammer survives a median of ~6.4 min (p10 ~3.7, p90 ~6.7); a human-like
// upgrader (few guns + income + upgrades) ~5 min. Kill rewards grow SUB-LINEARLY
// with time-scaled enemy HP (CREDIT_REWARD_EXP < 1), so run income falls behind
// difficulty instead of snowballing it — no run in the sim survives past 8 min,
// and first leaks land around t=3.5-5 min, driven by scout speed. Difficulty
// constants were left as specced; the economy was damped (issue #1). Re-run
// the sim after any change here.
export const CONFIG = {
  // Grid / rendering
  TILE_SIZE: 32,
  // Board size: BASE_* is the size at meta level 0; GRID_W/H are the RUNTIME
  // values — meta.applyBoardSize() grows them with the "Board size" upgrade
  // (issue #35: +1 tile per dimension per level). Never read GRID_W/H before
  // applyBoardSize() has run for the current meta state.
  BASE_GRID_W: 24,
  BASE_GRID_H: 16,
  GRID_W: 24,
  GRID_H: 16,

  // Map / pathing (issue #35)
  MIN_PATH_LENGTH: 25,          // every generated route is at least this many tiles
  // +1 (not the issue's suggested +3) per Board size level. Measured over
  // 200-map sweeps (base board): min 24-26 yields ~2 routes/map on average
  // (2.04 at 24, 1.98 at 26) — 25 is the sweet spot; min 35 collapsed it to
  // 1.13. The +1-per-level bonus stays: +3/level collapses generation on big
  // boards (0.4% route success at lvl 5, 0.03% at lvl 10 — long routes need
  // dense lateral weaving that self-intersects) and would push the max-level
  // minimum (55) past the 54-tile fallback map. +1 keeps everything healthy
  // and rule-compliant. Tune here.
  MIN_PATH_LENGTH_PER_BOARD_LEVEL: 1,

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
  SPAWN_START_DELAY_MS: 10000, // setup delay before the first enemy spawns (issue #21)
  SPAWN_INTERVAL_MS: 2000, // new enemy every 2s (shrinks with difficulty, M5)
  ENEMY_SPEED: 40,         // px/sec at difficulty 1
  ENEMY_HP: 20,            // baseline HP at difficulty 1

  // Venom status (Venom tower): projectile poison stacking up to a cap;
  // every stack damages per second and the timer refreshes on each hit.
  VENOM_DPS: 4,            // damage per second PER STACK at full strength
  VENOM_DURATION_MS: 3000, // stack timer; refreshed by every venom hit
  VENOM_MAX_STACKS: 5,
  KNOCK_SPEED: 160,        // px/sec knockback slide (Concussion tower)

  // Difficulty (M5 hook: difficulty = 1 + minutesAlive * 0.4)
  DIFFICULTY_PER_MINUTE: 0.4,

  // Economy (spec sections 6-7)
  START_CREDITS: 200,        // credits at run start (meta "+100/level" stacks on top)
  CREDIT_PER_KILL_DIV: 10,  // credits = ceil(baseHp / 10 * growth), see CREDIT_REWARD_EXP
  CREDIT_REWARD_EXP: 0.5,   // kill-reward growth vs time-scaled HP (issue #1: sub-linear
                            // so income can't snowball past difficulty; 1.0 = old behavior)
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
    // Per-tower mastery upgrades (issue #14): `tower`+`stat` mark a stat
    // multiplier applied in Tower.effectiveStats via meta.masteryMul().
    gunRate:      { name: 'Gun training',   tower: 'gun',    stat: 'fireRate',     perLevel: 0.10, maxLevel: 5, costBase: 50 },
    sniperRange:  { name: 'Sniper optics',  tower: 'sniper', stat: 'range',        perLevel: 0.10, maxLevel: 5, costBase: 50 },
    splashSize:   { name: 'Splash payload', tower: 'splash', stat: 'splashRadius', perLevel: 0.15, maxLevel: 5, costBase: 50 },
    frostFocus:   { name: 'Frost focus',    tower: 'slow',   stat: 'radius',       perLevel: 0.10, maxLevel: 5, costBase: 50 },
    // Masteries for the newer towers (three-towers feature): Tesla adds flat
    // chain targets (`flat: true` → masteryAdd), Concussion/Venom scale like
    // the others (masteryMul).
    teslaChain:     { name: 'Tesla chaining', tower: 'tesla',      stat: 'chains',   perLevel: 1,    flat: true, maxLevel: 5, costBase: 50 },
    concussionStun: { name: 'Stun focus',     tower: 'concussion', stat: 'stunMs',   perLevel: 0.10, maxLevel: 5, costBase: 50 },
    venomPotency:   { name: 'Venom potency',  tower: 'venom',      stat: 'venomDps', perLevel: 0.10, maxLevel: 5, costBase: 50 },
    // Board size (issue #35): +1 tile to width AND height per level; also
    // raises the minimum route length (MIN_PATH_LENGTH_PER_BOARD_LEVEL).
    boardSize:    { name: 'Board size',     maxLevel: 10, costBase: 50, perLevel: 1, unit: 'tile' },
    // One-time unlock for the Pyro aura tower (issue #14)
    pyroUnlock:   { name: 'Pyro tower',     unlock: 'pyro',  perLevel: 1, maxLevel: 1, costBase: 250 },
  },
};