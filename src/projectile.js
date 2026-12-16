/**
 * Projectiles fly from tower to target at 250 px/sec. On arrival they deal
 * damage — splash projectiles damage every enemy within splashRadius of the
 * impact point. If the target dies or reaches the base mid-flight, the
 * projectile fizzles.
 *
 * Plain objects (created in tower.js); this module holds the movement +
 * impact logic. Impacts also flag a short white "hit flash" on the damaged
 * enemies (decayed in enemy.js), spawn an expanding splash ring (M7 visual
 * polish), and play a throttled hit blip.
 *
 * Each shooter type flies its own projectile visual (tower.js tags every
 * projectile with `kind`): the gun fires amber tracers with a short trail,
 * the sniper a long thin blue streak, the splash a glowing purple orb.
 * Bullets also grow with the firing tower's upgrade level.
 */
import { play } from './audio.js';

// Transient visual effects (splash rings), module-scoped so they don't need
// to be saved with the game. DECAY is in ticks (1 tick = 1/60 s).
const effects = [];
const RING_TICKS = 21; // ring lives ~0.35s

export function updateProjectiles(projectiles, enemies) {
  const hits = []; // enemies damaged this tick
  const splashHits = []; // {point, radius} area impacts

  const remaining = [];
  for (const p of projectiles) {
    // Target gone (killed or reached base) => projectile fizzles
    if (p.target.hp <= 0 || p.target.reachedBase) continue;

    const dx = p.target.x - p.x;
    const dy = p.target.y - p.y;
    const dist = Math.hypot(dx, dy);
    const step = p.speed / 60; // per tick at 60fps

    if (step >= dist) {
      // Impact
      if (p.splashRadius > 0) {
        splashHits.push({ x: p.target.x, y: p.target.y, radius: p.splashRadius, damage: p.damage });
      } else {
        hits.push({ enemy: p.target, damage: p.damage });
      }
      continue; // projectile consumed
    }

    p.x += (dx / dist) * step;
    p.y += (dy / dist) * step;
    remaining.push(p);
  }

  // Apply damage (and flag hit flashes for the render pass)
  let impacted = 0;
  for (const h of hits) {
    h.enemy.hp -= h.damage;
    h.enemy.flash = 1;
    impacted++;
  }
  for (const s of splashHits) {
    // Expanding splash ring for the visual pass
    effects.push({ x: s.x, y: s.y, radius: s.radius, age: 0 });
    for (const enemy of enemies) {
      if (Math.hypot(enemy.x - s.x, enemy.y - s.y) <= s.radius) {
        enemy.hp -= s.damage;
        enemy.flash = 1;
        impacted++;
      }
    }
  }
  if (impacted > 0) play('hit'); // throttled inside audio.js

  // Age splash rings; drop finished ones
  for (const e of effects) e.age++;
  for (let i = effects.length - 1; i >= 0; i--) {
    if (effects[i].age >= RING_TICKS) effects.splice(i, 1);
  }

  return remaining;
}

export function drawProjectiles(ctx, projectiles) {
  const now = performance.now();
  for (const p of projectiles) {
    // Direction of travel, toward the (still-alive) target
    const dx = p.target.x - p.x;
    const dy = p.target.y - p.y;
    const dist = Math.hypot(dx, dy) || 1;
    const ux = dx / dist;
    const uy = dy / dist;

    // Bullet size grows with the firing tower's level, mirroring the
    // 0.25-per-level upgrade curve used for damage / splash radius
    const s = 1 + 0.25 * ((p.level || 1) - 1);

    if (p.kind === 'sniper') {
      // Long thin streak with a bright head — reads as a precision shot
      const len = 18 * s;
      const g = ctx.createLinearGradient(p.x - ux * len, p.y - uy * len, p.x, p.y);
      g.addColorStop(0, 'rgba(74, 166, 216, 0)');
      g.addColorStop(1, 'rgba(168, 224, 252, 0.9)');
      ctx.strokeStyle = g;
      ctx.lineWidth = 1 * s; // explicit: canvas state leaks between frames
      ctx.beginPath();
      ctx.moveTo(p.x - ux * len, p.y - uy * len);
      ctx.lineTo(p.x, p.y);
      ctx.stroke();
      ctx.fillStyle = '#eaf6fd';
      ctx.beginPath();
      ctx.arc(p.x, p.y, 2 * s, 0, Math.PI * 2);
      ctx.fill();
    } else if (p.kind === 'splash') {
      // Purple orb with a soft pulsing glow — reads as a lobbed bomb
      const pulse = 0.7 + 0.3 * Math.sin(now / 160);
      ctx.fillStyle = `rgba(143, 74, 158, ${0.3 * pulse})`;
      ctx.beginPath();
      ctx.arc(p.x, p.y, 7 * s, 0, Math.PI * 2);
      ctx.fill();
      ctx.fillStyle = '#c075d8';
      ctx.beginPath();
      ctx.arc(p.x, p.y, 4 * s, 0, Math.PI * 2);
      ctx.fill();
    } else {
      // Gun: fast amber tracer with a short fading trail
      const len = 10 * s;
      const g = ctx.createLinearGradient(p.x - ux * len, p.y - uy * len, p.x, p.y);
      g.addColorStop(0, 'rgba(216, 162, 74, 0)');
      g.addColorStop(1, 'rgba(244, 213, 140, 0.9)');
      ctx.strokeStyle = g;
      ctx.lineWidth = 2 * s;
      ctx.beginPath();
      ctx.moveTo(p.x - ux * len, p.y - uy * len);
      ctx.lineTo(p.x, p.y);
      ctx.stroke();
      ctx.fillStyle = '#ffdf9e';
      ctx.beginPath();
      ctx.arc(p.x, p.y, 2.5 * s, 0, Math.PI * 2);
      ctx.fill();
    }
  }

  // Splash rings: expand outward while fading
  for (const e of effects) {
    const t = e.age / RING_TICKS;
    const r = e.radius * (0.35 + 0.65 * t);
    ctx.strokeStyle = `rgba(140, 200, 255, ${0.7 * (1 - t)})`;
    ctx.lineWidth = 2;
    ctx.beginPath();
    ctx.arc(e.x, e.y, r, 0, Math.PI * 2);
    ctx.stroke();
  }
}