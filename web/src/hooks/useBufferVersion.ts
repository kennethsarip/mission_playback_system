import { useEffect, useState } from 'react';
import type { RunBuffer } from 'playback/runBuffer';

/**
 * A counter that increases when `buffer` gets new frames, at most once per animation frame: a
 * burst of stream events (a replay sends hundreds) costs one React render per screen refresh.
 */
export function useBufferVersion(buffer: RunBuffer | null): number {
  const [version, setVersion] = useState(0);
  useEffect(() => {
    if (buffer === null) return;
    let pending: number | null = null;
    const stop = buffer.onChange(() => {
      pending ??= requestAnimationFrame(() => {
        pending = null;
        setVersion((v) => v + 1);
      });
    });
    return () => {
      stop();
      if (pending !== null) cancelAnimationFrame(pending);
    };
  }, [buffer]);
  return version;
}
