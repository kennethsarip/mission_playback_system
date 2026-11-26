import { Theme } from '@radix-ui/themes';
import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { MemoryRouter, Route, Routes, useLocation } from 'react-router-dom';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { API_URL } from 'config';
import type { Frame, RunStatus, RunSummary, Sweep } from 'api/types';
import { FakeEventSource } from 'test/fakeEventSource';
import SweepPage from './SweepPage';
import { expectNoAxeViolations } from 'test/axe';

type Trace = { x: number[]; y: number[] };
vi.mock('react-plotly.js', () => ({
  default: (props: { data: Trace[]; divId: string }) => (
    <pre data-testid={`plot-${props.divId}`}>{JSON.stringify(props.data)}</pre>
  ),
}));

const VALUES = [0.1, 0.12, 0.14];

function summary(i: number, status: RunStatus, drift: number | null = null): RunSummary {
  return {
    id: `run-${i}`,
    status,
    created_at: '2026-11-24T00:00:00Z',
    started_at: null,
    finished_at: null,
    agent_ids: ['Earth', 'Moon'],
    iterations: 400,
    seed: 0,
    sweep_id: 'sweep-1',
    progress: { frames_written: status === 'queued' ? 0 : 802, t_max: null },
    stats:
      drift === null
        ? null
        : { energy_drift_rel: drift, closest_approach: { agents: ['Earth', 'Moon'], distance: 10 * (i + 1), t: 1 } },
  };
}

function frames(): Frame[] {
  return [0, 1, 2].flatMap((step) =>
    ['Earth', 'Moon'].map((agent, i) => ({
      seq: step * 2 + i,
      agent_id: agent,
      step,
      t_start: 0,
      t_end: step,
      state: { position: { x: step * i, y: i, z: 0 }, velocity: { x: 0, y: 0, z: 0 }, mass: 1, time: step, timeStep: 1 },
    })),
  );
}

function CompareProbe() {
  return <p>compare {useLocation().search}</p>;
}

const json = (status: number, data: unknown) =>
  Promise.resolve(new Response(JSON.stringify(data), { status, headers: { 'Content-Type': 'application/json' } }));

