import { describe, expect, it } from 'vitest';
import type { RunStats } from 'api/types';
import { bodiesLabel, formatDrift, HIGH_DRIFT, isHighDrift } from './format';

const stats = (energy_drift_rel: number): RunStats => ({ energy_drift_rel, closest_approach: null });

describe('formatDrift', () => {
  it('shows two significant figures in scientific notation', () => {
    expect(formatDrift(stats(8.7123e-6))).toBe('8.7e-6');
    expect(formatDrift(stats(0.0123))).toBe('1.2e-2');
    expect(formatDrift(stats(3))).toBe('3.0e+0');
  });

  it('shows an exact zero as 0', () => {
    expect(formatDrift(stats(0))).toBe('0');
  });

  it('shows a dash when the run has no stats yet', () => {
    expect(formatDrift(null)).toBe('—');
  });
});

describe('isHighDrift', () => {
  it('flags drift above the threshold only', () => {
    expect(isHighDrift(stats(HIGH_DRIFT * 1.01))).toBe(true);
    expect(isHighDrift(stats(HIGH_DRIFT))).toBe(false);
    expect(isHighDrift(stats(1e-9))).toBe(false);
    expect(isHighDrift(null)).toBe(false);
  });
});

describe('bodiesLabel', () => {
  it('lists up to three bodies', () => {
    expect(bodiesLabel(['Earth'])).toBe('Earth');
    expect(bodiesLabel(['A', 'B', 'C'])).toBe('A, B, C');
  });

  it('summarises the rest of a long list', () => {
    expect(bodiesLabel(['A', 'B', 'C', 'D'])).toBe('A, B, C +1 more');
    expect(bodiesLabel(Array.from({ length: 32 }, (_, i) => `P${i}`))).toBe('P0, P1, P2 +29 more');
  });
});
