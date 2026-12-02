import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { RoleName } from '@mango/shared';
import { App } from './App';

function renderWithQuery(ui: React.ReactElement) {
  const client = new QueryClient({
    defaultOptions: {
      queries: { retry: false },
      mutations: { retry: false },
    },
  });
  return render(<QueryClientProvider client={client}>{ui}</QueryClientProvider>);
}

describe('Portal Admin Audit Logs & Agent Versions (fetch seam)', () => {
  const fetchMock = vi.fn();

  beforeEach(() => {
    fetchMock.mockReset();
    vi.stubGlobal('fetch', fetchMock);
    try { window.localStorage?.clear?.(); } catch {}
    try { window.sessionStorage?.clear?.(); } catch {}
  });

  afterEach(() => {
    cleanup();
    vi.unstubAllGlobals();
    try { window.localStorage?.clear?.(); } catch {}
    try { window.sessionStorage?.clear?.(); } catch {}
  });

  it('does not render Admin Audit Logs or Agent Versions tabs for STAFF or CUSTOMER', () => {
    renderWithQuery(
      <App
        initialSession={{
          accessToken: 'staff-token',
          user: {
            id: 'u-staff',
            username: 'staff.user',
            email: 'staff@mango.local',
            role: RoleName.STAFF,
          },
        }}
      />,
    );

    expect(screen.queryByRole('tab', { name: /Audit Logs/i })).not.toBeInTheDocument();
    expect(screen.queryByRole('tab', { name: /Agent Versions/i })).not.toBeInTheDocument();
  });

  it('renders Audit Logs for ADMIN, supports filtering & payload inspection', async () => {
    fetchMock.mockImplementation(async (input: RequestInfo | URL) => {
      const url = String(input);
      if (url.includes('/api/audit-logs')) {
        return new Response(
          JSON.stringify({
            items: [
              {
                id: 'log-1',
                actorUserId: 'u-1',
                actorUsername: 'admin.test',
                action: 'auth.verify_otp',
                targetType: 'AUTH',
                targetId: 'u-1',
                ipAddress: '10.0.0.5',
                metadata: { method: 'totp', device: 'win11' },
                createdAt: '2026-11-20T02:00:00.000Z',
              },
            ],
            total: 1,
            page: 1,
            pageSize: 20,
            totalPages: 1,
          }),
          { status: 200, headers: { 'Content-Type': 'application/json' } },
        );
      }
      return new Response(JSON.stringify({ message: 'Not found' }), { status: 404 });
    });

    renderWithQuery(
      <App
        initialSession={{
          accessToken: 'admin-token',
          user: {
            id: 'u-admin',
            username: 'admin.test',
            email: 'admin@mango.local',
            role: RoleName.ADMIN,
          },
        }}
      />,
    );

    const auditTab = screen.getByRole('tab', { name: /Audit Logs/i });
    expect(auditTab).toBeInTheDocument();
    expect(screen.getByRole('tab', { name: /Agent Versions/i })).toBeInTheDocument();

    fireEvent.click(auditTab);
    expect(await screen.findByText('auth.verify_otp')).toBeInTheDocument();
    expect(screen.getAllByText('admin.test').length).toBeGreaterThanOrEqual(1);
    expect(screen.getByText('10.0.0.5')).toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: /Inspect/i }));
    expect(await screen.findByText(/"method": "totp"/)).toBeInTheDocument();
  });

  it('renders honest empty state and real error state on Audit Logs without mock fallbacks', async () => {
    let auditCalls = 0;
    fetchMock.mockImplementation(async (input: RequestInfo | URL) => {
      const url = String(input);
      if (url.includes('/api/audit-logs')) {
        auditCalls += 1;
        if (auditCalls === 1) {
          return new Response(
            JSON.stringify({
              items: [],
              total: 0,
              page: 1,
              pageSize: 20,
              totalPages: 1,
            }),
            { status: 200, headers: { 'Content-Type': 'application/json' } },
          );
        }
        return new Response(JSON.stringify({ message: 'Database unavailable' }), {
          status: 503,
          headers: { 'Content-Type': 'application/json' },
        });
      }
      return new Response(JSON.stringify({ message: 'Not found' }), { status: 404 });
    });

    renderWithQuery(
      <App
        initialSession={{
          accessToken: 'admin-token',
          user: {
            id: 'u-admin',
            username: 'admin.test',
            email: 'admin@mango.local',
            role: RoleName.ADMIN,
          },
        }}
      />,
    );

    fireEvent.click(screen.getByRole('tab', { name: /Audit Logs/i }));
    expect(await screen.findByText(/No audit logs found/i)).toBeInTheDocument();

    fireEvent.change(screen.getByLabelText(/Action filter/i), {
      target: { value: 'auth.login' },
    });

    const alert = await screen.findByRole('alert');
    expect(alert).toHaveTextContent(/Database unavailable/i);
    expect(screen.queryByText(/No audit logs found/i)).not.toBeInTheDocument();
  });

  it('creates and toggles Agent Versions for ADMIN and handles errors honestly', async () => {
    const versions = [
      {
        id: 'ver-1',
        version: '1.2.0',
        platform: 'windows-x64',
        downloadUrl: 'https://downloads.mango.local/agent-1.2.0.msi',
        sha256Checksum: 'a'.repeat(64),
        isActive: true,
        isRequired: false,
        releasedAt: '2026-11-20T01:00:00.000Z',
      },
    ];

    fetchMock.mockImplementation(async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input);
      const method = init?.method ?? 'GET';

      if (url.includes('/api/audit-logs')) {
        return new Response(
          JSON.stringify({ items: [], total: 0, page: 1, pageSize: 20, totalPages: 1 }),
          { status: 200, headers: { 'Content-Type': 'application/json' } },
        );
      }

      if (url.endsWith('/api/agent-versions') && method === 'GET') {
        return new Response(JSON.stringify({ items: [...versions] }), {
          status: 200,
          headers: { 'Content-Type': 'application/json' },
        });
      }

      if (url.endsWith('/api/agent-versions') && method === 'POST') {
        const body = JSON.parse(String(init?.body));
        const created = {
          id: 'ver-2',
          ...body,
          releasedAt: '2026-11-20T02:30:00.000Z',
        };
        versions.unshift(created);
        return new Response(JSON.stringify(created), {
          status: 201,
          headers: { 'Content-Type': 'application/json' },
        });
      }

      if (url.includes('/api/agent-versions/') && method === 'PATCH') {
        const id = url.split('/').pop()!;
        const body = JSON.parse(String(init?.body));
        const idx = versions.findIndex((v) => v.id === id);
        if (idx >= 0) {
          versions[idx] = { ...versions[idx]!, ...body };
          return new Response(JSON.stringify(versions[idx]), {
            status: 200,
            headers: { 'Content-Type': 'application/json' },
          });
        }
      }

      return new Response(JSON.stringify({ message: 'Unexpected request' }), { status: 500 });
    });

    renderWithQuery(
      <App
        initialSession={{
          accessToken: 'admin-token',
          user: {
            id: 'u-admin',
            username: 'admin.test',
            email: 'admin@mango.local',
            role: RoleName.ADMIN,
          },
        }}
      />,
    );

    fireEvent.click(screen.getByRole('tab', { name: /Agent Versions/i }));
    expect(await screen.findByText('1.2.0')).toBeInTheDocument();

    fireEvent.change(screen.getByLabelText(/^Version$/i), { target: { value: '1.3.0' } });
    fireEvent.change(screen.getByLabelText(/^Platform$/i), { target: { value: 'windows-x64' } });
    fireEvent.change(screen.getByLabelText(/Download URL/i), {
      target: { value: 'https://downloads.mango.local/agent-1.3.0.msi' },
    });
    fireEvent.change(screen.getByLabelText(/SHA-256 Checksum/i), {
      target: { value: 'b'.repeat(64) },
    });
    fireEvent.click(screen.getByRole('button', { name: /Publish Version/i }));

    expect(await screen.findByText('1.3.0')).toBeInTheDocument();

    const requireButtons = await screen.findAllByRole('button', { name: /Mark Required/i });
    fireEvent.click(requireButtons[0]!);

    await waitFor(() => {
      expect(fetchMock).toHaveBeenCalledWith(
        expect.stringContaining('/api/agent-versions/ver-2'),
        expect.objectContaining({ method: 'PATCH' }),
      );
    });
  });

  it('filters Agent Versions by search term and toggles Auto-Refresh on Audit Logs', async () => {
    fetchMock.mockImplementation(async (input: RequestInfo | URL) => {
      const url = String(input);
      if (url.includes('/api/audit-logs')) {
        return new Response(
          JSON.stringify({ items: [], total: 0, page: 1, pageSize: 20, totalPages: 1 }),
          { status: 200, headers: { 'Content-Type': 'application/json' } },
        );
      }
      if (url.endsWith('/api/agent-versions')) {
        return new Response(
          JSON.stringify({
            items: [
              {
                id: 'ver-win',
                version: '1.2.0',
                platform: 'windows-x64',
                downloadUrl: 'https://downloads.mango.local/agent-1.2.0.msi',
                sha256Checksum: 'a'.repeat(64),
                isActive: true,
                isRequired: false,
                releasedAt: '2026-11-20T00:00:00.000Z',
              },
              {
                id: 'ver-lin',
                version: '2.0.0',
                platform: 'linux-x64',
                downloadUrl: 'https://downloads.mango.local/agent-2.0.0.tar.gz',
                sha256Checksum: 'b'.repeat(64),
                isActive: true,
                isRequired: true,
                releasedAt: '2026-11-21T00:00:00.000Z',
              },
            ],
          }),
          { status: 200, headers: { 'Content-Type': 'application/json' } },
        );
      }
      return new Response(JSON.stringify({ message: 'Not found' }), { status: 404 });
    });

    renderWithQuery(
      <App
        initialSession={{
          accessToken: 'admin-token',
          user: {
            id: 'u-admin',
            username: 'admin.test',
            email: 'admin@mango.local',
            role: RoleName.ADMIN,
          },
        }}
      />,
    );

    fireEvent.click(screen.getByRole('tab', { name: /Audit Logs/i }));
    const autoBtn = await screen.findByRole('button', { name: /Toggle Auto-Refresh/i });
    expect(autoBtn).toHaveAttribute('aria-pressed', 'false');
    fireEvent.click(autoBtn);
    expect(autoBtn).toHaveAttribute('aria-pressed', 'true');

    fireEvent.click(screen.getByRole('tab', { name: /Agent Versions/i }));
    expect(await screen.findByText('1.2.0')).toBeInTheDocument();
    expect(screen.getByText('2.0.0')).toBeInTheDocument();

    fireEvent.change(screen.getByLabelText(/Search agent versions/i), { target: { value: '2.0.0' } });
    expect(screen.queryByText('1.2.0')).not.toBeInTheDocument();
    expect(screen.getByText('2.0.0')).toBeInTheDocument();
  });

  it('passes From/To date filters as from/to query parameters to /api/audit-logs', async () => {
    fetchMock.mockImplementation(async (input: RequestInfo | URL) => {
      const url = String(input);
      if (url.includes('/api/audit-logs')) {
        return new Response(
          JSON.stringify({ items: [], total: 0, page: 1, pageSize: 20, totalPages: 1 }),
          { status: 200, headers: { 'Content-Type': 'application/json' } },
        );
      }
      return new Response(JSON.stringify({ message: 'Not found' }), { status: 404 });
    });

    renderWithQuery(
      <App
        initialSession={{
          accessToken: 'admin-token',
          user: {
            id: 'u-admin',
            username: 'admin.test',
            email: 'admin@mango.local',
            role: RoleName.ADMIN,
          },
        }}
      />,
    );

    fireEvent.click(screen.getByRole('tab', { name: /Audit Logs/i }));
    await screen.findByRole('button', { name: /Toggle Auto-Refresh/i });
    fireEvent.change(screen.getByLabelText('From date'), { target: { value: '2026-11-01' } });
    fireEvent.change(screen.getByLabelText('To date'), { target: { value: '2026-11-30' } });

    await waitFor(() => {
      const auditUrls = fetchMock.mock.calls.map(([input]) => String(input)).filter((u) => u.includes('/api/audit-logs'));
      expect(auditUrls.some((u) => u.includes('from=2026-11-01T00%3A00%3A00.000Z'))).toBe(true);
      expect(auditUrls.some((u) => u.includes('to=2026-11-30T23%3A59%3A59.999Z'))).toBe(true);
    });
  });

  it('allows ADMIN to edit an existing Agent Version download URL and SHA-256 checksum', async () => {
    const versionItem = {
      id: 'ver-edit-1',
      version: '2.1.0',
      platform: 'windows-x64',
      downloadUrl: 'https://downloads.mango.local/agent-2.1.0.msi',
      sha256Checksum: 'a'.repeat(64),
      isActive: true,
      isRequired: false,
      releasedAt: '2026-12-01T00:00:00.000Z',
    };

    fetchMock.mockImplementation(async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input);
      const method = init?.method ?? 'GET';
      if (url.includes('/api/audit-logs')) {
        return new Response(
          JSON.stringify({ items: [], total: 0, page: 1, pageSize: 20, totalPages: 1 }),
          { status: 200, headers: { 'Content-Type': 'application/json' } },
        );
      }
      if (url.endsWith('/api/agent-versions') && method === 'GET') {
        return new Response(JSON.stringify({ items: [versionItem] }), {
          status: 200,
          headers: { 'Content-Type': 'application/json' },
        });
      }
      if (url.endsWith('/api/agent-versions/ver-edit-1') && method === 'PATCH') {
        const body = JSON.parse(String(init?.body));
        Object.assign(versionItem, body);
        return new Response(JSON.stringify(versionItem), {
          status: 200,
          headers: { 'Content-Type': 'application/json' },
        });
      }
      return new Response(JSON.stringify({ message: 'Not found' }), { status: 404 });
    });

    renderWithQuery(
      <App
        initialSession={{
          accessToken: 'admin-token',
          user: {
            id: 'u-admin',
            username: 'admin.test',
            email: 'admin@mango.local',
            role: RoleName.ADMIN,
          },
        }}
      />,
    );

    fireEvent.click(screen.getByRole('tab', { name: /Agent Versions/i }));
    expect(await screen.findByText('2.1.0')).toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: /Edit 2\.1\.0/i }));
    fireEvent.change(screen.getByLabelText(/Edit Download URL/i), {
      target: { value: 'http://localhost:3000/downloads/mango-agent-2.1.0.exe' },
    });
    fireEvent.change(screen.getByLabelText(/Edit SHA-256 Checksum/i), {
      target: { value: 'd'.repeat(64) },
    });
    fireEvent.click(screen.getByRole('button', { name: /Save Changes/i }));

    await waitFor(() => {
      expect(fetchMock).toHaveBeenCalledWith(
        expect.stringContaining('/api/agent-versions/ver-edit-1'),
        expect.objectContaining({
          method: 'PATCH',
          body: JSON.stringify({
            downloadUrl: 'http://localhost:3000/downloads/mango-agent-2.1.0.exe',
            sha256Checksum: 'd'.repeat(64),
          }),
        }),
      );
    });
  });
});
