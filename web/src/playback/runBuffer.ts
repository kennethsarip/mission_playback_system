// A run's frames in the browser, outside React state: one Float64Array per agent per field,
// indexed by step. Writing by step makes every source idempotent: a stream replay after a
// reconnect, a retried run's recomputed frames, or a /frames window fetched while scrubbing can
// arrive in any order and overlap without duplicating anything. Thousands of frames a second
// cost array writes, not React renders; listeners are told "something changed" and re-read.

import type { Frame } from 'api/types';

export type Series = {
  px: Float64Array;
  py: Float64Array;
  pz: Float64Array;
  vx: Float64Array;
  vy: Float64Array;
  vz: Float64Array;
};

type Bounds = { min: [number, number, number]; max: [number, number, number] };

export class RunBuffer {
  readonly agentIds: readonly string[];
  /** Steps the run can have: iterations + 1 (step 0 is the initial state). */
  readonly capacity: number;
  /** The state time at each step (agents are in lockstep); NaN until the step is complete. */
  readonly time: Float64Array;
  readonly series: readonly Series[];
  /** Highest step that every agent has reached; -1 before any. */
  maxStep = -1;
  /** Every step in [0, prefix) is complete: the part the stream has delivered in order. */
  prefix = 0;
  /** Bounding box of every position received, so plot axes don't jump as the cursor moves. */
  bounds: Bounds | null = null;

  private readonly index: Map<string, number>;
  private readonly have: Uint8Array; // have[step * agents + agent]
  private readonly count: Uint16Array; // agents received per step
  private intervals: [number, number][] | null = []; // complete steps as [from, to); null = stale
  private listeners = new Set<() => void>();

  constructor(agentIds: readonly string[], iterations: number) {
    this.agentIds = agentIds;
    this.capacity = iterations + 1;
    this.index = new Map(agentIds.map((id, i) => [id, i]));
    this.time = new Float64Array(this.capacity).fill(NaN);
    const column = () => new Float64Array(this.capacity);
    this.series = agentIds.map(() => ({
      px: column(),
      py: column(),
      pz: column(),
      vx: column(),
      vy: column(),
      vz: column(),
    }));
    this.have = new Uint8Array(this.capacity * agentIds.length);
    this.count = new Uint16Array(this.capacity);
  }

  complete(step: number): boolean {
    return step >= 0 && step < this.capacity && this.count[step] === this.agentIds.length;
  }

  /** Stores frames; returns how many were new. Unknown agents and out-of-range steps are ignored. */
  add(frames: readonly Frame[]): number {
    const agents = this.agentIds.length;
    let added = 0;
    for (const f of frames) {
      const a = this.index.get(f.agent_id);
      if (a === undefined || !Number.isInteger(f.step) || f.step < 0 || f.step >= this.capacity) {
        continue;
      }
      const slot = f.step * agents + a;
      if (this.have[slot]) continue;
      this.have[slot] = 1;
      added += 1;
      const s = this.series[a];
      const { position: p, velocity: v } = f.state;
      s.px[f.step] = p.x;
      s.py[f.step] = p.y;
      s.pz[f.step] = p.z;
      s.vx[f.step] = v.x;
      s.vy[f.step] = v.y;
      s.vz[f.step] = v.z;
      this.grow(p.x, p.y, p.z);
      this.count[f.step] += 1;
      if (this.count[f.step] === agents) {
        this.time[f.step] = f.t_end;
        if (f.step > this.maxStep) this.maxStep = f.step;
      }
    }
    if (added) {
      while (this.complete(this.prefix)) this.prefix += 1;
      this.intervals = null;
      for (const listener of this.listeners) listener();
    }
    return added;
  }

  /** The latest complete step whose time is ≤ t, or -1 if none is. */
  locate(t: number): number {
    const runs = this.completeRuns();
    let lo = 0;
    let hi = runs.length - 1;
    let found = -1;
    while (lo <= hi) {
      // The last run starting at or before t.
      const mid = (lo + hi) >> 1;
      if (this.time[runs[mid][0]] <= t) {
        found = mid;
        lo = mid + 1;
      } else {
        hi = mid - 1;
      }
    }
    if (found < 0) return -1;
    const [from, to] = runs[found];
    lo = from;
    hi = to - 1;
    while (lo < hi) {
      const mid = (lo + hi + 1) >> 1;
      if (this.time[mid] <= t) lo = mid;
      else hi = mid - 1;
    }
    return lo;
  }

  /**
   * The first missing step that time `t` may need, if fetching it could change what is shown at
   * `t`: the step after `locate(t)` is missing and lies below `knownSteps` (steps the server has).
   */
  missingAt(t: number, knownSteps: number): number | null {
    const step = this.locate(t);
    const next = step + 1;
    if (next >= Math.min(knownSteps, this.capacity) || this.complete(next)) return null;
    return step < 0 || t > this.time[step] ? next : null;
  }

  /** Average step length over the first `steps` complete steps, or null before there are two. */
  initialStepLength(steps: number): number | null {
    const last = Math.min(this.prefix - 1, steps);
    return last >= 1 ? (this.time[last] - this.time[0]) / last : null;
  }

  onChange(listener: () => void): () => void {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  }

  /** Maximal runs of consecutive complete steps, as [from, to). Recomputed after changes. */
  completeRuns(): readonly [number, number][] {
    if (this.intervals === null) {
      const runs: [number, number][] = [];
      let from = -1;
      for (let step = 0; step <= this.maxStep + 1; step++) {
        const done = this.complete(step);
        if (done && from < 0) from = step;
        if (!done && from >= 0) {
          runs.push([from, step]);
          from = -1;
        }
      }
      this.intervals = runs;
    }
    return this.intervals;
  }

  private grow(x: number, y: number, z: number) {
    if (this.bounds === null) {
      this.bounds = { min: [x, y, z], max: [x, y, z] };
      return;
    }
    const { min, max } = this.bounds;
    const point = [x, y, z];
    for (let i = 0; i < 3; i++) {
      if (point[i] < min[i]) min[i] = point[i];
      if (point[i] > max[i]) max[i] = point[i];
    }
  }
}
