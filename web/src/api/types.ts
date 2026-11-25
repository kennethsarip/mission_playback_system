// The API contract (CLAUDE.md §8), mirrored exactly. Change §8 first, then this file.

export type Vec3 = { x: number; y: number; z: number };
export type AgentInit = { position: Vec3; velocity: Vec3; mass: number };
export type Scenario = { agents: Record<string, AgentInit> };
export type RunStatus = 'queued' | 'running' | 'succeeded' | 'failed' | 'cancelled';

export type RunSummary = {
  id: string;
  status: RunStatus;
  created_at: string;
  started_at: string | null;
  finished_at: string | null;
  agent_ids: string[];
  iterations: number;
  seed: number;
  sweep_id: string | null;
  progress: { frames_written: number; t_max: number | null };
  stats: RunStats | null; // set when a run succeeds or is cancelled
};

export type RunStats = {
  energy_drift_rel: number;
  closest_approach: { agents: [string, string]; distance: number; t: number } | null; // null: a single body
};

export type Run = RunSummary & { scenario: Scenario; error: string | null };

export type AgentState = AgentInit & { time: number; timeStep: number };

export type Frame = {
  seq: number;
  agent_id: string;
  step: number;
  t_start: number;
  t_end: number;
  state: AgentState;
};

export type Preset = { id: string; name: string; description: string; scenario: Scenario };

export type FieldError = { path: string; message: string };
export type Problem = { error: string; detail?: unknown };

export type RunCreate = { scenario: Scenario; iterations?: number; seed?: number };

export type SweepCreate = { base: Scenario; param_path: string; values: number[]; iterations?: number; seed?: number };
export type SweepCreated = { id: string; run_ids: string[] };
/** `runs[i]` used `values[i]`. */
export type Sweep = { id: string; param_path: string; values: number[]; runs: RunSummary[] };

export type FramesQuery = {
  after_seq?: number;
  from_t?: number;
  to_t?: number;
  agent?: string;
  stride?: number;
  limit?: number;
};

export type FramesPage = { frames: Frame[]; next_seq: number | null };
export type RunsPage = { items: RunSummary[]; next_cursor: string | null };

// Limits from app/api/schemas.py (the server enforces them; the form checks them as you type).
// The ID rule is the query grammar's identifier token: IDs are spliced into `agent!(<id>)`.
export const AGENT_ID_PATTERN = /^[A-Za-z][A-Za-z0-9]*$/;
export const MAX_AGENTS = 32;
export const MAX_ITERATIONS = 20_000;
export const DEFAULT_ITERATIONS = 500;
export const MAX_SEED = 2 ** 31 - 1;
export const MIN_SWEEP_VALUES = 2;
export const MAX_SWEEP_VALUES = 20;
/** What a sweep can vary on an agent: `agents.<id>.<field>` (api/schemas.py numeric_fields). */
export const SWEEPABLE_FIELDS = [
  'position.x',
  'position.y',
  'position.z',
  'velocity.x',
  'velocity.y',
  'velocity.z',
  'mass',
] as const;
export type SweepField = (typeof SWEEPABLE_FIELDS)[number];

export const FINISHED: ReadonlySet<RunStatus> = new Set(['succeeded', 'failed', 'cancelled']);
