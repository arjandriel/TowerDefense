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
  },

  // Base (used from M4 onward, defined now for the HUD)
  BASE_HP: 100,
};