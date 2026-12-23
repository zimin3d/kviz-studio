// Studio Procedural Web Audio Sound Engine (zero external audio dependencies)

let sharedCtx = null;
let masterFilter = null;
let unlockBound = false;
let lastJoinSoundAt = 0;

// Procedural background music state
let musicMode = 'off'; // 'off' | 'lobby' | 'thinking'
let musicTimer = null;
let musicStep = 0;
let musicVolume = 0.35;

const DEFAULT_ENABLED = {
  screen: true,
  player: true,
  host: false
};

function storageKey(surface) {
  return `kviz_sound_${surface || 'screen'}`;
}

export function getSoundEnabled(surface = 'screen') {
  try {
    const raw = localStorage.getItem(storageKey(surface));
    if (raw === null) return Boolean(DEFAULT_ENABLED[surface] ?? true);
    return raw === '1';
  } catch {
    return Boolean(DEFAULT_ENABLED[surface] ?? true);
  }
}

export function setSoundEnabled(surface, enabled) {
  try {
    localStorage.setItem(storageKey(surface), enabled ? '1' : '0');
  } catch {}
  if (enabled) {
    unlockAudio();
  }
}

function ensureAudioGraph() {
  const AudioCtx = window.AudioContext || window.webkitAudioContext;
  if (!AudioCtx) return null;
  if (!sharedCtx) {
    sharedCtx = new AudioCtx();
    masterFilter = sharedCtx.createBiquadFilter();
    masterFilter.type = 'lowpass';
    masterFilter.frequency.value = 3400;
    masterFilter.Q.value = 0.7;
    masterFilter.connect(sharedCtx.destination);
  }
  if (sharedCtx.state === 'suspended') {
    sharedCtx.resume().catch(() => {});
  }
  return sharedCtx;
}

export function unlockAudio() {
  ensureAudioGraph();
}

export function installGlobalAudioUnlock() {
  if (unlockBound || typeof window === 'undefined') return;
  unlockBound = true;
  const handler = () => {
    ensureAudioGraph();
  };
  window.addEventListener('pointerdown', handler, { passive: true });
  window.addEventListener('keydown', handler, { passive: true });
}

function scheduleNote(ctx, { freq, endFreq, start = 0, duration = 0.15, gain = 0.08, type = 'triangle' }) {
  const now = ctx.currentTime;
  const t0 = now + start;
  const osc = ctx.createOscillator();
  const g = ctx.createGain();

  osc.type = type;
  osc.frequency.setValueAtTime(freq, t0);
  if (endFreq && endFreq !== freq) {
    osc.frequency.exponentialRampToValueAtTime(endFreq, t0 + duration);
  }

  g.gain.setValueAtTime(0.0001, t0);
  g.gain.exponentialRampToValueAtTime(Math.max(0.0002, gain), t0 + Math.min(0.014, duration * 0.25));
  g.gain.exponentialRampToValueAtTime(0.0001, t0 + duration);

  osc.connect(g);
  g.connect(masterFilter || ctx.destination);

  osc.start(t0);
  osc.stop(t0 + duration + 0.025);
}

