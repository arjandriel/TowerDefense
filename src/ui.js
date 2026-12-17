import { CONFIG } from './config.js';
import { TOWER_TYPES, MAX_LEVEL, Tower, TOWER_ORDER } from './tower.js';
import { meta, metaAward, isTowerUnlocked } from './meta.js';
import { isMuted } from './audio.js';

// Tower buttons in this order; number keys map onto the visible ones (locked
// types like Pyro stay hidden until unlocked — issue #14).
const SHOP_TOWERS = TOWER_ORDER;

/**
 * Builds and manages the shop sidebar DOM.
 *
 * @param {HTMLElement} root    the #shop container
 * @param {object} state        live game state (read every refresh)
 * @param {object} actions      callbacks: selectType, upgradeSelected,
 *                              sellSelected, buyIncome, repairBase
 * @returns {{ refresh: function }}  call refresh() each frame to sync labels
 */
export function initShop(root, state, actions) {
  const el = (tag, cls, text) => {
    const node = document.createElement(tag);
    if (cls) node.className = cls;
    if (text != null) node.textContent = text;
    return node;
  };

  // --- Header / credits -----------------------------------------------------
  root.appendChild(el('h2', null, 'Shop'));
  const creditsLabel = el('div', 'credits');
  root.appendChild(creditsLabel);
  const metaLabel = el('div', 'hint');
  root.appendChild(metaLabel);
  const earnedLabel = el('div', 'hint');
  root.appendChild(earnedLabel);
  // Personal best (issue #13): so improving runs are visible at a glance
  const bestLabel = el('div', 'hint');
  root.appendChild(bestLabel);

  // --- Tower buttons --------------------------------------------------------
  const towerSection = el('div', 'section');
  const towerHint = el('div', 'hint', 'Towers (keys 1-4)');
  towerSection.appendChild(towerHint);
  const towerButtons = {};
  for (const name of SHOP_TOWERS) {
    const type = TOWER_TYPES[name];
    const btn = el('button', null);
    btn.dataset.type = name;
    btn.appendChild(document.createTextNode(`${type.name} `));
    const cost = el('span', 'cost', `${type.cost} cr`);
    btn.appendChild(cost);
    btn.addEventListener('click', () => actions.selectType(name));
    towerSection.appendChild(btn);
    towerButtons[name] = btn;
  }
  root.appendChild(towerSection);

  // --- Selected tower panel (upgrade / sell; doubles as placing info) -------
  const selSection = el('div', 'section');
  const selHint = el('div', 'hint', 'Selected tower');
  selSection.appendChild(selHint);
  const selInfo = el('div', 'sel-info');
  selSection.appendChild(selInfo);
  const upgradeBtn = el('button');
  upgradeBtn.textContent = 'Upgrade';
  upgradeBtn.addEventListener('click', () => actions.upgradeSelected());
  selSection.appendChild(upgradeBtn);
  const sellBtn = el('button');
  sellBtn.textContent = 'Sell';
  sellBtn.addEventListener('click', () => actions.sellSelected());
  selSection.appendChild(sellBtn);
  root.appendChild(selSection);

  // --- Global upgrades ------------------------------------------------------
  const globalSection = el('div', 'section');
  globalSection.appendChild(el('div', 'hint', 'Global upgrades'));
  const incomeBtn = el('button');
  incomeBtn.addEventListener('click', () => actions.buyIncome());
  globalSection.appendChild(incomeBtn);
  const repairBtn = el('button');
  repairBtn.addEventListener('click', () => actions.repairBase());
  globalSection.appendChild(repairBtn);
  root.appendChild(globalSection);

  // --- Run controls ----------------------------------------------------------
  const runSection = el('div', 'section');
  const newMapBtn = el('button');
  newMapBtn.textContent = 'New map (R)';
  newMapBtn.addEventListener('click', () => actions.newMap());
  runSection.appendChild(newMapBtn);
  const soundBtn = el('button');
  soundBtn.addEventListener('click', () => actions.toggleSound());
  runSection.appendChild(soundBtn);
  // Factory reset (issue #23) — destructive, styled as such
  const clearBtn = el('button', 'danger', 'Clear save data');
  clearBtn.addEventListener('click', () => actions.clearSave());
  runSection.appendChild(clearBtn);
  root.appendChild(runSection);

  const hint = el('div', 'hint', 'Click a free tile to build. Click a tower to select it. Right-click a tower to sell.');
  root.appendChild(hint);

  // --- Refresh: sync all labels/disabled states from live state -------------
  function refresh() {
    creditsLabel.textContent = `Credits: ${Math.floor(state.credits)}`;
    metaLabel.textContent = `Gems: ${meta.credits}`;
    // Live projection of the game-over award: what this run is worth so far
    earnedLabel.textContent = `This run: +${metaAward(state.enemiesKilled, state.time)} gems earned`;
    // Personal best (issue #13)
    bestLabel.textContent = meta.records.bestTime > 0
      ? `Best run: ${fmtClock(meta.records.bestTime)} · ${meta.records.bestKills} kills`
      : '';

    // Tower buttons: highlight selected; unaffordable costs turn red and the
    // button disables — EXCEPT for the currently selected type, which must
    // stay clickable so it can be clicked away again (a disabled button
    // swallows the deselect click). Locked types (Pyro until its meta unlock)
    // stay hidden; the hint tracks the visible count.
    let visible = 0;
    for (const name of SHOP_TOWERS) {
      const unlocked = isTowerUnlocked(name);
      towerButtons[name].style.display = unlocked ? '' : 'none';
      if (unlocked) visible++;
    }
    towerHint.textContent = `Towers (keys 1-${visible})`;
    for (const name of SHOP_TOWERS) {
      const btn = towerButtons[name];
      const type = TOWER_TYPES[name];
      const affordable = state.credits >= type.cost;
      btn.classList.toggle('selected', state.selectedType === name);
      btn.classList.toggle('unaffordable', !affordable);
      btn.disabled = !affordable && state.selectedType !== name;
    }

    // Selected tower / placing panel (issue #32): a placed tower's live
    // stats win; while a type is selected for placement, show what that
    // tower does (cost + level-1 stats, mastery bonuses included) so the
    // player knows before building.
    const tw = state.selectedTower;
    if (tw) {
      selHint.textContent = 'Selected tower';
      selInfo.textContent = describeTower(tw);
    } else if (state.selectedType) {
      selHint.textContent = 'Placing';
      selInfo.textContent = describePlacing(state.selectedType);
    } else {
      selHint.textContent = 'Selected tower';
      selInfo.textContent = '(click a tower on the map)';
    }
    upgradeBtn.style.display = tw ? '' : 'none';
    sellBtn.style.display = tw ? '' : 'none';
    if (tw) {
      const upCost = tw.upgradeCost();
      upgradeBtn.textContent = upCost === null
        ? 'Max level'
        : `Upgrade (${upCost} cr)`;
      upgradeBtn.disabled = upCost === null || state.credits < upCost;
      const refund = Math.round(tw.invested() * CONFIG.SELL_REFUND);
      sellBtn.textContent = `Sell (+${refund} cr)`;
    }

    // Income upgrade
    const lvl = state.incomeLevel;
    const incomeMaxed = lvl >= CONFIG.INCOME_MAX_LEVEL;
    const incomeCost = CONFIG.INCOME_COST_BASE * (lvl + 1);
    incomeBtn.textContent = incomeMaxed
      ? `Income Lv ${lvl}/${CONFIG.INCOME_MAX_LEVEL} (max)`
      : `Income +${CONFIG.INCOME_RATE_PER_LEVEL}/s — Lv ${lvl + 1} (${incomeCost} cr)`;
    incomeBtn.disabled = incomeMaxed || state.credits < incomeCost;

    // Base repair
    const full = state.baseHp >= state.maxBaseHp;
    repairBtn.textContent = full
      ? 'Base at full HP'
      : `Repair +${CONFIG.REPAIR_AMOUNT} HP (${CONFIG.REPAIR_COST} cr)`;
    repairBtn.disabled = full || state.credits < CONFIG.REPAIR_COST;

    // Sound toggle (M key)
    soundBtn.textContent = isMuted() ? 'Sound: off (M)' : 'Sound: on (M)';
  }

  return { refresh };
}

