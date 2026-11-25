import { Theme } from '@radix-ui/themes';
import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { MemoryRouter, Route, Routes, useParams } from 'react-router-dom';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { API_URL } from 'config';
import ScenarioBuilderPage from './ScenarioBuilderPage';

const body = (x: number, vy: number, mass: number) => ({
  position: { x, y: 0, z: 0 },
  velocity: { x: 0, y: vy, z: 0 },
  mass,
});

const PRESETS = [
  {
    id: 'pair',
    name: 'A pair',
    description: 'Two bodies.',
    scenario: { agents: { Earth: body(0, 0, 1), Moon: body(60, 0.13, 0.0123) } },
  },
  {
    id: 'trio',
    name: 'A trio',
    description: 'Three bodies.',
    scenario: { agents: { A: body(-1, 0.5, 1), B: body(1, -0.5, 1), C: body(0, 0, 1) } },
  },
];

function json(status: number, data: unknown) {
  return Promise.resolve(
    new Response(JSON.stringify(data), { status, headers: { 'Content-Type': 'application/json' } }),
  );
}

function RunPage() {
  return <p>run page {useParams().id}</p>;
}

function renderPage() {
  render(
    <Theme>
      <MemoryRouter initialEntries={['/']}>
        <Routes>
          <Route path="/" element={<ScenarioBuilderPage />} />
          <Route path="/runs/:id" element={<RunPage />} />
          <Route path="/runs" element={<p>history</p>} />
        </Routes>
      </MemoryRouter>
    </Theme>,
  );
}

