import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { RoleName } from '@mango/shared';
import { AnalyticsTab } from './AnalyticsTab';

function renderAnalytics() { const client = new QueryClient({ defaultOptions: { queries: { retry: false } } }); return render(<QueryClientProvider client={client}><AnalyticsTab apiBaseUrl="http://localhost:4000" accessToken="token" lang="en" /></QueryClientProvider>); }
describe('AnalyticsTab', () => {
  const fetchMock = vi.fn();
  beforeEach(() => { fetchMock.mockReset(); vi.stubGlobal('fetch', fetchMock); });
  afterEach(() => vi.unstubAllGlobals());
  it('loads Headscale metrics and nodes without retired v1 endpoints', async () => {
    fetchMock.mockImplementation(async (input: RequestInfo | URL) => { const url = String(input); if (url.endsWith('/api/analytics/summary')) return new Response(JSON.stringify({ totalNodes: 13, onlineNodes: 9, offlineNodes: 4, nodesByRole: { ADMIN: 2, STAFF: 4, CUSTOMER: 7 }, activePreAuthKeys: 3, totalUsers: 8, usersByRole: { ADMIN: 1, STAFF: 2, CUSTOMER: 5 }, recentAuditCount: 12 }), { status: 200 }); if (url.endsWith('/api/nodes')) return new Response(JSON.stringify({ items: [] }), { status: 200 }); return new Response(JSON.stringify({ message: 'Unexpected retired endpoint' }), { status: 404 }); });
    renderAnalytics();
    expect(await screen.findByText('Headscale Analytics')).toBeInTheDocument();
    await waitFor(() => expect(screen.getByText('13')).toBeInTheDocument());
    expect(screen.getByText('Headscale')).toBeInTheDocument();
    expect(fetchMock.mock.calls.map(([url]) => String(url)).join(' ')).not.toMatch(/devices|sessions|gateways|policies/);
  });
  it('renders the server error honestly', async () => { fetchMock.mockRejectedValue(new Error('Analytics API offline')); renderAnalytics(); expect(await screen.findByRole('alert')).toHaveTextContent('Analytics API offline'); });
});
