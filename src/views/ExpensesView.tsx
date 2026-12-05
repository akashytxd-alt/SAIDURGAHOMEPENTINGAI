import React, { useMemo, useState } from 'react';
import { Download, Edit3, Image as ImageIcon, Plus, Trash2, X } from 'lucide-react';
import { ConfirmModal } from '../components/ConfirmModal';
import { apiRequest } from '../lib/api';
import { exportRowsToExcel, exportTableToPDF } from '../lib/exportDocs';
import {
  computeOperationalExpensesTotal,
  formatINR,
  formatShortDate,
  getTodayIST,
} from '../shared/finance';
import { EXPENSE_CATEGORY_LABELS, PAYMENT_MODE_LABELS, pick } from '../shared/i18n';
import type {
  Company,
  ExpenseCategory,
  ExpenseRecord,
  Language,
  PaymentMode,
  Site,
  Worker,
} from '../shared/types';

interface ExpensesViewProps {
  lang: Language;
  token: string | null;
  company: Company;
  sites: Site[];
  workers: Worker[];
  expenses: ExpenseRecord[];
  canManageExpenses: boolean;
  canDelete: boolean;
  onRequireAuth: (reason: string) => void;
  onRefreshState: () => Promise<void>;
  onToast: (msg: string, tone?: 'success' | 'error' | 'info') => void;
}

