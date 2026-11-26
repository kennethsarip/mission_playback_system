import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { API_URL } from 'config';
import { ApiError, api } from './client';

const SCENARIO = {
  agents: { A: { position: { x: 1, y: 0, z: 0 }, velocity: { x: 0, y: 1, z: 0 }, mass: 1 } },
};

function jsonResponse(status: number, body: unknown): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'Content-Type': 'application/json' },
  });
}

describe('api client', () => {
  let fetchMock: ReturnType<typeof vi.fn>;

  beforeEach(() => {
    fetchMock = vi.fn();
    vi.stubGlobal('fetch', fetchMock);
  });

  afterEach(() => vi.unstubAllGlobals());

  function lastCall(): [string, RequestInit | undefined] {
    return fetchMock.mock.calls.at(-1) as [string, RequestInit | undefined];
  }

  it('lists presets', async () => {
    const presets = [{ id: 'p', name: 'P', description: 'd', scenario: SCENARIO }];
    fetchMock.mockResolvedValue(jsonResponse(200, { presets }));
    expect(await api.presets()).toEqual(presets);
    expect(lastCall()[0]).toBe(`${API_URL}/presets`);
  });

  it('creates a run by POSTing JSON', async () => {
    fetchMock.mockResolvedValue(jsonResponse(202, { id: 'r1', status: 'queued' }));
    const run = await api.createRun({ scenario: SCENARIO, iterations: 10, seed: 3 });
    expect(run).toEqual({ id: 'r1', status: 'queued' });
    const [url, init] = lastCall();
    expect(url).toBe(`${API_URL}/runs`);
    expect(init?.method).toBe('POST');
    expect(init?.headers).toEqual({ 'Content-Type': 'application/json' });
    expect(JSON.parse(init?.body as string)).toEqual({
      scenario: SCENARIO,
      iterations: 10,
      seed: 3,
    });
  });

  it('creates a sweep by POSTing JSON, and gets and streams one at its paths', async () => {
    fetchMock.mockResolvedValue(jsonResponse(202, { id: 's1', run_ids: ['r1', 'r2'] }));
    const body = { base: SCENARIO, param_path: 'agents.A.mass', values: [1, 2], iterations: 10 };
    expect(await api.createSweep(body)).toEqual({ id: 's1', run_ids: ['r1', 'r2'] });
    const [url, init] = lastCall();
    expect([url, init?.method, init?.headers]).toEqual([
      `${API_URL}/sweeps`,
      'POST',
      { 'Content-Type': 'application/json' },
    ]);
    expect(JSON.parse(init?.body as string)).toEqual(body);
    fetchMock.mockResolvedValue(jsonResponse(200, {}));
    await api.getSweep('s/1');
    expect(lastCall()[0]).toBe(`${API_URL}/sweeps/s%2F1`);
    expect(api.sweepStreamUrl('s1')).toBe(`${API_URL}/sweeps/s1/stream`);
  });

  it('gets a run, lists runs and cancels a run at their paths', async () => {
    fetchMock.mockImplementation(() => Promise.resolve(jsonResponse(200, {})));
    await api.getRun('r1');
    expect(lastCall()[0]).toBe(`${API_URL}/runs/r1`);
    await api.listRuns();
    expect(lastCall()[0]).toBe(`${API_URL}/runs`);
    await api.listRuns({ limit: 5, cursor: 'c' });
    expect(lastCall()[0]).toBe(`${API_URL}/runs?limit=5&cursor=c`);
    await api.cancelRun('r1');
    expect(lastCall()).toEqual([`${API_URL}/runs/r1/cancel`, { method: 'POST' }]);
  });

  it('passes only the frame query params that are set', async () => {
    fetchMock.mockImplementation(() =>
      Promise.resolve(jsonResponse(200, { frames: [], next_seq: null })),
    );
    expect(await api.frames('r1')).toEqual({ frames: [], next_seq: null });
    expect(lastCall()[0]).toBe(`${API_URL}/runs/r1/frames`);
    await api.frames('r1', { from_t: 0, to_t: 2.5, stride: 4, limit: 100, after_seq: 0 });
    expect(lastCall()[0]).toBe(
      `${API_URL}/runs/r1/frames?from_t=0&to_t=2.5&stride=4&limit=100&after_seq=0`,
    );
  });

  it('escapes the run id in paths', async () => {
    fetchMock.mockResolvedValue(jsonResponse(200, {}));
    await api.getRun('a/b?c');
    expect(lastCall()[0]).toBe(`${API_URL}/runs/a%2Fb%3Fc`);
    expect(api.streamUrl('a/b')).toBe(`${API_URL}/runs/a%2Fb/stream`);
  });

  it('turns a 422 into an ApiError with its field errors', async () => {
    const detail = [
      { path: 'scenario.agents.A.mass', message: 'Input should be greater than 0' },
      { path: 'iterations', message: 'too big' },
      'not a field error',
      { path: 'seed' }, // no message
    ];
    fetchMock.mockResolvedValue(jsonResponse(422, { error: 'validation failed', detail }));
    const err = await api.createRun({ scenario: SCENARIO }).catch((e: unknown) => e);
    expect(err).toBeInstanceOf(ApiError);
    const apiErr = err as ApiError;
    expect(apiErr.status).toBe(422);
    expect(apiErr.message).toBe('validation failed');
    expect(apiErr.problem).toEqual({ error: 'validation failed', detail });
    expect(apiErr.fieldErrors).toEqual(detail.slice(0, 2));
  });

  it('has no field errors for a non-422 problem', async () => {
    fetchMock.mockResolvedValue(jsonResponse(404, { error: 'not found' }));
    const err = (await api.getRun('nope').catch((e: unknown) => e)) as ApiError;
    expect(err.status).toBe(404);
    expect(err.problem).toEqual({ error: 'not found' });
    expect(err.fieldErrors).toEqual([]);

    // Even a detail list that looks like field errors only counts on a 422.
    const detail = [{ path: 'iterations', message: 'nope' }];
    fetchMock.mockResolvedValue(jsonResponse(400, { error: 'bad request', detail }));
    const bad = (await api.getRun('r1').catch((e: unknown) => e)) as ApiError;
    expect(bad.problem.detail).toEqual(detail);
    expect(bad.fieldErrors).toEqual([]);
  });

  it('falls back to the status when the error body is not a Problem', async () => {
    fetchMock.mockResolvedValueOnce(new Response('<html>Bad Gateway</html>', { status: 502 }));
    const html = (await api.getRun('r1').catch((e: unknown) => e)) as ApiError;
    expect(html.problem).toEqual({ error: 'HTTP 502' });

    fetchMock.mockResolvedValueOnce(jsonResponse(500, { message: 'wrong shape' }));
    const shape = (await api.getRun('r1').catch((e: unknown) => e)) as ApiError;
    expect(shape.problem).toEqual({ error: 'HTTP 500' });
  });

  it('reports an unreachable API as status 0', async () => {
    fetchMock.mockRejectedValue(new TypeError('Failed to fetch'));
    const err = (await api.presets().catch((e: unknown) => e)) as ApiError;
    expect(err).toBeInstanceOf(ApiError);
    expect(err.status).toBe(0);
    expect(err.message).toBe('cannot reach the API (TypeError: Failed to fetch)');
  });
});
