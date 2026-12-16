# Endless Tower Defense — Game Specification

## 1. Overview

An endless tower defense game that runs in the browser using **Vanilla JavaScript + HTML5 Canvas** (no frameworks, no build step — served from a single static folder).

**Core loop:** enemies spawn on a timer and travel along one of 1–3 procedurally generated routes toward the player's base. The player places towers on free tiles to destroy enemies. Killing enemies earns credits, which are spent on towers and global upgrades. Enemies scale indefinitely (no wave limit). When the base HP reaches 0, the run ends; the player banks meta-credits that buy permanent upgrades, and starts a new run.

## 2. Technology

| Concern | Choice |
|---|---|
| Language | Vanilla JS (ES modules) |
| Rendering | HTML5 `<canvas>`, fixed 60fps via `requestAnimationFrame` |
| State | Plain JS objects; save/restore to `localStorage` |
| Serving | Any static server (e.g. `npx serve` or VS Code Live Server) |
| Assets | Programmatic drawing (shapes/gradients), no external images |
| Audio | Optional: WebAudio-synthesized blips for hits/shots/placements |

Suggested file layout:

```
tower-defense/
  index.html
  css/style.css
  src/
    main.js          # bootstrap, game loop
    config.js        # all tuning constants in one place
    map.js           # procedural map generation
    enemy.js
    tower.js
    projectile.js
    economy.js       # credits, shop, upgrades
    save.js          # serialize/deserialize game + meta state
    ui.js            # HUD, shop panel, menus
```

## 3. Map & Path Generation

- Map: **24×16 grid of 32px tiles** (768×512 canvas). Tiles can be: buildable, path, base, spawn.
- 1–3 spawn points on the left edge (spawn rows kept ≥2 apart so spawns never touch), base at a random tile on the right side. In practice generated maps have 2–3 routes: two compact serpentine routes almost always fit the grid.
- For each route, generate a **serpentine** waypoint path from spawn to base, then rasterize it to path tiles: strictly alternating horizontal and vertical segments, horizontal runs 4–8 tiles long (never past the base column), vertical jumps 2–4 rows. X is monotonically increasing (columns never repeat); rows that come too close are rejected during rasterization. Every H↔V transition is a real corner, so routes average ~8 corners.
- **Corner guarantee:** every route has **at least 4 corners** (direction changes); routes with fewer are rejected and regenerated.
- **Base guarantee:** the base tile is always the LAST tile of every route, appearing exactly once. On the base column a route only slides toward the base row — it can never walk *through* the base and continue.
- **Spacing guarantee:** every path tile keeps at least one free (buildable) 4-neighbor — no two path tiles may touch, so there is always room for a tower next to any path. Exception: inside a 3-tile radius of the base, routes are allowed to converge and share tiles (spec: "except near the base").
- Paths must never overlap or self-intersect outside the convergence zone.
- Validation: re-generate (up to N attempts, base rerolled and spawn rows tried in random order each attempt) if a route is degenerate (too short), loops, violates spacing/base guarantees, or has fewer than 4 corners; keep the best attempt (most routes), fall back to a fixed serpentine (rows 1/7/13, columns 4/9/14/19/23 — 10 corners, spacing-valid by construction) if all attempts fail.
- Every path tile is a "no-build" tile; remaining tiles are buildable.

## 4. Enemies

- Spawned on an interval: **1 enemy every 2 seconds**, interval shrinks slowly with difficulty (min 0.5s).
- Spawned on a random path, walk tile-to-tile toward the base at a speed scaled by difficulty.
- Enemy types (unlock/weight-increase with difficulty):
  - **Grunt** — baseline HP/speed.
  - **Tank** — high HP, slow.
  - **Scout** — low HP, fast.
  - **Swarm** — tiny HP, spawns in bursts.
