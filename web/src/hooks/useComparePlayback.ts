import { useMemo } from 'react';
import { FINISHED } from 'api/types';
import { mergeTimelines } from 'playback/clock';
import { usePlaybackClock } from './usePlaybackClock';
import { type RunSource, useRunCursor, useRunSource } from './useRunPlayback';

const stepLength = (source: RunSource) => source.loaded?.buffer.initialStepLength(100) ?? null;

/** Two runs on one playback clock: both are shown at the same simulation time, whatever their
 *  step sizes, so scrubbing or playing moves them together. */
export function useComparePlayback(a: string, b: string) {
  const runA = useRunSource(a);
  const runB = useRunSource(b);
  const [lengthA, lengthB] = [stepLength(runA), stepLength(runB)];
  const timeline = useMemo(
    () =>
      mergeTimelines([
        { line: runA.timeline, stepLength: lengthA },
        { line: runB.timeline, stepLength: lengthB },
      ]),
    [runA.timeline, runB.timeline, lengthA, lengthB],
  );
  const clock = usePlaybackClock(timeline);
  const stepA = useRunCursor(runA, clock.state.time);
  const stepB = useRunCursor(runB, clock.state.time);
  const live = [runA.status, runB.status].some((s) => s === null || !FINISHED.has(s));
  // Each buffer's version only grows, so the sum changes whenever either run gets frames.
  const version = runA.version + runB.version;
  return { runs: [runA, runB] as const, steps: [stepA, stepB] as const, timeline, clock, live, version };
}
