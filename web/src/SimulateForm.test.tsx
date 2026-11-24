import { Theme } from '@radix-ui/themes';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { API_URL } from 'config';
import SimulateForm from './SimulateForm';

const DEFAULTS = {
  Body1: { position: { x: -0.73, y: 0, z: 0 }, velocity: { x: 0, y: -0.0015, z: 0 }, mass: 1 },
  Body2: { position: { x: 60.34, y: 0, z: 0 }, velocity: { x: 0, y: 0.13, z: 0 }, mass: 0.0123 },
};

function renderForm() {
  render(
    <Theme>
      <MemoryRouter initialEntries={['/']}>
        <Routes>
          <Route path="/" element={<SimulateForm />} />
          <Route path="/simulation" element={<p>results page</p>} />
        </Routes>
      </MemoryRouter>
    </Theme>,
  );
}

function sentBody(fetchMock: ReturnType<typeof vi.fn>): unknown {
  const [, init] = fetchMock.mock.calls[0] as [string, RequestInit];
  return JSON.parse(init.body as string);
}

describe('SimulateForm', () => {
  let fetchMock: ReturnType<typeof vi.fn>;

  beforeEach(() => {
    fetchMock = vi.fn().mockResolvedValue({ ok: true });
    vi.stubGlobal('fetch', fetchMock);
  });

  afterEach(() => {
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
  });

  it('renders both bodies with their default masses', () => {
    renderForm();
    expect(screen.getByRole('heading', { name: 'Body1' })).toBeInTheDocument();
    expect(screen.getByRole('heading', { name: 'Body2' })).toBeInTheDocument();
    const masses = screen.getAllByLabelText('Mass') as HTMLInputElement[];
    expect(masses.map((input) => Number(input.value))).toEqual([1, 0.0123]);
  });

  it('POSTs the scenario as JSON to the API and opens the results page', async () => {
    renderForm();
    fireEvent.click(screen.getByRole('button', { name: 'Submit' }));

    await screen.findByText('results page');
    expect(fetchMock).toHaveBeenCalledTimes(1);
    const [url, init] = fetchMock.mock.calls[0] as [string, RequestInit];
    expect(url).toBe(`${API_URL}/simulation`);
    expect(init.method).toBe('POST');
    expect(init.headers).toEqual({ 'Content-Type': 'application/json' });
    expect(sentBody(fetchMock)).toEqual(DEFAULTS);
  });

  it('sends edited values as numbers', async () => {
    renderForm();
    const body2Mass = screen.getAllByLabelText('Mass')[1];
    fireEvent.change(body2Mass, { target: { value: '0.5' } });
    fireEvent.click(screen.getByRole('button', { name: 'Submit' }));

    await waitFor(() => expect(fetchMock).toHaveBeenCalledTimes(1));
    expect(sentBody(fetchMock)).toEqual({ ...DEFAULTS, Body2: { ...DEFAULTS.Body2, mass: 0.5 } });
  });

  it('stays on the form when the API rejects the run', async () => {
    fetchMock.mockResolvedValue({ ok: false });
    const consoleError = vi.spyOn(console, 'error').mockImplementation(() => {});
    renderForm();
    fireEvent.click(screen.getByRole('button', { name: 'Submit' }));

    await waitFor(() => expect(consoleError).toHaveBeenCalled());
    expect(screen.queryByText('results page')).not.toBeInTheDocument();
    expect(screen.getByRole('heading', { name: 'Body1' })).toBeInTheDocument();
  });
});
