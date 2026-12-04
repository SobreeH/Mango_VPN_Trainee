import { useQuery } from '@tanstack/react-query';
import { Activity, KeyRound, RefreshCw, ShieldAlert, Users } from 'lucide-react';
import { RoleName } from '@mango/shared';
import type { AuthRefreshContext } from '../api/auth';
import { fetchAnalyticsSummary, fetchNodes } from '../lib/adminApi';
import { getThemeClasses, type UiLang } from '../lib/theme';
import { NetworkTopology } from './NetworkTopology';

interface AnalyticsTabProps { apiBaseUrl: string; accessToken: string; auth?: AuthRefreshContext; lang?: UiLang; isDark?: boolean }

export function AnalyticsTab({ apiBaseUrl, accessToken, auth, lang = 'th', isDark = true }: AnalyticsTabProps) {
  const t = getThemeClasses(isDark);
  const summaryQuery = useQuery({ queryKey: ['headscale-analytics', apiBaseUrl], queryFn: () => fetchAnalyticsSummary(apiBaseUrl, accessToken, auth) });
  const nodesQuery = useQuery({ queryKey: ['headscale-analytics-nodes', apiBaseUrl], queryFn: () => fetchNodes(apiBaseUrl, accessToken, undefined, auth) });
  const summary = summaryQuery.data;
  const error = summaryQuery.error ?? nodesQuery.error;
  const loading = summaryQuery.isLoading || nodesQuery.isLoading;
  const refresh = () => { void Promise.all([summaryQuery.refetch(), nodesQuery.refetch()]); };
  const cards = summary ? [
    ['Total Nodes', summary.totalNodes, Activity], ['Online Nodes', summary.onlineNodes, Activity], ['Offline Nodes', summary.offlineNodes, ShieldAlert], ['Active Pre-Auth Keys', summary.activePreAuthKeys, KeyRound], ['Total Users', summary.totalUsers, Users], ['24h Audit Events', summary.recentAuditCount, Activity],
  ] as const : [];
  return <section aria-label="Analytics" className="space-y-6">
    <div className={`flex items-center justify-between rounded-3xl border p-6 ${t.card}`}><div><h2 className={`text-sm font-bold ${t.heading}`}>{lang === 'th' ? 'Headscale Analytics' : 'Headscale Analytics'}</h2><p className={`text-xs ${t.muted}`}>{lang === 'th' ? 'ตัวชี้วัดจาก control plane แบบ live' : 'Live control-plane metrics'}</p></div><button type="button" aria-label="Refresh analytics" onClick={refresh} disabled={summaryQuery.isFetching || nodesQuery.isFetching} className={`rounded-xl border p-2 ${t.secondaryBtn}`}><RefreshCw className={`h-4 w-4 ${(summaryQuery.isFetching || nodesQuery.isFetching) ? 'animate-spin' : ''}`} /></button></div>
    {error && <div role="alert" className="flex items-center gap-2 rounded-2xl border border-rose-500/30 bg-rose-500/10 p-4 text-xs text-rose-400"><ShieldAlert className="h-4 w-4" />{error instanceof Error ? error.message : 'Failed to load analytics'}</div>}
    {loading ? <div className={`rounded-3xl border p-10 text-center text-sm ${t.card} ${t.muted}`}>{lang === 'th' ? 'กำลังโหลด...' : 'Loading live analytics...'}</div> : summary ? <>
      <div className="grid grid-cols-2 gap-3 lg:grid-cols-3">{cards.map(([label, value, Icon]) => <div key={label} className={`rounded-2xl border p-4 ${t.card}`}><Icon className="h-4 w-4 text-emerald-400" /><div className={`mt-3 text-[11px] ${t.muted}`}>{label}</div><div className={`text-2xl font-bold ${t.heading}`}>{value}</div></div>)}</div>
      <div className={`rounded-3xl border p-6 ${t.card}`}><h3 className={`mb-4 text-sm font-bold ${t.heading}`}>{lang === 'th' ? 'โหนดตามบทบาท' : 'Nodes by role'}</h3><div className="space-y-3">{[RoleName.ADMIN, RoleName.STAFF, RoleName.CUSTOMER].map((role) => { const count = summary.nodesByRole[role] ?? 0; const width = summary.totalNodes ? `${Math.round((count / summary.totalNodes) * 100)}%` : '0%'; return <div key={role}><div className={`mb-1 flex justify-between text-xs ${t.muted}`}><span>{role}</span><span className="font-mono">{count}</span></div><div className={`h-2 rounded-full ${isDark ? 'bg-slate-800' : 'bg-stone-200'}`}><div className="h-2 rounded-full bg-emerald-500" style={{ width }} /></div></div>; })}</div></div>
      <NetworkTopology analytics={summary} nodesByRole={summary.nodesByRole} lang={lang} isDark={isDark} />
    </> : <div className={`rounded-3xl border p-8 text-center text-sm ${t.card} ${t.muted}`}>{lang === 'th' ? 'ไม่พบข้อมูล Analytics' : 'No analytics data available.'}</div>}
  </section>;
}
