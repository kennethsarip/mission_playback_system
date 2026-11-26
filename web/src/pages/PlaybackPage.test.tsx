import { Theme } from '@radix-ui/themes';
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { API_URL } from 'config';
import type { Frame, Run } from 'api/types';
import { FakeEventSource } from 'test/fakeEventSource';
import PlaybackPage from './PlaybackPage';
import { expectNoAxeViolations } from 'test/axe';

// Plotly needs WebGL, which jsdom lacks: record what each chart is given instead.
vi.mock('react-plotly.js', () => ({
  default: (props: { data: { name: string; x: number[] }[]; divId: string }) => (
    <pre data-testid={`plot-${props.divId}`}>{JSON.stringify(props.data)}</pre>
  ),
}));

const AGENTS = ['A', 'B'];

function frame(step: number, agent: string): Frame {
  const i = AGENTS.indexOf(agent);
  return {
    seq: step * 2 + i,
    agent_id: agent,
    step,
    t_start: Math.max(step - 1, 0) * 0.01,
    t_end: step * 0.01,
    state: {
      position: { x: step, y: i, z: 0 },
      velocity: { x: 1, y: 0, z: 0 },
      mass: 1,
      time: step * 0.01,
      timeStep: 0.01,
    },
  };
}
const steps = (from: number, to: number) =>
  Array.from({ length: to - from }, (_, k) => AGENTS.map((a) => frame(from + k, a))).flat();

function makeRun(change: Partial<Run> = {}): Run {
  const body = { position: { x: 0, y: 0, z: 0 }, velocity: { x: 0, y: 0, z: 0 }, mass: 1 };
  return {
    id: 'run-1',
    status: 'running',
    created_at: '2026-11-24T00:00:00Z',
    started_at: null,
    finished_at: null,
    agent_ids: AGENTS,
    iterations: 99,
    seed: 0,
    sweep_id: null,
    progress: { frames_written: 0, t_max: null },
    scenario: { agents: { A: body, B: body } },
    error: null,
    stats: null,
    ...change,
  };
}

const json = (status: number, data: unknown) =>
  Promise.resolve(
    new Response(JSON.stringify(data), { status, headers: { 'Content-Type': 'application/json' } }),
  );

