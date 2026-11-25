import { useEffect, useRef, useState } from 'react';
import { ApiError, api } from 'api/client';
import type { RunSummary, Sweep } from 'api/types';
import { thumbnailPolylines, thumbnailStride } from 'playback/thumbnail';
import { parse, REOPEN_MS, STATUSES } from './useRunStream';

/** Thumbnails are drawn from about this many steps of each run. */
export const THUMB_POINTS = 150;
/** Runs whose frames are worth a picture: they ran (a failed run's partial path would mislead). */
const PICTURED = new Set(['succeeded', 'cancelled']);

const isRunSummary = (value: unknown): value is RunSummary =>
  typeof value === 'object' &&
  value !== null &&
  typeof (value as RunSummary).id === 'string' &&
  STATUSES.has((value as RunSummary).status);

/**
 * A sweep and its runs, kept current by GET /sweeps/{id}/stream (one connection for every run),
 * plus a thumbnail (SVG polylines per body) for each run once it has finished.
 */
export function useSweep(sweepId: string) {
  const [sweep, setSweep] = useState<Sweep | null>(null);
  const [loadError, setLoadError] = useState<ApiError | null>(null);
  const [thumbs, setThumbs] = useState<Record<string, string[]>>({});
  const [thumbError, setThumbError] = useState<string | null>(null);
  const requested = useRef(new Set<string>());
  const loaded = sweep !== null;

  useEffect(() => {
    let live = true;
    setSweep(null);
    setLoadError(null);
    setThumbs({});
    requested.current = new Set();
    api
      .getSweep(sweepId)
      .then((s) => live && setSweep(s))
      .catch((err: unknown) => {
        if (live) setLoadError(err instanceof ApiError ? err : new ApiError(0, { error: String(err) }));
      });
    return () => {
      live = false;
    };
  }, [sweepId]);

  // Opened once the sweep is known; each `runs` event is the whole current state.
  useEffect(() => {
    if (!loaded) return;
    let source: EventSource | null = null;
    let reopen: ReturnType<typeof setTimeout> | undefined;
    let finished = false;
    const open = () => {
      const es = new EventSource(api.sweepStreamUrl(sweepId));
      source = es;
      es.addEventListener('runs', (e) => {
        const runs = parse(e)?.runs;
        if (Array.isArray(runs) && runs.every(isRunSummary)) setSweep((s) => (s ? { ...s, runs } : s));
      });
      es.addEventListener('done', () => {
        finished = true; // or the browser would reconnect to the stream the server just ended
        es.close();
      });
      es.addEventListener('error', () => {
        // The browser retries by itself unless it gave up (CLOSED): then open a new stream.
        if (!finished && es.readyState === EventSource.CLOSED) reopen = setTimeout(open, REOPEN_MS);
      });
    };
    open();
    return () => {
      finished = true;
      clearTimeout(reopen);
      source?.close();
    };
  }, [sweepId, loaded]);

  const runs = sweep?.runs;
  useEffect(() => {
    for (const run of runs ?? []) {
      if (!PICTURED.has(run.status) || run.progress.frames_written === 0 || requested.current.has(run.id)) continue;
      requested.current.add(run.id);
      const agents = Math.max(run.agent_ids.length, 1);
      const steps = Math.floor(run.progress.frames_written / agents);
      const stride = thumbnailStride(steps, THUMB_POINTS);
      api
        .frames(run.id, { stride, limit: (Math.floor(steps / stride) + 1) * agents })
        .then((page) => setThumbs((t) => ({ ...t, [run.id]: thumbnailPolylines(page.frames, run.agent_ids) })))
        .catch((err: Error) => {
          requested.current.delete(run.id); // the next update tries again
          setThumbError(err.message);
        });
    }
  }, [runs]);

  return { sweep, loadError, thumbs, thumbError };
}
