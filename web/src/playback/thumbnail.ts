// A small, static x–y picture of a run's trajectories (the sweep page's thumbnails), as SVG
// polyline points. Plain SVG rather than a Plotly chart: twenty of them stay cheap. Pure.

import type { Frame } from 'api/types';

/** The thumbnails' SVG viewBox is THUMB_SIZE × THUMB_SIZE. */
export const THUMB_SIZE = 100;
const MARGIN = 0.06;

/** The `stride` for GET /frames that keeps at most about `points` of `steps` steps. */
export const thumbnailStride = (steps: number, points: number): number => Math.max(1, Math.ceil(steps / points));

/** One `points` attribute per agent (in `agentIds` order; '' if it has no frames). Every path
 *  shares one scale, so shapes and distances keep their proportions; y points up. */
export function thumbnailPolylines(frames: Frame[], agentIds: readonly string[]): string[] {
  const paths = agentIds.map((id) =>
    frames
      .filter((f) => f.agent_id === id)
      .sort((a, b) => a.step - b.step)
      .map((f) => [f.state.position.x, f.state.position.y] as const),
  );
  const all = paths.flat();
  if (!all.length) return paths.map(() => '');
  const xs = all.map(([x]) => x);
  const ys = all.map(([, y]) => y);
  const [minX, maxX, minY, maxY] = [Math.min(...xs), Math.max(...xs), Math.min(...ys), Math.max(...ys)];
  const span = Math.max(maxX - minX, maxY - minY);
  const scale = span > 0 ? (THUMB_SIZE * (1 - 2 * MARGIN)) / span : 0;
  const [midX, midY] = [(minX + maxX) / 2, (minY + maxY) / 2];
  const half = THUMB_SIZE / 2;
  const fmt = (v: number) => Number(v.toFixed(2));
  return paths.map((path) =>
    path.map(([x, y]) => `${fmt(half + (x - midX) * scale)},${fmt(half - (y - midY) * scale)}`).join(' '),
  );
}
