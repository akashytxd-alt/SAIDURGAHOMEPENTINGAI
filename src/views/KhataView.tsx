import React, { useMemo, useState } from 'react';
import { Download, Lock, MessageCircle, Plus, X } from 'lucide-react';
import { ConfirmModal } from '../components/ConfirmModal';
import { apiRequest } from '../lib/api';
import {
  buildWhatsAppHref,
  exportRowsToExcel,
  exportSalarySlipPDF,
  exportTableToPDF,
} from '../lib/exportDocs';
import {
  addMoney,
  computeWorkerKhata,
  formatINR,
  formatNumberIN,
  getTodayIST,
} from '../shared/finance';
import { PAYMENT_MODE_LABELS, TX_TYPE_LABELS, pick } from '../shared/i18n';
import type {
  AttendanceRecord,
  Company,
  Language,
  MonthlyClosing,
  PaymentMode,
  Site,
  Worker,
  WorkerKhataSummary,
  WorkerTransaction,
  WorkerTransactionType,
} from '../shared/types';

interface KhataViewProps {
  lang: Language;
  token: string | null;
  company: Company;
  sites: Site[];
  workers: Worker[];
  attendance: AttendanceRecord[];
  transactions: WorkerTransaction[];
  monthlyClosings: MonthlyClosing[];
  canRecordAdvance: boolean;
  canRecordPayment: boolean;
  canCloseMonth: boolean;
  onRequireAuth: (reason: string) => void;
  onRefreshState: () => Promise<void>;
  onToast: (msg: string, tone?: 'success' | 'error' | 'info') => void;
}

