/**
 * "Save found" overlay (spec section 9): shown on page load when a run save
 * exists, offering "Continue run" or "Start new run". Built once;
 * show()/hide() toggle it.
 *
 * @param {HTMLElement} root     container div (#resume)
 * @param {object} actions      { continueRun, newRun } — player's choice
 */
export function initResume(root, actions) {
  const el = (tag, cls, text) => {
    const node = document.createElement(tag);
    if (cls) node.className = cls;
    if (text != null) node.textContent = text;
    return node;
  };

  const panel = el('div', 'panel');
  panel.appendChild(el('h2', null, 'Save found'));

  const stats = el('div', 'stats');
  panel.appendChild(stats);

  const continueBtn = el('button', 'primary', 'Continue run');
  continueBtn.addEventListener('click', () => actions.continueRun());
  panel.appendChild(continueBtn);

  const newBtn = el('button', null, 'Start new run');
  newBtn.addEventListener('click', () => actions.newRun());
  panel.appendChild(newBtn);

  const hint = el('div', 'hint', 'Your towers, enemies and credits are restored.');
  panel.appendChild(hint);

  root.appendChild(panel);

  /** Show the overlay with a summary of the saved run. */
  function show(info) {
    const mm = Math.floor(info.time / 60);
    const ss = Math.floor(info.time % 60);
    stats.textContent =
      `Survived: ${mm}m ${ss.toString().padStart(2, '0')}s\n` +
      `Enemies killed: ${info.killed}\n` +
      `Credits: ${info.credits}\n` +
      `Routes: ${info.routes}`;
    root.hidden = false;
  }

  function hide() {
    root.hidden = true;
  }

  return { show, hide };
}