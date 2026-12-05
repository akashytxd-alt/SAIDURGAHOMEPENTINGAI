import React, { useMemo, useState } from 'react';
import { Download, Edit3, IndianRupee, MessageCircle, Plus, Trash2, X } from 'lucide-react';
import { ConfirmModal } from '../components/ConfirmModal';
import { apiRequest } from '../lib/api';
import { buildWhatsAppHref, exportClientBillPDF, exportRowsToExcel } from '../lib/exportDocs';
import {
  addMoney,
  computeClientBillTotals,
  formatINR,
  formatNumberIN,
  formatShortDate,
  getTodayIST,
  shiftDateISO,
} from '../shared/finance';
import { PAYMENT_MODE_LABELS, pick } from '../shared/i18n';
import type {
  ClientBill,
  ClientPayment,
  Company,
  Language,
  PaymentMode,
  Site,
} from '../shared/types';

interface BillingViewProps {
  lang: Language;
  token: string | null;
  company: Company;
  sites: Site[];
  bills: ClientBill[];
  clientPayments: ClientPayment[];
  canManageBilling: boolean;
  canDelete: boolean;
  isSupervisor: boolean;
  onRequireAuth: (reason: string) => void;
  onRefreshState: () => Promise<void>;
  onToast: (msg: string, tone?: 'success' | 'error' | 'info') => void;
}

