// The builder's sweep option as pure functions: which field of which agent to vary, over which
// values, and how the request and its 422 errors map onto the form.

import {
  type FieldError,
  MAX_SWEEP_VALUES,
  MIN_SWEEP_VALUES,
  type SweepCreate,
  type SweepField,
} from 'api/types';
import { type AgentDraft, type Errors, FORM_ERROR, placeServerErrors, type ScenarioDraft, toRunCreate } from './draft';

export type SweepDraft = {
  enabled: boolean;
  agentKey: number | null;
  field: SweepField;
  /** `range`: start/stop/count, evenly spaced. `list`: the values typed out. */
  mode: 'range' | 'list';
  start: string;
  stop: string;
  count: string;
  list: string;
};

export const SWEEP_FIELDS = { agent: 'sweep.agent', field: 'sweep.field', values: 'sweep.values' } as const;

const DEFAULT_FIELD: SweepField = 'velocity.y';
const DEFAULT_COUNT = 5;
/** The suggested range: ±20 % of the field's current value. */
const SPREAD = 0.2;

/** Rounds away floating-point noise (0.30000000000000004 → 0.3). */
const tidy = (x: number) => Number(x.toPrecision(12));

export function rangeValues(start: number, stop: number, count: number): number[] {
  return Array.from({ length: count }, (_, i) => tidy(start + ((stop - start) * i) / (count - 1)));
}

function fieldValue(agent: AgentDraft, field: SweepField): number | null {
  const [group, axis] = field.split('.') as ['position' | 'velocity', 'x' | 'y' | 'z'] | ['mass'];
  const raw = group === 'mass' ? agent.mass : agent[group][axis as 'x' | 'y' | 'z'];
  const value = raw.trim() === '' ? NaN : Number(raw);
  return Number.isFinite(value) ? value : null;
}

/** The sweep with start/stop suggested around its field's current value, if it can be read. */
export function retarget(draft: ScenarioDraft, sweep: SweepDraft): SweepDraft {
  const agent = draft.agents.find((a) => a.key === sweep.agentKey);
  const value = agent ? fieldValue(agent, sweep.field) : null;
  if (value === null) return sweep;
  const [start, stop] = value === 0 ? [-1, 1] : [value * (1 - SPREAD), value * (1 + SPREAD)].sort((a, b) => a - b);
  return { ...sweep, start: String(tidy(start)), stop: String(tidy(stop)) };
}

export function defaultSweep(draft: ScenarioDraft): SweepDraft {
  const sweep: SweepDraft = {
    enabled: false,
    agentKey: draft.agents.at(-1)?.key ?? null,
    field: DEFAULT_FIELD,
    mode: 'range',
    start: '',
    stop: '',
    count: String(DEFAULT_COUNT),
    list: '',
  };
  return retarget(draft, sweep);
}

const number = (text: string) => (text.trim() === '' ? NaN : Number(text));
const VALUE_COUNT = `${MIN_SWEEP_VALUES} to ${MAX_SWEEP_VALUES}`;

/** The values to sweep, or what is wrong with them. */
export function sweepValues(sweep: SweepDraft): number[] | string {
  if (sweep.mode === 'range') {
    const [start, stop, count] = [number(sweep.start), number(sweep.stop), number(sweep.count)];
    if (!Number.isFinite(start) || !Number.isFinite(stop)) return 'Start and stop must be numbers';
    if (start === stop) return 'Start and stop must differ';
    if (!Number.isInteger(count) || count < MIN_SWEEP_VALUES || count > MAX_SWEEP_VALUES) {
      return `Count must be a whole number from ${VALUE_COUNT}`;
    }
    return rangeValues(start, stop, count);
  }
  const words = sweep.list.split(/[\s,]+/).filter((w) => w !== '');
  if (words.length < MIN_SWEEP_VALUES || words.length > MAX_SWEEP_VALUES) return `Enter ${VALUE_COUNT} values`;
  const bad = words.find((w) => !Number.isFinite(Number(w)));
  if (bad !== undefined) return `"${bad}" is not a number`;
  const values = words.map(Number);
  return new Set(values).size === values.length ? values : 'Values must be distinct';
}

export function validateSweep(draft: ScenarioDraft, sweep: SweepDraft): Errors {
  if (!sweep.enabled) return {};
  if (!draft.agents.some((a) => a.key === sweep.agentKey)) return { [SWEEP_FIELDS.agent]: 'Pick an agent' };
  const values = sweepValues(sweep);
  if (typeof values === 'string') return { [SWEEP_FIELDS.values]: values };
  if (sweep.field === 'mass' && values.some((v) => v <= 0)) {
    return { [SWEEP_FIELDS.values]: 'Every mass must be greater than 0' };
  }
  return {};
}

/** The POST /sweeps body. Call only once `validateSweep` (and the scenario's `validate`) pass. */
export function toSweepCreate(draft: ScenarioDraft, sweep: SweepDraft): SweepCreate {
  const { scenario, ...options } = toRunCreate(draft);
  const agent = draft.agents.find((a) => a.key === sweep.agentKey);
  const values = sweepValues(sweep);
  if (!agent || typeof values === 'string') throw new Error('toSweepCreate needs a valid sweep');
  return { base: scenario, param_path: `agents.${agent.name}.${sweep.field}`, values, ...options };
}

/** A POST /sweeps 422 on the form: `base.*` like a run's scenario, the parameter and the values on
 *  the sweep's fields (`values.<i>` named by its 1-based position). */
export function placeSweepErrors(draft: ScenarioDraft, fieldErrors: FieldError[]): Errors {
  const errors: Errors = {};
  const rest: FieldError[] = [];
  for (const { path, message } of fieldErrors) {
    const index = /^values\.(\d+)$/.exec(path);
    if (path === 'param_path') errors[SWEEP_FIELDS.field] ??= message;
    else if (index) errors[SWEEP_FIELDS.values] ??= `value ${Number(index[1]) + 1}: ${message}`;
    else if (path === 'values') errors[SWEEP_FIELDS.values] ??= message;
    else rest.push({ path: path.startsWith('base.') ? `scenario.${path.slice(5)}` : path, message });
  }
  const placed = placeServerErrors(draft, rest);
  for (const [field, message] of Object.entries(placed)) errors[field] ??= message;
  if (placed[FORM_ERROR]) errors[FORM_ERROR] = placed[FORM_ERROR];
  return errors;
}
