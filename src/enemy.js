import { CONFIG } from './config.js';
import { masteryMul } from './meta.js';

/**
 * Enemy types (spec section 4). M2 spawns only Grunts; Tank/Scout/Swarm
 * unlock as difficulty rises in M5. Stats are per-type multipliers of the
 * baseline HP/speed so scaling stays centralized.
 */
export const ENEMY_TYPES = {
  // `shape` drives the per-type silhouette drawn in Enemy.draw (issue #26):
  // grunt = circle (baseline), tank = square (blocky), scout = triangle
  // (points along its route), swarm = diamond. `name` feeds the hover
  // tooltip (issue #38).
  grunt: { name: 'Grunt', hpMul: 1.0, speedMul: 1.0, damage: CONFIG.ENEMY_BASE_DAMAGE, shape: 'circle' },
  tank:  { name: 'Tank',  hpMul: 4.0, speedMul: 0.5, damage: CONFIG.ENEMY_BASE_DAMAGE * 2, shape: 'square' },
  scout: { name: 'Scout', hpMul: 0.5, speedMul: 2.0, damage: Math.ceil(CONFIG.ENEMY_BASE_DAMAGE / 2), shape: 'triangle' },
  swarm: { name: 'Swarm', hpMul: 0.25, speedMul: 1.5, damage: Math.ceil(CONFIG.ENEMY_BASE_DAMAGE / 4), shape: 'diamond' },
};

/** Trace a regular polygon (optionally rotated) onto the path — used for the
 *  per-type enemy silhouettes (square / triangle / diamond bodies). */
