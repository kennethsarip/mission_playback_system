import { describe, expect, it } from 'vitest';
import { draftFromScenario, FORM_ERROR, agentField } from './draft';
import {
  defaultSweep,
  placeSweepErrors,
  rangeValues,
  retarget,
  SWEEP_FIELDS,
  type SweepDraft,
  sweepValues,
  toSweepCreate,
  validateSweep,
} from './sweep';

const body = (x: number, vy: number, mass: number) => ({
  position: { x, y: 0, z: 0 },
  velocity: { x: 0, y: vy, z: 0 },
  mass,
});
const DRAFT = draftFromScenario({ agents: { Earth: body(0, 0, 1), Moon: body(60, 0.13, 0.0123) } }, 300, '7');
const MOON = DRAFT.agents[1].key;

const sweep = (change: Partial<SweepDraft> = {}): SweepDraft => ({
  ...defaultSweep(DRAFT),
  enabled: true,
  ...change,
});

describe('rangeValues', () => {
  it('spaces count values evenly from start to stop, both included', () => {
    expect(rangeValues(0, 1, 5)).toEqual([0, 0.25, 0.5, 0.75, 1]);
    expect(rangeValues(2, -2, 3)).toEqual([2, 0, -2]);
  });

  it('rounds away floating-point noise', () => {
    expect(rangeValues(0.1, 0.3, 3)).toEqual([0.1, 0.2, 0.3]); // not 0.30000000000000004
  });
});

describe('defaultSweep', () => {
  it("is off, and starts on the last agent's speed across ±20 % of its current value", () => {
    const s = defaultSweep(DRAFT);
    expect(s.enabled).toBe(false);
    expect([s.agentKey, s.field, s.mode, s.count]).toEqual([MOON, 'velocity.y', 'range', '5']);
    expect([Number(s.start), Number(s.stop)]).toEqual([0.104, 0.156]);
  });
});

describe('retarget', () => {
  it("suggests a range around the newly picked field's current value", () => {
    const s = retarget(DRAFT, sweep({ field: 'position.x' }));
    expect([s.start, s.stop]).toEqual(['48', '72']);
  });

  it('uses -1 … 1 around a zero', () => {
    const s = retarget(DRAFT, sweep({ agentKey: DRAFT.agents[0].key, field: 'velocity.x' }));
    expect([s.start, s.stop]).toEqual(['-1', '1']);
  });

  it('leaves the range alone when the field cannot be read', () => {
    const s = sweep({ start: '3', stop: '4' });
    const garbled = { ...DRAFT, agents: DRAFT.agents.map((a) => ({ ...a, velocity: { ...a.velocity, y: 'abc' } })) };
    expect(retarget(garbled, s)).toEqual(s);
  });
});

describe('sweepValues', () => {
  it('computes a range', () => {
    expect(sweepValues(sweep({ start: '1', stop: '2', count: '3' }))).toEqual([1, 1.5, 2]);
  });

  it.each([
    [{ start: 'x' }, 'Start and stop must be numbers'],
    [{ stop: '' }, 'Start and stop must be numbers'],
    [{ start: '1', stop: '1' }, 'Start and stop must differ'],
    [{ count: '1' }, 'Count must be a whole number from 2 to 20'],
    [{ count: '21' }, 'Count must be a whole number from 2 to 20'],
    [{ count: '2.5' }, 'Count must be a whole number from 2 to 20'],
  ])('rejects a bad range %o', (change, message) => {
    expect(sweepValues(sweep(change))).toBe(message);
  });

  it('parses a list separated by commas or spaces', () => {
    expect(sweepValues(sweep({ mode: 'list', list: '0.1, 0.2 0.35,,0.5' }))).toEqual([0.1, 0.2, 0.35, 0.5]);
  });

  it.each([
    ['0.1', 'Enter 2 to 20 values'],
    [Array.from({ length: 21 }, (_, i) => i).join(','), 'Enter 2 to 20 values'],
    ['0.1, abc', '"abc" is not a number'],
    ['0.1, 0.2, 0.1', 'Values must be distinct'],
  ])('rejects the list %j', (list, message) => {
    expect(sweepValues(sweep({ mode: 'list', list }))).toBe(message);
  });
});

describe('validateSweep', () => {
  it('has nothing to say while the sweep is off, or when it is valid', () => {
    expect(validateSweep(DRAFT, sweep({ enabled: false, start: 'x' }))).toEqual({});
    expect(validateSweep(DRAFT, sweep())).toEqual({});
  });

  it('needs an agent that still exists', () => {
    expect(validateSweep(DRAFT, sweep({ agentKey: 99 }))).toEqual({ [SWEEP_FIELDS.agent]: 'Pick an agent' });
  });

  it('puts value errors on the values field', () => {
    expect(validateSweep(DRAFT, sweep({ count: '1' }))).toEqual({
      [SWEEP_FIELDS.values]: 'Count must be a whole number from 2 to 20',
    });
  });

  it('keeps every swept mass positive', () => {
    expect(validateSweep(DRAFT, sweep({ field: 'mass', start: '0', stop: '1' }))).toEqual({
      [SWEEP_FIELDS.values]: 'Every mass must be greater than 0',
    });
  });
});

describe('toSweepCreate', () => {
  it('sweeps the chosen field of the named agent over the base scenario', () => {
    const body = toSweepCreate(DRAFT, sweep({ start: '0.1', stop: '0.2', count: '2' }));
    expect(body).toEqual({
      base: { agents: { Earth: body0(0, 0, 1), Moon: body0(60, 0.13, 0.0123) } },
      param_path: 'agents.Moon.velocity.y',
      values: [0.1, 0.2],
      iterations: 300,
      seed: 7,
    });
  });
});
const body0 = body;

describe('placeSweepErrors', () => {
  it('places base, parameter and value errors on their fields', () => {
    const errors = placeSweepErrors(DRAFT, [
      { path: 'base.agents.Moon.mass', message: 'must be > 0' },
      { path: 'param_path', message: 'unknown parameter' },
      { path: 'values.3', message: 'agents.Moon.mass: must be > 0' },
      { path: 'values', message: 'values must be distinct' },
      { path: 'iterations', message: 'too many' },
      { path: 'mystery', message: 'odd' },
    ]);
    expect(errors).toEqual({
      [agentField(MOON, 'mass')]: 'must be > 0',
      [SWEEP_FIELDS.field]: 'unknown parameter',
      [SWEEP_FIELDS.values]: 'value 4: agents.Moon.mass: must be > 0',
      iterations: 'too many',
      [FORM_ERROR]: 'mystery: odd',
    });
  });
});
