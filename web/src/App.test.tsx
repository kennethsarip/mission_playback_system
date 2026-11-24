import { Theme } from '@radix-ui/themes';
import { render, screen, waitFor } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { API_URL } from 'config';
import App from './App';

// Plotly needs WebGL, which jsdom lacks. Record what each chart is given instead.
vi.mock('react-plotly.js', () => ({
  default: (props: { data: unknown; layout: { title: { text: string } } }) => (
    <pre data-testid={`plot-${props.layout.title.text}`}>{JSON.stringify(props.data)}</pre>
  ),
}));

const state = (x: number, vx: number) => ({
  position: { x, y: x + 1, z: 0 },
  velocity: { x: vx, y: 0, z: 0 },
  mass: 1,
  time: 0,
  timeStep: 0,
});

// Shape returned by GET /simulation: [t_start, t_end, {agentId: state}][]; frame 0 is the initial state.
const FRAMES = [
  [-999999999, 0, { Body1: state(-1, 0.5), Body2: state(10, -0.5) }],
  [0, 10, { Body1: state(-2, 0.6) }],
  [0, 10, { Body2: state(11, -0.6) }],
];

type Trace = { x: number[]; y: number[]; z: number[]; type: string };

function traces(title: string): Trace[] {
  return JSON.parse(screen.getByTestId(`plot-${title}`).textContent ?? '[]');
}

describe('App (results page)', () => {
  let fetchMock: ReturnType<typeof vi.fn>;

  beforeEach(() => {
    fetchMock = vi.fn().mockResolvedValue({ json: () => Promise.resolve(FRAMES) });
    vi.stubGlobal('fetch', fetchMock);
  });

  afterEach(() => vi.unstubAllGlobals());

  function renderApp() {
    render(
      <Theme>
        <MemoryRouter>
          <App />
        </MemoryRouter>
      </Theme>,
    );
  }

  it('fetches the latest simulation from the API', async () => {
    renderApp();
    await waitFor(() => expect(fetchMock).toHaveBeenCalledWith(`${API_URL}/simulation`));
  });

  it('plots one 3D trace per agent, in frame order, for position and velocity', async () => {
    renderApp();
    await waitFor(() => expect(traces('Position')).toHaveLength(2));

    const [body1, body2] = traces('Position');
    expect(body1).toMatchObject({ type: 'scatter3d', x: [-1, -2], y: [0, -1], z: [0, 0] });
    expect(body2).toMatchObject({ x: [10, 11], y: [11, 12] });

    const [v1, v2] = traces('Velocity');
    expect(v1.x).toEqual([0.5, 0.6]);
    expect(v2.x).toEqual([-0.5, -0.6]);
  });

  it('shows each agent’s initial position and velocity in the table', async () => {
    renderApp();
    const row = await screen.findByRole('row', { name: /Body1/ });
    expect(row).toHaveTextContent('(-1, 0, 0)');
    expect(row).toHaveTextContent('(0.5, 0, 0)');
    expect(screen.getByRole('row', { name: /Body2/ })).toHaveTextContent('(10, 11, 0)');
  });
});