describe('SweepPage', () => {
  let sweep: Sweep | null;
  let fetchMock: ReturnType<typeof vi.fn>;

  beforeEach(() => {
    sweep = {
      id: 'sweep-1',
      param_path: 'agents.Moon.velocity.y',
      values: VALUES,
      runs: [summary(0, 'succeeded', 1e-6), summary(1, 'running'), summary(2, 'queued')],
    };
    fetchMock = vi.fn((url: string) => {
      const u = new URL(url);
      if (u.pathname === '/sweeps/sweep-1') return sweep ? json(200, sweep) : json(404, { error: 'not found' });
      if (u.pathname.endsWith('/frames')) return json(200, { frames: frames(), next_seq: null });
      return json(404, { error: 'not found' });
    });
    vi.stubGlobal('fetch', fetchMock);
    FakeEventSource.instances = [];
    vi.stubGlobal('EventSource', FakeEventSource);
  });

  // Unmount first: an effect still pending must not run against the real, missing EventSource.
  afterEach(() => {
    cleanup();
    vi.unstubAllGlobals();
  });

  function renderPage() {
    render(
      <Theme>
        <MemoryRouter initialEntries={['/sweeps/sweep-1']}>
          <Routes>
            <Route path="/sweeps/:id" element={<SweepPage />} />
            <Route path="/compare" element={<CompareProbe />} />
            <Route path="/runs/:id" element={<p>playback</p>} />
          </Routes>
        </MemoryRouter>
      </Theme>,
    );
  }

  const card = (value: number) => screen.getByRole('region', { name: `Moon velocity.y = ${value}` });
  const frameUrls = () =>
    fetchMock.mock.calls.map(([url]) => new URL(url as string)).filter((u) => u.pathname.endsWith('/frames'));
  const plotted = (title: string): Trace[] => JSON.parse(screen.getByTestId(`plot-${title}`).textContent ?? '[]');
  const runsEvent = (runs: RunSummary[]) => act(() => FakeEventSource.latest().emit('runs', { runs }));
  /** The stream opens in an effect after the sweep has loaded. */
  const streamOpened = () => waitFor(() => expect(FakeEventSource.instances).toHaveLength(1));

  it('shows a loading state, then one card per value with its run status', async () => {
    renderPage();
    expect(screen.getByRole('status')).toHaveTextContent('Loading sweep…');
    expect(await screen.findByRole('heading', { name: 'Sweep of Moon velocity.y' })).toBeInTheDocument();
    expect(card(0.1)).toHaveTextContent('succeeded');
    expect(card(0.12)).toHaveTextContent('running');
    expect(card(0.14)).toHaveTextContent('queued');
    expect(screen.getByText('1 of 3 runs finished')).toBeInTheDocument();
  });

  it('has no accessibility violations', async () => {
    renderPage();
    await within(await waitFor(() => card(0.1))).findByRole('img');
    await expectNoAxeViolations(document.body);
  });

  it('draws a thumbnail of each finished run from a thinned frames page', async () => {
    renderPage();
    const img = await within(await waitFor(() => card(0.1))).findByRole('img', { name: 'Trajectories at velocity.y = 0.1' });
    expect(img.querySelectorAll('polyline')).toHaveLength(2); // one per body
    expect(frameUrls()).toHaveLength(1); // only the finished run
    expect(frameUrls()[0].pathname).toBe('/runs/run-0/frames');
    expect(frameUrls()[0].searchParams.get('stride')).toBe('3'); // 401 steps → ≤ ~150 points
    expect(within(card(0.12)).queryByRole('img')).not.toBeInTheDocument();
  });

  it('follows the sweep stream: statuses update and newly finished runs get thumbnails', async () => {
    renderPage();
    await streamOpened();
    expect(FakeEventSource.latest().url).toBe(`${API_URL}/sweeps/sweep-1/stream`);
    runsEvent([summary(0, 'succeeded', 1e-6), summary(1, 'succeeded', 3e-5), summary(2, 'failed')]);
    expect(card(0.12)).toHaveTextContent('succeeded');
    expect(card(0.14)).toHaveTextContent('failed');
    await waitFor(() => expect(within(card(0.12)).getByRole('img')).toBeInTheDocument());
    expect(within(card(0.14)).queryByRole('img')).not.toBeInTheDocument(); // a failed run has no picture
    expect(frameUrls().map((u) => u.pathname)).toEqual(['/runs/run-0/frames', '/runs/run-1/frames']); // once each
    act(() => FakeEventSource.latest().emit('done', {}));
    expect(FakeEventSource.latest().readyState).toBe(FakeEventSource.CLOSED);
  });

  it('charts each stat against the swept value for the runs that have stats', async () => {
    renderPage();
    await streamOpened();
    runsEvent([summary(0, 'succeeded', 1e-6), summary(1, 'running'), summary(2, 'succeeded', 4e-5)]);
    await waitFor(() => expect(plotted('energy-drift')[0].x).toEqual([0.1, 0.14]));
    expect(plotted('energy-drift')[0].y).toEqual([1e-6, 4e-5]);
    expect(plotted('closest-approach')[0]).toMatchObject({ x: [0.1, 0.14], y: [10, 30] });
  });

  it('compares the two extreme values', async () => {
    renderPage();
    fireEvent.click(await screen.findByRole('link', { name: 'Compare extremes' }));
    expect(await screen.findByText('compare ?a=run-0&b=run-2')).toBeInTheDocument();
  });

  it("links each value's run to its playback", async () => {
    renderPage();
    await screen.findByRole('heading', { name: 'Sweep of Moon velocity.y' });
    fireEvent.click(within(card(0.12)).getByRole('link', { name: 'Open run' }));
    expect(await screen.findByText('playback')).toBeInTheDocument();
  });

  it('says when the sweep does not exist', async () => {
    sweep = null;
    renderPage();
    expect(await screen.findByRole('alert')).toHaveTextContent('This sweep does not exist.');
    expect(FakeEventSource.instances).toHaveLength(0);
  });
});
