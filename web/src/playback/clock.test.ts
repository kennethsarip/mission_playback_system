import { describe, expect, it } from 'vitest';
import {
  type ClockState,
  initialClock,
  mergeTimelines,
  pause,
  play,
  rateFor,
  seek,
  setFollowLive,
  setSpeed,
  STEPS_PER_SECOND,
  type Timeline,
  tick,
} from './clock';

const LIVE: Timeline = { start: 0, frontier: 10, finished: false, rate: 2 };
const DONE: Timeline = { ...LIVE, finished: true };
const at = (time: number, change: Partial<ClockState> = {}): ClockState => ({
  ...initialClock(),
  time,
  ...change,
});

describe('playback clock', () => {
  it('starts playing at the start, at 1×, not following live', () => {
    expect(initialClock(3)).toEqual({ time: 3, playing: true, speed: 1, followLive: false });
  });

  it('advances by elapsed seconds × rate × speed', () => {
    expect(tick(at(1), 0.5, LIVE).time).toBe(2);
    expect(tick(setSpeed(at(1), 4), 0.5, LIVE).time).toBe(5);
    expect(tick(setSpeed(at(1), 0.25), 1, LIVE).time).toBe(1.5);
  });

  it('waits at the frontier of a live run', () => {
    const s = tick(at(9), 5, LIVE);
    expect(s).toEqual(at(10));
    expect(tick(s, 1, LIVE)).toBe(s); // unchanged: no re-render while waiting
    expect(tick(s, 1, { ...LIVE, frontier: 12 }).time).toBe(12);
  });

  it('stops at the end of a finished run, and play starts over', () => {
    const s = tick(at(9), 5, DONE);
    expect(s).toEqual(at(10, { playing: false }));
    expect(play(s, DONE)).toEqual(at(0));
    expect(play(at(4, { playing: false }), DONE)).toEqual(at(4));
  });

  it('does not move while paused', () => {
    const s = pause(at(4));
    expect(tick(s, 10, LIVE)).toBe(s);
  });

  it('follows the newest data while live, then hands back control when the run ends', () => {
    let s = setFollowLive(pause(at(2)), true, LIVE);
    expect(s).toEqual(at(10, { followLive: true }));
    s = tick(s, 0.1, { ...LIVE, frontier: 15 });
    expect(s.time).toBe(15);
    s = tick(s, 0.1, { ...DONE, frontier: 16 });
    expect(s).toEqual(at(16, { playing: false }));
    expect(setFollowLive(at(3, { followLive: true }), false, LIVE)).toEqual(at(3));
  });

  it('seeks within the timeline and leaves follow-live', () => {
    const following = setFollowLive(at(0), true, LIVE);
    expect(seek(following, 4, LIVE)).toEqual(at(4));
    expect(seek(at(4), -3, LIVE).time).toBe(0);
    expect(seek(at(4), 99, LIVE).time).toBe(10);
    expect(seek(at(4), 3, { ...LIVE, start: 5 }).time).toBe(5);
    expect(seek(pause(at(1)), 5, LIVE).playing).toBe(false);
  });

  it('pausing leaves follow-live', () => {
    expect(pause(setFollowLive(at(0), true, LIVE))).toEqual(at(10, { playing: false }));
  });

  it('plays 1× at the run’s initial step rate', () => {
    expect(rateFor(0.01)).toBeCloseTo(0.01 * STEPS_PER_SECOND);
    expect(rateFor(null)).toBe(1);
    expect(rateFor(0)).toBe(1);
  });
});

describe('mergeTimelines', () => {
  const line = (start: number, frontier: number, finished: boolean): Timeline => ({ start, frontier, finished, rate: 1 });

  it('spans from the earliest start to the latest frontier', () => {
    const merged = mergeTimelines([
      { line: line(0, 50, true), stepLength: 1 },
      { line: line(-2, 80, true), stepLength: 1 },
    ]);
    expect([merged.start, merged.frontier]).toEqual([-2, 80]);
  });

  it('is finished only when every run is', () => {
    const done = { line: line(0, 50, true), stepLength: 1 };
    const live = { line: line(0, 20, false), stepLength: 1 };
    expect(mergeTimelines([done, live]).finished).toBe(false);
    expect(mergeTimelines([live, done]).finished).toBe(false);
    expect(mergeTimelines([done, done]).finished).toBe(true);
  });

  it('plays at the pace of the run with the finer steps, ignoring runs with no steps yet', () => {
    const parts = [
      { line: line(0, 50, true), stepLength: 0.5 },
      { line: line(0, 50, true), stepLength: null },
      { line: line(0, 50, true), stepLength: 0.02 },
    ];
    expect(mergeTimelines(parts).rate).toBe(rateFor(0.02));
  });

  it('falls back to the default rate until some run has two steps', () => {
    const parts = [
      { line: line(0, 0, false), stepLength: null },
      { line: line(0, 0, false), stepLength: null },
    ];
    expect(mergeTimelines(parts).rate).toBe(rateFor(null));
  });
});
