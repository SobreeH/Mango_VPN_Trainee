import { useMemo, useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import {
  Activity,
  BarChart3,
  Laptop,
  RefreshCw,
  ShieldAlert,
  ShieldCheck,
  Users,
} from 'lucide-react';
import {
  DeviceStatus,
  PolicyAction,
  RoleName,
  SessionStatus,
  VpnProviderType,
  type AuditLogDto,
  type DeviceDto,
  type UserDto,
  type VpnPolicyDto,
  type VpnSessionDto,
} from '@mango/shared';
import type { AuthRefreshContext } from '../api/auth';
import {
  fetchAuditLogs,
  fetchDevices,
  fetchPolicies,
  fetchSessions,
  fetchUsers,
} from '../lib/adminApi';
import { getThemeClasses, type UiLang } from '../lib/theme';

interface AnalyticsTabProps {
  apiBaseUrl: string;
  accessToken: string;
  auth?: AuthRefreshContext;
  lang?: UiLang;
  isDark?: boolean;
}

interface DonutSegment {
  label: string;
  count: number;
  color: string;
  textClass: string;
}

function buildLast7DaysKeys(now: Date = new Date()): string[] {
  const days: string[] = [];
  for (let offset = 6; offset >= 0; offset -= 1) {
    const d = new Date(now);
    d.setDate(now.getDate() - offset);
    days.push(d.toISOString().slice(0, 10));
  }
  return days;
}

function formatShortDay(isoDate: string, lang: UiLang): string {
  const date = new Date(`${isoDate}T00:00:00Z`);
  if (Number.isNaN(date.getTime())) return isoDate.slice(5);
  return date.toLocaleDateString(lang === 'th' ? 'th-TH' : 'en-US', {
    day: '2-digit',
    month: 'short',
    timeZone: 'UTC',
  });
}

export function AnalyticsTab({
  apiBaseUrl,
  accessToken,
  auth,
  lang = 'th',
  isDark = true,
}: AnalyticsTabProps) {
  const t = getThemeClasses(isDark);
  const [autoRefresh, setAutoRefresh] = useState(false);
  const refetchInterval = autoRefresh ? 5000 : false;

  const usersQuery = useQuery({
    queryKey: ['analytics-users', apiBaseUrl],
    queryFn: () => fetchUsers(apiBaseUrl, accessToken, auth),
    refetchInterval,
  });

  const devicesQuery = useQuery({
    queryKey: ['analytics-devices', apiBaseUrl],
    queryFn: () => fetchDevices(apiBaseUrl, accessToken, auth),
    refetchInterval,
  });

  const sessionsQuery = useQuery({
    queryKey: ['analytics-sessions', apiBaseUrl],
    queryFn: () => fetchSessions(apiBaseUrl, accessToken, auth),
    refetchInterval,
  });

  const policiesQuery = useQuery({
    queryKey: ['analytics-policies', apiBaseUrl],
    queryFn: () => fetchPolicies(apiBaseUrl, accessToken, auth),
    refetchInterval,
  });

  const auditQuery = useQuery({
    queryKey: ['analytics-audit-logs', apiBaseUrl],
    queryFn: () => fetchAuditLogs(apiBaseUrl, accessToken, { page: 1, pageSize: 100 }, auth),
    refetchInterval,
  });

  const users: UserDto[] = usersQuery.data?.items ?? [];
  const devices: DeviceDto[] = devicesQuery.data?.items ?? [];
  const sessions: VpnSessionDto[] = sessionsQuery.data?.items ?? [];
  const policies: VpnPolicyDto[] = policiesQuery.data?.items ?? [];
  const auditLogs: AuditLogDto[] = auditQuery.data?.items ?? [];

  const isFetching =
    usersQuery.isFetching ||
    devicesQuery.isFetching ||
    sessionsQuery.isFetching ||
    policiesQuery.isFetching ||
    auditQuery.isFetching;

  const isLoading =
    usersQuery.isLoading &&
    devicesQuery.isLoading &&
    sessionsQuery.isLoading &&
    policiesQuery.isLoading &&
    auditQuery.isLoading;

  const activeError =
    usersQuery.error ??
    devicesQuery.error ??
    sessionsQuery.error ??
    policiesQuery.error ??
    auditQuery.error ??
    null;

  const handleRefreshAll = () => {
    void Promise.all([
      usersQuery.refetch(),
      devicesQuery.refetch(),
      sessionsQuery.refetch(),
      policiesQuery.refetch(),
      auditQuery.refetch(),
    ]);
  };

  // 1. User Role Distribution & MFA Adoption
  const roleStats = useMemo(() => {
    const adminCount = users.filter((u) => u.role === RoleName.ADMIN).length;
    const staffCount = users.filter((u) => u.role === RoleName.STAFF).length;
    const customerCount = users.filter((u) => u.role === RoleName.CUSTOMER).length;
    const mfaEnabledCount = users.filter((u) => u.totpEnabled).length;
    const activeUsersCount = users.filter((u) => u.isActive).length;
    const total = users.length;
    const mfaPercent = total > 0 ? Math.round((mfaEnabledCount / total) * 100) : 0;

    const segments: DonutSegment[] = [
      { label: 'ADMIN', count: adminCount, color: '#fb7185', textClass: 'text-rose-400' },
      { label: 'STAFF', count: staffCount, color: '#f59e0b', textClass: 'text-amber-400' },
      { label: 'CUSTOMER', count: customerCount, color: '#10b981', textClass: 'text-emerald-400' },
    ];

    return { total, mfaEnabledCount, activeUsersCount, mfaPercent, segments };
  }, [users]);

  // 2. Devices & Sessions Posture
  const postureStats = useMemo(() => {
    const activeDevices = devices.filter((d) => d.status === DeviceStatus.ACTIVE).length;
    const revokedDevices = devices.filter((d) => d.status === DeviceStatus.REVOKED).length;
    const activeSessions = sessions.filter((s) => s.status === SessionStatus.ACTIVE).length;
    const disconnectedSessions = sessions.filter((s) => s.status === SessionStatus.DISCONNECTED).length;
    const expiredSessions = sessions.filter((s) => s.status === SessionStatus.EXPIRED).length;

    const wgSessions = sessions.filter((s) => !s.providerType || s.providerType === VpnProviderType.WIREGUARD).length;
    const fortinetSessions = sessions.filter((s) => s.providerType === VpnProviderType.FORTINET).length;
    const ciscoSessions = sessions.filter((s) => s.providerType === VpnProviderType.CISCO).length;

    return {
      totalDevices: devices.length,
      activeDevices,
      revokedDevices,
      totalSessions: sessions.length,
      activeSessions,
      disconnectedSessions,
      expiredSessions,
      providers: [
        { label: 'WireGuard', count: wgSessions, colorClass: 'bg-emerald-500' },
        { label: 'Fortinet', count: fortinetSessions, colorClass: 'bg-rose-500' },
        { label: 'Cisco', count: ciscoSessions, colorClass: 'bg-sky-500' },
      ],
    };
  }, [devices, sessions]);

  // 3. Zero-Trust Policy Breakdown
  const policyStats = useMemo(() => {
    const allowTotal = policies.filter((p) => p.action === PolicyAction.ALLOW).length;
    const denyTotal = policies.filter((p) => p.action === PolicyAction.DENY).length;
    const byRole = [RoleName.ADMIN, RoleName.STAFF, RoleName.CUSTOMER].map((role) => ({
      role,
      allow: policies.filter((p) => p.role === role && p.action === PolicyAction.ALLOW).length,
      deny: policies.filter((p) => p.role === role && p.action === PolicyAction.DENY).length,
    }));
    return { total: policies.length, allowTotal, denyTotal, byRole };
  }, [policies]);

  // 4. 7-Day Activity & Top Actions from Real Audit Logs
  const auditStats = useMemo(() => {
    const dayKeys = buildLast7DaysKeys();
    const dayMap = new Map<string, number>(dayKeys.map((k) => [k, 0]));
    const actionMap = new Map<string, number>();

    for (const log of auditLogs) {
      const dateKey = typeof log.createdAt === 'string' ? log.createdAt.slice(0, 10) : '';
      if (dayMap.has(dateKey)) {
        dayMap.set(dateKey, (dayMap.get(dateKey) ?? 0) + 1);
      }
      actionMap.set(log.action, (actionMap.get(log.action) ?? 0) + 1);
    }

    const dailySeries = dayKeys.map((date) => ({
      date,
      count: dayMap.get(date) ?? 0,
    }));
    const maxDaily = Math.max(1, ...dailySeries.map((d) => d.count));

    const topActions = Array.from(actionMap.entries())
      .sort((a, b) => b[1] - a[1])
      .slice(0, 5)
      .map(([action, count]) => ({ action, count }));

    return { dailySeries, maxDaily, topActions, totalSampled: auditLogs.length };
  }, [auditLogs]);

  // SVG Donut geometry
  const radius = 52;
  const circumference = 2 * Math.PI * radius;
  let cumulativeOffset = 0;

  return (
    <section aria-label="Analytics" className="space-y-6">
      {/* Header Toolbar */}
      <div className={`rounded-3xl border p-6 flex flex-col sm:flex-row sm:items-center justify-between gap-4 ${t.card}`}>
        <div className="flex items-center gap-3">
          <div className="p-2.5 rounded-2xl bg-emerald-500/10 text-emerald-400">
            <BarChart3 className="h-5 w-5" />
          </div>
          <div>
            <h2 className={`text-sm font-bold ${t.heading}`}>
              {lang === 'th' ? 'ภาพรวมและสถิติความปลอดภัย (Live Analytics)' : 'Zero-Trust Security Analytics'}
            </h2>
            <p className={`text-[11px] ${t.muted}`}>
              {lang === 'th'
                ? 'คำนวณแบบเรียลไทม์จากข้อมูลผู้ใช้ อุปกรณ์ เซสชัน นโยบาย และบันทึกการใช้งานจริง'
                : 'Real-time metrics computed directly from live Users, Devices, Sessions, Policies, and Audit Logs'}
            </p>
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-2.5">
          <button
            type="button"
            aria-label="Toggle Auto-Refresh"
            aria-pressed={autoRefresh}
            onClick={() => setAutoRefresh((prev) => !prev)}
            className={`inline-flex items-center justify-center gap-1.5 rounded-xl border px-3.5 py-2 text-xs font-medium transition-colors ${
              autoRefresh
                ? 'border-emerald-500/40 bg-emerald-500/10 text-emerald-400'
                : `${t.secondaryBtn} hover:border-emerald-500/40 hover:text-emerald-400`
            }`}
          >
            <span
              className={`h-2 w-2 rounded-full ${
                autoRefresh ? 'bg-emerald-400 animate-pulse' : 'bg-stone-500'
              }`}
            />
            <span>{lang === 'th' ? 'อัตโนมัติ 5 วิ' : 'Auto 5s'}</span>
          </button>

          <button
            type="button"
            onClick={handleRefreshAll}
            disabled={isFetching}
            className={`inline-flex items-center justify-center gap-1.5 rounded-xl border px-3.5 py-2 text-xs font-medium hover:border-emerald-500/40 hover:text-emerald-400 transition-colors disabled:opacity-50 ${t.secondaryBtn}`}
          >
            <RefreshCw className={`h-3.5 w-3.5 ${isFetching ? 'animate-spin text-emerald-400' : ''}`} />
            <span>{lang === 'th' ? 'รีเฟรช' : 'Refresh'}</span>
          </button>
        </div>
      </div>

      {/* Honest Error State */}
      {activeError && (
        <div
          role="alert"
          className="flex items-start gap-2.5 rounded-2xl border border-rose-500/40 bg-rose-500/10 px-4 py-3 text-xs text-rose-400"
        >
          <ShieldAlert className="h-4 w-4 shrink-0 mt-0.5" />
          <span>{activeError instanceof Error ? activeError.message : 'Failed to load analytics data'}</span>
        </div>
      )}

      {isLoading ? (
        <div className={`rounded-3xl border p-10 text-center text-sm ${t.card} ${t.muted}`}>
          {lang === 'th' ? 'กำลังโหลดข้อมูลสถิติ...' : 'Loading live analytics...'}
        </div>
      ) : (
        <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
          {/* Card 1: User Role Distribution Donut + MFA Adoption */}
          <div className={`rounded-3xl border p-6 space-y-5 ${t.card}`}>
            <div className="flex items-center justify-between">
              <div className="flex items-center gap-2">
                <Users className="h-4 w-4 text-emerald-400" />
                <h3 className={`text-sm font-bold ${t.heading}`}>
                  {lang === 'th' ? 'สัดส่วนผู้ใช้ตามบทบาท & MFA' : 'User Roles & MFA Adoption'}
                </h3>
              </div>
              <span className={`text-xs font-mono ${t.muted}`}>
                {roleStats.total} {lang === 'th' ? 'บัญชี' : 'users'}
              </span>
            </div>

            {roleStats.total === 0 ? (
              <p className={`text-xs py-6 text-center ${t.muted}`}>
                {lang === 'th' ? 'ยังไม่มีข้อมูลผู้ใช้ในระบบ' : 'No user data available yet.'}
              </p>
            ) : (
              <div className="flex flex-col sm:flex-row items-center gap-6">
                <div className="relative h-36 w-36 shrink-0">
                  <svg viewBox="0 0 140 140" className="h-full w-full -rotate-90" role="img" aria-label="User Role Donut Chart">
                    <circle
                      cx="70"
                      cy="70"
                      r={radius}
                      fill="none"
                      stroke={isDark ? '#1e293b' : '#e2e8f0'}
                      strokeWidth="16"
                    />
                    {roleStats.segments.map((seg) => {
                      if (seg.count === 0) return null;
                      const fraction = seg.count / roleStats.total;
                      const dashLength = fraction * circumference;
                      const offset = cumulativeOffset;
                      cumulativeOffset += dashLength;
                      return (
                        <circle
                          key={seg.label}
                          cx="70"
                          cy="70"
                          r={radius}
                          fill="none"
                          stroke={seg.color}
                          strokeWidth="16"
                          strokeDasharray={`${dashLength} ${circumference - dashLength}`}
                          strokeDashoffset={-offset}
                          strokeLinecap="butt"
                        />
                      );
                    })}
                  </svg>
                  <div className="absolute inset-0 flex flex-col items-center justify-center text-center">
                    <span className={`text-2xl font-extrabold font-mono ${t.heading}`}>{roleStats.total}</span>
                    <span className={`text-[10px] uppercase tracking-wider ${t.muted}`}>
                      {lang === 'th' ? 'ทั้งหมด' : 'Total'}
                    </span>
                  </div>
                </div>

                <div className="flex-1 w-full space-y-3">
                  {roleStats.segments.map((seg) => {
                    const pct = Math.round((seg.count / roleStats.total) * 100);
                    return (
                      <div key={seg.label} className="flex items-center justify-between text-xs">
                        <div className="flex items-center gap-2">
                          <span
                            className="h-2.5 w-2.5 rounded-full shrink-0"
                            style={{ backgroundColor: seg.color }}
                          />
                          <span className={`font-semibold ${t.text}`}>{seg.label}</span>
                        </div>
                        <span className={`font-mono ${t.muted}`}>
                          <strong className={seg.textClass}>{seg.count}</strong> ({pct}%)
                        </span>
                      </div>
                    );
                  })}

                  <div className={`pt-3 border-t space-y-1.5 ${t.border}`}>
                    <div className="flex items-center justify-between text-xs">
                      <span className={`font-medium ${t.muted}`}>
                        {lang === 'th' ? 'อัตราเปิดใช้งาน TOTP MFA' : 'TOTP MFA Adoption'}
                      </span>
                      <span className="font-mono font-bold text-emerald-400">
                        {roleStats.mfaEnabledCount}/{roleStats.total} ({roleStats.mfaPercent}%)
                      </span>
                    </div>
                    <div className={`h-2 w-full rounded-full overflow-hidden ${isDark ? 'bg-slate-800' : 'bg-slate-200'}`}>
                      <div
                        className="h-full rounded-full bg-emerald-500 transition-all duration-500"
                        style={{ width: `${roleStats.mfaPercent}%` }}
                      />
                    </div>
                  </div>
                </div>
              </div>
            )}
          </div>

          {/* Card 2: Device & Session Posture */}
          <div className={`rounded-3xl border p-6 space-y-5 ${t.card}`}>
            <div className="flex items-center justify-between">
              <div className="flex items-center gap-2">
                <Laptop className="h-4 w-4 text-emerald-400" />
                <h3 className={`text-sm font-bold ${t.heading}`}>
                  {lang === 'th' ? 'สถานะอุปกรณ์และเซสชัน VPN' : 'Devices & VPN Sessions'}
                </h3>
              </div>
              <span className={`text-xs font-mono ${t.muted}`}>
                {postureStats.activeSessions} {lang === 'th' ? 'ออนไลน์' : 'live'}
              </span>
            </div>

            <div className="space-y-4">
              {/* Devices Bar */}
              <div className={`p-4 rounded-2xl border space-y-2 ${t.subCard}`}>
                <div className="flex items-center justify-between text-xs">
                  <span className={`font-semibold ${t.heading}`}>
                    {lang === 'th' ? 'อุปกรณ์ที่ลงทะเบียน (Devices)' : 'Registered Devices'}
                  </span>
                  <span className={`font-mono ${t.muted}`}>
                    <strong className="text-emerald-400">{postureStats.activeDevices}</strong> Active ·{' '}
                    <strong className="text-rose-400">{postureStats.revokedDevices}</strong> Revoked
                  </span>
                </div>
                <div className={`h-2.5 w-full rounded-full overflow-hidden flex ${isDark ? 'bg-slate-800' : 'bg-slate-200'}`}>
                  {postureStats.totalDevices > 0 && (
                    <>
                      <div
                        className="h-full bg-emerald-500"
                        style={{ width: `${(postureStats.activeDevices / postureStats.totalDevices) * 100}%` }}
                      />
                      <div
                        className="h-full bg-rose-500"
                        style={{ width: `${(postureStats.revokedDevices / postureStats.totalDevices) * 100}%` }}
                      />
                    </>
                  )}
                </div>
              </div>

              {/* Sessions Summary */}
              <div className="grid grid-cols-3 gap-3 text-center">
                <div className={`p-3 rounded-2xl border ${t.subCard}`}>
                  <span className="text-lg font-extrabold font-mono text-emerald-400 block">
                    {postureStats.activeSessions}
                  </span>
                  <span className={`text-[10px] uppercase tracking-wide ${t.muted}`}>Active</span>
                </div>
                <div className={`p-3 rounded-2xl border ${t.subCard}`}>
                  <span className={`text-lg font-extrabold font-mono block ${t.heading}`}>
                    {postureStats.disconnectedSessions}
                  </span>
                  <span className={`text-[10px] uppercase tracking-wide ${t.muted}`}>Disconnected</span>
                </div>
                <div className={`p-3 rounded-2xl border ${t.subCard}`}>
                  <span className="text-lg font-extrabold font-mono text-amber-400 block">
                    {postureStats.expiredSessions}
                  </span>
                  <span className={`text-[10px] uppercase tracking-wide ${t.muted}`}>Expired</span>
                </div>
              </div>

              {/* Sessions by Provider */}
              <div className="space-y-1.5">
                <span className={`text-[11px] font-medium ${t.muted}`}>
                  {lang === 'th' ? 'แยกตามโปรโตคอล (Provider)' : 'Sessions by Provider'}
                </span>
                <div className="flex flex-wrap gap-2">
                  {postureStats.providers.map((prov) => (
                    <span
                      key={prov.label}
                      className={`inline-flex items-center gap-1.5 rounded-xl border px-3 py-1 text-xs font-mono ${t.subCard}`}
                    >
                      <span className={`h-2 w-2 rounded-full ${prov.colorClass}`} />
                      <span>{prov.label}:</span>
                      <strong className={t.heading}>{prov.count}</strong>
                    </span>
                  ))}
                </div>
              </div>
            </div>
          </div>

          {/* Card 3: Zero-Trust Policy Posture (ALLOW vs DENY) */}
          <div className={`rounded-3xl border p-6 space-y-5 ${t.card}`}>
            <div className="flex items-center justify-between">
              <div className="flex items-center gap-2">
                <ShieldCheck className="h-4 w-4 text-emerald-400" />
                <h3 className={`text-sm font-bold ${t.heading}`}>
                  {lang === 'th' ? 'นโยบาย Zero-Trust (ALLOW / DENY)' : 'Zero-Trust Policy Posture'}
                </h3>
              </div>
              <span className={`text-xs font-mono ${t.muted}`}>
                <strong className="text-emerald-400">{policyStats.allowTotal}</strong> ALLOW ·{' '}
                <strong className="text-rose-400">{policyStats.denyTotal}</strong> DENY
              </span>
            </div>

            {policyStats.total === 0 ? (
              <p className={`text-xs py-6 text-center ${t.muted}`}>
                {lang === 'th' ? 'ยังไม่มีกฎนโยบายในระบบ' : 'No Zero-Trust policies configured yet.'}
              </p>
            ) : (
              <div className="space-y-4">
                {policyStats.byRole.map((row) => {
                  const rowTotal = row.allow + row.deny;
                  const allowPct = rowTotal > 0 ? (row.allow / rowTotal) * 100 : 0;
                  const denyPct = rowTotal > 0 ? (row.deny / rowTotal) * 100 : 0;
                  return (
                    <div key={row.role} className="space-y-1.5">
                      <div className="flex items-center justify-between text-xs">
                        <span className={`font-bold font-mono ${t.text}`}>{row.role}</span>
                        <span className={`font-mono text-[11px] ${t.muted}`}>
                          {row.allow} ALLOW / {row.deny} DENY
                        </span>
                      </div>
                      <div className={`h-2.5 w-full rounded-full overflow-hidden flex ${isDark ? 'bg-slate-800' : 'bg-slate-200'}`}>
                        {rowTotal > 0 && (
                          <>
                            <div className="h-full bg-emerald-500" style={{ width: `${allowPct}%` }} />
                            <div className="h-full bg-rose-500" style={{ width: `${denyPct}%` }} />
                          </>
                        )}
                      </div>
                    </div>
                  );
                })}
              </div>
            )}
          </div>

          {/* Card 4: 7-Day Activity Bar Chart & Top Audit Events */}
          <div className={`rounded-3xl border p-6 space-y-5 ${t.card}`}>
            <div className="flex items-center justify-between">
              <div className="flex items-center gap-2">
                <Activity className="h-4 w-4 text-emerald-400" />
                <h3 className={`text-sm font-bold ${t.heading}`}>
                  {lang === 'th' ? 'กิจกรรมความปลอดภัย 7 วันล่าสุด' : '7-Day Security Activity'}
                </h3>
              </div>
              <span className={`text-xs font-mono ${t.muted}`}>
                {auditStats.totalSampled} {lang === 'th' ? 'รายการล่าสุด' : 'recent events'}
              </span>
            </div>

            {auditStats.totalSampled === 0 ? (
              <p className={`text-xs py-6 text-center ${t.muted}`}>
                {lang === 'th' ? 'ยังไม่มีบันทึกกิจกรรมในช่วงนี้' : 'No audit activity recorded yet.'}
              </p>
            ) : (
              <div className="space-y-5">
                {/* 7-Day Bar Chart */}
                <div className="grid grid-cols-7 gap-2 items-end h-32 pt-4">
                  {auditStats.dailySeries.map((day) => {
                    const heightPct = day.count > 0 ? Math.max(12, Math.round((day.count / auditStats.maxDaily) * 100)) : 4;
                    return (
                      <div key={day.date} className="flex flex-col items-center gap-1.5 h-full justify-end">
                        <span className={`text-[10px] font-mono font-bold ${day.count > 0 ? 'text-emerald-400' : t.muted}`}>
                          {day.count}
                        </span>
                        <div className="w-full flex items-end justify-center flex-1">
                          <div
                            title={`${day.date}: ${day.count}`}
                            className={`w-full max-w-[28px] rounded-t-lg transition-all duration-300 ${
                              day.count > 0
                                ? 'bg-emerald-500/85 hover:bg-emerald-400'
                                : isDark
                                  ? 'bg-slate-800'
                                  : 'bg-slate-200'
                            }`}
                            style={{ height: `${heightPct}%` }}
                          />
                        </div>
                        <span className={`text-[10px] truncate max-w-full ${t.muted}`}>
                          {formatShortDay(day.date, lang)}
                        </span>
                      </div>
                    );
                  })}
                </div>

                {/* Top 5 Actions */}
                <div className={`pt-3 border-t space-y-2 ${t.border}`}>
                  <span className={`text-[11px] font-medium block ${t.muted}`}>
                    {lang === 'th' ? 'เหตุการณ์ที่เกิดขึ้นบ่อยสุด' : 'Top Security Events'}
                  </span>
                  <div className="flex flex-wrap gap-2">
                    {auditStats.topActions.map((item) => (
                      <span
                        key={item.action}
                        className={`inline-flex items-center gap-1.5 rounded-xl border px-2.5 py-1 text-[11px] font-mono ${t.subCard}`}
                      >
                        <span className={t.text}>{item.action}</span>
                        <strong className="text-emerald-400">{item.count}</strong>
                      </span>
                    ))}
                  </div>
                </div>
              </div>
            )}
          </div>
        </div>
      )}
    </section>
  );
}