describe('PlaybackPage', () => {
  let run: Run;
  let fetchMock: ReturnType<typeof vi.fn>;
  let framesResponse: (url: URL) => { frames: Frame[]; next_seq: number | null };
  let rafCallbacks: Map<number, FrameRequestCallback>;
  let rafId: number;

  beforeEach(() => {
    run = makeRun();
    framesResponse = () => ({ frames: [], next_seq: null });
    fetchMock = vi.fn((url: string, init?: RequestInit) => {
      const u = new URL(url);
      if (u.pathname === '/runs/run-1' && !init?.method) return json(200, run);
      if (u.pathname === '/runs/run-1/frames') return json(200, framesResponse(u));
      if (u.pathname === '/runs/run-1/cancel') return json(202, { ...run, status: 'running' });
      return json(404, { error: 'not found' });
    });
    vi.stubGlobal('fetch', fetchMock);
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

  // Unmount first: an effect still pending must not run against the real, missing EventSource.
  afterEach(() => {
    cleanup();
    vi.unstubAllGlobals();
  });

  /** Runs pending animation frames at wall-clock `ms` (a few rounds: frames schedule frames). */
  const animate = (ms: number) =>
    act(() => {
      const pending = [...rafCallbacks.values()];
      rafCallbacks.clear();
      pending.forEach((cb) => cb(ms));
    });

  async function renderPage() {
    render(
      <Theme>
        <MemoryRouter initialEntries={['/runs/run-1']}>
          <Routes>
            <Route path="/runs/:id" element={<PlaybackPage />} />
            <Route path="/" element={<p>builder</p>} />
            <Route path="/runs" element={<p>history</p>} />
          </Routes>
        </MemoryRouter>
      </Theme>,
    );
    await screen.findByRole('heading', { name: 'Run run-1' });
    // The stream opens in an effect after the run has loaded: wait for it before emitting.
    await waitFor(() => expect(FakeEventSource.instances.length).toBeGreaterThan(0));
  }

  const stream = () => FakeEventSource.latest();
  const plotted = (title: string): { name: string; x: number[] }[] =>
    JSON.parse(screen.getByTestId(`plot-${title}`).textContent ?? '[]');
  const statusText = () => screen.getByText(/^Status:/).textContent;
  const frameUrls = () =>
    fetchMock.mock.calls.map(([url]) => new URL(url as string)).filter((u) => u.pathname.endsWith('/frames'));

  it('shows the run and streams its frames into the charts', async () => {
    await renderPage();
    expect(stream().url).toBe(`${API_URL}/runs/run-1/stream`);
    expect(statusText()).toBe('Status: running');
    act(() => {
      stream().open();
      stream().emit('frames', { frames: steps(0, 30) });
    });
    animate(0); // the buffer's change lands on the next animation frame
    expect(screen.getByText('30 / 100')).toBeInTheDocument();
    await waitFor(() => expect(plotted('trajectories').length).toBe(4)); // a path + a dot per agent
    expect(plotted('trajectories').map((t) => t.name)).toEqual(['A', 'B', 'A', 'B']);
  });

  it('summarises a long list of bodies in the description, with the full list on hover', async () => {
    run = makeRun({ agent_ids: ['A', 'B', 'C', 'D', 'E'] });
    await renderPage();
    const description = screen.getByText(/iterations · seed/);
    expect(description).toHaveTextContent('A, B, C +2 more · 99 iterations · seed 0');
    expect(screen.getByTitle('A, B, C, D, E')).toBeInTheDocument();
  });

  it('has no accessibility violations', async () => {
    await renderPage();
    act(() => stream().emit('frames', { frames: steps(0, 30) }));
    await expectNoAxeViolations(document.body);
  });

  it('plays the shared clock forward and every chart follows it', async () => {
    await renderPage();
    act(() => stream().emit('frames', { frames: steps(0, 100) }));
    animate(1000); // the clock's first frame only records the time
    animate(1500); // 0.5 s at 1×: 120 steps/s × 0.01 per step → t = 0.6, step 60
    expect(screen.getByLabelText('Playback time')).toHaveAttribute('aria-valuetext', 't = 0.6000 of 0.9900');
    await waitFor(() => expect(plotted('speed')[0].x.at(-1)).toBeCloseTo(0.6));
    expect(plotted('trajectories')[0].x.length).toBe(61);
  });

  it('pauses, scrubs and changes speed', async () => {
    await renderPage();
    act(() => stream().emit('frames', { frames: steps(0, 100) }));
    animate(0);
    fireEvent.click(screen.getByRole('button', { name: 'Pause' }));
    fireEvent.change(screen.getByLabelText('Playback time'), { target: { value: '0.25' } });
    animate(5000);
    expect(screen.getByLabelText('Playback time')).toHaveAttribute('aria-valuetext', 't = 0.2500 of 0.9900');
    await waitFor(() => expect(plotted('trajectories')[0].x.length).toBe(26));
    fireEvent.change(screen.getByLabelText('Playback speed'), { target: { value: '4' } });
    fireEvent.click(screen.getByRole('button', { name: 'Play' }));
    animate(6000);
    animate(6100); // 0.1 s at 4×: 0.48 later
    expect(screen.getByLabelText('Playback time')).toHaveAttribute('aria-valuetext', 't = 0.7300 of 0.9900');
  });

  it('follows the newest data while live', async () => {
    await renderPage();
    act(() => stream().emit('frames', { frames: steps(0, 10) }));
    animate(0);
    fireEvent.click(screen.getByRole('checkbox', { name: 'Follow live' }));
    animate(10);
    act(() => stream().emit('frames', { frames: steps(10, 50) }));
    animate(20);
    animate(30);
    expect(screen.getByLabelText('Playback time')).toHaveAttribute('aria-valuetext', 't = 0.4900 of 0.4900');
  });

  it('announces status changes and ends with the run', async () => {
    await renderPage();
    expect(screen.getByRole('status')).toHaveAttribute('aria-live', 'polite');
    expect(screen.getByRole('button', { name: 'Cancel run' })).toBeInTheDocument();
    act(() => stream().emit('done', { status: 'succeeded' }));
    expect(statusText()).toBe('Status: succeeded');
    expect(screen.queryByRole('button', { name: 'Cancel run' })).not.toBeInTheDocument();
    expect(screen.getByRole('checkbox', { name: 'Follow live' })).toBeDisabled();
  });

  it("shows a live run's stats once it finishes, read once from the API", async () => {
    await renderPage();
    const strip = () => screen.getByText('Energy drift').closest('div');
    expect(strip()).toHaveTextContent('—');
    const runFetches = () => fetchMock.mock.calls.filter(([url]) => new URL(url as string).pathname === '/runs/run-1');
    expect(runFetches()).toHaveLength(1);
    run = makeRun({
      status: 'succeeded',
      stats: { energy_drift_rel: 2.5e-6, closest_approach: { agents: ['A', 'B'], distance: 1.25, t: 0.5 } },
    });
    act(() => stream().emit('done', { status: 'succeeded' }));
    await waitFor(() => expect(strip()).toHaveTextContent('2.5e-6'));
    expect(screen.getByText('Closest approach').closest('div')).toHaveTextContent('1.25 at t 0.5000');
    expect(runFetches()).toHaveLength(2); // one re-read when it finished, not a poll
  });

  it('shows why a run failed', async () => {
    await renderPage();
    act(() => stream().emit('error', { status: 'failed', error: 'RuntimeError: boom' }));
    expect(statusText()).toBe('Status: failed');
    expect(screen.getByText('The run failed: RuntimeError: boom')).toBeInTheDocument();
  });

  it('says when it is reconnecting', async () => {
    await renderPage();
    act(() => stream().open());
    expect(screen.queryByText(/Reconnecting/)).not.toBeInTheDocument();
    act(() => stream().fail());
    expect(screen.getByText(/Reconnecting to the live stream…/)).toBeInTheDocument();
  });

  it('cancels a live run', async () => {
    await renderPage();
    fireEvent.click(screen.getByRole('button', { name: 'Cancel run' }));
    await waitFor(() =>
      expect(fetchMock).toHaveBeenCalledWith(`${API_URL}/runs/run-1/cancel`, { method: 'POST' }),
    );
  });

  it('reports a failed cancel', async () => {
    await renderPage();
    fetchMock.mockImplementationOnce(() => json(500, { error: 'internal server error' }));
    fireEvent.click(screen.getByRole('button', { name: 'Cancel run' }));
    expect(await screen.findByText('Cancel failed: internal server error')).toBeInTheDocument();
  });

  it('loads a thinned overview of a long finished run before its detail', async () => {
    run = makeRun({ status: 'succeeded', iterations: 7999, progress: { frames_written: 16000, t_max: 79.99 } });
    framesResponse = (u) =>
      u.searchParams.get('after_seq')
        ? { frames: steps(4000, 4001), next_seq: null }
        : { frames: steps(0, 1), next_seq: 1 };
    await renderPage();
    await waitFor(() => expect(frameUrls()).toHaveLength(2));
    const [first, second] = frameUrls();
    expect(first.searchParams.get('stride')).toBe('8'); // 8000 steps → ≤ 1000 points
    expect(first.searchParams.get('limit')).toBe('10000');
    expect(second.searchParams.get('after_seq')).toBe('1'); // follows next_seq
    animate(0);
    expect(screen.getByLabelText('Playback time')).toHaveAttribute('aria-valuetext', 't = 0.000 of 79.99');
  });

  it('does not fetch an overview for a short or live run', async () => {
    await renderPage();
    act(() => stream().emit('frames', { frames: steps(0, 10) }));
    animate(0);
    expect(frameUrls()).toEqual([]);
  });

  it('fetches the frames at a scrubbed-to time that has not arrived yet', async () => {
    run = makeRun({ status: 'succeeded', iterations: 7999, progress: { frames_written: 16000, t_max: 79.99 } });
    // The overview has every 8th step; the window has the detail from step 5000 on.
    const every8th = Array.from({ length: 1000 }, (_, k) => steps(8 * k, 8 * k + 1)).flat();
    framesResponse = (u) =>
      u.searchParams.has('stride') ? { frames: every8th, next_seq: null } : { frames: steps(5000, 5100), next_seq: 10199 };
    await renderPage();
    await waitFor(() => expect(frameUrls()).toHaveLength(1)); // the overview
    animate(0);
    fireEvent.click(screen.getByRole('button', { name: 'Pause' }));
    fireEvent.change(screen.getByLabelText('Playback time'), { target: { value: '50.03' } });
    await waitFor(() => expect(frameUrls()).toHaveLength(2));
    const window = frameUrls()[1];
    expect(window.searchParams.get('from_t')).toBe('50'); // from step 5000, shown at t = 50.03
    expect(window.searchParams.get('limit')).toBe(String(500 * AGENTS.length));
    animate(10);
    await waitFor(() => expect(plotted('trajectories')[2].x).toEqual([5003])); // A's dot, exact
  });

  it('leaves the steps right after the stream’s position to the stream', async () => {
    run = makeRun({ status: 'succeeded', progress: { frames_written: 200, t_max: 0.99 } });
    await renderPage();
    act(() => stream().emit('frames', { frames: steps(0, 11) })); // the replay is at t = 0.1
    animate(0);
    fireEvent.click(screen.getByRole('button', { name: 'Pause' }));
    fireEvent.change(screen.getByLabelText('Playback time'), { target: { value: '0.5' } });
    animate(10);
    expect(frameUrls()).toEqual([]);
  });

  it('says when a run does not exist', async () => {
    fetchMock.mockImplementation(() => json(404, { error: 'not found' }));
    render(
      <Theme>
        <MemoryRouter initialEntries={['/runs/nope']}>
          <Routes>
            <Route path="/runs/:id" element={<PlaybackPage />} />
          </Routes>
        </MemoryRouter>
      </Theme>,
    );
    expect(await screen.findByRole('alert')).toHaveTextContent('This run does not exist.');
    expect(FakeEventSource.instances).toHaveLength(0);
  });

  it('reports other load failures', async () => {
    fetchMock.mockImplementation(() => Promise.reject(new TypeError('Failed to fetch')));
    render(
      <Theme>
        <MemoryRouter initialEntries={['/runs/run-1']}>
          <Routes>
            <Route path="/runs/:id" element={<PlaybackPage />} />
          </Routes>
        </MemoryRouter>
      </Theme>,
    );
    expect(await screen.findByRole('alert')).toHaveTextContent(
      'Could not load the run: cannot reach the API (TypeError: Failed to fetch)',
    );
  });
});
