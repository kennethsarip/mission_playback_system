import { describe, expect, it, vi } from 'vitest';
import type { Frame } from 'api/types';
import { RunBuffer } from './runBuffer';

const AGENTS = ['A', 'B'];

/** Frame for `agent` at `step`; time = step / 2, position x = step + agent index. */
function frame(step: number, agent: string, seq = step * AGENTS.length + AGENTS.indexOf(agent)): Frame {
  const i = AGENTS.indexOf(agent);
  return {
    seq,
    agent_id: agent,
    step,
    t_start: Math.max(step - 1, 0) / 2,
    t_end: step / 2,
    state: {
      position: { x: step + i, y: 0 - step, z: i }, // 0 - step: never -0
      velocity: { x: 1, y: 2 * step, z: 3 },
      mass: 1,
      time: step / 2,
      timeStep: 0.5,
    },
  };
}

const steps = (from: number, to: number) =>
  Array.from({ length: to - from }, (_, k) => AGENTS.map((a) => frame(from + k, a))).flat();

describe('RunBuffer', () => {
  it('stores each agent’s state by step', () => {
    const b = new RunBuffer(AGENTS, 9);
    expect(b.add(steps(0, 3))).toBe(6);
    expect(b.maxStep).toBe(2);
    expect(b.prefix).toBe(3);
    expect(Array.from(b.time.slice(0, 4))).toEqual([0, 0.5, 1, NaN]);
    expect(Array.from(b.series[1].px.slice(0, 3))).toEqual([1, 2, 3]);
    expect(Array.from(b.series[0].vy.slice(0, 3))).toEqual([0, 2, 4]);
    expect(b.bounds).toEqual({ min: [0, -2, 0], max: [3, 0, 1] });
  });

  it('ignores frames it already has, however they arrive again', () => {
    const b = new RunBuffer(AGENTS, 9);
    b.add(steps(0, 4));
    // A reconnect replays from the start, and a retried run re-sends identical frames.
    expect(b.add([...steps(0, 4), ...steps(2, 4)])).toBe(0);
    expect(b.add(steps(3, 5))).toBe(2);
    expect(b.prefix).toBe(5);
  });

  it('completes a step only when every agent has it', () => {
    const b = new RunBuffer(AGENTS, 9);
    b.add([frame(0, 'A'), frame(0, 'B'), frame(1, 'A')]);
    expect(b.complete(1)).toBe(false);
    expect(b.maxStep).toBe(0);
    expect(Number.isNaN(b.time[1])).toBe(true);
    b.add([frame(1, 'B')]);
    expect(b.complete(1)).toBe(true);
    expect(b.maxStep).toBe(1);
  });

  it('ignores unknown agents and steps outside the run', () => {
    const b = new RunBuffer(AGENTS, 2);
    const bad = [
      { ...frame(0, 'A'), agent_id: 'Z' },
      { ...frame(0, 'A'), step: 3 },
      { ...frame(0, 'A'), step: -1 },
      { ...frame(0, 'A'), step: 0.5 },
    ];
    expect(b.add(bad)).toBe(0);
    expect(b.add(steps(0, 3))).toBe(6);
    expect(b.prefix).toBe(3);
  });

  it('accepts windows out of order and tracks the complete runs', () => {
    const b = new RunBuffer(AGENTS, 19);
    b.add(steps(10, 13)); // a window fetched while scrubbing, before the stream reaches it
    expect(b.prefix).toBe(0);
    expect(b.maxStep).toBe(12);
    b.add(steps(0, 4));
    expect(b.completeRuns()).toEqual([
      [0, 4],
      [10, 13],
    ]);
    b.add(steps(4, 10));
    expect(b.completeRuns()).toEqual([[0, 13]]);
    expect(b.prefix).toBe(13);
  });

  it('locates the latest complete step at or before a time', () => {
    const b = new RunBuffer(AGENTS, 19);
    expect(b.locate(3)).toBe(-1);
    b.add([...steps(0, 4), ...steps(10, 13)]); // times 0..1.5 and 5..6
    expect(b.locate(-1)).toBe(-1);
    expect(b.locate(0)).toBe(0);
    expect(b.locate(0.49)).toBe(0);
    expect(b.locate(0.5)).toBe(1);
    expect(b.locate(1.5)).toBe(3);
    expect(b.locate(4.9)).toBe(3); // in the gap: the last state before it
    expect(b.locate(5)).toBe(10);
    expect(b.locate(5.7)).toBe(11);
    expect(b.locate(100)).toBe(12);
  });

  it('reports the missing step a time needs, only where the server has it', () => {
    const b = new RunBuffer(AGENTS, 19);
    expect(b.missingAt(0, 20)).toBe(0); // nothing yet
    expect(b.missingAt(0, 0)).toBeNull(); // nothing on the server either
    b.add([...steps(0, 4), ...steps(10, 13)]);
    expect(b.missingAt(1, 20)).toBeNull(); // step 2 (t = 1) is here
    expect(b.missingAt(1.5, 20)).toBeNull(); // exactly at step 3: nothing later is needed
    expect(b.missingAt(2, 20)).toBe(4); // in the gap
    expect(b.missingAt(5.5, 20)).toBeNull();
    expect(b.missingAt(7, 20)).toBe(13); // past the loaded data, the server has more
    expect(b.missingAt(7, 13)).toBeNull(); // the live frontier: the server has nothing more
  });

  it('measures the initial step length from the in-order prefix', () => {
    const b = new RunBuffer(AGENTS, 200);
    expect(b.initialStepLength(100)).toBeNull();
    b.add(steps(0, 1));
    expect(b.initialStepLength(100)).toBeNull();
    b.add(steps(1, 5));
    expect(b.initialStepLength(100)).toBe(0.5);
    b.add(steps(5, 150));
    expect(b.initialStepLength(100)).toBe(0.5);
  });

  it('notifies listeners only when something new arrives', () => {
    const b = new RunBuffer(AGENTS, 9);
    const listener = vi.fn();
    const stop = b.onChange(listener);
    b.add(steps(0, 2));
    b.add(steps(0, 2));
    expect(listener).toHaveBeenCalledTimes(1);
    stop();
    b.add(steps(2, 3));
    expect(listener).toHaveBeenCalledTimes(1);
  });
});
