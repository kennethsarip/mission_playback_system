import { describe, expect, it } from 'vitest';
import { MAX_AGENTS, type Scenario } from 'api/types';
import {
  addAgent,
  agentField,
  draftFromScenario,
  FORM_ERROR,
  placeServerErrors,
  removeAgent,
  type ScenarioDraft,
  toRunCreate,
  updateAgent,
  validate,
} from './draft';

const SCENARIO: Scenario = {
  agents: {
    Sun: { position: { x: 0, y: 0, z: 0 }, velocity: { x: 0, y: 0, z: 0 }, mass: 1 },
    Moon: { position: { x: 1.5, y: -2, z: 0 }, velocity: { x: 0, y: 0.5, z: 0 }, mass: 0.0123 },
  },
};

const draft = () => draftFromScenario(SCENARIO);
const moonKey = 1;

describe('scenario draft', () => {
  it('round-trips a scenario through the form', () => {
    const d = draft();
    expect(d.agents.map((a) => a.name)).toEqual(['Sun', 'Moon']);
    expect(d.agents[1].position).toEqual({ x: '1.5', y: '-2', z: '0' });
    expect(validate(d)).toEqual({});
    expect(toRunCreate(d)).toEqual({ scenario: SCENARIO, iterations: 500 });
  });

  it('sends the seed only when one is entered', () => {
    expect(toRunCreate({ ...draft(), seed: '42' }).seed).toBe(42);
    expect(toRunCreate({ ...draft(), seed: '  ' })).not.toHaveProperty('seed');
  });

  it('adds agents with unique default names and stable new keys', () => {
    let d = updateAgent(draft(), moonKey, (a) => ({ ...a, name: 'Body3' }));
    d = addAgent(d);
    expect(d.agents.map((a) => a.name)).toEqual(['Sun', 'Body3', 'Body4']);
    expect(d.agents.map((a) => a.key)).toEqual([0, 1, 2]);
    d = removeAgent(d, 1);
    d = addAgent(d);
    expect(d.agents.map((a) => a.key)).toEqual([0, 2, 3]); // a removed key is never reused
    expect(validate(d)).toEqual({});
  });

  it('allows 1 to MAX_AGENTS agents', () => {
    let d: ScenarioDraft = draft();
    while (d.agents.length < MAX_AGENTS) d = addAgent(d);
    expect(addAgent(d)).toBe(d);
    let one = removeAgent(draft(), moonKey);
    expect(one.agents).toHaveLength(1);
    one = removeAgent(one, 0);
    expect(one.agents).toHaveLength(1);
  });

  it.each([
    ['', 'Start with a letter; letters and digits only'],
    ['9lives', 'Start with a letter; letters and digits only'],
    ['Moon_2', 'Start with a letter; letters and digits only'],
    ['Sun', 'Another agent has this name'],
  ])('rejects the agent name %j', (name, message) => {
    const d = updateAgent(draft(), moonKey, (a) => ({ ...a, name }));
    expect(validate(d)[agentField(moonKey, 'name')]).toBe(message);
  });

  it('flags every duplicate name, not only the second', () => {
    const d = updateAgent(draft(), moonKey, (a) => ({ ...a, name: 'Sun' }));
    expect(Object.keys(validate(d))).toEqual([agentField(0, 'name'), agentField(moonKey, 'name')]);
  });

  it.each(['', 'abc', '1e', 'Infinity', 'NaN'])('rejects the coordinate %j', (text) => {
    const d = updateAgent(draft(), moonKey, (a) => ({ ...a, velocity: { ...a.velocity, z: text } }));
    expect(validate(d)).toEqual({ [agentField(moonKey, 'velocity', 'z')]: 'Enter a number' });
  });

  it.each(['0', '-1', '', 'x'])('rejects the mass %j', (mass) => {
    const d = updateAgent(draft(), moonKey, (a) => ({ ...a, mass }));
    expect(validate(d)).toEqual({ [agentField(moonKey, 'mass')]: 'Enter a number above 0' });
  });

  it('accepts exponent notation and a tiny positive mass', () => {
    const d = updateAgent(draft(), moonKey, (a) => ({ ...a, mass: '1e-9' }));
    expect(validate(d)).toEqual({});
    expect(toRunCreate(d).scenario.agents.Moon.mass).toBe(1e-9);
  });

  it.each([
    ['0', false],
    ['1', true],
    ['20000', true],
    ['20001', false],
    ['2.5', false],
    ['', false],
  ])('iterations %j valid: %s', (iterations, ok) => {
    expect('iterations' in validate({ ...draft(), iterations })).toBe(!ok);
  });

  it.each([
    ['', true],
    ['0', true],
    ['2147483647', true],
    ['2147483648', false],
    ['-1', false],
    ['1.5', false],
  ])('seed %j valid: %s', (seed, ok) => {
    expect('seed' in validate({ ...draft(), seed })).toBe(!ok);
  });

  it('places server errors on the agent fields they name', () => {
    const errors = placeServerErrors(draft(), [
      { path: 'scenario.agents.Moon.mass', message: 'must be > 0' },
      { path: 'scenario.agents.Moon.position.y', message: 'bad y' },
      { path: 'scenario.agents.Sun.[key]', message: 'bad id' },
      { path: 'iterations', message: 'too many' },
      { path: 'seed', message: 'too big' },
    ]);
    expect(errors).toEqual({
      [agentField(moonKey, 'mass')]: 'must be > 0',
      [agentField(moonKey, 'position', 'y')]: 'bad y',
      [agentField(0, 'name')]: 'bad id',
      iterations: 'too many',
      seed: 'too big',
    });
  });

  it('collects errors that match no field under the form', () => {
    const errors = placeServerErrors(draft(), [
      { path: 'scenario.agents', message: 'too many agents' },
      { path: 'scenario.agents.Ghost.mass', message: 'gone' },
      { path: '', message: 'whole body' },
    ]);
    expect(errors).toEqual({
      [FORM_ERROR]: 'scenario.agents: too many agents; scenario.agents.Ghost.mass: gone; whole body',
    });
  });

  it('keeps the first message when two errors land on one field', () => {
    const errors = placeServerErrors(draft(), [
      { path: 'scenario.agents.Moon.mass', message: 'first' },
      { path: 'scenario.agents.Moon.mass', message: 'second' },
    ]);
    expect(errors).toEqual({ [agentField(moonKey, 'mass')]: 'first' });
  });
});
