// All tuning constants live here (spec section 12: easy to change).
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
};