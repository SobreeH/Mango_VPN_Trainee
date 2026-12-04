import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';
import { RoleName } from '@mango/shared';
import { NetworkTopology } from './NetworkTopology';

describe('NetworkTopology', () => {
  afterEach(cleanup);
  it('renders Headscale and live role counts', () => {
    render(<NetworkTopology lang="en" nodesByRole={{ [RoleName.ADMIN]: 2, [RoleName.STAFF]: 4, [RoleName.CUSTOMER]: 7 }} />);
    expect(screen.getByText('Headscale')).toBeInTheDocument();
    expect(screen.getByText(/tag:admin/)).toBeInTheDocument();
    expect(screen.getByText(/tag:staff/)).toBeInTheDocument();
    expect(screen.getByText(/tag:customer/)).toBeInTheDocument();
    expect(screen.getByText('7')).toBeInTheDocument();
  });
  it('shows selected role details', () => {
    render(<NetworkTopology lang="en" nodesByRole={{ [RoleName.ADMIN]: 1 }} />);
    fireEvent.click(screen.getByRole('button', { name: /inspect ADMIN role group/i }));
    expect(screen.getByRole('region', { name: /role group details/i })).toHaveTextContent('ADMIN');
  });
});