export const KhataView: React.FC<KhataViewProps> = ({
  lang,
  token,
  company,
  sites,
  workers,
  attendance,
  transactions,
  monthlyClosings,
  canRecordAdvance,
  canRecordPayment,
  canCloseMonth,
  onRequireAuth,
  onRefreshState,
  onToast,
}) => {
  const today = getTodayIST();
  const [siteFilter, setSiteFilter] = useState('ALL');
  const [fromDate, setFromDate] = useState(`${today.slice(0, 7)}-01`);
  const [toDate, setToDate] = useState(today);
  const [allTime, setAllTime] = useState(false);

  const [txModalWorker, setTxModalWorker] = useState<Worker | null>(null);
  const [txForm, setTxForm] = useState({
    type: 'advance' as WorkerTransactionType,
    amount: '',
    date: today,
    paymentMode: 'cash' as PaymentMode,
    reference: '',
    remarks: '',
  });
  const [confirmTx, setConfirmTx] = useState(false);
  const [confirmClosing, setConfirmClosing] = useState(false);
  const [saving, setSaving] = useState(false);
  const [expandedWorkerId, setExpandedWorkerId] = useState<string | null>(null);

  const khatas = useMemo<WorkerKhataSummary[]>(() => {
    return workers
      .filter((w) => (siteFilter === 'ALL' ? true : w.assignedSiteId === siteFilter || attendance.some((a) => a.workerId === w.id && a.siteId === siteFilter)))
      .map((w) =>
        computeWorkerKhata({
          worker: w,
          sites,
          attendance,
          transactions,
          fromDate: allTime ? undefined : fromDate,
          toDate: allTime ? undefined : toDate,
          siteFilterId: siteFilter,
        })
      );
  }, [workers, sites, attendance, transactions, siteFilter, fromDate, toDate, allTime]);

  const totals = useMemo(
    () => ({
      days: khatas.reduce((s, k) => s + k.totalAttendanceDays, 0),
      earned: addMoney(...khatas.map((k) => k.totalEarned)),
      advance: addMoney(...khatas.map((k) => k.totalAdvance)),
      paid: addMoney(...khatas.map((k) => k.totalPaid)),
      deductions: addMoney(...khatas.map((k) => k.deductions)),
      balance: addMoney(...khatas.map((k) => k.remainingBalance)),
    }),
    [khatas]
  );

  const periodLabel = allTime ? 'All Time' : `${fromDate} to ${toDate}`;

  function openTxModal(worker: Worker, defaultType: WorkerTransactionType = 'advance') {
    if (!token) {
      onRequireAuth(pick(lang, 'Sign in to record an advance, salary payment, extra earning, or deduction.', 'लेन-देन दर्ज करने के लिए लॉगिन करें।'));
      return;
    }
    setTxModalWorker(worker);
    setTxForm({
      type: defaultType,
      amount: '',
      date: today,
      paymentMode: worker.hasBankAccount ? 'bank_transfer' : 'cash',
      reference: '',
      remarks: '',
    });
  }

  async function executeTxSave() {
    if (!txModalWorker) return;
    setSaving(true);
    try {
      await apiRequest('/api/erp/transactions', {
        method: 'POST',
        token,
        body: {
          workerId: txModalWorker.id,
          siteId: txModalWorker.assignedSiteId,
          type: txForm.type,
          amount: Number(txForm.amount),
          date: txForm.date,
          paymentMode: txForm.paymentMode,
          reference: txForm.reference,
          remarks: txForm.remarks,
          idempotencyKey: `ui_${txModalWorker.id}_${txForm.type}_${Date.now()}`,
        },
      });
      onToast(
        pick(
          lang,
          `${TX_TYPE_LABELS[txForm.type].en} of ${formatINR(Number(txForm.amount))} saved for ${txModalWorker.fullName}.`,
          `${txModalWorker.fullName} का ${formatINR(Number(txForm.amount))} ${TX_TYPE_LABELS[txForm.type].hi} सेव हुआ।`
        ),
        'success'
      );
      setConfirmTx(false);
      setTxModalWorker(null);
      await onRefreshState();
    } catch (err: unknown) {
      onToast(err instanceof Error ? err.message : 'Save failed', 'error');
    } finally {
      setSaving(false);
    }
  }

  async function executeMonthClose() {
    const month = fromDate.slice(0, 7);
    if (!token) {
      setConfirmClosing(false);
      onRequireAuth('Sign in to close monthly payroll.');
      return;
    }
    setSaving(true);
    try {
      await apiRequest('/api/erp/closings', {
        method: 'POST',
        token,
        body: { month, siteId: siteFilter },
      });
      onToast(pick(lang, `Closed salary ledger for ${month}.`, `${month} की सैलरी क्लोजिंग पूरी हुई।`), 'success');
      setConfirmClosing(false);
      await onRefreshState();
    } catch (err: unknown) {
      onToast(err instanceof Error ? err.message : 'Closing failed', 'error');
    } finally {
      setSaving(false);
    }
  }

  function handleExportExcel() {
    exportRowsToExcel(
      `worker-khata-${allTime ? 'all' : fromDate}`,
      'Worker Khata',
      khatas.map((k) => ({
        WorkerID: k.workerCode,
        WorkerName: k.workerName,
        Site: k.siteName,
        PresentDays: k.presentDays,
        HalfDays: k.halfDays,
        AbsentDays: k.absentDays,
        TotalAttendance: k.totalAttendanceDays,
        DailyWageINR: k.dailyWage,
        TotalEarnedINR: k.totalEarned,
        TotalAdvanceINR: k.totalAdvance,
        TotalPaidINR: k.totalPaid,
        DeductionsINR: k.deductions,
        AdjustmentsINR: k.adjustments,
        NetPayableINR: k.netPayable,
      }))
    );
  }

  function handleExportPDF() {
    exportTableToPDF({
      company,
      filename: `worker-salary-report-${fromDate}`,
      title: 'WORKER KHATA & SALARY STATEMENT',
      subtitle: `Period: ${periodLabel}`,
      orientation: 'landscape',
      summaryLines: [
        { label: 'Total Attendance', value: `${formatNumberIN(totals.days, 1)} days` },
        { label: 'Total Earned', value: formatINR(totals.earned) },
        { label: 'Advances + Paid', value: `${formatINR(totals.advance)} / ${formatINR(totals.paid)}` },
        { label: 'Net Remaining', value: formatINR(totals.balance) },
      ],
      headers: ['Worker', 'Site', 'P', 'H', 'A', 'Total', 'Wage', 'Earned', 'Advance', 'Paid', 'Ded.', 'Net Bal.'],
      rows: khatas.map((k) => [
        `${k.workerName} (${k.workerCode})`,
        k.siteName,
        k.presentDays,
        k.halfDays,
        k.absentDays,
        k.totalAttendanceDays,
        formatINR(k.dailyWage),
        formatINR(k.totalEarned),
        formatINR(k.totalAdvance),
        formatINR(k.totalPaid),
        formatINR(k.deductions),
        formatINR(k.remainingBalance),
      ]),
    });
  }

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div>
          <h1 className="font-display text-2xl font-semibold text-white">
            {pick(lang, 'Worker Khata & Salary Engine', 'वर्कर खाता और सैलरी इंजन')}
          </h1>
          <p className="text-sm text-[#9BB0C9] mt-0.5">
            {pick(
              lang,
              'Earned = (P × Wage) + (H × Wage × 0.5) + Extra · Net = Earned + Adj. − Advances − Paid − Deductions.',
              'कमाई = (P × मजदूरी) + (H × मजदूरी × 0.5) + एक्स्ट्रा · नेट = कमाई + एडज. − एडवांस − पेमेंट − कटौती।'
            )}
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            onClick={handleExportExcel}
            className="px-3.5 py-2 rounded-lg border border-white/12 text-xs text-[#9BB0C9] hover:text-white hover:bg-white/5 inline-flex items-center gap-1.5 cursor-pointer"
          >
            <Download className="w-3.5 h-3.5" />
            Excel
          </button>
          <button
            type="button"
            onClick={handleExportPDF}
            className="px-3.5 py-2 rounded-lg border border-white/12 text-xs text-[#9BB0C9] hover:text-white hover:bg-white/5 inline-flex items-center gap-1.5 cursor-pointer"
          >
            <Download className="w-3.5 h-3.5" />
            PDF
          </button>
          {canCloseMonth && !allTime && (
            <button
              type="button"
              onClick={() => setConfirmClosing(true)}
              className="px-4 py-2 rounded-lg bg-[#D4AF57] hover:bg-[#E2C26B] text-[#081426] font-semibold text-xs inline-flex items-center gap-1.5 cursor-pointer whitespace-nowrap"
            >
              <Lock className="w-3.5 h-3.5" />
              {pick(lang, `Close ${fromDate.slice(0, 7)}`, `${fromDate.slice(0, 7)} क्लोज करें`)}
            </button>
          )}
        </div>
      </div>

      {/* Filters */}
      <div className="flex flex-wrap items-center gap-3">
        <select
          value={siteFilter}
          onChange={(e) => setSiteFilter(e.target.value)}
          className="px-3.5 py-2 rounded-lg bg-[#11243B] border border-white/[0.08] text-xs text-white focus:outline-none focus:border-[#D4AF57]"
        >
          <option value="ALL">{pick(lang, 'All Sites (Combined)', 'सभी साइट्स (संयुक्त)')}</option>
          {sites.map((s) => (
            <option key={s.id} value={s.id}>
              {s.name}
            </option>
          ))}
        </select>

        {!allTime && (
          <>
            <input
              type="date"
              value={fromDate}
              onChange={(e) => setFromDate(e.target.value)}
              className="px-3 py-2 rounded-lg bg-[#11243B] border border-white/[0.08] text-xs text-white font-mono focus:outline-none focus:border-[#D4AF57]"
            />
            <span className="text-xs text-[#6C839E]">to</span>
            <input
              type="date"
              value={toDate}
              onChange={(e) => setToDate(e.target.value)}
              className="px-3 py-2 rounded-lg bg-[#11243B] border border-white/[0.08] text-xs text-white font-mono focus:outline-none focus:border-[#D4AF57]"
            />
          </>
        )}

        <button
          type="button"
          onClick={() => setAllTime(!allTime)}
          className={`px-3 py-2 rounded-lg text-xs border cursor-pointer transition-colors ${
            allTime
              ? 'bg-[#D4AF57] text-[#081426] border-[#D4AF57] font-semibold'
              : 'bg-[#11243B] text-[#9BB0C9] border-white/[0.08] hover:text-white'
          }`}
        >
          {pick(lang, 'All Time Ledger', 'पूरा खाता')}
        </button>
      </div>

      {/* Totals Strip */}
      <div className="grid grid-cols-2 md:grid-cols-3 lg:grid-cols-6 divide-y md:divide-y-0 divide-x divide-white/[0.07] bg-[#11243B] border border-white/[0.08] rounded-xl text-xs">
        <div className="p-4">
          <p className="text-[#9BB0C9]">{pick(lang, 'Total Days', 'कुल दिन')}</p>
          <p className="font-mono tabular-nums text-lg font-semibold text-white mt-1">{formatNumberIN(totals.days, 1)}</p>
        </div>
        <div className="p-4">
          <p className="text-[#9BB0C9]">{pick(lang, 'Total Earned', 'कुल कमाई')}</p>
          <p className="font-mono tabular-nums text-lg font-semibold text-emerald-400 mt-1">{formatINR(totals.earned)}</p>
        </div>
        <div className="p-4">
          <p className="text-[#9BB0C9]">{pick(lang, 'Advances', 'एडवांस')}</p>
          <p className="font-mono tabular-nums text-lg font-semibold text-amber-400 mt-1">{formatINR(totals.advance)}</p>
        </div>
        <div className="p-4">
          <p className="text-[#9BB0C9]">{pick(lang, 'Paid', 'पेमेंट')}</p>
          <p className="font-mono tabular-nums text-lg font-semibold text-white mt-1">{formatINR(totals.paid)}</p>
        </div>
        <div className="p-4">
          <p className="text-[#9BB0C9]">{pick(lang, 'Deductions', 'कटौती')}</p>
          <p className="font-mono tabular-nums text-lg font-semibold text-red-400 mt-1">{formatINR(totals.deductions)}</p>
        </div>
        <div className="p-4">
          <p className="text-[#9BB0C9]">{pick(lang, 'Net Remaining', 'कुल बाकी')}</p>
          <p className="font-mono tabular-nums text-lg font-semibold text-[#D4AF57] mt-1">{formatINR(totals.balance)}</p>
        </div>
      </div>

      {/* Detailed Khata Table */}
      <div className="bg-[#11243B] border border-white/[0.08] rounded-xl overflow-x-auto">
        <table className="w-full text-xs text-left">
          <thead className="bg-[#0C1C33] text-[#9BB0C9] border-b border-white/[0.08]">
            <tr>
              <th className="py-3.5 px-3">{pick(lang, 'Worker', 'वर्कर')}</th>
              <th className="py-3.5 px-3">{pick(lang, 'Site', 'साइट')}</th>
              <th className="py-3.5 px-2 text-right">P</th>
              <th className="py-3.5 px-2 text-right">H</th>
              <th className="py-3.5 px-2 text-right">A</th>
              <th className="py-3.5 px-2 text-right">{pick(lang, 'Days', 'दिन')}</th>
              <th className="py-3.5 px-3 text-right">{pick(lang, 'Wage', 'दर')}</th>
              <th className="py-3.5 px-3 text-right">{pick(lang, 'Earned', 'कमाई')}</th>
              <th className="py-3.5 px-3 text-right">{pick(lang, 'Advance', 'एडवांस')}</th>
              <th className="py-3.5 px-3 text-right">{pick(lang, 'Paid', 'पेमेंट')}</th>
              <th className="py-3.5 px-3 text-right">{pick(lang, 'Ded.', 'कटौती')}</th>
              <th className="py-3.5 px-3 text-right">{pick(lang, 'Net Balance', 'बाकी')}</th>
              <th className="py-3.5 px-3 text-right">{pick(lang, 'Actions', 'कार्य')}</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-white/[0.06]">
            {khatas.map((k) => {
              const worker = workers.find((w) => w.id === k.workerId)!;
              const isExpanded = expandedWorkerId === k.workerId;
              const waText = `Sai Durga Home Painting - Salary Statement (${periodLabel})\nWorker: ${k.workerName} (${k.workerCode})\nAttendance: ${k.totalAttendanceDays} days (${k.presentDays}P, ${k.halfDays}H, ${k.absentDays}A)\nTotal Earned: ${formatINR(k.totalEarned)}\nAdvance: ${formatINR(k.totalAdvance)}\nPaid: ${formatINR(k.totalPaid)}\nDeductions: ${formatINR(k.deductions)}\nNet Payable Balance: ${formatINR(k.remainingBalance)}`;

              return (
                <React.Fragment key={k.workerId}>
                  <tr
                    onClick={() => setExpandedWorkerId(isExpanded ? null : k.workerId)}
                    className="hover:bg-white/[0.025] cursor-pointer"
                  >
                    <td className="py-3 px-3 whitespace-nowrap">
                      <p className="font-medium text-white">{k.workerName}</p>
                      <p className="text-[11px] font-mono text-[#6C839E]">
                        {k.workerCode}
                        {k.siteBreakdown.length > 1 ? ' · Multi-site' : ''}
                      </p>
                    </td>
                    <td className="py-3 px-3 text-[#9BB0C9] whitespace-nowrap">{k.siteName}</td>
                    <td className="py-3 px-2 text-right font-mono tabular-nums text-emerald-400">{k.presentDays}</td>
                    <td className="py-3 px-2 text-right font-mono tabular-nums text-amber-400">{k.halfDays}</td>
                    <td className="py-3 px-2 text-right font-mono tabular-nums text-red-400">{k.absentDays}</td>
                    <td className="py-3 px-2 text-right font-mono tabular-nums text-white font-semibold">
                      {k.totalAttendanceDays.toFixed(1)}
                    </td>
                    <td className="py-3 px-3 text-right font-mono tabular-nums text-[#9BB0C9]">
                      {formatINR(k.dailyWage)}
                    </td>
                    <td className="py-3 px-3 text-right font-mono tabular-nums text-emerald-400">
                      {formatINR(k.totalEarned)}
                    </td>
                    <td className="py-3 px-3 text-right font-mono tabular-nums text-amber-400">
                      {formatINR(k.totalAdvance)}
                    </td>
                    <td className="py-3 px-3 text-right font-mono tabular-nums text-white">
                      {formatINR(k.totalPaid)}
                    </td>
                    <td className="py-3 px-3 text-right font-mono tabular-nums text-red-400">
                      {formatINR(k.deductions)}
                    </td>
                    <td
                      className={`py-3 px-3 text-right font-mono tabular-nums font-semibold ${
                        k.remainingBalance < 0 ? 'text-red-400' : 'text-[#D4AF57]'
                      }`}
                    >
                      {formatINR(k.remainingBalance)}
                    </td>
                    <td className="py-3 px-3 text-right whitespace-nowrap" onClick={(e) => e.stopPropagation()}>
                      <div className="inline-flex items-center gap-1.5">
                        {(canRecordAdvance || canRecordPayment) && (
                          <button
                            type="button"
                            onClick={() => openTxModal(worker, canRecordAdvance ? 'advance' : 'salary_payment')}
                            className="px-2 py-1 rounded bg-[#D4AF57]/15 hover:bg-[#D4AF57]/30 text-[#D4AF57] font-medium inline-flex items-center gap-1 cursor-pointer"
                          >
                            <Plus className="w-3 h-3" />
                            Entry
                          </button>
                        )}
                        <button
                          type="button"
                          onClick={() =>
                            exportSalarySlipPDF({
                              company,
                              worker,
                              khata: k,
                              transactions: transactions.filter((t) => t.workerId === worker.id),
                              periodLabel,
                            })
                          }
                          title="Download Salary Slip PDF"
                          className="p-1.5 text-[#9BB0C9] hover:text-white rounded hover:bg-white/5 cursor-pointer"
                        >
                          <Download className="w-3.5 h-3.5" />
                        </button>
                        <a
                          href={buildWhatsAppHref(waText, worker.mobile)}
                          target="_blank"
                          rel="noopener noreferrer"
                          title="Share on WhatsApp"
                          className="p-1.5 text-emerald-400 hover:text-emerald-300 rounded hover:bg-white/5"
                        >
                          <MessageCircle className="w-3.5 h-3.5" />
                        </a>
                      </div>
                    </td>
                  </tr>
                  {isExpanded && k.siteBreakdown.length > 0 && (
                    <tr className="bg-[#081426]/65">
                      <td colSpan={13} className="px-5 py-3">
                        <p className="text-[11px] font-semibold text-[#D4AF57] mb-2">
                          {pick(lang, 'Site-wise Attendance & Wage History', 'साइट-वार हाजिरी व मजदूरी विवरण')}
                        </p>
                        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-3">
                          {k.siteBreakdown.map((b) => (
                            <div key={b.siteId} className="text-xs border-b border-white/8 pb-2">
                              <p className="text-white font-medium">{b.siteName}</p>
                              <p className="text-[#9BB0C9] font-mono tabular-nums mt-0.5">
                                {b.totalDays}d ({b.presentDays}P · {b.halfDays}H · {b.absentDays}A) · Earned {formatINR(b.earned)}
                              </p>
                              <p className="text-[#6C839E] font-mono tabular-nums">
                                Adv {formatINR(b.advances)} · Paid {formatINR(b.paid)}
                              </p>
                            </div>
                          ))}
                        </div>
                      </td>
                    </tr>
                  )}
                </React.Fragment>
              );
            })}
          </tbody>
        </table>
      </div>

      {/* Monthly Closings History */}
      {monthlyClosings.length > 0 && (
        <div className="bg-[#11243B] border border-white/[0.08] rounded-xl p-5 space-y-3">
          <h2 className="font-display text-sm font-semibold text-white">
            {pick(lang, 'Closed Payroll Periods', 'क्लोज की गई मासिक सैलरी')}
          </h2>
          <div className="divide-y divide-white/[0.06] text-xs">
            {monthlyClosings.map((c) => (
              <div key={c.id} className="py-2.5 flex flex-wrap items-center justify-between gap-3">
                <span className="font-mono text-[#D4AF57] font-semibold">
                  {c.month} · {c.workerCount} workers · Closed by {c.closedByName}
                </span>
                <span className="font-mono tabular-nums text-[#9BB0C9]">
                  Earned {formatINR(c.totalEarned)} · Adv {formatINR(c.totalAdvances)} · Paid {formatINR(c.totalPaid)} · Carried {formatINR(c.totalBalanceCarried)}
                </span>
              </div>
            ))}
          </div>
        </div>
      )}

      {/* Transaction Input Modal */}
      {txModalWorker && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-[#050D1A]/80 backdrop-blur-sm p-4">
          <div className="w-full max-w-md bg-[#11243B] border border-white/12 rounded-xl p-6">
            <div className="flex items-center justify-between mb-4">
              <div>
                <h3 className="font-display text-lg font-semibold text-white">
                  {pick(lang, 'Record Khata Entry', 'खाता एंट्री दर्ज करें')}
                </h3>
                <p className="text-xs text-[#D4AF57]">
                  {txModalWorker.fullName} ({txModalWorker.workerCode})
                </p>
              </div>
              <button type="button" onClick={() => setTxModalWorker(null)} className="p-1.5 text-[#9BB0C9] hover:text-white cursor-pointer">
                <X className="w-4 h-4" />
              </button>
            </div>
            <form
              onSubmit={(e) => {
                e.preventDefault();
                if (!Number(txForm.amount)) return;
                setConfirmTx(true);
              }}
              className="space-y-4 text-sm"
            >
              <div>
                <label className="block text-xs text-[#9BB0C9] mb-1">{pick(lang, 'Transaction Type', 'प्रकार')}</label>
                <select
                  value={txForm.type}
                  onChange={(e) => setTxForm({ ...txForm, type: e.target.value as WorkerTransactionType })}
                  className="w-full px-3.5 py-2 rounded-lg bg-[#081426] border border-white/12 text-white focus:outline-none focus:border-[#D4AF57]"
                >
                  {canRecordAdvance && <option value="advance">Advance Paid</option>}
                  {canRecordPayment && <option value="salary_payment">Salary Payment</option>}
                  {canRecordPayment && <option value="extra_earning">Approved Extra Earning / Overtime</option>}
                  {canRecordPayment && <option value="deduction">Deduction</option>}
                  {canRecordPayment && <option value="adjustment">Approved Adjustment (+/-)</option>}
                </select>
              </div>
              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="block text-xs text-[#9BB0C9] mb-1">{pick(lang, 'Amount (₹) *', 'राशि (₹) *')}</label>
                  <input
                    type="number"
                    required
                    step="0.01"
                    min={txForm.type === 'adjustment' ? undefined : '1'}
                    value={txForm.amount}
                    onChange={(e) => setTxForm({ ...txForm, amount: e.target.value })}
                    className="w-full px-3.5 py-2 rounded-lg bg-[#081426] border border-white/12 text-white font-mono focus:outline-none focus:border-[#D4AF57]"
                  />
                </div>
                <div>
                  <label className="block text-xs text-[#9BB0C9] mb-1">{pick(lang, 'Date', 'तारीख')}</label>
                  <input
                    type="date"
                    required
                    value={txForm.date}
                    onChange={(e) => setTxForm({ ...txForm, date: e.target.value })}
                    className="w-full px-3.5 py-2 rounded-lg bg-[#081426] border border-white/12 text-white font-mono focus:outline-none focus:border-[#D4AF57]"
                  />
                </div>
              </div>
              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="block text-xs text-[#9BB0C9] mb-1">{pick(lang, 'Payment Mode', 'माध्यम')}</label>
                  <select
                    value={txForm.paymentMode}
                    onChange={(e) => setTxForm({ ...txForm, paymentMode: e.target.value as PaymentMode })}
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
                  <label className="block text-xs text-[#9BB0C9] mb-1">{pick(lang, 'Ref / UTR', 'रेफरेंस')}</label>
                  <input
                    value={txForm.reference}
                    onChange={(e) => setTxForm({ ...txForm, reference: e.target.value })}
                    placeholder="Optional"
                    className="w-full px-3.5 py-2 rounded-lg bg-[#081426] border border-white/12 text-white font-mono focus:outline-none focus:border-[#D4AF57]"
                  />
                </div>
              </div>
              <div>
                <label className="block text-xs text-[#9BB0C9] mb-1">{pick(lang, 'Remarks', 'टिप्पणी')}</label>
                <input
                  value={txForm.remarks}
                  onChange={(e) => setTxForm({ ...txForm, remarks: e.target.value })}
                  className="w-full px-3.5 py-2 rounded-lg bg-[#081426] border border-white/12 text-white focus:outline-none focus:border-[#D4AF57]"
                />
              </div>
              <div className="flex justify-end gap-3 pt-2">
                <button
                  type="button"
                  onClick={() => setTxModalWorker(null)}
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

      {/* Two-step Confirmation before Financial Save */}
      <ConfirmModal
        open={confirmTx && Boolean(txModalWorker)}
        lang={lang}
        busy={saving}
        title={pick(lang, 'Confirm Financial Transaction', 'वित्तीय लेन-देन की पुष्टि करें')}
        fields={
          txModalWorker
            ? [
                { label: 'Worker', value: `${txModalWorker.fullName} (${txModalWorker.workerCode})` },
                { label: 'Transaction', value: TX_TYPE_LABELS[txForm.type].en },
                { label: 'Amount', value: formatINR(Number(txForm.amount) || 0) },
                { label: 'Mode', value: PAYMENT_MODE_LABELS[txForm.paymentMode].en },
                { label: 'Date', value: txForm.date },
              ]
            : []
        }
        onCancel={() => setConfirmTx(false)}
        onConfirm={() => void executeTxSave()}
      />

      {/* Monthly Closing Confirmation */}
      <ConfirmModal
        open={confirmClosing}
        lang={lang}
        busy={saving}
        title={pick(lang, `Close Salary Month ${fromDate.slice(0, 7)}?`, `${fromDate.slice(0, 7)} सैलरी क्लोज करें?`)}
        description={pick(
          lang,
          'Creates a locked audit snapshot of total earnings, advances, payments, and net balances carried forward.',
          'कुल कमाई, एडवांस, पेमेंट और बाकी बैलेंस का ऑडिट स्नैपशॉट सेव होगा।'
        )}
        fields={[
          { label: 'Month', value: fromDate.slice(0, 7) },
          { label: 'Total Earned', value: formatINR(totals.earned) },
          { label: 'Total Advances', value: formatINR(totals.advance) },
          { label: 'Total Paid', value: formatINR(totals.paid) },
          { label: 'Balance Carried', value: formatINR(totals.balance) },
        ]}
        onCancel={() => setConfirmClosing(false)}
        onConfirm={() => void executeMonthClose()}
      />
    </div>
  );
};