- HP formula: `hp = baseHp * (1 + 0.25 * minutesAlive)^1.5` (keeps getting stronger, no cap).
- Enemy reaches base → base loses HP equal to enemy's "damage" value; enemy is removed.
- Killing an enemy → award credits: `credits = ceil(enemyHp / 10)`.

## 5. Base

- Base HP: **100** at run start (increaseable via meta upgrades).
- HP shown as a bar + number in the HUD.
- HP 0 → run over: show game-over screen (waves survived / time alive / enemies killed), award meta-credits = `enemiesKilled / 10 + minutesAlive * 5`, then allow restart.

## 6. Towers

Purchaseable tower types (all drawn as distinct canvas shapes):

| Tower | Cost | Behavior | Upgrade stats |
|---|---|---|---|
| Gun | 50 | Single-target, fast fire, low damage | damage, fire rate, range |
| Sniper | 120 | Long range, slow fire, high damage | damage, range |
| Splash | 100 | Area damage around hit point | damage, splash radius |
| Field | 80 | No damage; slows enemies in radius | slow strength, radius |

- Placement: click empty buildable tile → select tower type from shop → place. Towers can't sit on paths.
- Selling: right-click a tower to sell for 60% of invested cost.
- Each tower has **3 upgrade levels**; upgrade cost scales up per level; upgrades apply to the tower's stats live.

## 7. Economy & Upgrades

Two currencies:

**Credits (per-run, earned by kills):**
- Buy towers (cost above), upgrade towers.
- Global upgrades (run-scoped, capped levels):
  - Income: +credits per second (5 levels)
  - Base repair: instantly heal base 25 HP (repeatable purchase)
  - Sell discount / extra starting HP, etc.

**Meta-credits (permanent, saved across runs):**
- Spent in a "Meta Shop" on the game-over/start screen:
  - Start credits +100 per level (5 levels)
  - Base HP +25 per level (5 levels)
  - Tower damage +5% per level (8 levels)
  - Enemy spawn rate −5% per level (capped, so game never becomes trivial)

## 8. Difficulty Scaling

- Difficulty is driven by **time alive**, not a wave counter: `difficulty = 1 + minutesAlive * 0.4`.
- Scales: enemy HP, enemy speed, spawn interval, enemy-type variety.
- Display current "difficulty" or minutes alive in the HUD so the escalation is visible.

## 9. Save / Load

- Auto-save to `localStorage` every 5 seconds and on tab close (`beforeunload`):
  - Full run state: map seed, towers, base HP, credits, difficulty, enemies in flight.
  - Meta state: meta-credits, purchased permanent upgrades.
- On page load: if a run save exists, offer "Continue run" or "Start new run".
- Save format: JSON (versioned, e.g. `saveVersion: 1`, to allow future migration).

## 10. UI

- **HUD (top):** base HP bar, credits, enemies killed, time alive, difficulty.
- **Shop panel (right or bottom):** tower buttons with cost, upgrade button when a tower is selected, global upgrades.
- **Game over screen:** stats + meta-credit award + meta shop + "New run" button.
- **Controls:** click to place/select, `Esc` to cancel placement, `R` to restart (with confirm if a run is active).

## 11. Milestones (build order)

1. **M1 — Skeleton:** canvas, game loop, static hand-made map, render grid + base.
2. **M2 — Paths & enemies:** procedural map gen, enemy spawn + walk + reach base.
3. **M3 — Towers:** tower placement, targeting, projectiles, enemy death, credits.
4. **M4 — Economy:** tower shop, upgrades, sell, global upgrades, base damage.
5. **M5 — Scaling & game over:** difficulty curve, enemy variety, game-over screen, meta-credits.
6. **M6 — Persistence:** save/load run + meta state, continue option.
7. **M7 — Polish:** HUD, sound blips, visuals, balance tuning.

## 12. Open items (defaults chosen; easy to change)

- Grid size 24×16 @ 32px — can be resized in `config.js`.
- Exact costs/HP numbers are starting values, tuned in M7.
- No multiplayer, no leaderboard, no accounts.