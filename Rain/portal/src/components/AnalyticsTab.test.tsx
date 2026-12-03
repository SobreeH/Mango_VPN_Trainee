import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { render, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  DeviceStatus,
  PolicyAction,
  PolicyProtocol,
  RoleName,
  SessionStatus,
  VpnProviderType,
} from '@mango/shared';
import { AnalyticsTab } from './AnalyticsTab';

function renderWithQuery(ui: React.ReactElement) {
  const client = new QueryClient({
    defaultOptions: { queries: { retry: false } },
  });
  return render(<QueryClientProvider client={client}>{ui}</QueryClientProvider>);
}

describe('AnalyticsTab', () => {
  const fetchMock = vi.fn<typeof fetch>();

  beforeEach(() => {
    fetchMock.mockReset();
    vi.stubGlobal('fetch', fetchMock);
  });

  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it('computes real role distribution, MFA adoption, device/session posture, policies, and audit events', async () => {
    const todayIso = new Date().toISOString();

    fetchMock.mockImplementation(async (input: RequestInfo | URL) => {
      const url = String(input);
      if (url.endsWith('/api/users')) {
        return new Response(
          JSON.stringify({
            items: [
              { id: 'u1', username: 'admin', email: 'a@m.co', role: RoleName.ADMIN, isActive: true, totpEnabled: true, createdAt: todayIso },
              { id: 'u2', username: 'staff1', email: 's@m.co', role: RoleName.STAFF, isActive: true, totpEnabled: true, createdAt: todayIso },
              { id: 'u3', username: 'cust1', email: 'c@m.co', role: RoleName.CUSTOMER, isActive: true, totpEnabled: false, createdAt: todayIso },
              { id: 'u4', username: 'cust2', email: 'c2@m.co', role: RoleName.CUSTOMER, isActive: false, totpEnabled: true, createdAt: todayIso },
            ],
          }),
          { status: 200, headers: { 'Content-Type': 'application/json' } },
        );
      }
      if (url.endsWith('/api/devices')) {
        return new Response(
          JSON.stringify({
            items: [
              { id: 'd1', userId: 'u1', hostname: 'admin-pc', fingerprint: 'fp1', status: DeviceStatus.ACTIVE, lastSeenAt: todayIso },
              { id: 'd2', userId: 'u3', hostname: 'cust-pc', fingerprint: 'fp2', status: DeviceStatus.REVOKED, lastSeenAt: todayIso },
            ],
          }),
          { status: 200, headers: { 'Content-Type': 'application/json' } },
        );
      }
      if (url.endsWith('/api/sessions')) {
        return new Response(
          JSON.stringify({
            items: [
              { id: 's1', userId: 'u1', deviceId: 'd1', assignedIp: '10.13.13.2', status: SessionStatus.ACTIVE, providerType: VpnProviderType.WIREGUARD, connectedAt: todayIso },
              { id: 's2', userId: 'u2', deviceId: 'd2', assignedIp: '10.13.13.3', status: SessionStatus.DISCONNECTED, providerType: VpnProviderType.FORTINET, connectedAt: todayIso },
            ],
          }),
          { status: 200, headers: { 'Content-Type': 'application/json' } },
        );
      }
      if (url.endsWith('/api/policies')) {
        return new Response(
          JSON.stringify({
            items: [
              { id: 'p1', name: 'Allow Staff', role: RoleName.STAFF, targetCidr: '10.20.0.0/16', protocol: PolicyProtocol.TCP, portRange: '443', action: PolicyAction.ALLOW, priority: 10, enabled: true },
              { id: 'p2', name: 'Deny Customer', role: RoleName.CUSTOMER, targetCidr: '10.99.0.0/16', protocol: PolicyProtocol.ANY, portRange: null, action: PolicyAction.DENY, priority: 20, enabled: true },
            ],
          }),
          { status: 200, headers: { 'Content-Type': 'application/json' } },
        );
      }
      if (url.includes('/api/audit-logs')) {
        return new Response(
          JSON.stringify({
            items: [
              { id: 'a1', action: 'VPN_CONNECTED', targetType: 'VpnSession', targetId: 's1', actorUserId: 'u1', actorUsername: 'admin', ipAddress: '127.0.0.1', metadata: null, createdAt: todayIso },
              { id: 'a2', action: 'VPN_CONNECTED', targetType: 'VpnSession', targetId: 's2', actorUserId: 'u2', actorUsername: 'staff1', ipAddress: '127.0.0.1', metadata: null, createdAt: todayIso },
            ],
            total: 2,
            page: 1,
            pageSize: 100,
            totalPages: 1,
          }),
          { status: 200, headers: { 'Content-Type': 'application/json' } },
        );
      }
      return new Response(JSON.stringify({ message: 'Not found' }), { status: 404 });
    });

    renderWithQuery(
      <AnalyticsTab apiBaseUrl="http://localhost:4000" accessToken="admin-token" lang="en" isDark={true} />,
    );

    // 3/4 MFA enabled -> 75%
    expect(await screen.findByText('3/4 (75%)')).toBeInTheDocument();
    expect(screen.getByRole('img', { name: /User Role Donut Chart/i })).toBeInTheDocument();
    expect(screen.getByText('VPN_CONNECTED')).toBeInTheDocument();
    expect(screen.getByText('1 ALLOW / 0 DENY')).toBeInTheDocument();
    expect(screen.getByText('0 ALLOW / 1 DENY')).toBeInTheDocument();
  });

  it('renders honest empty states when API returns empty arrays and displays real errors on failure', async () => {
    fetchMock.mockImplementation(async (input: RequestInfo | URL) => {
      const url = String(input);
      if (url.endsWith('/api/users')) {
        return new Response(JSON.stringify({ message: 'Analytics API offline' }), {
          status: 503,
          headers: { 'Content-Type': 'application/json' },
        });
      }
      if (url.includes('/api/audit-logs')) {
        return new Response(
          JSON.stringify({ items: [], total: 0, page: 1, pageSize: 100, totalPages: 1 }),
          { status: 200, headers: { 'Content-Type': 'application/json' } },
        );
      }
      return new Response(JSON.stringify({ items: [] }), {
        status: 200,
        headers: { 'Content-Type': 'application/json' },
      });
    });

    renderWithQuery(
      <AnalyticsTab apiBaseUrl="http://localhost:4000" accessToken="admin-token" lang="en" isDark={false} />,
    );

    const alert = await screen.findByRole('alert');
    expect(alert).toHaveTextContent(/Analytics API offline/i);
    expect(screen.getByText(/No audit activity recorded yet/i)).toBeInTheDocument();
  });
});