/** mm:ss clock format for the best-run label (issue #13). */
function fmtClock(sec) {
  const m = Math.floor(sec / 60);
  const s = Math.floor(sec % 60);
  return `${m}:${s.toString().padStart(2, '0')}`;
}

/**
 * Stat lines for a placed tower — shared by the sidebar panel and the map
 * hover tooltip (issue #38 follow-up).
 */
export function towerStatLines(tw) {
  const s = tw.effectiveStats();
  const lines = [];
  if (tw.typeName === 'slow') {
    lines.push(`Slow: ${Math.round((1 - s.slow) * 100)}%  Radius: ${Math.round(s.radius / CONFIG.TILE_SIZE)} tiles`);
  } else if (tw.typeName === 'pyro') {
    lines.push(`Burn: ${s.dps}/s  Radius: ${Math.round(s.radius / CONFIG.TILE_SIZE)} tiles`);
  } else if (tw.typeName === 'tesla') {
    lines.push(`Damage: ${s.damage}  Range: ${Math.round(s.range / CONFIG.TILE_SIZE)} tiles`);
    lines.push(`Fire rate: ${s.fireRate.toFixed(1)}/s`);
    lines.push(`Chains: ${tw.type.chains} targets, -${Math.round((1 - tw.type.chainFalloff) * 100)}% per jump`);
  } else if (tw.typeName === 'concussion') {
    lines.push(`Stun: ${(tw.type.stunMs / 1000).toFixed(2)}s  Radius: ${Math.round(s.radius / CONFIG.TILE_SIZE)} tiles`);
    lines.push(`Pulse: every ${tw.type.pulseMs / 1000}s  Knockback: 1 tile`);
  } else if (tw.typeName === 'venom') {
    lines.push(`Damage: ${s.damage}  Range: ${Math.round(s.range / CONFIG.TILE_SIZE)} tiles`);
    lines.push(`Fire rate: ${s.fireRate.toFixed(1)}/s`);
    lines.push(`Venom: ${CONFIG.VENOM_DPS}/s ×${CONFIG.VENOM_MAX_STACKS} for ${CONFIG.VENOM_DURATION_MS / 1000}s`);
  } else {
    lines.push(`Damage: ${s.damage}  Range: ${Math.round(s.range / CONFIG.TILE_SIZE)} tiles`);
    lines.push(`Fire rate: ${s.fireRate.toFixed(1)}/s`);
    if (s.splashRadius) lines.push(`Splash: ${Math.round(s.splashRadius / CONFIG.TILE_SIZE)} tiles`);
  }
  return lines;
}

/** One-line stat summary for a tower at its current level. */
function describeTower(tw) {
  return [`${tw.type.name} — Lv ${tw.level}`, ...towerStatLines(tw)].join('\n');
}

/**
 * What a tower type does before it's built (issue #32): cost + the stats it
 * would have at level 1 (including any mastery meta bonuses).
 */
function describePlacing(typeName) {
  const tw = new Tower(typeName, 0, 0); // throwaway instance: stats only
  return [`${tw.type.name} — ${tw.type.cost} cr`, ...towerStatLines(tw)].join('\n');
}