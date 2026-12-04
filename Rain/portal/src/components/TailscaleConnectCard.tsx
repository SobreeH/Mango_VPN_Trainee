import { useState, type FormEvent } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import {
  Check,
  Copy,
  ExternalLink,
  KeyRound,
  Laptop,
  RefreshCw,
  Shield,
  Terminal,
  Trash2,
} from 'lucide-react';
import {
  RoleName,
  type AuthUserDto,
  type CreatePreAuthKeyResponse,
  type HeadscaleNodeDto,
  type PreAuthKeyDto,
} from '@mango/shared';
import type { AuthRefreshContext } from '../api/auth';
import {
  createMyPreAuthKey,
  expireMyPreAuthKey,
  fetchMyNodes,
  fetchMyPreAuthKeys,
} from '../lib/adminApi';
import { getThemeClasses } from '../lib/theme';
import { useToast } from './Toast';

export interface TailscaleConnectCardProps {
  apiBaseUrl: string;
  accessToken: string;
  authRefresh?: AuthRefreshContext;
  lang: 'th' | 'en';
  isDark: boolean;
  user: AuthUserDto;
}

const TTL_OPTIONS = [
  { value: 15, labelEn: '15 minutes', labelTh: '15 นาที' },
  { value: 60, labelEn: '1 hour (60m)', labelTh: '1 ชั่วโมง (60 นาที)' },
  { value: 1440, labelEn: '24 hours', labelTh: '24 ชั่วโมง' },
] as const;

function roleToHeadscaleTag(role: RoleName): string {
  switch (role) {
    case RoleName.ADMIN:
      return 'tag:admin';
    case RoleName.STAFF:
      return 'tag:staff';
    default:
      return 'tag:customer';
  }
}

function formatDateTime(value: string | null | undefined, lang: 'th' | 'en'): string {
  if (!value) return lang === 'th' ? 'ไม่มีข้อมูล' : 'Never';
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return value;
  return date.toLocaleString(lang === 'th' ? 'th-TH' : 'en-US', {
    dateStyle: 'medium',
    timeStyle: 'short',
  });
}

function isKeyExpired(expiration: string): boolean {
  const ts = Date.parse(expiration);
  return !Number.isNaN(ts) && ts <= Date.now();
}

