import { CONFIG } from './config.js';
import { meta, metaCost, buyMeta } from './meta.js';
import { TOWER_TYPES } from './tower.js';
import { play } from './audio.js';

/** Human-readable stat names for the per-tower mastery upgrades (issue #14). */
const STAT_LABELS = {
  fireRate: 'fire rate',
  range: 'range',
  splashRadius: 'AoE radius', // "Splash AoE radius" — avoids "Splash splash radius"
  radius: 'radius',
  stunMs: 'stun duration',
  venomDps: 'poison dps',
};

/** Labels for flat (additive) mastery stats — "Tesla chaining". */
const FLAT_LABELS = {
  chains: 'chain target',
};

/**
 * Tiny inline SVG icons for the gem shop (issue #29): one per meta upgrade
 * plus a gem for the balance label. Drawn programmatically in the game
 * palette — no image assets, in keeping with the rest of the game.
 */
const SVG_OPEN = '<svg width="14" height="14" viewBox="0 0 14 14" aria-hidden="true">';
const GEM_ICON =
  SVG_OPEN +
  '<path d="M7 1 L12 6.5 L7 13 L2 6.5 Z" fill="#d8a24a" stroke="#a87f35" stroke-width="0.8"/>' +
  '<path d="M2 6.5 H12 M7 1 L4.9 6.5 L7 13 L9.1 6.5 Z" fill="none" stroke="#a87f35" stroke-width="0.7"/></svg>';
const SHOP_ICONS = {
  startCredits: GEM_ICON,
  baseHp:
    SVG_OPEN +
    '<path d="M7 1.2 L12 3.2 V7 C12 9.8 10 11.8 7 12.8 C4 11.8 2 9.8 2 7 V3.2 Z" fill="#5fd068" stroke="#3a7a4a" stroke-width="0.8"/></svg>',
  towerDamage:
    SVG_OPEN +
    '<path d="M7 1.5 L12 6.5 L9.3 6.5 L9.3 12.5 L4.7 12.5 L4.7 6.5 L2 6.5 Z" fill="#d84a4a" stroke="#8a2f2f" stroke-width="0.7"/></svg>',
  spawnRate:
    SVG_OPEN +
    '<path d="M3 1.5 H11 L8 7 L11 12.5 H3 L6 7 Z" fill="#4aa6d8" stroke="#2a5a78" stroke-width="0.7"/></svg>',
  gunRate:
    SVG_OPEN +
    '<path d="M7 1.5 C8.3 3.2 9.3 4.4 9.3 6 V12.5 H4.7 V6 C4.7 4.4 5.7 3.2 7 1.5 Z" fill="#d8a24a" stroke="#8a6a2a" stroke-width="0.7"/></svg>',
  sniperRange:
    SVG_OPEN +
    '<circle cx="7" cy="7" r="4" fill="none" stroke="#4aa6d8" stroke-width="1.3"/>' +
    '<path d="M7 0.8 V3.4 M7 10.6 V13.2 M0.8 7 H3.4 M10.6 7 H13.2" stroke="#4aa6d8" stroke-width="1.3"/></svg>',
  splashSize:
    SVG_OPEN +
    '<circle cx="7" cy="7" r="2.6" fill="#c075d8"/>' +
    '<path d="M7 0.8 V3 M7 11 V13.2 M0.8 7 H3 M11 7 H13.2 M2.9 2.9 L4.5 4.5 M9.5 9.5 L11.1 11.1 M11.1 2.9 L9.5 4.5 M4.5 9.5 L2.9 11.1" stroke="#8f4a9e" stroke-width="1.2"/></svg>',
  frostFocus:
    SVG_OPEN +
    '<path d="M7 1 V13 M1.9 4 L12.1 10 M12.1 4 L1.9 10" stroke="#8cc8ff" stroke-width="1.3" stroke-linecap="round"/></svg>',
  boardSize:
    SVG_OPEN +
    '<rect x="2" y="2" width="10" height="10" rx="1" fill="none" stroke="#9fb3c8" stroke-width="1.3"/>' +
    '<path d="M7 2 V12 M2 7 H12" stroke="#9fb3c8" stroke-width="0.9"/></svg>',
  pyroUnlock:
    SVG_OPEN +
    '<path d="M7 1.5 C9 4 10.5 5.5 10.5 8 A3.5 3.5 0 0 1 3.5 8 C3.5 5.5 5 4 7 1.5 Z" fill="#e0763a" stroke="#9a4f22" stroke-width="0.7"/></svg>',
  teslaChain:
    SVG_OPEN +
    '<path d="M8.5 1 L3.5 8 H6.8 L5.5 13 L10.5 6.2 H7.2 Z" fill="#cfe8ff" stroke="#7a9cb8" stroke-width="0.7"/></svg>',
  concussionStun:
    SVG_OPEN +
    '<circle cx="3.5" cy="8.5" r="1.2" fill="#ffe08a"/><circle cx="7" cy="5.2" r="1.5" fill="#ffe08a"/><circle cx="10.5" cy="8.5" r="1.2" fill="#ffe08a"/></svg>',
  venomPotency:
    SVG_OPEN +
    '<path d="M7 1.5 L11 6.45 A4.5 4.5 0 1 1 3 6.45 Z" fill="#7ad84a" stroke="#4a8a2a" stroke-width="0.7"/></svg>',
};

