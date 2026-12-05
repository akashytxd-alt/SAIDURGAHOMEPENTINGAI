import React, { useMemo, useState } from 'react';
import { Download, MessageCircle, Plus, Trash2, X } from 'lucide-react';
import { ConfirmModal } from '../components/ConfirmModal';
import { apiRequest } from '../lib/api';
import { buildWhatsAppHref, exportPaymentReceiptPDF, exportRowsToExcel } from '../lib/exportDocs';
import { addMoney, formatINR, formatShortDate, getTodayIST } from '../shared/finance';
import { PAYMENT_MODE_LABELS, TX_TYPE_LABELS, pick } from '../shared/i18n';
import type {
  Company,
  Language,
  PaymentMode,
  Site,
  Worker,
  WorkerTransaction,
  WorkerTransactionType,
} from '../shared/types';

interface PaymentsViewProps {
  lang: Language;
  token: string | null;
  company: Company;
  sites: Site[];
  workers: Worker[];
  transactions: WorkerTransaction[];
  canRecordAdvance: boolean;
  canRecordPayment: boolean;
  canDelete: boolean;
  onRequireAuth: (reason: string) => void;
  onRefreshState: () => Promise<void>;
  onToast: (msg: string, tone?: 'success' | 'error' | 'info') => void;
}

