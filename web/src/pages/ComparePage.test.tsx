import { Theme } from '@radix-ui/themes';
import { act, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { API_URL } from 'config';
import type { Frame, Run } from 'api/types';
import { FakeEventSource } from 'test/fakeEventSource';
import ComparePage from './ComparePage';
import { expectNoAxeViolations } from 'test/axe';

type Trace = { name: string; x: number[]; line?: { dash: string }; marker?: { symbol: string } };

vi.mock('react-plotly.js', () => ({
  default: (props: { data: Trace[]; divId: string }) => (
    <pre data-testid={`plot-${props.divId}`}>{JSON.stringify(props.data)}</pre>
  ),
}));

const AGENTS = ['Sun', 'Planet'];

/** Run `dt` apart: run A steps 0.01 at a time, run B 0.02, so the same time is a different step. */
function frames(from: number, to: number, dt: number): Frame[] {
  return Array.from({ length: to - from }, (_, k) =>
    AGENTS.map((agent, i) => {
      const step = from + k;
      return {
        seq: step * 2 + i,
        agent_id: agent,
        step,
        t_start: Math.max(step - 1, 0) * dt,
        t_end: step * dt,
        state: {
          position: { x: step, y: i, z: 0 },
          velocity: { x: 1, y: 0, z: 0 },
          mass: 1,
          time: step * dt,
          timeStep: dt,
        },
      };
    }),
  ).flat();
}

function makeRun(id: string, change: Partial<Run> = {}): Run {
  const body = { position: { x: 0, y: 0, z: 0 }, velocity: { x: 0, y: 0, z: 0 }, mass: 1 };
  return {
    id,
    status: 'running',
    created_at: '2026-11-24T00:00:00Z',
    started_at: null,
    finished_at: null,
    agent_ids: AGENTS,
    iterations: 99,
    seed: 0,
    sweep_id: null,
    progress: { frames_written: 0, t_max: null },
    stats: null,
    scenario: { agents: { Sun: body, Planet: body } },
    error: null,
    ...change,
  };
}

const json = (status: number, data: unknown) =>
  Promise.resolve(new Response(JSON.stringify(data), { status, headers: { 'Content-Type': 'application/json' } }));

describe('ComparePage', () => {
  let runs: Record<string, Run>;
  let rafCallbacks: Map<number, FrameRequestCallback>;
  let rafId: number;

  beforeEach(() => {
    runs = { 'run-a': makeRun('run-a'), 'run-b': makeRun('run-b') };
    vi.stubGlobal(
      'fetch',
      vi.fn((url: string) => {
        const path = new URL(url).pathname;
        if (path.endsWith('/frames')) return json(200, { frames: [], next_seq: null });
        const run = runs[path.replace('/runs/', '')];
        return run ? json(200, run) : json(404, { error: 'not found' });
      }),
    );
    FakeEventSource.instances = [];
    vi.stubGlobal('EventSource', FakeEventSource);
    rafCallbacks = new Map();
    rafId = 1;
    vi.stubGlobal('requestAnimationFrame', (cb: FrameRequestCallback) => {
      rafCallbacks.set(rafId, cb);
      return rafId++;
    });
    vi.stubGlobal('cancelAnimationFrame', (id: number) => rafCallbacks.delete(id));
  });

  afterEach(() => vi.unstubAllGlobals());

  const animate = (ms: number) =>
    act(() => {
      const pending = [...rafCallbacks.values()];
      rafCallbacks.clear();
      pending.forEach((cb) => cb(ms));
    });

  function renderPage(url = '/compare?a=run-a&b=run-b') {
    render(
      <Theme>
        <MemoryRouter initialEntries={[url]}>
          <Routes>
            <Route path="/compare" element={<ComparePage />} />
            <Route path="/runs" element={<p>history</p>} />
            <Route path="/runs/:id" element={<p>playback</p>} />
          </Routes>
        </MemoryRouter>
      </Theme>,
    );
  }

  const stream = (id: string) => {
    const source = FakeEventSource.instances.find((s) => s.url === `${API_URL}/runs/${id}/stream`);
    if (!source) throw new Error(`no stream for ${id}`);
    return source;
  };
  const traces = (): Trace[] => JSON.parse(screen.getByTestId('plot-trajectories').textContent ?? '[]');
  /** Where each run's first body is drawn at the cursor (its dot), as that run's step number. */
  const dots = () => {
    const t = traces();
    return { a: t.find((x) => x.name === 'A · Sun' && x.marker)?.x, b: t.find((x) => x.name === 'B · Sun' && x.marker)?.x };
  };
  const seek = (t: number) => fireEvent.change(screen.getByLabelText('Playback time'), { target: { value: String(t) } });

  async function loadBoth() {
    renderPage();
    await screen.findByRole('heading', { name: 'Compare runs' });
    await waitFor(() => expect(() => stream('run-b')).not.toThrow());
    act(() => {
      stream('run-a').emit('frames', { frames: frames(0, 100, 0.01) }); // t = 0 … 0.99
      stream('run-b').emit('frames', { frames: frames(0, 30, 0.02) }); // t = 0 … 0.58
    });
    animate(0);
    fireEvent.click(screen.getByRole('button', { name: 'Pause' }));
  }

  it('overlays both runs in different styles, with each body in the same colour', async () => {
    await loadBoth();
    await waitFor(() => expect(traces()).toHaveLength(8)); // per run: a path + a dot per body
    const t = traces();
    expect(t.map((x) => x.name)).toEqual([
      'A · Sun', 'A · Planet', 'A · Sun', 'A · Planet',
      'B · Sun', 'B · Planet', 'B · Sun', 'B · Planet',
    ]);
    expect(t[0].line?.dash).toBe('solid');
    expect(t[4].line?.dash).toBe('dash');
    expect(t[2].marker?.symbol).not.toBe(t[6].marker?.symbol);
  });

  it('has no accessibility violations', async () => {
    await loadBoth();
    await expectNoAxeViolations(document.body);
  });

  it('keeps the two runs on the same time while scrubbing', async () => {
    await loadBoth();
    // The same time is step t/0.01 of run A and step t/0.02 of run B.
    for (const [time, a, b] of [
      [0.2, 20, 10],
      [0.5, 50, 25],
      [0.1, 10, 5],
    ] as const) {
      seek(time);
      await waitFor(() => expect(dots()).toEqual({ a: [a], b: [b] }));
    }
  });

  it('plays both runs forward together on one clock', async () => {
    await loadBoth();
    seek(0);
    fireEvent.click(screen.getByRole('button', { name: 'Play' }));
    animate(1000); // the clock's first frame only records the time
    animate(1250); // 0.25 s at 1×: 120 of A's (finer) steps per second → t = 0.3
    expect(screen.getByLabelText('Playback time')).toHaveAttribute('aria-valuetext', 't = 0.3000 of 0.9900');
    await waitFor(() => expect(dots()).toEqual({ a: [30], b: [15] }));
  });

  it('spans the longer run and holds the shorter one at its last state', async () => {
    await loadBoth();
    seek(0.9);
    await waitFor(() => expect(dots()).toEqual({ a: [90], b: [29] })); // B ends at step 29, t = 0.58
  });

  it('spans run B too when it is the longer one', async () => {
    renderPage();
    await screen.findByRole('heading', { name: 'Compare runs' });
    await waitFor(() => expect(() => stream('run-b')).not.toThrow());
    act(() => {
      stream('run-a').emit('frames', { frames: frames(0, 30, 0.01) }); // t = 0 … 0.29
      stream('run-b').emit('frames', { frames: frames(0, 100, 0.02) }); // t = 0 … 1.98
    });
    animate(0);
    fireEvent.click(screen.getByRole('button', { name: 'Pause' }));
    expect(screen.getByLabelText('Playback time')).toHaveAttribute('aria-valuetext', 't = 0.000 of 1.980');
    seek(1.5);
    await waitFor(() => expect(dots()).toEqual({ a: [29], b: [75] }));
  });

  it("shows each run's status, energy drift and a link to its playback", async () => {
    runs['run-a'] = makeRun('run-a', { status: 'succeeded', stats: { energy_drift_rel: 2e-6, closest_approach: null } });
    renderPage();
    const a = await screen.findByRole('region', { name: 'Run A' });
    expect(a).toHaveTextContent('succeeded');
    expect(a).toHaveTextContent('2.0e-6');
    expect(await screen.findByRole('region', { name: 'Run B' })).toHaveTextContent('running');
    fireEvent.click(screen.getByRole('link', { name: /^Open run A: / }));
    expect(await screen.findByText('playback')).toBeInTheDocument();
  });

  it('names the run that does not exist', async () => {
    delete runs['run-b'];
    renderPage();
    expect(await screen.findByRole('alert')).toHaveTextContent('Run B (run-b) does not exist.');
  });

  it.each(['/compare', '/compare?a=run-a', '/compare?a=run-a&b=run-a'])('asks for two different runs at %s', async (url) => {
    renderPage(url);
    expect(screen.getByText(/Pick two different runs to compare\./)).toBeInTheDocument();
    fireEvent.click(screen.getByRole('link', { name: 'Choose them from the run history' }));
    expect(await screen.findByText('history')).toBeInTheDocument();
  });
});
