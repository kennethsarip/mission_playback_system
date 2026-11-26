import { useEffect, useMemo, useState } from 'react';
import { ApiError, api } from 'api/client';
import { FINISHED, type Run, type RunStatus } from 'api/types';
import { rateFor, type Timeline } from 'playback/clock';
import { RunBuffer } from 'playback/runBuffer';
import { strideFor } from 'playback/series';
import { useBufferVersion } from './useBufferVersion';
import { usePlaybackClock } from './usePlaybackClock';
import { useRunStream } from './useRunStream';

/** A finished run longer than this many steps gets a thinned overview before its detail. */
export const OVERVIEW_MIN_STEPS = 3000;
export const OVERVIEW_POINTS = 1000;
/** Steps fetched from /frames when the cursor lands where nothing is loaded. */
export const WINDOW_STEPS = 500;
const PAGE_LIMIT = 10_000;

type Loaded = { run: Run; buffer: RunBuffer; masses: number[] };

/** Fetches every page of `GET /runs/{id}/frames?stride=…` into the buffer. */
async function loadOverview(runId: string, buffer: RunBuffer, stride: number, live: () => boolean) {
  let after: number | undefined;
  do {
    const page = await api.frames(runId, { stride, limit: PAGE_LIMIT, after_seq: after });
    if (!live()) return;
    buffer.add(page.frames);
    after = page.next_seq ?? undefined;
  } while (after !== undefined);
}

/** Everything known about one run: the run, its frames (streamed, plus an overview), its status
 *  and its timeline. Clock-independent, so a page can put several runs on one clock. */
export function useRunSource(runId: string) {
  const [loaded, setLoaded] = useState<Loaded | null>(null);
  const [loadError, setLoadError] = useState<ApiError | null>(null);
  // A failed overview or scrub fetch isn't fatal (the stream still delivers every frame): it's
  // reported, and the next scrub tries again.
  const [fetchError, setFetchError] = useState<string | null>(null);

  useEffect(() => {
    let live = true;
    setLoaded(null);
    setLoadError(null);
    setFetchError(null);
    api
      .getRun(runId)
      .then((run) => {
        if (!live) return;
        const buffer = new RunBuffer(run.agent_ids, run.iterations);
        const masses = run.agent_ids.map((id) => run.scenario.agents[id]?.mass ?? 0);
        setLoaded({ run, buffer, masses });
        const steps = Math.floor(run.progress.frames_written / Math.max(run.agent_ids.length, 1));
        if (FINISHED.has(run.status) && steps > OVERVIEW_MIN_STEPS) {
          loadOverview(runId, buffer, strideFor(steps, OVERVIEW_POINTS), () => live).catch(
            (err: unknown) => live && setFetchError(`overview: ${(err as Error).message}`),
          );
        }
      })
      .catch((err: unknown) => {
        if (live) setLoadError(err instanceof ApiError ? err : new ApiError(0, { error: String(err) }));
      });
    return () => {
      live = false;
    };
  }, [runId]);

  const buffer = loaded?.buffer ?? null;
  const stream = useRunStream(runId, buffer);
  const version = useBufferVersion(buffer);
  const status: RunStatus | null = stream.status ?? loaded?.run.status ?? null;
  const finished = status !== null && FINISHED.has(status);

  // A run watched live gets its stats (and final progress) only when it ends: re-read it once
  // when the stream says it has finished, not on a timer.
  const loadedStatus = loaded?.run.status;
  useEffect(() => {
    if (!finished || loadedStatus === undefined || FINISHED.has(loadedStatus)) return;
    let live = true;
    api
      .getRun(runId)
      .then((run) => live && setLoaded((l) => (l ? { ...l, run } : l)))
      .catch((err: unknown) => live && setFetchError(`run: ${(err as Error).message}`));
    return () => {
      live = false;
    };
  }, [finished, loadedStatus, runId]);

  const timeline: Timeline = useMemo(() => {
    void version; // the buffer is mutable: recompute whenever it reports new frames
    // Nothing to play yet: the cursor waits at 0 (even for a finished run, whose frames are coming).
    if (!buffer || buffer.maxStep < 0) return { start: 0, frontier: 0, finished: false, rate: 1 };
    const start = buffer.time[buffer.completeRuns()[0][0]];
    const newest = buffer.time[buffer.maxStep];
    // A finished run's whole range is scrubbable even before its frames have all arrived.
    const known = finished ? (loaded?.run.progress.t_max ?? newest) : newest;
    return {
      start,
      frontier: Math.max(newest, known),
      finished,
      rate: rateFor(buffer.initialStepLength(100)),
    };
  }, [buffer, version, finished, loaded]);

  // Steps the server has: a finished run's count from when the page loaded (or more, if it
  // finished while we watched); a live run only has what the stream has delivered.
  const received = (buffer?.maxStep ?? -1) + 1;
  const agents = Math.max(buffer?.agentIds.length ?? 1, 1);
  const knownSteps = finished
    ? Math.max(Math.floor((loaded?.run.progress.frames_written ?? 0) / agents), received)
    : received;

  return { runId, loaded, loadError, fetchError, setFetchError, stream, status, timeline, version, knownSteps };
}

export type RunSource = ReturnType<typeof useRunSource>;

/** The step `source` shows at clock time `time`. Scrubbing to where nothing is loaded fetches a
 *  window of frames from there. */
export function useRunCursor(source: RunSource, time: number): number {
  const { runId, version, knownSteps, setFetchError } = source;
  const buffer = source.loaded?.buffer ?? null;
  const step = useMemo(() => {
    void version;
    return buffer ? buffer.locate(time) : -1;
  }, [buffer, version, time]);

  // Only holes ahead of the stream: the step right after its in-order prefix is on its way.
  const gap = buffer ? buffer.missingAt(time, knownSteps) : null;
  const missing = buffer && gap !== null && gap > buffer.prefix ? gap : null;
  // The window starts at the step shown (so it covers the missing one after it), or at the start.
  const fromT = buffer && missing !== null && step >= 0 ? buffer.time[step] : undefined;
  useEffect(() => {
    // Runs once per missing step, not on every clock tick.
    if (missing === null || !buffer) return;
    let live = true;
    api
      .frames(runId, { from_t: fromT, limit: WINDOW_STEPS * buffer.agentIds.length })
      .then((page) => {
        buffer.add(page.frames);
        if (live) setFetchError(null);
      })
      .catch((err: unknown) => live && setFetchError(`frames: ${(err as Error).message}`));
    return () => {
      live = false;
    };
  }, [missing, fromT, buffer, runId, setFetchError]);

  return step;
}

/** Everything the playback page shows for one run: its source, the shared clock, the cursor. */
export function useRunPlayback(runId: string) {
  const source = useRunSource(runId);
  const clock = usePlaybackClock(source.timeline);
  const step = useRunCursor(source, clock.state.time);
  const { loaded, loadError, fetchError, stream, status, timeline, version } = source;
  return { loaded, loadError, fetchError, stream, status, timeline, clock, step, version };
}
