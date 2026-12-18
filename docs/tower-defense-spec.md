# Endless Tower Defense — Game Specification

> **Status: implemented.** Milestones M1–M7 are complete and this document
> reflects the shipped build. Changes from the original design: the Field
> tower was renamed to **Slow** (with legacy-save migration), economy logic
> lives in `main.js`/`meta.js`/`config.js` instead of a separate `economy.js`,
> and audio is implemented (WebAudio blips, no files).

## 1. Overview

An endless tower defense game that runs in the browser using **Vanilla JavaScript + HTML5 Canvas** (no frameworks, no build step — served from a single static folder).

**Core loop:** enemies spawn on a timer and travel along one of 1–3 procedurally generated routes toward the player's base. The player places towers on free tiles to destroy enemies. Killing enemies earns credits, which are spent on towers and global upgrades. Enemies scale indefinitely (no wave limit). When the base HP reaches 0, the run ends; the player banks gems that buy permanent upgrades, and starts a new run.

## 2. Technology

| Concern | Choice |
|---|---|
| Language | Vanilla JS (ES modules) |
| Rendering | HTML5 `<canvas>`, fixed 60 fps ticks via `requestAnimationFrame` (accumulator loop, max 5 ticks per frame, accumulated time dropped after a stall) |
| State | Plain JS objects; save/restore to `localStorage` |
| Serving | Any static server (e.g. `npx serve` or VS Code Live Server); also published via **GitHub Pages** at `arjandriel.github.io/TowerDefense` (issue #15), served straight from the repo |
| Assets | Programmatic drawing (shapes/gradients), no external images |
| Audio | WebAudio-synthesized blips (no files): shoot / hit / kill / leak / place / sell / upgrade / repair / error / meta-buy / game-over. Rapid repeats are throttled per sound; mute toggle (`M`) persisted in `localStorage` |
| Tooling | `tools/balance-sim.mjs` — headless balance simulation; all game modules are DOM-free and importable in Node |

File layout (as built):

```
TowerDefense/
  index.html
  css/style.css
  src/
    main.js          # bootstrap, game loop, input, HUD strip sync
    config.js        # all tuning constants in one place (+ balance provenance notes)
    map.js           # procedural map generation + rendering
    enemy.js         # enemy types, movement, rendering (pop-in / hit flash / frost)
    tower.js         # tower types, upgrades, targeting, rendering (slow wave ping)
    projectile.js    # projectiles, splash damage, expanding splash rings
    meta.js          # permanent meta state + upgrade effects
    save.js          # versioned save/load with validation + legacy migration
    ui.js            # shop sidebar (DOM)
    audio.js         # WebAudio blips + mute (Node-safe no-op outside the browser)
    gameover.js      # game-over overlay + meta shop
    resume.js        # "save found" continue / new-run overlay
  tools/
    balance-sim.mjs  # headless balance sim (two bot policies)
  docs/
    tower-defense-spec.md
```

The originally proposed `economy.js` was not needed: economy logic lives in
`main.js` (shop actions), `meta.js` (meta effects) and `config.js` (numbers).

## 3. Map & Path Generation

- Map: **24×16 grid of 32px tiles** (768×512 canvas). Tiles can be: buildable, path, base, spawn.
- 1–3 spawn points and the base are placed **anywhere on the grid** (issue #27 + follow-up — starts and ends do NOT have to sit on edges): the base gets a 2-tile margin, each spawn is sampled ≥10 tiles (Manhattan) from the base and ≥2 tiles from the other spawns, and every route advances along whichever axis has the larger spawn→base span. In practice generated maps have 2–3 routes.
- For each route, generate a **serpentine** waypoint path from spawn to base, then rasterize it to path tiles: strictly alternating segments along the route's **progress axis** (runs 4–8 tiles, never past the base) and the **cross axis** (jumps 2–4 tiles). The progress-axis coordinate is monotonic toward the base (progress lines never repeat); tiles that come too close are rejected during rasterization. Every progress↔jitter transition is a real corner, so routes average ~8 corners.
- **Hook-around approaches**: when the route reaches the base's progress coordinate with ≥4 tiles of slide left, ~45% of the time it hooks around the base instead of sliding straight in — one tile past the base's progress line, across to a tile short of the base, back onto its line, then in. Paths visibly curl around the base's side (~41–45% of routes hook, per `map-check`).
- **Corner guarantee:** every route has **at least 4 corners** (direction changes); routes with fewer are rejected and regenerated.
- **Base guarantee:** the base tile is always the LAST tile of every route, appearing exactly once. On the base column a route only slides toward the base row — it can never walk *through* the base and continue.
- **Spacing guarantee:** every path tile keeps at least one free (buildable) 4-neighbor — no two path tiles may touch, so there is always room for a tower next to any path. Exception: inside a 3-tile radius of the base, routes are allowed to converge and share tiles (spec: "except near the base").
- Paths must never overlap or self-intersect outside the convergence zone.
- **Minimum route length (issue #35):** every generated route is at least `MIN_PATH_LENGTH` (25) tiles — the Board size upgrade level adds +1 per level to the minimum. The base value came from a 200-map sweep: min 24–26 yields ~2 routes/map on average (2.04 at 24, 1.98 at 26), while the issue's suggested 35 collapsed it to 1.13. The +1-per-level bonus likewise replaced a suggested +3: measurement over 4000 `buildRoute` calls per level showed +3 collapses generation on big boards (0.4% success at level 5, 0.03% at level 10 — long routes need dense lateral weaving that self-intersects) and would push the max-level minimum past the 54-tile fallback map, while +1 stays healthy and rule-compliant. Both knobs live in `config.js`.
- Validation: re-generate (up to N attempts, base rerolled and spawns resampled each attempt) if a route is degenerate (too short), loops, violates spacing/base guarantees, or has fewer than 4 corners; keep the best attempt (most routes); fall back to a fixed horizontal serpentine (rows 1/7/13, columns 4/9/14/19/23 — 10 corners, spacing-valid by construction) if all attempts fail. `node tools/map-check.mjs` verifies all of these invariants over hundreds of generated maps.
- Every path tile is a "no-build" tile; remaining tiles are buildable.
- Rendering: dark background; buildable tiles in a subtle **checkerboard** (two shades) so free tiles read clearly; brown path tiles; red spawn tiles; the base is drawn as a **shaped keep** — a flat-top octagon with an inner ring (issue #36) — whose fill shifts **green → amber → red** with the base's remaining HP (issue #31); faint 1px grid lines (every stroke site sets its own `lineWidth` — canvas context state leaks between frames otherwise).

## 4. Enemies

- The first enemy spawns after a **10-second setup delay** (`SPAWN_START_DELAY_MS`, issue #21) so the player can place opening towers; the HUD shows a `first enemy in Ns` countdown until the first spawn. After that: spawned on an interval: `spawnInterval = max(0.5 s, 2 s / difficulty)`, further stretched by the meta spawn-rate upgrade (`× (1/0.95)^level`).
- Spawned on a uniformly random path, walk tile-to-tile toward the base at `40 px/s × typeSpeedMul × difficulty × slowMul`.
- Enemy types — per-type multipliers of the baseline (HP 20, speed 40 px/s, damage 5); unlock and gain weight as difficulty rises:

  | Type | HP × | Speed × | Damage | Unlock (difficulty ≈ min alive) | Spawn weight |
  |---|---|---|---|---|---|
  | Grunt | 1.0 | 1.0 | 5 | always | 3 |
  | Tank | 4.0 | 0.5 | 10 | 1.5 (≈1.25 min) | 1 |
  | Scout | 0.5 | 2.0 | 3 | 2.0 (≈2.5 min) | 2 |
  | Swarm | 0.25 | 1.5 | 2 | 2.5 (≈3.75 min) | 1.5 |

  Type is picked weighted-random among unlocked types; **swarm arrives in bursts of 4**.
- HP formula (computed at spawn time): `hp = 20 × typeHpMul × (1 + 0.25 × minutesAlive)^1.5` (keeps getting stronger, no cap).
- Enemy reaches base → base loses HP equal to the enemy's damage value; enemy is removed.
- Killing an enemy → award credits: `credits = ceil(baseHp / 10 × (maxHp / baseHp)^0.5)` where `baseHp = 20 × typeHpMul`. The growth exponent (0.5) is **sub-linear** in the time-scaled HP curve, so kills pay out more over time but income falls behind difficulty instead of snowballing it (issue #1; exponent 1.0 would restore the old `ceil(maxHp / 10)` behaviour).
- Visual feedback: per-type body shapes (issue #26) — Grunt: circle, Tank: square, Scout: triangle whose tip points along its current route segment, Swarm: diamond; pop-in over the first 150 ms after spawn; brief white hit flash (~120 ms fade) after taking damage; while a slow tower is acting on it, an **icy tint** (strength scales with the slow amount) plus a **pulsing frost ring**; while a Pyro tower is burning it, a **warm orange tint**, a **flickering flame ring** and **rising embers** — the glow lingers ~0.45 s after the enemy leaves the aura; venom poison adds a **green tint that strengthens with the stack count** plus **rising bubbles**; a Concussion shockwave leaves **dizzy stars circling above the head** while the enemy is stunned (it stops moving, and gets slid backwards **along the path** during the knockback — waypoint by waypoint, never off the route).

## 5. Base

- Base HP: **100** at run start (+25 per meta upgrade level, max 5 levels → 225).
- HP shown as a bar + number at the bottom-left of the canvas; the bar shifts green → amber → red as HP drops — and the base tile on the map, an octagon "keep" (issue #36), shifts color the same way (issue #31).
- HP 0 → run over: game-over screen shows time survived / enemies killed / enemies leaked; award gems = `floor(enemiesKilled / 10 + difficultyMinutes × 3)`, where `difficultyMinutes = M + 0.2·M²` is the time-integral of difficulty (`M` = minutes alive) — time is weighted by difficulty, so surviving hard minutes pays more than easy ones (issue #3). Personal bests (longest run, most kills) are updated at game over and the screen shows **NEW RECORD** (green) or the current best run (issue #13). The award is banked to the save immediately (the dead run is dropped), then the gem shop and "New run" button are shown.

## 6. Towers

Purchaseable tower types (drawn as distinct canvas shapes; number keys map onto the visible towers, up to 8):

| Tower | Cost | Behavior |
|---|---|---|
| Gun | 50 | Single-target, fast fire, low damage |
| Sniper | 120 | Long range, slow fire, high damage |
| Splash | 100 | Area damage around hit point, with an expanding splash-ring visual |
| Slow | 80 | No damage; slows enemies in radius; emits a pulsing **wave ring** (icy-blue ping expanding to its full radius, repeating) so its area of effect is visible even when the tower isn't selected |
| Pyro | 150 | Burn aura (issue #14): continuous 12 dps to **every** enemy in radius, no projectiles; hot-orange pulse ring shows the aura, and burning enemies get the flame treatment (tint + flickering ring + embers, see section 4); unlocked once via the "Pyro tower" meta upgrade (250 mc) |
| Tesla | 150 | Chain lightning: 12 dmg at 1/s, range ~3 tiles; on impact the bolt **arcs to the nearest not-already-zapped enemy within 90px for 70% damage per jump, up to 3 targets**; jagged flickering arc visuals |
| Concussion | 175 | Hard control: every 3s a shockwave **stuns enemies 0.75s and knocks them back ~1 tile along the path** (waypoint by waypoint — never off the route near corners; no damage); only pulses when something is in range; expanding white shockwave visual |
| Venom | 140 | 4 dmg at 0.8/s, range ~3.5 tiles; hits stack **poison: up to 5 stacks × 4 dps for 3s** (timer refreshes per hit) — damage-per-second ticks live in enemy.js, so poison keeps ticking after the enemy leaves range |

> The Slow tower was called **Field** in early milestones. Saves written
> before the rename are migrated on load (`normalizeTypeName()` maps
> `field` → `slow`); the save format version was not bumped.

- **Upgrade scaling** (levels 1–3), applied live: damage ×(1 + 0.25·(lvl−1)), fire rate ×(1 + 0.2·(lvl−1)), range ×(1 + 0.1·(lvl−1)), splash radius ×(1 + 0.25·(lvl−1)); slow strength drops 0.1 per level (0.5 → 0.4 → 0.3, floor 0.25), slow radius ×(1 + 0.1·(lvl−1)).
- **Upgrade cost:** `round(cost × 0.6 × currentLevel)` (Gun: 30 cr, then 60 cr). Max level 3.
- **Placement:** select a type (shop button or keys 1–4) → click an empty buildable tile. While a type is selected, hovering the map shows a **ghost preview**: the tower drawn semi-transparent on the hovered tile plus the range ring it would cover (issue #5) — white/normal when the tile is buildable and affordable, a red tile wash + red ring otherwise; the sidebar panel shows the type's cost and stats before you build (issue #32). The placed tower is **auto-selected**, so the upgrade/sell panel and its range ring appear immediately. Towers can't sit on paths.
- **Selling:** right-click a tower (or use the panel's Sell button) for 60% of invested cost (base cost + all upgrade costs paid so far).
- **Shapes:** every type has its own silhouette — Gun: square base, Sniper: diamond, Splash: hexagon with a lighter center dome, Slow: circle with an inner core, Pyro: upward triangle with a hot core, Tesla: pentagon with a bright core, Concussion: five-point star with a hub, Venom: droplet with a bright core. Shooter barrels rotate toward the tower's current target (visual only; the aim angle defaults to "up" after a save/load).
- **Targeting:** shooters pick the enemy with the highest `pathIndex` in range — i.e. the one closest to the base — and fire projectiles at 250 px/s (Tesla bolts fly at 400 px/s and chain on impact). Slow, Pyro and Concussion instead affect everything inside their radius each tick / per pulse (no projectiles). Each shooter's projectile is visually distinct: the gun fires amber tracers with a short fading trail, the sniper a long thin blue streak with a bright head, the splash a purple orb with a pulsing glow, Tesla a shimmering pale-blue spark that leaves jagged arcs between chained enemies, venom a wobbling green blob. Bullet size scales with the firing tower's level (×1.0 / ×1.25 / ×1.5 at levels 1–3).

## 7. Economy & Upgrades

Two currencies:

**Credits (per-run, earned by kills and income upgrades):**
- Start with **200** credits (+100 per meta Start-credits level, stacking).
- Buy towers (costs above), upgrade towers (3 levels each).
- Global upgrades (run-scoped):
  - **Income:** +0.5 credits/s per level, max 5 levels (+2.5/s); level N costs 50 × N credits.
  - **Base repair:** +25 HP for 30 credits (repeatable; disabled at full HP).

**Gems (permanent, saved across runs):**
- Earned at game over (section 5); spent in the gem shop on the game-over screen.
- While a run is active, the shop sidebar shows a live projection of the award — `floor(kills / 10 + (M + 0.2·M²) × 3)` with `M` = minutes alive (section 5) — as "This run: +N gems earned".
- Level N of any upgrade costs 50 × N gems (the Pyro unlock is a one-time 250):

  | Upgrade | Effect per level | Max levels |
  |---|---|---|
  | Start credits | +100 starting credits | 5 |
  | Base HP | +25 base HP | 5 |
  | Tower damage | +5% damage (all towers, including the Pyro burn) | 8 |
  | Enemy spawn rate | spawn interval × 1/0.95 (≈ −5% spawn rate, compounding) | 5 |
  | Gun training | +10% gun fire rate | 5 |
  | Sniper optics | +10% sniper range | 5 |
  | Splash payload | +15% splash AoE radius | 5 |
  | Frost focus | +10% slow radius | 5 |
  | Tesla chaining | +1 chain target (flat; 3 → 8 at max) | 5 |
  | Stun focus | +10% Concussion stun duration | 5 |
  | Venom potency | +10% venom dps per stack | 5 |
  | Board size | +1 tile board width & height per level (grid grows 24×16 → 34×26; also +1 minimum route length — see section 3) | 10 |
  | Pyro tower | Unlocks the Pyro burn tower (issue #14) | 1 |

  The per-tower mastery upgrades (issue #14) stack on top of the tower's own upgrade-level scaling in `Tower.effectiveStats()` — multiplicative (`masteryMul`) for stat bonuses, or flat/additive (`masteryAdd`, `flat: true` entries) for whole-unit counts like Tesla chain targets. Unlocks mark a tower type as available in the shop and on the number keys.

## 8. Difficulty Scaling

- Difficulty is driven by **time alive**, not a wave counter: `difficulty = 1 + minutesAlive × 0.4`.
- Scales: enemy HP (`(1 + 0.25·min)^1.5`), enemy speed (linear in difficulty), spawn interval (`max(0.5 s, 2 s / difficulty)`), enemy-type variety (unlocks at 1.5 / 2.0 / 2.5).
- Current difficulty, time alive, kills/leaks and income are shown in the HUD strip so the escalation is visible.
- Balance is verified headlessly with `node tools/balance-sim.mjs`: a greedy gun-spam policy survives a median of ~6.4 min (p10 ~3.7, p90 ~6.7), a human-like upgrader ~5 min; no simulated run survives past 8 min. Kill rewards are sub-linear in enemy strength (section 4) so the economy can't outpace difficulty (issue #1). First leaks land around 3.5–5 min, driven by scout speed. Re-run the sim after any change to `config.js`.

## 9. Save / Load

- One versioned JSON blob under the `tower-defense-save` key (`saveVersion: 1`, plus a `savedAt` timestamp):
  - **Meta state:** gems + purchased upgrade levels + personal bests (`records.bestTime`/`bestKills`; absent in old saves → treated as 0).
  - **Run state** (`null` when the run is over): map (spawns/base/paths), towers (type/tile/level), enemies in flight (type/route/position/HP), credits, income level, base HP + max, spawn/kill counters, spawn timer, time alive. Projectiles are **not** saved (transient — towers simply re-fire after a load).
- Auto-save every 5 seconds while a run is active, and on `beforeunload` (both skipped while the game is over or the resume overlay is pending). Meta state is banked immediately at game over and after every meta purchase. The shop sidebar's **Clear save data** button (issue #23) performs a full factory reset: confirmation prompt, then meta state reset (`resetMeta()`), save removal and a fresh run (which immediately persists the clean state).
- On page load: meta is restored first; if a run exists, a "Save found" overlay offers **Continue run** or **Start new run**. While the overlay is up the game is fully paused (no updates, no autosave).
- Validation on load: the version must match; map invariants are re-checked (all paths end at the base, tiles in bounds, enemy routes exist, tower types known — legacy `field` names normalize to `slow`). A corrupt or invalid save is cleared and the game starts fresh. If `localStorage` is unavailable (private mode etc.), the game degrades gracefully to a no-save session.

## 10. UI

- **HUD strip (DOM, directly above the canvas — issue #10):** `mm:ss · diff ×N.NN · kills · leaks · alive · income +N/s`, plus a `first enemy in Ns` countdown during the setup delay (issue #21). It used to be painted onto the top 24 px of the canvas, which covered the top grid row; it now lives in its own styled strip so the full grid is always visible. While the live run beats the previous best time, the clock turns green and a `★ record` marker appears (issue #13).
- **Base HP bar** bottom-left of the canvas with a numeric readout; a placement hint line sits just above it.
- **Shop sidebar (right):** credits, gem balance, a live "This run: +N gems earned" projection of the game-over award, and the personal best run line (time · kills, issue #13); tower buttons with costs (number keys map onto the visible towers, up to 8; locked types like Pyro stay hidden until unlocked, issue #14) — unaffordable costs render red and the button disables, but the *selected* type's button always stays clickable so a selection can be clicked away even after credits run short; selected-tower panel (live stats, Upgrade/Sell with costs) which doubles as a **placing info panel**: while a type is selected it shows that tower's cost and level-1 stats (issue #32); global upgrades (Income, Repair); New map (`R`), Sound (`M`) and **Clear save data** (confirm + full factory reset, issue #23) buttons; controls hint.
- **Kill floaters:** "+N cr" text drifts up and fades out (~0.9 s) on every kill.
- **Placement preview:** while a tower type is selected, the hovered tile shows a semi-transparent ghost of the tower with its range ring (red when the tile isn't buildable/affordable).
- **Hover info (issue #38):** with no type selected, the cursor reveals what it's over — hovering an **enemy** shows a tooltip beside it (name, current/max HP colored by the HP-bar convention, effective speed `typeSpeedMul × difficulty` so difficulty scaling is visible live, base damage); hovering a placed **tower** shows the same stat lines as the sidebar panel (name + level, damage, fire rate, range, special). Tooltips follow moving enemies, flip near the right edge, and hide while placing or after game over.
- **Game over screen:** stats + personal-best line (green **NEW RECORD** with the previous best, or the current best run) + gem award + gem shop (every upgrade button and the balance label carries a tiny inline SVG icon — gem, shield, arrow, hourglass, bullet, crosshair, burst, snowflake, flame — issue #29) + "New run" button.
- **Resume screen:** saved-run summary (time/kills/credits/routes) + "Continue run" / "Start new run".
- **Controls:** number keys select/toggle tower type (covering the visible towers, up to 8 — Pyro's key appears only once it's unlocked), click a free tile to place, click a tower to select it (range ring + shop panel; toggles off on second click), right-click a tower to sell, `Esc` cancels placement and selection, `M` toggles sound (persisted across sessions), `R` restarts (asks for confirmation if a run is active and older than 1 s).

## 11. Milestones (build order) — all complete

1. **M1 — Skeleton:** ✅ canvas, game loop, map rendering, grid + base.
2. **M2 — Paths & enemies:** ✅ procedural map gen, enemy spawn + walk + reach base.
3. **M3 — Towers:** ✅ tower placement, targeting, projectiles, enemy death, credits.
4. **M4 — Economy:** ✅ tower shop, upgrades, sell, global upgrades, base damage.
5. **M5 — Scaling & game over:** ✅ difficulty curve, enemy variety, game-over screen, gems (then called meta-credits).
6. **M6 — Persistence:** ✅ save/load run + meta state, continue option.
7. **M7 — Polish:** ✅ WebAudio blips + mute, HUD strip, kill floaters, hit flash, splash rings, balance sim tool.

Post-M7 polish (bundled into the shipped build): Field→Slow rename with legacy-save migration, frost animation on slowed enemies, slow-tower AoE wave ping, auto-select on placement, per-type projectile visuals (gun tracer / sniper streak / splash orb), and a canvas `lineWidth` leak fix that had been thickening grid lines, tower outlines and range circles.

## 12. Notes & defaults

- Base grid 24×16 @ 32px (`BASE_GRID_W/H` in `config.js`); the **Board size** meta upgrade grows the runtime grid (+1 tile per dimension per level, issue #35) — `CONFIG.GRID_W/H` are runtime values synced by `meta.applyBoardSize()`, and the canvas resizes with them.
- All numbers in this spec are the **shipped defaults**, tuned and verified with `tools/balance-sim.mjs` (M7). `config.js` carries the balance-provenance notes; re-run the sim after any tuning change.
- No multiplayer, no leaderboard, no accounts.