export function TailscaleConnectCard({
  apiBaseUrl,
  accessToken,
  authRefresh,
  lang,
  isDark,
  user,
}: TailscaleConnectCardProps) {
  const t = getThemeClasses(isDark);
  const queryClient = useQueryClient();
  const { showToast } = useToast();

  const [ttlMinutes, setTtlMinutes] = useState<number>(60);
  const [ephemeral, setEphemeral] = useState<boolean>(false);
  const [reusable, setReusable] = useState<boolean>(false);
  const [mintedResult, setMintedResult] = useState<CreatePreAuthKeyResponse | null>(null);
  const [copied, setCopied] = useState<boolean>(false);

  const roleTag = roleToHeadscaleTag(user.role);

  const nodesQuery = useQuery({
    queryKey: ['my-nodes', apiBaseUrl, user.id],
    queryFn: () => fetchMyNodes(apiBaseUrl, accessToken, authRefresh),
  });

  const keysQuery = useQuery({
    queryKey: ['my-preauth-keys', apiBaseUrl, user.id],
    queryFn: () => fetchMyPreAuthKeys(apiBaseUrl, accessToken, authRefresh),
  });

  const createKeyMutation = useMutation({
    mutationFn: () =>
      createMyPreAuthKey(
        apiBaseUrl,
        accessToken,
        { ttlMinutes, ephemeral, reusable },
        authRefresh,
      ),
    onSuccess: (result) => {
      setMintedResult(result);
      setCopied(false);
      showToast({
        type: 'success',
        title: lang === 'th' ? 'สร้าง Pre-Auth Key สำเร็จ' : 'Pre-Auth Key Created',
        message:
          lang === 'th'
            ? `สร้างคีย์สำหรับ ${roleTag} เรียบร้อยแล้ว`
            : `Minted a new enrollment key tagged with ${roleTag}.`,
      });
      void queryClient.invalidateQueries({ queryKey: ['my-preauth-keys', apiBaseUrl, user.id] });
    },
    onError: (err) => {
      showToast({
        type: 'error',
        title: lang === 'th' ? 'สร้างคีย์ไม่สำเร็จ' : 'Failed to Create Key',
        message: err instanceof Error ? err.message : 'Unable to create Pre-Auth Key',
      });
    },
  });

  const expireKeyMutation = useMutation({
    mutationFn: (keyValue: string) =>
      expireMyPreAuthKey(apiBaseUrl, accessToken, keyValue, authRefresh),
    onSuccess: () => {
      showToast({
        type: 'warning',
        title: lang === 'th' ? 'ยกเลิกคีย์แล้ว' : 'Key Expired',
        message:
          lang === 'th'
            ? 'Pre-Auth Key ถูกทำให้หมดอายุเรียบร้อยแล้ว'
            : 'Pre-Auth Key has been expired.',
      });
      void queryClient.invalidateQueries({ queryKey: ['my-preauth-keys', apiBaseUrl, user.id] });
    },
    onError: (err) => {
      showToast({
        type: 'error',
        title: lang === 'th' ? 'ยกเลิกคีย์ไม่สำเร็จ' : 'Failed to Expire Key',
        message: err instanceof Error ? err.message : 'Unable to expire Pre-Auth Key',
      });
    },
  });

  const handleMintSubmit = (e: FormEvent) => {
    e.preventDefault();
    createKeyMutation.mutate();
  };

  const handleCopyCommand = async () => {
    if (!mintedResult?.tailscaleUpCommand) return;
    try {
      await navigator.clipboard.writeText(mintedResult.tailscaleUpCommand);
      setCopied(true);
      showToast({
        type: 'success',
        title: lang === 'th' ? 'คัดลอกคำสั่งแล้ว' : 'Command Copied',
        message:
          lang === 'th'
            ? 'คัดลอกคำสั่ง tailscale up ไปยังคลิปบอร์ดแล้ว'
            : 'Copied tailscale up command to clipboard.',
      });
      setTimeout(() => setCopied(false), 2000);
    } catch {
      showToast({
        type: 'error',
        title: lang === 'th' ? 'คัดลอกไม่สำเร็จ' : 'Copy Failed',
        message:
          lang === 'th'
            ? 'ไม่สามารถเข้าถึงคลิปบอร์ดได้ กรุณาคัดลอกด้วยตนเอง'
            : 'Clipboard access denied. Please copy the command manually.',
      });
    }
  };

  const nodes: HeadscaleNodeDto[] = nodesQuery.data?.items ?? [];
  const keys: PreAuthKeyDto[] = keysQuery.data?.items ?? [];

  return (
    <div className="space-y-6">
      {/* Header & Role Badge */}
      <section className={`rounded-2xl border p-6 ${t.card}`}>
        <div className="flex flex-wrap items-start justify-between gap-4">
          <div className="space-y-1">
            <div className="flex items-center gap-2.5">
              <Shield className="h-5 w-5 text-emerald-400" />
              <h2 className={`text-lg font-bold ${t.heading}`}>
                {lang === 'th' ? 'เชื่อมต่อผ่าน Tailscale (Headscale)' : 'Connect with Tailscale'}
              </h2>
            </div>
            <p className={`text-sm ${t.muted}`}>
              {lang === 'th'
                ? 'สร้าง Pre-Auth Key แบบใช้ครั้งเดียวเพื่อเชื่อมต่ออุปกรณ์ของคุณเข้าสู่เครือข่าย MANGO VPN'
                : 'Generate a short-lived Pre-Auth Key to enroll your device into the MANGO VPN mesh.'}
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <span className="inline-flex items-center rounded-full border border-emerald-500/30 bg-emerald-500/15 px-3 py-1 text-xs font-semibold text-emerald-400">
              {user.role}
            </span>
            <span
              data-testid="user-role-tag"
              className={`inline-flex items-center rounded-full border px-3 py-1 font-mono text-xs font-semibold ${t.pillMuted}`}
            >
              {roleTag}
            </span>
            <a
              href="https://tailscale.com/download"
              target="_blank"
              rel="noopener noreferrer"
              className={`inline-flex items-center gap-1.5 rounded-xl border px-3 py-1.5 text-xs font-medium transition-colors ${t.secondaryBtn}`}
            >
              <ExternalLink className="h-3.5 w-3.5" />
              {lang === 'th' ? 'ดาวน์โหลด Tailscale' : 'Download Tailscale'}
            </a>
          </div>
        </div>

        {/* Pre-Auth Key Form */}
        <form onSubmit={handleMintSubmit} className={`mt-5 rounded-xl border p-4 ${t.subCard}`}>
          <div className="grid grid-cols-1 gap-4 sm:grid-cols-3 sm:items-end">
            <div>
              <label
                htmlFor="connect-ttl-select"
                className={`mb-1.5 block text-xs font-semibold uppercase tracking-wide ${t.muted}`}
              >
                {lang === 'th' ? 'อายุคีย์ (TTL)' : 'Key Expiration (TTL)'}
              </label>
              <select
                id="connect-ttl-select"
                value={ttlMinutes}
                onChange={(e) => setTtlMinutes(Number(e.target.value))}
                className={`w-full rounded-xl border px-3 py-2 text-sm outline-none transition-colors ${t.input}`}
              >
                {TTL_OPTIONS.map((opt) => (
                  <option key={opt.value} value={opt.value}>
                    {lang === 'th' ? opt.labelTh : opt.labelEn}
                  </option>
                ))}
              </select>
            </div>

            <div className="flex flex-wrap items-center gap-5 py-2">
              <label className={`inline-flex cursor-pointer items-center gap-2 text-sm ${t.text}`}>
                <input
                  type="checkbox"
                  checked={ephemeral}
                  onChange={(e) => setEphemeral(e.target.checked)}
                  className="h-4 w-4 rounded border-slate-600 accent-emerald-500"
                />
                <span>{lang === 'th' ? 'ชั่วคราว (Ephemeral)' : 'Ephemeral'}</span>
              </label>

              <label className={`inline-flex cursor-pointer items-center gap-2 text-sm ${t.text}`}>
                <input
                  type="checkbox"
                  checked={reusable}
                  onChange={(e) => setReusable(e.target.checked)}
                  className="h-4 w-4 rounded border-slate-600 accent-emerald-500"
                />
                <span>{lang === 'th' ? 'ใช้ซ้ำได้ (Reusable)' : 'Reusable'}</span>
              </label>
            </div>

            <div className="flex sm:justify-end">
              <button
                type="submit"
                disabled={createKeyMutation.isPending}
                className="inline-flex w-full items-center justify-center gap-2 rounded-xl bg-emerald-500 px-4 py-2.5 text-sm font-semibold text-slate-950 transition-colors hover:bg-emerald-400 disabled:cursor-not-allowed disabled:opacity-60 sm:w-auto"
              >
                <KeyRound className="h-4 w-4" />
                {createKeyMutation.isPending
                  ? lang === 'th'
                    ? 'กำลังสร้างคีย์...'
                    : 'Generating...'
                  : lang === 'th'
                    ? 'สร้าง Pre-Auth Key'
                    : 'Generate Pre-Auth Key'}
              </button>
            </div>
          </div>

          {createKeyMutation.isError && (
            <div
              role="alert"
              className="mt-4 rounded-xl border border-rose-500/40 bg-rose-500/10 px-4 py-3 text-sm text-rose-300"
            >
              {createKeyMutation.error instanceof Error
                ? createKeyMutation.error.message
                : 'Failed to generate Pre-Auth Key'}
            </div>
          )}
        </form>

        {/* Minted Command Output */}
        {mintedResult && (
          <div
            data-testid="minted-command-banner"
            className="mt-5 rounded-xl border border-emerald-500/40 bg-emerald-500/10 p-4 space-y-3"
          >
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex items-center gap-2 text-sm font-semibold text-emerald-300">
                <Terminal className="h-4 w-4" />
                <span>
                  {lang === 'th'
                    ? 'คำสั่งเชื่อมต่อ Tailscale (แสดงเพียงครั้งเดียว)'
                    : 'Tailscale Enrollment Command (shown once)'}
                </span>
              </div>
              <span className={`text-xs ${t.muted}`}>
                {lang === 'th' ? 'เซิร์ฟเวอร์:' : 'Login Server:'}{' '}
                <code className="font-mono text-emerald-300">{mintedResult.loginServerUrl}</code>
              </span>
            </div>

            <div className="flex flex-col gap-2 sm:flex-row sm:items-center">
              <pre
                data-testid="tailscale-up-command"
                className="flex-1 overflow-x-auto rounded-lg bg-slate-950/90 px-3.5 py-2.5 font-mono text-xs text-emerald-200 border border-slate-800"
              >
                {mintedResult.tailscaleUpCommand}
              </pre>
              <button
                type="button"
                onClick={handleCopyCommand}
                className="inline-flex shrink-0 items-center justify-center gap-1.5 rounded-xl border border-emerald-500/40 bg-emerald-500/20 px-3.5 py-2 text-xs font-semibold text-emerald-200 transition-colors hover:bg-emerald-500/30"
              >
                {copied ? <Check className="h-3.5 w-3.5" /> : <Copy className="h-3.5 w-3.5" />}
                {copied
                  ? lang === 'th'
                    ? 'คัดลอกแล้ว'
                    : 'Copied'
                  : lang === 'th'
                    ? 'คัดลอก'
                    : 'Copy'}
              </button>
            </div>
          </div>
        )}
      </section>

      {/* My Nodes */}
      <section className={`rounded-2xl border p-6 ${t.card}`}>
        <div className="mb-4 flex items-center justify-between gap-3">
          <div className="flex items-center gap-2">
            <Laptop className="h-5 w-5 text-sky-400" />
            <h3 className={`text-base font-bold ${t.heading}`}>
              {lang === 'th' ? 'อุปกรณ์ของฉัน (My Nodes)' : 'My Connected Nodes'}
            </h3>
          </div>
          <button
            type="button"
            onClick={() => void nodesQuery.refetch()}
            className={`inline-flex items-center gap-1.5 rounded-xl border px-3 py-1.5 text-xs font-medium ${t.secondaryBtn}`}
          >
            <RefreshCw className={`h-3.5 w-3.5 ${nodesQuery.isFetching ? 'animate-spin' : ''}`} />
            {lang === 'th' ? 'รีเฟรช' : 'Refresh'}
          </button>
        </div>

        {nodesQuery.isLoading ? (
          <p className={`text-sm ${t.muted}`}>
            {lang === 'th' ? 'กำลังโหลดรายการอุปกรณ์...' : 'Loading your nodes...'}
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
        ) : nodes.length === 0 ? (
          <div className={`rounded-xl border border-dashed p-6 text-center text-sm ${t.subCard}`}>
            {lang === 'th'
              ? 'ยังไม่มีอุปกรณ์ที่เชื่อมต่อ ใช้ Pre-Auth Key ด้านบนเพื่อเชื่อมต่ออุปกรณ์แรกของคุณ'
              : 'No nodes connected yet. Generate a Pre-Auth Key above to enroll your first device.'}
          </div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-left text-sm">
              <thead>
                <tr className={`text-xs uppercase ${t.tableHead}`}>
                  <th className="px-3 py-2.5">{lang === 'th' ? 'ชื่ออุปกรณ์' : 'Node'}</th>
                  <th className="px-3 py-2.5">{lang === 'th' ? 'ที่อยู่ IP' : 'IP Addresses'}</th>
                  <th className="px-3 py-2.5">{lang === 'th' ? 'สถานะ' : 'Status'}</th>
                  <th className="px-3 py-2.5">{lang === 'th' ? 'แท็ก' : 'Tags'}</th>
                  <th className="px-3 py-2.5">{lang === 'th' ? 'ออนไลน์ล่าสุด' : 'Last Seen'}</th>
                </tr>
              </thead>
              <tbody className={`divide-y ${t.divide}`}>
                {nodes.map((node) => {
                  const tags = [...new Set([...node.forcedTags, ...node.validTags])];
                  return (
                    <tr key={node.id} className={t.tableRow}>
                      <td className={`px-3 py-3 font-medium ${t.heading}`}>
                        <div>{node.givenName || node.name}</div>
                        {node.givenName && node.givenName !== node.name && (
                          <div className={`text-xs ${t.muted}`}>{node.name}</div>
                        )}
                      </td>
                      <td className="px-3 py-3 font-mono text-xs">
                        {node.ipAddresses.length > 0 ? node.ipAddresses.join(', ') : '—'}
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
                      <td className={`px-3 py-3 text-xs ${t.muted}`}>
                        {formatDateTime(node.lastSeen, lang)}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
      </section>

      {/* My Pre-Auth Keys */}
      <section className={`rounded-2xl border p-6 ${t.card}`}>
        <div className="mb-4 flex items-center justify-between gap-3">
          <div className="flex items-center gap-2">
            <KeyRound className="h-5 w-5 text-amber-400" />
            <h3 className={`text-base font-bold ${t.heading}`}>
              {lang === 'th' ? 'Pre-Auth Keys ของฉัน' : 'My Pre-Auth Keys'}
            </h3>
          </div>
          <button
            type="button"
            onClick={() => void keysQuery.refetch()}
            className={`inline-flex items-center gap-1.5 rounded-xl border px-3 py-1.5 text-xs font-medium ${t.secondaryBtn}`}
          >
            <RefreshCw className={`h-3.5 w-3.5 ${keysQuery.isFetching ? 'animate-spin' : ''}`} />
            {lang === 'th' ? 'รีเฟรช' : 'Refresh'}
          </button>
        </div>

        {keysQuery.isLoading ? (
          <p className={`text-sm ${t.muted}`}>
            {lang === 'th' ? 'กำลังโหลดคีย์...' : 'Loading Pre-Auth Keys...'}
          </p>
        ) : keysQuery.isError ? (
          <div
            role="alert"
            className="rounded-xl border border-rose-500/40 bg-rose-500/10 px-4 py-3 text-sm text-rose-300"
          >
            {keysQuery.error instanceof Error
              ? keysQuery.error.message
              : 'Failed to load Pre-Auth Keys'}
          </div>
        ) : keys.length === 0 ? (
          <div className={`rounded-xl border border-dashed p-6 text-center text-sm ${t.subCard}`}>
            {lang === 'th' ? 'ยังไม่มี Pre-Auth Key' : 'No Pre-Auth Keys found.'}
          </div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-left text-sm">
              <thead>
                <tr className={`text-xs uppercase ${t.tableHead}`}>
                  <th className="px-3 py-2.5">{lang === 'th' ? 'รหัสคีย์' : 'Key ID'}</th>
                  <th className="px-3 py-2.5">{lang === 'th' ? 'แท็ก' : 'Tags'}</th>
                  <th className="px-3 py-2.5">{lang === 'th' ? 'คุณสมบัติ' : 'Flags'}</th>
                  <th className="px-3 py-2.5">{lang === 'th' ? 'หมดอายุ' : 'Expiration'}</th>
                  <th className="px-3 py-2.5 text-right">{lang === 'th' ? 'จัดการ' : 'Action'}</th>
                </tr>
              </thead>
              <tbody className={`divide-y ${t.divide}`}>
                {keys.map((keyItem) => {
                  const expired = isKeyExpired(keyItem.expiration);
                  return (
                    <tr key={keyItem.id} className={t.tableRow}>
                      <td className="px-3 py-3 font-mono text-xs">{keyItem.id}</td>
                      <td className="px-3 py-3">
                        <div className="flex flex-wrap gap-1">
                          {keyItem.aclTags.length > 0 ? (
                            keyItem.aclTags.map((tag) => (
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
                        <div className="flex flex-wrap gap-1.5 text-xs">
                          {keyItem.reusable && (
                            <span className="rounded-md bg-sky-500/15 px-2 py-0.5 text-sky-300">
                              reusable
                            </span>
                          )}
                          {keyItem.ephemeral && (
                            <span className="rounded-md bg-purple-500/15 px-2 py-0.5 text-purple-300">
                              ephemeral
                            </span>
                          )}
                          {keyItem.used && (
                            <span className="rounded-md bg-amber-500/15 px-2 py-0.5 text-amber-300">
                              used
                            </span>
                          )}
                          {!keyItem.reusable && !keyItem.ephemeral && !keyItem.used && (
                            <span className={t.muted}>one-time</span>
                          )}
                        </div>
                      </td>
                      <td className={`px-3 py-3 text-xs ${expired ? 'text-rose-400' : t.muted}`}>
                        {formatDateTime(keyItem.expiration, lang)}
                      </td>
                      <td className="px-3 py-3 text-right">
                        <button
                          type="button"
                          disabled={expired || expireKeyMutation.isPending}
                          onClick={() => expireKeyMutation.mutate(keyItem.key ?? keyItem.id)}
                          className="inline-flex items-center gap-1 rounded-lg border border-rose-500/30 bg-rose-500/10 px-2.5 py-1 text-xs font-medium text-rose-300 transition-colors hover:bg-rose-500/20 disabled:cursor-not-allowed disabled:opacity-40"
                        >
                          <Trash2 className="h-3.5 w-3.5" />
                          {lang === 'th' ? 'ยกเลิก' : 'Expire'}
                        </button>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
      </section>
    </div>
  );
}