/**
 * Game-over overlay (spec sections 5 & 10): shows run stats, the gem
 * award, the gem shop (permanent upgrades bought with gems), and a
 * "New run" button. Built once; show()/hide() toggle it.
 *
 * @param {HTMLElement} root     container div (#gameover)
 * @param {object} actions      { newRun: function } — start a fresh run
 */
export function initGameOver(root, actions) {
  const el = (tag, cls, text) => {
    const node = document.createElement(tag);
    if (cls) node.className = cls;
    if (text != null) node.textContent = text;
    return node;
  };

  const panel = el('div', 'panel');
  panel.appendChild(el('h2', null, 'Game Over'));

  const stats = el('div', 'stats');
  panel.appendChild(stats);

  // Personal-best line (issue #13): "NEW RECORD" when this run beat the
  // previous best time, otherwise the current best for comparison.
  const record = el('div', 'record');
  panel.appendChild(record);

  const award = el('div', 'award');
  panel.appendChild(award);

  // --- Gem shop ------------------------------------------------------------
  // Header + balance stay pinned; the (now long) upgrade list lives in its
  // own scroll area so the panel never outgrows the viewport and the
  // "New run" button below stays reachable without scrolling.
  const shopHeader = el('div', 'hint', 'Gem shop (permanent upgrades)');
  panel.appendChild(shopHeader);
  const metaBalance = el('div', 'credits');
  panel.appendChild(metaBalance);

  const shopArea = el('div', 'shop-area');
  const metaButtons = {};
  for (const key of Object.keys(CONFIG.META_UPGRADES)) {
    const btn = el('button');
    btn.addEventListener('click', () => {
      const bought = buyMeta(key);
      if (bought) {
        play('metaBuy');
        if (actions.onMetaBuy) actions.onMetaBuy(); // persist immediately
      } else {
        play('error');
      }
      refresh();
    });
    shopArea.appendChild(btn);
    metaButtons[key] = btn;
  }
  panel.appendChild(shopArea);

  const newRunBtn = el('button', 'primary');
  newRunBtn.textContent = 'New run';
  newRunBtn.addEventListener('click', () => actions.newRun());
  panel.appendChild(newRunBtn);

  root.appendChild(panel);

  /** Human-readable effect of one level of a meta upgrade. */
  function perLevelText(key) {
    const d = CONFIG.META_UPGRADES[key];
    if (d.unlock) return `Unlock the ${TOWER_TYPES[d.unlock].name} tower`;
    if (d.tower) {
      if (d.flat) return `+${d.perLevel} ${FLAT_LABELS[d.stat]}`;
      return `+${Math.round(d.perLevel * 100)}% ${TOWER_TYPES[d.tower].name} ${STAT_LABELS[d.stat]}`;
    }
    if (d.unit === 'tile') return `+${d.perLevel} tile bigger board (W & H)`;
    if (d.unit === '%') return `${Math.round(d.perLevel * 100)}% ${key === 'spawnRate' ? 'slower spawns' : 'damage'}`;
    return `+${d.perLevel} ${key === 'startCredits' ? 'credits' : 'HP'}`;
  }

  /** Current effect line for a meta upgrade. */
  function currentText(key) {
    const d = CONFIG.META_UPGRADES[key];
    const lvl = meta.levels[key];
    if (d.unlock) return lvl >= 1 ? 'unlocked' : 'locked';
    if (d.tower) {
      if (lvl === 0) return 'none';
      if (d.flat) {
        const n = d.perLevel * lvl;
        return `+${n} ${FLAT_LABELS[d.stat]}${n > 1 ? 's' : ''}`;
      }
      return `+${Math.round(d.perLevel * lvl * 100)}% ${TOWER_TYPES[d.tower].name} ${STAT_LABELS[d.stat]}`;
    }
    if (d.unit === 'tile') return lvl === 0 ? 'none' : `+${lvl} tiles on board (W & H)`;
    if (lvl === 0) return 'none';
    return key === 'spawnRate'
      ? `${Math.round((1 - Math.pow(1 - d.perLevel, lvl)) * 100)}% slower spawns`
      : key === 'towerDamage'
        ? `+${Math.round(d.perLevel * lvl * 100)}% damage`
        : `+${d.perLevel * lvl} ${key === 'startCredits' ? 'cr' : 'HP'} start`;
  }

  /** Sync stats/shop labels from live state. */
  function refresh() {
    metaBalance.innerHTML = `${GEM_ICON} Gems: ${meta.credits}`;
    for (const key of Object.keys(metaButtons)) {
      const d = CONFIG.META_UPGRADES[key];
      const lvl = meta.levels[key];
      const cost = metaCost(key);
      const btn = metaButtons[key];
      const label = cost === null
        ? `${d.name}: ${currentText(key)} (max)`
        : `Buy ${d.name} (${perLevelText(key)}) — ${cost} g`;
      // Icon + label (issue #29). Labels come from static CONFIG strings,
      // so innerHTML carries no injection risk.
      btn.innerHTML = `${SHOP_ICONS[key] || ''}<span>${label}</span>`;
      btn.disabled = cost === null || meta.credits < cost;
    }
  }

  /** mm:ss clock format for the record line (issue #13). */
  function clock(sec) {
    const m = Math.floor(sec / 60);
    const s = Math.floor(sec % 60);
    return `${m}:${s.toString().padStart(2, '0')}`;
  }

  /** Show the overlay with this run's stats. */
  function show(runStats) {
    const mm = Math.floor(runStats.time / 60);
    const ss = Math.floor(runStats.time % 60);
    stats.textContent =
      `Survived: ${mm}m ${ss.toString().padStart(2, '0')}s\n` +
      `Enemies killed: ${runStats.killed}` +
      (runStats.leaked != null ? `   leaked: ${runStats.leaked}` : '');
    if (runStats.isRecord) {
      record.className = 'record new';
      record.textContent = runStats.prevBestTime > 0
        ? `★ NEW RECORD — previous best: ${clock(runStats.prevBestTime)}`
        : '★ First run recorded!';
    } else {
      record.className = 'record';
      record.textContent = `Best run: ${clock(meta.records.bestTime)} · ${meta.records.bestKills} kills`;
    }
    award.textContent = `+${runStats.earned} gems earned`;
    refresh();
    root.hidden = false;
  }

  function hide() {
    root.hidden = true;
  }

  return { show, hide, refresh };
}