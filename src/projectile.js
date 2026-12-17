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
import { CONFIG } from './config.js';
import { play } from './audio.js';

// Transient visual effects (splash rings, tesla arcs), module-scoped so they
// don't need to be saved with the game. DECAY is in ticks (1 tick = 1/60 s).
const effects = [];
const RING_TICKS = 21; // ring lives ~0.35s
const ARC_TICKS = 8;   // tesla arc lives ~0.13s

export function updateProjectiles(projectiles, enemies) {
  const hits = []; // enemies damaged this tick
  const splashHits = []; // {point, radius} area impacts
  const spawned = []; // chained bolts born this tick (tesla)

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
      if (p.kind === 'venom') {
        // Poison stacks (damage-per-second ticks live in enemy.js)
        p.target.venomStacks = Math.min(CONFIG.VENOM_MAX_STACKS, (p.target.venomStacks || 0) + 1);
        p.target.venomTime = CONFIG.VENOM_DURATION_MS;
      }
      if (p.kind === 'tesla' && (p.chains || 0) > 0) {
        // Chain the bolt to the nearest not-already-zapped enemy within
        // chainRadius, with per-jump damage falloff.
        const zap = new Set(p.hit || []);
        zap.add(p.target);
        let next = null;
        let bestD = p.chainRadius || 90;
        for (const e of enemies) {
          if (e.hp <= 0 || e.reachedBase || zap.has(e)) continue;
          const d = Math.hypot(e.x - p.target.x, e.y - p.target.y);
          if (d <= bestD) {
            bestD = d;
            next = e;
          }
        }
        if (next) {
          effects.push({ arc: { x0: p.target.x, y0: p.target.y, x1: next.x, y1: next.y }, age: 0 });
          spawned.push({
            x: p.target.x,
            y: p.target.y,
            target: next,
            damage: Math.max(1, Math.round(p.damage * (p.chainFalloff || 0.7))),
            speed: 400, // px/sec — bolts fly faster than shots
            kind: 'tesla',
            chains: p.chains - 1,
            hit: [...(p.hit || []), p.target],
            chainRadius: p.chainRadius,
            chainFalloff: p.chainFalloff,
            level: p.level,
          });
        }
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

  // Age effects (splash rings, tesla arcs); drop finished ones
  for (const e of effects) e.age++;
  for (let i = effects.length - 1; i >= 0; i--) {
    const life = effects[i].arc ? ARC_TICKS : RING_TICKS;
    if (effects[i].age >= life) effects.splice(i, 1);
  }

  return remaining.concat(spawned);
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
    } else if (p.kind === 'tesla') {
      // Pale-blue spark with a fast shimmer — the bolt before it arcs
      const pulse = 0.7 + 0.3 * Math.sin(now / 90);
      ctx.fillStyle = `rgba(207, 232, 255, ${0.35 * pulse})`;
      ctx.beginPath();
      ctx.arc(p.x, p.y, 6 * s, 0, Math.PI * 2);
      ctx.fill();
      ctx.fillStyle = '#eaf6fd';
      ctx.beginPath();
      ctx.arc(p.x, p.y, 2.5 * s, 0, Math.PI * 2);
      ctx.fill();
    } else if (p.kind === 'venom') {
      // Wobbling green blob with a soft glow
      const wob = 1 + 0.15 * Math.sin(now / 120);
      ctx.fillStyle = 'rgba(122, 216, 74, 0.3)';
      ctx.beginPath();
      ctx.arc(p.x, p.y, 6.5 * s * wob, 0, Math.PI * 2);
      ctx.fill();
      ctx.fillStyle = '#7ad84a';
      ctx.beginPath();
      ctx.arc(p.x, p.y, 3.5 * s, 0, Math.PI * 2);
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

  // Splash rings: expand outward while fading. Tesla arcs: jagged, flickering
  // lightning between the chained enemies.
  for (const e of effects) {
    if (e.arc) {
      const t = e.age / ARC_TICKS;
      const { x0, y0, x1, y1 } = e.arc;
      const nx = -(y1 - y0);
      const ny = x1 - x0;
      const nl = Math.hypot(nx, ny) || 1;
      ctx.strokeStyle = `rgba(207, 232, 255, ${0.9 * (1 - t)})`;
      ctx.lineWidth = 1.5; // explicit: canvas state leaks between frames
      ctx.beginPath();
      ctx.moveTo(x0, y0);
      const segs = 7;
      for (let i = 1; i < segs; i++) {
        const f = i / segs;
        const jitter = Math.sin(e.age * 1.7 + i * 2.9) * 5 * Math.sin(f * Math.PI);
        ctx.lineTo(
          x0 + (x1 - x0) * f + (nx / nl) * jitter,
          y0 + (y1 - y0) * f + (ny / nl) * jitter,
        );
      }
      ctx.lineTo(x1, y1);
      ctx.stroke();
      continue;
    }
    const t = e.age / RING_TICKS;
    const r = e.radius * (0.35 + 0.65 * t);
    ctx.strokeStyle = `rgba(140, 200, 255, ${0.7 * (1 - t)})`;
    ctx.lineWidth = 2;
    ctx.beginPath();
    ctx.arc(e.x, e.y, r, 0, Math.PI * 2);
    ctx.stroke();
  }
}