export const PaymentsView: React.FC<PaymentsViewProps> = ({
  lang,
  token,
  company,
  sites,
  workers,
  transactions,
  canRecordAdvance,
  canRecordPayment,
  canDelete,
  onRequireAuth,
  onRefreshState,
  onToast,
}) => {
  const today = getTodayIST();
  const [typeFilter, setTypeFilter] = useState<'all' | WorkerTransactionType>('all');
  const [modeFilter, setModeFilter] = useState<'all' | PaymentMode>('all');
  const [siteFilter, setSiteFilter] = useState('ALL');
  const [formOpen, setFormOpen] = useState(false);
  const [confirmSave, setConfirmSave] = useState(false);
  const [deleteTarget, setDeleteTarget] = useState<WorkerTransaction | null>(null);
  const [saving, setSaving] = useState(false);

  const workerMap = useMemo(() => new Map(workers.map((w) => [w.id, w])), [workers]);
  const siteMap = useMemo(() => new Map(sites.map((s) => [s.id, s])), [sites]);

  const [form, setForm] = useState({
    workerId: workers[0]?.id ?? '',
    type: 'salary_payment' as WorkerTransactionType,
    amount: '',
    date: today,
    paymentMode: 'cash' as PaymentMode,
    reference: '',
    remarks: '',
  });

  const filtered = useMemo(() => {
    return transactions.filter((t) => {
      if (typeFilter !== 'all' && t.type !== typeFilter) return false;
      if (modeFilter !== 'all' && t.paymentMode !== modeFilter) return false;
      if (siteFilter !== 'ALL' && t.siteId !== siteFilter) return false;
      return true;
    });
  }, [transactions, typeFilter, modeFilter, siteFilter]);

  const totalAmount = useMemo(() => addMoney(...filtered.map((t) => t.amount)), [filtered]);

  function openNew() {
    if (!token) {
      onRequireAuth(pick(lang, 'Sign in to record a worker payment or advance.', 'पेमेंट या एडवांस दर्ज करने के लिए लॉगिन करें।'));
      return;
    }
    setForm({
      workerId: workers.find((w) => w.status === 'active')?.id ?? workers[0]?.id ?? '',
      type: canRecordPayment ? 'salary_payment' : 'advance',
      amount: '',
      date: today,
      paymentMode: 'cash',
      reference: '',
      remarks: '',
    });
    setFormOpen(true);
  }

  async function executeSave() {
    const w = workerMap.get(form.workerId);
    if (!w) return;
    setSaving(true);
    try {
      await apiRequest('/api/erp/transactions', {
        method: 'POST',
        token,
        body: {
          workerId: w.id,
          siteId: w.assignedSiteId,
          type: form.type,
          amount: Number(form.amount),
          date: form.date,
          paymentMode: form.paymentMode,
          reference: form.reference,
          remarks: form.remarks,
          idempotencyKey: `pay_${w.id}_${Date.now()}`,
        },
      });
      onToast(pick(lang, 'Payment recorded with receipt number.', 'पेमेंट रसीद नंबर सहित सेव हुआ।'), 'success');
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
      await apiRequest(`/api/erp/transactions/${deleteTarget.id}`, {
        method: 'DELETE',
        token,
      });
      onToast(pick(lang, 'Transaction deleted and logged in audit history.', 'लेन-देन हटाया गया (ऑडिट लॉग में दर्ज)।'), 'info');
      setDeleteTarget(null);
      await onRefreshState();
    } catch (err: unknown) {
      onToast(err instanceof Error ? err.message : 'Delete failed', 'error');
    } finally {
      setSaving(false);
    }
  }

  const chosenWorker = workerMap.get(form.workerId);

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div>
          <h1 className="font-display text-2xl font-semibold text-white">
            {pick(lang, 'Worker Payments & Advances', 'वर्कर पेमेंट और एडवांस')}
          </h1>
          <p className="text-sm text-[#9BB0C9] mt-0.5">
            {pick(
              lang,
              'Cash, Google Pay, PhonePe, Bank Transfer & instant PDF receipts for every payout.',
              'नकद, गूगल पे, फोनपे, बैंक ट्रांसफर और तुरंत PDF रसीद।'
            )}
          </p>
        </div>
        <div className="flex items-center gap-2">
          <button
            type="button"
            onClick={() =>
              exportRowsToExcel(
                `worker-payments-${today}`,
                'Payments',
                filtered.map((t) => ({
                  ReceiptNo: t.receiptNo,
                  Date: t.date,
                  Worker: workerMap.get(t.workerId)?.fullName ?? t.workerId,
                  Site: siteMap.get(t.siteId)?.name ?? t.siteId,
                  Type: TX_TYPE_LABELS[t.type].en,
                  Mode: PAYMENT_MODE_LABELS[t.paymentMode].en,
                  Reference: t.reference || '',
                  AmountINR: t.amount,
                  Remarks: t.remarks || '',
                }))
              )
            }
            className="px-3.5 py-2 rounded-lg border border-white/12 text-xs text-[#9BB0C9] hover:text-white inline-flex items-center gap-1.5 cursor-pointer"
          >
            <Download className="w-3.5 h-3.5" />
            Excel
          </button>
          {(canRecordAdvance || canRecordPayment) && (
            <button
              type="button"
              onClick={openNew}
              className="px-4 py-2.5 rounded-lg bg-[#D4AF57] hover:bg-[#E2C26B] text-[#081426] font-semibold text-sm inline-flex items-center gap-1.5 cursor-pointer whitespace-nowrap"
            >
              <Plus className="w-4 h-4" />
              {pick(lang, 'Record Payment', 'पेमेंट दर्ज करें')}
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
            value={typeFilter}
            onChange={(e) => setTypeFilter(e.target.value as typeof typeFilter)}
            className="px-3 py-2 rounded-lg bg-[#11243B] border border-white/[0.08] text-xs text-white focus:outline-none focus:border-[#D4AF57]"
          >
            <option value="all">{pick(lang, 'All Types', 'सभी प्रकार')}</option>
            {Object.entries(TX_TYPE_LABELS).map(([k, v]) => (
              <option key={k} value={k}>
                {v[lang]}
              </option>
            ))}
          </select>
          <select
            value={modeFilter}
            onChange={(e) => setModeFilter(e.target.value as typeof modeFilter)}
            className="px-3 py-2 rounded-lg bg-[#11243B] border border-white/[0.08] text-xs text-white focus:outline-none focus:border-[#D4AF57]"
          >
            <option value="all">{pick(lang, 'All Payment Modes', 'सभी माध्यम')}</option>
            {Object.entries(PAYMENT_MODE_LABELS).map(([k, v]) => (
              <option key={k} value={k}>
                {v[lang]}
              </option>
            ))}
          </select>
        </div>
        <p className="text-xs text-[#9BB0C9]">
          {filtered.length} {pick(lang, 'entries', 'एंट्री')} <span aria-hidden="true">·</span>{' '}
          <span className="font-mono tabular-nums text-[#D4AF57] font-semibold">{formatINR(totalAmount)}</span>
        </p>
      </div>

      <div className="bg-[#11243B] border border-white/[0.08] rounded-xl overflow-x-auto">
        <table className="w-full text-sm text-left">
          <thead className="bg-[#0C1C33] text-xs text-[#9BB0C9] border-b border-white/[0.08]">
            <tr>
              <th className="py-3 px-4">{pick(lang, 'Receipt', 'रसीद')}</th>
              <th className="py-3 px-4">{pick(lang, 'Date', 'तारीख')}</th>
              <th className="py-3 px-4">{pick(lang, 'Worker / Site', 'वर्कर / साइट')}</th>
              <th className="py-3 px-4">{pick(lang, 'Type', 'प्रकार')}</th>
              <th className="py-3 px-4">{pick(lang, 'Mode / Ref', 'माध्यम')}</th>
              <th className="py-3 px-4 text-right">{pick(lang, 'Amount', 'राशि')}</th>
              <th className="py-3 px-4 text-right">{pick(lang, 'Receipt', 'रसीद')}</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-white/[0.06]">
            {filtered.length === 0 ? (
              <tr>
                <td colSpan={7} className="py-10 text-center text-[#9BB0C9]">
                  {pick(lang, 'No payment entries found.', 'कोई पेमेंट रिकॉर्ड नहीं मिला।')}
                </td>
              </tr>
            ) : (
              filtered.map((t) => {
                const w = workerMap.get(t.workerId);
                const s = siteMap.get(t.siteId);
                const tone =
                  t.type === 'advance'
                    ? 'text-amber-400'
                    : t.type === 'salary_payment'
                      ? 'text-emerald-400'
                      : t.type === 'deduction'
                        ? 'text-red-400'
                        : 'text-[#D4AF57]';
                const waMsg = `Payment Receipt ${t.receiptNo}\n${company.name}\nWorker: ${w?.fullName ?? ''}\nType: ${TX_TYPE_LABELS[t.type].en}\nAmount: ${formatINR(t.amount)}\nMode: ${PAYMENT_MODE_LABELS[t.paymentMode].en}${t.reference ? ` (${t.reference})` : ''}\nDate: ${formatShortDate(t.date)}`;

                return (
                  <tr key={t.id} className="hover:bg-white/[0.02]">
                    <td className="py-3 px-4 font-mono text-xs text-[#D4AF57] whitespace-nowrap">{t.receiptNo}</td>
                    <td className="py-3 px-4 font-mono text-xs text-[#9BB0C9] whitespace-nowrap">
                      {formatShortDate(t.date)}
                    </td>
                    <td className="py-3 px-4">
                      <p className="font-medium text-white">{w?.fullName ?? t.workerId}</p>
                      <p className="text-xs text-[#6C839E]">
                        {s?.name ?? '—'}
                        {t.remarks ? ` · ${t.remarks}` : ''}
                      </p>
                    </td>
                    <td className={`py-3 px-4 text-xs font-medium whitespace-nowrap ${tone}`}>
                      {TX_TYPE_LABELS[t.type][lang]}
                    </td>
                    <td className="py-3 px-4 text-xs text-[#9BB0C9] whitespace-nowrap">
                      {PAYMENT_MODE_LABELS[t.paymentMode][lang]}
                      {t.reference && <span className="block font-mono text-[11px] text-[#6C839E]">{t.reference}</span>}
                    </td>
                    <td className="py-3 px-4 font-mono tabular-nums text-right font-semibold text-white whitespace-nowrap">
                      {formatINR(t.amount)}
                    </td>
                    <td className="py-3 px-4 text-right whitespace-nowrap">
                      <div className="inline-flex items-center gap-1">
                        {w && (
                          <button
                            type="button"
                            onClick={() => exportPaymentReceiptPDF({ company, worker: w, site: s, tx: t })}
                            title="Download PDF Receipt"
                            className="p-1.5 text-[#9BB0C9] hover:text-white rounded hover:bg-white/5 cursor-pointer"
                          >
                            <Download className="w-3.5 h-3.5" />
                          </button>
                        )}
                        <a
                          href={buildWhatsAppHref(waMsg, w?.mobile)}
                          target="_blank"
                          rel="noopener noreferrer"
                          title="Share receipt on WhatsApp"
                          className="p-1.5 text-emerald-400 hover:text-emerald-300 rounded hover:bg-white/5"
                        >
                          <MessageCircle className="w-3.5 h-3.5" />
                        </a>
                        {canDelete && (
                          <button
                            type="button"
                            onClick={() => setDeleteTarget(t)}
                            title="Delete entry"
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

      {/* New Payment Modal */}
      {formOpen && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-[#050D1A]/80 backdrop-blur-sm p-4">
          <div className="w-full max-w-md bg-[#11243B] border border-white/12 rounded-xl p-6">
            <div className="flex items-center justify-between mb-4">
              <h3 className="font-display text-lg font-semibold text-white">
                {pick(lang, 'Record Worker Payment', 'वर्कर पेमेंट दर्ज करें')}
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
              <div>
                <label className="block text-xs text-[#9BB0C9] mb-1">{pick(lang, 'Worker *', 'वर्कर *')}</label>
                <select
                  required
                  value={form.workerId}
                  onChange={(e) => setForm({ ...form, workerId: e.target.value })}
                  className="w-full px-3.5 py-2 rounded-lg bg-[#081426] border border-white/12 text-white focus:outline-none focus:border-[#D4AF57]"
                >
                  {workers.map((w) => (
                    <option key={w.id} value={w.id}>
                      {w.fullName} ({w.workerCode}) · {siteMap.get(w.assignedSiteId)?.name ?? ''}
                    </option>
                  ))}
                </select>
              </div>
              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="block text-xs text-[#9BB0C9] mb-1">{pick(lang, 'Type', 'प्रकार')}</label>
                  <select
                    value={form.type}
                    onChange={(e) => setForm({ ...form, type: e.target.value as WorkerTransactionType })}
                    className="w-full px-3.5 py-2 rounded-lg bg-[#081426] border border-white/12 text-white focus:outline-none focus:border-[#D4AF57]"
                  >
                    {canRecordPayment && <option value="salary_payment">Salary Payment</option>}
                    {canRecordAdvance && <option value="advance">Advance</option>}
                    {canRecordPayment && <option value="extra_earning">Extra Earning</option>}
                    {canRecordPayment && <option value="deduction">Deduction</option>}
                    {canRecordPayment && <option value="adjustment">Adjustment</option>}
                  </select>
                </div>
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
              </div>
              <div className="grid grid-cols-2 gap-3">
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
                  <label className="block text-xs text-[#9BB0C9] mb-1">{pick(lang, 'Date (IST)', 'तारीख')}</label>
                  <input
                    type="date"
                    required
                    value={form.date}
                    onChange={(e) => setForm({ ...form, date: e.target.value })}
                    className="w-full px-3.5 py-2 rounded-lg bg-[#081426] border border-white/12 text-white font-mono focus:outline-none focus:border-[#D4AF57]"
                  />
                </div>
              </div>
              <div>
                <label className="block text-xs text-[#9BB0C9] mb-1">{pick(lang, 'Transaction Reference / UTR', 'ट्रांजेक्शन रेफरेंस')}</label>
                <input
                  value={form.reference}
                  onChange={(e) => setForm({ ...form, reference: e.target.value })}
                  placeholder="UPI / IMPS / Cash voucher no."
                  className="w-full px-3.5 py-2 rounded-lg bg-[#081426] border border-white/12 text-white font-mono focus:outline-none focus:border-[#D4AF57]"
                />
              </div>
              <div>
                <label className="block text-xs text-[#9BB0C9] mb-1">{pick(lang, 'Remarks', 'टिप्पणी')}</label>
                <input
                  value={form.remarks}
                  onChange={(e) => setForm({ ...form, remarks: e.target.value })}
                  className="w-full px-3.5 py-2 rounded-lg bg-[#081426] border border-white/12 text-white focus:outline-none focus:border-[#D4AF57]"
                />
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
                  {pick(lang, 'Review & Confirm', 'जाँचें व पुष्टि करें')}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      <ConfirmModal
        open={confirmSave && Boolean(chosenWorker)}
        lang={lang}
        busy={saving}
        title={pick(lang, 'Confirm Payment Entry', 'पेमेंट की पुष्टि करें')}
        fields={
          chosenWorker
            ? [
                { label: 'Worker', value: `${chosenWorker.fullName} (${chosenWorker.workerCode})` },
                { label: 'Site', value: siteMap.get(chosenWorker.assignedSiteId)?.name ?? '' },
                { label: 'Transaction', value: TX_TYPE_LABELS[form.type].en },
                { label: 'Amount', value: formatINR(Number(form.amount) || 0) },
                { label: 'Mode', value: PAYMENT_MODE_LABELS[form.paymentMode].en },
                { label: 'Date', value: formatShortDate(form.date) },
              ]
            : []
        }
        onCancel={() => setConfirmSave(false)}
        onConfirm={() => void executeSave()}
      />

      <ConfirmModal
        open={Boolean(deleteTarget)}
        lang={lang}
        tone="danger"
        busy={saving}
        title={pick(lang, 'Delete Financial Entry?', 'लेन-देन हटाएं?')}
        description={pick(
          lang,
          'This removes the entry from worker khata balances and records the full deleted record in the audit log.',
          'यह एंट्री वर्कर खाते से हट जाएगी और ऑडिट लॉग में दर्ज रहेगी।'
        )}
        fields={
          deleteTarget
            ? [
                { label: 'Receipt', value: deleteTarget.receiptNo },
                { label: 'Worker', value: workerMap.get(deleteTarget.workerId)?.fullName ?? '' },
                { label: 'Amount', value: formatINR(deleteTarget.amount) },
              ]
            : []
        }
        confirmLabel={pick(lang, 'Delete Entry', 'हटाएं')}
        onCancel={() => setDeleteTarget(null)}
        onConfirm={() => void executeDelete()}
      />
    </div>
  );
};
