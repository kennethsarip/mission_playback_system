import { useCallback, useEffect, useState } from 'react';
import { api } from 'api/client';
import type { RunsPage } from 'api/types';

/** One page of `GET /runs`, newest first, with Older/Newer navigation over its keyset cursors.
 *
 *  The API's cursors only go forward, so the cursors of the pages already visited are kept as a
 *  stack: Newer pops back to the previous one. Nothing polls: the list changes only when the
 *  user pages or refreshes. */
export function useRunHistory() {
  const [cursors, setCursors] = useState<(string | undefined)[]>([undefined]);
  const [reloads, setReloads] = useState(0);
  const [page, setPage] = useState<RunsPage | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);
  const cursor = cursors[cursors.length - 1];

  useEffect(() => {
    let live = true; // a late response for a page the user has left is dropped
    setLoading(true);
    setError(null);
    api
      .listRuns({ cursor })
      .then((next) => live && setPage(next))
      .catch((err: Error) => live && setError(err.message))
      .finally(() => live && setLoading(false));
    return () => {
      live = false;
    };
  }, [cursor, reloads]);

  const nextCursor = page?.next_cursor ?? null;
  const older = useCallback(() => {
    if (nextCursor) setCursors((stack) => [...stack, nextCursor]);
  }, [nextCursor]);
  const newer = useCallback(() => setCursors((stack) => (stack.length > 1 ? stack.slice(0, -1) : stack)), []);
  const reload = useCallback(() => setReloads((n) => n + 1), []);

  return {
    runs: page?.items ?? null,
    error,
    loading,
    hasOlder: nextCursor !== null,
    hasNewer: cursors.length > 1,
    older,
    newer,
    reload,
  };
}
