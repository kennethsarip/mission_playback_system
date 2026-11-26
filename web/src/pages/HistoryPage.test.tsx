import { Theme } from '@radix-ui/themes';
import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { MemoryRouter, Route, Routes, useLocation } from 'react-router-dom';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { RunSummary, RunsPage } from 'api/types';
import HistoryPage from './HistoryPage';
import { expectNoAxeViolations } from 'test/axe';

function CompareProbe() {
  return <p>compare {useLocation().search}</p>;
}

function summary(id: string, change: Partial<RunSummary> = {}): RunSummary {
  return {
    id,
    status: 'succeeded',
    created_at: '2026-11-24T10:30:00Z',
    started_at: '2026-11-24T10:30:01Z',
    finished_at: '2026-11-24T10:30:02Z',
    agent_ids: ['Earth', 'Moon'],
    iterations: 500,
    seed: 0,
    sweep_id: null,
    progress: { frames_written: 1002, t_max: 12.5 },
    stats: { energy_drift_rel: 8.7e-6, closest_approach: null },
    ...change,
  };
}

const json = (status: number, data: unknown) =>
  Promise.resolve(
    new Response(JSON.stringify(data), { status, headers: { 'Content-Type': 'application/json' } }),
  );

describe('HistoryPage', () => {
  let pages: Record<string, RunsPage>; // keyed by the cursor ('' = first page)
  let fail: boolean;
  let fetchMock: ReturnType<typeof vi.fn>;

  beforeEach(() => {
    pages = { '': { items: [summary('aaaaaaaa-1')], next_cursor: null } };
    fail = false;
    fetchMock = vi.fn((url: string) => {
      const u = new URL(url);
      if (u.pathname !== '/runs') return json(404, { error: 'not found' });
      if (fail) return json(500, { error: 'internal server error' });
      return json(200, pages[u.searchParams.get('cursor') ?? '']);
    });
    vi.stubGlobal('fetch', fetchMock);
  });

  afterEach(() => vi.unstubAllGlobals());

  function renderPage() {
    render(
      <Theme>
        <MemoryRouter initialEntries={['/runs']}>
          <Routes>
            <Route path="/runs" element={<HistoryPage />} />
            <Route path="/runs/:id" element={<p>playback</p>} />
            <Route path="/compare" element={<CompareProbe />} />
            <Route path="/sweeps/:id" element={<p>sweep page</p>} />
            <Route path="/" element={<p>builder</p>} />
          </Routes>
        </MemoryRouter>
      </Theme>,
    );
  }

  const rows = () => within(screen.getByRole('table')).getAllByRole('row').slice(1); // minus header
  const cursors = () => fetchMock.mock.calls.map(([url]) => new URL(url as string).searchParams.get('cursor'));

  it('shows a loading state, then one row per run', async () => {
    renderPage();
    expect(screen.getByRole('status')).toHaveTextContent('Loading runs…');
    await waitFor(() => expect(rows()).toHaveLength(1));
    const cells = within(rows()[0]).getAllByRole('cell').map((c) => c.textContent);
    expect(cells).toEqual([
      'aaaaaaaa',
      'succeeded',
      'Earth, Moon',
      new Date('2026-11-24T10:30:00Z').toLocaleString(),
      '500',
      '8.7e-6',
      '',
    ]);
  });

  it('has no accessibility violations', async () => {
    renderPage();
    await waitFor(() => expect(rows()).toHaveLength(1));
    await expectNoAxeViolations(document.body);
  });

  it('links each run to its playback page', async () => {
    renderPage();
    fireEvent.click(await screen.findByRole('link', { name: 'Open run aaaaaaaa' }));
    expect(await screen.findByText('playback')).toBeInTheDocument();
  });

  it('flags a high energy drift and shows a dash when there are no stats', async () => {
    pages[''] = {
      items: [
        summary('big-drift', { stats: { energy_drift_rel: 0.02, closest_approach: null } }),
        summary('no-stats', { status: 'running', stats: null }),
      ],
      next_cursor: null,
    };
    renderPage();
    await waitFor(() => expect(rows()).toHaveLength(2));
    expect(within(rows()[0]).getByText('2.0e-2')).toBeInTheDocument();
    expect(within(rows()[0]).getByText('high')).toBeInTheDocument();
    expect(within(rows()[1]).getByText('—')).toBeInTheDocument();
    expect(within(rows()[1]).queryByText('high')).not.toBeInTheDocument();
  });

  it('links a run that is part of a sweep to its sweep', async () => {
    pages[''] = { items: [summary('in-sweep', { sweep_id: 'sweep-1' }), summary('alone')], next_cursor: null };
    renderPage();
    await waitFor(() => expect(rows()).toHaveLength(2));
    expect(within(rows()[1]).queryByRole('link', { name: /sweep/i })).not.toBeInTheDocument();
    fireEvent.click(within(rows()[0]).getByRole('link', { name: 'Open sweep of run in-sweep' }));
    expect(await screen.findByText('sweep page')).toBeInTheDocument();
  });

  it('shows an empty state that leads to the builder', async () => {
    pages[''] = { items: [], next_cursor: null };
    renderPage();
    expect(await screen.findByText('No runs yet.')).toBeInTheDocument();
    expect(screen.queryByRole('table')).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole('link', { name: 'Start a simulation' }));
    expect(await screen.findByText('builder')).toBeInTheDocument();
  });

  it('shows an error with a retry that recovers', async () => {
    fail = true;
    renderPage();
    expect(await screen.findByRole('alert')).toHaveTextContent('Could not load runs: internal server error');
    fail = false;
    fireEvent.click(screen.getByRole('button', { name: 'Retry' }));
    await waitFor(() => expect(rows()).toHaveLength(1));
    expect(screen.queryByRole('alert')).not.toBeInTheDocument();
  });

  it('pages to older runs with the cursor, and back to newer ones', async () => {
    pages[''] = { items: [summary('page1')], next_cursor: 'c1' };
    pages.c1 = { items: [summary('page2')], next_cursor: null };
    renderPage();
    await waitFor(() => expect(rows()).toHaveLength(1));
    const older = screen.getByRole('button', { name: 'Older' });
    const newer = screen.getByRole('button', { name: 'Newer' });
    expect(newer).toBeDisabled();

    fireEvent.click(older);
    expect(await screen.findByRole('link', { name: 'Open run page2' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Older' })).toBeDisabled();
    expect(screen.getByRole('button', { name: 'Newer' })).toBeEnabled();

    fireEvent.click(screen.getByRole('button', { name: 'Newer' }));
    expect(await screen.findByRole('link', { name: 'Open run page1' })).toBeInTheDocument();
    expect(cursors()).toEqual([null, 'c1', null]);
  });

  it('refreshes the current page on request', async () => {
    renderPage();
    await waitFor(() => expect(rows()).toHaveLength(1));
    pages[''] = { items: [summary('newer'), summary('aaaaaaaa-1')], next_cursor: null };
    fireEvent.click(screen.getByRole('button', { name: 'Refresh' }));
    await waitFor(() => expect(rows()).toHaveLength(2));
  });

  it('keeps the rows visible while the next page loads', async () => {
    pages[''] = { items: [summary('page1')], next_cursor: 'c1' };
    pages.c1 = { items: [summary('page2')], next_cursor: null };
    renderPage();
    await waitFor(() => expect(rows()).toHaveLength(1));
    fireEvent.click(screen.getByRole('button', { name: 'Older' }));
    // Not replaced by the full-page loading state: the table stays, marked busy.
    const region = screen.getByRole('region', { name: 'Runs' });
    expect(region).toContainElement(screen.getByRole('table'));
    expect(region).toHaveAttribute('aria-busy', 'true');
    await screen.findByRole('link', { name: 'Open run page2' });
    expect(screen.getByRole('region', { name: 'Runs' })).toHaveAttribute('aria-busy', 'false');
  });

  describe('choosing two runs to compare', () => {
    beforeEach(() => {
      pages[''] = { items: [summary('run-1'), summary('run-2'), summary('run-3')], next_cursor: 'c1' };
      pages.c1 = { items: [summary('run-4')], next_cursor: null };
    });
    const pick = (id: string) => screen.getByRole('checkbox', { name: `Compare run ${id.slice(0, 8)}` });

    it('opens the compare page with the two chosen runs', async () => {
      renderPage();
      await waitFor(() => expect(rows()).toHaveLength(3));
      expect(screen.getByRole('button', { name: 'Compare 0 of 2' })).toBeDisabled();
      fireEvent.click(pick('run-1'));
      expect(screen.getByRole('button', { name: 'Compare 1 of 2' })).toBeDisabled();
      fireEvent.click(pick('run-3'));
      fireEvent.click(screen.getByRole('link', { name: 'Compare 2 runs' }));
      expect(await screen.findByText('compare ?a=run-1&b=run-3')).toBeInTheDocument();
    });

    it('allows at most two, and unticking frees a slot', async () => {
      renderPage();
      await waitFor(() => expect(rows()).toHaveLength(3));
      fireEvent.click(pick('run-1'));
      fireEvent.click(pick('run-2'));
      expect(pick('run-3')).toBeDisabled();
      expect(pick('run-1')).toBeEnabled(); // a chosen one can still be unticked
      fireEvent.click(pick('run-1'));
      expect(pick('run-3')).toBeEnabled();
      expect(screen.getByRole('button', { name: 'Compare 1 of 2' })).toBeDisabled();
    });

    it('keeps the choice across pages', async () => {
      renderPage();
      await waitFor(() => expect(rows()).toHaveLength(3));
      fireEvent.click(pick('run-2'));
      fireEvent.click(screen.getByRole('button', { name: 'Older' }));
      await screen.findByRole('link', { name: 'Open run run-4' });
      fireEvent.click(pick('run-4'));
      fireEvent.click(screen.getByRole('link', { name: 'Compare 2 runs' }));
      expect(await screen.findByText('compare ?a=run-2&b=run-4')).toBeInTheDocument();
    });
  });
});
