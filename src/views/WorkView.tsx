import React, { useMemo, useState } from 'react';
import { Download, Edit3, Plus, Trash2, X } from 'lucide-react';
import { ConfirmModal } from '../components/ConfirmModal';
import { apiRequest } from '../lib/api';
import { exportRowsToExcel, exportTableToPDF } from '../lib/exportDocs';
import {
  addMoney,
  formatINR,
  formatNumberIN,
  formatShortDate,
  getTodayIST,
  mulMoney,
} from '../shared/finance';
import { WORK_CATEGORY_LABELS, pick } from '../shared/i18n';
import type {
  Company,
  Language,
  Site,
  WorkCategory,
  WorkEntry,
  WorkStatus,
  Worker,
} from '../shared/types';

interface WorkViewProps {
  lang: Language;
  token: string | null;
  company: Company;
  sites: Site[];
  workers: Worker[];
  workEntries: WorkEntry[];
  canManageWork: boolean;
  canDelete: boolean;
  onRequireAuth: (reason: string) => void;
  onRefreshState: () => Promise<void>;
  onToast: (msg: string, tone?: 'success' | 'error' | 'info') => void;
}

export const WorkView: React.FC<WorkViewProps> = ({
  lang,
  token,
  company,
  sites,
  workers,
  workEntries,
  canManageWork,
  canDelete,
  onRequireAuth,
  onRefreshState,
  onToast,
}) => {
  const today = getTodayIST();
  const [siteFilter, setSiteFilter] = useState('ALL');
  const [catFilter, setCatFilter] = useState<'all' | WorkCategory>('all');
  const [statusFilter, setStatusFilter] = useState<'all' | WorkStatus>('all');
  const [viewMode, setViewMode] = useState<'entries' | 'team_earnings'>('entries');

  const [formOpen, setFormOpen] = useState(false);
  const [editing, setEditing] = useState<WorkEntry | null>(null);
  const [deleteTarget, setDeleteTarget] = useState<WorkEntry | null>(null);
  const [saving, setSaving] = useState(false);

  const siteMap = useMemo(() => new Map(sites.map((s) => [s.id, s.name])), [sites]);
  const workerMap = useMemo(() => new Map(workers.map((w) => [w.id, w.fullName])), [workers]);

  const [form, setForm] = useState({
    siteId: sites[0]?.id ?? '',
    tower: 'Tower A',
    floor: '1st Floor',
    flatNumber: '',
    category: 'first_coat_putty' as WorkCategory,
    workerIds: [] as string[],
    sqft: '',
    ratePerSqft: '4.5',
    status: 'in_progress' as WorkStatus,
    completionDate: '',
    remarks: '',
  });

  const filtered = useMemo(() => {
    return workEntries.filter((w) => {
      if (siteFilter !== 'ALL' && w.siteId !== siteFilter) return false;
      if (catFilter !== 'all' && w.category !== catFilter) return false;
      if (statusFilter !== 'all' && w.status !== statusFilter) return false;
      return true;
    });
  }, [workEntries, siteFilter, catFilter, statusFilter]);

  const totalSqft = useMemo(() => filtered.reduce((s, w) => s + w.sqft, 0), [filtered]);
  const completedSqft = useMemo(
    () => filtered.filter((w) => w.status === 'completed').reduce((s, w) => s + w.sqft, 0),
    [filtered]
  );
  const totalValue = useMemo(() => addMoney(...filtered.map((w) => w.totalAmount)), [filtered]);

  // Worker-wise equal team share calculation across filtered painting work entries
  const workerShares = useMemo(() => {
    const map = new Map<string, { workerName: string; flats: number; sqftShare: number; amountShare: number }>();
    for (const entry of filtered) {
      if (entry.workerIds.length === 0) continue;
      const n = entry.workerIds.length;
      const sqftPer = entry.sqft / n;
      const amtPer = entry.totalAmount / n;
      for (const wid of entry.workerIds) {
        const prev = map.get(wid) ?? {
          workerName: workerMap.get(wid) ?? wid,
          flats: 0,
          sqftShare: 0,
          amountShare: 0,
        };
        prev.flats += 1;
        prev.sqftShare += sqftPer;
        prev.amountShare = addMoney(prev.amountShare, amtPer);
        map.set(wid, prev);
      }
    }
    return Array.from(map.entries())
      .map(([id, v]) => ({ id, ...v }))
      .sort((a, b) => b.amountShare - a.amountShare);
  }, [filtered, workerMap]);

  function openAdd() {
    if (!token) {
      onRequireAuth(pick(lang, 'Sign in to add flat-wise painting work.', 'पेंटिंग काम जोड़ने के लिए लॉगिन करें।'));
      return;
    }
    setEditing(null);
    setForm({
      siteId: siteFilter !== 'ALL' ? siteFilter : sites[0]?.id ?? '',
      tower: 'Tower A',
      floor: '1st Floor',
      flatNumber: '',
      category: 'first_coat_putty',
      workerIds: [],
      sqft: '',
      ratePerSqft: '4.5',
      status: 'in_progress',
      completionDate: '',
      remarks: '',
    });
    setFormOpen(true);
  }

  function openEdit(entry: WorkEntry) {
    if (!token) {
      onRequireAuth(pick(lang, 'Sign in to update painting work.', 'कार्य एंट्री बदलने के लिए लॉगिन करें।'));
      return;
    }
    setEditing(entry);
    setForm({
      siteId: entry.siteId,
      tower: entry.tower,
      floor: entry.floor,
      flatNumber: entry.flatNumber,
      category: entry.category,
      workerIds: [...entry.workerIds],
      sqft: String(entry.sqft),
      ratePerSqft: String(entry.ratePerSqft),
      status: entry.status,
      completionDate: entry.completionDate ?? '',
      remarks: entry.remarks ?? '',
    });
    setFormOpen(true);
  }

  function toggleWorkerSelection(wid: string) {
    setForm((prev) => ({
      ...prev,
      workerIds: prev.workerIds.includes(wid)
        ? prev.workerIds.filter((id) => id !== wid)
        : [...prev.workerIds, wid],
    }));
  }

  async function submitWork(e: React.FormEvent) {
    e.preventDefault();
    setSaving(true);
    try {
      const payload = {
        ...form,
        sqft: Number(form.sqft),
        ratePerSqft: Number(form.ratePerSqft),
        completionDate: form.status === 'completed' ? form.completionDate || today : form.completionDate,
      };
      if (editing) {
        await apiRequest(`/api/erp/work/${editing.id}`, { method: 'PUT', token, body: payload });
        onToast(pick(lang, 'Work entry updated.', 'कार्य एंट्री अपडेट हुई।'), 'success');
      } else {
        await apiRequest('/api/erp/work', { method: 'POST', token, body: payload });
        onToast(pick(lang, 'Painting work entry saved.', 'पेंटिंग कार्य सेव हुआ।'), 'success');
      }
      setFormOpen(false);
      await onRefreshState();
    } catch (err: unknown) {
      onToast(err instanceof Error ? err.message : 'Save failed', 'error');
    } finally {
      setSaving(false);
    }
  }

  async function executeDelete() {
    if (!deleteTarget) return;
    setSaving(true);
    try {
      await apiRequest(`/api/erp/work/${deleteTarget.id}`, { method: 'DELETE', token });
      onToast(pick(lang, 'Work entry deleted.', 'कार्य एंट्री हटाई गई।'), 'info');
      setDeleteTarget(null);
      await onRefreshState();
    } catch (err: unknown) {
      onToast(err instanceof Error ? err.message : 'Delete failed', 'error');
    } finally {
      setSaving(false);
    }
  }

  const previewAmount = mulMoney(Number(form.sqft) || 0, Number(form.ratePerSqft) || 0);
  const siteWorkers = workers.filter(
    (w) => w.status === 'active' && (!form.siteId || w.assignedSiteId === form.siteId)
  );

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div>
          <h1 className="font-display text-2xl font-semibold text-white">
            {pick(lang, 'Painting Work Measurement', 'पेंटिंग कार्य और नाप (Sq.ft)')}
          </h1>
          <p className="text-sm text-[#9BB0C9] mt-0.5">
            {pick(
              lang,
              'Track putty, sanding, primer, paint & touch-up by tower, floor, flat and multi-worker team. Amount = Sq.ft × Rate.',
              'टावर, फ्लोर, फ्लैट और टीम के अनुसार पुट्टी, प्राइमर व पेंट का रिकॉर्ड। राशि = वर्ग फुट × दर।'
            )}
          </p>
        </div>
        <div className="flex items-center gap-2">
          <button
            type="button"
            onClick={() =>
              exportRowsToExcel(
                `flat-wise-painting-work-${today}`,
                'Flat Work',
                filtered.map((w) => ({
                  Site: siteMap.get(w.siteId) ?? '',
                  Tower: w.tower,
                  Floor: w.floor,
                  Flat: w.flatNumber,
                  Category: WORK_CATEGORY_LABELS[w.category].en,
                  Team: w.workerIds.map((id) => workerMap.get(id) ?? id).join(', '),
                  SqFt: w.sqft,
                  RateINR: w.ratePerSqft,
                  TotalAmountINR: w.totalAmount,
                  Status: w.status,
                  CompletionDate: w.completionDate ?? '',
                }))
              )
            }
            className="px-3.5 py-2 rounded-lg border border-white/12 text-xs text-[#9BB0C9] hover:text-white inline-flex items-center gap-1.5 cursor-pointer"
          >
            <Download className="w-3.5 h-3.5" />
            Excel
          </button>
          <button
            type="button"
            onClick={() =>
              exportTableToPDF({
                company,
                filename: `flat-wise-work-${today}`,
                title: 'FLAT-WISE PAINTING WORK REPORT',
                subtitle: `Total ${formatNumberIN(totalSqft)} sq.ft · Completed ${formatNumberIN(completedSqft)} sq.ft`,
                orientation: 'landscape',
                headers: ['Site', 'Tower / Flat', 'Category', 'Team', 'Sq.ft', 'Rate', 'Amount', 'Status'],
                rows: filtered.map((w) => [
                  siteMap.get(w.siteId) ?? '',
                  `${w.tower} · ${w.floor} · ${w.flatNumber}`,
                  WORK_CATEGORY_LABELS[w.category].en,
                  w.workerIds.map((id) => workerMap.get(id) ?? '').join(', ') || '-',
                  formatNumberIN(w.sqft),
                  `Rs. ${w.ratePerSqft.toFixed(2)}`,
                  formatINR(w.totalAmount),
                  w.status,
                ]),
              })
            }
            className="px-3.5 py-2 rounded-lg border border-white/12 text-xs text-[#9BB0C9] hover:text-white inline-flex items-center gap-1.5 cursor-pointer"
          >
            <Download className="w-3.5 h-3.5" />
            PDF
          </button>
          {canManageWork && (
            <button
              type="button"
              onClick={openAdd}
              className="px-4 py-2.5 rounded-lg bg-[#D4AF57] hover:bg-[#E2C26B] text-[#081426] font-semibold text-sm inline-flex items-center gap-1.5 cursor-pointer whitespace-nowrap"
            >
              <Plus className="w-4 h-4" />
              {pick(lang, 'Log Work', 'काम जोड़ें')}
            </button>
          )}
        </div>
      </div>

      {/* Summary Strip */}
      <div className="grid grid-cols-1 sm:grid-cols-3 divide-y sm:divide-y-0 sm:divide-x divide-white/[0.07] bg-[#11243B] border border-white/[0.08] rounded-xl text-xs">
        <div className="p-4">
          <p className="text-[#9BB0C9]">{pick(lang, 'Logged Area', 'कुल दर्ज क्षेत्रफल')}</p>
          <p className="font-mono tabular-nums text-xl font-semibold text-white mt-1">
            {formatNumberIN(totalSqft)} sq.ft
          </p>
        </div>
        <div className="p-4">
          <p className="text-[#9BB0C9]">{pick(lang, 'Completed Area', 'पूर्ण क्षेत्रफल')}</p>
          <p className="font-mono tabular-nums text-xl font-semibold text-emerald-400 mt-1">
            {formatNumberIN(completedSqft)} sq.ft
          </p>
        </div>
        <div className="p-4">
          <p className="text-[#9BB0C9]">{pick(lang, 'Measured Work Value', 'कुल कार्य मूल्य')}</p>
          <p className="font-mono tabular-nums text-xl font-semibold text-[#D4AF57] mt-1">
            {formatINR(totalValue)}
          </p>
        </div>
      </div>

      {/* Filter & View Switch */}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex flex-wrap items-center gap-3">
          <select
            value={siteFilter}
            onChange={(e) => setSiteFilter(e.target.value)}
            className="px-3 py-2 rounded-lg bg-[#11243B] border border-white/[0.08] text-xs text-white focus:outline-none focus:border-[#D4AF57]"
          >
            <option value="ALL">{pick(lang, 'All Sites', 'सभी साइट्स')}</option>
            {sites.map((s) => (
              <option key={s.id} value={s.id}>
                {s.name}
              </option>
            ))}
          </select>
          <select
            value={catFilter}
            onChange={(e) => setCatFilter(e.target.value as typeof catFilter)}
            className="px-3 py-2 rounded-lg bg-[#11243B] border border-white/[0.08] text-xs text-white focus:outline-none focus:border-[#D4AF57]"
          >
            <option value="all">{pick(lang, 'All Work Categories', 'सभी कार्य श्रेणियां')}</option>
            {Object.entries(WORK_CATEGORY_LABELS).map(([k, v]) => (
              <option key={k} value={k}>
                {v[lang]}
              </option>
            ))}
          </select>
          <select
            value={statusFilter}
            onChange={(e) => setStatusFilter(e.target.value as typeof statusFilter)}
            className="px-3 py-2 rounded-lg bg-[#11243B] border border-white/[0.08] text-xs text-white focus:outline-none focus:border-[#D4AF57]"
          >
            <option value="all">{pick(lang, 'All Statuses', 'सभी स्थिति')}</option>
            <option value="completed">Completed</option>
            <option value="in_progress">In Progress</option>
            <option value="pending">Pending</option>
          </select>
        </div>

        <div className="flex items-center gap-1 p-1 bg-[#11243B] border border-white/[0.08] rounded-lg">
          <button
            type="button"
            onClick={() => setViewMode('entries')}
            className={`px-3 py-1.5 rounded-md text-xs font-medium cursor-pointer ${
              viewMode === 'entries' ? 'bg-[#D4AF57] text-[#081426]' : 'text-[#9BB0C9] hover:text-white'
            }`}
          >
            {pick(lang, 'Flat-wise Work', 'फ्लैट-वार काम')}
          </button>
          <button
            type="button"
            onClick={() => setViewMode('team_earnings')}
            className={`px-3 py-1.5 rounded-md text-xs font-medium cursor-pointer ${
              viewMode === 'team_earnings' ? 'bg-[#D4AF57] text-[#081426]' : 'text-[#9BB0C9] hover:text-white'
            }`}
          >
            {pick(lang, 'Worker Output Share', 'वर्कर कार्य हिस्सा')}
          </button>
        </div>
      </div>

      {viewMode === 'entries' ? (
        <div className="bg-[#11243B] border border-white/[0.08] rounded-xl overflow-x-auto">
          <table className="w-full text-sm text-left">
            <thead className="bg-[#0C1C33] text-xs text-[#9BB0C9] border-b border-white/[0.08]">
              <tr>
                <th className="py-3 px-4">{pick(lang, 'Site / Flat', 'साइट / फ्लैट')}</th>
                <th className="py-3 px-4">{pick(lang, 'Work Category', 'कार्य श्रेणी')}</th>
                <th className="py-3 px-4">{pick(lang, 'Team', 'टीम')}</th>
                <th className="py-3 px-4 text-right">Sq.ft</th>
                <th className="py-3 px-4 text-right">{pick(lang, 'Rate', 'दर')}</th>
                <th className="py-3 px-4 text-right">{pick(lang, 'Total', 'कुल राशि')}</th>
                <th className="py-3 px-4">{pick(lang, 'Status / Date', 'स्थिति')}</th>
                <th className="py-3 px-4 text-right">{pick(lang, 'Actions', 'कार्य')}</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-white/[0.06]">
              {filtered.length === 0 ? (
                <tr>
                  <td colSpan={8} className="py-10 text-center text-[#9BB0C9]">
                    {pick(lang, 'No painting work entries match.', 'कोई कार्य एंट्री नहीं मिली।')}
                  </td>
                </tr>
              ) : (
                filtered.map((w) => (
                  <tr key={w.id} className="hover:bg-white/[0.02]">
                    <td className="py-3 px-4">
                      <p className="font-medium text-white">
                        {w.tower} · {w.flatNumber}
                      </p>
                      <p className="text-xs text-[#6C839E]">
                        {siteMap.get(w.siteId) ?? '—'} · {w.floor}
                      </p>
                    </td>
                    <td className="py-3 px-4 text-xs text-[#D4AF57] whitespace-nowrap">
                      {WORK_CATEGORY_LABELS[w.category][lang]}
                    </td>
                    <td className="py-3 px-4 text-xs text-[#9BB0C9]">
                      {w.workerIds.length > 0
                        ? w.workerIds.map((id) => workerMap.get(id) ?? id).join(', ')
                        : '—'}
                    </td>
                    <td className="py-3 px-4 font-mono tabular-nums text-right text-white">
                      {formatNumberIN(w.sqft)}
                    </td>
                    <td className="py-3 px-4 font-mono tabular-nums text-right text-[#9BB0C9]">
                      ₹{w.ratePerSqft.toFixed(2)}
                    </td>
                    <td className="py-3 px-4 font-mono tabular-nums text-right font-semibold text-[#D4AF57]">
                      {formatINR(w.totalAmount)}
                    </td>
                    <td className="py-3 px-4 text-xs whitespace-nowrap">
                      <span
                        className={
                          w.status === 'completed'
                            ? 'text-emerald-400'
                            : w.status === 'in_progress'
                              ? 'text-amber-400'
                              : 'text-[#9BB0C9]'
                        }
                      >
                        {w.status === 'completed'
                          ? 'Completed'
                          : w.status === 'in_progress'
                            ? 'In Progress'
                            : 'Pending'}
                      </span>
                      {w.completionDate && (
                        <span className="block font-mono text-[11px] text-[#6C839E]">
                          {formatShortDate(w.completionDate)}
                        </span>
                      )}
                    </td>
                    <td className="py-3 px-4 text-right whitespace-nowrap">
                      <div className="inline-flex items-center gap-1">
                        {canManageWork && (
                          <button
                            type="button"
                            onClick={() => openEdit(w)}
                            className="p-1.5 text-[#9BB0C9] hover:text-white rounded hover:bg-white/5 cursor-pointer"
                          >
                            <Edit3 className="w-3.5 h-3.5" />
                          </button>
                        )}
                        {canDelete && (
                          <button
                            type="button"
                            onClick={() => setDeleteTarget(w)}
                            className="p-1.5 text-[#9BB0C9] hover:text-red-400 rounded hover:bg-white/5 cursor-pointer"
                          >
                            <Trash2 className="w-3.5 h-3.5" />
                          </button>
                        )}
                      </div>
                    </td>
                  </tr>
                ))
              )}
            </tbody>
          </table>
        </div>
      ) : (
        <div className="bg-[#11243B] border border-white/[0.08] rounded-xl overflow-x-auto">
          <table className="w-full text-sm text-left">
            <thead className="bg-[#0C1C33] text-xs text-[#9BB0C9] border-b border-white/[0.08]">
              <tr>
                <th className="py-3 px-4">{pick(lang, 'Worker', 'वर्कर')}</th>
                <th className="py-3 px-4 text-right">{pick(lang, 'Entries Participated', 'कार्य संख्या')}</th>
                <th className="py-3 px-4 text-right">{pick(lang, 'Attributed Sq.ft', 'हिस्सा वर्ग फुट')}</th>
                <th className="py-3 px-4 text-right">{pick(lang, 'Attributed Work Value', 'कार्य मूल्य हिस्सा')}</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-white/[0.06]">
              {workerShares.length === 0 ? (
                <tr>
                  <td colSpan={4} className="py-10 text-center text-[#9BB0C9]">
                    Assign workers to flat work entries to view team output breakdown.
                  </td>
                </tr>
              ) : (
                workerShares.map((ws) => (
                  <tr key={ws.id} className="hover:bg-white/[0.02]">
                    <td className="py-3 px-4 font-medium text-white">{ws.workerName}</td>
                    <td className="py-3 px-4 font-mono tabular-nums text-right text-[#9BB0C9]">{ws.flats}</td>
                    <td className="py-3 px-4 font-mono tabular-nums text-right text-white">
                      {formatNumberIN(Math.round(ws.sqftShare))} sq.ft
                    </td>
                    <td className="py-3 px-4 font-mono tabular-nums text-right font-semibold text-[#D4AF57]">
                      {formatINR(ws.amountShare)}
                    </td>
                  </tr>
                ))
              )}
            </tbody>
          </table>
        </div>
      )}

      {/* Modal */}
      {formOpen && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-[#050D1A]/80 backdrop-blur-sm p-4">
          <div className="w-full max-w-lg bg-[#11243B] border border-white/12 rounded-xl p-6 max-h-[90vh] overflow-y-auto">
            <div className="flex items-center justify-between mb-4">
              <h3 className="font-display text-lg font-semibold text-white">
                {editing ? pick(lang, 'Edit Work Entry', 'कार्य बदलें') : pick(lang, 'Log Painting Work', 'नया पेंटिंग कार्य')}
              </h3>
              <button type="button" onClick={() => setFormOpen(false)} className="p-1.5 text-[#9BB0C9] hover:text-white cursor-pointer">
                <X className="w-4 h-4" />
              </button>
            </div>
            <form onSubmit={submitWork} className="space-y-4 text-sm">
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                <div className="sm:col-span-2">
                  <label className="block text-xs text-[#9BB0C9] mb-1">{pick(lang, 'Site *', 'साइट *')}</label>
                  <select
                    required
                    value={form.siteId}
                    onChange={(e) => setForm({ ...form, siteId: e.target.value })}
                    className="w-full px-3.5 py-2 rounded-lg bg-[#081426] border border-white/12 text-white focus:outline-none focus:border-[#D4AF57]"
                  >
                    {sites.map((s) => (
                      <option key={s.id} value={s.id}>
                        {s.name}
                      </option>
                    ))}
                  </select>
                </div>
                <div>
                  <label className="block text-xs text-[#9BB0C9] mb-1">{pick(lang, 'Tower / Block *', 'टावर / ब्लॉक *')}</label>
                  <input
                    required
                    value={form.tower}
                    onChange={(e) => setForm({ ...form, tower: e.target.value })}
                    className="w-full px-3.5 py-2 rounded-lg bg-[#081426] border border-white/12 text-white focus:outline-none focus:border-[#D4AF57]"
                  />
                </div>
                <div>
                  <label className="block text-xs text-[#9BB0C9] mb-1">{pick(lang, 'Floor *', 'फ्लोर *')}</label>
                  <input
                    required
                    value={form.floor}
                    onChange={(e) => setForm({ ...form, floor: e.target.value })}
                    className="w-full px-3.5 py-2 rounded-lg bg-[#081426] border border-white/12 text-white focus:outline-none focus:border-[#D4AF57]"
                  />
                </div>
                <div>
                  <label className="block text-xs text-[#9BB0C9] mb-1">{pick(lang, 'Flat Number *', 'फ्लैट नंबर *')}</label>
                  <input
                    required
                    value={form.flatNumber}
                    onChange={(e) => setForm({ ...form, flatNumber: e.target.value })}
                    placeholder="e.g. A-502"
                    className="w-full px-3.5 py-2 rounded-lg bg-[#081426] border border-white/12 text-white focus:outline-none focus:border-[#D4AF57]"
                  />
                </div>
                <div>
                  <label className="block text-xs text-[#9BB0C9] mb-1">{pick(lang, 'Work Category *', 'कार्य श्रेणी *')}</label>
                  <select
                    value={form.category}
                    onChange={(e) => setForm({ ...form, category: e.target.value as WorkCategory })}
                    className="w-full px-3.5 py-2 rounded-lg bg-[#081426] border border-white/12 text-white focus:outline-none focus:border-[#D4AF57]"
                  >
                    {Object.entries(WORK_CATEGORY_LABELS).map(([k, v]) => (
                      <option key={k} value={k}>
                        {v[lang]}
                      </option>
                    ))}
                  </select>
                </div>
                <div>
                  <label className="block text-xs text-[#9BB0C9] mb-1">{pick(lang, 'Square Feet *', 'वर्ग फुट *')}</label>
                  <input
                    type="number"
                    required
                    min="1"
                    step="0.01"
                    value={form.sqft}
                    onChange={(e) => setForm({ ...form, sqft: e.target.value })}
                    className="w-full px-3.5 py-2 rounded-lg bg-[#081426] border border-white/12 text-white font-mono focus:outline-none focus:border-[#D4AF57]"
                  />
                </div>
                <div>
                  <label className="block text-xs text-[#9BB0C9] mb-1">{pick(lang, 'Rate / Sq.ft (₹) *', 'दर / वर्ग फुट (₹) *')}</label>
                  <input
                    type="number"
                    required
                    min="0.1"
                    step="0.01"
                    value={form.ratePerSqft}
                    onChange={(e) => setForm({ ...form, ratePerSqft: e.target.value })}
                    className="w-full px-3.5 py-2 rounded-lg bg-[#081426] border border-white/12 text-white font-mono focus:outline-none focus:border-[#D4AF57]"
                  />
                </div>
                <div className="sm:col-span-2 flex items-center justify-between px-4 py-2.5 rounded-lg bg-[#081426] border border-[#D4AF57]/30">
                  <span className="text-xs text-[#9BB0C9]">{pick(lang, 'Calculated Amount (Sq.ft × Rate)', 'कुल राशि')}</span>
                  <span className="font-mono tabular-nums text-base font-semibold text-[#D4AF57]">
                    {formatINR(previewAmount, true)}
                  </span>
                </div>
                <div>
                  <label className="block text-xs text-[#9BB0C9] mb-1">{pick(lang, 'Status', 'स्थिति')}</label>
                  <select
                    value={form.status}
                    onChange={(e) => setForm({ ...form, status: e.target.value as WorkStatus })}
                    className="w-full px-3.5 py-2 rounded-lg bg-[#081426] border border-white/12 text-white focus:outline-none focus:border-[#D4AF57]"
                  >
                    <option value="pending">Pending</option>
                    <option value="in_progress">In Progress</option>
                    <option value="completed">Completed</option>
                  </select>
                </div>
                <div>
                  <label className="block text-xs text-[#9BB0C9] mb-1">{pick(lang, 'Completion Date', 'पूर्ण तिथि')}</label>
                  <input
                    type="date"
                    value={form.completionDate}
                    onChange={(e) => setForm({ ...form, completionDate: e.target.value })}
                    className="w-full px-3.5 py-2 rounded-lg bg-[#081426] border border-white/12 text-white font-mono focus:outline-none focus:border-[#D4AF57]"
                  />
                </div>
                <div className="sm:col-span-2">
                  <label className="block text-xs text-[#9BB0C9] mb-2">
                    {pick(lang, 'Assign Team Workers (multi-select)', 'टीम वर्कर चुनें')}
                  </label>
                  <div className="flex flex-wrap gap-1.5 max-h-32 overflow-y-auto p-2 bg-[#081426] border border-white/10 rounded-lg">
                    {siteWorkers.map((w) => {
                      const active = form.workerIds.includes(w.id);
                      return (
                        <button
                          key={w.id}
                          type="button"
                          onClick={() => toggleWorkerSelection(w.id)}
                          className={`px-2.5 py-1 rounded text-xs cursor-pointer transition-colors ${
                            active
                              ? 'bg-[#D4AF57] text-[#081426] font-semibold'
                              : 'bg-[#11243B] text-[#9BB0C9] hover:text-white'
                          }`}
                        >
                          {w.fullName}
                        </button>
                      );
                    })}
                  </div>
                </div>
              </div>
              <div className="flex justify-end gap-3 pt-2">
                <button
                  type="button"
                  onClick={() => setFormOpen(false)}
                  className="px-4 py-2 rounded-lg border border-white/12 text-[#9BB0C9] hover:text-white cursor-pointer"
                >
                  {pick(lang, 'Cancel', 'रद्द करें')}
                </button>
                <button
                  type="submit"
                  disabled={saving}
                  className="px-5 py-2 rounded-lg bg-[#D4AF57] hover:bg-[#E2C26B] text-[#081426] font-semibold cursor-pointer"
                >
                  {saving ? pick(lang, 'Saving...', 'सेव हो रहा...') : pick(lang, 'Save Work Entry', 'सेव करें')}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      <ConfirmModal
        open={Boolean(deleteTarget)}
        lang={lang}
        tone="danger"
        busy={saving}
        title={pick(lang, 'Delete Painting Work Entry?', 'कार्य एंट्री हटाएं?')}
        fields={
          deleteTarget
            ? [
                { label: 'Flat', value: `${deleteTarget.tower} · ${deleteTarget.flatNumber}` },
                { label: 'Category', value: WORK_CATEGORY_LABELS[deleteTarget.category].en },
                { label: 'Amount', value: formatINR(deleteTarget.totalAmount) },
              ]
            : []
        }
        confirmLabel={pick(lang, 'Delete', 'हटाएं')}
        onCancel={() => setDeleteTarget(null)}
        onConfirm={() => void executeDelete()}
      />
    </div>
  );
};