export const BillingView: React.FC<BillingViewProps> = ({
  lang,
  token,
  company,
  sites,
  bills,
  clientPayments,
  canManageBilling,
  canDelete,
  isSupervisor,
  onRequireAuth,
  onRefreshState,
  onToast,
}) => {
  const today = getTodayIST();
  const [siteFilter, setSiteFilter] = useState('ALL');
  const [billModalOpen, setBillModalOpen] = useState(false);
  const [editingBill, setEditingBill] = useState<ClientBill | null>(null);
  const [deleteTarget, setDeleteTarget] = useState<ClientBill | null>(null);
  const [payBill, setPayBill] = useState<ClientBill | null>(null);
  const [confirmBill, setConfirmBill] = useState(false);
  const [confirmPay, setConfirmPay] = useState(false);
  const [saving, setSaving] = useState(false);

  const siteMap = useMemo(() => new Map(sites.map((s) => [s.id, s])), [sites]);

  const [billForm, setBillForm] = useState({
    siteId: sites[0]?.id ?? '',
    clientName: sites[0]?.clientName ?? '',
    billNumber: `SDHP/2026-27/RA-${String(bills.length + 1).padStart(2, '0')}`,
    billDate: today,
    dueDate: shiftDateISO(today, 15),
    workDescription: '',
    sqft: '',
    rate: String(sites[0]?.contractRate ?? 18),
    holdPercentage: '5',
    advanceReceived: '0',
    paymentReceived: '0',
    previousOutstanding: '0',
  });

  const [payForm, setPayForm] = useState({
    amount: '',
    date: today,
    paymentMode: 'bank_transfer' as PaymentMode,
    reference: '',
    remarks: '',
  });

  const filteredBills = useMemo(
    () => bills.filter((b) => (siteFilter === 'ALL' ? true : b.siteId === siteFilter)),
    [bills, siteFilter]
  );

  const summary = useMemo(
    () => ({
      gross: addMoney(...filteredBills.map((b) => b.grossAmount)),
      hold: addMoney(...filteredBills.map((b) => b.holdAmount)),
      received: addMoney(
        ...filteredBills.map((b) => addMoney(b.advanceReceived, b.paymentReceived))
      ),
      pending: addMoney(
        ...filteredBills.filter((b) => b.finalBalance > 0).map((b) => b.finalBalance)
      ),
    }),
    [filteredBills]
  );

  const billPreview = computeClientBillTotals({
    sqft: Number(billForm.sqft) || 0,
    rate: Number(billForm.rate) || 0,
    holdPercentage: Number(billForm.holdPercentage) || 0,
    advanceReceived: Number(billForm.advanceReceived) || 0,
    paymentReceived: Number(billForm.paymentReceived) || 0,
    previousOutstanding: Number(billForm.previousOutstanding) || 0,
    dueDate: billForm.dueDate,
    todayIST: today,
  });

  if (isSupervisor) {
    return (
      <div className="bg-[#11243B] border border-white/[0.08] rounded-xl p-10 text-center space-y-2">
        <h1 className="font-display text-xl font-semibold text-white">
          {pick(lang, 'Restricted Module', 'सीमित एक्सेस')}
        </h1>
        <p className="text-sm text-[#9BB0C9]">
          {pick(
            lang,
            'Client billing and retention accounts are accessible only to Owner, Admin, and Accountant roles.',
            'क्लाइंट बिलिंग केवल ओनर, एडमिन और अकाउंटेंट के लिए उपलब्ध है।'
          )}
        </p>
      </div>
    );
  }

  function openNewBill() {
    if (!token) {
      onRequireAuth(pick(lang, 'Sign in to create a client bill.', 'क्लाइंट बिल बनाने के लिए लॉगिन करें।'));
      return;
    }
    const defaultSite = sites[0];
    setEditingBill(null);
    setBillForm({
      siteId: defaultSite?.id ?? '',
      clientName: defaultSite?.clientName ?? '',
      billNumber: `SDHP/2026-27/RA-${String(bills.length + 1).padStart(2, '0')}`,
      billDate: today,
      dueDate: shiftDateISO(today, 15),
      workDescription: '',
      sqft: '',
      rate: String(defaultSite?.contractRate ?? 0),
      holdPercentage: '5',
      advanceReceived: '0',
      paymentReceived: '0',
      previousOutstanding: '0',
    });
    setBillModalOpen(true);
  }

  function openEditBill(b: ClientBill) {
    if (!token) {
      onRequireAuth(pick(lang, 'Sign in to edit a client bill.', 'बिल बदलने के लिए लॉगिन करें।'));
      return;
    }
    setEditingBill(b);
    setBillForm({
      siteId: b.siteId,
      clientName: b.clientName,
      billNumber: b.billNumber,
      billDate: b.billDate,
      dueDate: b.dueDate,
      workDescription: b.workDescription,
      sqft: String(b.sqft),
      rate: String(b.rate),
      holdPercentage: String(b.holdPercentage),
      advanceReceived: String(b.advanceReceived),
      paymentReceived: String(b.paymentReceived),
      previousOutstanding: String(b.previousOutstanding),
    });
    setBillModalOpen(true);
  }

  async function executeSaveBill() {
    setSaving(true);
    try {
      const payload = {
        ...billForm,
        sqft: Number(billForm.sqft),
        rate: Number(billForm.rate),
        holdPercentage: Number(billForm.holdPercentage) || 0,
        advanceReceived: Number(billForm.advanceReceived) || 0,
        paymentReceived: Number(billForm.paymentReceived) || 0,
        previousOutstanding: Number(billForm.previousOutstanding) || 0,
      };
      if (editingBill) {
        await apiRequest(`/api/erp/bills/${editingBill.id}`, {
          method: 'PUT',
          token,
          body: payload,
        });
        onToast(pick(lang, `Bill ${billForm.billNumber} updated.`, `बिल ${billForm.billNumber} अपडेट हुआ।`), 'success');
      } else {
        await apiRequest('/api/erp/bills', {
          method: 'POST',
          token,
          body: payload,
        });
        onToast(pick(lang, `Bill ${billForm.billNumber} created.`, `बिल ${billForm.billNumber} सेव हुआ।`), 'success');
      }
      setConfirmBill(false);
      setBillModalOpen(false);
      setEditingBill(null);
      await onRefreshState();
    } catch (err: unknown) {
      onToast(err instanceof Error ? err.message : 'Bill save failed', 'error');
    } finally {
      setSaving(false);
    }
  }

  async function executeDeleteBill() {
    if (!deleteTarget) return;
    setSaving(true);
    try {
      await apiRequest(`/api/erp/bills/${deleteTarget.id}`, { method: 'DELETE', token });
      onToast(pick(lang, `Deleted bill ${deleteTarget.billNumber}.`, `बिल ${deleteTarget.billNumber} हटाया गया।`), 'info');
      setDeleteTarget(null);
      await onRefreshState();
    } catch (err: unknown) {
      onToast(err instanceof Error ? err.message : 'Delete failed', 'error');
    } finally {
      setSaving(false);
    }
  }

  async function executeReceivePayment() {
    if (!payBill) return;
    setSaving(true);
    try {
      await apiRequest(`/api/erp/bills/${payBill.id}/payments`, {
        method: 'POST',
        token,
        body: {
          amount: Number(payForm.amount),
          date: payForm.date,
          paymentMode: payForm.paymentMode,
          reference: payForm.reference,
          remarks: payForm.remarks,
        },
      });
      onToast(
        pick(
          lang,
          `Payment of ${formatINR(Number(payForm.amount))} posted to ${payBill.billNumber}.`,
          `${payBill.billNumber} पर ${formatINR(Number(payForm.amount))} पेमेंट दर्ज हुआ।`
        ),
        'success'
      );
      setConfirmPay(false);
      setPayBill(null);
      await onRefreshState();
    } catch (err: unknown) {
      onToast(err instanceof Error ? err.message : 'Payment failed', 'error');
    } finally {
      setSaving(false);
    }
  }

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div>
          <h1 className="font-display text-2xl font-semibold text-white">
            {pick(lang, 'Client Billing & Retention', 'क्लाइंट बिलिंग व पेमेंट')}
          </h1>
          <p className="text-sm text-[#9BB0C9] mt-0.5">
            {pick(
              lang,
              'Decimal-safe RA billing with hold %, partial payments, previous outstanding, PDF invoices & WhatsApp reminders.',
              'रिटेंशन होल्ड %, आंशिक पेमेंट, पिछला बकाया, PDF बिल और व्हाट्सएप रिमाइंडर।'
            )}
          </p>
        </div>
        <div className="flex items-center gap-2">
          <button
            type="button"
            onClick={() =>
              exportRowsToExcel(
                `client-bills-${today}`,
                'Client Bills',
                filteredBills.map((b) => ({
                  BillNo: b.billNumber,
                  Date: b.billDate,
                  DueDate: b.dueDate,
                  Site: siteMap.get(b.siteId)?.name ?? '',
                  Client: b.clientName,
                  SqFt: b.sqft,
                  RateINR: b.rate,
                  GrossINR: b.grossAmount,
                  HoldPct: b.holdPercentage,
                  HoldAmountINR: b.holdAmount,
                  AdvanceINR: b.advanceReceived,
                  PaidINR: b.paymentReceived,
                  PrevOutstandingINR: b.previousOutstanding,
                  FinalBalanceINR: b.finalBalance,
                  Status: b.status,
                }))
              )
            }
            className="px-3.5 py-2 rounded-lg border border-white/12 text-xs text-[#9BB0C9] hover:text-white inline-flex items-center gap-1.5 cursor-pointer"
          >
            <Download className="w-3.5 h-3.5" />
            Excel
          </button>
          {canManageBilling && (
            <button
              type="button"
              onClick={openNewBill}
              className="px-4 py-2.5 rounded-lg bg-[#D4AF57] hover:bg-[#E2C26B] text-[#081426] font-semibold text-sm inline-flex items-center gap-1.5 cursor-pointer whitespace-nowrap"
            >
              <Plus className="w-4 h-4" />
              {pick(lang, 'New RA Bill', 'नया बिल बनाएं')}
            </button>
          )}
        </div>
      </div>

      {/* KPI Summary Strip */}
      <div className="grid grid-cols-2 lg:grid-cols-4 divide-y lg:divide-y-0 divide-x divide-white/[0.07] bg-[#11243B] border border-white/[0.08] rounded-xl text-xs">
        <div className="p-4">
          <p className="text-[#9BB0C9]">{pick(lang, 'Gross Billed', 'कुल बिलिंग')}</p>
          <p className="font-mono tabular-nums text-xl font-semibold text-white mt-1">
            {formatINR(summary.gross)}
          </p>
        </div>
        <div className="p-4">
          <p className="text-[#9BB0C9]">{pick(lang, 'Retention / Hold', 'रिटेंशन / होल्ड')}</p>
          <p className="font-mono tabular-nums text-xl font-semibold text-amber-400 mt-1">
            {formatINR(summary.hold)}
          </p>
        </div>
        <div className="p-4">
          <p className="text-[#9BB0C9]">{pick(lang, 'Received (Adv + Pay)', 'कुल प्राप्त')}</p>
          <p className="font-mono tabular-nums text-xl font-semibold text-emerald-400 mt-1">
            {formatINR(summary.received)}
          </p>
        </div>
        <div className="p-4">
          <p className="text-[#9BB0C9]">{pick(lang, 'Pending Balance', 'कुल बकाया')}</p>
          <p className="font-mono tabular-nums text-xl font-semibold text-red-400 mt-1">
            {formatINR(summary.pending)}
          </p>
        </div>
      </div>

      <select
        value={siteFilter}
        onChange={(e) => setSiteFilter(e.target.value)}
        className="px-3.5 py-2 rounded-lg bg-[#11243B] border border-white/[0.08] text-xs text-white focus:outline-none focus:border-[#D4AF57]"
      >
        <option value="ALL">{pick(lang, 'All Sites', 'सभी साइट्स')}</option>
        {sites.map((s) => (
          <option key={s.id} value={s.id}>
            {s.name}
          </option>
        ))}
      </select>

      {/* Bills Table */}
      <div className="bg-[#11243B] border border-white/[0.08] rounded-xl overflow-x-auto">
        <table className="w-full text-xs text-left">
          <thead className="bg-[#0C1C33] text-[#9BB0C9] border-b border-white/[0.08]">
            <tr>
              <th className="py-3.5 px-4">{pick(lang, 'Bill No. / Date', 'बिल नं.')}</th>
              <th className="py-3.5 px-4">{pick(lang, 'Client / Site', 'क्लाइंट / साइट')}</th>
              <th className="py-3.5 px-3 text-right">Area × Rate</th>
              <th className="py-3.5 px-3 text-right">{pick(lang, 'Gross', 'कुल')}</th>
              <th className="py-3.5 px-3 text-right">{pick(lang, 'Hold', 'होल्ड')}</th>
              <th className="py-3.5 px-3 text-right">{pick(lang, 'Received', 'प्राप्त')}</th>
              <th className="py-3.5 px-3 text-right">{pick(lang, 'Balance', 'बाकी')}</th>
              <th className="py-3.5 px-3">{pick(lang, 'Status', 'स्थिति')}</th>
              <th className="py-3.5 px-4 text-right">{pick(lang, 'Actions', 'कार्य')}</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-white/[0.06]">
            {filteredBills.map((b) => {
              const site = siteMap.get(b.siteId);
              const received = addMoney(b.advanceReceived, b.paymentReceived);
              const statusColor =
                b.status === 'paid'
                  ? 'text-emerald-400'
                  : b.status === 'overdue'
                    ? 'text-red-400'
                    : b.status === 'partial'
                      ? 'text-amber-400'
                      : 'text-white';
              const waReminder = `Payment Reminder · ${company.name}\nBill No: ${b.billNumber}\nSite: ${site?.name ?? ''}\nGross Amount: ${formatINR(b.grossAmount)}\nRetention Hold (${b.holdPercentage}%): ${formatINR(b.holdAmount)}\nReceived: ${formatINR(received)}\nPending Balance: ${formatINR(b.finalBalance)}\nDue Date: ${formatShortDate(b.dueDate)}\nThank you.`;

              return (
                <tr key={b.id} className="hover:bg-white/[0.02]">
                  <td className="py-3.5 px-4 whitespace-nowrap">
                    <p className="font-mono text-white font-medium">{b.billNumber}</p>
                    <p className="font-mono text-[11px] text-[#6C839E]">
                      {formatShortDate(b.billDate)} · Due {formatShortDate(b.dueDate)}
                    </p>
                  </td>
                  <td className="py-3.5 px-4">
                    <p className="text-white font-medium">{b.clientName}</p>
                    <p className="text-[11px] text-[#9BB0C9]">{site?.name ?? '—'}</p>
                  </td>
                  <td className="py-3.5 px-3 text-right font-mono tabular-nums text-[#9BB0C9] whitespace-nowrap">
                    {formatNumberIN(b.sqft)} × ₹{b.rate.toFixed(2)}
                  </td>
                  <td className="py-3.5 px-3 text-right font-mono tabular-nums text-white whitespace-nowrap">
                    {formatINR(b.grossAmount)}
                  </td>
                  <td className="py-3.5 px-3 text-right font-mono tabular-nums text-amber-400 whitespace-nowrap">
                    {formatINR(b.holdAmount)} ({b.holdPercentage}%)
                  </td>
                  <td className="py-3.5 px-3 text-right font-mono tabular-nums text-emerald-400 whitespace-nowrap">
                    {formatINR(received)}
                  </td>
                  <td className="py-3.5 px-3 text-right font-mono tabular-nums font-semibold text-[#D4AF57] whitespace-nowrap">
                    {formatINR(b.finalBalance)}
                  </td>
                  <td className={`py-3.5 px-3 font-medium capitalize whitespace-nowrap ${statusColor}`}>
                    {b.status}
                  </td>
                  <td className="py-3.5 px-4 text-right whitespace-nowrap">
                    <div className="inline-flex items-center gap-1.5">
                      {canManageBilling && b.finalBalance > 0 && (
                        <button
                          type="button"
                          onClick={() => {
                            if (!token) {
                              onRequireAuth('Sign in to record a client payment.');
                              return;
                            }
                            setPayBill(b);
                            setPayForm({
                              amount: String(b.finalBalance),
                              date: today,
                              paymentMode: 'bank_transfer',
                              reference: '',
                              remarks: '',
                            });
                          }}
                          className="px-2 py-1 rounded bg-emerald-600/20 hover:bg-emerald-600/35 text-emerald-300 font-medium inline-flex items-center gap-1 cursor-pointer"
                        >
                          <IndianRupee className="w-3 h-3" />
                          Receive
                        </button>
                      )}
                      <button
                        type="button"
                        onClick={() => exportClientBillPDF({ company, bill: b, site })}
                        title="Download Bill PDF"
                        className="p-1.5 text-[#9BB0C9] hover:text-white rounded hover:bg-white/5 cursor-pointer"
                      >
                        <Download className="w-3.5 h-3.5" />
                      </button>
                      <a
                        href={buildWhatsAppHref(waReminder)}
                        target="_blank"
                        rel="noopener noreferrer"
                        title="Send WhatsApp Reminder"
                        className="p-1.5 text-emerald-400 hover:text-emerald-300 rounded hover:bg-white/5"
                      >
                        <MessageCircle className="w-3.5 h-3.5" />
                      </a>
                      {canManageBilling && (
                        <button
                          type="button"
                          onClick={() => openEditBill(b)}
                          title={pick(lang, 'Edit Bill', 'बिल बदलें')}
                          className="p-1.5 text-[#9BB0C9] hover:text-white rounded hover:bg-white/5 cursor-pointer"
                        >
                          <Edit3 className="w-3.5 h-3.5" />
                        </button>
                      )}
                      {canDelete && (
                        <button
                          type="button"
                          onClick={() => {
                            if (!token) {
                              onRequireAuth('Sign in as Owner to delete bills.');
                              return;
                            }
                            setDeleteTarget(b);
                          }}
                          title={pick(lang, 'Delete Bill', 'बिल हटाएं')}
                          className="p-1.5 text-[#9BB0C9] hover:text-red-400 rounded hover:bg-white/5 cursor-pointer"
                        >
                          <Trash2 className="w-3.5 h-3.5" />
                        </button>
                      )}
                    </div>
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>

      {/* Recent Client Payments */}
      {clientPayments.length > 0 && (
        <div className="bg-[#11243B] border border-white/[0.08] rounded-xl p-5 space-y-3">
          <h2 className="font-display text-sm font-semibold text-white">
            {pick(lang, 'Recent Client Receipts', 'प्राप्त क्लाइंट पेमेंट इतिहास')}
          </h2>
          <div className="divide-y divide-white/[0.06] text-xs">
            {clientPayments.slice(0, 8).map((p) => {
              const bill = bills.find((b) => b.id === p.billId);
              return (
                <div key={p.id} className="py-2.5 flex flex-wrap items-center justify-between gap-2">
                  <div>
                    <span className="font-mono text-[#D4AF57]">{bill?.billNumber ?? p.billId}</span>{' '}
                    <span className="text-[#9BB0C9]">
                      · {formatShortDate(p.date)} · {PAYMENT_MODE_LABELS[p.paymentMode].en}
                      {p.reference ? ` (${p.reference})` : ''}
                    </span>
                  </div>
                  <span className="font-mono tabular-nums text-emerald-400 font-semibold">
                    +{formatINR(p.amount)}
                  </span>
                </div>
              );
            })}
          </div>
        </div>
      )}

      {/* New Bill Modal */}
      {billModalOpen && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-[#050D1A]/80 backdrop-blur-sm p-4">
          <div className="w-full max-w-xl bg-[#11243B] border border-white/12 rounded-xl p-6 max-h-[90vh] overflow-y-auto">
            <div className="flex items-center justify-between mb-4">
              <h3 className="font-display text-lg font-semibold text-white">
                {editingBill
                  ? pick(lang, `Edit Bill ${editingBill.billNumber}`, `बिल ${editingBill.billNumber} बदलें`)
                  : pick(lang, 'Create Client RA Bill', 'नया क्लाइंट बिल बनाएं')}
              </h3>
              <button type="button" onClick={() => setBillModalOpen(false)} className="p-1.5 text-[#9BB0C9] hover:text-white cursor-pointer">
                <X className="w-4 h-4" />
              </button>
            </div>
            <form
              onSubmit={(e) => {
                e.preventDefault();
                setConfirmBill(true);
              }}
              className="space-y-4 text-sm"
            >
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                <div>
                  <label className="block text-xs text-[#9BB0C9] mb-1">Site *</label>
                  <select
                    required
                    value={billForm.siteId}
                    onChange={(e) => {
                      const s = siteMap.get(e.target.value);
                      setBillForm({
                        ...billForm,
                        siteId: e.target.value,
                        clientName: s?.clientName ?? billForm.clientName,
                        rate: s ? String(s.contractRate) : billForm.rate,
                      });
                    }}
                    className="w-full px-3 py-2 rounded-lg bg-[#081426] border border-white/12 text-white"
                  >
                    {sites.map((s) => (
                      <option key={s.id} value={s.id}>
                        {s.name}
                      </option>
                    ))}
                  </select>
                </div>
                <div>
                  <label className="block text-xs text-[#9BB0C9] mb-1">Bill Number *</label>
                  <input
                    required
                    value={billForm.billNumber}
                    onChange={(e) => setBillForm({ ...billForm, billNumber: e.target.value })}
                    className="w-full px-3 py-2 rounded-lg bg-[#081426] border border-white/12 text-white font-mono"
                  />
                </div>
                <div className="sm:col-span-2">
                  <label className="block text-xs text-[#9BB0C9] mb-1">Client / Company Name *</label>
                  <input
                    required
                    value={billForm.clientName}
                    onChange={(e) => setBillForm({ ...billForm, clientName: e.target.value })}
                    className="w-full px-3 py-2 rounded-lg bg-[#081426] border border-white/12 text-white"
                  />
                </div>
                <div>
                  <label className="block text-xs text-[#9BB0C9] mb-1">Bill Date *</label>
                  <input
                    type="date"
                    required
                    value={billForm.billDate}
                    onChange={(e) => setBillForm({ ...billForm, billDate: e.target.value })}
                    className="w-full px-3 py-2 rounded-lg bg-[#081426] border border-white/12 text-white font-mono"
                  />
                </div>
                <div>
                  <label className="block text-xs text-[#9BB0C9] mb-1">Due Date *</label>
                  <input
                    type="date"
                    required
                    value={billForm.dueDate}
                    onChange={(e) => setBillForm({ ...billForm, dueDate: e.target.value })}
                    className="w-full px-3 py-2 rounded-lg bg-[#081426] border border-white/12 text-white font-mono"
                  />
                </div>
                <div className="sm:col-span-2">
                  <label className="block text-xs text-[#9BB0C9] mb-1">Work Description *</label>
                  <input
                    required
                    value={billForm.workDescription}
                    onChange={(e) => setBillForm({ ...billForm, workDescription: e.target.value })}
                    placeholder="e.g. Tower B Floors 1–5 interior putty, primer & 2-coat paint"
                    className="w-full px-3 py-2 rounded-lg bg-[#081426] border border-white/12 text-white"
                  />
                </div>
                <div>
                  <label className="block text-xs text-[#9BB0C9] mb-1">Square Feet *</label>
                  <input
                    type="number"
                    required
                    min="1"
                    step="0.01"
                    value={billForm.sqft}
                    onChange={(e) => setBillForm({ ...billForm, sqft: e.target.value })}
                    className="w-full px-3 py-2 rounded-lg bg-[#081426] border border-white/12 text-white font-mono"
                  />
                </div>
                <div>
                  <label className="block text-xs text-[#9BB0C9] mb-1">Rate / Sq.ft (₹) *</label>
                  <input
                    type="number"
                    required
                    min="0.1"
                    step="0.01"
                    value={billForm.rate}
                    onChange={(e) => setBillForm({ ...billForm, rate: e.target.value })}
                    className="w-full px-3 py-2 rounded-lg bg-[#081426] border border-white/12 text-white font-mono"
                  />
                </div>
                <div>
                  <label className="block text-xs text-[#9BB0C9] mb-1">Hold / Retention (%)</label>
                  <input
                    type="number"
                    min="0"
                    max="50"
                    step="0.1"
                    value={billForm.holdPercentage}
                    onChange={(e) => setBillForm({ ...billForm, holdPercentage: e.target.value })}
                    className="w-full px-3 py-2 rounded-lg bg-[#081426] border border-white/12 text-white font-mono"
                  />
                </div>
                <div>
                  <label className="block text-xs text-[#9BB0C9] mb-1">Previous Outstanding (₹)</label>
                  <input
                    type="number"
                    min="0"
                    step="0.01"
                    value={billForm.previousOutstanding}
                    onChange={(e) => setBillForm({ ...billForm, previousOutstanding: e.target.value })}
                    className="w-full px-3 py-2 rounded-lg bg-[#081426] border border-white/12 text-white font-mono"
                  />
                </div>
                <div>
                  <label className="block text-xs text-[#9BB0C9] mb-1">Advance Received (₹)</label>
                  <input
                    type="number"
                    min="0"
                    step="0.01"
                    value={billForm.advanceReceived}
                    onChange={(e) => setBillForm({ ...billForm, advanceReceived: e.target.value })}
                    className="w-full px-3 py-2 rounded-lg bg-[#081426] border border-white/12 text-white font-mono"
                  />
                </div>
                <div>
                  <label className="block text-xs text-[#9BB0C9] mb-1">Initial Payment Received (₹)</label>
                  <input
                    type="number"
                    min="0"
                    step="0.01"
                    value={billForm.paymentReceived}
                    onChange={(e) => setBillForm({ ...billForm, paymentReceived: e.target.value })}
                    className="w-full px-3 py-2 rounded-lg bg-[#081426] border border-white/12 text-white font-mono"
                  />
                </div>
              </div>

              <div className="bg-[#081426] border border-[#D4AF57]/30 rounded-lg p-3.5 text-xs space-y-1.5 font-mono tabular-nums">
                <div className="flex justify-between">
                  <span className="text-[#9BB0C9]">Gross Amount</span>
                  <span className="text-white">{formatINR(billPreview.grossAmount, true)}</span>
                </div>
                <div className="flex justify-between">
                  <span className="text-[#9BB0C9]">Hold Amount ({billForm.holdPercentage}%)</span>
                  <span className="text-amber-400">− {formatINR(billPreview.holdAmount, true)}</span>
                </div>
                <div className="flex justify-between pt-1.5 border-t border-white/10 text-sm font-semibold">
                  <span className="text-[#D4AF57]">Final Net Balance</span>
                  <span className="text-[#D4AF57]">{formatINR(billPreview.finalBalance, true)}</span>
                </div>
              </div>

              <div className="flex justify-end gap-3 pt-2">
                <button
                  type="button"
                  onClick={() => setBillModalOpen(false)}
                  className="px-4 py-2 rounded-lg border border-white/12 text-[#9BB0C9] hover:text-white cursor-pointer"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  className="px-5 py-2 rounded-lg bg-[#D4AF57] hover:bg-[#E2C26B] text-[#081426] font-semibold cursor-pointer"
                >
                  Review & Confirm
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* Receive Client Payment Modal */}
      {payBill && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-[#050D1A]/80 backdrop-blur-sm p-4">
          <div className="w-full max-w-md bg-[#11243B] border border-white/12 rounded-xl p-6">
            <div className="flex items-center justify-between mb-4">
              <div>
                <h3 className="font-display text-lg font-semibold text-white">Receive Client Payment</h3>
                <p className="text-xs text-[#D4AF57]">
                  {payBill.billNumber} · Pending {formatINR(payBill.finalBalance)}
                </p>
              </div>
              <button type="button" onClick={() => setPayBill(null)} className="p-1.5 text-[#9BB0C9] hover:text-white cursor-pointer">
                <X className="w-4 h-4" />
              </button>
            </div>
            <form
              onSubmit={(e) => {
                e.preventDefault();
                setConfirmPay(true);
              }}
              className="space-y-4 text-sm"
            >
              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="block text-xs text-[#9BB0C9] mb-1">Amount Received (₹) *</label>
                  <input
                    type="number"
                    required
                    min="1"
                    step="0.01"
                    value={payForm.amount}
                    onChange={(e) => setPayForm({ ...payForm, amount: e.target.value })}
                    className="w-full px-3 py-2 rounded-lg bg-[#081426] border border-white/12 text-white font-mono"
                  />
                </div>
                <div>
                  <label className="block text-xs text-[#9BB0C9] mb-1">Date *</label>
                  <input
                    type="date"
                    required
                    value={payForm.date}
                    onChange={(e) => setPayForm({ ...payForm, date: e.target.value })}
                    className="w-full px-3 py-2 rounded-lg bg-[#081426] border border-white/12 text-white font-mono"
                  />
                </div>
              </div>
              <div>
                <label className="block text-xs text-[#9BB0C9] mb-1">Payment Mode</label>
                <select
                  value={payForm.paymentMode}
                  onChange={(e) => setPayForm({ ...payForm, paymentMode: e.target.value as PaymentMode })}
                  className="w-full px-3 py-2 rounded-lg bg-[#081426] border border-white/12 text-white"
                >
                  {Object.entries(PAYMENT_MODE_LABELS).map(([k, v]) => (
                    <option key={k} value={k}>
                      {v[lang]}
                    </option>
                  ))}
                </select>
              </div>
              <div>
                <label className="block text-xs text-[#9BB0C9] mb-1">UTR / Reference</label>
                <input
                  value={payForm.reference}
                  onChange={(e) => setPayForm({ ...payForm, reference: e.target.value })}
                  className="w-full px-3 py-2 rounded-lg bg-[#081426] border border-white/12 text-white font-mono"
                />
              </div>
              <div className="flex justify-end gap-3 pt-2">
                <button
                  type="button"
                  onClick={() => setPayBill(null)}
                  className="px-4 py-2 rounded-lg border border-white/12 text-[#9BB0C9] cursor-pointer"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  className="px-5 py-2 rounded-lg bg-[#D4AF57] hover:bg-[#E2C26B] text-[#081426] font-semibold cursor-pointer"
                >
                  Review & Confirm
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      <ConfirmModal
        open={confirmBill}
        lang={lang}
        busy={saving}
        title={editingBill ? pick(lang, 'Confirm Bill Update', 'बिल बदलाव की पुष्टि करें') : pick(lang, 'Confirm New Client Bill', 'नये क्लाइंट बिल की पुष्टि करें')}
        fields={[
          { label: 'Bill No.', value: billForm.billNumber },
          { label: 'Client', value: billForm.clientName },
          { label: 'Gross Amount', value: formatINR(billPreview.grossAmount, true) },
          { label: `Hold (${billForm.holdPercentage}%)`, value: formatINR(billPreview.holdAmount, true) },
          { label: 'Final Balance', value: formatINR(billPreview.finalBalance, true) },
        ]}
        onCancel={() => setConfirmBill(false)}
        onConfirm={() => void executeSaveBill()}
      />

      <ConfirmModal
        open={Boolean(deleteTarget)}
        lang={lang}
        tone="danger"
        busy={saving}
        title={pick(lang, 'Delete Client Bill', 'क्लाइंट बिल हटाएं')}
        description={pick(lang, 'This removes the bill and its linked client payment history.', 'यह बिल और इससे जुड़ा पेमेंट इतिहास हट जाएगा।')}
        fields={
          deleteTarget
            ? [
                { label: 'Bill No.', value: deleteTarget.billNumber },
                { label: 'Client', value: deleteTarget.clientName },
                { label: 'Gross Amount', value: formatINR(deleteTarget.grossAmount) },
              ]
            : []
        }
        onCancel={() => setDeleteTarget(null)}
        onConfirm={() => void executeDeleteBill()}
      />

      <ConfirmModal
        open={confirmPay && Boolean(payBill)}
        lang={lang}
        busy={saving}
        title="Confirm Client Payment Receipt"
        fields={
          payBill
            ? [
                { label: 'Bill No.', value: payBill.billNumber },
                { label: 'Client', value: payBill.clientName },
                { label: 'Amount Received', value: formatINR(Number(payForm.amount) || 0, true) },
                { label: 'Mode', value: PAYMENT_MODE_LABELS[payForm.paymentMode].en },
              ]
            : []
        }
        onCancel={() => setConfirmPay(false)}
        onConfirm={() => void executeReceivePayment()}
      />
    </div>
  );
};
