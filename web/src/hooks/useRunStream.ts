import { useEffect, useState } from 'react';
import { api } from 'api/client';
import type { Frame, RunStatus } from 'api/types';
import type { RunBuffer } from 'playback/runBuffer';

export type StreamState = {
  status: RunStatus | null;
  /** The run's failure message (from the server's `error` event). */
  error: string | null;
  /** false while the browser is reconnecting. */
  connected: boolean;
};

export const STATUSES: ReadonlySet<string> = new Set(['queued', 'running', 'succeeded', 'failed', 'cancelled']);
/** Retry delay when the browser has given up on the stream (it retries by itself otherwise). */
export const REOPEN_MS = 3000;

/** The JSON object in an SSE message, or null if it is anything else. */
export function parse(event: Event): Record<string, unknown> | null {
  try {
    const data: unknown = JSON.parse((event as MessageEvent<string>).data);
    return typeof data === 'object' && data !== null ? (data as Record<string, unknown>) : null;
  } catch {
    return null;
  }
}

const statusOf = (data: Record<string, unknown> | null): RunStatus | null =>
  typeof data?.status === 'string' && STATUSES.has(data.status) ? (data.status as RunStatus) : null;

/**
 * Streams a run's frames (GET /runs/{id}/stream) into `buffer` until the run finishes.
 *
 * The browser's EventSource reconnects by itself and sends Last-Event-ID, so the server resumes
 * after the last frame received. If the browser gives up (the API answered a reconnect with an
 * error, e.g. a proxy's 502 while it restarts), a new EventSource is opened after REOPEN_MS; it
 * can't send Last-Event-ID, so the server replays from the start and the buffer drops what it
 * already has. Either way the buffer ends up with every frame exactly once.
 */
export function useRunStream(runId: string, buffer: RunBuffer | null): StreamState {
  const [state, setState] = useState<StreamState>({ status: null, error: null, connected: false });

  useEffect(() => {
    if (buffer === null) return;
    let source: EventSource | null = null;
    let reopen: ReturnType<typeof setTimeout> | undefined;
    let finished = false;

    const update = (change: Partial<StreamState>) => setState((s) => ({ ...s, ...change }));
    const finish = (change: Partial<StreamState>) => {
      // Close, or the browser would reconnect to the stream the server just ended, forever.
      finished = true;
      source?.close();
      update({ ...change, connected: false });
    };

    const open = () => {
      const es = new EventSource(api.streamUrl(runId));
      source = es;
      es.onopen = () => update({ connected: true });
      es.addEventListener('status', (e) => {
        const status = statusOf(parse(e));
        if (status) update({ status });
      });
      es.addEventListener('frames', (e) => {
        const frames = parse(e)?.frames;
        if (Array.isArray(frames)) buffer.add(frames as Frame[]);
      });
      es.addEventListener('done', (e) => {
        const status = statusOf(parse(e));
        finish(status ? { status } : {});
      });
      // The server's `event: error` (the run failed) and the browser's own connection errors share
      // the name "error"; only the server's carries data.
      es.addEventListener('error', (e) => {
        if (typeof (e as MessageEvent).data === 'string') {
          const data = parse(e);
          finish({ status: statusOf(data) ?? 'failed', error: String(data?.error ?? 'run failed') });
        } else if (!finished) {
          update({ connected: false });
          if (es.readyState === EventSource.CLOSED) reopen = setTimeout(open, REOPEN_MS);
        }
      });
    };

    open();
    return () => {
      finished = true;
      clearTimeout(reopen);
      source?.close();
    };
  }, [runId, buffer]);

  return state;
}
