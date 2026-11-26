import { Theme } from '@radix-ui/themes';
import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { MemoryRouter, Route, Routes, useParams } from 'react-router-dom';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { API_URL } from 'config';
import ScenarioBuilderPage from './ScenarioBuilderPage';
import { expectNoAxeViolations } from 'test/axe';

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

function SweepPage() {
  return <p>sweep page {useParams().id}</p>;
}

function renderPage() {
  render(
    <Theme>
      <MemoryRouter initialEntries={['/']}>
        <Routes>
          <Route path="/" element={<ScenarioBuilderPage />} />
          <Route path="/runs/:id" element={<RunPage />} />
          <Route path="/runs" element={<p>history</p>} />
          <Route path="/sweeps/:id" element={<SweepPage />} />
        </Routes>
      </MemoryRouter>
    </Theme>,
  );
}

describe('ScenarioBuilderPage', () => {
  let fetchMock: ReturnType<typeof vi.fn>;
  let createResponse: () => Promise<Response>;
  let sweepResponse: () => Promise<Response>;

  beforeEach(() => {
    createResponse = () => json(202, { id: 'run-1', status: 'queued' });
    sweepResponse = () => json(202, { id: 'sweep-1', run_ids: ['r1', 'r2'] });
    fetchMock = vi.fn((url: string, init?: RequestInit) => {
      if (url === `${API_URL}/presets`) return json(200, { presets: PRESETS });
      if (url === `${API_URL}/runs` && init?.method === 'POST') return createResponse();
      if (url === `${API_URL}/sweeps` && init?.method === 'POST') return sweepResponse();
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

  it('has no accessibility violations, with the sweep open too', async () => {
    renderPage();
    await waitFor(() => expect(names()).toHaveLength(2));
    await expectNoAxeViolations(document.body);
    fireEvent.click(screen.getByRole('checkbox', { name: 'Run as a sweep' }));
    await expectNoAxeViolations(document.body);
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

  describe('sweeps', () => {
    const posts = () => fetchMock.mock.calls.filter(([, init]) => init?.method === 'POST');
    const sweepOn = async () => {
      renderPage();
      await waitFor(() => expect(names()).toHaveLength(2));
      fireEvent.click(screen.getByRole('checkbox', { name: 'Run as a sweep' }));
    };

    it("launches a sweep of the last agent's speed as POST /sweeps and opens the sweep page", async () => {
      await sweepOn();
      expect(screen.getByLabelText('Swept agent')).toHaveDisplayValue('Moon');
      expect(screen.getByLabelText('Swept field')).toHaveDisplayValue('velocity.y');
      expect(screen.getByLabelText('Start')).toHaveValue('0.104');
      expect(screen.getByLabelText('Stop')).toHaveValue('0.156');
      fireEvent.click(screen.getByRole('button', { name: 'Run sweep (5 runs)' }));
      expect(await screen.findByText('sweep page sweep-1')).toBeInTheDocument();
      const [url, init] = posts()[0];
      expect(url).toBe(`${API_URL}/sweeps`);
      expect(JSON.parse((init as RequestInit).body as string)).toEqual({
        base: { agents: { Earth: body(0, 0, 1), Moon: body(60, 0.13, 0.0123) } },
        param_path: 'agents.Moon.velocity.y',
        values: [0.104, 0.117, 0.13, 0.143, 0.156],
        iterations: 500,
      });
    });

    it("suggests a range around the newly picked field's value", async () => {
      await sweepOn();
      fireEvent.change(screen.getByLabelText('Swept field'), { target: { value: 'position.x' } });
      expect(screen.getByLabelText('Start')).toHaveValue('48');
      expect(screen.getByLabelText('Stop')).toHaveValue('72');
      fireEvent.change(screen.getByLabelText('Swept agent'), { target: { value: screen.getByRole('option', { name: 'Earth' }).getAttribute('value') } });
      expect([screen.getByLabelText('Start'), screen.getByLabelText('Stop')].map((e) => (e as HTMLInputElement).value)).toEqual(['-1', '1']);
    });

    it('takes a typed list of values instead of a range', async () => {
      await sweepOn();
      fireEvent.click(screen.getByRole('radio', { name: 'List' }));
      type('Values', '0.1, 0.12 0.2');
      fireEvent.click(screen.getByRole('button', { name: 'Run sweep (3 runs)' }));
      await screen.findByText('sweep page sweep-1');
      expect(JSON.parse((posts()[0][1] as RequestInit).body as string).values).toEqual([0.1, 0.12, 0.2]);
    });

    it('shows a bad range and does not submit it', async () => {
      await sweepOn();
      type('Count', '1');
      fireEvent.click(screen.getByRole('button', { name: 'Run sweep' }));
      expect(await screen.findByText('Count must be a whole number from 2 to 20')).toBeInTheDocument();
      expect(posts()).toEqual([]);
    });

    it("shows the server's verdict on a value next to the values", async () => {
      sweepResponse = () =>
        json(422, { error: 'validation failed', detail: [{ path: 'values.1', message: 'agents.Moon.mass: too big' }] });
      await sweepOn();
      fireEvent.click(screen.getByRole('button', { name: 'Run sweep (5 runs)' }));
      expect(await screen.findByText('value 2: agents.Moon.mass: too big')).toBeInTheDocument();
    });

    it('runs one simulation again once the sweep is turned off', async () => {
      await sweepOn();
      fireEvent.click(screen.getByRole('checkbox', { name: 'Run as a sweep' }));
      submit();
      expect(await screen.findByText('run page run-1')).toBeInTheDocument();
    });
  });
});
