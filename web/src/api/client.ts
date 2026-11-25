// The only module that talks HTTP to the API. Every failure becomes an ApiError carrying a Problem.

import { API_URL } from 'config';
import type {
  FieldError,
  FramesPage,
  FramesQuery,
  Preset,
  Problem,
  Run,
  RunCreate,
  RunsPage,
  RunSummary,
  Sweep,
  SweepCreate,
  SweepCreated,
} from './types';

export class ApiError extends Error {
  // status 0: the request never got a response (network down, CORS, API not running).
  constructor(
    readonly status: number,
    readonly problem: Problem,
  ) {
    super(problem.error);
    this.name = 'ApiError';
  }

  /** The per-field messages of a 422, or [] for any other error. */
  get fieldErrors(): FieldError[] {
    const { detail } = this.problem;
    if (this.status !== 422 || !Array.isArray(detail)) return [];
    return detail.filter(isFieldError);
  }
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function isFieldError(value: unknown): value is FieldError {
  return isRecord(value) && typeof value.path === 'string' && typeof value.message === 'string';
}

async function problemOf(response: Response): Promise<Problem> {
  const fallback = { error: `HTTP ${response.status}` };
  try {
    const body: unknown = await response.json();
    if (isRecord(body) && typeof body.error === 'string') {
      return 'detail' in body ? { error: body.error, detail: body.detail } : { error: body.error };
    }
    return fallback;
  } catch {
    return fallback; // not JSON, e.g. a proxy's HTML error page
  }
}

async function request<T>(path: string, init?: RequestInit): Promise<T> {
  let response: Response;
  try {
    response = await fetch(`${API_URL}${path}`, init);
  } catch (err) {
    throw new ApiError(0, { error: `cannot reach the API (${String(err)})` });
  }
  if (!response.ok) throw new ApiError(response.status, await problemOf(response));
  return (await response.json()) as T;
}

function query(params: Record<string, string | number | undefined>): string {
  const search = new URLSearchParams();
  for (const [key, value] of Object.entries(params)) {
    if (value !== undefined) search.set(key, String(value));
  }
  const text = search.toString();
  return text ? `?${text}` : '';
}

const runPath = (id: string) => `/runs/${encodeURIComponent(id)}`;
const sweepPath = (id: string) => `/sweeps/${encodeURIComponent(id)}`;

export const api = {
  presets: () => request<{ presets: Preset[] }>('/presets').then((body) => body.presets),

  createRun: (body: RunCreate) =>
    request<RunSummary>('/runs', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(body),
    }),

  listRuns: (params: { limit?: number; cursor?: string; sweep_id?: string } = {}) =>
    request<RunsPage>(`/runs${query(params)}`),

  getRun: (id: string) => request<Run>(runPath(id)),

  frames: (id: string, params: FramesQuery = {}) =>
    request<FramesPage>(`${runPath(id)}/frames${query(params)}`),

  cancelRun: (id: string) => request<RunSummary>(`${runPath(id)}/cancel`, { method: 'POST' }),

  /** URL for an EventSource: GET /runs/{id}/stream (Server-Sent Events). */
  streamUrl: (id: string) => `${API_URL}${runPath(id)}/stream`,

  createSweep: (body: SweepCreate) =>
    request<SweepCreated>('/sweeps', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(body),
    }),

  getSweep: (id: string) => request<Sweep>(sweepPath(id)),

  /** URL for an EventSource: GET /sweeps/{id}/stream, the whole sweep's run statuses. */
  sweepStreamUrl: (id: string) => `${API_URL}${sweepPath(id)}/stream`,
};
