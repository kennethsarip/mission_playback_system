import { act, renderHook } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { useThrottled } from './useThrottled';

describe('useThrottled', () => {
  beforeEach(() => {
    vi.useFakeTimers();
    vi.setSystemTime(10_000);
  });

  afterEach(() => vi.useRealTimers());

  it('updates at most once per interval, ending on the latest value', () => {
    const { result, rerender } = renderHook(({ v }) => useThrottled(v, 50), { initialProps: { v: 1 } });
    expect(result.current).toBe(1);
    rerender({ v: 2 }); // within 50 ms of the first value
    rerender({ v: 3 });
    rerender({ v: 4 });
    expect(result.current).toBe(1);
    act(() => vi.advanceTimersByTime(49));
    expect(result.current).toBe(1);
    act(() => vi.advanceTimersByTime(1));
    expect(result.current).toBe(4); // the latest value lands, not an intermediate one
  });

  it('updates at once after a quiet interval', () => {
    const { result, rerender } = renderHook(({ v }) => useThrottled(v, 50), { initialProps: { v: 1 } });
    act(() => vi.advanceTimersByTime(200));
    rerender({ v: 7 });
    expect(result.current).toBe(7);
  });
});
