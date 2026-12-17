import { CONFIG } from './config.js';
import { play } from './audio.js';
import { masteryMul, masteryAdd, isTowerUnlocked } from './meta.js';

/**
 * Tower types (spec section 6). Ranges are in pixels; 1 tile = 32px.
 * Stats scale with upgrade level (see Tower.effectiveStats).
 */
export const TOWER_TYPES = {
  gun:    { name: 'Gun',    cost: 50,  damage: 8,  fireRate: 2,   range: 90,  color: '#d8a24a' },
  sniper: { name: 'Sniper', cost: 120, damage: 30, fireRate: 0.5, range: 220, color: '#4aa6d8' },
  splash: { name: 'Splash', cost: 100, damage: 12, fireRate: 1,   range: 110, splashRadius: 50, color: '#8f4a9e' },
  slow:   { name: 'Slow',   cost: 80,  slow: 0.5,  radius: 80,    color: '#5fd068' },
  // Pyro: aura burner, unlocked once via the "Pyro tower" meta upgrade
  pyro:   { name: 'Pyro',   cost: 150, dps: 12,    radius: 70,    color: '#e0763a' },
  // Tesla: chains lightning between up to `chains` targets with per-jump falloff
  tesla:      { name: 'Tesla',      cost: 150, damage: 12, fireRate: 1,   range: 100, chains: 3, chainFalloff: 0.7, chainRadius: 90, color: '#cfe8ff' },
  // Concussion: periodic shockwave — stun + knockback, no damage
  concussion: { name: 'Concussion', cost: 175, radius: 80, pulseMs: 3000, stunMs: 750, knockPx: 32, color: '#b8ccd8' },
  // Venom: blobs apply stacking poison (see CONFIG.VENOM_*)
  venom:      { name: 'Venom',      cost: 140, damage: 4,  fireRate: 0.8, range: 110, color: '#7ad84a' },
};

/** Shop / number-key order; locked types are filtered out by availableTowers(). */
export const TOWER_ORDER = ['gun', 'sniper', 'splash', 'slow', 'pyro', 'tesla', 'concussion', 'venom'];

/** Tower types currently available (meta unlocks respected). */
export function availableTowers() {
  return TOWER_ORDER.filter((name) => isTowerUnlocked(name));
}

export const MAX_LEVEL = 3;

/** Tower type names stored in saves before the Field→Slow rename. */
const LEGACY_TYPE_NAMES = { field: 'slow' };

/** Map a (possibly legacy) saved tower type name to its current key. */
export function normalizeTypeName(name) {
  return LEGACY_TYPE_NAMES[name] ?? name;
}

/**
 * Trace a regular polygon (optionally rotated) onto the path — used for the
 * per-type tower silhouettes (diamond / hexagon bodies).
 */
function polyPath(ctx, cx, cy, r, sides, rot = 0) {
  ctx.beginPath();
  for (let i = 0; i < sides; i++) {
    const a = rot + (i / sides) * Math.PI * 2;
    const px = cx + Math.cos(a) * r;
    const py = cy + Math.sin(a) * r;
    if (i === 0) ctx.moveTo(px, py);
    else ctx.lineTo(px, py);
  }
  ctx.closePath();
}

/**
 * Trace a star (alternating outer/inner radii) — the concussion tower body.
 */
