// The shared playback clock as pure functions: every chart reads the same `time`, and the hook
// (hooks/usePlaybackClock.ts) only feeds these with animation-frame timestamps.

export const SPEEDS = [0.25, 0.5, 1, 2, 4, 8] as const;
/** 1× plays this many of the run's initial steps per second. */
export const STEPS_PER_SECOND = 120;

export type ClockState = {
  /** Current simulation time: the cursor every chart shows. */
  time: number;
  playing: boolean;
  speed: number;
  /** Pin the cursor to the newest data while the run computes. */
  followLive: boolean;
};

export type Timeline = {
  /** Earliest time (the initial state). */
  start: number;
  /** Latest time with data: the cursor can't pass it. */
  frontier: number;
  /** No more data will arrive: playback stops at the frontier instead of waiting there. */
  finished: boolean;
  /** Simulation time per wall-clock second at 1×. */
  rate: number;
};

export const initialClock = (start = 0): ClockState => ({
  time: start,
  playing: true,
  speed: 1,
  followLive: false,
});

/** Advances the clock by `seconds` of wall-clock time. */
export function tick(state: ClockState, seconds: number, line: Timeline): ClockState {
  if (state.followLive) {
    if (line.finished) return { ...state, time: line.frontier, followLive: false, playing: false };
    return state.time === line.frontier ? state : { ...state, time: line.frontier };
  }
  if (!state.playing) return state;
  // At the frontier of a live run the cursor waits for data rather than stopping.
  const time = Math.min(state.time + seconds * line.rate * state.speed, line.frontier);
  const ended = line.finished && time >= line.frontier;
  if (time === state.time && !ended) return state;
  return { ...state, time, playing: !ended };
}

/** Moving the cursor by hand leaves follow-live mode. */
export function seek(state: ClockState, time: number, line: Timeline): ClockState {
  const clamped = Math.max(line.start, Math.min(time, line.frontier));
  return { ...state, time: clamped, followLive: false };
}

export function play(state: ClockState, line: Timeline): ClockState {
  // Play at the end of a finished run starts over.
  const atEnd = line.finished && state.time >= line.frontier;
  return { ...state, playing: true, time: atEnd ? line.start : state.time };
}

export const pause = (state: ClockState): ClockState => ({ ...state, playing: false, followLive: false });

export const setSpeed = (state: ClockState, speed: number): ClockState => ({ ...state, speed });

export function setFollowLive(state: ClockState, on: boolean, line: Timeline): ClockState {
  return on
    ? { ...state, followLive: true, playing: true, time: line.frontier }
    : { ...state, followLive: false };
}

/** Sim time per second at 1×, from the run's early step length; 1 until two steps exist. */
export function rateFor(initialStepLength: number | null): number {
  return initialStepLength && initialStepLength > 0 ? initialStepLength * STEPS_PER_SECOND : 1;
}

/**
 * One timeline for several runs on one clock (compare): it spans every run, ends only when every
 * run has, and plays at the pace of the run with the finest initial steps, so none of them skips
 * detail. A run past its own end keeps showing its last state.
 */
export function mergeTimelines(parts: { line: Timeline; stepLength: number | null }[]): Timeline {
  const known = parts.map((p) => p.stepLength).filter((l): l is number => l !== null && l > 0);
  return {
    start: Math.min(...parts.map((p) => p.line.start)),
    frontier: Math.max(...parts.map((p) => p.line.frontier)),
    finished: parts.every((p) => p.line.finished),
    rate: rateFor(known.length ? Math.min(...known) : null),
  };
}