describe('ScenarioBuilderPage', () => {
  let fetchMock: ReturnType<typeof vi.fn>;
  let createResponse: () => Promise<Response>;

  beforeEach(() => {
    createResponse = () => json(202, { id: 'run-1', status: 'queued' });
    fetchMock = vi.fn((url: string, init?: RequestInit) => {
      if (url === `${API_URL}/presets`) return json(200, { presets: PRESETS });
      if (url === `${API_URL}/runs` && init?.method === 'POST') return createResponse();
      return json(404, { error: 'not found' });
    });
    vi.stubGlobal('fetch', fetchMock);
  });

  afterEach(() => vi.unstubAllGlobals());

  // A direct selector: Testing Library's label queries are quadratic in the number of inputs.
  const names = () =>
    Array.from(document.querySelectorAll<HTMLInputElement>('input[data-field$=".name"]')).map(
      (el) => el.value,
    );
  const submit = () => fireEvent.click(screen.getByRole('button', { name: 'Run simulation' }));
  const sent = () => {
    const call = fetchMock.mock.calls.find(([, init]) => init?.method === 'POST');
    return JSON.parse((call?.[1] as RequestInit).body as string);
  };
  const type = (label: string, value: string) =>
    fireEvent.change(screen.getByLabelText(label), { target: { value } });

  it('links to the run history', async () => {
    renderPage();
    fireEvent.click(screen.getByRole('link', { name: 'Run history' }));
    expect(await screen.findByText('history')).toBeInTheDocument();
  });

  it('fills the form from the first preset', async () => {
    renderPage();
    await waitFor(() => expect(names()).toEqual(['Earth', 'Moon']));
    expect(screen.getByText('Two bodies.')).toBeInTheDocument();
    expect(screen.getByLabelText('Moon position x')).toHaveValue('60');
    expect(screen.getByLabelText('Moon mass')).toHaveValue('0.0123');
  });

  it('switches presets', async () => {
    renderPage();
    await waitFor(() => expect(names()).toHaveLength(2));
    fireEvent.change(screen.getByLabelText('Preset'), { target: { value: 'trio' } });
    expect(names()).toEqual(['A', 'B', 'C']);
    expect(screen.getByRole('heading', { name: 'Agents (3 of 32)' })).toBeInTheDocument();
  });

  it('submits the scenario as POST /runs and opens the run page', async () => {
    renderPage();
    await waitFor(() => expect(names()).toHaveLength(2));
    type('Moon velocity y', '0.2');
    type('Iterations', '1500');
    type('Seed (optional)', '7');
    submit();
    expect(await screen.findByText('run page run-1')).toBeInTheDocument();
    expect(sent()).toEqual({
      scenario: { agents: { Earth: body(0, 0, 1), Moon: body(60, 0.2, 0.0123) } },
      iterations: 1500,
      seed: 7,
    });
  });

  it('adds, renames and removes agents', async () => {
    renderPage();
    await waitFor(() => expect(names()).toHaveLength(2));
    fireEvent.click(screen.getByRole('button', { name: 'Add agent' }));
    expect(names()).toEqual(['Earth', 'Moon', 'Body3']);
    type('Agent 3 name', 'Probe');
    fireEvent.click(screen.getByRole('button', { name: 'Remove Earth' }));
    expect(names()).toEqual(['Moon', 'Probe']);
    submit();
    await screen.findByText('run page run-1');
    expect(Object.keys(sent().scenario.agents)).toEqual(['Moon', 'Probe']);
  });

  it('keeps at least one agent and at most 32', async () => {
    renderPage();
    await waitFor(() => expect(names()).toHaveLength(2));
    fireEvent.click(screen.getByRole('button', { name: 'Remove Earth' }));
    expect(screen.getByRole('button', { name: 'Remove Moon' })).toBeDisabled();
    const add = screen.getByRole('button', { name: 'Add agent' });
    for (let i = 0; i < 31; i++) fireEvent.click(add);
    expect(names()).toHaveLength(32);
    expect(add).toBeDisabled();
  });

  it('checks agent names as you type and blocks the submit', async () => {
    renderPage();
    await waitFor(() => expect(names()).toHaveLength(2));
    type('Agent 2 name', 'Moon 2');
    const name = screen.getByLabelText('Agent 2 name');
    expect(name).toHaveAttribute('aria-invalid', 'true');
    expect(name).toHaveAccessibleDescription('Start with a letter; letters and digits only');
    type('Agent 2 name', 'Earth');
    expect(name).toHaveAccessibleDescription('Another agent has this name');
    submit();
    // Both duplicates are flagged; focus goes to the first invalid field.
    await waitFor(() => expect(screen.getByLabelText('Agent 1 name')).toHaveFocus());
    expect(fetchMock.mock.calls.some(([, init]) => init?.method === 'POST')).toBe(false);
  });

  it('shows a 422 next to the field it names and focuses it', async () => {
    createResponse = () =>
      json(422, {
        error: 'validation failed',
        detail: [{ path: 'scenario.agents.Moon.mass', message: 'Input should be less than 5' }],
      });
    renderPage();
    await waitFor(() => expect(names()).toHaveLength(2));
    submit();
    const mass = screen.getByLabelText('Moon mass');
    await waitFor(() => expect(mass).toHaveAccessibleDescription('Input should be less than 5'));
    expect(mass).toHaveFocus();
    type('Moon mass', '0.5'); // editing clears the server's stale verdict
    expect(mass).not.toHaveAttribute('aria-invalid');
  });

  it('shows errors that match no field, and a failed request, as an alert', async () => {
    createResponse = () =>
      json(422, { error: 'validation failed', detail: [{ path: 'scenario', message: 'nope' }] });
    renderPage();
    await waitFor(() => expect(names()).toHaveLength(2));
    submit();
    expect(await screen.findByRole('alert')).toHaveTextContent('scenario: nope');

    createResponse = () => json(503, { error: 'service unavailable' });
    submit();
    await waitFor(() =>
      expect(screen.getByRole('alert')).toHaveTextContent(
        'Could not start the run: service unavailable',
      ),
    );
    expect(screen.queryByText(/run page/)).not.toBeInTheDocument();
  });

  it('still works when presets fail to load', async () => {
    fetchMock.mockImplementation((url: string) =>
      url.endsWith('/presets') ? Promise.reject(new TypeError('down')) : createResponse(),
    );
    renderPage();
    expect(await screen.findByRole('alert')).toHaveTextContent('Presets are unavailable');
    expect(names()).toEqual(['Body1']);
    submit();
    await screen.findByText('run page run-1');
    expect(sent().scenario.agents.Body1.mass).toBe(1);
  });

  it('labels every input of every agent', async () => {
    renderPage();
    await waitFor(() => expect(names()).toHaveLength(2));
    const moon = screen.getByRole('group', { name: 'Agent Moon' });
    expect(within(moon).getAllByRole('textbox')).toHaveLength(8); // name, 3 + 3 axes, mass
    for (const input of within(moon).getAllByRole('textbox')) {
      expect(input).toHaveAccessibleName();
    }
  });
});
