import { describe, expect, it } from 'vitest';
import type { Frame } from 'api/types';
import { RunBuffer } from './runBuffer';
import {
  unionBounds,
  cubeRanges,
  distancesFromBarycentre,
  path,
  sampleSteps,
  speeds,
  strideFor,
  times,
} from './series';

function frame(step: number, agent: string, x: number, v: [number, number, number] = [0, 0, 0]): Frame {
  return {
    seq: 0,
    agent_id: agent,
    step,
    t_start: step,
    t_end: step * 10,
    state: {
      position: { x, y: 0, z: 0 },
      velocity: { x: v[0], y: v[1], z: v[2] },
      mass: 1,
      time: step * 10,
      timeStep: 10,
    },
  };
}

/** One agent "A" with x = step, steps [from, to). */
function line(buffer: RunBuffer, from: number, to: number) {
  for (let s = from; s < to; s++) buffer.add([frame(s, 'A', s)]);
}

describe('series', () => {
  it('picks a power-of-two stride that keeps at most maxPoints', () => {
    expect(strideFor(1500, 1500)).toBe(1);
    expect(strideFor(1501, 1500)).toBe(2);
    expect(strideFor(6000, 1500)).toBe(4);
    expect(strideFor(6001, 1500)).toBe(8);
  });

  it('samples every step of a short run up to the cursor', () => {
    const b = new RunBuffer(['A'], 99);
    line(b, 0, 50);
    expect(sampleSteps(b, 4)).toEqual([0, 1, 2, 3, 4]);
    expect(sampleSteps(b, -1)).toEqual([]);
  });

  it('thins a long run and always ends at the cursor', () => {
    const b = new RunBuffer(['A'], 99);
    line(b, 0, 100);
    expect(sampleSteps(b, 9, 4)).toEqual([0, 4, 8, 9]);
    expect(sampleSteps(b, 8, 4)).toEqual([0, 4, 8]);
  });

  it('samples a trailing window on the stride grid', () => {
    const b = new RunBuffer(['A'], 99);
    line(b, 0, 100);
    expect(sampleSteps(b, 12, 1500, 9)).toEqual([9, 10, 11, 12]);
    expect(sampleSteps(b, 20, 4, 9)).toEqual([12, 16, 20]); // stride 4 for 12 steps
    expect(sampleSteps(b, 20, 4, -5)).toEqual([0, 8, 16, 20]);
  });

  it('skips missing steps instead of drawing them', () => {
    const b = new RunBuffer(['A'], 99);
    line(b, 0, 3);
    line(b, 6, 8);
    expect(sampleSteps(b, 7)).toEqual([0, 1, 2, 6, 7]);
    expect(sampleSteps(b, 5)).toEqual([0, 1, 2]); // the cursor's own step isn't loaded
  });

  it('reads positions, times and speeds at the sampled steps', () => {
    const b = new RunBuffer(['A'], 9);
    b.add([frame(0, 'A', 5, [3, 4, 0]), frame(1, 'A', 6, [0, 0, 2])]);
    expect(path(b.series[0], [0, 1])).toEqual({ x: [5, 6], y: [0, 0], z: [0, 0] });
    expect(times(b, [0, 1])).toEqual([0, 10]);
    expect(speeds(b.series[0], [0, 1])).toEqual([5, 2]);
  });

  it('measures distances from the mass-weighted centre', () => {
    const b = new RunBuffer(['A', 'B'], 9);
    b.add([frame(0, 'A', 0), frame(0, 'B', 4)]); // masses 1 : 3 put the centre at x = 3, not 2
    expect(distancesFromBarycentre(b, [1, 3], [0])).toEqual([[3], [1]]);
  });

  it('makes cube ranges around the data', () => {
    expect(cubeRanges(null)).toBeNull();
    const ranges = cubeRanges({ min: [0, -1, 0], max: [10, 1, 0] });
    expect(ranges?.map(([lo, hi]) => hi - lo)).toEqual([10.5, 10.5, 10.5]);
    expect(ranges?.[0]).toEqual([-0.25, 10.25]);
    expect(cubeRanges({ min: [1, 1, 1], max: [1, 1, 1] })?.[0][1]).toBeGreaterThan(1);
  });
});

describe('unionBounds', () => {
  const box = (min: [number, number, number], max: [number, number, number]) => ({ min, max });

  it('takes the smallest minimum and the largest maximum on each axis', () => {
    expect(unionBounds([box([0, -5, 1], [2, 0, 3]), box([-1, 0, 2], [1, 4, 9])])).toEqual(box([-1, -5, 1], [2, 4, 9]));
  });

  it('ignores runs with no positions yet', () => {
    expect(unionBounds([null, box([0, 0, 0], [1, 1, 1]), null])).toEqual(box([0, 0, 0], [1, 1, 1]));
    expect(unionBounds([null, null])).toBeNull();
    expect(unionBounds([])).toBeNull();
  });
});