export function playSound(cue, surface = 'screen') {
  if (!getSoundEnabled(surface)) return;
  const ctx = ensureAudioGraph();
  if (!ctx || ctx.state !== 'running') return;

  try {
    switch (cue) {
      case 'softTick':
        // Gentle mechanical studio clock tick (60s..11s on TV/Host)
        scheduleNote(ctx, { freq: 740, endFreq: 420, duration: 0.032, gain: 0.024, type: 'sine' });
        break;

      case 'tick':
        // Distinct 10s..4s countdown woodblock tick
        scheduleNote(ctx, { freq: 880, endFreq: 520, duration: 0.05, gain: 0.055, type: 'sine' });
        scheduleNote(ctx, { freq: 1320, duration: 0.018, gain: 0.02, type: 'triangle' });
        break;

      case 'urgentTick':
        // Last 3..1 seconds urgent double-layered pulse
        scheduleNote(ctx, { freq: 1046.5, endFreq: 780, duration: 0.065, gain: 0.085, type: 'triangle' });
        scheduleNote(ctx, { freq: 523.25, duration: 0.07, gain: 0.05, type: 'sine' });
        break;

      case 'timeUp':
        // End-of-timer studio gong / buzzer chord
        scheduleNote(ctx, { freq: 392.0, endFreq: 370.0, start: 0, duration: 0.42, gain: 0.095, type: 'triangle' });
        scheduleNote(ctx, { freq: 261.63, endFreq: 246.94, start: 0.02, duration: 0.48, gain: 0.1, type: 'sawtooth' });
        scheduleNote(ctx, { freq: 196.0, start: 0.02, duration: 0.52, gain: 0.09, type: 'sine' });
        break;

      case 'lockIn':
        // Tactile smartphone answer lock-in pop
        scheduleNote(ctx, { freq: 520, endFreq: 780, duration: 0.055, gain: 0.065, type: 'sine' });
        break;

      case 'join': {
        const nowMs = performance.now();
        if (nowMs - lastJoinSoundAt < 350) return;
        lastJoinSoundAt = nowMs;
        scheduleNote(ctx, { freq: 587.33, start: 0, duration: 0.09, gain: 0.055, type: 'sine' });
        scheduleNote(ctx, { freq: 880.0, start: 0.065, duration: 0.14, gain: 0.06, type: 'triangle' });
        break;
      }

      case 'questionStart':
        scheduleNote(ctx, { freq: 440.0, start: 0, duration: 0.14, gain: 0.07, type: 'triangle' });
        scheduleNote(ctx, { freq: 554.37, start: 0.08, duration: 0.16, gain: 0.075, type: 'triangle' });
        scheduleNote(ctx, { freq: 659.25, start: 0.16, duration: 0.28, gain: 0.085, type: 'triangle' });
        break;

      case 'reveal':
        scheduleNote(ctx, { freq: 523.25, start: 0, duration: 0.16, gain: 0.075, type: 'triangle' });
        scheduleNote(ctx, { freq: 659.25, start: 0.09, duration: 0.26, gain: 0.085, type: 'triangle' });
        break;

      case 'correct':
        scheduleNote(ctx, { freq: 523.25, start: 0, duration: 0.12, gain: 0.07, type: 'triangle' });
        scheduleNote(ctx, { freq: 659.25, start: 0.08, duration: 0.14, gain: 0.08, type: 'triangle' });
        scheduleNote(ctx, { freq: 783.99, start: 0.16, duration: 0.28, gain: 0.09, type: 'triangle' });
        break;

      case 'wrong':
        scheduleNote(ctx, { freq: 329.63, start: 0, duration: 0.14, gain: 0.065, type: 'triangle' });
        scheduleNote(ctx, { freq: 261.63, endFreq: 246.94, start: 0.11, duration: 0.24, gain: 0.07, type: 'triangle' });
        break;

      case 'leaderboard':
        scheduleNote(ctx, { freq: 392.0, start: 0, duration: 0.11, gain: 0.055, type: 'sine' });
        scheduleNote(ctx, { freq: 493.88, start: 0.07, duration: 0.12, gain: 0.06, type: 'sine' });
        scheduleNote(ctx, { freq: 587.33, start: 0.14, duration: 0.22, gain: 0.07, type: 'triangle' });
        break;

      case 'podiumStep':
        scheduleNote(ctx, { freq: 392.0, start: 0, duration: 0.14, gain: 0.075, type: 'triangle' });
        scheduleNote(ctx, { freq: 523.25, start: 0.08, duration: 0.22, gain: 0.08, type: 'triangle' });
        break;

      case 'fanfare':
        scheduleNote(ctx, { freq: 523.25, start: 0, duration: 0.16, gain: 0.08, type: 'triangle' });
        scheduleNote(ctx, { freq: 659.25, start: 0.12, duration: 0.16, gain: 0.085, type: 'triangle' });
        scheduleNote(ctx, { freq: 783.99, start: 0.24, duration: 0.2, gain: 0.09, type: 'triangle' });
        scheduleNote(ctx, { freq: 1046.5, start: 0.38, duration: 0.62, gain: 0.105, type: 'triangle' });
        scheduleNote(ctx, { freq: 523.25, start: 0.38, duration: 0.58, gain: 0.065, type: 'sine' });
        break;

      case 'reaction':
        scheduleNote(ctx, { freq: 660, endFreq: 990, duration: 0.045, gain: 0.032, type: 'sine' });
        break;

      default:
        break;
    }
  } catch {
    // Ignore browser audio errors before first user interaction
  }
}

const LOBBY_CHORDS = [
  [220.0, 261.63, 329.63, 392.0], // Am7
  [174.61, 220.0, 261.63, 329.63], // Fmaj7
  [196.0, 246.94, 293.66, 392.0], // G6
  [164.81, 196.0, 246.94, 329.63] // Em7
];

const THINKING_ARP = [220.0, 261.63, 329.63, 293.66, 220.0, 329.63, 392.0, 329.63];

function tickBackgroundMusic() {
  if (musicMode === 'off') return;
  const ctx = ensureAudioGraph();
  if (!ctx || ctx.state !== 'running') return;

  try {
    const vol = Math.max(0.05, Math.min(1, musicVolume));
    if (musicMode === 'lobby') {
      const chord = LOBBY_CHORDS[musicStep % LOBBY_CHORDS.length];
      chord.forEach((freq, idx) => {
        scheduleNote(ctx, {
          freq,
          start: idx * 0.09,
          duration: 1.55,
          gain: 0.022 * vol,
          type: idx === 0 ? 'sine' : 'triangle'
        });
      });
    } else if (musicMode === 'thinking') {
      const freq = THINKING_ARP[musicStep % THINKING_ARP.length];
      scheduleNote(ctx, {
        freq,
        start: 0,
        duration: 0.34,
        gain: 0.028 * vol,
        type: 'sine'
      });
      if (musicStep % 4 === 0) {
        scheduleNote(ctx, {
          freq: freq / 2,
          start: 0,
          duration: 0.72,
          gain: 0.026 * vol,
          type: 'triangle'
        });
      }
    }
    musicStep += 1;
  } catch {
    // Non-fatal
  }
}

export function setMusicVolume(v) {
  const num = Number(v);
  musicVolume = Math.max(0.05, Math.min(1, Number.isFinite(num) ? num : 0.35));
}

export function setMusicMode(mode) {
  const next = mode === 'lobby' || mode === 'thinking' ? mode : 'off';
  if (next === musicMode && (next === 'off' || musicTimer)) return;
  musicMode = next;
  if (musicTimer) {
    clearInterval(musicTimer);
    musicTimer = null;
  }
  if (musicMode === 'off') return;
  musicStep = 0;
  ensureAudioGraph();
  tickBackgroundMusic();
  const intervalMs = musicMode === 'lobby' ? 1800 : 480;
  musicTimer = setInterval(tickBackgroundMusic, intervalMs);
}
