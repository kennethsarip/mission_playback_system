import { Theme } from '@radix-ui/themes';
import { render, screen } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { describe, expect, it } from 'vitest';
import SimulateForm from './SimulateForm';

describe('SimulateForm', () => {
  it('renders both bodies with their default masses', () => {
    render(
      <Theme>
        <MemoryRouter>
          <SimulateForm />
        </MemoryRouter>
      </Theme>,
    );

    expect(screen.getByRole('heading', { name: 'Body1' })).toBeInTheDocument();
    expect(screen.getByRole('heading', { name: 'Body2' })).toBeInTheDocument();
    const masses = screen.getAllByLabelText('Mass') as HTMLInputElement[];
    expect(masses.map((input) => Number(input.value))).toEqual([1, 0.0123]);
  });
});
