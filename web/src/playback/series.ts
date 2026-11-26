// What the charts draw, as pure functions of the buffer and the cursor's step.
//
// Long runs are thinned: at most `maxPoints` steps per agent are drawn, taken every `stride`
// steps where stride is a power of two. Powers of two change rarely as the cursor advances (the
// path doesn't shimmer), and they line up with the power-of-two overview fetched for long runs,
// so the whole path shows before the detail has loaded. Missing steps are skipped, not drawn as
// breaks: the line joins the loaded steps on either side.

import type { RunBuffer, Series } from './runBuffer';

export const MAX_POINTS = 1500;

export function strideFor(steps: number, maxPoints = MAX_POINTS): number {
  let stride = 1;
  while (steps / stride > maxPoints) stride *= 2;
  return stride;
}

/**
 * Complete steps from..upto, thinned to about `maxPoints`, always ending at `upto` when complete.
 * Sampled steps are multiples of the stride, so they don't shift as `from` slides.
 */
export function sampleSteps(
  buffer: RunBuffer,
  upto: number,
  maxPoints = MAX_POINTS,
  from = 0,
): number[] {
  if (upto < 0) return [];
  const first = Math.max(from, 0);
  const stride = strideFor(upto - first + 1, maxPoints);
  const steps: number[] = [];
  for (let step = Math.ceil(first / stride) * stride; step <= upto; step += stride) {
    if (buffer.complete(step)) steps.push(step);
  }
  if (steps.at(-1) !== upto && buffer.complete(upto)) steps.push(upto);
  return steps;
}

const pick = (column: Float64Array, steps: number[]) => steps.map((s) => column[s]);

export function path(s: Series, steps: number[]) {
  return { x: pick(s.px, steps), y: pick(s.py, steps), z: pick(s.pz, steps) };
}

export const times = (buffer: RunBuffer, steps: number[]) => pick(buffer.time, steps);

export function speeds(s: Series, steps: number[]): number[] {
  return steps.map((k) => Math.hypot(s.vx[k], s.vy[k], s.vz[k]));
}

/** Each agent's distance from the system's centre of mass, at each step. */
export function distancesFromBarycentre(
  buffer: RunBuffer,
  masses: readonly number[],
  steps: number[],
): number[][] {
  const total = masses.reduce((a, b) => a + b, 0);
  const out = buffer.series.map(() => [] as number[]);
  for (const k of steps) {
    let cx = 0;
    let cy = 0;
    let cz = 0;
    buffer.series.forEach((s, i) => {
      cx += masses[i] * s.px[k];
      cy += masses[i] * s.py[k];
      cz += masses[i] * s.pz[k];
    });
    cx /= total;
    cy /= total;
    cz /= total;
    buffer.series.forEach((s, i) => out[i].push(Math.hypot(s.px[k] - cx, s.py[k] - cy, s.pz[k] - cz)));
  }
  return out;
}

/** Equal-length axis ranges around the data, so the 3D view keeps true proportions. */
export function cubeRanges(bounds: RunBuffer['bounds']): [number, number][] | null {
  if (bounds === null) return null;
  const { min, max } = bounds;
  const half = Math.max(...[0, 1, 2].map((i) => max[i] - min[i]), 1e-9) / 2;
  const pad = half * 1.05;
  return [0, 1, 2].map((i) => {
    const mid = (min[i] + max[i]) / 2;
    return [mid - pad, mid + pad];
  });
}

/** The box around several buffers' boxes (null ones ignored), so overlaid runs share axes. */
export function unionBounds(all: RunBuffer['bounds'][]): RunBuffer['bounds'] {
  const boxes = all.filter((b) => b !== null);
  if (!boxes.length) return null;
  const axes = [0, 1, 2] as const;
  return {
    min: axes.map((i) => Math.min(...boxes.map((b) => b.min[i]))) as [number, number, number],
    max: axes.map((i) => Math.max(...boxes.map((b) => b.max[i]))) as [number, number, number],
  };
}
