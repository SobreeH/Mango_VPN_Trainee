import { useState } from 'react';
import { ChevronDown, Network, Server, ShieldCheck, Users } from 'lucide-react';
import { RoleName, type HeadscaleAnalyticsSummaryDto } from '@mango/shared';
import { getThemeClasses, type UiLang } from '../lib/theme';

export interface NetworkTopologyProps {
  analytics?: HeadscaleAnalyticsSummaryDto | null;
  nodesByRole?: Partial<Record<RoleName, number>>;
  lang?: UiLang;
  isDark?: boolean;
}

export function NetworkTopology({ analytics, nodesByRole, lang = 'th', isDark = true }: NetworkTopologyProps) {
  const t = getThemeClasses(isDark);
  const [selected, setSelected] = useState<RoleName | null>(null);
  const counts = nodesByRole ?? analytics?.nodesByRole ?? { [RoleName.ADMIN]: 0, [RoleName.STAFF]: 0, [RoleName.CUSTOMER]: 0 };
  const roles = [RoleName.ADMIN, RoleName.STAFF, RoleName.CUSTOMER];
  return <section aria-label="Headscale mesh topology" className={`rounded-3xl border p-6 space-y-5 ${t.card}`}>
    <div className="flex items-center gap-2"><Network className="h-5 w-5 text-emerald-400" /><div><h3 className={`text-sm font-bold ${t.heading}`}>{lang === 'th' ? 'Headscale Mesh Control Plane' : 'Headscale Mesh Control Plane'}</h3><p className={`text-xs ${t.muted}`}>{lang === 'th' ? 'โหนดจริงแยกตาม role tag' : 'Live nodes grouped by role tag'}</p></div></div>
    <div className="grid grid-cols-1 gap-3 md:grid-cols-[1fr_auto_1fr] md:items-center">
      <div className="space-y-3">{roles.map((role) => <button key={role} type="button" aria-label={`Inspect ${role} role group`} onClick={() => setSelected(selected === role ? null : role)} className={`flex w-full items-center justify-between rounded-2xl border p-4 text-left transition-colors ${selected === role ? 'border-amber-400 bg-amber-500/10' : `${t.subCard} hover:border-emerald-400/50`}`}><span className="flex items-center gap-2"><Users className="h-4 w-4 text-emerald-400" /><span className={`text-xs font-bold ${t.heading}`}>{role} <span className={`font-normal ${t.muted}`}>(tag:{role.toLowerCase()})</span></span></span><span className="font-mono text-lg font-bold text-emerald-400">{counts[role] ?? 0}</span></button>)}</div>
      <div className="hidden md:flex flex-col items-center gap-2"><div className="h-32 w-px bg-emerald-500/40" /><ChevronDown className="h-4 w-4 text-emerald-400" /></div>
      <div className={`flex min-h-36 flex-col items-center justify-center rounded-3xl border-2 border-emerald-500/40 bg-emerald-500/10 p-6 text-center ${t.subCard}`}><Server className="h-8 w-8 text-emerald-400" /><span className={`mt-2 text-sm font-bold ${t.heading}`}>Headscale</span><span className={`text-xs ${t.muted}`}>{lang === 'th' ? 'Mesh Control Plane' : 'Mesh Control Plane'}</span></div>
    </div>
    {selected && <div role="region" aria-label="Role group details" className={`rounded-2xl border border-amber-500/30 p-4 text-xs ${t.subCard}`}><div className="flex items-center gap-2 font-bold text-amber-400"><ShieldCheck className="h-4 w-4" />{selected} role group</div><p className={`mt-2 ${t.muted}`}>{counts[selected] ?? 0} {lang === 'th' ? 'โหนดที่รายงานกับ Headscale' : 'nodes reporting to Headscale'} via tag:{selected.toLowerCase()}.</p></div>}
  </section>;
}
