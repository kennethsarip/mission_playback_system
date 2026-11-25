import { act, renderHook } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { Frame } from 'api/types';
import { RunBuffer } from 'playback/runBuffer';
import { useBufferVersion } from './useBufferVersion';

const frame = (step: number): Frame => ({
  seq: step,
  agent_id: 'A',
  step,
  t_start: step,
  t_end: step,
  state: {
    position: { x: 0, y: 0, z: 0 },
    velocity: { x: 0, y: 0, z: 0 },
    mass: 1,
    time: step,
    timeStep: 1,
  },
});

describe('useBufferVersion', () => {
  let frameCallbacks: FrameRequestCallback[];

  beforeEach(() => {
    frameCallbacks = [];
    vi.stubGlobal('requestAnimationFrame', (cb: FrameRequestCallback) => frameCallbacks.push(cb));
    vi.stubGlobal('cancelAnimationFrame', vi.fn());
  });

  afterEach(() => vi.unstubAllGlobals());

  const nextFrame = () => act(() => frameCallbacks.splice(0).forEach((cb) => cb(0)));

  it('bumps once per animation frame, however many batches arrived', () => {
    const buffer = new RunBuffer(['A'], 9);
    const { result } = renderHook(() => useBufferVersion(buffer));
    expect(result.current).toBe(0);
    act(() => {
      buffer.add([frame(0)]);
      buffer.add([frame(1)]);
      buffer.add([frame(2)]);
    });
    expect(result.current).toBe(0);
    nextFrame();
    expect(result.current).toBe(1);
    nextFrame();
    expect(result.current).toBe(1);
    act(() => void buffer.add([frame(3)]));
    nextFrame();
    expect(result.current).toBe(2);
  });

  it('stops listening on unmount', () => {
    const buffer = new RunBuffer(['A'], 9);
    const { unmount } = renderHook(() => useBufferVersion(buffer));
    act(() => void buffer.add([frame(0)]));
    unmount();
    expect(cancelAnimationFrame).toHaveBeenCalled();
    buffer.add([frame(1)]);
    expect(frameCallbacks).toHaveLength(1);
  });
});
