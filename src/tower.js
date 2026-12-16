import { CONFIG } from './config.js';
import { play } from './audio.js';

/**
 * Tower types (spec section 6). Ranges are in pixels; 1 tile = 32px.
 * Stats scale with upgrade level (see Tower.effectiveStats).
 */
export const TOWER_TYPES = {
  gun:    { name: 'Gun',    cost: 50,  damage: 8,  fireRate: 2,   range: 90,  color: '#d8a24a' },
  sniper: { name: 'Sniper', cost: 120, damage: 30, fireRate: 0.5, range: 220, color: '#4aa6d8' },
  splash: { name: 'Splash', cost: 100, damage: 12, fireRate: 1,   range: 110, splashRadius: 50, color: '#8f4a9e' },
  slow:   { name: 'Slow',   cost: 80,  slow: 0.5,  radius: 80,    color: '#5fd068' },
};

export const MAX_LEVEL = 3;

/** Tower type names stored in saves before the Field→Slow rename. */
const LEGACY_TYPE_NAMES = { field: 'slow' };

/** Map a (possibly legacy) saved tower type name to its current key. */
export function normalizeTypeName(name) {
  return LEGACY_TYPE_NAMES[name] ?? name;
}

/**
 * A placed tower. Shooters pick the enemy closest to the base (highest
 * pathIndex) within range and fire projectiles at it. Slow towers apply
 * a slow multiplier to every enemy inside their radius.
 */
export class Tower {
  constructor(typeName, tileX, tileY) {
    this.typeName = typeName;
    this.type = TOWER_TYPES[typeName];
    this.tileX = tileX;
    this.tileY = tileY;
    const T = CONFIG.TILE_SIZE;
    this.x = tileX * T + T / 2;
    this.y = tileY * T + T / 2;
    this.level = 1;
    this.cooldown = 0; // ms until the next shot (shooters only)
  }

  /** Stats adjusted for the tower's upgrade level. */
  effectiveStats() {
    const t = this.type;
    const lvl = this.level - 1;
    return {
      damage: Math.round(t.damage * (1 + 0.25 * lvl)),
      fireRate: t.fireRate * (1 + 0.2 * lvl),
      range: Math.round(t.range * (1 + 0.1 * lvl)),
      splashRadius: t.splashRadius ? Math.round(t.splashRadius * (1 + 0.25 * lvl)) : 0,
      // Slow strength: stronger with level (0.5 => 42.5% => 35% speed left)
      slow: Math.max(0.25, (t.slow || 0) - 0.1 * lvl),
      radius: Math.round((t.radius || 0) * (1 + 0.1 * lvl)),
    };
  }

  /** Cost to upgrade to the next level, or null when maxed. */
  upgradeCost() {
    if (this.level >= MAX_LEVEL) return null;
    return Math.round(this.type.cost * 0.6 * this.level);
  }

  /** Apply an upgrade (caller deducts the cost first). */
  upgrade() {
    this.level++;
  }

  /** Total credits invested (used for the 60% sell refund, M4). */
  invested() {
    let total = this.type.cost;
    for (let lvl = 1; lvl < this.level; lvl++) {
      total += Math.round(this.type.cost * 0.6 * lvl);
    }
    return total;
  }

  /**
   * Advance the tower. Enemies get their slowMul reset to 1 each tick by
   * the game loop before towers run, so slow towers apply their multiplier here.
   * Shooters spawn projectiles into the provided array.
   */
  update(dtMs, enemies, projectiles, damageMul = 1) {
    const stats = this.effectiveStats();

    if (this.typeName === 'slow') {
      for (const enemy of enemies) {
        const d = Math.hypot(enemy.x - this.x, enemy.y - this.y);
        if (d <= stats.radius) {
          enemy.slowMul = Math.min(enemy.slowMul, stats.slow);
        }
      }
      return;
    }

    // Shooter: cooldown, then fire at the enemy closest to the base in range
    this.cooldown -= dtMs;
    if (this.cooldown > 0) return;

    let target = null;
    let bestProgress = -1;
    for (const enemy of enemies) {
      const d = Math.hypot(enemy.x - this.x, enemy.y - this.y);
      if (d > stats.range) continue;
      // Higher pathIndex = further along the route = closer to the base
      if (enemy.pathIndex > bestProgress) {
        bestProgress = enemy.pathIndex;
        target = enemy;
      }
    }
    if (!target) return;

    projectiles.push({
      x: this.x,
      y: this.y,
      target,
      damage: Math.round(stats.damage * damageMul),
      splashRadius: stats.splashRadius,
      speed: 250, // px/sec
      kind: this.typeName, // projectile visual, drawn per-type in projectile.js
      level: this.level,   // bullet size scales with it (projectile.js)
    });
    play('shoot'); // throttled inside audio.js
    this.cooldown = 1000 / stats.fireRate;
  }

  /** Draw the tower: colored square with level pips. A slow tower also emits
   *  a gentle expanding wave ring so its area of effect is visible even
   *  while it isn't selected. */
  draw(ctx) {
    const T = CONFIG.TILE_SIZE;
    const inset = 5;
    ctx.fillStyle = this.type.color;
    ctx.fillRect(this.tileX * T + inset, this.tileY * T + inset, T - inset * 2, T - inset * 2);
    ctx.lineWidth = 1; // don't inherit a leaked width from splash/frost rings
    ctx.strokeStyle = '#0d1420';
    ctx.strokeRect(this.tileX * T + inset, this.tileY * T + inset, T - inset * 2, T - inset * 2);

    // Level pips (bottom edge)
    ctx.fillStyle = '#ffffff';
    for (let i = 0; i < this.level; i++) {
      ctx.fillRect(this.tileX * T + 8 + i * 6, this.tileY * T + T - 8, 4, 3);
    }

    // Slow tower: an icy "wave" ping that expands from the tower body to its
    // full radius and fades, repeating — shows the area of effect at a
    // glance. Phase is offset per tile so neighbouring slow towers don't
    // pulse in lockstep.
    if (this.typeName === 'slow') {
      const radius = this.effectiveStats().radius;
      const period = 2200; // ms per ping
      const t = (performance.now() / period + (this.tileX + this.tileY) * 0.25) % 1;
      const r = 12 + (radius - 12) * t;
      ctx.lineWidth = 1;
      ctx.strokeStyle = `rgba(140, 200, 255, ${0.5 * (1 - t)})`;
      ctx.beginPath();
      ctx.arc(this.x, this.y, r, 0, Math.PI * 2);
      ctx.stroke();
    }
  }

  /** Draw the tower's range as a translucent circle. */
  drawRange(ctx) {
    const stats = this.effectiveStats();
    const r = this.typeName === 'slow' ? stats.radius : stats.range;
    ctx.lineWidth = 1; // don't inherit a leaked width from splash/frost rings
    ctx.strokeStyle = 'rgba(232, 238, 245, 0.35)';
    ctx.beginPath();
    ctx.arc(this.x, this.y, r, 0, Math.PI * 2);
    ctx.stroke();
  }
}