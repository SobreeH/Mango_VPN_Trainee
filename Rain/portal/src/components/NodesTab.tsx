import { useMemo, useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import {
  CheckCircle2,
  Clock,
  Network,
  RefreshCw,
  Search,
  Server,
  Trash2,
} from 'lucide-react';
import type { HeadscaleNodeDto } from '@mango/shared';
import type { AuthRefreshContext } from '../api/auth';
import {
  approveNodeRoutes,
  deleteNode,
  expireNode,
  fetchNodes,
} from '../lib/adminApi';
import { getThemeClasses } from '../lib/theme';
import { ConfirmModal } from './ConfirmModal';
import { useToast } from './Toast';

export interface NodesTabProps {
  apiBaseUrl: string;
  accessToken: string;
  authRefresh?: AuthRefreshContext;
  lang: 'th' | 'en';
  isDark: boolean;
}

type RoleTagFilter = 'ALL' | 'tag:admin' | 'tag:staff' | 'tag:customer';
type StatusFilter = 'ALL' | 'ONLINE' | 'OFFLINE';

function formatDateTime(value: string | null | undefined, lang: 'th' | 'en'): string {
  if (!value) return lang === 'th' ? 'ไม่มีข้อมูล' : 'Never';
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return value;
  return date.toLocaleString(lang === 'th' ? 'th-TH' : 'en-US', {
    dateStyle: 'medium',
    timeStyle: 'short',
  });
}

export function NodesTab({
  apiBaseUrl,
  accessToken,
  authRefresh,
  lang,
  isDark,
}: NodesTabProps) {
  const t = getThemeClasses(isDark);
  const queryClient = useQueryClient();
  const { showToast } = useToast();

  const [searchTerm, setSearchTerm] = useState('');
  const [roleTagFilter, setRoleTagFilter] = useState<RoleTagFilter>('ALL');
  const [statusFilter, setStatusFilter] = useState<StatusFilter>('ALL');

  const [pendingExpire, setPendingExpire] = useState<HeadscaleNodeDto | null>(null);
  const [pendingDelete, setPendingDelete] = useState<HeadscaleNodeDto | null>(null);
  const [routeEditNode, setRouteEditNode] = useState<HeadscaleNodeDto | null>(null);
  const [routeInput, setRouteInput] = useState('');

  const nodesQuery = useQuery({
    queryKey: ['admin-nodes', apiBaseUrl],
    queryFn: () => fetchNodes(apiBaseUrl, accessToken, undefined, authRefresh),
  });

  const approveRoutesMutation = useMutation({
    mutationFn: ({ nodeId, routes }: { nodeId: string; routes: string[] }) =>
      approveNodeRoutes(apiBaseUrl, accessToken, nodeId, { routes }, authRefresh),
    onSuccess: (updated) => {
      showToast({
        type: 'success',
        title: lang === 'th' ? 'อนุมัติเส้นทางสำเร็จ' : 'Routes Approved',
        message:
          lang === 'th'
            ? `อัปเดตเส้นทางของ ${updated.givenName || updated.name} เรียบร้อยแล้ว`
            : `Updated approved routes for ${updated.givenName || updated.name}.`,
      });
      setRouteEditNode(null);
      setRouteInput('');
      void queryClient.invalidateQueries({ queryKey: ['admin-nodes', apiBaseUrl] });
    },
    onError: (err) => {
      showToast({
        type: 'error',
        title: lang === 'th' ? 'อนุมัติเส้นทางไม่สำเร็จ' : 'Route Approval Failed',
        message: err instanceof Error ? err.message : 'Failed to approve node routes',
      });
    },
  });

  const expireMutation = useMutation({
    mutationFn: (nodeId: string) => expireNode(apiBaseUrl, accessToken, nodeId, authRefresh),
    onSuccess: () => {
      showToast({
        type: 'warning',
        title: lang === 'th' ? 'หมดอายุโหนดแล้ว' : 'Node Expired',
        message:
          lang === 'th'
            ? 'บังคับให้โหนดหมดอายุเรียบร้อยแล้ว'
            : 'Node session has been expired.',
      });
      setPendingExpire(null);
      void queryClient.invalidateQueries({ queryKey: ['admin-nodes', apiBaseUrl] });
    },
    onError: (err) => {
      showToast({
        type: 'error',
        title: lang === 'th' ? 'ไม่สามารถทำให้โหนดหมดอายุได้' : 'Expire Failed',
        message: err instanceof Error ? err.message : 'Failed to expire node',
      });
    },
  });

  const deleteMutation = useMutation({
    mutationFn: (nodeId: string) => deleteNode(apiBaseUrl, accessToken, nodeId, authRefresh),
    onSuccess: () => {
      showToast({
        type: 'success',
        title: lang === 'th' ? 'ลบโหนดสำเร็จ' : 'Node Deleted',
        message:
          lang === 'th'
            ? 'ลบโหนดออกจาก Headscale เรียบร้อยแล้ว'
            : 'Node has been removed from Headscale.',
      });
      setPendingDelete(null);
      void queryClient.invalidateQueries({ queryKey: ['admin-nodes', apiBaseUrl] });
    },
    onError: (err) => {
      showToast({
        type: 'error',
        title: lang === 'th' ? 'ลบโหนดไม่สำเร็จ' : 'Delete Failed',
        message: err instanceof Error ? err.message : 'Failed to delete node',
      });
    },
  });

  const nodes = nodesQuery.data?.items ?? [];

  const filteredNodes = useMemo(() => {
    const query = searchTerm.trim().toLowerCase();
    return nodes.filter((node) => {
      if (statusFilter === 'ONLINE' && !node.online) return false;
      if (statusFilter === 'OFFLINE' && node.online) return false;

      const allTags = [...node.forcedTags, ...node.validTags];
      if (roleTagFilter !== 'ALL' && !allTags.includes(roleTagFilter)) {
        return false;
      }

      if (!query) return true;
      const haystack = [
        node.user,
        node.name,
        node.givenName,
        ...node.ipAddresses,
        ...allTags,
      ]
        .join(' ')
        .toLowerCase();
      return haystack.includes(query);
    });
  }, [nodes, searchTerm, roleTagFilter, statusFilter]);

  const openRouteModal = (node: HeadscaleNodeDto) => {
    const initialRoutes =
      node.availableRoutes.length > 0 ? node.availableRoutes : node.approvedRoutes;
    setRouteEditNode(node);
    setRouteInput(initialRoutes.join(', '));
  };

  const handleConfirmApproveRoutes = () => {
    if (!routeEditNode) return;
    const routes = routeInput
      .split(',')
      .map((r) => r.trim())
      .filter(Boolean);
    approveRoutesMutation.mutate({ nodeId: routeEditNode.id, routes });
  };

  return (
    <div className="space-y-6">
      <section className={`rounded-2xl border p-6 ${t.card}`}>
        <div className="flex flex-wrap items-center justify-between gap-4">
          <div className="flex items-center gap-2.5">
            <Server className="h-5 w-5 text-emerald-400" />
            <div>
              <h2 className={`text-lg font-bold ${t.heading}`}>
                {lang === 'th' ? 'จัดการโหนด Headscale' : 'Headscale Nodes'}
              </h2>
              <p className={`text-xs ${t.muted}`}>
                {lang === 'th'
                  ? 'ตรวจสอบสถานะอุปกรณ์ อนุมัติ Subnet Routes และเพิกถอนโหนด'
                  : 'Inspect connected Tailscale nodes, approve subnet routes, and expire or delete nodes.'}
              </p>
            </div>
          </div>

          <button
            type="button"
            onClick={() => void nodesQuery.refetch()}
            className={`inline-flex items-center gap-1.5 rounded-xl border px-3 py-2 text-xs font-medium ${t.secondaryBtn}`}
          >
            <RefreshCw className={`h-3.5 w-3.5 ${nodesQuery.isFetching ? 'animate-spin' : ''}`} />
            {lang === 'th' ? 'รีเฟรช' : 'Refresh'}
          </button>
        </div>

        {/* Filters */}
        <div className="mt-5 grid grid-cols-1 gap-3 md:grid-cols-3">
          <div className="relative">
            <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-slate-400" />
            <input
              type="text"
              value={searchTerm}
              onChange={(e) => setSearchTerm(e.target.value)}
              placeholder={
                lang === 'th' ? 'ค้นหาชื่อผู้ใช้, โหนด หรือ IP...' : 'Search username, node, or IP...'
              }
              aria-label="Search nodes"
              className={`w-full rounded-xl border py-2 pl-9 pr-3 text-sm outline-none ${t.input}`}
            />
          </div>

          <select
            aria-label="Filter by role tag"
            value={roleTagFilter}
            onChange={(e) => setRoleTagFilter(e.target.value as RoleTagFilter)}
            className={`w-full rounded-xl border px-3 py-2 text-sm outline-none ${t.input}`}
          >
            <option value="ALL">{lang === 'th' ? 'ทุกแท็กบทบาท' : 'All Role Tags'}</option>
            <option value="tag:admin">tag:admin</option>
            <option value="tag:staff">tag:staff</option>
            <option value="tag:customer">tag:customer</option>
          </select>

          <select
            aria-label="Filter by status"
            value={statusFilter}
            onChange={(e) => setStatusFilter(e.target.value as StatusFilter)}
            className={`w-full rounded-xl border px-3 py-2 text-sm outline-none ${t.input}`}
          >
            <option value="ALL">{lang === 'th' ? 'ทุกสถานะ' : 'All Statuses'}</option>
            <option value="ONLINE">{lang === 'th' ? 'ออนไลน์เท่านั้น' : 'Online'}</option>
            <option value="OFFLINE">{lang === 'th' ? 'ออฟไลน์เท่านั้น' : 'Offline'}</option>
          </select>
        </div>

        {/* Table */}
        <div className="mt-5">
          {nodesQuery.isLoading ? (
            <p className={`text-sm ${t.muted}`}>
              {lang === 'th' ? 'กำลังโหลดข้อมูลโหนด...' : 'Loading Headscale nodes...'}
            </p>
          ) : nodesQuery.isError ? (
            <div
              role="alert"
              className="rounded-xl border border-rose-500/40 bg-rose-500/10 px-4 py-3 text-sm text-rose-300"
            >
              {nodesQuery.error instanceof Error
                ? nodesQuery.error.message
                : 'Failed to load nodes'}
            </div>
          ) : filteredNodes.length === 0 ? (
            <div className={`rounded-xl border border-dashed p-8 text-center text-sm ${t.subCard}`}>
              {lang === 'th' ? 'ไม่พบโหนดที่ตรงกับเงื่อนไข' : 'No nodes match the current filters.'}
            </div>
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full text-left text-sm">
                <thead>
                  <tr className={`text-xs uppercase ${t.tableHead}`}>
                    <th className="px-3 py-2.5">{lang === 'th' ? 'โหนด' : 'Node'}</th>
                    <th className="px-3 py-2.5">{lang === 'th' ? 'ผู้ใช้' : 'User'}</th>
                    <th className="px-3 py-2.5">{lang === 'th' ? 'ที่อยู่ IP' : 'IP Addresses'}</th>
                    <th className="px-3 py-2.5">{lang === 'th' ? 'แท็ก' : 'Tags'}</th>
                    <th className="px-3 py-2.5">{lang === 'th' ? 'สถานะ' : 'Status'}</th>
                    <th className="px-3 py-2.5">{lang === 'th' ? 'เส้นทาง (Routes)' : 'Routes'}</th>
                    <th className="px-3 py-2.5">{lang === 'th' ? 'ล่าสุด' : 'Last Seen'}</th>
                    <th className="px-3 py-2.5 text-right">{lang === 'th' ? 'จัดการ' : 'Actions'}</th>
                  </tr>
                </thead>
                <tbody className={`divide-y ${t.divide}`}>
                  {filteredNodes.map((node) => {
                    const tags = [...new Set([...node.forcedTags, ...node.validTags])];
                    return (
                      <tr key={node.id} className={t.tableRow}>
                        <td className={`px-3 py-3 font-medium ${t.heading}`}>
                          <div>{node.givenName || node.name}</div>
                          {node.givenName && node.givenName !== node.name && (
                            <div className={`text-xs ${t.muted}`}>{node.name}</div>
                          )}
                        </td>
                        <td className="px-3 py-3 font-mono text-xs">{node.user}</td>
                        <td className="px-3 py-3 font-mono text-xs">
                          {node.ipAddresses.length > 0 ? (
                            <div className="space-y-0.5">
                              {node.ipAddresses.map((ip) => (
                                <div key={ip}>{ip}</div>
                              ))}
                            </div>
                          ) : (
                            '—'
                          )}
                        </td>
                        <td className="px-3 py-3">
                          <div className="flex flex-wrap gap-1">
                            {tags.length > 0 ? (
                              tags.map((tag) => (
                                <span
                                  key={tag}
                                  className={`rounded-md border px-2 py-0.5 font-mono text-xs ${t.pillMuted}`}
                                >
                                  {tag}
                                </span>
                              ))
                            ) : (
                              <span className={`text-xs ${t.muted}`}>—</span>
                            )}
                          </div>
                        </td>
                        <td className="px-3 py-3">
                          <span
                            className={`inline-flex items-center rounded-full px-2.5 py-0.5 text-xs font-semibold ${
                              node.online
                                ? 'bg-emerald-500/15 text-emerald-400 border border-emerald-500/30'
                                : 'bg-slate-500/15 text-slate-400 border border-slate-500/30'
                            }`}
                          >
                            {node.online
                              ? lang === 'th'
                                ? 'ออนไลน์'
                                : 'Online'
                              : lang === 'th'
                                ? 'ออฟไลน์'
                                : 'Offline'}
                          </span>
                        </td>
                        <td className="px-3 py-3 text-xs">
                          <div className="space-y-1">
                            <div>
                              <span className={t.muted}>Advertised: </span>
                              <span className="font-mono">
                                {node.availableRoutes.length > 0
                                  ? node.availableRoutes.join(', ')
                                  : '—'}
                              </span>
                            </div>
                            <div>
                              <span className={t.muted}>Approved: </span>
                              <span className="font-mono text-emerald-400">
                                {node.approvedRoutes.length > 0
                                  ? node.approvedRoutes.join(', ')
                                  : '—'}
                              </span>
                            </div>
                          </div>
                        </td>
                        <td className={`px-3 py-3 text-xs ${t.muted}`}>
                          {formatDateTime(node.lastSeen, lang)}
                        </td>
                        <td className="px-3 py-3">
                          <div className="flex items-center justify-end gap-1.5">
                            <button
                              type="button"
                              onClick={() => openRouteModal(node)}
                              className="inline-flex items-center gap-1 rounded-lg border border-sky-500/30 bg-sky-500/10 px-2.5 py-1 text-xs font-medium text-sky-300 transition-colors hover:bg-sky-500/20"
                            >
                              <Network className="h-3.5 w-3.5" />
                              {lang === 'th' ? 'อนุมัติ Routes' : 'Approve Routes'}
                            </button>
                            <button
                              type="button"
                              onClick={() => setPendingExpire(node)}
                              className="inline-flex items-center gap-1 rounded-lg border border-amber-500/30 bg-amber-500/10 px-2.5 py-1 text-xs font-medium text-amber-300 transition-colors hover:bg-amber-500/20"
                            >
                              <Clock className="h-3.5 w-3.5" />
                              {lang === 'th' ? 'หมดอายุ' : 'Expire'}
                            </button>
                            <button
                              type="button"
                              onClick={() => setPendingDelete(node)}
                              className="inline-flex items-center gap-1 rounded-lg border border-rose-500/30 bg-rose-500/10 px-2.5 py-1 text-xs font-medium text-rose-300 transition-colors hover:bg-rose-500/20"
                            >
                              <Trash2 className="h-3.5 w-3.5" />
                              {lang === 'th' ? 'ลบ' : 'Delete'}
                            </button>
                          </div>
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          )}
        </div>
      </section>

      {/* Approve Routes Modal */}
      {routeEditNode && (
        <div
          role="dialog"
          aria-modal="true"
          aria-labelledby="approve-routes-modal-title"
          className="fixed inset-0 z-50 flex items-center justify-center bg-[#141311]/85 p-4 backdrop-blur-md"
        >
          <div className={`w-full max-w-md rounded-2xl border p-6 shadow-2xl space-y-4 ${t.modal}`}>
            <div className="flex items-center gap-2">
              <CheckCircle2 className="h-5 w-5 text-emerald-400" />
              <h3 id="approve-routes-modal-title" className={`text-base font-semibold ${t.heading}`}>
                {lang === 'th' ? 'อนุมัติ Subnet Routes' : 'Approve Subnet Routes'}
              </h3>
            </div>
            <p className={`text-sm ${t.muted}`}>
              {lang === 'th'
                ? `ระบุรายการ CIDR (คั่นด้วยเครื่องหมายจุลภาค) สำหรับโหนด ${routeEditNode.givenName || routeEditNode.name}`
                : `Enter comma-separated CIDRs to approve for ${routeEditNode.givenName || routeEditNode.name}.`}
            </p>
            <input
              type="text"
              aria-label="Routes CIDR list"
              value={routeInput}
              onChange={(e) => setRouteInput(e.target.value)}
              placeholder="10.0.0.0/24, 192.168.10.0/24"
              className={`w-full rounded-xl border px-3 py-2 font-mono text-sm outline-none ${t.input}`}
            />
            <div className="flex justify-end gap-2 pt-2">
              <button
                type="button"
                disabled={approveRoutesMutation.isPending}
                onClick={() => setRouteEditNode(null)}
                className={`rounded-xl border px-4 py-2 text-sm font-medium ${t.secondaryBtn}`}
              >
                {lang === 'th' ? 'ยกเลิก' : 'Cancel'}
              </button>
              <button
                type="button"
                disabled={approveRoutesMutation.isPending}
                onClick={handleConfirmApproveRoutes}
                className="rounded-xl bg-emerald-500 px-4 py-2 text-sm font-semibold text-slate-950 transition-colors hover:bg-emerald-400 disabled:opacity-50"
              >
                {approveRoutesMutation.isPending
                  ? lang === 'th'
                    ? 'กำลังบันทึก...'
                    : 'Saving...'
                  : lang === 'th'
                    ? 'บันทึกเส้นทาง'
                    : 'Save Routes'}
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Expire Confirmation Modal */}
      <ConfirmModal
        isOpen={Boolean(pendingExpire)}
        title={lang === 'th' ? 'ยืนยันการหมดอายุโหนด' : 'Expire Node'}
        message={
          pendingExpire
            ? lang === 'th'
              ? `ต้องการบังคับให้โหนด "${pendingExpire.givenName || pendingExpire.name}" (${pendingExpire.user}) หมดอายุใช่หรือไม่?`
              : `Force expire node "${pendingExpire.givenName || pendingExpire.name}" (${pendingExpire.user})? The device will need to re-authenticate.`
            : ''
        }
        confirmLabel={lang === 'th' ? 'ยืนยันหมดอายุ' : 'Confirm Expire'}
        cancelLabel={lang === 'th' ? 'ยกเลิก' : 'Cancel'}
        confirmVariant="warning"
        isLoading={expireMutation.isPending}
        isDark={isDark}
        onConfirm={() => {
          if (pendingExpire) expireMutation.mutate(pendingExpire.id);
        }}
        onCancel={() => setPendingExpire(null)}
      />

      {/* Delete Confirmation Modal */}
      <ConfirmModal
        isOpen={Boolean(pendingDelete)}
        title={lang === 'th' ? 'ยืนยันการลบโหนด' : 'Delete Node'}
        message={
          pendingDelete
            ? lang === 'th'
              ? `ต้องการลบโหนด "${pendingDelete.givenName || pendingDelete.name}" (${pendingDelete.user}) ออกจาก Headscale อย่างถาวรใช่หรือไม่?`
              : `Permanently delete node "${pendingDelete.givenName || pendingDelete.name}" (${pendingDelete.user}) from Headscale?`
            : ''
        }
        confirmLabel={lang === 'th' ? 'ยืนยันลบโหนด' : 'Confirm Delete'}
        cancelLabel={lang === 'th' ? 'ยกเลิก' : 'Cancel'}
        confirmVariant="danger"
        isLoading={deleteMutation.isPending}
        isDark={isDark}
        onConfirm={() => {
          if (pendingDelete) deleteMutation.mutate(pendingDelete.id);
        }}
        onCancel={() => setPendingDelete(null)}
      />
    </div>
  );
}
