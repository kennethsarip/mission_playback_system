import { useCallback, useEffect, useRef, useState } from 'react';
import * as clock from 'playback/clock';
import type { ClockState, Timeline } from 'playback/clock';

/**
 * One playback clock for a page: every chart reads `state.time`. While playing (or following
 * live), each animation frame advances it by the real time elapsed since the previous frame.
 */
export function usePlaybackClock(line: Timeline) {
  const [state, setState] = useState<ClockState>(() => clock.initialClock(line.start));
  // The animation loop reads the latest timeline without restarting on every new batch.
  const lineRef = useRef(line);
  lineRef.current = line;

  const running = state.playing || state.followLive;
  useEffect(() => {
    if (!running) return;
    let last: number | null = null;
    let id = requestAnimationFrame(function frame(now: number) {
      const seconds = last === null ? 0 : (now - last) / 1000;
      last = now;
      setState((s) => clock.tick(s, seconds, lineRef.current));
      id = requestAnimationFrame(frame);
    });
    return () => cancelAnimationFrame(id);
  }, [running]);

  return {
    state,
    play: useCallback(() => setState((s) => clock.play(s, lineRef.current)), []),
    pause: useCallback(() => setState(clock.pause), []),
    seek: useCallback((t: number) => setState((s) => clock.seek(s, t, lineRef.current)), []),
    setSpeed: useCallback((speed: number) => setState((s) => clock.setSpeed(s, speed)), []),
    setFollowLive: useCallback(
      (on: boolean) => setState((s) => clock.setFollowLive(s, on, lineRef.current)),
      [],
    ),
  };
}
