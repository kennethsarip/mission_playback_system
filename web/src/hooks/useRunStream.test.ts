import { act, renderHook } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { API_URL } from 'config';
import type { Frame } from 'api/types';
import { RunBuffer } from 'playback/runBuffer';
import { FakeEventSource } from 'test/fakeEventSource';
import { REOPEN_MS, useRunStream } from './useRunStream';

const frame = (step: number): Frame => ({
  seq: step,
  agent_id: 'A',
  step,
  t_start: step,
  t_end: step,
  state: {
    position: { x: step, y: 0, z: 0 },
    velocity: { x: 0, y: 0, z: 0 },
    mass: 1,
    time: step,
    timeStep: 1,
  },
});
const frames = (from: number, to: number) =>
  Array.from({ length: to - from }, (_, k) => frame(from + k));

describe('useRunStream', () => {
  let buffer: RunBuffer;

  beforeEach(() => {
    FakeEventSource.instances = [];
    vi.stubGlobal('EventSource', FakeEventSource);
    buffer = new RunBuffer(['A'], 9);
  });

  afterEach(() => {
    vi.unstubAllGlobals();
    vi.useRealTimers();
  });

  const start = (b: RunBuffer | null = buffer) => renderHook(() => useRunStream('run-1', b));

  it('opens the run’s stream and tracks its status', () => {
    const { result } = start();
    const es = FakeEventSource.latest();
    expect(es.url).toBe(`${API_URL}/runs/run-1/stream`);
    expect(result.current).toEqual({ status: null, error: null, connected: false });
    act(() => es.open());
    act(() => es.emit('status', { status: 'running' }));
    expect(result.current).toEqual({ status: 'running', error: null, connected: true });
  });

  it('waits for a buffer before opening anything', () => {
    start(null);
    expect(FakeEventSource.instances).toHaveLength(0);
  });

  it('puts streamed frames in the buffer', () => {
    start();
    const es = FakeEventSource.latest();
    act(() => es.emit('frames', { frames: frames(0, 3) }, '2'));
    act(() => es.emit('frames', { frames: frames(3, 5) }, '4'));
    expect(buffer.prefix).toBe(5);
  });

  it('ends on done, and closes so the browser does not reconnect', () => {
    const { result } = start();
    const es = FakeEventSource.latest();
    act(() => es.open());
    act(() => es.emit('done', { status: 'succeeded' }));
    expect(result.current).toEqual({ status: 'succeeded', error: null, connected: false });
    expect(es.readyState).toBe(FakeEventSource.CLOSED);
  });

  it('ends on the server’s error event with the run’s error', () => {
    const { result } = start();
    const es = FakeEventSource.latest();
    act(() => es.emit('error', { status: 'failed', error: 'RuntimeError: boom' }));
    expect(result.current).toEqual({ status: 'failed', error: 'RuntimeError: boom', connected: false });
    expect(es.readyState).toBe(FakeEventSource.CLOSED);
  });

  it('treats a dropped connection as a reconnect, not the end of the run', () => {
    vi.useFakeTimers();
    const { result } = start();
    const es = FakeEventSource.latest();
    act(() => es.open());
    act(() => es.emit('status', { status: 'running' }));
    act(() => es.fail()); // the browser retries by itself, with Last-Event-ID
    expect(result.current).toEqual({ status: 'running', error: null, connected: false });
    act(() => vi.advanceTimersByTime(REOPEN_MS * 2));
    expect(FakeEventSource.instances).toHaveLength(1);
    act(() => es.open());
    expect(result.current.connected).toBe(true);
  });

  it('reopens after the browser gives up, without duplicating frames', () => {
    vi.useFakeTimers();
    start();
    const first = FakeEventSource.latest();
    act(() => first.emit('frames', { frames: frames(0, 4) }));
    act(() => first.fail(true));
    act(() => vi.advanceTimersByTime(REOPEN_MS - 1));
    expect(FakeEventSource.instances).toHaveLength(1);
    act(() => vi.advanceTimersByTime(1));
    const second = FakeEventSource.latest();
    expect(second).not.toBe(first);
    // A new EventSource can't send Last-Event-ID, so the server replays from the start.
    const added = vi.spyOn(buffer, 'add');
    act(() => second.emit('frames', { frames: frames(0, 6) }));
    expect(added).toHaveReturnedWith(2);
    expect(buffer.prefix).toBe(6);
  });

  it('ignores malformed events', () => {
    const { result } = start();
    const es = FakeEventSource.latest();
    act(() => {
      es.emit('status', { status: 'exploded' });
      es.emit('frames', { frames: 'nope' });
      es.emit('frames', null);
    });
    expect(result.current.status).toBeNull();
    expect(buffer.maxStep).toBe(-1);
  });

  it('closes the stream and any pending reopen on unmount', () => {
    vi.useFakeTimers();
    const { unmount } = start();
    const es = FakeEventSource.latest();
    act(() => es.fail(true));
    unmount();
    act(() => vi.advanceTimersByTime(REOPEN_MS * 2));
    expect(FakeEventSource.instances).toHaveLength(1);
    expect(es.readyState).toBe(FakeEventSource.CLOSED);
  });
});
