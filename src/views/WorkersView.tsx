import React, { useMemo, useState } from 'react';
import {
  ArrowRightLeft,
  Download,
  Edit3,
  Plus,
  Search,
  Trash2,
  UserCheck,
  UserX,
  X,
} from 'lucide-react';
import { ConfirmModal } from '../components/ConfirmModal';
import { apiRequest } from '../lib/api';
import { exportSalarySlipPDF } from '../lib/exportDocs';
import {
  computeWorkerKhata,
  formatINR,
  formatShortDate,
  getTodayIST,
} from '../shared/finance';
import { PAYMENT_MODE_LABELS, TX_TYPE_LABELS, pick } from '../shared/i18n';
import type {
  AttendanceRecord,
  Company,
  Language,
  Site,
  Worker,
  WorkerAssignment,
  WorkerTransaction,
} from '../shared/types';

interface WorkersViewProps {
  lang: Language;
  token: string | null;
  company: Company;
  sites: Site[];
  workers: Worker[];
  assignments: WorkerAssignment[];
  attendance: AttendanceRecord[];
  transactions: WorkerTransaction[];
  canManageWorkers: boolean;
  canDelete: boolean;
  onRequireAuth: (reason: string) => void;
  onRefreshState: () => Promise<void>;
  onToast: (msg: string, tone?: 'success' | 'error' | 'info') => void;
}

