import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { GatewayIpamMode, RoleName, VpnProviderType } from '@mango/shared';
import { AgentStatusCard } from './AgentStatusCard';

describe('AgentStatusCard (fetch seam)', () => {
  const fetchMock = vi.fn();
  const wireguardGateway = {
    id: 'gw-wireguard',
    name: 'WireGuard HQ',
    providerType: VpnProviderType.WIREGUARD,
    endpoint: 'vpn.mango.internal:51820',
    subnetCidr: '10.20.0.0/16',
    ipamMode: GatewayIpamMode.API_MANAGED,
    dns: [],
    allowedRoles: [RoleName.STAFF],
    isDefault: true,
    isEnabled: true,
    createdAt: '2026-11-24T00:00:00.000Z',
    updatedAt: '2026-11-24T00:00:00.000Z',
  };

  beforeEach(() => {
    fetchMock.mockReset();
    vi.stubGlobal('fetch', fetchMock);
    const store = new Map<string, string>();
    vi.stubGlobal('localStorage', {
      getItem: (k: string) => store.get(k) ?? null,
      setItem: (k: string, v: string) => { store.set(k, v); },
      removeItem: (k: string) => { store.delete(k); },
      clear: () => { store.clear(); },
    });
    try { window.sessionStorage?.clear?.(); } catch {}
  });

  afterEach(() => {
    cleanup();
    vi.unstubAllGlobals();
    try { window.localStorage?.clear?.(); } catch {}
    try { window.sessionStorage?.clear?.(); } catch {}
  });

  it('displays Agent Unreachable when /health fails with a network error and never fakes readiness', async () => {
    fetchMock.mockRejectedValueOnce(new Error('Failed to fetch'));

    render(<AgentStatusCard />);

    await waitFor(() => {
      expect(screen.getByText(/agent unreachable/i)).toBeInTheDocument();
    });
    expect(screen.queryByText(/paired & ready/i)).not.toBeInTheDocument();
  });

  it('displays Agent Reachable (Unpaired) when /health succeeds and no pairing token is set', async () => {
    fetchMock.mockResolvedValueOnce(
      new Response(
        JSON.stringify({
          status: 'ok',
          service: 'mango-agent-windows',
          version: '2.0.0',
          tunnelActive: false,
        }),
        { status: 200, headers: { 'Content-Type': 'application/json' } },
      ),
    );

    render(<AgentStatusCard />);

    await waitFor(() => {
      expect(screen.getByText(/agent reachable \(unpaired\)/i)).toBeInTheDocument();
    });
    expect(screen.getByText(/v2\.0\.0/i)).toBeInTheDocument();
    expect(screen.getByLabelText(/agent pairing token/i)).toBeInTheDocument();
  });

  it('stays Unpaired and shows server error when /status rejects pairing token with 401', async () => {
    fetchMock
      .mockResolvedValueOnce(
        new Response(
          JSON.stringify({
            status: 'ok',
            service: 'mango-agent-windows',
            version: '2.0.0',
            tunnelActive: false,
          }),
          { status: 200, headers: { 'Content-Type': 'application/json' } },
        ),
      )
      .mockResolvedValueOnce(
        new Response(
          JSON.stringify({
            success: false,
            error: {
              code: 'INVALID_PAIRING_TOKEN',
              message: 'Missing or invalid pairing token',
            },
          }),
          { status: 401, headers: { 'Content-Type': 'application/json' } },
        ),
      );

    render(<AgentStatusCard />);

    await waitFor(() => {
      expect(screen.getByLabelText(/agent pairing token/i)).toBeInTheDocument();
    });

    fireEvent.change(screen.getByLabelText(/agent pairing token/i), {
      target: { value: 'wrong-token' },
    });
    fireEvent.click(screen.getByRole('button', { name: /submit pairing token/i }));

    await waitFor(() => {
      expect(screen.getByRole('alert')).toHaveTextContent(/missing or invalid pairing token/i);
    });
    expect(screen.getByText(/agent reachable \(unpaired\)/i)).toBeInTheDocument();
    expect(screen.queryByText(/paired & ready/i)).not.toBeInTheDocument();
  });

  it('displays Agent Paired & Ready when /health and /status succeed with valid pairing token', async () => {
    fetchMock
      .mockResolvedValueOnce(
        new Response(
          JSON.stringify({
            status: 'ok',
            service: 'mango-agent-windows',
            version: '2.0.0',
            tunnelActive: false,
          }),
          { status: 200, headers: { 'Content-Type': 'application/json' } },
        ),
      )
      .mockResolvedValueOnce(
        new Response(
          JSON.stringify({
            state: 'disconnected',
            version: '2.0.0',
            publicKey: 'AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA=',
            assignedIp: null,
            serverEndpoint: null,
            connectedSince: null,
            bytesReceived: 0,
            bytesSent: 0,
            lastError: null,
          }),
          { status: 200, headers: { 'Content-Type': 'application/json' } },
        ),
      );

    render(<AgentStatusCard />);

    await waitFor(() => {
      expect(screen.getByLabelText(/agent pairing token/i)).toBeInTheDocument();
    });

    fireEvent.change(screen.getByLabelText(/agent pairing token/i), {
      target: { value: 'valid-pairing-token' },
    });
    fireEvent.click(screen.getByRole('button', { name: /submit pairing token/i }));

    await waitFor(() => {
      expect(screen.getByText(/agent paired & ready/i)).toBeInTheDocument();
    });

    expect(screen.getByText(/disconnected/i)).toBeInTheDocument();
    expect(fetchMock).toHaveBeenLastCalledWith(
      'http://127.0.0.1:47821/status',
      expect.objectContaining({
        method: 'GET',
        headers: expect.objectContaining({
          'X-Mango-Agent-Token': 'valid-pairing-token',
        }),
      }),
    );
  });

  it('connects VPN via ticket + agent /connect, displays assigned IP and permitted networks, and disconnects', async () => {
    fetchMock
      .mockResolvedValueOnce(
        new Response(
          JSON.stringify({
            status: 'ok',
            service: 'mango-agent-windows',
            version: '2.0.0',
            tunnelActive: false,
          }),
          { status: 200, headers: { 'Content-Type': 'application/json' } },
        ),
      )
      .mockResolvedValueOnce(
        new Response(
          JSON.stringify({
            state: 'disconnected',
            version: '2.0.0',
            publicKey: 'AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA=',
            assignedIp: null,
            serverEndpoint: null,
            allowedIps: [],
            connectedSince: null,
            bytesReceived: 0,
            bytesSent: 0,
            lastError: null,
          }),
          { status: 200, headers: { 'Content-Type': 'application/json' } },
        ),
      )
      .mockResolvedValueOnce(
        new Response(
          JSON.stringify({
            ticket: 'one-time-connect-ticket',
            expiresAt: '2026-11-20T03:00:00Z',
            expiresInSeconds: 60,
          }),
          { status: 201, headers: { 'Content-Type': 'application/json' } },
        ),
      )
      .mockResolvedValueOnce(
        new Response(
          JSON.stringify({
            success: true,
            message: 'WireGuard tunnel connected',
            state: 'connected',
            publicKey: 'BBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBB=',
            sessionId: 'sess-123',
            assignedIp: '10.13.13.4',
            serverEndpoint: 'vpn.mango.internal:51820',
            allowedIps: ['10.20.0.0/16'],
            connectedSince: '2026-11-20T02:59:00Z',
          }),
          { status: 200, headers: { 'Content-Type': 'application/json' } },
        ),
      )
      .mockResolvedValueOnce(
        new Response(
          JSON.stringify({
            success: true,
            message: 'WireGuard tunnel disconnected',
            state: 'disconnected',
          }),
          { status: 200, headers: { 'Content-Type': 'application/json' } },
        ),
      );

    render(<AgentStatusCard accessToken="jwt-access-token" userRole={RoleName.STAFF} gateways={[wireguardGateway]} />);

    await waitFor(() => {
      expect(screen.getByLabelText(/agent pairing token/i)).toBeInTheDocument();
    });

    fireEvent.change(screen.getByLabelText(/agent pairing token/i), {
      target: { value: 'valid-pairing-token' },
    });
    fireEvent.click(screen.getByRole('button', { name: /submit pairing token/i }));

    await waitFor(() => {
      expect(screen.getByRole('button', { name: /connect vpn/i })).toBeInTheDocument();
    });

    fireEvent.click(screen.getByRole('button', { name: /connect vpn/i }));

    await waitFor(() => {
      expect(screen.getByText('10.13.13.4')).toBeInTheDocument();
    });
    expect(screen.getByText('10.20.0.0/16')).toBeInTheDocument();
    expect(screen.getByText(/^connected$/i)).toBeInTheDocument();
    expect(screen.getByText(/connected role/i)).toBeInTheDocument();
    expect(screen.getByText('STAFF')).toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: /disconnect vpn/i }));

    await waitFor(() => {
      expect(screen.getByText(/^disconnected$/i)).toBeInTheDocument();
    });
    expect(screen.queryByText('10.13.13.4')).not.toBeInTheDocument();
    expect(screen.queryByText(/connected role/i)).not.toBeInTheDocument();
  });

  it.each([
    { name: 'real Go agent', supportsDevUserHint: false },
    { name: 'mock agent', supportsDevUserHint: true },
  ])('gates dev user hint for $name across pair, connect, and disconnect', async ({ supportsDevUserHint }) => {
    const health = {
      status: 'ok',
      service: 'mango-agent-windows',
      version: '2.0.0',
      tunnelActive: false,
      ...(supportsDevUserHint ? { supportsDevUserHint: true } : {}),
    };
    fetchMock
      .mockResolvedValueOnce(
        new Response(JSON.stringify(health), { status: 200, headers: { 'Content-Type': 'application/json' } }),
      )
      .mockResolvedValueOnce(
        new Response(
          JSON.stringify({
            state: 'disconnected',
            version: '2.0.0',
            publicKey: 'AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA=',
            assignedIp: null,
            serverEndpoint: null,
            allowedIps: [],
            connectedSince: null,
            bytesReceived: 0,
            bytesSent: 0,
            lastError: null,
          }),
          { status: 200, headers: { 'Content-Type': 'application/json' } },
        ),
      )
      .mockResolvedValueOnce(
        new Response(
          JSON.stringify({ ticket: 'one-time-connect-ticket', expiresAt: '2026-11-20T03:00:00Z', expiresInSeconds: 60 }),
          { status: 201, headers: { 'Content-Type': 'application/json' } },
        ),
      )
      .mockResolvedValueOnce(
        new Response(
          JSON.stringify({
            success: true,
            message: 'WireGuard tunnel connected',
            state: 'connected',
            publicKey: 'BBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBB=',
            sessionId: 'sess-123',
            assignedIp: '10.13.13.4',
            serverEndpoint: 'vpn.mango.internal:51820',
            allowedIps: ['10.20.0.0/16'],
            connectedSince: '2026-11-20T02:59:00Z',
          }),
          { status: 200, headers: { 'Content-Type': 'application/json' } },
        ),
      )
      .mockResolvedValueOnce(
        new Response(
          JSON.stringify({ success: true, message: 'WireGuard tunnel disconnected', state: 'disconnected' }),
          { status: 200, headers: { 'Content-Type': 'application/json' } },
        ),
      );

    render(
      <AgentStatusCard
        accessToken="jwt-access-token"
        username="staff01"
        userRole={RoleName.STAFF}
        gateways={[wireguardGateway]}
      />,
    );

    await waitFor(() => expect(screen.getByLabelText(/agent pairing token/i)).toBeInTheDocument());
    fireEvent.change(screen.getByLabelText(/agent pairing token/i), {
      target: { value: 'valid-pairing-token' },
    });
    fireEvent.click(screen.getByRole('button', { name: /submit pairing token/i }));
    await waitFor(() => expect(screen.getByRole('button', { name: /connect vpn/i })).toBeInTheDocument());

    fireEvent.click(screen.getByRole('button', { name: /connect vpn/i }));
    await waitFor(() => expect(screen.getByText('10.13.13.4')).toBeInTheDocument());
    fireEvent.click(screen.getByRole('button', { name: /disconnect vpn/i }));
    await waitFor(() => expect(screen.getByText(/^disconnected$/i)).toBeInTheDocument());

    const statusCall = fetchMock.mock.calls.find(([url]) => url === 'http://127.0.0.1:47821/status');
    const connectCall = fetchMock.mock.calls.find(([url]) => url === 'http://127.0.0.1:47821/connect');
    const disconnectCall = fetchMock.mock.calls.find(([url]) => url === 'http://127.0.0.1:47821/disconnect');
    expect(statusCall).toBeDefined();
    expect(connectCall).toBeDefined();
    expect(disconnectCall).toBeDefined();

    if (supportsDevUserHint) {
      expect(statusCall?.[1]?.headers).toEqual(expect.objectContaining({ 'X-Mango-Dev-User': 'staff01' }));
      expect(connectCall?.[1]?.headers).toEqual(expect.objectContaining({ 'X-Mango-Dev-User': 'staff01' }));
      expect(JSON.parse(String(connectCall?.[1]?.body))).toEqual(expect.objectContaining({ userHint: 'staff01' }));
      expect(disconnectCall?.[1]?.headers).toEqual(
        expect.objectContaining({
          'X-Mango-Dev-User': 'staff01',
          'Content-Type': 'application/json',
        }),
      );
      expect(JSON.parse(String(disconnectCall?.[1]?.body))).toEqual({ userHint: 'staff01' });
    } else {
      expect(statusCall?.[1]?.headers).not.toEqual(expect.objectContaining({ 'X-Mango-Dev-User': expect.anything() }));
      expect(connectCall?.[1]?.headers).not.toEqual(expect.objectContaining({ 'X-Mango-Dev-User': expect.anything() }));
      expect(JSON.parse(String(connectCall?.[1]?.body))).not.toHaveProperty('userHint');
      expect(disconnectCall?.[1]?.headers).not.toEqual(expect.objectContaining({ 'X-Mango-Dev-User': expect.anything() }));
      expect(disconnectCall?.[1]?.headers).not.toEqual(expect.objectContaining({ 'Content-Type': expect.anything() }));
      expect(disconnectCall?.[1]?.body).toBeUndefined();
    }
  });

  it('surfaces connect errors honestly without faking connected state', async () => {
    fetchMock
      .mockResolvedValueOnce(
        new Response(
          JSON.stringify({
            status: 'ok',
            service: 'mango-agent-windows',
            version: '2.0.0',
            tunnelActive: false,
          }),
          { status: 200, headers: { 'Content-Type': 'application/json' } },
        ),
      )
      .mockResolvedValueOnce(
        new Response(
          JSON.stringify({
            state: 'disconnected',
            version: '2.0.0',
            publicKey: 'AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA=',
            assignedIp: null,
            serverEndpoint: null,
            allowedIps: [],
            connectedSince: null,
            bytesReceived: 0,
            bytesSent: 0,
            lastError: null,
          }),
          { status: 200, headers: { 'Content-Type': 'application/json' } },
        ),
      )
      .mockResolvedValueOnce(
        new Response(
          JSON.stringify({
            ticket: 'expired-ticket',
            expiresAt: '2026-11-20T03:00:00Z',
            expiresInSeconds: 60,
          }),
          { status: 201, headers: { 'Content-Type': 'application/json' } },
        ),
      )
      .mockResolvedValueOnce(
        new Response(
          JSON.stringify({
            success: false,
            error: {
              code: 'API_CONNECT_REJECTED',
              message: 'Connect ticket has expired',
            },
          }),
          { status: 401, headers: { 'Content-Type': 'application/json' } },
        ),
      );

    render(<AgentStatusCard accessToken="jwt-access-token" userRole={RoleName.STAFF} gateways={[wireguardGateway]} />);

    await waitFor(() => {
      expect(screen.getByLabelText(/agent pairing token/i)).toBeInTheDocument();
    });

    fireEvent.change(screen.getByLabelText(/agent pairing token/i), {
      target: { value: 'valid-pairing-token' },
    });
    fireEvent.click(screen.getByRole('button', { name: /submit pairing token/i }));

    await waitFor(() => {
      expect(screen.getByRole('button', { name: /connect vpn/i })).toBeInTheDocument();
    });

    fireEvent.click(screen.getByRole('button', { name: /connect vpn/i }));

    await waitFor(() => {
      expect(screen.getByRole('alert')).toHaveTextContent(/connect ticket has expired/i);
    });
    expect(screen.queryByText(/^connected$/i)).not.toBeInTheDocument();
  });

  it('connects via selected Fortinet provider and forwards providerType to local agent', async () => {
    const fortinetGateway = {
      id: 'gw-fortinet',
      name: 'Fortinet HQ',
      providerType: VpnProviderType.FORTINET,
      endpoint: 'fg.mango.internal:443',
      subnetCidr: '10.40.0.0/24',
      ipamMode: GatewayIpamMode.API_MANAGED,
      dns: [],
      allowedRoles: [RoleName.STAFF],
      isDefault: true,
      isEnabled: true,
      createdAt: '2026-11-24T00:00:00.000Z',
      updatedAt: '2026-11-24T00:00:00.000Z',
    };
    fetchMock
      .mockResolvedValueOnce(
        new Response(
          JSON.stringify({
            status: 'ok',
            service: 'mango-agent-windows',
            version: '2.0.0',
            tunnelActive: false,
          }),
          { status: 200, headers: { 'Content-Type': 'application/json' } },
        ),
      )
      .mockResolvedValueOnce(
        new Response(
          JSON.stringify({
            state: 'disconnected',
            version: '2.0.0',
            publicKey: 'AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA=',
            providerType: VpnProviderType.WIREGUARD,
            assignedIp: null,
            serverEndpoint: null,
            allowedIps: [],
            connectedSince: null,
            bytesReceived: 0,
            bytesSent: 0,
            lastError: null,
          }),
          { status: 200, headers: { 'Content-Type': 'application/json' } },
        ),
      )
      .mockResolvedValueOnce(
        new Response(
          JSON.stringify({
            ticket: 'fg-ticket-1',
            expiresAt: '2026-11-24T03:00:00Z',
            expiresInSeconds: 60,
          }),
          { status: 201, headers: { 'Content-Type': 'application/json' } },
        ),
      )
      .mockResolvedValueOnce(
        new Response(
          JSON.stringify({
            success: true,
            message: 'Fortinet SSL-VPN tunnel connected',
            state: 'connected',
            providerType: VpnProviderType.FORTINET,
            peerIdentity: 'fortinet-alice-1',
            publicKey: 'fortinet-alice-1',
            sessionId: 'sess-fg-1',
            assignedIp: '10.40.0.2',
            serverEndpoint: 'fg.mango.internal:443',
            allowedIps: ['10.20.0.0/16'],
            connectedSince: '2026-11-24T02:59:00Z',
          }),
          { status: 200, headers: { 'Content-Type': 'application/json' } },
        ),
      );

    render(
      <AgentStatusCard
        accessToken="jwt-access-token"
        userRole={RoleName.STAFF}
        gateways={[fortinetGateway]}
      />,
    );

    await waitFor(() => {
      expect(screen.getByLabelText(/agent pairing token/i)).toBeInTheDocument();
    });

    fireEvent.change(screen.getByLabelText(/agent pairing token/i), {
      target: { value: 'valid-pairing-token' },
    });
    fireEvent.click(screen.getByRole('button', { name: /submit pairing token/i }));

    await waitFor(() => {
      expect(screen.getByLabelText(/vpn provider/i)).toBeInTheDocument();
    });

    fireEvent.change(screen.getByLabelText(/vpn provider/i), {
      target: { value: `gw:${fortinetGateway.id}` },
    });
    fireEvent.click(screen.getByRole('button', { name: /connect vpn/i }));

    await waitFor(() => {
      expect(screen.getByText('10.40.0.2')).toBeInTheDocument();
    });

    expect(screen.getByText('fg.mango.internal:443')).toBeInTheDocument();
    expect(screen.getAllByText(/Fortinet SSL-VPN/i).length).toBeGreaterThan(0);

    const agentConnectCall = fetchMock.mock.calls[3]!;
    expect(agentConnectCall[0]).toBe('http://127.0.0.1:47821/connect');
    expect(JSON.parse(String(agentConnectCall[1]?.body))).toEqual(
      expect.objectContaining({
        ticket: 'fg-ticket-1',
        providerType: VpnProviderType.FORTINET,
      }),
    );
  });

  it('allows inspecting Client, Gateway, and Network topology nodes interactively', async () => {
    fetchMock
      .mockResolvedValueOnce(
        new Response(
          JSON.stringify({
            status: 'ok',
            service: 'mango-agent-windows',
            version: '2.0.0',
            tunnelActive: true,
          }),
          { status: 200, headers: { 'Content-Type': 'application/json' } },
        ),
      )
      .mockResolvedValueOnce(
        new Response(
          JSON.stringify({
            state: 'connected',
            version: '2.0.0',
            publicKey: 'PUBKEY1234567890ABCDEF',
            assignedIp: '10.13.13.9',
            serverEndpoint: 'vpn.mango.internal:51820',
            allowedIps: ['10.20.0.0/16', '10.25.0.0/16'],
            connectedSince: '2026-11-25T02:00:00Z',
            bytesReceived: 2048,
            bytesSent: 1024,
            lastError: null,
          }),
          { status: 200, headers: { 'Content-Type': 'application/json' } },
        ),
      );

    render(<AgentStatusCard accessToken="jwt-token" userRole={RoleName.STAFF} />);

    await waitFor(() => {
      expect(screen.getByLabelText(/agent pairing token/i)).toBeInTheDocument();
    });

    fireEvent.change(screen.getByLabelText(/agent pairing token/i), {
      target: { value: 'valid-pairing-token' },
    });
    fireEvent.click(screen.getByRole('button', { name: /submit pairing token/i }));

    expect(await screen.findByText('TUNNEL ACTIVE')).toBeInTheDocument();

    // Inspect Client Node
    fireEvent.click(screen.getByRole('button', { name: /Inspect client node/i }));
    const region = screen.getByRole('region', { name: /Topology node details/i });
    expect(region).toHaveTextContent('10.13.13.9');

    // Inspect Gateway Node
    fireEvent.click(screen.getByRole('button', { name: /Inspect gateway node/i }));
    expect(region).toHaveTextContent('PUBKEY1234');
    expect(region).toHaveTextContent('CONNECTED (Zero-Trust)');

    // Inspect Network Node
    fireEvent.click(screen.getByRole('button', { name: /Inspect network node/i }));
    expect(region).toHaveTextContent('10.25.0.0/16');

    // Close inspector
    fireEvent.click(screen.getByRole('button', { name: /Close node details/i }));
    expect(screen.queryByRole('region', { name: /Topology node details/i })).not.toBeInTheDocument();
  });

  it('supports English language (lang="en") and Light mode (isDark={false}) in AgentStatusCard and NetworkTopology', async () => {
    fetchMock
      .mockResolvedValueOnce(
        new Response(
          JSON.stringify({
            status: 'ok',
            service: 'mango-agent-windows',
            version: '2.0.0',
            tunnelActive: false,
          }),
          { status: 200, headers: { 'Content-Type': 'application/json' } },
        ),
      )
      .mockResolvedValueOnce(
        new Response(
          JSON.stringify({
            state: 'disconnected',
            version: '2.0.0',
            publicKey: 'PUBKEY1234567890ABCDEF',
            assignedIp: null,
            serverEndpoint: null,
            allowedIps: [],
            connectedSince: null,
            bytesReceived: 0,
            bytesSent: 0,
            lastError: null,
          }),
          { status: 200, headers: { 'Content-Type': 'application/json' } },
        ),
      );

    render(
      <AgentStatusCard
        accessToken="jwt-token"
        userRole={RoleName.CUSTOMER}
        lang="en"
        isDark={false}
      />,
    );

    await waitFor(() => {
      expect(screen.getByLabelText(/agent pairing token/i)).toBeInTheDocument();
    });
    fireEvent.change(screen.getByLabelText(/agent pairing token/i), {
      target: { value: 'valid-pairing-token' },
    });
    fireEvent.click(screen.getByRole('button', { name: /submit pairing token/i }));

    expect(await screen.findByText('Ready to Connect VPN')).toBeInTheDocument();
    expect(screen.getByText('Your Device')).toBeInTheDocument();
    expect(screen.getByText('Corporate Network')).toBeInTheDocument();
    expect(screen.getByText('Permitted Networks')).toBeInTheDocument();
  });

  it('renders Windows-first installer links and popup errors in the unreachable onboarding card', async () => {
    fetchMock.mockRejectedValueOnce(new Error('Failed to fetch'));
    vi.spyOn(window, 'open').mockReturnValue(null);

    render(
      <AgentStatusCard
        lang="en"
        agentVersions={[
          {
            id: 'ver-win',
            version: '2.1.0',
            platform: 'windows-x64',
            downloadUrl: 'https://downloads.mango.local/mango-agent-setup-2.1.0.exe',
            sha256Checksum: 'a'.repeat(64),
            isActive: true,
            isRequired: false,
            releasedAt: '2026-12-01T00:00:00.000Z',
          },
          {
            id: 'ver-lnx',
            version: '2.1.0',
            platform: 'linux-x64',
            downloadUrl: 'https://downloads.mango.local/mango-vpn-agent_2.1.0_amd64.deb',
            sha256Checksum: 'b'.repeat(64),
            isActive: true,
            isRequired: false,
            releasedAt: '2026-12-01T00:00:00.000Z',
          },
        ]}
      />,
    );

    await waitFor(() => {
      expect(screen.getByText(/agent unreachable/i)).toBeInTheDocument();
    });

    const installerLinks = screen.getAllByRole('link', { name: /download windows agent/i });
    expect(installerLinks).toHaveLength(1);
    expect(installerLinks[0]).toHaveAttribute(
      'href',
      'https://downloads.mango.local/mango-agent-setup-2.1.0.exe',
    );
    expect(screen.getByRole('button', { name: /^pair agent$/i })).toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: /^pair agent$/i }));
    await waitFor(() => {
      expect(screen.getByRole('alert')).toHaveTextContent(/popup blocked/i);
    });

    vi.restoreAllMocks();
  });

  it('completes one-click popup pairing in unpaired state, saves token, and ignores untrusted messages', async () => {
    const store = new Map<string, string>();
    vi.stubGlobal('localStorage', {
      getItem: (k: string) => store.get(k) ?? null,
      setItem: (k: string, v: string) => { store.set(k, v); },
      removeItem: (k: string) => { store.delete(k); },
      clear: () => { store.clear(); },
    });
    const popup = { closed: false } as Window;
    const openSpy = vi.spyOn(window, 'open').mockReturnValue(popup);

    fetchMock
      .mockResolvedValueOnce(
        new Response(
          JSON.stringify({
            status: 'ok',
            service: 'mango-agent-windows',
            version: '2.1.0',
            tunnelActive: false,
            supportsInteractivePairing: true,
          }),
          { status: 200, headers: { 'Content-Type': 'application/json' } },
        ),
      )
      .mockResolvedValueOnce(
        new Response(
          JSON.stringify({
            status: 'ok',
            service: 'mango-agent-windows',
            version: '2.1.0',
            tunnelActive: false,
            supportsInteractivePairing: true,
          }),
          { status: 200, headers: { 'Content-Type': 'application/json' } },
        ),
      )
      .mockResolvedValueOnce(
        new Response(
          JSON.stringify({
            state: 'disconnected',
            version: '2.1.0',
            publicKey: 'PUBKEY1234567890ABCDEF',
            assignedIp: null,
            serverEndpoint: null,
            allowedIps: [],
            connectedSince: null,
            bytesReceived: 0,
            bytesSent: 0,
            lastError: null,
          }),
          { status: 200, headers: { 'Content-Type': 'application/json' } },
        ),
      );

    render(<AgentStatusCard accessToken="jwt-token" userRole={RoleName.CUSTOMER} lang="en" apiBaseUrl="https://vpn.mango.lab" />);

    await waitFor(() => {
      expect(screen.getByRole('button', { name: /pair agent \(one click\)/i })).toBeInTheDocument();
    });

    fireEvent.click(screen.getByRole('button', { name: /pair agent \(one click\)/i }));
    expect(openSpy).toHaveBeenCalledTimes(1);
    const pairUrl = new URL(String(openSpy.mock.calls[0]![0]));
    expect(pairUrl.pathname).toBe('/pair');
    expect(pairUrl.searchParams.get('api')).toBe('https://vpn.mango.lab');
    const nonce = pairUrl.searchParams.get('nonce')!;

    // Wrong origin and wrong nonce must be ignored
    window.dispatchEvent(
      new MessageEvent('message', {
        origin: 'https://evil.example',
        source: popup,
        data: { type: 'mango-agent-paired', nonce, pairingToken: 'evil-tok' },
      }),
    );
    window.dispatchEvent(
      new MessageEvent('message', {
        origin: 'http://127.0.0.1:47821',
        source: popup,
        data: { type: 'mango-agent-paired', nonce: 'wrong-nonce', pairingToken: 'evil-tok' },
      }),
    );

    // Matching origin + nonce completes pairing
    window.dispatchEvent(
      new MessageEvent('message', {
        origin: 'http://127.0.0.1:47821',
        source: popup,
        data: { type: 'mango-agent-paired', nonce, pairingToken: 'popup-paired-token' },
      }),
    );

    expect(await screen.findByText('Ready to Connect VPN')).toBeInTheDocument();
    expect(store.get('mango_agent_pairing_token')).toBe('popup-paired-token');
    expect(fetchMock.mock.calls[2]?.[1]?.headers).toEqual(
      expect.objectContaining({ 'X-Mango-Agent-Token': 'popup-paired-token' }),
    );
    vi.restoreAllMocks();
  });

  it('renders honest empty gateway and subnet states without fake fallbacks and keeps Disconnect enabled', async () => {
    fetchMock
      .mockResolvedValueOnce(
        new Response(
          JSON.stringify({
            status: 'ok',
            service: 'mango-agent-windows',
            version: '2.1.0',
            tunnelActive: false,
          }),
          { status: 200, headers: { 'Content-Type': 'application/json' } },
        ),
      )
      .mockResolvedValueOnce(
        new Response(
          JSON.stringify({
            state: 'disconnected',
            version: '2.1.0',
            publicKey: 'PUBKEY1234567890ABCDEF',
            assignedIp: null,
            serverEndpoint: null,
            allowedIps: [],
            connectedSince: null,
            bytesReceived: 0,
            bytesSent: 0,
            lastError: null,
          }),
          { status: 200, headers: { 'Content-Type': 'application/json' } },
        ),
      );

    render(
      <AgentStatusCard
        accessToken="jwt-token"
        userRole={RoleName.CUSTOMER}
        gateways={[]}
        lang="en"
      />,
    );

    await waitFor(() => {
      expect(screen.getByLabelText(/agent pairing token/i)).toBeInTheDocument();
    });
    fireEvent.change(screen.getByLabelText(/agent pairing token/i), {
      target: { value: 'saved-tok' },
    });
    fireEvent.click(screen.getByRole('button', { name: /submit pairing token/i }));

    expect(await screen.findByText('Ready to Connect VPN')).toBeInTheDocument();
    expect(screen.getByLabelText(/vpn provider/i)).toHaveTextContent(/no vpn gateways available/i);
    expect(screen.getByRole('button', { name: /connect vpn/i })).toBeDisabled();
    expect(screen.getByText(/connect to view policy-permitted subnets/i)).toBeInTheDocument();
    expect(screen.queryByText('10.20.0.0/16')).not.toBeInTheDocument();

    // Even if gateways become empty while connected, Disconnect must remain usable
    cleanup();
    window.localStorage.clear();
    fetchMock
      .mockResolvedValueOnce(
        new Response(
          JSON.stringify({
            status: 'ok',
            service: 'mango-agent-windows',
            version: '2.1.0',
            tunnelActive: true,
          }),
          { status: 200, headers: { 'Content-Type': 'application/json' } },
        ),
      )
      .mockResolvedValueOnce(
        new Response(
          JSON.stringify({
            state: 'connected',
            version: '2.1.0',
            publicKey: 'PUBKEY1234567890ABCDEF',
            assignedIp: '10.13.13.5',
            serverEndpoint: 'vpn.mango.lab:51820',
            allowedIps: ['10.30.1.0/24'],
            connectedSince: '2026-12-01T02:00:00Z',
            bytesReceived: 100,
            bytesSent: 200,
            lastError: null,
          }),
          { status: 200, headers: { 'Content-Type': 'application/json' } },
        ),
      );

    render(
      <AgentStatusCard
        accessToken="jwt-token"
        userRole={RoleName.CUSTOMER}
        gateways={[]}
        lang="en"
      />,
    );

    await waitFor(() => {
      expect(screen.getByLabelText(/agent pairing token/i)).toBeInTheDocument();
    });
    fireEvent.change(screen.getByLabelText(/agent pairing token/i), {
      target: { value: 'saved-tok' },
    });
    fireEvent.click(screen.getByRole('button', { name: /submit pairing token/i }));

    await waitFor(() => {
      expect(screen.getByRole('button', { name: /disconnect/i })).toBeEnabled();
    });
  });

  it('shows optional update banner while keeping Connect VPN enabled', async () => {
    fetchMock.mockImplementation(async (input: RequestInfo | URL) => {
      const url = String(input);
      if (url.endsWith('/health')) {
        return new Response(
          JSON.stringify({
            status: 'ok',
            service: 'mango-agent-windows',
            version: '2.0.0',
            platform: 'windows-x64',
            tunnelActive: false,
          }),
          { status: 200, headers: { 'Content-Type': 'application/json' } },
        );
      }
      if (url.endsWith('/status')) {
        return new Response(
          JSON.stringify({
            state: 'disconnected',
            version: '2.0.0',
            publicKey: 'PUBKEY1234567890ABCDEF',
            assignedIp: null,
            serverEndpoint: null,
            allowedIps: [],
            connectedSince: null,
            bytesReceived: 0,
            bytesSent: 0,
            lastError: null,
          }),
          { status: 200, headers: { 'Content-Type': 'application/json' } },
        );
      }
      return new Response('{}', { status: 404 });
    });

    render(
      <AgentStatusCard
        accessToken="jwt-token"
        userRole={RoleName.STAFF}
        gateways={[wireguardGateway]}
        lang="en"
        agentVersions={[
          {
            id: 'ver-opt',
            version: '2.1.0',
            platform: 'windows-x64',
            downloadUrl: 'https://vpn.mango.lab/downloads/mango-agent-setup-2.1.0.exe',
            sha256Checksum: 'a'.repeat(64),
            isActive: true,
            isRequired: false,
            releasedAt: '2026-12-01T00:00:00.000Z',
          },
        ]}
      />,
    );

    await waitFor(() => {
      expect(screen.getByLabelText(/agent pairing token/i)).toBeInTheDocument();
    });
    fireEvent.change(screen.getByLabelText(/agent pairing token/i), {
      target: { value: 'saved-tok' },
    });
    fireEvent.click(screen.getByRole('button', { name: /submit pairing token/i }));

    expect(await screen.findByText('Ready to Connect VPN')).toBeInTheDocument();
    expect(screen.getByText(/agent update available/i)).toBeInTheDocument();
    const updateLink = screen.getByRole('link', { name: /download update \(v2\.1\.0\)/i });
    expect(updateLink).toHaveAttribute(
      'href',
      'https://vpn.mango.lab/downloads/mango-agent-setup-2.1.0.exe',
    );
    expect(screen.getByRole('button', { name: /connect vpn/i })).toBeEnabled();
  });

  it('shows proactive mandatory update banner and disables Connect VPN', async () => {
    fetchMock.mockImplementation(async (input: RequestInfo | URL) => {
      const url = String(input);
      if (url.endsWith('/health')) {
        return new Response(
          JSON.stringify({
            status: 'ok',
            service: 'mango-agent-windows',
            version: '2.0.0',
            platform: 'windows-x64',
            tunnelActive: false,
          }),
          { status: 200, headers: { 'Content-Type': 'application/json' } },
        );
      }
      if (url.endsWith('/status')) {
        return new Response(
          JSON.stringify({
            state: 'disconnected',
            version: '2.0.0',
            publicKey: 'PUBKEY1234567890ABCDEF',
            assignedIp: null,
            serverEndpoint: null,
            allowedIps: [],
            connectedSince: null,
            bytesReceived: 0,
            bytesSent: 0,
            lastError: null,
          }),
          { status: 200, headers: { 'Content-Type': 'application/json' } },
        );
      }
      return new Response('{}', { status: 404 });
    });

    render(
      <AgentStatusCard
        accessToken="jwt-token"
        userRole={RoleName.STAFF}
        gateways={[wireguardGateway]}
        lang="en"
        agentVersions={[
          {
            id: 'ver-req',
            version: '2.1.0',
            platform: 'windows-x64',
            downloadUrl: 'https://vpn.mango.lab/downloads/mango-agent-setup-2.1.0.exe',
            sha256Checksum: 'b'.repeat(64),
            isActive: true,
            isRequired: true,
            releasedAt: '2026-12-01T00:00:00.000Z',
          },
        ]}
      />,
    );

    await waitFor(() => {
      expect(screen.getByLabelText(/agent pairing token/i)).toBeInTheDocument();
    });
    fireEvent.change(screen.getByLabelText(/agent pairing token/i), {
      target: { value: 'saved-tok' },
    });
    fireEvent.click(screen.getByRole('button', { name: /submit pairing token/i }));

    expect(await screen.findByText('Ready to Connect VPN')).toBeInTheDocument();
    expect(screen.getByText(/agent update required/i)).toBeInTheDocument();
    const updateLink = screen.getByRole('link', { name: /download update \(v2\.1\.0\)/i });
    expect(updateLink).toHaveAttribute(
      'href',
      'https://vpn.mango.lab/downloads/mango-agent-setup-2.1.0.exe',
    );
    expect(screen.getByRole('button', { name: /connect vpn/i })).toBeDisabled();
  });

  it('surfaces live HTTP 426 upgrade banner on Connect and clears once upgraded', async () => {
    let agentVersion = '2.0.0';
    fetchMock.mockImplementation(async (input: RequestInfo | URL) => {
      const url = String(input);
      if (url.endsWith('/health')) {
        return new Response(
          JSON.stringify({
            status: 'ok',
            service: 'mango-agent-windows',
            version: agentVersion,
            platform: 'windows-x64',
            tunnelActive: false,
          }),
          { status: 200, headers: { 'Content-Type': 'application/json' } },
        );
      }
      if (url.endsWith('/status')) {
        return new Response(
          JSON.stringify({
            state: 'disconnected',
            version: agentVersion,
            publicKey: 'PUBKEY1234567890ABCDEF',
            assignedIp: null,
            serverEndpoint: null,
            allowedIps: [],
            connectedSince: null,
            bytesReceived: 0,
            bytesSent: 0,
            lastError: null,
          }),
          { status: 200, headers: { 'Content-Type': 'application/json' } },
        );
      }
      if (url.endsWith('/api/vpn/ticket')) {
        return new Response(
          JSON.stringify({
            ticket: 'ticket-426',
            expiresAt: '2026-12-01T00:05:00Z',
            expiresInSeconds: 300,
          }),
          { status: 200, headers: { 'Content-Type': 'application/json' } },
        );
      }
      if (url.endsWith('/connect')) {
        return new Response(
          JSON.stringify({
            success: false,
            error: {
              code: 'AGENT_VERSION_OUTDATED',
              message: 'Agent version 2.0.0 is below required 2.1.0',
            },
          }),
          { status: 426, headers: { 'Content-Type': 'application/json' } },
        );
      }
      return new Response('{}', { status: 404 });
    });

    render(
      <AgentStatusCard
        accessToken="jwt-token"
        userRole={RoleName.STAFF}
        gateways={[wireguardGateway]}
        lang="en"
        agentVersions={[
          {
            id: 'ver-latest',
            version: '2.1.0',
            platform: 'windows-x64',
            downloadUrl: 'https://vpn.mango.lab/downloads/mango-agent-setup-2.1.0.exe',
            sha256Checksum: 'c'.repeat(64),
            isActive: true,
            isRequired: false,
            releasedAt: '2026-12-01T00:00:00.000Z',
          },
        ]}
      />,
    );

    await waitFor(() => {
      expect(screen.getByLabelText(/agent pairing token/i)).toBeInTheDocument();
    });
    fireEvent.change(screen.getByLabelText(/agent pairing token/i), {
      target: { value: 'saved-tok' },
    });
    fireEvent.click(screen.getByRole('button', { name: /submit pairing token/i }));

    expect(await screen.findByText('Ready to Connect VPN')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: /connect vpn/i }));

    expect(await screen.findByText(/agent update required/i)).toBeInTheDocument();
    expect(screen.getByRole('alert')).toHaveTextContent(/below required 2\.1\.0/i);
    expect(screen.getByRole('button', { name: /connect vpn/i })).toBeDisabled();

    // Simulate user upgrading .exe in place and clicking Check Again
    agentVersion = '2.1.0';
    fireEvent.click(screen.getByRole('button', { name: /check again/i }));

    await waitFor(() => {
      expect(screen.queryByText(/agent update required/i)).not.toBeInTheDocument();
    });
    expect(screen.getByRole('button', { name: /connect vpn/i })).toBeEnabled();
  });
});
