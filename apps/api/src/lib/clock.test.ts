import { describe, expect, it } from 'vitest';
import { type Clock, FakeClock, SystemClock } from './clock.js';

function runClockContractTests(name: string, createClock: () => Clock): void {
  describe(`Clock contract: ${name}`, () => {
    it('returns a valid Date instance without mutating internal state when mutated', () => {
      const clock = createClock();
      const first = clock.now();
      expect(first).toBeInstanceOf(Date);
      expect(Number.isNaN(first.getTime())).toBe(false);
      first.setUTCFullYear(1999);
      expect(clock.now().getUTCFullYear()).not.toBe(1999);
    });
  });
}

runClockContractTests('SystemClock', () => new SystemClock());
runClockContractTests('FakeClock', () => new FakeClock());

describe('FakeClock controls', () => {
  it('advances deterministically', () => {
    const initial = new Date('2026-06-01T10:00:00.000Z');
    const clock = new FakeClock(initial);
    clock.advanceByMs(60_000);
    expect(clock.now().toISOString()).toBe('2026-06-01T10:01:00.000Z');
  });
});
