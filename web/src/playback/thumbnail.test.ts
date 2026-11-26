import { describe, expect, it } from 'vitest';
import type { Frame } from 'api/types';
import { THUMB_SIZE, thumbnailPolylines, thumbnailStride } from './thumbnail';

function frame(agent: string, step: number, x: number, y: number): Frame {
  return {
    seq: 0,
    agent_id: agent,
    step,
    t_start: 0,
    t_end: step,
    state: { position: { x, y, z: 99 }, velocity: { x: 0, y: 0, z: 0 }, mass: 1, time: step, timeStep: 1 },
  };
}
const points = (polyline: string) => polyline.split(' ').map((p) => p.split(',').map(Number));

describe('thumbnailPolylines', () => {
  it("draws each agent's x–y path, in agent order, fitted into the box with y pointing up", () => {
    const frames = [frame('B', 0, 0, 0), frame('A', 0, -10, 0), frame('A', 1, 10, 0), frame('B', 1, 0, 10)];
    const [a, b] = thumbnailPolylines(frames, ['A', 'B']).map(points);
    // The data spans 20 in x, 10 in y: the longer side fills the box (less a margin), y is centred.
    const [left, right] = [a[0][0], a[1][0]];
    expect(left).toBeGreaterThan(0);
    expect(right).toBeLessThan(THUMB_SIZE);
    expect(left + right).toBeCloseTo(THUMB_SIZE);
    expect(b[1][1]).toBeLessThan(b[0][1]); // B moved up (+y), drawn higher (smaller SVG y)
    expect(a[0][1] - b[1][1]).toBeCloseTo((right - left) / 2); // one scale for x and y
  });

  it('orders each path by step, whatever order the frames came in', () => {
    const frames = [frame('A', 2, 2, 0), frame('A', 0, 0, 0), frame('A', 1, 1, 0)];
    const [xs] = thumbnailPolylines(frames, ['A']).map((p) => points(p).map(([x]) => x));
    expect(xs).toEqual([...xs].sort((m, n) => m - n));
  });

  it('centres a body that never moves', () => {
    const [p] = thumbnailPolylines([frame('A', 0, 5, 5), frame('A', 1, 5, 5)], ['A']).map(points);
    expect(p).toEqual([
      [THUMB_SIZE / 2, THUMB_SIZE / 2],
      [THUMB_SIZE / 2, THUMB_SIZE / 2],
    ]);
  });

  it('gives an agent without frames an empty path', () => {
    expect(thumbnailPolylines([frame('A', 0, 0, 0)], ['A', 'B'])[1]).toBe('');
    expect(thumbnailPolylines([], ['A'])).toEqual(['']);
  });
});

describe('thumbnailStride', () => {
  it('keeps at most about `points` steps', () => {
    expect(thumbnailStride(100, 150)).toBe(1);
    expect(thumbnailStride(1500, 150)).toBe(10);
    expect(thumbnailStride(1501, 150)).toBe(11);
    expect(thumbnailStride(0, 150)).toBe(1);
  });
});
