import { useState, type FormEvent } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Check, Copy, KeyRound, RefreshCw, Terminal, Trash2 } from 'lucide-react';
import type { CreatePreAuthKeyResponse, PreAuthKeyDto, UserDto } from '@mango/shared';
import type { AuthRefreshContext } from '../api/auth';
import {
  createPreAuthKey,
  expirePreAuthKey,
  fetchPreAuthKeys,
  fetchUsers,
} from '../lib/adminApi';
import { getThemeClasses } from '../lib/theme';
import { useToast } from './Toast';

export interface PreAuthKeysTabProps {
  apiBaseUrl: string;
  accessToken: string;
  authRefresh?: AuthRefreshContext;
  lang: 'th' | 'en';
  isDark: boolean;
}

const TTL_OPTIONS = [
  { value: 15, labelEn: '15 minutes', labelTh: '15 นาที' },
  { value: 60, labelEn: '1 hour (60m)', labelTh: '1 ชั่วโมง (60 นาที)' },
  { value: 1440, labelEn: '24 hours', labelTh: '24 ชั่วโมง' },
] as const;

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

export function PreAuthKeysTab({
  apiBaseUrl,
  accessToken,
  authRefresh,
  lang,
  isDark,
}: PreAuthKeysTabProps) {
  const t = getThemeClasses(isDark);
  const queryClient = useQueryClient();
  const { showToast } = useToast();

  const [targetUserId, setTargetUserId] = useState<string>('');
  const [ttlMinutes, setTtlMinutes] = useState<number>(60);
  const [ephemeral, setEphemeral] = useState<boolean>(false);
  const [reusable, setReusable] = useState<boolean>(false);
  const [mintedResult, setMintedResult] = useState<CreatePreAuthKeyResponse | null>(null);
  const [copied, setCopied] = useState<boolean>(false);

  const usersQuery = useQuery({
    queryKey: ['admin-users', apiBaseUrl],
    queryFn: () => fetchUsers(apiBaseUrl, accessToken, authRefresh),
  });

  const keysQuery = useQuery({
    queryKey: ['admin-preauth-keys', apiBaseUrl],
    queryFn: () => fetchPreAuthKeys(apiBaseUrl, accessToken, undefined, authRefresh),
  });

  const createMutation = useMutation({
    mutationFn: () =>
      createPreAuthKey(
        apiBaseUrl,
        accessToken,
        {
          targetUserId: targetUserId || undefined,
          ttlMinutes,
          ephemeral,
          reusable,
        },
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
            ? `สร้างคีย์สำหรับผู้ใช้ ${result.preAuthKey.user} เรียบร้อยแล้ว`
            : `Minted Pre-Auth Key for ${result.preAuthKey.user}.`,
      });
      void queryClient.invalidateQueries({ queryKey: ['admin-preauth-keys', apiBaseUrl] });
    },
    onError: (err) => {
      showToast({
        type: 'error',
        title: lang === 'th' ? 'สร้างคีย์ไม่สำเร็จ' : 'Failed to Create Key',
        message: err instanceof Error ? err.message : 'Unable to create Pre-Auth Key',
      });
    },
  });

  const expireMutation = useMutation({
    mutationFn: (keyItem: PreAuthKeyDto) =>
      expirePreAuthKey(
        apiBaseUrl,
        accessToken,
        { user: keyItem.user, key: keyItem.key ?? keyItem.id },
        authRefresh,
      ),
    onSuccess: () => {
      showToast({
        type: 'warning',
        title: lang === 'th' ? 'ยกเลิกคีย์สำเร็จ' : 'Pre-Auth Key Expired',
        message:
          lang === 'th'
            ? 'Pre-Auth Key ถูกทำให้หมดอายุเรียบร้อยแล้ว'
            : 'Pre-Auth Key has been expired.',
      });
      void queryClient.invalidateQueries({ queryKey: ['admin-preauth-keys', apiBaseUrl] });
    },
    onError: (err) => {
      showToast({
        type: 'error',
        title: lang === 'th' ? 'ยกเลิกคีย์ไม่สำเร็จ' : 'Expire Failed',
        message: err instanceof Error ? err.message : 'Unable to expire Pre-Auth Key',
      });
    },
  });

  const users: UserDto[] = usersQuery.data?.items ?? [];
  const keys: PreAuthKeyDto[] = keysQuery.data?.items ?? [];

  const handleSubmit = (e: FormEvent) => {
    e.preventDefault();
    if (!targetUserId) {
      showToast({
        type: 'warning',
        title: lang === 'th' ? 'กรุณาเลือกผู้ใช้' : 'Select a User',
        message:
          lang === 'th'
            ? 'กรุณาเลือกผู้ใช้เป้าหมายก่อนสร้าง Pre-Auth Key'
            : 'Please select a target user before minting a key.',
      });
      return;
    }
    createMutation.mutate();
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

  return (
    <div className="space-y-6">
      {/* Mint Pre-Auth Key Form */}
      <section className={`rounded-2xl border p-6 ${t.card}`}>
        <div className="flex flex-wrap items-center justify-between gap-4">
          <div className="flex items-center gap-2.5">
            <KeyRound className="h-5 w-5 text-amber-400" />
            <div>
              <h2 className={`text-lg font-bold ${t.heading}`}>
                {lang === 'th' ? 'จัดการ Pre-Auth Keys' : 'Pre-Auth Keys Management'}
              </h2>
              <p className={`text-xs ${t.muted}`}>
                {lang === 'th'
                  ? 'สร้างและยกเลิก Pre-Auth Key สำหรับผู้ใช้แต่ละคนพร้อม Role Tag อัตโนมัติ'
                  : 'Mint role-tagged Tailscale enrollment keys for users and expire unused keys.'}
              </p>
            </div>
          </div>

          <button
            type="button"
            onClick={() => {
              void keysQuery.refetch();
              void usersQuery.refetch();
            }}
            className={`inline-flex items-center gap-1.5 rounded-xl border px-3 py-2 text-xs font-medium ${t.secondaryBtn}`}
          >
            <RefreshCw className={`h-3.5 w-3.5 ${keysQuery.isFetching ? 'animate-spin' : ''}`} />
            {lang === 'th' ? 'รีเฟรช' : 'Refresh'}
          </button>
        </div>

        <form onSubmit={handleSubmit} className={`mt-5 rounded-xl border p-4 ${t.subCard}`}>
          <div className="grid grid-cols-1 gap-4 md:grid-cols-4 md:items-end">
            <div>
              <label
                htmlFor="admin-key-target-user"
                className={`mb-1.5 block text-xs font-semibold uppercase tracking-wide ${t.muted}`}
              >
                {lang === 'th' ? 'ผู้ใช้เป้าหมาย' : 'Target User'}
              </label>
              <select
                id="admin-key-target-user"
                aria-label="Target user"
                value={targetUserId}
                onChange={(e) => setTargetUserId(e.target.value)}
                className={`w-full rounded-xl border px-3 py-2 text-sm outline-none ${t.input}`}
              >
                <option value="">
                  {lang === 'th' ? '-- เลือกผู้ใช้ --' : '-- Select user --'}
                </option>
                {users.map((u) => (
                  <option key={u.id} value={u.id}>
                    {u.username} ({u.role})
                  </option>
                ))}
              </select>
            </div>

            <div>
              <label
                htmlFor="admin-key-ttl"
                className={`mb-1.5 block text-xs font-semibold uppercase tracking-wide ${t.muted}`}
              >
                {lang === 'th' ? 'อายุคีย์ (TTL)' : 'Expiration (TTL)'}
              </label>
              <select
                id="admin-key-ttl"
                aria-label="Key TTL"
                value={ttlMinutes}
                onChange={(e) => setTtlMinutes(Number(e.target.value))}
                className={`w-full rounded-xl border px-3 py-2 text-sm outline-none ${t.input}`}
              >
                {TTL_OPTIONS.map((opt) => (
                  <option key={opt.value} value={opt.value}>
                    {lang === 'th' ? opt.labelTh : opt.labelEn}
                  </option>
                ))}
              </select>
            </div>

            <div className="flex flex-wrap items-center gap-4 py-2">
              <label className={`inline-flex cursor-pointer items-center gap-2 text-sm ${t.text}`}>
                <input
                  type="checkbox"
                  checked={ephemeral}
                  onChange={(e) => setEphemeral(e.target.checked)}
                  className="h-4 w-4 rounded border-slate-600 accent-emerald-500"
                />
                <span>Ephemeral</span>
              </label>

              <label className={`inline-flex cursor-pointer items-center gap-2 text-sm ${t.text}`}>
                <input
                  type="checkbox"
                  checked={reusable}
                  onChange={(e) => setReusable(e.target.checked)}
                  className="h-4 w-4 rounded border-slate-600 accent-emerald-500"
                />
                <span>Reusable</span>
              </label>
            </div>

            <div className="flex md:justify-end">
              <button
                type="submit"
                disabled={createMutation.isPending || !targetUserId}
                className="inline-flex w-full items-center justify-center gap-2 rounded-xl bg-emerald-500 px-4 py-2.5 text-sm font-semibold text-slate-950 transition-colors hover:bg-emerald-400 disabled:cursor-not-allowed disabled:opacity-50 md:w-auto"
              >
                <KeyRound className="h-4 w-4" />
                {createMutation.isPending
                  ? lang === 'th'
                    ? 'กำลังสร้าง...'
                    : 'Minting...'
                  : lang === 'th'
                    ? 'สร้าง Pre-Auth Key'
                    : 'Mint Pre-Auth Key'}
              </button>
            </div>
          </div>

          {createMutation.isError && (
            <div
              role="alert"
              className="mt-4 rounded-xl border border-rose-500/40 bg-rose-500/10 px-4 py-3 text-sm text-rose-300"
            >
              {createMutation.error instanceof Error
                ? createMutation.error.message
                : 'Failed to create Pre-Auth Key'}
            </div>
          )}
        </form>

        {/* One-time Command Banner */}
        {mintedResult && (
          <div
            data-testid="admin-minted-command-banner"
            className="mt-5 rounded-xl border border-emerald-500/40 bg-emerald-500/10 p-4 space-y-3"
          >
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex items-center gap-2 text-sm font-semibold text-emerald-300">
                <Terminal className="h-4 w-4" />
                <span>
                  {lang === 'th'
                    ? `คำสั่งเชื่อมต่อสำหรับ ${mintedResult.preAuthKey.user} (แสดงเพียงครั้งเดียว)`
                    : `One-time Enrollment Command for ${mintedResult.preAuthKey.user}`}
                </span>
              </div>
              <button
                type="button"
                onClick={() => setMintedResult(null)}
                className={`text-xs underline ${t.muted}`}
              >
                {lang === 'th' ? 'ซ่อน' : 'Dismiss'}
              </button>
            </div>

            <div className="flex flex-col gap-2 sm:flex-row sm:items-center">
              <pre
                data-testid="admin-tailscale-up-command"
                className="flex-1 overflow-x-auto rounded-lg border border-slate-800 bg-slate-950/90 px-3.5 py-2.5 font-mono text-xs text-emerald-200"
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

      {/* Keys Table */}
      <section className={`rounded-2xl border p-6 ${t.card}`}>
        <h3 className={`mb-4 text-base font-bold ${t.heading}`}>
          {lang === 'th' ? 'รายการ Pre-Auth Keys ทั้งหมด' : 'All Pre-Auth Keys'}
        </h3>

        {keysQuery.isLoading ? (
          <p className={`text-sm ${t.muted}`}>
            {lang === 'th' ? 'กำลังโหลดรายการคีย์...' : 'Loading Pre-Auth Keys...'}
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
          <div className={`rounded-xl border border-dashed p-8 text-center text-sm ${t.subCard}`}>
            {lang === 'th' ? 'ไม่พบ Pre-Auth Key ในระบบ' : 'No Pre-Auth Keys found.'}
          </div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-left text-sm">
              <thead>
                <tr className={`text-xs uppercase ${t.tableHead}`}>
                  <th className="px-3 py-2.5">{lang === 'th' ? 'ผู้ใช้' : 'User'}</th>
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
                      <td className={`px-3 py-3 font-medium ${t.heading}`}>
                        <div>{keyItem.user}</div>
                        <div className={`font-mono text-xs ${t.muted}`}>{keyItem.id}</div>
                      </td>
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
                          disabled={expired || expireMutation.isPending}
                          onClick={() => expireMutation.mutate(keyItem)}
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
