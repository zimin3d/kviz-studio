import React, { useEffect, useRef } from 'react';
import { Clock, Pause } from 'lucide-react';
import { useCountdown } from '../lib/useCountdown.js';
import { playSound } from '../lib/sound.js';

export function CountdownBadge({
  remainingMs,
  isPaused,
  phase,
  serverTime,
  questionId,
  size = 'sm', // 'sm' | 'md' | 'tv'
  soundSurface = null,
  fullTick = false
}) {
  const displayMs = useCountdown(remainingMs, isPaused, phase, serverTime);
  const secondsLeft = Math.ceil(displayMs / 1000);
  const isLowTime = phase === 'QUESTION' && secondsLeft <= 5 && !isPaused;

  const prevSecRef = useRef(null);
  const timeUpPlayedForQRef = useRef(null);

  useEffect(() => {
    prevSecRef.current = null;
  }, [questionId]);

  useEffect(() => {
    if (!soundSurface || phase !== 'QUESTION' || isPaused) return;
    if (secondsLeft === prevSecRef.current) return;

    const prev = prevSecRef.current;
    prevSecRef.current = secondsLeft;

    if (secondsLeft <= 0) {
      if (prev !== null && prev > 0 && timeUpPlayedForQRef.current !== questionId) {
        timeUpPlayedForQRef.current = questionId;
        playSound('timeUp', soundSurface);
      }
      return;
    }

    // Avoid firing a tick on the initial mount snapshot of a fresh question
    if (prev === null) return;

    if (secondsLeft <= 3) {
      playSound('urgentTick', soundSurface);
    } else if (secondsLeft <= 10) {
      playSound('tick', soundSurface);
    } else if (fullTick) {
      playSound('softTick', soundSurface);
    }
  }, [secondsLeft, soundSurface, phase, isPaused, fullTick, questionId]);

  if (phase !== 'QUESTION') return null;

  if (size === 'tv') {
    return (
      <div
        className={`font-display tabular-nums text-3xl xl:text-4xl px-6 py-2.5 rounded-2xl flex items-center gap-2.5 border ${
          isPaused
            ? 'bg-[var(--bg-elevated)] border-[var(--border-strong)] text-[var(--ink-muted)]'
            : isLowTime
              ? 'bg-[var(--signal-wrong-bg)] border-[var(--signal-wrong)] text-[var(--signal-wrong)]'
              : 'bg-[var(--accent-surface)] border-[var(--accent-amber)]/60 text-[var(--accent-amber)]'
        }`}
      >
        {isPaused ? <Pause className="w-7 h-7" /> : <Clock className="w-7 h-7" />}
        <span>{secondsLeft}</span>
      </div>
    );
  }

  if (size === 'md') {
    return (
      <div
        className={`font-display tabular-nums text-lg px-3.5 py-1 rounded-xl flex items-center gap-1.5 border ${
          isPaused
            ? 'bg-[var(--bg-elevated)] border-[var(--border-hairline)] text-[var(--ink-muted)]'
            : isLowTime
              ? 'bg-[var(--signal-wrong-bg)] border-[var(--signal-wrong)] text-[var(--signal-wrong)]'
              : 'bg-[var(--accent-surface)] border-[var(--accent-amber)]/50 text-[var(--accent-amber)]'
        }`}
      >
        {isPaused ? <Pause className="w-4 h-4" /> : <Clock className="w-4 h-4" />}
        <span>{secondsLeft}с</span>
      </div>
    );
  }

  return (
    <div
      className={`font-display tabular-nums text-base px-3 py-1 rounded-xl flex items-center gap-1.5 ${
        isPaused
          ? 'bg-[var(--bg-elevated)] text-[var(--ink-muted)]'
          : isLowTime
            ? 'bg-[var(--signal-wrong-bg)] text-[var(--signal-wrong)]'
            : 'bg-[var(--bg-panel)] text-[var(--accent-amber)]'
      }`}
    >
      {isPaused ? <Pause className="w-3.5 h-3.5" /> : <Clock className="w-3.5 h-3.5" />}
      <span>{secondsLeft}</span>
    </div>
  );
}

export function CountdownProgressBar({
  remainingMs,
  timeLimitMs,
  isPaused,
  phase,
  serverTime,
  heightClass = 'h-1'
}) {
  const displayMs = useCountdown(remainingMs, isPaused, phase, serverTime);
  if (phase !== 'QUESTION') return null;

  const secondsLeft = Math.ceil(displayMs / 1000);
  const ratio =
    timeLimitMs > 0 ? Math.max(0, Math.min(1, displayMs / timeLimitMs)) : 0;
  const isLowTime = secondsLeft <= 5 && !isPaused;

  return (
    <div className={`${heightClass} bg-[var(--bg-panel)] w-full overflow-hidden`}>
      <div
        className="h-full w-full origin-left transition-transform duration-100 ease-linear"
        style={{
          transform: `scaleX(${ratio})`,
          backgroundColor: isLowTime ? 'var(--signal-wrong)' : 'var(--accent-amber)'
        }}
      />
    </div>
  );
}