function shapePath(ctx, cx, cy, r, sides, rot = 0) {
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
 * An enemy walking a path toward the base.
 * Positions are pixel coordinates; enemies move toward each path tile's
 * center at ENEMY_SPEED * type.speedMul * difficulty px/sec.
 */
export class Enemy {
  /**
   * @param {string} typeName  grunt/tank/scout/swarm
   * @param {Array}  pathTiles ordered tiles ending at the base
   * @param {number} hpScale   time-based HP multiplier (spec section 4:
   *                           (1 + 0.25*minutesAlive)^1.5), computed by the
   *                           caller at spawn time
   */
  constructor(typeName, pathTiles, hpScale = 1) {
    this.typeName = typeName;
    this.type = ENEMY_TYPES[typeName];
    this.path = pathTiles; // [{x, y}, ...] — ordered tiles, last one is the base

    const T = CONFIG.TILE_SIZE;
    // Start at the center of the first (spawn) tile
    this.x = this.path[0].x * T + T / 2;
    this.y = this.path[0].y * T + T / 2;
    this.pathIndex = 1; // next tile to walk toward

    this.maxHp = CONFIG.ENEMY_HP * this.type.hpMul * hpScale;
    this.hp = this.maxHp;
    this.reachedBase = false;
    this.slowMul = 1; // reset to 1 each tick; slow towers lower it
    this.flash = 0;   // 1 right after taking damage, decays to 0 (hit flash)
    this.burn = 0;    // 0..1 — set by Pyro towers while burning; lingers/decays after (issue: burn effect)
    // Concussion status: stun timer (ms) + remaining backward slide in px.
    // The slide walks backwards ALONG THE PATH (waypoint by waypoint) — a
    // straight-line push against the heading would shove enemies off the
    // route just around corners.
    this.stun = 0;
    this.knockPx = 0;
    // Venom status (Venom tower): stacks + remaining timer; each stack ticks
    // VENOM_DPS while the timer runs.
    this.venomStacks = 0;
    this.venomTime = 0;
    this.age = 0;     // ms alive; drives the spawn pop-in animation
  }

  /**
   * Credits paid when this enemy dies (spec section 4). Grows SUB-LINEARLY
   * with the time-scaled max HP (issue #1): the exponent dampens the
   * (1 + 0.25·min)^1.5 HP curve, so late-run income falls behind difficulty
   * instead of snowballing it. Derived from maxHp, so enemies restored from
   * a save pay out correctly too.
   */
  get reward() {
    const baseHp = CONFIG.ENEMY_HP * this.type.hpMul;
    const growth = Math.pow(this.maxHp / baseHp, CONFIG.CREDIT_REWARD_EXP);
    return Math.ceil((baseHp / CONFIG.CREDIT_PER_KILL_DIV) * growth);
  }

  /**
   * Move toward the next tile. Returns true when the enemy just reached
   * the base (caller should apply damage and remove it).
   */
  update(dtMs, difficulty) {
    this.age += dtMs;
    this.flash = Math.max(0, this.flash - dtMs / 120); // flash fades over ~120ms
    // Burn lingers ~450ms after leaving a Pyro aura (refreshed to 1 each tick
    // while inside it), so enemies keep glowing briefly once out of range.
    this.burn = Math.max(0, this.burn - dtMs / 450);
    // Venom stacks tick: every stack damages per second while the timer runs
    // ("Venom potency" mastery scales the per-stack dps)
    if (this.venomTime > 0) {
      this.venomTime -= dtMs;
      this.hp -= this.venomStacks * CONFIG.VENOM_DPS * masteryMul('venom', 'venomDps') * (dtMs / 1000);
      if (this.venomTime <= 0) {
        this.venomTime = 0;
        this.venomStacks = 0;
      }
    }
    if (this.pathIndex >= this.path.length) {
      this.reachedBase = true;
      return true;
    }

    // Concussion knockback: slide BACKWARDS ALONG THE PATH toward the
    // previous waypoint, stepping back onto waypoints as they're reached.
    // (A straight line against the heading would push enemies off the route
    // when they're just around a corner.) The spawn tile is the limit; the
    // stun timer pauses afterwards.
    if (this.knockPx > 0) {
      const T = CONFIG.TILE_SIZE;
      let step = Math.min(this.knockPx, CONFIG.KNOCK_SPEED * (dtMs / 1000));
      this.knockPx -= step; // spent gradually across ticks
      while (step > 0) {
        const prev = this.path[Math.max(0, this.pathIndex - 1)];
        const px = prev.x * T + T / 2;
        const py = prev.y * T + T / 2;
        const d = Math.hypot(px - this.x, py - this.y);
        if (d > step) {
          // Slide partway toward the waypoint behind us
          this.x += ((px - this.x) / d) * step;
          this.y += ((py - this.y) / d) * step;
          step = 0;
        } else {
          // Reached that waypoint: stand on it and continue further back
          this.x = px;
          this.y = py;
          step -= d;
          if (this.pathIndex > 1) this.pathIndex--;
          else step = 0; // at the spawn tile — as far back as it goes
        }
      }
      return false;
    }
    // Stunned: hold position — no forward movement while the timer runs
    if (this.stun > 0) {
      this.stun -= dtMs;
      return false;
    }

    const T = CONFIG.TILE_SIZE;
    const target = this.path[this.pathIndex];
    const tx = target.x * T + T / 2;
    const ty = target.y * T + T / 2;

    const dist = Math.hypot(tx - this.x, ty - this.y);
    const step = CONFIG.ENEMY_SPEED * this.type.speedMul * difficulty * this.slowMul * (dtMs / 1000);

    if (step >= dist) {
      // Snap to target and advance
      this.x = tx;
      this.y = ty;
      this.pathIndex++;
      if (this.pathIndex >= this.path.length) {
        this.reachedBase = true;
        return true;
      }
      // Carry leftover movement into the next segment
      const remaining = step - dist;
      const next = this.path[this.pathIndex];
      const nx = next.x * T + T / 2;
      const ny = next.y * T + T / 2;
      const nd = Math.hypot(nx - this.x, ny - this.y) || 1;
      const move = Math.min(remaining, nd);
      this.x += ((nx - this.x) / nd) * move;
      this.y += ((ny - this.y) / nd) * move;
    } else {
      this.x += ((tx - this.x) / dist) * step;
      this.y += ((ty - this.y) / dist) * step;
    }
    return false;
  }

  /** Draw the enemy: per-type body shape + HP bar, pop-in on spawn. Status
   *  tints/rings (white hit flash, icy slow, warm burn, green venom) hug the
   *  body; status PARTICLES (venom bubbles orbiting all around, dizzy stars,
   *  burn embers) draw above the HP bar so the bar never hides them. */
  draw(ctx) {
    const { COLORS: C } = CONFIG;
    const color = C.enemy[this.typeName] || '#cccccc';

    // Body — per-type silhouette (issue #26), popping in over the first
    // 150ms after spawning. Sizes keep the visual weight comparable to the
    // old circle (area-matched within ~±20%).
    const pop = Math.min(1, this.age / 150);
    const r = 3 + 7 * pop;

    // Builds the body's path. The body fill AND every status tint (slow /
    // burn / hit flash) reuse this, so tints never spill outside the
    // silhouette — a round tint over a square tank used to read as a round
    // blob. Status RINGS stay circular on purpose: they are auras around
    // the enemy, not part of its body.
    const bodyPath = () => {
      const shape = this.type.shape || 'circle';
      if (shape === 'square') {
        const h = r * 0.85;
        ctx.beginPath();
        ctx.rect(this.x - h, this.y - h, h * 2, h * 2);
      } else if (shape === 'diamond') {
        shapePath(ctx, this.x, this.y, r * 1.1, 4, 0); // vertices at N/E/S/W
      } else if (shape === 'triangle') {
        // Scout: the triangle's tip points along the current route segment
        const T = CONFIG.TILE_SIZE;
        const nxt = this.path[this.pathIndex];
        const facing = nxt
          ? Math.atan2(nxt.y * T + T / 2 - this.y, nxt.x * T + T / 2 - this.x)
          : 0;
        shapePath(ctx, this.x, this.y, r * 1.3, 3, facing);
      } else {
        ctx.beginPath();
        ctx.arc(this.x, this.y, r, 0, Math.PI * 2);
      }
    };

    ctx.fillStyle = color;
    bodyPath();
    ctx.fill();

    // Slow effect: icy tint clipped to the body shape (stronger the slower)
    // + a pulsing frost ring
    if (this.slowMul < 1) {
      const strength = Math.min(1, (1 - this.slowMul) / 0.5); // 0.5 slow => full tint
      ctx.fillStyle = `rgba(140, 200, 255, ${0.4 * strength})`;
      bodyPath();
      ctx.fill();
      // While burning too, push the frost ring outward: the flame ring owns
      // the base radius band, so this keeps both status effects visible.
      const ringOffset = this.burn > 0 ? 5 : 0;
      const pulse = 0.5 + 0.5 * Math.sin(performance.now() / 400); // gentle pulse, period ≈ 2.5s (2π × 400ms)
      ctx.strokeStyle = `rgba(160, 220, 255, ${0.35 + 0.4 * pulse})`;
      ctx.lineWidth = 1.5;
      ctx.beginPath();
      ctx.arc(this.x, this.y, r + 3 + ringOffset + 2 * pulse, 0, Math.PI * 2);
      ctx.stroke();
    }

    // Venom (Venom tower): green tint strengthening with the stack count.
    // The orbiting bubbles are drawn after the HP bar (below) so they wrap
    // the whole enemy without being hidden.
    if (this.venomStacks > 0) {
      const strength = Math.min(1, 0.35 + this.venomStacks / CONFIG.VENOM_MAX_STACKS);
      ctx.fillStyle = `rgba(122, 216, 74, ${0.35 * strength})`;
      bodyPath();
      ctx.fill();
    }

    // Burn effect (Pyro tower): mirrors the slow tower's icy treatment with
    // fire — warm tint + flickering flame ring. Strength follows this.burn
    // (1 inside the aura, decaying after leaving). Embers are drawn after
    // the HP bar (below) so the bar never hides them.
    if (this.burn > 0) {
      const s = this.burn;
      const t = performance.now();
      // Irregular flicker in ~[0,1] from two detuned sine waves
      const flick = 0.5 + 0.3 * Math.sin(t / 80) + 0.2 * Math.sin(t / 53 + 2.1);
      ctx.fillStyle = `rgba(224, 118, 58, ${0.45 * s})`;
      bodyPath();
      ctx.fill();
      ctx.strokeStyle = `rgba(255, 170, 80, ${(0.35 + 0.4 * flick) * s})`;
      ctx.lineWidth = 1.5;
      ctx.beginPath();
      ctx.arc(this.x, this.y, r + 3 + 2 * flick, 0, Math.PI * 2);
      ctx.stroke();
    }

    // Hit flash: brief white overlay clipped to the body shape
    if (this.flash > 0) {
      ctx.fillStyle = `rgba(255, 255, 255, ${0.55 * this.flash})`;
      bodyPath();
      ctx.fill();
    }

    // HP bar above the enemy
    const barW = 20;
    const barH = 3;
    const frac = Math.max(0, this.hp / this.maxHp);
    ctx.fillStyle = '#0d1420';
    ctx.fillRect(this.x - barW / 2, this.y - 16, barW, barH);
    ctx.fillStyle = frac > 0.5 ? '#5fd068' : frac > 0.25 ? '#d8a24a' : '#d84a4a';
    ctx.fillRect(this.x - barW / 2, this.y - 16, barW * frac, barH);

    // --- Status particles: drawn ABOVE the HP bar so the bar never hides
    // them (venom bubbles, dizzy stars, burn embers). ---

    // Venom bubbles orbit the body all around — one per stack (up to 5) —
    // breathing in and out; the slight vertical squash keeps them clear of
    // the bar even before the draw-order fix.
    if (this.venomStacks > 0) {
      const vt = performance.now();
      const count = Math.min(CONFIG.VENOM_MAX_STACKS, this.venomStacks);
      const orbit = r + 4;
      for (let i = 0; i < count; i++) {
        const a = vt / 700 + (i * Math.PI * 2) / count; // full lap ≈ 4.4s
        const wob = Math.sin(vt / 260 + i * 1.9) * 1.5; // radial breathing
        const bx = this.x + Math.cos(a) * (orbit + wob);
        const by = this.y + Math.sin(a) * (orbit + wob) * 0.85;
        const br = 1.1 + 0.7 * (0.5 + 0.5 * Math.sin(vt / 200 + i * 2.6));
        ctx.globalAlpha = 0.55 + 0.3 * Math.sin(vt / 240 + i * 1.3);
        ctx.fillStyle = '#a4e878';
        ctx.beginPath();
        ctx.arc(bx, by, br, 0, Math.PI * 2);
        ctx.fill();
      }
      ctx.globalAlpha = 1; // don't leak alpha into later draws
    }

    // Stunned (Concussion tower): three dizzy stars circling above the head
    if (this.stun > 0) {
      const st = performance.now();
      ctx.fillStyle = '#ffe08a';
      for (let i = 0; i < 3; i++) {
        const a = st / 220 + (i * Math.PI * 2) / 3;
        const sx = this.x + Math.cos(a) * 7;
        const sy = this.y - r - 7 + Math.sin(a) * 2.5;
        ctx.beginPath();
        ctx.arc(sx, sy, 1.6, 0, Math.PI * 2);
        ctx.fill();
      }
    }

    // Burn embers: rise, wobble sideways, shrink and fade over ~0.9s
    if (this.burn > 0) {
      const t = performance.now();
      for (let i = 0; i < 3; i++) {
        const phase = (t / 900 + i / 3) % 1;
        const ex = this.x + Math.sin(t / 300 + i * 2.4) * 4;
        const ey = this.y - r - 2 - phase * 12;
        ctx.globalAlpha = this.burn * (1 - phase);
        ctx.fillStyle = 'rgba(255, 200, 100, 0.9)';
        ctx.beginPath();
        ctx.arc(ex, ey, 1.4 * (1 - phase) + 0.4, 0, Math.PI * 2);
        ctx.fill();
      }
      ctx.globalAlpha = 1;
    }
  }
}