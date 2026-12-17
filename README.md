# Endless Tower Defense

[![License: MIT](https://img.shields.io/badge/License-MIT-yellow.svg)](LICENSE)

An endless tower defense game that runs in the browser using **Vanilla JavaScript + HTML5 Canvas** — no frameworks, no build step, no external assets. Everything is drawn programmatically and audio is synthesized with WebAudio.

Enemies spawn on a timer and walk one of 1–3 procedurally generated serpentine routes toward your base. Kill them to earn credits, spend credits on towers and upgrades, and survive as long as you can — difficulty scales with time alive and never caps. When the base hits 0 HP the run ends and you bank **gems** that buy permanent upgrades for future runs.

## Running it

**Play it directly in your browser:** [arjandriel.github.io/TowerDefense](https://arjandriel.github.io/TowerDefense/) — the repo is published via GitHub Pages, no setup needed (issue #15).

Or run it locally — there is nothing to build; serve the folder with any static server and open `index.html`:

```sh
npx serve .
# or
python -m http.server 8765
```

(Opening `index.html` via `file://` won't work — the game uses ES modules, which need to be served over HTTP. GitHub Pages provides exactly that, straight from the repo.)

## Controls

| Input | Action |
|---|---|
| `1`–`8` | Select tower type (Gun / Sniper / Splash / Slow / Pyro* / Tesla / Concussion / Venom — *Pyro once unlocked; keys cover the visible towers) |
| Hover map while placing | Ghost preview of the tower + its range on the hovered tile (red when not placeable) |
| Hover an enemy | Info tooltip: name, current/max HP, effective speed (scales with difficulty) and damage |
| Hover a tower | Stats tooltip: name + level, damage, fire rate, range and its special (splash/slow/burn) |
| Click free tile | Place the selected tower (it's auto-selected for upgrade/sell) |
| Click a tower | Select it — shows stats + range ring; second click deselects |
| Right-click a tower | Sell it (60% refund) |
| `Esc` | Cancel placement / selection |
| `M` | Toggle sound (persisted) |
| `R` | New map (asks for confirmation if a run is active) |

## Towers

| Tower | Cost | Damage | Fire rate | Range | Notes |
|---|---|---|---|---|---|
| Gun | 50 | 8 | 2/s | ~3 tiles | Fast amber tracers |
| Sniper | 120 | 30 | 0.5/s | ~7 tiles | Long blue streak, precision shots |
| Splash | 100 | 12 | 1/s | ~3.5 tiles | Purple orb, 50px splash radius on impact |
| Slow | 80 | — | — | ~2.5 tiles | Slows enemies 50% in an aura (pulsing wave ring) |
| Pyro | 150 | 12/s burn | — | ~2.2 tiles | Burns **every** enemy in an aura (burning enemies glow orange with a flickering flame ring + rising embers); unlocked with meta-credits |
| Tesla | 150 | 12 | 1/s | ~3 tiles | Lightning **chains to 3 targets**, −30% damage per jump; jagged arcs between enemies |
| Concussion | 175 | — | pulse /3s | ~2.5 tiles | Shockwave **stuns 0.75s + knocks back 1 tile** (no damage); only pulses when enemies are in range |
| Venom | 140 | 4 | 0.8/s | ~3.5 tiles | Blobs stack poison: up to **5 stacks × 4 dps for 3s** (refreshes on hit) — melts tanks, keeps ticking after they leave range |

Towers upgrade to level 3: each level adds +25% damage, +20% fire rate and +10% range (splash radius +25%, slow aura strengthens). Bullet size grows with the firing tower's level. Each type has its own silhouette — Gun: square turret, Sniper: diamond, Splash: hexagon, Slow: circular pad, Pyro: triangle, Tesla: pentagon, Concussion: star, Venom: droplet — and shooter barrels rotate to track their current target. While a type is selected for placement, the shop sidebar shows its cost and stats before you build.

## Enemies

| Type | Shape | HP | Speed | Unlocks at difficulty |
|---|---|---|---|---|
| Grunt | circle | 1× | 1× | always |
| Tank | square | 4× | 0.5× | 1.5 |
| Scout | triangle (points along its route) | 0.5× | 2× | 2.0 |
| Swarm | diamond | 0.25× | 1.5× | 2.5 |

Difficulty = `1 + minutesAlive × 0.4`, and it scales enemy HP (`(1 + 0.25·min)^1.5`), speed, spawn rate (floor 0.5s) and type variety — forever. The first enemy of a run arrives after a **10-second setup delay** (issue #21) — the HUD counts down until first contact, so you can place your opening towers.

## Economy

- **Kills** earn credits (shown as floating "+N cr" texts). Rewards grow *sub-linearly* with time-scaled enemy HP (`ceil(baseHp / 10 × (maxHp/baseHp)^0.5)`), so late-run income falls behind difficulty instead of snowballing it.
- **Global upgrades** (per run): Income (+0.5 cr/s per level, max 5, level N costs 50×N) and Base repair (+25 HP for 30 credits).
- **Gems** are awarded at game over: `floor(kills / 10 + (M + 0.2·M²) × 3)` with `M` = minutes alive. The time part is **difficulty-weighted** (difficulty = 1 + 0.4·M), so minutes survived at high difficulty pay more — long, hard runs are rewarded disproportionately. The shop sidebar shows a live projection of what the current run is worth so far.
- **Personal bests** (longest run, most kills) are recorded at game over and persisted: the sidebar shows your best run, and while a live run beats the previous best time, the HUD clock turns **green with a ★ record marker**.
- **Meta upgrades** (permanent, cost 50×N gems per level; the Pyro unlock is a one-time 250):

| Upgrade | Effect per level | Max |
|---|---|---|
| Start credits | +100 starting credits | 5 |
| Base HP | +25 base HP | 5 |
| Tower damage | +5% damage (all towers) | 8 |
| Spawn rate | ≈ −5% spawn rate (compounding) | 5 |
| Gun training | +10% gun fire rate | 5 |
| Sniper optics | +10% sniper range | 5 |
| Splash payload | +15% splash AoE radius | 5 |
| Frost focus | +10% slow radius | 5 |
| Tesla chaining | +1 chain target (3 → 8) | 5 |
| Stun focus | +10% Concussion stun duration | 5 |
| Venom potency | +10% venom dps per stack | 5 |
| Board size | +1 tile board width & height (+1 min route length) | 10 |
| Pyro tower | Unlocks the Pyro burn tower | 1 |

Per-tower mastery upgrades stack on top of the tower's own upgrade levels (Tesla chaining adds flat chain targets; the rest are percentage bonuses).

## Saving

The whole game persists to `localStorage` under `tower-defense-save` as a versioned JSON blob (meta state incl. personal bests + the active run: map, towers, enemies in flight, economy numbers). Auto-saves every 5 seconds and on page unload. On reload you get a "Save found" overlay offering **Continue run** or **Start new run**. Corrupt or invalid saves are cleared automatically. The shop sidebar also has a **Clear save data** button (with confirmation) for a full factory reset: meta-credits, upgrades, records and the current run (issue #23).

## Project layout

```
TowerDefense/
  index.html
  css/style.css
  src/
    main.js          # bootstrap, game loop, input, HUD strip sync
    config.js        # all tuning constants (single source of truth)
    map.js           # procedural map generation + rendering
    enemy.js         # enemy types, movement, rendering (frost/hit flash)
    tower.js         # tower types, upgrades, targeting, rendering
    projectile.js    # projectiles, splash damage, per-type bullet visuals
    meta.js          # permanent meta state + upgrade effects
    save.js          # versioned save/load with validation
    ui.js            # shop sidebar (DOM)
    audio.js         # WebAudio blips + mute (Node-safe no-op)
    gameover.js      # game-over overlay + meta shop
    resume.js        # continue / new-run overlay
  tools/
    balance-sim.mjs  # headless balance simulation
    map-check.mjs    # map generator invariant checker
  docs/
    tower-defense-spec.md   # full game specification
```

All game modules are DOM-free and importable in Node, which is what makes the headless tooling possible.

## Tools

```sh
node tools/balance-sim.mjs   # headless balance check (gun-spam bot median ~6.4 min survival)
node tools/map-check.mjs     # map generator invariant checker (routes, spacing, corners, edge flows)
```

Re-run the sim after any change to `src/config.js`, and `map-check` after any change to `src/map.js` — the numbers and generator guarantees are tool-verified.

## Docs

The full design (map generation guarantees, difficulty formulas, save format, milestones) lives in [`docs/tower-defense-spec.md`](docs/tower-defense-spec.md).

## License

Released under the [MIT License](LICENSE) — use it, modify it, learn from it.