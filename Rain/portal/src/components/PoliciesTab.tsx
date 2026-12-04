import { useEffect, useState } from 'react';
import { useMutation, useQuery } from '@tanstack/react-query';
import { CheckCircle2, FileCode2, ShieldAlert } from 'lucide-react';
import type { AclPolicySummaryDto } from '@mango/shared';
import type { AuthRefreshContext } from '../api/auth';
import { fetchAclPolicy, fetchAclPolicyTemplates, updateAclPolicy } from '../lib/adminApi';
import { getThemeClasses, type UiLang } from '../lib/theme';
import { ConfirmModal } from './ConfirmModal';
import { useToast } from './Toast';

interface PoliciesTabProps {
  apiBaseUrl: string;
  accessToken: string;
  auth?: AuthRefreshContext;
  lang?: UiLang;
  isDark?: boolean;
}

function parseHuJson(source: string): { ok: true } | { ok: false; message: string } {
  try {
    const withoutComments = source.replace(/\/\*[\s\S]*?\*\//g, '').replace(/(^|\s)\/\/.*$/gm, '');
    JSON.parse(withoutComments.replace(/,\s*([}\]])/g, '$1'));
    return { ok: true };
  } catch (error) {
    return { ok: false, message: error instanceof Error ? error.message : 'Invalid JSON/HuJSON' };
  }
}

const emptySummary: AclPolicySummaryDto = {
  tagOwnersCount: 0,
  aclsCount: 0,
  grantsCount: 0,
  autoApproversCount: 0,
  tags: [],
};