export const WorkersView: React.FC<WorkersViewProps> = ({
  lang,
  token,
  company,
  sites,
  workers,
  assignments,
  attendance,
  transactions,
  canManageWorkers,
  canDelete,
  onRequireAuth,
  onRefreshState,
  onToast,
}) => {
  const [query, setQuery] = useState('');
  const [siteFilter, setSiteFilter] = useState('ALL');
  const [statusFilter, setStatusFilter] = useState<'all' | 'active' | 'inactive'>('active');
  const [selectedWorker, setSelectedWorker] = useState<Worker | null>(null);
  const [formOpen, setFormOpen] = useState(false);
  const [editing, setEditing] = useState<Worker | null>(null);
  const [transferWorker, setTransferWorker] = useState<Worker | null>(null);
  const [deleteTarget, setDeleteTarget] = useState<Worker | null>(null);
  const [saving, setSaving] = useState(false);

  const siteMap = useMemo(() => new Map(sites.map((s) => [s.id, s.name])), [sites]);

  const [form, setForm] = useState({
    fullName: '',
    fatherName: '',
    mobile: '',
    altMobile: '',
    address: '',
    dailyWage: '750',
    joiningDate: getTodayIST(),
    assignedSiteId: sites[0]?.id ?? '',
    hasBankAccount: false,
    bankDetails: '',
    upiId: '',
    photoUrl: '',
    notes: '',
  });

  const [transferForm, setTransferForm] = useState({
    toSiteId: '',
    effectiveDate: getTodayIST(),
    newDailyWage: '',
    reason: '',
  });

  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase();
    return workers.filter((w) => {
      if (statusFilter !== 'all' && w.status !== statusFilter) return false;
      if (siteFilter !== 'ALL' && w.assignedSiteId !== siteFilter) return false;
      if (
        q &&
        !w.fullName.toLowerCase().includes(q) &&
        !w.mobile.includes(q) &&
        !w.workerCode.toLowerCase().includes(q)
      ) {
        return false;
      }
      return true;
    });
  }, [workers, query, siteFilter, statusFilter]);

  function openAdd() {
    if (!token) {
      onRequireAuth(pick(lang, 'Sign in to register a new worker.', 'नया वर्कर जोड़ने के लिए लॉगिन करें।'));
      return;
    }
    if (sites.length === 0) {
      onToast(pick(lang, 'Please add a project/site first.', 'कृपया पहले कम से कम एक साइट जोड़ें।'), 'error');
      return;
    }
    setEditing(null);
    setForm({
      fullName: '',
      fatherName: '',
      mobile: '',
      altMobile: '',
      address: '',
      dailyWage: '750',
      joiningDate: getTodayIST(),
      assignedSiteId: sites[0]?.id ?? '',
      hasBankAccount: false,
      bankDetails: '',
      upiId: '',
      photoUrl: '',
      notes: '',
    });
    setFormOpen(true);
  }

  function openEdit(w: Worker) {
    if (!token) {
      onRequireAuth(pick(lang, 'Sign in to edit worker details.', 'वर्कर विवरण बदलने के लिए लॉगिन करें।'));
      return;
    }
    setEditing(w);
    setForm({
      fullName: w.fullName,
      fatherName: w.fatherName,
      mobile: w.mobile,
      altMobile: w.altMobile ?? '',
      address: w.address,
      dailyWage: String(w.dailyWage),
      joiningDate: w.joiningDate,
      assignedSiteId: w.assignedSiteId,
      hasBankAccount: w.hasBankAccount,
      bankDetails: w.bankDetails ?? '',
      upiId: w.upiId ?? '',
      photoUrl: w.photoUrl ?? '',
      notes: w.notes ?? '',
    });
    setFormOpen(true);
  }

  function openTransfer(w: Worker) {
    if (!token) {
      onRequireAuth(pick(lang, 'Sign in to transfer a worker between sites.', 'वर्कर ट्रांसफर करने के लिए लॉगिन करें।'));
      return;
    }
    const other = sites.find((s) => s.id !== w.assignedSiteId);
    setTransferWorker(w);
    setTransferForm({
      toSiteId: other?.id ?? '',
      effectiveDate: getTodayIST(),
      newDailyWage: String(w.dailyWage),
      reason: '',
    });
  }

  function handlePhotoFile(e: React.ChangeEvent<HTMLInputElement>) {
    const file = e.target.files?.[0];
    if (!file) return;
    if (!['image/png', 'image/jpeg', 'image/webp'].includes(file.type)) {
      onToast('Only PNG, JPEG, or WebP photos allowed.', 'error');
      return;
    }
    if (file.size > 1_500_000) {
      onToast('Photo must be smaller than 1.5 MB.', 'error');
      return;
    }
    const reader = new FileReader();
    reader.onload = () => setForm((prev) => ({ ...prev, photoUrl: String(reader.result ?? '') }));
    reader.readAsDataURL(file);
  }

  async function submitWorker(e: React.FormEvent) {
    e.preventDefault();
    setSaving(true);
    try {
      const payload = {
        ...form,
        dailyWage: Number(form.dailyWage),
      };
      if (editing) {
        await apiRequest(`/api/erp/workers/${editing.id}`, {
          method: 'PUT',
          token,
          body: payload,
        });
        onToast(pick(lang, 'Worker profile updated.', 'वर्कर प्रोफ़ाइल अपडेट हुई।'), 'success');
      } else {
        await apiRequest('/api/erp/workers', {
          method: 'POST',
          token,
          body: payload,
        });
        onToast(pick(lang, 'Worker added with auto-generated ID.', 'नया वर्कर जोड़ा गया।'), 'success');
      }
      setFormOpen(false);
      await onRefreshState();
    } catch (err: unknown) {
      onToast(err instanceof Error ? err.message : 'Save failed', 'error');
    } finally {
      setSaving(false);
    }
  }

  async function toggleStatus(w: Worker) {
    if (!token) {
      onRequireAuth(pick(lang, 'Sign in to change worker status.', 'वर्कर स्थिति बदलने के लिए लॉगिन करें।'));
      return;
    }
    const next = w.status === 'active' ? 'inactive' : 'active';
    try {
      await apiRequest(`/api/erp/workers/${w.id}`, {
        method: 'PUT',
        token,
        body: { status: next },
      });
      onToast(
        next === 'active'
          ? pick(lang, `${w.fullName} reactivated.`, `${w.fullName} सक्रिय किया गया।`)
          : pick(lang, `${w.fullName} deactivated (history preserved).`, `${w.fullName} निष्क्रिय किया गया (रिकॉर्ड सुरक्षित)।`),
        'info'
      );
      if (selectedWorker?.id === w.id) setSelectedWorker({ ...w, status: next });
      await onRefreshState();
    } catch (err: unknown) {
      onToast(err instanceof Error ? err.message : 'Update failed', 'error');
    }
  }

  function requestDelete(w: Worker) {
    if (!token) {
      onRequireAuth(pick(lang, 'Sign in as Owner to delete a worker.', 'वर्कर हटाने के लिए Owner लॉगिन करें।'));
      return;
    }
    setDeleteTarget(w);
  }

  async function confirmDeleteWorker() {
    if (!deleteTarget) return;
    setSaving(true);
    try {
      await apiRequest(`/api/erp/workers/${deleteTarget.id}`, {
        method: 'DELETE',
        token,
      });
      if (selectedWorker?.id === deleteTarget.id) {
        setSelectedWorker(null);
      }
      onToast(
        pick(lang, `Deleted ${deleteTarget.fullName}.`, `${deleteTarget.fullName} को हटाया गया।`),
        'info'
      );
      setDeleteTarget(null);
      await onRefreshState();
    } catch (err: unknown) {
      onToast(err instanceof Error ? err.message : 'Delete failed', 'error');
    } finally {
      setSaving(false);
    }
  }

  async function submitTransfer(e: React.FormEvent) {
    e.preventDefault();
    if (!transferWorker || !transferForm.toSiteId) return;
    setSaving(true);
    try {
      await apiRequest(`/api/erp/workers/${transferWorker.id}/transfer`, {
        method: 'POST',
        token,
        body: {
          toSiteId: transferForm.toSiteId,
          effectiveDate: transferForm.effectiveDate,
          newDailyWage: Number(transferForm.newDailyWage) || transferWorker.dailyWage,
          reason: transferForm.reason || 'Site transfer',
        },
      });
      onToast(
        pick(
          lang,
          `${transferWorker.fullName} transferred. Prior site history & wages preserved.`,
          `${transferWorker.fullName} ट्रांसफर हो गए। पुराना खाता सुरक्षित है।`
        ),
        'success'
      );
      setTransferWorker(null);
      setSelectedWorker(null);
      await onRefreshState();
    } catch (err: unknown) {
      onToast(err instanceof Error ? err.message : 'Transfer failed', 'error');
    } finally {
      setSaving(false);
    }
  }

  const activeWorkerDetail = selectedWorker
    ? workers.find((w) => w.id === selectedWorker.id) ?? selectedWorker
    : null;

  const detailKhata = activeWorkerDetail
    ? computeWorkerKhata({
        worker: activeWorkerDetail,
        sites,
        attendance,
        transactions,
      })
    : null;

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div>
          <h1 className="font-display text-2xl font-semibold text-white">
            {pick(lang, 'Worker Directory', 'वर्कर डेटाबेस')}
          </h1>
          <p className="text-sm text-[#9BB0C9] mt-0.5">
            {pick(
              lang,
              'Auto-generated worker IDs, cash/UPI profiles without bank accounts, and site transfer history.',
              'ऑटो वर्कर आईडी, बिना बैंक खाते वाले वर्कर का सपोर्ट और साइट ट्रांसफर इतिहास।'
            )}
          </p>
        </div>
        {canManageWorkers && (
          <button
            type="button"
            onClick={openAdd}
            className="px-4 py-2.5 rounded-lg bg-[#D4AF57] hover:bg-[#E2C26B] text-[#081426] font-semibold text-sm inline-flex items-center gap-1.5 cursor-pointer whitespace-nowrap"
          >
            <Plus className="w-4 h-4" />
            {pick(lang, 'Add Worker', 'नया वर्कर')}
          </button>
        )}
      </div>

      {/* Search & Filters */}
      <div className="flex flex-col md:flex-row md:items-center gap-3">
        <div className="relative flex-1">
          <Search className="w-4 h-4 text-[#6C839E] absolute left-3.5 top-1/2 -translate-y-1/2" />
          <input
            type="text"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder={pick(lang, 'Search by name, mobile, or ID (e.g. Raju, SDW-001)…', 'नाम, मोबाइल या आईडी से खोजें…')}
            className="w-full pl-10 pr-4 py-2.5 rounded-lg bg-[#11243B] border border-white/[0.08] text-sm text-white placeholder:text-[#6C839E] focus:outline-none focus:border-[#D4AF57]"
          />
        </div>
        <select
          value={siteFilter}
          onChange={(e) => setSiteFilter(e.target.value)}
          className="px-3.5 py-2.5 rounded-lg bg-[#11243B] border border-white/[0.08] text-xs text-white focus:outline-none focus:border-[#D4AF57]"
        >
          <option value="ALL">{pick(lang, 'All Sites', 'सभी साइट्स')}</option>
          {sites.map((s) => (
            <option key={s.id} value={s.id}>
              {s.name}
            </option>
          ))}
        </select>
        <div className="flex items-center gap-1 p-1 bg-[#11243B] border border-white/[0.08] rounded-lg w-fit">
          {(['active', 'inactive', 'all'] as const).map((st) => (
            <button
              key={st}
              type="button"
              onClick={() => setStatusFilter(st)}
              className={`px-3 py-1.5 rounded-md text-xs font-medium cursor-pointer whitespace-nowrap ${
                statusFilter === st ? 'bg-[#D4AF57] text-[#081426]' : 'text-[#9BB0C9] hover:text-white'
              }`}
            >
              {st === 'active'
                ? pick(lang, 'Active', 'सक्रिय')
                : st === 'inactive'
                  ? pick(lang, 'Inactive', 'निष्क्रिय')
                  : pick(lang, 'All', 'सभी')}
            </button>
          ))}
        </div>
      </div>

      {/* Table */}
      <div className="bg-[#11243B] border border-white/[0.08] rounded-xl overflow-x-auto">
        <table className="w-full text-sm text-left">
          <thead className="bg-[#0C1C33] text-xs text-[#9BB0C9] border-b border-white/[0.08]">
            <tr>
              <th className="py-3.5 px-4">ID</th>
              <th className="py-3.5 px-4">{pick(lang, 'Worker', 'वर्कर')}</th>
              <th className="py-3.5 px-4">{pick(lang, 'Assigned Site', 'साइट')}</th>
              <th className="py-3.5 px-4">{pick(lang, 'Mobile', 'मोबाइल')}</th>
              <th className="py-3.5 px-4 text-right">{pick(lang, 'Daily Wage', 'मजदूरी')}</th>
              <th className="py-3.5 px-4 text-right">{pick(lang, 'Net Balance', 'बाकी खाता')}</th>
              <th className="py-3.5 px-4">{pick(lang, 'Bank / Payout', 'भुगतान')}</th>
              <th className="py-3.5 px-4 text-right">{pick(lang, 'Actions', 'कार्य')}</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-white/[0.06]">
            {filtered.length === 0 ? (
              <tr>
                <td colSpan={8} className="py-10 text-center text-[#9BB0C9]">
                  {pick(lang, 'No workers match your filters.', 'कोई वर्कर नहीं मिला।')}
                </td>
              </tr>
            ) : (
              filtered.map((w) => {
                const k = computeWorkerKhata({ worker: w, sites, attendance, transactions });
                return (
                  <tr
                    key={w.id}
                    onClick={() => setSelectedWorker(w)}
                    className="hover:bg-white/[0.03] transition-colors cursor-pointer"
                  >
                    <td className="py-3 px-4 font-mono text-xs text-[#D4AF57] whitespace-nowrap">
                      {w.workerCode}
                    </td>
                    <td className="py-3 px-4">
                      <p className="font-medium text-white">{w.fullName}</p>
                      <p className="text-xs text-[#6C839E]">
                        S/o {w.fatherName || '—'} ·{' '}
                        <span className={w.status === 'active' ? 'text-emerald-400' : 'text-[#6C839E]'}>
                          {w.status === 'active' ? 'Active' : 'Inactive'}
                        </span>
                      </p>
                    </td>
                    <td className="py-3 px-4 text-xs text-[#9BB0C9]">
                      {siteMap.get(w.assignedSiteId) ?? '—'}
                    </td>
                    <td className="py-3 px-4 font-mono text-xs text-[#9BB0C9] whitespace-nowrap">
                      {w.mobile}
                    </td>
                    <td className="py-3 px-4 font-mono tabular-nums text-right text-white whitespace-nowrap">
                      {formatINR(w.dailyWage)}
                    </td>
                    <td
                      className={`py-3 px-4 font-mono tabular-nums text-right font-medium whitespace-nowrap ${
                        k.remainingBalance < 0 ? 'text-red-400' : 'text-[#D4AF57]'
                      }`}
                    >
                      {formatINR(k.remainingBalance)}
                    </td>
                    <td className="py-3 px-4 text-xs text-[#9BB0C9] whitespace-nowrap">
                      {w.hasBankAccount
                        ? pick(lang, 'Bank A/C', 'बैंक खाता')
                        : pick(lang, 'Cash / UPI only', 'केवल नकद / UPI')}
                    </td>
                    <td
                      className="py-3 px-4 text-right whitespace-nowrap"
                      onClick={(e) => e.stopPropagation()}
                    >
                      <div className="inline-flex items-center gap-1">
                        {canManageWorkers && (
                          <>
                            <button
                              type="button"
                              onClick={() => openEdit(w)}
                              title="Edit"
                              className="p-1.5 text-[#9BB0C9] hover:text-white rounded hover:bg-white/5 cursor-pointer"
                            >
                              <Edit3 className="w-3.5 h-3.5" />
                            </button>
                            <button
                              type="button"
                              onClick={() => openTransfer(w)}
                              title="Transfer site"
                              className="p-1.5 text-[#9BB0C9] hover:text-[#D4AF57] rounded hover:bg-white/5 cursor-pointer"
                            >
                              <ArrowRightLeft className="w-3.5 h-3.5" />
                            </button>
                            <button
                              type="button"
                              onClick={() => void toggleStatus(w)}
                              title={w.status === 'active' ? 'Deactivate' : 'Reactivate'}
                              className="p-1.5 text-[#9BB0C9] hover:text-amber-400 rounded hover:bg-white/5 cursor-pointer"
                            >
                              {w.status === 'active' ? (
                                <UserX className="w-3.5 h-3.5" />
                              ) : (
                                <UserCheck className="w-3.5 h-3.5" />
                              )}
                            </button>
                          </>
                        )}
                        {canDelete && (
                          <button
                            type="button"
                            onClick={() => requestDelete(w)}
                            title={pick(lang, 'Delete Worker', 'वर्कर हटाएं')}
                            className="p-1.5 text-[#9BB0C9] hover:text-red-400 rounded hover:bg-white/5 cursor-pointer"
                          >
                            <Trash2 className="w-3.5 h-3.5" />
                          </button>
                        )}
                      </div>
                    </td>
                  </tr>
                );
              })
            )}
          </tbody>
        </table>
      </div>

      {/* Worker History & Profile Drawer */}
      {activeWorkerDetail && detailKhata && (
        <div className="fixed inset-0 z-50 flex justify-end bg-[#050D1A]/75 backdrop-blur-xs">
          <div className="w-full max-w-xl bg-[#0C1C33] border-l border-white/10 h-full overflow-y-auto p-6 space-y-6">
            <div className="flex items-start justify-between gap-4">
              <div className="flex items-center gap-4">
                {activeWorkerDetail.photoUrl ? (
                  <img
                    src={activeWorkerDetail.photoUrl}
                    alt={activeWorkerDetail.fullName}
                    className="w-14 h-14 rounded-xl object-cover border border-[#D4AF57]/40"
                  />
                ) : (
                  <div className="w-14 h-14 rounded-xl bg-[#11243B] border border-[#D4AF57]/35 flex items-center justify-center font-display text-lg font-semibold text-[#D4AF57]">
                    {activeWorkerDetail.fullName
                      .split(' ')
                      .map((p) => p[0])
                      .join('')
                      .slice(0, 2)
                      .toUpperCase()}
                  </div>
                )}
                <div>
                  <p className="text-xs font-mono text-[#D4AF57]">
                    {activeWorkerDetail.workerCode} · {activeWorkerDetail.status.toUpperCase()}
                  </p>
                  <h2 className="font-display text-xl font-semibold text-white">
                    {activeWorkerDetail.fullName}
                  </h2>
                  <p className="text-xs text-[#9BB0C9]">
                    S/o {activeWorkerDetail.fatherName || '—'} · {activeWorkerDetail.mobile}
                    {activeWorkerDetail.altMobile ? ` / ${activeWorkerDetail.altMobile}` : ''}
                  </p>
                </div>
              </div>
              <button
                type="button"
                onClick={() => setSelectedWorker(null)}
                className="p-2 text-[#9BB0C9] hover:text-white cursor-pointer"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            <div className="flex flex-wrap items-center gap-2">
              <button
                type="button"
                onClick={() =>
                  exportSalarySlipPDF({
                    company,
                    worker: activeWorkerDetail,
                    khata: detailKhata,
                    transactions: transactions.filter((t) => t.workerId === activeWorkerDetail.id),
                    periodLabel: 'All Time Statement',
                  })
                }
                className="px-3.5 py-2 rounded-lg bg-[#D4AF57] hover:bg-[#E2C26B] text-[#081426] font-semibold text-xs inline-flex items-center gap-1.5 cursor-pointer"
              >
                <Download className="w-3.5 h-3.5" />
                {pick(lang, 'Salary Slip PDF', 'सैलरी स्लिप PDF')}
              </button>
              {canManageWorkers && (
                <>
                  <button
                    type="button"
                    onClick={() => openTransfer(activeWorkerDetail)}
                    className="px-3.5 py-2 rounded-lg border border-white/15 text-xs text-white hover:bg-white/5 inline-flex items-center gap-1.5 cursor-pointer"
                  >
                    <ArrowRightLeft className="w-3.5 h-3.5" />
                    {pick(lang, 'Transfer Site', 'साइट ट्रांसफर')}
                  </button>
                  <button
                    type="button"
                    onClick={() => openEdit(activeWorkerDetail)}
                    className="px-3.5 py-2 rounded-lg border border-white/15 text-xs text-[#9BB0C9] hover:text-white cursor-pointer"
                  >
                    {pick(lang, 'Edit Profile', 'प्रोफ़ाइल बदलें')}
                  </button>
                </>
              )}
              {canDelete && (
                <button
                  type="button"
                  onClick={() => requestDelete(activeWorkerDetail)}
                  className="px-3.5 py-2 rounded-lg border border-red-500/35 text-xs text-red-300 hover:bg-red-500/10 inline-flex items-center gap-1.5 cursor-pointer"
                >
                  <Trash2 className="w-3.5 h-3.5" />
                  {pick(lang, 'Delete', 'हटाएं')}
                </button>
              )}
            </div>

            {/* Profile Summary */}
            <dl className="divide-y divide-white/[0.07] border-y border-white/[0.08] text-xs">
              <div className="py-2.5 flex justify-between gap-4">
                <dt className="text-[#9BB0C9]">{pick(lang, 'Current Site', 'वर्तमान साइट')}</dt>
                <dd className="text-white font-medium">{detailKhata.siteName}</dd>
              </div>
              <div className="py-2.5 flex justify-between gap-4">
                <dt className="text-[#9BB0C9]">{pick(lang, 'Daily Wage / Joining', 'मजदूरी / जॉइनिंग')}</dt>
                <dd className="text-white font-mono">
                  {formatINR(activeWorkerDetail.dailyWage)} · {formatShortDate(activeWorkerDetail.joiningDate)}
                </dd>
              </div>
              <div className="py-2.5 flex justify-between gap-4">
                <dt className="text-[#9BB0C9]">{pick(lang, 'Address', 'पता')}</dt>
                <dd className="text-white text-right">{activeWorkerDetail.address || '—'}</dd>
              </div>
              <div className="py-2.5 flex justify-between gap-4">
                <dt className="text-[#9BB0C9]">{pick(lang, 'Bank Account', 'बैंक खाता')}</dt>
                <dd className="text-white text-right">
                  {activeWorkerDetail.hasBankAccount
                    ? activeWorkerDetail.bankDetails || 'Yes'
                    : pick(lang, 'No Bank Account (Cash / UPI supported)', 'बैंक खाता नहीं (नकद / UPI)')}
                </dd>
              </div>
              {activeWorkerDetail.upiId && (
                <div className="py-2.5 flex justify-between gap-4">
                  <dt className="text-[#9BB0C9]">UPI ID</dt>
                  <dd className="text-[#D4AF57] font-mono">{activeWorkerDetail.upiId}</dd>
                </div>
              )}
            </dl>

            {/* All-Time Khata Summary */}
            <div>
              <h3 className="font-display text-sm font-semibold text-white mb-3">
                {pick(lang, 'Lifetime Account Summary', 'कुल खाता सारांश')}
              </h3>
              <div className="grid grid-cols-2 sm:grid-cols-3 gap-3 bg-[#11243B] border border-white/[0.08] rounded-xl p-4 text-xs">
                <div>
                  <p className="text-[#9BB0C9]">{pick(lang, 'Attendance', 'हाजिरी')}</p>
                  <p className="font-mono tabular-nums text-white font-semibold mt-1">
                    {detailKhata.totalAttendanceDays}d ({detailKhata.presentDays}P/{detailKhata.halfDays}H/{detailKhata.absentDays}A)
                  </p>
                </div>
                <div>
                  <p className="text-[#9BB0C9]">{pick(lang, 'Total Earned', 'कुल कमाई')}</p>
                  <p className="font-mono tabular-nums text-emerald-400 font-semibold mt-1">
                    {formatINR(detailKhata.totalEarned)}
                  </p>
                </div>
                <div>
                  <p className="text-[#9BB0C9]">{pick(lang, 'Advances', 'एडवांस')}</p>
                  <p className="font-mono tabular-nums text-amber-400 font-semibold mt-1">
                    {formatINR(detailKhata.totalAdvance)}
                  </p>
                </div>
                <div>
                  <p className="text-[#9BB0C9]">{pick(lang, 'Salary Paid', 'पेमेंट')}</p>
                  <p className="font-mono tabular-nums text-white font-semibold mt-1">
                    {formatINR(detailKhata.totalPaid)}
                  </p>
                </div>
                <div>
                  <p className="text-[#9BB0C9]">{pick(lang, 'Deductions', 'कटौती')}</p>
                  <p className="font-mono tabular-nums text-red-400 font-semibold mt-1">
                    {formatINR(detailKhata.deductions)}
                  </p>
                </div>
                <div>
                  <p className="text-[#9BB0C9]">{pick(lang, 'Net Balance', 'बाकी बैलेंस')}</p>
                  <p className="font-mono tabular-nums text-[#D4AF57] font-semibold mt-1">
                    {formatINR(detailKhata.remainingBalance)}
                  </p>
                </div>
              </div>
            </div>

            {/* Site-wise Historical Breakdown (preserves multi-site transfers) */}
            {detailKhata.siteBreakdown.length > 0 && (
              <div>
                <h3 className="font-display text-sm font-semibold text-white mb-2">
                  {pick(lang, 'Site-wise Historical Earnings', 'साइट-वार पुराना रिकॉर्ड')}
                </h3>
                <div className="divide-y divide-white/[0.06] border-y border-white/[0.08] text-xs">
                  {detailKhata.siteBreakdown.map((b) => (
                    <div key={b.siteId} className="py-2.5 flex items-center justify-between gap-4">
                      <div>
                        <p className="text-white font-medium">{b.siteName}</p>
                        <p className="text-[#6C839E]">
                          {b.totalDays} days ({b.presentDays}P · {b.halfDays}H · {b.absentDays}A)
                        </p>
                      </div>
                      <div className="text-right font-mono tabular-nums">
                        <p className="text-emerald-400">+{formatINR(b.earned)}</p>
                        <p className="text-[#9BB0C9]">
                          Adv {formatINR(b.advances)} · Paid {formatINR(b.paid)}
                        </p>
                      </div>
                    </div>
                  ))}
                </div>
              </div>
            )}

            {/* Transfer / Assignment History */}
            <div>
              <h3 className="font-display text-sm font-semibold text-white mb-2">
                {pick(lang, 'Site Assignment History', 'साइट असाइनमेंट इतिहास')}
              </h3>
              <div className="divide-y divide-white/[0.06] border-y border-white/[0.08] text-xs">
                {assignments
                  .filter((a) => a.workerId === activeWorkerDetail.id)
                  .map((a) => (
                    <div key={a.id} className="py-2.5 space-y-0.5">
                      <div className="flex justify-between">
                        <span className="text-white font-medium">{siteMap.get(a.siteId) ?? a.siteId}</span>
                        <span className="font-mono text-[#D4AF57]">{formatINR(a.dailyWageAtAssignment)}/day</span>
                      </div>
                      <p className="text-[#9BB0C9]">
                        {formatShortDate(a.startDate)} → {a.endDate ? formatShortDate(a.endDate) : 'Present'}
                        {a.reason ? ` · ${a.reason}` : ''}
                      </p>
                    </div>
                  ))}
              </div>
            </div>

            {/* Recent Transactions */}
            <div>
              <h3 className="font-display text-sm font-semibold text-white mb-2">
                {pick(lang, 'Ledger Transactions', 'खाता लेन-देन')}
              </h3>
              <div className="divide-y divide-white/[0.06] border-y border-white/[0.08] text-xs">
                {transactions.filter((t) => t.workerId === activeWorkerDetail.id).length === 0 ? (
                  <p className="py-4 text-[#6C839E]">{pick(lang, 'No transactions recorded.', 'कोई लेन-देन नहीं।')}</p>
                ) : (
                  transactions
                    .filter((t) => t.workerId === activeWorkerDetail.id)
                    .map((t) => (
                      <div key={t.id} className="py-2.5 flex items-center justify-between gap-3">
                        <div>
                          <p className="text-white">
                            {TX_TYPE_LABELS[t.type][lang]} · {PAYMENT_MODE_LABELS[t.paymentMode].en}
                          </p>
                          <p className="text-[#6C839E]">
                            {t.receiptNo} · {formatShortDate(t.date)}
                            {t.remarks ? ` · ${t.remarks}` : ''}
                          </p>
                        </div>
                        <span className="font-mono tabular-nums text-white font-semibold">
                          {formatINR(t.amount)}
                        </span>
                      </div>
                    ))
                )}
              </div>
            </div>
          </div>
        </div>
      )}

      {/* Add / Edit Worker Modal */}
      {formOpen && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-[#050D1A]/80 backdrop-blur-sm p-4">
          <div className="w-full max-w-xl bg-[#11243B] border border-white/12 rounded-xl p-6 max-h-[90vh] overflow-y-auto">
            <div className="flex items-center justify-between mb-5">
              <h3 className="font-display text-lg font-semibold text-white">
                {editing ? pick(lang, `Edit ${editing.fullName}`, `${editing.fullName} बदलें`) : pick(lang, 'Add New Worker', 'नया वर्कर जोड़ें')}
              </h3>
              <button type="button" onClick={() => setFormOpen(false)} className="p-1.5 text-[#9BB0C9] hover:text-white cursor-pointer">
                <X className="w-4 h-4" />
              </button>
            </div>
            <form onSubmit={submitWorker} className="space-y-4 text-sm">
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                <div>
                  <label className="block text-xs text-[#9BB0C9] mb-1">{pick(lang, 'Full Name *', 'पूरा नाम *')}</label>
                  <input
                    required
                    value={form.fullName}
                    onChange={(e) => setForm({ ...form, fullName: e.target.value })}
                    className="w-full px-3.5 py-2 rounded-lg bg-[#081426] border border-white/12 text-white focus:outline-none focus:border-[#D4AF57]"
                  />
                </div>
                <div>
                  <label className="block text-xs text-[#9BB0C9] mb-1">{pick(lang, "Father's Name", 'पिता का नाम')}</label>
                  <input
                    value={form.fatherName}
                    onChange={(e) => setForm({ ...form, fatherName: e.target.value })}
                    className="w-full px-3.5 py-2 rounded-lg bg-[#081426] border border-white/12 text-white focus:outline-none focus:border-[#D4AF57]"
                  />
                </div>
                <div>
                  <label className="block text-xs text-[#9BB0C9] mb-1">{pick(lang, 'Mobile Number', 'मोबाइल नंबर')}</label>
                  <input
                    value={form.mobile}
                    onChange={(e) => setForm({ ...form, mobile: e.target.value })}
                    className="w-full px-3.5 py-2 rounded-lg bg-[#081426] border border-white/12 text-white font-mono focus:outline-none focus:border-[#D4AF57]"
                  />
                </div>
                <div>
                  <label className="block text-xs text-[#9BB0C9] mb-1">{pick(lang, 'Alternative Number', 'वैकल्पिक नंबर')}</label>
                  <input
                    value={form.altMobile}
                    onChange={(e) => setForm({ ...form, altMobile: e.target.value })}
                    className="w-full px-3.5 py-2 rounded-lg bg-[#081426] border border-white/12 text-white font-mono focus:outline-none focus:border-[#D4AF57]"
                  />
                </div>
                <div>
                  <label className="block text-xs text-[#9BB0C9] mb-1">{pick(lang, 'Daily Wage (₹) *', 'दैनिक मजदूरी (₹) *')}</label>
                  <input
                    type="number"
                    required
                    min="1"
                    value={form.dailyWage}
                    onChange={(e) => setForm({ ...form, dailyWage: e.target.value })}
                    className="w-full px-3.5 py-2 rounded-lg bg-[#081426] border border-white/12 text-white font-mono focus:outline-none focus:border-[#D4AF57]"
                  />
                  <div className="flex flex-wrap gap-1.5 mt-2">
                    {[500, 600, 700, 750, 800].map((wage) => {
                      const active = Number(form.dailyWage) === wage;
                      return (
                        <button
                          key={wage}
                          type="button"
                          onClick={() => setForm({ ...form, dailyWage: String(wage) })}
                          className={`px-2.5 py-1 rounded text-[11px] font-mono tabular-nums border cursor-pointer transition-colors ${
                            active
                              ? 'bg-[#D4AF57] text-[#081426] border-[#D4AF57] font-semibold'
                              : 'bg-[#081426] text-[#9BB0C9] border-white/12 hover:text-white hover:border-[#D4AF57]/50'
                          }`}
                        >
                          ₹{wage}
                        </button>
                      );
                    })}
                  </div>
                </div>
                <div>
                  <label className="block text-xs text-[#9BB0C9] mb-1">{pick(lang, 'Joining Date *', 'जॉइनिंग तिथि *')}</label>
                  <input
                    type="date"
                    required
                    value={form.joiningDate}
                    onChange={(e) => setForm({ ...form, joiningDate: e.target.value })}
                    className="w-full px-3.5 py-2 rounded-lg bg-[#081426] border border-white/12 text-white font-mono focus:outline-none focus:border-[#D4AF57]"
                  />
                </div>
                <div className="sm:col-span-2">
                  <label className="block text-xs text-[#9BB0C9] mb-1">{pick(lang, 'Assigned Site *', 'साइट *')}</label>
                  <select
                    required
                    value={form.assignedSiteId}
                    onChange={(e) => setForm({ ...form, assignedSiteId: e.target.value })}
                    className="w-full px-3.5 py-2 rounded-lg bg-[#081426] border border-white/12 text-white focus:outline-none focus:border-[#D4AF57]"
                  >
                    {sites.map((s) => (
                      <option key={s.id} value={s.id}>
                        {s.name}
                      </option>
                    ))}
                  </select>
                </div>
                <div className="sm:col-span-2">
                  <label className="block text-xs text-[#9BB0C9] mb-1">{pick(lang, 'Address', 'पता')}</label>
                  <input
                    value={form.address}
                    onChange={(e) => setForm({ ...form, address: e.target.value })}
                    className="w-full px-3.5 py-2 rounded-lg bg-[#081426] border border-white/12 text-white focus:outline-none focus:border-[#D4AF57]"
                  />
                </div>
                <div className="sm:col-span-2 flex items-center gap-2.5">
                  <input
                    id="hasBank"
                    type="checkbox"
                    checked={form.hasBankAccount}
                    onChange={(e) => setForm({ ...form, hasBankAccount: e.target.checked })}
                    className="w-4 h-4 accent-[#D4AF57]"
                  />
                  <label htmlFor="hasBank" className="text-xs text-[#9BB0C9]">
                    {pick(
                      lang,
                      'Worker has a bank account (leave unchecked for Cash / UPI workers)',
                      'वर्कर का बैंक खाता है (नकद/UPI वर्कर के लिए खाली छोड़ें)'
                    )}
                  </label>
                </div>
                {form.hasBankAccount && (
                  <div className="sm:col-span-2">
                    <label className="block text-xs text-[#9BB0C9] mb-1">Bank Account / IFSC</label>
                    <input
                      value={form.bankDetails}
                      onChange={(e) => setForm({ ...form, bankDetails: e.target.value })}
                      placeholder="Bank name · A/C number · IFSC"
                      className="w-full px-3.5 py-2 rounded-lg bg-[#081426] border border-white/12 text-white focus:outline-none focus:border-[#D4AF57]"
                    />
                  </div>
                )}
                <div>
                  <label className="block text-xs text-[#9BB0C9] mb-1">UPI ID (Optional)</label>
                  <input
                    value={form.upiId}
                    onChange={(e) => setForm({ ...form, upiId: e.target.value })}
                    placeholder="name@ybl"
                    className="w-full px-3.5 py-2 rounded-lg bg-[#081426] border border-white/12 text-white font-mono focus:outline-none focus:border-[#D4AF57]"
                  />
                </div>
                <div>
                  <label className="block text-xs text-[#9BB0C9] mb-1">{pick(lang, 'Profile Photo (Optional)', 'फोटो (वैकल्पिक)')}</label>
                  <input
                    type="file"
                    accept="image/png,image/jpeg,image/webp"
                    onChange={handlePhotoFile}
                    className="w-full text-xs text-[#9BB0C9] file:mr-3 file:py-1.5 file:px-3 file:rounded-lg file:border-0 file:bg-[#081426] file:text-[#D4AF57]"
                  />
                </div>
              </div>

              <div className="flex justify-end gap-3 pt-3">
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
                  className="px-5 py-2 rounded-lg bg-[#D4AF57] hover:bg-[#E2C26B] text-[#081426] font-semibold cursor-pointer disabled:opacity-50"
                >
                  {saving ? pick(lang, 'Saving...', 'सेव हो रहा...') : pick(lang, 'Save Worker', 'वर्कर सेव करें')}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* Site Transfer Modal */}
      {transferWorker && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-[#050D1A]/80 backdrop-blur-sm p-4">
          <div className="w-full max-w-md bg-[#11243B] border border-white/12 rounded-xl p-6">
            <div className="flex items-center justify-between mb-4">
              <h3 className="font-display text-lg font-semibold text-white">
                {pick(lang, `Transfer ${transferWorker.fullName}`, `${transferWorker.fullName} ट्रांसफर करें`)}
              </h3>
              <button type="button" onClick={() => setTransferWorker(null)} className="p-1.5 text-[#9BB0C9] hover:text-white cursor-pointer">
                <X className="w-4 h-4" />
              </button>
            </div>
            <p className="text-xs text-[#9BB0C9] mb-4">
              {pick(
                lang,
                `Moving from ${siteMap.get(transferWorker.assignedSiteId)}. All past attendance and wage snapshots stay linked to the previous site.`,
                `${siteMap.get(transferWorker.assignedSiteId)} से ट्रांसफर। पुरानी हाजिरी व मजदूरी रिकॉर्ड सुरक्षित रहेंगे।`
              )}
            </p>
            <form onSubmit={submitTransfer} className="space-y-4 text-sm">
              <div>
                <label className="block text-xs text-[#9BB0C9] mb-1">{pick(lang, 'Destination Site *', 'नई साइट *')}</label>
                <select
                  required
                  value={transferForm.toSiteId}
                  onChange={(e) => setTransferForm({ ...transferForm, toSiteId: e.target.value })}
                  className="w-full px-3.5 py-2 rounded-lg bg-[#081426] border border-white/12 text-white focus:outline-none focus:border-[#D4AF57]"
                >
                  {sites
                    .filter((s) => s.id !== transferWorker.assignedSiteId)
                    .map((s) => (
                      <option key={s.id} value={s.id}>
                        {s.name}
                      </option>
                    ))}
                </select>
              </div>
              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="block text-xs text-[#9BB0C9] mb-1">{pick(lang, 'Effective Date', 'तारीख')}</label>
                  <input
                    type="date"
                    required
                    value={transferForm.effectiveDate}
                    onChange={(e) => setTransferForm({ ...transferForm, effectiveDate: e.target.value })}
                    className="w-full px-3 py-2 rounded-lg bg-[#081426] border border-white/12 text-white font-mono focus:outline-none focus:border-[#D4AF57]"
                  />
                </div>
                <div>
                  <label className="block text-xs text-[#9BB0C9] mb-1">{pick(lang, 'Daily Wage (₹)', 'मजदूरी (₹)')}</label>
                  <input
                    type="number"
                    required
                    min="1"
                    value={transferForm.newDailyWage}
                    onChange={(e) => setTransferForm({ ...transferForm, newDailyWage: e.target.value })}
                    className="w-full px-3 py-2 rounded-lg bg-[#081426] border border-white/12 text-white font-mono focus:outline-none focus:border-[#D4AF57]"
                  />
                </div>
              </div>
              <div>
                <label className="block text-xs text-[#9BB0C9] mb-1">{pick(lang, 'Reason / Notes', 'कारण')}</label>
                <input
                  value={transferForm.reason}
                  onChange={(e) => setTransferForm({ ...transferForm, reason: e.target.value })}
                  placeholder="e.g. Second coat paint schedule"
                  className="w-full px-3.5 py-2 rounded-lg bg-[#081426] border border-white/12 text-white focus:outline-none focus:border-[#D4AF57]"
                />
              </div>
              <div className="flex justify-end gap-3 pt-2">
                <button
                  type="button"
                  onClick={() => setTransferWorker(null)}
                  className="px-4 py-2 rounded-lg border border-white/12 text-[#9BB0C9] hover:text-white cursor-pointer"
                >
                  {pick(lang, 'Cancel', 'रद्द करें')}
                </button>
                <button
                  type="submit"
                  disabled={saving}
                  className="px-5 py-2 rounded-lg bg-[#D4AF57] hover:bg-[#E2C26B] text-[#081426] font-semibold cursor-pointer"
                >
                  {saving ? pick(lang, 'Transferring...', 'ट्रांसफर...') : pick(lang, 'Confirm Transfer', 'ट्रांसफर करें')}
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
        title={pick(lang, 'Delete Worker Permanently', 'वर्कर को हमेशा के लिए हटाएं')}
        description={pick(
          lang,
          'This removes this worker along with their attendance and ledger transactions. If you want to keep history, use Deactivate instead.',
          'इससे वर्कर और उसकी हाज़िरी व खाता एंट्री हट जाएंगी। इतिहास सुरक्षित रखने के लिए Deactivate उपयोग करें।'
        )}
        fields={
          deleteTarget
            ? [
                { label: pick(lang, 'Worker Name', 'वर्कर नाम'), value: deleteTarget.fullName },
                { label: 'ID', value: deleteTarget.workerCode },
                { label: pick(lang, 'Site', 'साइट'), value: siteMap.get(deleteTarget.assignedSiteId) ?? '—' },
              ]
            : []
        }
        onCancel={() => setDeleteTarget(null)}
        onConfirm={() => void confirmDeleteWorker()}
      />
    </div>
  );
};
