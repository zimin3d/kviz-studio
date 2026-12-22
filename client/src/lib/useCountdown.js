import { useEffect, useState } from 'react';

export function useCountdown(remainingMs, isPaused, phase, serverTime) {
  const [displayMs, setDisplayMs] = useState(remainingMs || 0);

  useEffect(() => {
    if (phase !== 'QUESTION') {
      setDisplayMs(0);
      return;
    }

    const baseRemaining = Math.max(0, remainingMs || 0);
    setDisplayMs(baseRemaining);

    if (isPaused) return;

    const syncedAt = performance.now();
    const tick = () => {
      const elapsed = performance.now() - syncedAt;
      setDisplayMs(Math.max(0, baseRemaining - elapsed));
    };

    const interval = setInterval(tick, 100);
    return () => clearInterval(interval);
  }, [remainingMs, isPaused, phase, serverTime]);

  return displayMs;
}