function starPath(ctx, cx, cy, outer, inner, points, rot = 0) {
  ctx.beginPath();
  for (let i = 0; i < points * 2; i++) {
    const r = i % 2 === 0 ? outer : inner;
    const a = rot + (i * Math.PI) / points;
    const px = cx + Math.cos(a) * r;
    const py = cy + Math.sin(a) * r;
    if (i === 0) ctx.moveTo(px, py);
    else ctx.lineTo(px, py);
  }
  ctx.closePath();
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
    this.cooldown = 0; // ms until the next shot (shooters) / pulse (concussion)
    this.aim = -Math.PI / 2; // barrel angle (radians); visual only, points up by default
    this.pulseAt = 0;   // timestamp of the concussion shockwave (drives its visual)
  }

  /**
   * Stats adjusted for the tower's upgrade level AND the per-tower mastery
   * meta upgrades (issue #14), which multiply on top of the level curve.
   */
  effectiveStats() {
    const t = this.type;
    const lvl = this.level - 1;
    const m = (stat) => masteryMul(this.typeName, stat);
    return {
      damage: Math.round(t.damage * (1 + 0.25 * lvl) * m('damage')),
      fireRate: t.fireRate * (1 + 0.2 * lvl) * m('fireRate'),
      range: t.range ? Math.round(t.range * (1 + 0.1 * lvl) * m('range')) : 0,
      splashRadius: t.splashRadius ? Math.round(t.splashRadius * (1 + 0.25 * lvl) * m('splashRadius')) : 0,
      // Slow strength: stronger with level (0.5 => 42.5% => 35% speed left)
      slow: Math.max(0.25, (t.slow || 0) - 0.1 * lvl),
      radius: Math.round((t.radius || 0) * (1 + 0.1 * lvl) * m('radius')),
      dps: t.dps ? t.dps * m('dps') : 0, // Pyro burn aura (issue #14)
      // Tesla chain targets: flat mastery bonus (+1/level, "Tesla chaining")
      chains: t.chains ? t.chains + masteryAdd(this.typeName, 'chains') : 0,
      // Concussion stun duration: multiplicative mastery ("Stun focus")
      stunMs: t.stunMs ? t.stunMs * m('stunMs') : 0,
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

    // Pyro (issue #14): burns every enemy inside its radius — continuous
    // area damage, no projectiles. Kills resolve through the normal
    // hp<=0 path in the game loop. Scales with the global damage meta.
    if (this.typeName === 'pyro') {
      const dmg = stats.dps * damageMul * (dtMs / 1000);
      for (const enemy of enemies) {
        const d = Math.hypot(enemy.x - this.x, enemy.y - this.y);
        if (d <= stats.radius) {
          enemy.hp -= dmg;
          enemy.burn = 1; // burning visual (enemy.js); decays after leaving the aura
        }
      }
      return;
    }

    // Concussion: every pulseMs, a shockwave stuns and knocks back every
    // enemy in radius (no damage). The pulse only fires when something is
    // actually in range, so the tower visibly "reacts" instead of pulsing
    // at empty air.
    if (this.typeName === 'concussion') {
      this.cooldown -= dtMs;
      if (this.cooldown <= 0) {
        let hitAny = false;
        for (const enemy of enemies) {
          const d = Math.hypot(enemy.x - this.x, enemy.y - this.y);
          if (d > stats.radius) continue;
          enemy.stun = Math.max(enemy.stun, stats.stunMs);
          // Knock back along the enemy's current heading (enemy.js tracks it)
          const len = Math.hypot(enemy.dirX, enemy.dirY);
          if (len > 0) {
            enemy.knockVx = -enemy.dirX / len;
            enemy.knockVy = -enemy.dirY / len;
            enemy.knockPx = Math.max(enemy.knockPx, this.type.knockPx);
          }
          hitAny = true;
        }
        if (hitAny) {
          this.cooldown = this.type.pulseMs;
          this.pulseAt = performance.now(); // drives the shockwave visual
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

    this.aim = Math.atan2(target.y - this.y, target.x - this.x); // barrels track the target
    projectiles.push({
      x: this.x,
      y: this.y,
      target,
      damage: Math.round(stats.damage * damageMul),
      splashRadius: stats.splashRadius,
      speed: 250, // px/sec
      kind: this.typeName, // projectile visual, drawn per-type in projectile.js
      level: this.level,   // bullet size scales with it (projectile.js)
      // Tesla chaining (projectile.js): jumps left after this hit + enemies
      // already zapped, so no enemy is hit twice per bolt. Mastery levels
      // ("Tesla chaining") add flat chain targets.
      chains: stats.chains ? stats.chains - 1 : 0,
      hit: [],
      chainRadius: this.type.chainRadius,
      chainFalloff: this.type.chainFalloff,
    });
    play('shoot'); // throttled inside audio.js
    this.cooldown = 1000 / stats.fireRate;
  }

  /**
   * Draw a tower. Every type gets its own silhouette (issue #2):
   *  - Gun:    square base + rotating barrel
   *  - Sniper: diamond base + long thin barrel with a bright muzzle tip
   *  - Splash: hexagon base + stubby mortar barrel + center dome
   *  - Slow:   circular base + inner core, plus a gentle expanding wave ring
   *            so its area of effect is visible even while it isn't selected.
   * Shooter barrels rotate toward the tower's current target (`aim`); the
   * angle is visual-only and never persisted. Level pips sit on the bottom
   * edge of the tile for every type.
   */
  draw(ctx) {
    const cx = this.x;
    const cy = this.y;
    ctx.lineWidth = 1; // don't inherit a leaked width from splash/frost rings
    ctx.strokeStyle = '#0d1420';
    ctx.fillStyle = this.type.color;

    // Barrel (shooters only): drawn first so the base shape overlaps its root
    if (this.typeName === 'gun' || this.typeName === 'sniper' || this.typeName === 'splash' ||
        this.typeName === 'tesla' || this.typeName === 'venom') {
      const barrel = {
        gun:    { len: 15, wid: 5 },
        sniper: { len: 16, wid: 3 },
        splash: { len: 13, wid: 7 },
        tesla:  { len: 13, wid: 4 },
        venom:  { len: 10, wid: 5 },
      }[this.typeName];
      ctx.save();
      ctx.translate(cx, cy);
      ctx.rotate(this.aim);
      ctx.fillRect(0, -barrel.wid / 2, barrel.len, barrel.wid);
      ctx.strokeRect(0, -barrel.wid / 2, barrel.len, barrel.wid);
      if (this.typeName === 'sniper') {
        ctx.fillStyle = '#eaf6fd'; // bright muzzle tip, matches the projectile streak
        ctx.fillRect(barrel.len - 2.5, -barrel.wid / 2, 2.5, barrel.wid);
      }
      ctx.restore();
    }

    // Base body per type
    ctx.fillStyle = this.type.color;
    if (this.typeName === 'gun') {
      const inset = 6;
      ctx.fillRect(cx - 16 + inset, cy - 16 + inset, 32 - inset * 2, 32 - inset * 2);
      ctx.strokeRect(cx - 16 + inset, cy - 16 + inset, 32 - inset * 2, 32 - inset * 2);
    } else if (this.typeName === 'sniper') {
      polyPath(ctx, cx, cy, 11, 4); // diamond — vertices at N/E/S/W (rot 0)
      ctx.fill();
      ctx.stroke();
    } else if (this.typeName === 'splash') {
      polyPath(ctx, cx, cy, 11, 6, Math.PI / 6); // hexagon
      ctx.fill();
      ctx.stroke();
      ctx.fillStyle = '#c075d8'; // lighter dome, echoes the splash orb
      ctx.beginPath();
      ctx.arc(cx, cy, 4, 0, Math.PI * 2);
      ctx.fill();
      ctx.stroke();
    } else if (this.typeName === 'pyro') {
      polyPath(ctx, cx, cy, 11, 3, -Math.PI / 2); // triangle, pointing up
      ctx.fill();
      ctx.stroke();
      ctx.fillStyle = '#ffd9a0'; // hot core
      ctx.beginPath();
      ctx.arc(cx, cy, 3.5, 0, Math.PI * 2);
      ctx.fill();
      ctx.stroke();
    } else if (this.typeName === 'tesla') {
      polyPath(ctx, cx, cy, 11, 5, -Math.PI / 2); // pentagon, tip up
      ctx.fill();
      ctx.stroke();
      ctx.fillStyle = '#eaf6fd'; // bright core
      ctx.beginPath();
      ctx.arc(cx, cy, 3.5, 0, Math.PI * 2);
      ctx.fill();
      ctx.stroke();
    } else if (this.typeName === 'concussion') {
      starPath(ctx, cx, cy, 12, 5.5, 5, -Math.PI / 2); // five-point star = burst
      ctx.fill();
      ctx.stroke();
      ctx.fillStyle = '#f2f7fa'; // hub
      ctx.beginPath();
      ctx.arc(cx, cy, 2.5, 0, Math.PI * 2);
      ctx.fill();
      ctx.stroke();
    } else if (this.typeName === 'venom') {
      // Droplet: tip up, round bottom (arc shoulders match the lineTo point)
      const a0 = -0.27;
      ctx.beginPath();
      ctx.moveTo(cx, cy - 11);
      ctx.lineTo(cx + 8 * Math.cos(a0), cy + 1 + 8 * Math.sin(a0));
      ctx.arc(cx, cy + 1, 8, a0, Math.PI - a0, false);
      ctx.closePath();
      ctx.fill();
      ctx.stroke();
      ctx.fillStyle = '#d2f5b8'; // bright core
      ctx.beginPath();
      ctx.arc(cx, cy + 1.5, 3, 0, Math.PI * 2);
      ctx.fill();
      ctx.stroke();
    } else {
      // slow: circle + inner core
      ctx.beginPath();
      ctx.arc(cx, cy, 10, 0, Math.PI * 2);
      ctx.fill();
      ctx.stroke();
      ctx.fillStyle = '#bff0c2';
      ctx.beginPath();
      ctx.arc(cx, cy, 4, 0, Math.PI * 2);
      ctx.fill();
      ctx.stroke();
    }

    // Level pips (bottom edge)
    ctx.fillStyle = '#ffffff';
    for (let i = 0; i < this.level; i++) {
      ctx.fillRect(this.tileX * CONFIG.TILE_SIZE + 8 + i * 6, this.tileY * CONFIG.TILE_SIZE + CONFIG.TILE_SIZE - 8, 4, 3);
    }

    // Aura towers emit a repeating "ping" that expands from the body to the
    // full radius and fades — shows the area of effect at a glance. Slow is
    // an icy blue wave; Pyro (issue #14) a faster, hotter orange one. Phase
    // is offset per tile so neighbours don't pulse in lockstep.
    if (this.typeName === 'slow' || this.typeName === 'pyro') {
      const isPyro = this.typeName === 'pyro';
      const radius = this.effectiveStats().radius;
      const period = isPyro ? 1400 : 2200; // ms per ping
      const rgb = isPyro ? '224, 118, 58' : '140, 200, 255';
      const t = (performance.now() / period + (this.tileX + this.tileY) * 0.25) % 1;
      const r = 12 + (radius - 12) * t;
      ctx.lineWidth = 1;
      ctx.strokeStyle = `rgba(${rgb}, ${0.55 * (1 - t)})`;
      ctx.beginPath();
      ctx.arc(this.x, this.y, r, 0, Math.PI * 2);
      ctx.stroke();
    }
    // Concussion: one expanding shockwave per pulse (event-driven, not a loop)
    if (this.typeName === 'concussion' && this.pulseAt) {
      const LIFE = 450; // ms
      const age = performance.now() - this.pulseAt;
      if (age < LIFE) {
        const t = age / LIFE;
        const radius = this.effectiveStats().radius;
        ctx.lineWidth = 2;
        ctx.strokeStyle = `rgba(222, 236, 245, ${0.75 * (1 - t)})`;
        ctx.beginPath();
        ctx.arc(this.x, this.y, 10 + (radius - 10) * t, 0, Math.PI * 2);
        ctx.stroke();
      }
    }
  }

  /** Draw the tower's range as a translucent circle. */
  drawRange(ctx) {
    const stats = this.effectiveStats();
    const aura = this.typeName === 'slow' || this.typeName === 'pyro' || this.typeName === 'concussion';
    const r = aura ? stats.radius : stats.range;
    ctx.lineWidth = 1; // don't inherit a leaked width from splash/frost rings
    ctx.strokeStyle = 'rgba(232, 238, 245, 0.35)';
    ctx.beginPath();
    ctx.arc(this.x, this.y, r, 0, Math.PI * 2);
    ctx.stroke();
  }
}