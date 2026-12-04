import type { ReactElement } from 'react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { RoleName } from '@mango/shared';
import { TailscaleConnectCard } from './TailscaleConnectCard';
import { NodesTab } from './NodesTab';
import { PreAuthKeysTab } from './PreAuthKeysTab';
import { ToastProvider } from './Toast';

function renderWithProviders(ui: ReactElement) {
  const client = new QueryClient({
    defaultOptions: {
      queries: { retry: false },
      mutations: { retry: false },
    },
  });
  return render(
    <QueryClientProvider client={client}>
      <ToastProvider>{ui}</ToastProvider>
    </QueryClientProvider>,
  );
}

describe('Headscale Portal Components', () => {
  const fetchMock = vi.fn<typeof fetch>();

  beforeEach(() => {
    fetchMock.mockReset();
    vi.stubGlobal('fetch', fetchMock);
  });

  afterEach(() => {
    cleanup();
    vi.unstubAllGlobals();
  });

  it('TailscaleConnectCard renders role tag, mints a key via mocked fetch, displays copyable tailscale up command, and renders user nodes', async () => {
    const futureIso = new Date(Date.now() + 3600_000).toISOString();

    fetchMock.mockImplementation(async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input);
      const method = init?.method ?? 'GET';

      if (url.endsWith('/api/vpn/me/nodes') && method === 'GET') {
        return new Response(
          JSON.stringify({
            items: [
              {
                id: 'n1',
                name: 'staff-laptop',
                givenName: 'staff-laptop',
                user: 'staff1',
                ipAddresses: ['100.64.0.10'],
                online: true,
                lastSeen: futureIso,
                expiry: null,
                forcedTags: ['tag:staff'],
                validTags: ['tag:staff'],
                availableRoutes: [],
                approvedRoutes: [],
                createdAt: futureIso,
              },
            ],
          }),
          { status: 200, headers: { 'Content-Type': 'application/json' } },
        );
      }

      if (url.endsWith('/api/vpn/me/preauth-keys') && method === 'GET') {
        return new Response(
          JSON.stringify({
            items: [
              {
                id: 'k1',
                user: 'staff1',
                reusable: false,
                ephemeral: false,
                used: false,
                expiration: futureIso,
                createdAt: futureIso,
                aclTags: ['tag:staff'],
              },
            ],
          }),
          { status: 200, headers: { 'Content-Type': 'application/json' } },
        );
      }

      if (url.endsWith('/api/vpn/me/preauth-keys') && method === 'POST') {
        return new Response(
          JSON.stringify({
            preAuthKey: {
              id: 'k2',
              user: 'staff1',
              key: 'hskey-auth-123456',
              reusable: false,
              ephemeral: false,
              used: false,
              expiration: futureIso,
              createdAt: futureIso,
              aclTags: ['tag:staff'],
            },
            loginServerUrl: 'https://vpn.mango.local',
            tailscaleUpCommand:
              'tailscale up --login-server=https://vpn.mango.local --authkey=hskey-auth-123456',
          }),
          { status: 200, headers: { 'Content-Type': 'application/json' } },
        );
      }

      return new Response(JSON.stringify({ message: 'Not found' }), { status: 404 });
    });

    renderWithProviders(
      <TailscaleConnectCard
        apiBaseUrl="http://localhost:4000"
        accessToken="test-token"
        lang="en"
        isDark={true}
        user={{
          id: 'u-staff-1',
          username: 'staff1',
          email: 'staff1@mango.local',
          role: RoleName.STAFF,
          totpEnabled: true,
        }}
      />,
    );

    expect(screen.getByTestId('user-role-tag')).toHaveTextContent('tag:staff');
    expect(await screen.findByText('staff-laptop')).toBeInTheDocument();
    expect(screen.getByText('100.64.0.10')).toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: /Generate Pre-Auth Key/i }));

    const cmdEl = await screen.findByTestId('tailscale-up-command');
    expect(cmdEl).toHaveTextContent(
      'tailscale up --login-server=https://vpn.mango.local --authkey=hskey-auth-123456',
    );
  });

  it('NodesTab renders nodes, filters by online status, and calls expire/delete/approve routes', async () => {
    const nowIso = new Date().toISOString();
    const calledEndpoints: Array<{ url: string; method: string; body?: string }> = [];

    fetchMock.mockImplementation(async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input);
      const method = init?.method ?? 'GET';
      calledEndpoints.push({
        url,
        method,
        body: typeof init?.body === 'string' ? init.body : undefined,
      });

      if (url.endsWith('/api/nodes') && method === 'GET') {
        return new Response(
          JSON.stringify({
            items: [
              {
                id: 'node-1',
                name: 'gw-office',
                givenName: 'gw-office',
                user: 'admin',
                ipAddresses: ['100.64.0.1'],
                online: true,
                lastSeen: nowIso,
                expiry: null,
                forcedTags: ['tag:admin'],
                validTags: ['tag:admin'],
                availableRoutes: ['10.10.0.0/24'],
                approvedRoutes: [],
                createdAt: nowIso,
              },
              {
                id: 'node-2',
                name: 'cust-laptop',
                givenName: 'cust-laptop',
                user: 'cust1',
                ipAddresses: ['100.64.0.2'],
                online: false,
                lastSeen: nowIso,
                expiry: null,
                forcedTags: ['tag:customer'],
                validTags: ['tag:customer'],
                availableRoutes: [],
                approvedRoutes: [],
                createdAt: nowIso,
              },
            ],
          }),
          { status: 200, headers: { 'Content-Type': 'application/json' } },
        );
      }

      if (url.endsWith('/api/nodes/node-1/routes') && method === 'POST') {
        return new Response(
          JSON.stringify({
            id: 'node-1',
            name: 'gw-office',
            givenName: 'gw-office',
            user: 'admin',
            ipAddresses: ['100.64.0.1'],
            online: true,
            lastSeen: nowIso,
            expiry: null,
            forcedTags: ['tag:admin'],
            validTags: ['tag:admin'],
            availableRoutes: ['10.10.0.0/24'],
            approvedRoutes: ['10.10.0.0/24'],
            createdAt: nowIso,
          }),
          { status: 200, headers: { 'Content-Type': 'application/json' } },
        );
      }

      if (url.endsWith('/api/nodes/node-1/expire') && method === 'POST') {
        return new Response(JSON.stringify({ success: true, id: 'node-1' }), {
          status: 200,
          headers: { 'Content-Type': 'application/json' },
        });
      }

      if (url.endsWith('/api/nodes/node-1') && method === 'DELETE') {
        return new Response(JSON.stringify({ success: true, id: 'node-1' }), {
          status: 200,
          headers: { 'Content-Type': 'application/json' },
        });
      }

      return new Response(JSON.stringify({ message: 'Not found' }), { status: 404 });
    });

    renderWithProviders(
      <NodesTab
        apiBaseUrl="http://localhost:4000"
        accessToken="admin-token"
        lang="en"
        isDark={true}
      />,
    );

    expect(await screen.findByText('gw-office')).toBeInTheDocument();
    expect(screen.getByText('cust-laptop')).toBeInTheDocument();

    // Filter to ONLINE only
    fireEvent.change(screen.getByLabelText('Filter by status'), {
      target: { value: 'ONLINE' },
    });
    expect(screen.getByText('gw-office')).toBeInTheDocument();
    expect(screen.queryByText('cust-laptop')).not.toBeInTheDocument();

    // Approve Routes
    fireEvent.click(screen.getByRole('button', { name: /Approve Routes/i }));
    fireEvent.click(screen.getByRole('button', { name: /Save Routes/i }));
    await waitFor(() => {
      expect(
        calledEndpoints.some(
          (c) =>
            c.url.endsWith('/api/nodes/node-1/routes') &&
            c.method === 'POST' &&
            c.body === JSON.stringify({ routes: ['10.10.0.0/24'] }),
        ),
      ).toBe(true);
    });

    // Expire Node
    fireEvent.click(screen.getByRole('button', { name: /^Expire$/i }));
    fireEvent.click(screen.getByRole('button', { name: /Confirm Expire/i }));
    await waitFor(() => {
      expect(
        calledEndpoints.some(
          (c) => c.url.endsWith('/api/nodes/node-1/expire') && c.method === 'POST',
        ),
      ).toBe(true);
    });

    // Delete Node
    fireEvent.click(screen.getByRole('button', { name: /^Delete$/i }));
    fireEvent.click(screen.getByRole('button', { name: /Confirm Delete/i }));
    await waitFor(() => {
      expect(
        calledEndpoints.some(
          (c) => c.url.endsWith('/api/nodes/node-1') && c.method === 'DELETE',
        ),
      ).toBe(true);
    });
  });

  it('PreAuthKeysTab lists keys and mints a key for a target user', async () => {
    const futureIso = new Date(Date.now() + 3600_000).toISOString();
    let mintedBody: string | undefined;

    fetchMock.mockImplementation(async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input);
      const method = init?.method ?? 'GET';

      if (url.endsWith('/api/users') && method === 'GET') {
        return new Response(
          JSON.stringify({
            items: [
              {
                id: 'u-cust-1',
                username: 'customer1',
                email: 'cust1@mango.local',
                role: RoleName.CUSTOMER,
                isActive: true,
                totpEnabled: true,
                createdAt: futureIso,
              },
            ],
          }),
          { status: 200, headers: { 'Content-Type': 'application/json' } },
        );
      }

      if (url.endsWith('/api/preauth-keys') && method === 'GET') {
        return new Response(
          JSON.stringify({
            items: [
              {
                id: 'key-existing-1',
                user: 'customer1',
                reusable: true,
                ephemeral: false,
                used: false,
                expiration: futureIso,
                createdAt: futureIso,
                aclTags: ['tag:customer'],
              },
            ],
          }),
          { status: 200, headers: { 'Content-Type': 'application/json' } },
        );
      }

      if (url.endsWith('/api/preauth-keys') && method === 'POST') {
        mintedBody = typeof init?.body === 'string' ? init.body : undefined;
        return new Response(
          JSON.stringify({
            preAuthKey: {
              id: 'key-new-2',
              user: 'customer1',
              key: 'hskey-admin-minted',
              reusable: false,
              ephemeral: false,
              used: false,
              expiration: futureIso,
              createdAt: futureIso,
              aclTags: ['tag:customer'],
            },
            loginServerUrl: 'https://vpn.mango.local',
            tailscaleUpCommand:
              'tailscale up --login-server=https://vpn.mango.local --authkey=hskey-admin-minted',
          }),
          { status: 200, headers: { 'Content-Type': 'application/json' } },
        );
      }

      return new Response(JSON.stringify({ message: 'Not found' }), { status: 404 });
    });

    renderWithProviders(
      <PreAuthKeysTab
        apiBaseUrl="http://localhost:4000"
        accessToken="admin-token"
        lang="en"
        isDark={true}
      />,
    );

    expect(await screen.findByText('key-existing-1')).toBeInTheDocument();

    fireEvent.change(screen.getByLabelText('Target user'), {
      target: { value: 'u-cust-1' },
    });
    fireEvent.click(screen.getByRole('button', { name: /Mint Pre-Auth Key/i }));

    const cmdEl = await screen.findByTestId('admin-tailscale-up-command');
    expect(cmdEl).toHaveTextContent('hskey-admin-minted');
    expect(mintedBody).toContain('"targetUserId":"u-cust-1"');
  });
});
