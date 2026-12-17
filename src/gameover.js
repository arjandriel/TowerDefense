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
};

/**
 * Game-over overlay (spec sections 5 & 10): shows run stats, the meta-credit
 * award, the meta shop (permanent upgrades bought with meta-credits), and a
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

  // --- Meta shop ------------------------------------------------------------
  const shopHeader = el('div', 'hint', 'Meta shop (permanent upgrades)');
  panel.appendChild(shopHeader);
  const metaBalance = el('div', 'credits');
  panel.appendChild(metaBalance);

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
    panel.appendChild(btn);
    metaButtons[key] = btn;
  }

  const newRunBtn = el('button', 'primary');
  newRunBtn.textContent = 'New run';
  newRunBtn.addEventListener('click', () => actions.newRun());
  panel.appendChild(newRunBtn);

  root.appendChild(panel);

  /** Human-readable effect of one level of a meta upgrade. */
  function perLevelText(key) {
    const d = CONFIG.META_UPGRADES[key];
    if (d.unlock) return `Unlock the ${TOWER_TYPES[d.unlock].name} tower`;
    if (d.tower) return `+${Math.round(d.perLevel * 100)}% ${TOWER_TYPES[d.tower].name} ${STAT_LABELS[d.stat]}`;
    if (d.unit === '%') return `${Math.round(d.perLevel * 100)}% ${key === 'spawnRate' ? 'slower spawns' : 'damage'}`;
    return `+${d.perLevel} ${key === 'startCredits' ? 'credits' : 'HP'}`;
  }

  /** Current effect line for a meta upgrade. */
  function currentText(key) {
    const d = CONFIG.META_UPGRADES[key];
    const lvl = meta.levels[key];
    if (d.unlock) return lvl >= 1 ? 'unlocked' : 'locked';
    if (d.tower) {
      return lvl === 0
        ? 'none'
        : `+${Math.round(d.perLevel * lvl * 100)}% ${TOWER_TYPES[d.tower].name} ${STAT_LABELS[d.stat]}`;
    }
    if (lvl === 0) return 'none';
    return key === 'spawnRate'
      ? `${Math.round((1 - Math.pow(1 - d.perLevel, lvl)) * 100)}% slower spawns`
      : key === 'towerDamage'
        ? `+${Math.round(d.perLevel * lvl * 100)}% damage`
        : `+${d.perLevel * lvl} ${key === 'startCredits' ? 'cr' : 'HP'} start`;
  }

  /** Sync stats/shop labels from live state. */
  function refresh() {
    metaBalance.textContent = `Meta-credits: ${meta.credits}`;
    for (const key of Object.keys(metaButtons)) {
      const d = CONFIG.META_UPGRADES[key];
      const lvl = meta.levels[key];
      const cost = metaCost(key);
      const btn = metaButtons[key];
      btn.textContent = cost === null
        ? `${d.name}: ${currentText(key)} (max)`
        : `Buy ${d.name} (${perLevelText(key)}) — ${cost} mc`;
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
    award.textContent = `+${runStats.earned} meta-credits earned`;
    refresh();
    root.hidden = false;
  }

  function hide() {
    root.hidden = true;
  }

  return { show, hide, refresh };
}