// WebAudio-synthesized sound blips (spec section 2: programmatic assets,
// no external files). The AudioContext is created lazily on the first sound
// (browsers require a user gesture) and every play() is a tiny oscillator
// envelope — nothing is preloaded.
//
// The module is Node-safe: outside a browser every call is a no-op, so
// headless tooling (tools/balance-sim.mjs) can import game modules freely.

const STORAGE_KEY = 'tower-defense-muted';

let audioCtx = null;
let muted = loadMuted();
const lastPlayed = {}; // name -> timestamp, for per-sound throttling

function loadMuted() {
  try {
    return typeof localStorage !== 'undefined' && localStorage.getItem(STORAGE_KEY) === '1';
  } catch {
    return false;
  }
}

function saveMuted() {
  try {
    if (typeof localStorage !== 'undefined') localStorage.setItem(STORAGE_KEY, muted ? '1' : '0');
  } catch { /* private mode etc. — ignore */ }
}

/** True when sound is muted (persisted across sessions). */
export function isMuted() {
  return muted;
}

/** Flip the mute flag; returns the new muted state. */
export function toggleMute() {
  muted = !muted;
  saveMuted();
  return muted;
}

/**
 * Minimum milliseconds between two plays of the same sound. Frequent
 * gameplay sounds (shots/hits/kills) are throttled so 50 towers firing
 * doesn't turn into an audio smear; UI sounds are not throttled.
 */
const THROTTLE_MS = { shoot: 70, hit: 60, kill: 90, leak: 200 };

/**
 * One short synthesized blip.
 * @param {string} name  sound name (see SOUNDS below)
 */
export function play(name) {
  const def = SOUNDS[name];
  if (!def || muted) return;

  // Browser guard + lazy context (no-op under Node/headless)
  const Ctor = typeof AudioContext !== 'undefined' ? AudioContext
    : typeof webkitAudioContext !== 'undefined' ? webkitAudioContext
    : null;
  if (!Ctor) return;
  if (!audioCtx) {
    audioCtx = new Ctor();
    if (audioCtx.state === 'suspended') audioCtx.resume().catch(() => {});
  }
  if (audioCtx.state === 'closed') return;

  // Throttle rapid repeats of the same sound
  const now = audioCtx.currentTime * 1000;
  const gap = THROTTLE_MS[name] || 0;
  if (gap && lastPlayed[name] && now - lastPlayed[name] < gap) return;
  lastPlayed[name] = now;

  const t0 = audioCtx.currentTime;
  for (const step of def.steps) {
    const osc = audioCtx.createOscillator();
    const gain = audioCtx.createGain();
    osc.type = step.type || 'square';
    osc.frequency.setValueAtTime(step.from, t0 + step.at);
    if (step.to != null) osc.frequency.exponentialRampToValueAtTime(step.to, t0 + step.at + step.dur);
    gain.gain.setValueAtTime(0.0001, t0 + step.at);
    gain.gain.exponentialRampToValueAtTime(step.gain, t0 + step.at + 0.008);
    gain.gain.exponentialRampToValueAtTime(0.0001, t0 + step.at + step.dur);
    osc.connect(gain).connect(audioCtx.destination);
    osc.start(t0 + step.at);
    osc.stop(t0 + step.at + step.dur + 0.02);
  }
}

/**
 * Sound recipes: each step is { at (s offset), dur, gain, type, from, to? }.
 * Frequencies are deliberately modest; master loudness stays low via gains.
 */
const SOUNDS = {
  shoot:    { steps: [{ at: 0, dur: 0.05, gain: 0.05, type: 'square', from: 660, to: 440 }] },
  hit:      { steps: [{ at: 0, dur: 0.06, gain: 0.06, type: 'triangle', from: 300, to: 180 }] },
  kill:     { steps: [
              { at: 0, dur: 0.07, gain: 0.08, type: 'square', from: 520, to: 660 },
              { at: 0.07, dur: 0.09, gain: 0.08, type: 'square', from: 660, to: 880 },
            ] },
  leak:     { steps: [{ at: 0, dur: 0.18, gain: 0.09, type: 'sawtooth', from: 220, to: 110 }] },
  place:    { steps: [
              { at: 0, dur: 0.06, gain: 0.1, type: 'square', from: 330 },
              { at: 0.06, dur: 0.08, gain: 0.1, type: 'square', from: 495 },
            ] },
  sell:     { steps: [
              { at: 0, dur: 0.06, gain: 0.1, type: 'square', from: 495 },
              { at: 0.06, dur: 0.08, gain: 0.1, type: 'square', from: 330 },
            ] },
  upgrade:  { steps: [
              { at: 0, dur: 0.05, gain: 0.1, type: 'square', from: 392 },
              { at: 0.05, dur: 0.05, gain: 0.1, type: 'square', from: 523 },
              { at: 0.1, dur: 0.09, gain: 0.1, type: 'square', from: 659 },
            ] },
  repair:   { steps: [{ at: 0, dur: 0.12, gain: 0.1, type: 'sine', from: 440, to: 660 }] },
  error:    { steps: [{ at: 0, dur: 0.14, gain: 0.09, type: 'square', from: 130, to: 98 }] },
  metaBuy:  { steps: [
              { at: 0, dur: 0.07, gain: 0.1, type: 'sine', from: 880 },
              { at: 0.07, dur: 0.12, gain: 0.1, type: 'sine', from: 1320 },
            ] },
  gameover: { steps: [
              { at: 0, dur: 0.16, gain: 0.12, type: 'sawtooth', from: 330, to: 220 },
              { at: 0.16, dur: 0.16, gain: 0.12, type: 'sawtooth', from: 220, to: 147 },
              { at: 0.32, dur: 0.3, gain: 0.12, type: 'sawtooth', from: 147, to: 98 },
            ] },
};