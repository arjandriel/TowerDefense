/**
 * Projectiles fly from tower to target at 250 px/sec. On arrival they deal
 * damage — splash projectiles damage every enemy within splashRadius of the
 * impact point. If the target dies or reaches the base mid-flight, the
 * projectile fizzles.
 *
 * Plain objects (created in tower.js); this module holds the movement +
 * impact logic.
 */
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

  // Apply damage
  for (const h of hits) h.enemy.hp -= h.damage;
  for (const s of splashHits) {
    for (const enemy of enemies) {
      if (Math.hypot(enemy.x - s.x, enemy.y - s.y) <= s.radius) {
        enemy.hp -= s.damage;
      }
    }
  }

  return remaining;
}

export function drawProjectiles(ctx, projectiles) {
  ctx.fillStyle = '#ffffff';
  for (const p of projectiles) {
    ctx.beginPath();
    ctx.arc(p.x, p.y, 3, 0, Math.PI * 2);
    ctx.fill();
  }
}