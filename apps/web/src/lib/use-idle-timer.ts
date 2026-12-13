import { useCallback, useEffect, useRef, useState } from 'react';

export interface UseIdleTimerOptions {
  readonly enabled: boolean;
  readonly timeoutMs?: number;
  readonly warningWindowMs?: number;
  readonly onIdle: () => void;
}

export interface IdleTimerState {
  readonly isWarningVisible: boolean;
  readonly secondsRemaining: number;
  readonly resetTimer: () => void;
}

const ACTIVITY_EVENTS: readonly (keyof WindowEventMap)[] = [
  'mousemove',
  'keydown',
  'mousedown',
  'touchstart',
  'scroll',
];

/**
 * Tracks user inactivity to enforce SEC-WEB-03 (default 15-minute idle timeout with 60s warning).
 */
export function useIdleTimer(options: UseIdleTimerOptions): IdleTimerState {
  const timeoutMs = options.timeoutMs ?? 15 * 60 * 1000;
  const warningWindowMs = options.warningWindowMs ?? 60 * 1000;

  const [isWarningVisible, setIsWarningVisible] = useState(false);
  const [secondsRemaining, setSecondsRemaining] = useState(Math.ceil(warningWindowMs / 1000));

  const lastActivityRef = useRef<number>(Date.now());
  const onIdleRef = useRef(options.onIdle);
  onIdleRef.current = options.onIdle;

  const resetTimer = useCallback((): void => {
    lastActivityRef.current = Date.now();
    setIsWarningVisible(false);
    setSecondsRemaining(Math.ceil(warningWindowMs / 1000));
  }, [warningWindowMs]);

  useEffect(() => {
    if (!options.enabled) {
      setIsWarningVisible(false);
      return;
    }

    lastActivityRef.current = Date.now();

    const handleActivity = (): void => {
      if (Date.now() - lastActivityRef.current < timeoutMs - warningWindowMs) {
        lastActivityRef.current = Date.now();
      }
    };

    for (const evt of ACTIVITY_EVENTS) {
      window.addEventListener(evt, handleActivity, { passive: true });
    }

    const intervalId = window.setInterval(() => {
      const elapsed = Date.now() - lastActivityRef.current;
      const remainingMs = timeoutMs - elapsed;

      if (remainingMs <= 0) {
        setIsWarningVisible(false);
        onIdleRef.current();
        return;
      }

      if (remainingMs <= warningWindowMs) {
        setIsWarningVisible(true);
        setSecondsRemaining(Math.max(1, Math.ceil(remainingMs / 1000)));
      }
    }, 1000);

    return () => {
      for (const evt of ACTIVITY_EVENTS) {
        window.removeEventListener(evt, handleActivity);
      }
      window.clearInterval(intervalId);
    };
  }, [options.enabled, timeoutMs, warningWindowMs]);

  return { isWarningVisible, secondsRemaining, resetTimer };
}