export const ExpensesView: React.FC<ExpensesViewProps> = ({
  lang,
  token,
  company,
  sites,
  workers,
  expenses,
  canManageExpenses,
  canDelete,
  onRequireAuth,
  onRefreshState,
  onToast,
}) => {
  const today = getTodayIST();
  const [siteFilter, setSiteFilter] = useState('ALL');
  const [catFilter, setCatFilter] = useState<'all' | ExpenseCategory>('all');
  const [monthFilter, setMonthFilter] = useState(today.slice(0, 7));
  const [allTime, setAllTime] = useState(false);

  const [formOpen, setFormOpen] = useState(false);
  const [editing, setEditing] = useState<ExpenseRecord | null>(null);
  const [confirmSave, setConfirmSave] = useState(false);
  const [deleteTarget, setDeleteTarget] = useState<ExpenseRecord | null>(null);
  const [previewImg, setPreviewImg] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);

  const siteMap = useMemo(() => new Map(sites.map((s) => [s.id, s.name])), [sites]);

  const [form, setForm] = useState({
    siteId: sites[0]?.id ?? '',
    category: 'tools' as ExpenseCategory,
    amount: '',
    date: today,
    paymentMode: 'cash' as PaymentMode,
    vendorOrPayee: '',
    description: '',
    reference: '',
    billPhotoDataUrl: '',
    linkedWorkerId: '',
  });

  const filtered = useMemo(() => {
    return expenses.filter((e) => {
      if (siteFilter !== 'ALL' && e.siteId !== siteFilter) return false;
      if (catFilter !== 'all' && e.category !== catFilter) return false;
      if (!allTime && !e.date.startsWith(monthFilter)) return false;
      return true;
    });
  }, [expenses, siteFilter, catFilter, monthFilter, allTime]);

  const operationalTotal = useMemo(() => computeOperationalExpensesTotal(filtered), [filtered]);
  const linkedAdvancesCount = useMemo(
    () => filtered.filter((e) => e.category === 'advance' && e.linkedTransactionId).length,
    [filtered]
  );

  function openAdd() {
    if (!token) {
      onRequireAuth(pick(lang, 'Sign in to add a site expense.', 'साइट खर्च जोड़ने के लिए लॉगिन करें।'));
      return;
    }
    setEditing(null);
    setForm({
      siteId: siteFilter !== 'ALL' ? siteFilter : sites[0]?.id ?? '',
      category: 'tools',
      amount: '',
      date: today,
      paymentMode: 'cash',
      vendorOrPayee: '',
      description: '',
      reference: '',
      billPhotoDataUrl: '',
      linkedWorkerId: '',
    });
    setFormOpen(true);
  }

  function openEdit(exp: ExpenseRecord) {
    if (!token) {
      onRequireAuth(pick(lang, 'Sign in to edit expenses.', 'खर्च बदलने के लिए लॉगिन करें।'));
      return;
    }
    setEditing(exp);
    setForm({
      siteId: exp.siteId,
      category: exp.category,
      amount: String(exp.amount),
      date: exp.date,
      paymentMode: exp.paymentMode,
      vendorOrPayee: exp.vendorOrPayee ?? '',
      description: exp.description,
      reference: exp.reference ?? '',
      billPhotoDataUrl: exp.billPhotoDataUrl ?? '',
      linkedWorkerId: exp.linkedWorkerId ?? '',
    });
    setFormOpen(true);
  }

  function handleBillPhoto(e: React.ChangeEvent<HTMLInputElement>) {
    const file = e.target.files?.[0];
    if (!file) return;
    if (!['image/png', 'image/jpeg', 'image/webp'].includes(file.type)) {
      onToast('Only PNG, JPEG, or WebP bill photos allowed.', 'error');
      return;
    }
    if (file.size > 1_800_000) {
      onToast('Bill photo must be under 1.8 MB.', 'error');
      return;
    }
    const reader = new FileReader();
    reader.onload = () => setForm((prev) => ({ ...prev, billPhotoDataUrl: String(reader.result ?? '') }));
    reader.readAsDataURL(file);
  }

  async function executeSave() {
    setSaving(true);
    try {
      const payload = {
        ...form,
        amount: Number(form.amount),
        linkedWorkerId: form.category === 'advance' && form.linkedWorkerId ? form.linkedWorkerId : undefined,
      };
      if (editing) {
        await apiRequest(`/api/erp/expenses/${editing.id}`, {
          method: 'PUT',
          token,
          body: payload,
        });
        onToast(pick(lang, 'Expense updated.', 'खर्च अपडेट हुआ।'), 'success');
      } else {
        await apiRequest('/api/erp/expenses', {
          method: 'POST',
          token,
          body: payload,
        });
        onToast(pick(lang, 'Expense saved.', 'खर्च सेव हुआ।'), 'success');
      }
      setConfirmSave(false);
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
      await apiRequest(`/api/erp/expenses/${deleteTarget.id}`, { method: 'DELETE', token });
      onToast(pick(lang, 'Expense deleted.', 'खर्च हटाया गया।'), 'info');
      setDeleteTarget(null);
      await onRefreshState();
    } catch (err: unknown) {
      onToast(err instanceof Error ? err.message : 'Delete failed', 'error');
    } finally {
      setSaving(false);
    }
  }

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div>
          <h1 className="font-display text-2xl font-semibold text-white">
            {pick(lang, 'Site Expense Register', 'साइट खर्च रजिस्टर')}
          </h1>
          <p className="text-sm text-[#9BB0C9] mt-0.5">
            {pick(
              lang,
              'Separate per-site expense ledger with bill photo attachments. Linked worker advances are never double-counted.',
              'हर साइट का अलग खर्च रजिस्टर व बिल फोटो। वर्कर एडवांस डबल काउंट नहीं होते।'
            )}
          </p>
        </div>
        <div className="flex items-center gap-2">
          <button
            type="button"
            onClick={() =>
              exportRowsToExcel(
                `site-expenses-${allTime ? 'all' : monthFilter}`,
                'Expenses',
                filtered.map((e) => ({
                  Date: e.date,
                  Site: siteMap.get(e.siteId) ?? '',
                  Category: EXPENSE_CATEGORY_LABELS[e.category].en,
                  Vendor: e.vendorOrPayee || '',
                  Description: e.description,
                  Mode: PAYMENT_MODE_LABELS[e.paymentMode].en,
                  Ref: e.reference || '',
                  AmountINR: e.amount,
                  LinkedAdvance: e.linkedTransactionId ? 'Yes (Excluded from OpEx double count)' : 'No',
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
                filename: `site-expenses-${allTime ? 'all' : monthFilter}`,
                title: 'SITE-WISE EXPENSE REPORT',
                subtitle: allTime ? 'All Time' : `Month: ${monthFilter}`,
                summaryLines: [
                  { label: 'Operational Expenses', value: formatINR(operationalTotal) },
                  { label: 'Records', value: String(filtered.length) },
                ],
                headers: ['Date', 'Site', 'Category', 'Description', 'Mode', 'Amount'],
                rows: filtered.map((e) => [
                  formatShortDate(e.date),
                  siteMap.get(e.siteId) ?? '',
                  EXPENSE_CATEGORY_LABELS[e.category].en,
                  e.description,
                  PAYMENT_MODE_LABELS[e.paymentMode].en,
                  formatINR(e.amount),
                ]),
              })
            }
            className="px-3.5 py-2 rounded-lg border border-white/12 text-xs text-[#9BB0C9] hover:text-white inline-flex items-center gap-1.5 cursor-pointer"
          >
            <Download className="w-3.5 h-3.5" />
            PDF
          </button>
          {canManageExpenses && (
            <button
              type="button"
              onClick={openAdd}
              className="px-4 py-2.5 rounded-lg bg-[#D4AF57] hover:bg-[#E2C26B] text-[#081426] font-semibold text-sm inline-flex items-center gap-1.5 cursor-pointer whitespace-nowrap"
            >
              <Plus className="w-4 h-4" />
              {pick(lang, 'Add Expense', 'खर्च जोड़ें')}
            </button>
          )}
        </div>
      </div>

      {/* Filters */}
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
            <option value="all">{pick(lang, 'All Categories', 'सभी श्रेणियां')}</option>
            {Object.entries(EXPENSE_CATEGORY_LABELS).map(([k, v]) => (
              <option key={k} value={k}>
                {v[lang]}
              </option>
            ))}
          </select>
          {!allTime && (
            <input
              type="month"
              value={monthFilter}
              onChange={(e) => setMonthFilter(e.target.value)}
              className="px-3 py-2 rounded-lg bg-[#11243B] border border-white/[0.08] text-xs text-white font-mono focus:outline-none focus:border-[#D4AF57]"
            />
          )}
          <button
            type="button"
            onClick={() => setAllTime(!allTime)}
            className={`px-3 py-2 rounded-lg text-xs border cursor-pointer ${
              allTime
                ? 'bg-[#D4AF57] text-[#081426] border-[#D4AF57] font-semibold'
                : 'bg-[#11243B] text-[#9BB0C9] border-white/[0.08] hover:text-white'
            }`}
          >
            {pick(lang, 'All Time', 'पूरा समय')}
          </button>
        </div>

        <p className="text-xs text-[#9BB0C9]">
          {pick(lang, 'Operational Total', 'कुल खर्च')}:{' '}
          <span className="font-mono tabular-nums text-[#D4AF57] font-semibold">{formatINR(operationalTotal)}</span>
          {linkedAdvancesCount > 0 && (
            <span className="text-[#6C839E]"> ({linkedAdvancesCount} linked advance excluded from double-count)</span>
          )}
        </p>
      </div>

      {/* Expense Table */}
      <div className="bg-[#11243B] border border-white/[0.08] rounded-xl overflow-x-auto">
        <table className="w-full text-sm text-left">
          <thead className="bg-[#0C1C33] text-xs text-[#9BB0C9] border-b border-white/[0.08]">
            <tr>
              <th className="py-3 px-4">{pick(lang, 'Date', 'तारीख')}</th>
              <th className="py-3 px-4">{pick(lang, 'Site', 'साइट')}</th>
              <th className="py-3 px-4">{pick(lang, 'Category', 'श्रेणी')}</th>
              <th className="py-3 px-4">{pick(lang, 'Description / Vendor', 'विवरण')}</th>
              <th className="py-3 px-4">{pick(lang, 'Mode', 'माध्यम')}</th>
              <th className="py-3 px-4 text-right">{pick(lang, 'Amount', 'राशि')}</th>
              <th className="py-3 px-4 text-right">{pick(lang, 'Actions', 'कार्य')}</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-white/[0.06]">
            {filtered.length === 0 ? (
              <tr>
                <td colSpan={7} className="py-10 text-center text-[#9BB0C9]">
                  {pick(lang, 'No expenses match this filter.', 'कोई खर्च रिकॉर्ड नहीं मिला।')}
                </td>
              </tr>
            ) : (
              filtered.map((e) => (
                <tr key={e.id} className="hover:bg-white/[0.02]">
                  <td className="py-3 px-4 font-mono text-xs text-[#9BB0C9] whitespace-nowrap">
                    {formatShortDate(e.date)}
                  </td>
                  <td className="py-3 px-4 text-xs text-white whitespace-nowrap">
                    {siteMap.get(e.siteId) ?? '—'}
                  </td>
                  <td className="py-3 px-4 text-xs text-[#D4AF57] whitespace-nowrap">
                    {EXPENSE_CATEGORY_LABELS[e.category][lang]}
                    {e.linkedTransactionId && (
                      <span className="block text-[10px] text-[#6C839E]">Linked to Khata</span>
                    )}
                  </td>
                  <td className="py-3 px-4">
                    <p className="text-white text-sm">{e.description}</p>
                    {(e.vendorOrPayee || e.reference) && (
                      <p className="text-xs text-[#6C839E]">
                        {e.vendorOrPayee}
                        {e.reference ? ` · Ref: ${e.reference}` : ''}
                      </p>
                    )}
                  </td>
                  <td className="py-3 px-4 text-xs text-[#9BB0C9] whitespace-nowrap">
                    {PAYMENT_MODE_LABELS[e.paymentMode][lang]}
                  </td>
                  <td className="py-3 px-4 font-mono tabular-nums text-right font-semibold text-white whitespace-nowrap">
                    {formatINR(e.amount)}
                  </td>
                  <td className="py-3 px-4 text-right whitespace-nowrap">
                    <div className="inline-flex items-center gap-1">
                      {e.billPhotoDataUrl && (
                        <button
                          type="button"
                          onClick={() => setPreviewImg(e.billPhotoDataUrl!)}
                          title="View bill photo"
                          className="p-1.5 text-[#D4AF57] hover:text-[#EDD699] rounded hover:bg-white/5 cursor-pointer"
                        >
                          <ImageIcon className="w-3.5 h-3.5" />
                        </button>
                      )}
                      {canManageExpenses && (
                        <button
                          type="button"
                          onClick={() => openEdit(e)}
                          title="Edit"
                          className="p-1.5 text-[#9BB0C9] hover:text-white rounded hover:bg-white/5 cursor-pointer"
                        >
                          <Edit3 className="w-3.5 h-3.5" />
                        </button>
                      )}
                      {canDelete && (
                        <button
                          type="button"
                          onClick={() => setDeleteTarget(e)}
                          title="Delete"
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

      {/* Add / Edit Expense Modal */}
      {formOpen && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-[#050D1A]/80 backdrop-blur-sm p-4">
          <div className="w-full max-w-lg bg-[#11243B] border border-white/12 rounded-xl p-6 max-h-[90vh] overflow-y-auto">
            <div className="flex items-center justify-between mb-4">
              <h3 className="font-display text-lg font-semibold text-white">
                {editing ? pick(lang, 'Edit Expense', 'खर्च बदलें') : pick(lang, 'Add Site Expense', 'नया साइट खर्च')}
              </h3>
              <button type="button" onClick={() => setFormOpen(false)} className="p-1.5 text-[#9BB0C9] hover:text-white cursor-pointer">
                <X className="w-4 h-4" />
              </button>
            </div>
            <form
              onSubmit={(e) => {
                e.preventDefault();
                setConfirmSave(true);
              }}
              className="space-y-4 text-sm"
            >
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                <div>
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
                  <label className="block text-xs text-[#9BB0C9] mb-1">{pick(lang, 'Category *', 'श्रेणी *')}</label>
                  <select
                    value={form.category}
                    onChange={(e) => setForm({ ...form, category: e.target.value as ExpenseCategory })}
                    className="w-full px-3.5 py-2 rounded-lg bg-[#081426] border border-white/12 text-white focus:outline-none focus:border-[#D4AF57]"
                  >
                    {Object.entries(EXPENSE_CATEGORY_LABELS).map(([k, v]) => (
                      <option key={k} value={k}>
                        {v[lang]}
                      </option>
                    ))}
                  </select>
                </div>

                {form.category === 'advance' && !editing && (
                  <div className="sm:col-span-2">
                    <label className="block text-xs text-[#D4AF57] mb-1">
                      {pick(
                        lang,
                        'Link to Worker Khata (prevents double-counting in P&L)',
                        'वर्कर खाते से जोड़ें (डबल काउंट रोकने के लिए)'
                      )}
                    </label>
                    <select
                      value={form.linkedWorkerId}
                      onChange={(e) => setForm({ ...form, linkedWorkerId: e.target.value })}
                      className="w-full px-3.5 py-2 rounded-lg bg-[#081426] border border-[#D4AF57]/40 text-white focus:outline-none focus:border-[#D4AF57]"
                    >
                      <option value="">— Select worker (recommended) —</option>
                      {workers
                        .filter((w) => w.status === 'active')
                        .map((w) => (
                          <option key={w.id} value={w.id}>
                            {w.fullName} ({w.workerCode})
                          </option>
                        ))}
                    </select>
                  </div>
                )}

                <div>
                  <label className="block text-xs text-[#9BB0C9] mb-1">{pick(lang, 'Amount (₹) *', 'राशि (₹) *')}</label>
                  <input
                    type="number"
                    required
                    min="1"
                    step="0.01"
                    value={form.amount}
                    onChange={(e) => setForm({ ...form, amount: e.target.value })}
                    className="w-full px-3.5 py-2 rounded-lg bg-[#081426] border border-white/12 text-white font-mono focus:outline-none focus:border-[#D4AF57]"
                  />
                </div>
                <div>
                  <label className="block text-xs text-[#9BB0C9] mb-1">{pick(lang, 'Date (IST) *', 'तारीख *')}</label>
                  <input
                    type="date"
                    required
                    value={form.date}
                    onChange={(e) => setForm({ ...form, date: e.target.value })}
                    className="w-full px-3.5 py-2 rounded-lg bg-[#081426] border border-white/12 text-white font-mono focus:outline-none focus:border-[#D4AF57]"
                  />
                </div>
                <div>
                  <label className="block text-xs text-[#9BB0C9] mb-1">{pick(lang, 'Payment Mode', 'माध्यम')}</label>
                  <select
                    value={form.paymentMode}
                    onChange={(e) => setForm({ ...form, paymentMode: e.target.value as PaymentMode })}
                    className="w-full px-3.5 py-2 rounded-lg bg-[#081426] border border-white/12 text-white focus:outline-none focus:border-[#D4AF57]"
                  >
                    {Object.entries(PAYMENT_MODE_LABELS).map(([k, v]) => (
                      <option key={k} value={k}>
                        {v[lang]}
                      </option>
                    ))}
                  </select>
                </div>
                <div>
                  <label className="block text-xs text-[#9BB0C9] mb-1">{pick(lang, 'Vendor / Payee', 'दुकान / व्यक्ति')}</label>
                  <input
                    value={form.vendorOrPayee}
                    onChange={(e) => setForm({ ...form, vendorOrPayee: e.target.value })}
                    className="w-full px-3.5 py-2 rounded-lg bg-[#081426] border border-white/12 text-white focus:outline-none focus:border-[#D4AF57]"
                  />
                </div>
                <div className="sm:col-span-2">
                  <label className="block text-xs text-[#9BB0C9] mb-1">{pick(lang, 'Description *', 'विवरण *')}</label>
                  <input
                    required
                    value={form.description}
                    onChange={(e) => setForm({ ...form, description: e.target.value })}
                    placeholder="e.g. Asian Paints rollers, putty blades, tea snacks"
                    className="w-full px-3.5 py-2 rounded-lg bg-[#081426] border border-white/12 text-white focus:outline-none focus:border-[#D4AF57]"
                  />
                </div>
                <div>
                  <label className="block text-xs text-[#9BB0C9] mb-1">{pick(lang, 'Bill / Ref No.', 'बिल नं.')}</label>
                  <input
                    value={form.reference}
                    onChange={(e) => setForm({ ...form, reference: e.target.value })}
                    className="w-full px-3.5 py-2 rounded-lg bg-[#081426] border border-white/12 text-white font-mono focus:outline-none focus:border-[#D4AF57]"
                  />
                </div>
                <div>
                  <label className="block text-xs text-[#9BB0C9] mb-1">{pick(lang, 'Attach Bill Photo', 'बिल फोटो लगाएं')}</label>
                  <input
                    type="file"
                    accept="image/png,image/jpeg,image/webp"
                    onChange={handleBillPhoto}
                    className="w-full text-xs text-[#9BB0C9] file:mr-2 file:py-1.5 file:px-3 file:rounded-lg file:border-0 file:bg-[#081426] file:text-[#D4AF57]"
                  />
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
                  className="px-5 py-2 rounded-lg bg-[#D4AF57] hover:bg-[#E2C26B] text-[#081426] font-semibold cursor-pointer"
                >
                  {pick(lang, 'Review & Confirm', 'पुष्टि करें')}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* Bill Photo Lightbox */}
      {previewImg && (
        <div
          onClick={() => setPreviewImg(null)}
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/85 p-4 cursor-pointer"
        >
          <img src={previewImg} alt="Attached expense bill" className="max-h-[85vh] max-w-full rounded-lg border border-white/15" />
        </div>
      )}

      <ConfirmModal
        open={confirmSave}
        lang={lang}
        busy={saving}
        title={editing ? pick(lang, 'Confirm Expense Update', 'खर्च सुधार की पुष्टि') : pick(lang, 'Confirm New Expense', 'नए खर्च की पुष्टि')}
        fields={[
          { label: 'Site', value: siteMap.get(form.siteId) ?? '' },
          { label: 'Category', value: EXPENSE_CATEGORY_LABELS[form.category].en },
          { label: 'Amount', value: formatINR(Number(form.amount) || 0) },
          { label: 'Mode', value: PAYMENT_MODE_LABELS[form.paymentMode].en },
          { label: 'Date', value: formatShortDate(form.date) },
        ]}
        onCancel={() => setConfirmSave(false)}
        onConfirm={() => void executeSave()}
      />

      <ConfirmModal
        open={Boolean(deleteTarget)}
        lang={lang}
        tone="danger"
        busy={saving}
        title={pick(lang, 'Delete Expense?', 'खर्च हटाएं?')}
        fields={
          deleteTarget
            ? [
                { label: 'Description', value: deleteTarget.description },
                { label: 'Amount', value: formatINR(deleteTarget.amount) },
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
