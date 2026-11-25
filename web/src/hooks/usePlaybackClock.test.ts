import { act, renderHook } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { Timeline } from 'playback/clock';
import { usePlaybackClock } from './usePlaybackClock';

describe('usePlaybackClock', () => {
  let callbacks: Map<number, FrameRequestCallback>;
  let nextId: number;

  beforeEach(() => {
    callbacks = new Map();
    nextId = 1;
    vi.stubGlobal('requestAnimationFrame', (cb: FrameRequestCallback) => {
      callbacks.set(nextId, cb);
      return nextId++;
    });
    vi.stubGlobal('cancelAnimationFrame', (id: number) => callbacks.delete(id));
  });

  afterEach(() => vi.unstubAllGlobals());

  /** Runs one animation frame at wall-clock `ms`. */
  const frameAt = (ms: number) =>
    act(() => {
      const pending = [...callbacks.values()];
      callbacks.clear();
      pending.forEach((cb) => cb(ms));
    });

  it('advances with real elapsed time on every animation frame', () => {
    const line: Timeline = { start: 0, frontier: 100, finished: false, rate: 10 };
    const { result } = renderHook(() => usePlaybackClock(line));
    frameAt(1000); // the first frame only records the timestamp
    expect(result.current.state.time).toBe(0);
    frameAt(1500);
    expect(result.current.state.time).toBe(5);
    act(() => result.current.setSpeed(2));
    frameAt(2000);
    expect(result.current.state.time).toBe(15);
  });

  it('stops scheduling frames when paused and resumes on play', () => {
    const line: Timeline = { start: 0, frontier: 100, finished: false, rate: 10 };
    const { result } = renderHook(() => usePlaybackClock(line));
    frameAt(0);
    act(() => result.current.pause());
    expect(callbacks.size).toBe(0);
    act(() => result.current.seek(42));
    expect(result.current.state.time).toBe(42);
    act(() => result.current.play());
    frameAt(5000); // a long pause doesn't jump the cursor
    frameAt(5100);
    expect(result.current.state.time).toBe(43);
  });

  it('uses the newest timeline without restarting', () => {
    let line: Timeline = { start: 0, frontier: 1, finished: false, rate: 10 };
    const { result, rerender } = renderHook(() => usePlaybackClock(line));
    frameAt(0);
    frameAt(1000);
    expect(result.current.state.time).toBe(1); // waiting at the frontier
    line = { ...line, frontier: 50 };
    rerender();
    frameAt(2000);
    expect(result.current.state.time).toBe(11);
  });

  it('cancels its frame on unmount', () => {
    const line: Timeline = { start: 0, frontier: 100, finished: false, rate: 10 };
    const { unmount } = renderHook(() => usePlaybackClock(line));
    unmount();
    expect(callbacks.size).toBe(0);
  });
});
