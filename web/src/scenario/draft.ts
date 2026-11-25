// The scenario builder's form model, kept apart from React so its rules are plain functions.
// Inputs hold the text the user typed (so "-" or "1e" mid-edit is fine); numbers are parsed on
// validation. Each agent has a stable `key`, so renaming an agent never remounts its inputs.

import {
  AGENT_ID_PATTERN,
  type AgentInit,
  DEFAULT_ITERATIONS,
  type FieldError,
  MAX_AGENTS,
  MAX_ITERATIONS,
  MAX_SEED,
  type RunCreate,
  type Scenario,
} from 'api/types';

export const AXES = ['x', 'y', 'z'] as const;
export type Axis = (typeof AXES)[number];
export type VecDraft = Record<Axis, string>;
export type AgentDraft = {
  key: number;
  name: string;
  position: VecDraft;
  velocity: VecDraft;
  mass: string;
};
export type ScenarioDraft = { agents: AgentDraft[]; iterations: string; seed: string; nextKey: number };

/** Field ids: `agents.<key>.name`, `agents.<key>.position.x`, `iterations`, `seed`, … */
export type FieldId = string;
export type Errors = Record<FieldId, string>;
/** Server errors that belong to no single field. */
export const FORM_ERROR: FieldId = 'form';

export const agentField = (key: number, ...path: string[]): FieldId =>
  ['agents', String(key), ...path].join('.');

const vecDraft = (v: { x: number; y: number; z: number }): VecDraft => ({
  x: String(v.x),
  y: String(v.y),
  z: String(v.z),
});

export function draftFromScenario(
  scenario: Scenario,
  iterations = DEFAULT_ITERATIONS,
  seed = '',
): ScenarioDraft {
  const agents = Object.entries(scenario.agents).map(([name, body], key) => ({
    key,
    name,
    position: vecDraft(body.position),
    velocity: vecDraft(body.velocity),
    mass: String(body.mass),
  }));
  return { agents, iterations: String(iterations), seed, nextKey: agents.length };
}

/** Appends a unit-mass body at rest, named Body<n> with the first n not already taken. */
export function addAgent(draft: ScenarioDraft): ScenarioDraft {
  if (draft.agents.length >= MAX_AGENTS) return draft;
  const taken = new Set(draft.agents.map((a) => a.name));
  let n = draft.agents.length + 1;
  while (taken.has(`Body${n}`)) n += 1;
  const agent: AgentDraft = {
    key: draft.nextKey,
    name: `Body${n}`,
    position: { x: String(10 * draft.agents.length), y: '0', z: '0' },
    velocity: { x: '0', y: '0', z: '0' },
    mass: '1',
  };
  return { ...draft, agents: [...draft.agents, agent], nextKey: draft.nextKey + 1 };
}

export function removeAgent(draft: ScenarioDraft, key: number): ScenarioDraft {
  if (draft.agents.length <= 1) return draft;
  return { ...draft, agents: draft.agents.filter((a) => a.key !== key) };
}

export function updateAgent(
  draft: ScenarioDraft,
  key: number,
  change: (agent: AgentDraft) => AgentDraft,
): ScenarioDraft {
  return { ...draft, agents: draft.agents.map((a) => (a.key === key ? change(a) : a)) };
}

function parseNumber(text: string): number | null {
  if (text.trim() === '') return null;
  const value = Number(text);
  return Number.isFinite(value) ? value : null;
}

function parseInteger(text: string, min: number, max: number): number | null {
  const value = parseNumber(text);
  return value !== null && Number.isInteger(value) && value >= min && value <= max ? value : null;
}

export function validate(draft: ScenarioDraft): Errors {
  const errors: Errors = {};
  const seen = new Map<string, number>();
  for (const a of draft.agents) seen.set(a.name, (seen.get(a.name) ?? 0) + 1);
  for (const a of draft.agents) {
    if (!AGENT_ID_PATTERN.test(a.name)) {
      errors[agentField(a.key, 'name')] = 'Start with a letter; letters and digits only';
    } else if ((seen.get(a.name) ?? 0) > 1) {
      errors[agentField(a.key, 'name')] = 'Another agent has this name';
    }
    for (const vec of ['position', 'velocity'] as const) {
      for (const axis of AXES) {
        if (parseNumber(a[vec][axis]) === null) {
          errors[agentField(a.key, vec, axis)] = 'Enter a number';
        }
      }
    }
    const mass = parseNumber(a.mass);
    if (mass === null || mass <= 0) errors[agentField(a.key, 'mass')] = 'Enter a number above 0';
  }
  if (parseInteger(draft.iterations, 1, MAX_ITERATIONS) === null) {
    errors.iterations = `Enter a whole number from 1 to ${MAX_ITERATIONS}`;
  }
  if (draft.seed.trim() !== '' && parseInteger(draft.seed, 0, MAX_SEED) === null) {
    errors.seed = `Enter a whole number from 0 to ${MAX_SEED}, or leave empty`;
  }
  return errors;
}

/** The POST /runs body. Call only when `validate(draft)` is empty. */
export function toRunCreate(draft: ScenarioDraft): RunCreate {
  const vec = (v: VecDraft) => ({ x: Number(v.x), y: Number(v.y), z: Number(v.z) });
  const agents: Record<string, AgentInit> = {};
  for (const a of draft.agents) {
    agents[a.name] = { position: vec(a.position), velocity: vec(a.velocity), mass: Number(a.mass) };
  }
  const body: RunCreate = { scenario: { agents }, iterations: Number(draft.iterations) };
  if (draft.seed.trim() !== '') body.seed = Number(draft.seed);
  return body;
}

/**
 * Places a 422's `{path, message}` errors on the form's fields. Server paths name agents by ID
 * (`scenario.agents.Moon.mass`, `.[key]` = the ID itself); anything that maps to no field is
 * collected under FORM_ERROR.
 */
export function placeServerErrors(draft: ScenarioDraft, fieldErrors: FieldError[]): Errors {
  const byName = new Map(draft.agents.map((a) => [a.name, a.key]));
  const errors: Errors = {};
  const unplaced: string[] = [];
  for (const { path, message } of fieldErrors) {
    const field = fieldForPath(path, byName);
    if (field === null) unplaced.push(path ? `${path}: ${message}` : message);
    else errors[field] ??= message;
  }
  if (unplaced.length) errors[FORM_ERROR] = unplaced.join('; ');
  return errors;
}

function fieldForPath(path: string, byName: Map<string, number>): FieldId | null {
  if (path === 'iterations' || path === 'seed') return path;
  const prefix = 'scenario.agents.';
  if (!path.startsWith(prefix)) return null;
  // Agent IDs can't contain dots (the ID rule), so the first segment is the whole ID.
  const [name, ...rest] = path.slice(prefix.length).split('.');
  const key = byName.get(name);
  if (key === undefined) return null;
  if (rest.length === 0 || rest[0] === '[key]') return agentField(key, 'name');
  const [first, second] = rest;
  if (first === 'mass' && second === undefined) return agentField(key, 'mass');
  if ((first === 'position' || first === 'velocity') && AXES.includes(second as Axis)) {
    return agentField(key, first, second);
  }
  return agentField(key, 'name');
}
