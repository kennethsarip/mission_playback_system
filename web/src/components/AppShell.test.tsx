import { Theme } from '@radix-ui/themes';
import { fireEvent, render, screen, within } from '@testing-library/react';
import { createMemoryRouter, RouterProvider } from 'react-router-dom';
import { describe, expect, it } from 'vitest';
import AppShell from './AppShell';
import { expectNoAxeViolations } from 'test/axe';

function renderAt(url: string) {
  const router = createMemoryRouter(
    [
      {
        element: <AppShell />,
        children: [
          { path: '/', element: <p>builder</p> },
          { path: '/runs', element: <p>history</p> },
          { path: '/runs/:id', element: <p>run page</p> },
          { path: '/sweeps/:id', element: <p>sweep page</p> },
          { path: '/compare', element: <p>compare page</p> },
        ],
      },
    ],
    { initialEntries: [url] },
  );
  render(
    <Theme>
      <RouterProvider router={router} />
    </Theme>,
  );
}

const nav = () => within(screen.getByRole('navigation', { name: 'Main' }));

describe('AppShell', () => {
  it('shows the page inside a main landmark that the skip link targets', () => {
    renderAt('/');
    expect(screen.getByRole('main')).toHaveTextContent('builder');
    expect(screen.getByRole('link', { name: 'Skip to content' })).toHaveAttribute('href', '#main');
    expect(screen.getByRole('main')).toHaveAttribute('id', 'main');
  });

  it('has no accessibility violations, landmarks included', async () => {
    renderAt('/runs/3f2a91c0-1234');
    await expectNoAxeViolations(document.body, { inShell: true });
  });

  it('navigates between the builder and the run history, marking the current one', () => {
    renderAt('/');
    expect(nav().getByRole('link', { name: 'New simulation' })).toHaveAttribute('aria-current', 'page');
    fireEvent.click(nav().getByRole('link', { name: 'Run history' }));
    expect(screen.getByRole('main')).toHaveTextContent('history');
    expect(nav().getByRole('link', { name: 'Run history' })).toHaveAttribute('aria-current', 'page');
    expect(nav().getByRole('link', { name: 'New simulation' })).not.toHaveAttribute('aria-current');
  });

  it.each([
    ['/runs/3f2a91c0-1234', 'Run 3f2a91c0'],
    ['/sweeps/6f348d52-abcd', 'Sweep 6f348d52'],
    ['/compare?a=x&b=y', 'Comparison'],
  ])('names what is being viewed at %s', (url, label) => {
    renderAt(url);
    expect(screen.getByText(label)).toHaveAttribute('aria-current', 'page');
    // A run page is not "Run history": that nav entry stays unmarked.
    expect(nav().getByRole('link', { name: 'Run history' })).not.toHaveAttribute('aria-current');
  });

  it('shows no viewing entry on the builder or the history', () => {
    renderAt('/runs');
    expect(screen.queryByText(/^(Run|Sweep) [0-9a-f]{8}$/)).not.toBeInTheDocument();
    expect(screen.queryByText('Comparison')).not.toBeInTheDocument();
  });

  it('takes you home from the product mark', () => {
    renderAt('/runs');
    fireEvent.click(screen.getByRole('link', { name: 'Sedaro Nano home' }));
    expect(screen.getByRole('main')).toHaveTextContent('builder');
  });
});