export function PoliciesTab({ apiBaseUrl, accessToken, auth, lang = 'th', isDark = true }: PoliciesTabProps) {
  const t = getThemeClasses(isDark);
  const { showToast } = useToast();
  const policyQuery = useQuery({
    queryKey: ['acl-policy', apiBaseUrl],
    queryFn: () => fetchAclPolicy(apiBaseUrl, accessToken, auth),
  });
  const templatesQuery = useQuery({
    queryKey: ['acl-policy-templates', apiBaseUrl],
    queryFn: () => fetchAclPolicyTemplates(apiBaseUrl, accessToken, auth),
  });
  const [policy, setPolicy] = useState('');
  const [savedPolicy, setSavedPolicy] = useState('');
  const [confirmOpen, setConfirmOpen] = useState(false);

  useEffect(() => {
    if (policyQuery.data) {
      setPolicy(policyQuery.data.policy);
      setSavedPolicy(policyQuery.data.policy);
    }
  }, [policyQuery.data]);

  const syntax = parseHuJson(policy);
  const saveMutation = useMutation({
    mutationFn: () => updateAclPolicy(apiBaseUrl, accessToken, { policy }, auth),
    onSuccess: (result) => {
      setPolicy(result.policy);
      setSavedPolicy(result.policy);
      setConfirmOpen(false);
      showToast({ type: 'success', title: lang === 'th' ? 'บันทึกสำเร็จ' : 'Policy saved', message: lang === 'th' ? 'อัปเดต Headscale ACL policy แล้ว' : 'The Headscale ACL policy was updated.' });
    },
    onError: (error) => showToast({ type: 'error', title: lang === 'th' ? 'บันทึกล้มเหลว' : 'Save failed', message: error instanceof Error ? error.message : 'Failed to update policy' }),
  });
  const summary = policyQuery.data?.summary ?? emptySummary;
  const error = policyQuery.error ?? templatesQuery.error;

  return (
    <section aria-label="Policies" className="space-y-6">
      {error && <div role="alert" className="flex items-center gap-2 rounded-2xl border border-rose-500/30 bg-rose-500/10 p-4 text-xs text-rose-400"><ShieldAlert className="h-4 w-4" />{error instanceof Error ? error.message : 'Failed to load policy'}</div>}
      <div className={`rounded-3xl border p-6 space-y-5 ${t.card}`}>
        <div className="flex items-center gap-3"><FileCode2 className="h-5 w-5 text-emerald-400" /><div><h2 className={`text-sm font-bold ${t.heading}`}>{lang === 'th' ? 'Headscale HuJSON ACL Policy' : 'Headscale HuJSON ACL Policy'}</h2><p className={`text-xs ${t.muted}`}>{lang === 'th' ? 'นโยบายที่ใช้งานจริงจาก Headscale control plane' : 'Live policy from the Headscale control plane'}</p></div></div>
        <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
          {([[lang === 'th' ? 'เจ้าของแท็ก' : 'Tag Owners', summary.tagOwnersCount], [lang === 'th' ? 'กฎ ACL' : 'ACL Rules', summary.aclsCount], [lang === 'th' ? 'สิทธิ์ Grant' : 'Grants', summary.grantsCount], [lang === 'th' ? 'อนุมัติอัตโนมัติ' : 'Auto-Approvers', summary.autoApproversCount]] as [string, number][]).map(([label, value]) => <div key={label} className={`rounded-2xl border p-3 ${t.subCard}`}><div className={`text-[11px] ${t.muted}`}>{label}</div><div className={`mt-1 text-xl font-bold ${t.heading}`}>{value}</div></div>)}
        </div>
        <div className="flex flex-wrap gap-2">{summary.tags.length ? summary.tags.map((tag) => <span key={tag} className="rounded-full border border-emerald-500/30 bg-emerald-500/10 px-2.5 py-1 font-mono text-[11px] text-emerald-400">{tag}</span>) : <span className={`text-xs ${t.muted}`}>{lang === 'th' ? 'ยังไม่มีแท็ก' : 'No tags declared'}</span>}</div>
      </div>
      <div className={`rounded-3xl border p-6 space-y-4 ${t.card}`}>
        <div><h3 className={`text-sm font-bold ${t.heading}`}>{lang === 'th' ? 'เทมเพลตนโยบาย' : 'Policy templates'}</h3><p className={`text-xs ${t.muted}`}>{lang === 'th' ? 'เลือกเพื่อโหลดลงตัวแก้ไข แล้วตรวจสอบก่อนบันทึก' : 'Apply a template to the editor, then review before saving.'}</p></div>
        <div className="flex flex-wrap gap-2">{(templatesQuery.data?.items ?? []).map((template) => <button key={template.id} type="button" onClick={() => setPolicy(template.policy)} className={`rounded-xl border px-3 py-2 text-xs ${t.secondaryBtn}`}>{template.name}</button>)}</div>
        {(templatesQuery.data?.items ?? []).length === 0 && !templatesQuery.isLoading && <p className={`text-xs ${t.muted}`}>{lang === 'th' ? 'ไม่พบเทมเพลต' : 'No policy templates available.'}</p>}
        <label htmlFor="hujson-policy" className={`block text-xs font-medium ${t.muted}`}>{lang === 'th' ? 'นโยบาย HuJSON' : 'HuJSON policy'}</label>
        <textarea id="hujson-policy" aria-label="HuJSON policy" value={policy} onChange={(event) => setPolicy(event.target.value)} className={`min-h-[28rem] w-full rounded-2xl border p-4 font-mono text-xs leading-relaxed outline-none ${t.input}`} spellCheck={false} />
        <div className={`flex items-center gap-2 text-xs ${syntax.ok ? 'text-emerald-400' : 'text-rose-400'}`}>{syntax.ok ? <CheckCircle2 className="h-4 w-4" /> : <ShieldAlert className="h-4 w-4" />}<span>{syntax.ok ? (lang === 'th' ? 'ไวยากรณ์ถูกต้อง' : 'Syntax valid') : syntax.message}</span></div>
        <div className="flex flex-wrap justify-end gap-2"><button type="button" onClick={() => setPolicy(savedPolicy)} disabled={policy === savedPolicy} className={`rounded-xl border px-4 py-2 text-xs ${t.secondaryBtn}`}>{lang === 'th' ? 'รีเซ็ต' : 'Reset'}</button><button type="button" onClick={() => setConfirmOpen(true)} disabled={!syntax.ok || policy === savedPolicy || saveMutation.isPending} className="rounded-xl bg-emerald-600 px-4 py-2 text-xs font-bold text-white disabled:opacity-50">{saveMutation.isPending ? (lang === 'th' ? 'กำลังบันทึก...' : 'Saving...') : (lang === 'th' ? 'บันทึก Policy' : 'Save Policy')}</button></div>
      </div>
      <ConfirmModal isOpen={confirmOpen} isDark={isDark} title={lang === 'th' ? 'ยืนยันการบันทึก Policy' : 'Confirm policy update'} message={lang === 'th' ? 'การเปลี่ยนแปลงจะถูกส่งไปยัง Headscale control plane' : 'This will update the live Headscale control-plane policy.'} confirmLabel={lang === 'th' ? 'บันทึก' : 'Save'} cancelLabel={lang === 'th' ? 'ยกเลิก' : 'Cancel'} confirmVariant="primary" isLoading={saveMutation.isPending} onCancel={() => setConfirmOpen(false)} onConfirm={() => saveMutation.mutate()} />
    </section>
  );
}
