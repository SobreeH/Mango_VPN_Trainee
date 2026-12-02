import { afterEach, describe, expect, it } from 'vitest';
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { RoleName } from '@mango/shared';
import { NetworkTopology } from './NetworkTopology';

describe('NetworkTopology', () => {
  afterEach(() => {
    cleanup();
  });

  it('renders honest placeholders instead of fallback addresses when disconnected', () => {
    const { container } = render(
      <NetworkTopology isConnected={false} activeProviderName="WireGuard" lang="en" />,
    );

    expect(screen.getByText('Unassigned')).toBeInTheDocument();
    expect(screen.getAllByText('Not connected').length).toBeGreaterThanOrEqual(2);
    expect(container.textContent).not.toContain('10.13.13.2');
    expect(container.textContent).not.toContain('127.0.0.1:51820');
    expect(container.textContent).not.toContain('10.30.1.0/24');
    expect(container.textContent).not.toContain('10.20.0.0/16');
    expect(container.textContent).not.toContain('10.13.13.0/24');

    fireEvent.click(screen.getByRole('button', { name: /inspect gateway node/i }));
    const region = screen.getByRole('region', { name: /topology node details/i });
    expect(region).toHaveTextContent('Not connected');
    expect(region).not.toHaveTextContent('Curve25519');
    expect(region).not.toHaveTextContent('127.0.0.1:51820');

    fireEvent.click(screen.getByRole('button', { name: /inspect network node/i }));
    expect(region).toHaveTextContent('Connect to VPN to view permitted subnets');
    expect(region).not.toHaveTextContent('10.30.1.0/24');
    expect(region).not.toHaveTextContent('10.13.13.0/24');
  });

  it('does not show a fallback subnet on the network card when disconnected with role-specific values', () => {
    const { container } = render(
      <NetworkTopology isConnected={false} activeProviderName="WireGuard" userRole={RoleName.CUSTOMER} lang="en" />,
    );

    expect(container.textContent).not.toContain('10.30.1.0/24');
    expect(container.textContent).not.toContain('Subnet:');
  });

  it('renders live values when connected', () => {
    render(
      <NetworkTopology
        isConnected
        assignedIp="10.13.13.9"
        serverEndpoint="vpn.mango.internal:51820"
        allowedIps={['10.20.0.0/16', '10.25.0.0/16']}
        publicKey="PUBKEY1234567890ABCDEF"
        activeProviderName="WireGuard"
        lang="en"
      />,
    );

    expect(screen.getByText('IP: 10.13.13.9')).toBeInTheDocument();
    expect(screen.getByText('vpn.mango.internal:51820')).toBeInTheDocument();
    expect(screen.getByText('Subnet: 10.20.0.0/16')).toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: /inspect gateway node/i }));
    const region = screen.getByRole('region', { name: /topology node details/i });
    expect(region).toHaveTextContent('X25519 (PUBKEY1234...)');
    expect(region).not.toHaveTextContent('Not connected');

    fireEvent.click(screen.getByRole('button', { name: /inspect network node/i }));
    expect(region).toHaveTextContent('10.20.0.0/16');
    expect(region).toHaveTextContent('10.25.0.0/16');
    expect(region).not.toHaveTextContent('Connect to VPN to view permitted subnets');
  });

  it('shows the active provider name as cipher context when connected without a public key', () => {
    render(
      <NetworkTopology
        isConnected
        assignedIp="10.40.0.2"
        serverEndpoint="fg.mango.internal:443"
        activeProviderName="Fortinet SSL-VPN"
        lang="en"
      />,
    );

    fireEvent.click(screen.getByRole('button', { name: /inspect gateway node/i }));
    expect(screen.getByRole('region', { name: /topology node details/i })).toHaveTextContent('Fortinet SSL-VPN');
  });
});
