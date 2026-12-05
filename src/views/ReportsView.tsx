import React, { useMemo, useState } from 'react';
import { Download, FileSpreadsheet, FileText, MessageCircle, Printer } from 'lucide-react';
import { buildWhatsAppHref, exportRowsToExcel, exportTableToPDF } from '../lib/exportDocs';
import {
  addMoney,
  computeOperationalExpensesTotal,
  computeWorkerKhata,
  formatINR,
  formatNumberIN,
  formatShortDate,
  getTodayIST,
  subMoney,
} from '../shared/finance';
import {
  EXPENSE_CATEGORY_LABELS,
  PAYMENT_MODE_LABELS,
  TX_TYPE_LABELS,
  WORK_CATEGORY_LABELS,
  pick,
} from '../shared/i18n';
import type {
  AttendanceRecord,
  ClientBill,
  ClientPayment,
  Company,
  ExpenseRecord,
  Language,
  Site,
  WorkEntry,
  Worker,
  WorkerTransaction,
} from '../shared/types';

type ReportId =
  | 'daily_attendance'
  | 'monthly_attendance'
  | 'worker_salary'
  | 'worker_khata'
  | 'advance'
  | 'payment'
  | 'site_expense'
  | 'client_billing'
  | 'flat_work'
  | 'monthly_pnl'
  | 'cash_flow'
  | 'outstanding';

const REPORT_CATALOG: Array<{ id: ReportId; en: string; hi: string; restrictSupervisor?: boolean }> = [
  { id: 'daily_attendance', en: '01. Daily Attendance Report', hi: '01. दैनिक हाजिरी रिपोर्ट' },
  { id: 'monthly_attendance', en: '02. Monthly Attendance Report', hi: '02. मासिक हाजिरी रिपोर्ट' },
  { id: 'worker_salary', en: '03. Worker Salary Report', hi: '03. वर्कर सैलरी रिपोर्ट' },
  { id: 'worker_khata', en: '04. Worker Khata Statement', hi: '04. वर्कर खाता स्टेटमेंट' },
  { id: 'advance', en: '05. Advance Report', hi: '05. एडवांस रिपोर्ट' },
  { id: 'payment', en: '06. Payment Report', hi: '06. पेमेंट रिपोर्ट' },
  { id: 'site_expense', en: '07. Site-wise Expense Report', hi: '07. साइट-वार खर्च रिपोर्ट' },
  { id: 'client_billing', en: '08. Client Billing Report', hi: '08. क्लाइंट बिलिंग रिपोर्ट', restrictSupervisor: true },
  { id: 'flat_work', en: '09. Flat-wise Work Report', hi: '09. फ्लैट-वार काम रिपोर्ट' },
  { id: 'monthly_pnl', en: '10. Monthly Profit & Loss', hi: '10. मासिक लाभ-हानि रिपोर्ट', restrictSupervisor: true },
  { id: 'cash_flow', en: '11. Cash Flow Report', hi: '11. कैश फ्लो रिपोर्ट', restrictSupervisor: true },
  { id: 'outstanding', en: '12. Outstanding Payments', hi: '12. बकाया पेमेंट रिपोर्ट' },
];

interface ReportsViewProps {
  lang: Language;
  company: Company;
  sites: Site[];
  workers: Worker[];
  attendance: AttendanceRecord[];
  transactions: WorkerTransaction[];
  expenses: ExpenseRecord[];
  workEntries: WorkEntry[];
  bills: ClientBill[];
  clientPayments: ClientPayment[];
  isSupervisor: boolean;
}

export const ReportsView: React.FC<ReportsViewProps> = ({
  lang,
  company,
  sites,
  workers,
  attendance,
  transactions,
  expenses,
  workEntries,
  bills,
  clientPayments,
  isSupervisor,
}) => {
  const today = getTodayIST();
  const [activeId, setActiveId] = useState<ReportId>('worker_salary');
  const [siteFilter, setSiteFilter] = useState('ALL');
  const [date, setDate] = useState(today);
  const [month, setMonth] = useState(today.slice(0, 7));

  const siteMap = useMemo(() => new Map(sites.map((s) => [s.id, s.name])), [sites]);
  const workerMap = useMemo(() => new Map(workers.map((w) => [w.id, w])), [workers]);

  const availableReports = REPORT_CATALOG.filter((r) => !(isSupervisor && r.restrictSupervisor));

  const built = useMemo<{
    title: string;
    subtitle: string;
    headers: string[];
    rows: Array<Array<string | number>>;
    summary: Array<{ label: string; value: string }>;
  }>(() => {
    const matchSite = (sid: string) => siteFilter === 'ALL' || sid === siteFilter;
    const siteLabel = siteFilter === 'ALL' ? 'All Sites' : siteMap.get(siteFilter) ?? siteFilter;

    switch (activeId) {
      case 'daily_attendance': {
        const list = workers.filter((w) => w.status === 'active' && matchSite(w.assignedSiteId));
        const recs = attendance.filter((a) => a.date === date && matchSite(a.siteId));
        const map = new Map(recs.map((a) => [a.workerId, a]));
        const p = recs.filter((a) => a.status === 'P').length;
        const h = recs.filter((a) => a.status === 'H').length;
        const ab = recs.filter((a) => a.status === 'A').length;
        return {
          title: pick(lang, 'Daily Attendance Report', 'दैनिक हाजिरी रिपोर्ट'),
          subtitle: `${siteLabel} · ${formatShortDate(date)}`,
          summary: [
            { label: 'Present', value: String(p) },
            { label: 'Half Day', value: String(h) },
            { label: 'Absent', value: String(ab) },
            { label: 'Unmarked', value: String(Math.max(0, list.length - recs.length)) },
          ],
          headers: ['ID', 'Worker', 'Site', 'Status', 'Day Value', 'Marked By'],
          rows: list.map((w) => {
            const r = map.get(w.id);
            return [
              w.workerCode,
              w.fullName,
              siteMap.get(w.assignedSiteId) ?? '',
              r?.status ?? 'UNMARKED',
              r ? r.dayValue : 0,
              r?.markedByName ?? '-',
            ];
          }),
        };
      }

      case 'monthly_attendance': {
        const khatas = workers
          .filter((w) => matchSite(w.assignedSiteId))
          .map((w) =>
            computeWorkerKhata({
              worker: w,
              sites,
              attendance,
              transactions,
              fromDate: `${month}-01`,
              toDate: `${month}-31`,
              siteFilterId: siteFilter,
            })
          );
        return {
          title: pick(lang, 'Monthly Attendance Report', 'मासिक हाजिरी रिपोर्ट'),
          subtitle: `${siteLabel} · ${month}`,
          summary: [
            { label: 'Workers', value: String(khatas.length) },
            { label: 'Total Present', value: String(khatas.reduce((s, k) => s + k.presentDays, 0)) },
            { label: 'Total Half-Day', value: String(khatas.reduce((s, k) => s + k.halfDays, 0)) },
            { label: 'Effective Days', value: formatNumberIN(khatas.reduce((s, k) => s + k.totalAttendanceDays, 0), 1) },
          ],
          headers: ['ID', 'Worker', 'Site', 'Present', 'Half Day', 'Absent', 'Effective Days'],
          rows: khatas.map((k) => [
            k.workerCode,
            k.workerName,
            k.siteName,
            k.presentDays,
            k.halfDays,
            k.absentDays,
            k.totalAttendanceDays.toFixed(1),
          ]),
        };
      }

      case 'worker_salary':
      case 'worker_khata': {
        const isAll = activeId === 'worker_khata';
        const khatas = workers
          .filter((w) => matchSite(w.assignedSiteId))
          .map((w) =>
            computeWorkerKhata({
              worker: w,
              sites,
              attendance,
              transactions,
              fromDate: isAll ? undefined : `${month}-01`,
              toDate: isAll ? undefined : `${month}-31`,
              siteFilterId: siteFilter,
            })
          );
        return {
          title: isAll
            ? pick(lang, 'Worker Khata Statement (All Time)', 'वर्कर खाता स्टेटमेंट')
            : pick(lang, 'Worker Salary Report', 'वर्कर सैलरी रिपोर्ट'),
          subtitle: `${siteLabel} · ${isAll ? 'Cumulative Ledger' : month}`,
          summary: [
            { label: 'Total Earned', value: formatINR(addMoney(...khatas.map((k) => k.totalEarned))) },
            { label: 'Advances', value: formatINR(addMoney(...khatas.map((k) => k.totalAdvance))) },
            { label: 'Paid', value: formatINR(addMoney(...khatas.map((k) => k.totalPaid))) },
            { label: 'Net Payable', value: formatINR(addMoney(...khatas.map((k) => k.remainingBalance))) },
          ],
          headers: ['ID', 'Worker', 'Site', 'Days', 'Wage', 'Earned', 'Advance', 'Paid', 'Ded.', 'Net Balance'],
          rows: khatas.map((k) => [
            k.workerCode,
            k.workerName,
            k.siteName,
            k.totalAttendanceDays.toFixed(1),
            formatINR(k.dailyWage),
            formatINR(k.totalEarned),
            formatINR(k.totalAdvance),
            formatINR(k.totalPaid),
            formatINR(k.deductions),
            formatINR(k.remainingBalance),
          ]),
        };
      }

      case 'advance':
      case 'payment': {
        const targetType = activeId === 'advance' ? 'advance' : 'salary_payment';
        const list = transactions.filter(
          (t) => t.type === targetType && matchSite(t.siteId) && t.date.startsWith(month)
        );
        const total = addMoney(...list.map((t) => t.amount));
        return {
          title:
            targetType === 'advance'
              ? pick(lang, 'Worker Advance Report', 'एडवांस रिपोर्ट')
              : pick(lang, 'Worker Salary Payment Report', 'पेमेंट रिपोर्ट'),
          subtitle: `${siteLabel} · ${month}`,
          summary: [
            { label: 'Entries', value: String(list.length) },
            { label: 'Total Amount', value: formatINR(total) },
          ],
          headers: ['Receipt', 'Date', 'Worker', 'Site', 'Mode', 'Ref', 'Amount'],
          rows: list.map((t) => [
            t.receiptNo,
            formatShortDate(t.date),
            workerMap.get(t.workerId)?.fullName ?? t.workerId,
            siteMap.get(t.siteId) ?? '',
            PAYMENT_MODE_LABELS[t.paymentMode].en,
            t.reference || '-',
            formatINR(t.amount),
          ]),
        };
      }

      case 'site_expense': {
        const list = expenses.filter((e) => matchSite(e.siteId) && e.date.startsWith(month));
        const opTotal = computeOperationalExpensesTotal(list);
        return {
          title: pick(lang, 'Site-wise Expense Report', 'साइट-वार खर्च रिपोर्ट'),
          subtitle: `${siteLabel} · ${month}`,
          summary: [
            { label: 'Entries', value: String(list.length) },
            { label: 'Operational Total', value: formatINR(opTotal) },
          ],
          headers: ['Date', 'Site', 'Category', 'Description', 'Mode', 'Amount'],
          rows: list.map((e) => [
            formatShortDate(e.date),
            siteMap.get(e.siteId) ?? '',
            EXPENSE_CATEGORY_LABELS[e.category].en,
            e.description,
            PAYMENT_MODE_LABELS[e.paymentMode].en,
            formatINR(e.amount),
          ]),
        };
      }

      case 'client_billing': {
        const list = bills.filter((b) => matchSite(b.siteId));
        return {
          title: pick(lang, 'Client Billing Report', 'क्लाइंट बिलिंग रिपोर्ट'),
          subtitle: siteLabel,
          summary: [
            { label: 'Gross Billed', value: formatINR(addMoney(...list.map((b) => b.grossAmount))) },
            { label: 'Retention Hold', value: formatINR(addMoney(...list.map((b) => b.holdAmount))) },
            { label: 'Received', value: formatINR(addMoney(...list.map((b) => addMoney(b.advanceReceived, b.paymentReceived)))) },
            { label: 'Pending', value: formatINR(addMoney(...list.filter((b) => b.finalBalance > 0).map((b) => b.finalBalance))) },
          ],
          headers: ['Bill No.', 'Site', 'Client', 'Sq.ft', 'Gross', 'Hold', 'Received', 'Balance', 'Status'],
          rows: list.map((b) => [
            b.billNumber,
            siteMap.get(b.siteId) ?? '',
            b.clientName,
            formatNumberIN(b.sqft),
            formatINR(b.grossAmount),
            formatINR(b.holdAmount),
            formatINR(addMoney(b.advanceReceived, b.paymentReceived)),
            formatINR(b.finalBalance),
            b.status.toUpperCase(),
          ]),
        };
      }

      case 'flat_work': {
        const list = workEntries.filter((w) => matchSite(w.siteId));
        return {
          title: pick(lang, 'Flat-wise Painting Work Report', 'फ्लैट-वार काम रिपोर्ट'),
          subtitle: siteLabel,
          summary: [
            { label: 'Entries', value: String(list.length) },
            { label: 'Total Sq.ft', value: formatNumberIN(list.reduce((s, w) => s + w.sqft, 0)) },
            { label: 'Work Value', value: formatINR(addMoney(...list.map((w) => w.totalAmount))) },
          ],
          headers: ['Site', 'Tower / Flat', 'Category', 'Sq.ft', 'Rate', 'Amount', 'Status'],
          rows: list.map((w) => [
            siteMap.get(w.siteId) ?? '',
            `${w.tower} · ${w.floor} · ${w.flatNumber}`,
            WORK_CATEGORY_LABELS[w.category].en,
            formatNumberIN(w.sqft),
            `₹${w.ratePerSqft.toFixed(2)}`,
            formatINR(w.totalAmount),
            w.status,
          ]),
        };
      }

      case 'monthly_pnl': {
        const sList = siteFilter === 'ALL' ? sites : sites.filter((s) => s.id === siteFilter);
        const rows = sList.map((s) => {
          const rev = addMoney(
            ...bills.filter((b) => b.siteId === s.id && b.billDate.startsWith(month)).map((b) => b.grossAmount)
          );
          const laborEarned = addMoney(
            ...workers.map(
              (w) =>
                computeWorkerKhata({
                  worker: w,
                  sites,
                  attendance,
                  transactions,
                  fromDate: `${month}-01`,
                  toDate: `${month}-31`,
                  siteFilterId: s.id,
                }).totalEarned
            )
          );
          const opExp = computeOperationalExpensesTotal(
            expenses.filter((e) => e.siteId === s.id && e.date.startsWith(month))
          );
          const net = subMoney(rev, addMoney(laborEarned, opExp));
          return { site: s.name, rev, laborEarned, opExp, net };
        });
        const totRev = addMoney(...rows.map((r) => r.rev));
        const totLab = addMoney(...rows.map((r) => r.laborEarned));
        const totExp = addMoney(...rows.map((r) => r.opExp));
        const totNet = subMoney(totRev, addMoney(totLab, totExp));
        return {
          title: pick(lang, 'Monthly Profit & Loss (Accrual — Zero Double Count)', 'मासिक लाभ-हानि रिपोर्ट'),
          subtitle: `${siteLabel} · ${month} · Uses salary earned (not advances/payments twice)`,
          summary: [
            { label: 'Billed Revenue', value: formatINR(totRev) },
            { label: 'Labour Liability', value: formatINR(totLab) },
            { label: 'Operational Exp.', value: formatINR(totExp) },
            { label: 'Est. Net P&L', value: formatINR(totNet) },
          ],
          headers: ['Site', 'Billed Revenue', 'Labour Salary Earned', 'Operational Expenses', 'Net Profit / Loss'],
          rows: rows.map((r) => [
            r.site,
            formatINR(r.rev),
            formatINR(r.laborEarned),
            formatINR(r.opExp),
            formatINR(r.net),
          ]),
        };
      }

      case 'cash_flow': {
        const inflows = clientPayments
          .filter((p) => matchSite(p.siteId) && p.date.startsWith(month))
          .map((p) => ({
            date: p.date,
            dir: 'INFLOW',
            site: siteMap.get(p.siteId) ?? '',
            desc: `Client receipt (${p.reference || p.paymentMode})`,
            amount: p.amount,
          }));
        const txOut = transactions
          .filter((t) => (t.type === 'advance' || t.type === 'salary_payment') && matchSite(t.siteId) && t.date.startsWith(month))
          .map((t) => ({
            date: t.date,
            dir: 'OUTFLOW',
            site: siteMap.get(t.siteId) ?? '',
            desc: `${TX_TYPE_LABELS[t.type].en} · ${workerMap.get(t.workerId)?.fullName ?? ''}`,
            amount: -t.amount,
          }));
        const expOut = expenses
          .filter((e) => !(e.category === 'advance' && e.linkedTransactionId) && matchSite(e.siteId) && e.date.startsWith(month))
          .map((e) => ({
            date: e.date,
            dir: 'OUTFLOW',
            site: siteMap.get(e.siteId) ?? '',
            desc: `${EXPENSE_CATEGORY_LABELS[e.category].en} · ${e.description}`,
            amount: -e.amount,
          }));
        const merged = [...inflows, ...txOut, ...expOut].sort((a, b) => b.date.localeCompare(a.date));
        const totIn = addMoney(...inflows.map((i) => i.amount));
        const totOut = addMoney(...txOut.map((x) => Math.abs(x.amount)), ...expOut.map((x) => Math.abs(x.amount)));
        return {
          title: pick(lang, 'Cash Flow Statement', 'कैश फ्लो रिपोर्ट'),
          subtitle: `${siteLabel} · ${month}`,
          summary: [
            { label: 'Cash Inflow', value: formatINR(totIn) },
            { label: 'Cash Outflow', value: formatINR(totOut) },
            { label: 'Net Cash Flow', value: formatINR(subMoney(totIn, totOut)) },
          ],
          headers: ['Date', 'Type', 'Site', 'Particulars', 'Amount'],
          rows: merged.map((m) => [
            formatShortDate(m.date),
            m.dir,
            m.site,
            m.desc,
            formatINR(m.amount),
          ]),
        };
      }

      case 'outstanding': {
        const workerDues = workers
          .filter((w) => matchSite(w.assignedSiteId))
          .map((w) => {
            const k = computeWorkerKhata({ worker: w, sites, attendance, transactions });
            return { party: `${w.fullName} (${w.workerCode})`, kind: 'Worker Payable', site: k.siteName, amount: k.remainingBalance };
          })
          .filter((r) => r.amount !== 0);
        const clientDues = isSupervisor
          ? []
          : bills
              .filter((b) => matchSite(b.siteId) && b.finalBalance > 0)
              .map((b) => ({
                party: `${b.clientName} (${b.billNumber})`,
                kind: 'Client Receivable',
                site: siteMap.get(b.siteId) ?? '',
                amount: b.finalBalance,
              }));
        const all = [...clientDues, ...workerDues];
        return {
          title: pick(lang, 'Outstanding Payment Report', 'बकाया पेमेंट रिपोर्ट'),
          subtitle: `${siteLabel} · Receivables & Worker Balances`,
          summary: [
            { label: 'Client Receivable', value: formatINR(addMoney(...clientDues.map((c) => c.amount))) },
            { label: 'Worker Payable', value: formatINR(addMoney(...workerDues.filter((w) => w.amount > 0).map((w) => w.amount))) },
            { label: 'Worker Excess Adv.', value: formatINR(Math.abs(addMoney(...workerDues.filter((w) => w.amount < 0).map((w) => w.amount)))) },
          ],
          headers: ['Category', 'Party / Bill', 'Site', 'Balance'],
          rows: all.map((r) => [r.kind, r.party, r.site, formatINR(r.amount)]),
        };
      }
    }
  }, [activeId, siteFilter, date, month, sites, workers, attendance, transactions, expenses, workEntries, bills, clientPayments, siteMap, workerMap, lang, isSupervisor]);

  function handleExcel() {
    const objRows = built.rows.map((r) => {
      const obj: Record<string, string | number> = {};
      built.headers.forEach((h, i) => {
        obj[h] = r[i] ?? '';
      });
      return obj;
    });
    exportRowsToExcel(`${activeId}-${month}`, built.title.slice(0, 28), objRows);
  }

  function handlePDF() {
    exportTableToPDF({
      company,
      filename: `${activeId}-${month}`,
      title: built.title.toUpperCase(),
      subtitle: built.subtitle,
      headers: built.headers,
      rows: built.rows,
      summaryLines: built.summary,
      orientation: built.headers.length >= 7 ? 'landscape' : 'portrait',
    });
  }

  const waSummary = `${company.name}\n${built.title}\n${built.subtitle}\n${built.summary
    .map((s) => `${s.label}: ${s.value}`)
    .join('\n')}`;

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-4 no-print">
        <div>
          <h1 className="font-display text-2xl font-semibold text-white">
            {pick(lang, 'Reports & Analytics', 'रिपोर्ट्स और एनालिटिक्स')}
          </h1>
          <p className="text-sm text-[#9BB0C9] mt-0.5">
            {pick(
              lang,
              '12 bilingual contractor reports exportable to Excel (.xlsx), A4 PDF, print, and WhatsApp.',
              '12 हिंदी/अंग्रेज़ी रिपोर्ट्स — Excel, PDF, प्रिंट A4 और व्हाट्सएप शेयर।'
            )}
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            onClick={handleExcel}
            className="px-3.5 py-2 rounded-lg bg-[#D4AF57] hover:bg-[#E2C26B] text-[#081426] font-semibold text-xs inline-flex items-center gap-1.5 cursor-pointer whitespace-nowrap"
          >
            <FileSpreadsheet className="w-3.5 h-3.5" />
            Excel (.xlsx)
          </button>
          <button
            type="button"
            onClick={handlePDF}
            className="px-3.5 py-2 rounded-lg border border-white/15 hover:bg-white/5 text-white text-xs inline-flex items-center gap-1.5 cursor-pointer whitespace-nowrap"
          >
            <FileText className="w-3.5 h-3.5" />
            PDF
          </button>
          <button
            type="button"
            onClick={() => window.print()}
            className="px-3.5 py-2 rounded-lg border border-white/15 hover:bg-white/5 text-[#9BB0C9] hover:text-white text-xs inline-flex items-center gap-1.5 cursor-pointer whitespace-nowrap"
          >
            <Printer className="w-3.5 h-3.5" />
            A4 Print
          </button>
          <a
            href={buildWhatsAppHref(waSummary)}
            target="_blank"
            rel="noopener noreferrer"
            className="px-3.5 py-2 rounded-lg border border-emerald-500/35 text-emerald-400 hover:bg-emerald-500/10 text-xs inline-flex items-center gap-1.5 whitespace-nowrap"
          >
            <MessageCircle className="w-3.5 h-3.5" />
            WhatsApp
          </a>
        </div>
      </div>

      <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-start">
        {/* Report Selector Sidebar */}
        <div className="lg:col-span-3 bg-[#11243B] border border-white/[0.08] rounded-xl p-2 space-y-0.5 no-print">
          {availableReports.map((r) => (
            <button
              key={r.id}
              type="button"
              onClick={() => setActiveId(r.id)}
              className={`w-full text-left px-3 py-2.5 rounded-lg text-xs transition-colors cursor-pointer ${
                activeId === r.id
                  ? 'bg-[#D4AF57]/15 text-[#D4AF57] font-semibold'
                  : 'text-[#9BB0C9] hover:text-white hover:bg-white/[0.03]'
              }`}
            >
              {lang === 'hi' ? r.hi : r.en}
            </button>
          ))}
        </div>

        {/* Report Preview Pane */}
        <div className="lg:col-span-9 space-y-4">
          <div className="flex flex-wrap items-center gap-3 no-print">
            <select
              value={siteFilter}
              onChange={(e) => setSiteFilter(e.target.value)}
              className="px-3.5 py-2 rounded-lg bg-[#11243B] border border-white/[0.08] text-xs text-white"
            >
              <option value="ALL">{pick(lang, 'All Sites', 'सभी साइट्स')}</option>
              {sites.map((s) => (
                <option key={s.id} value={s.id}>
                  {s.name}
                </option>
              ))}
            </select>

            {activeId === 'daily_attendance' ? (
              <input
                type="date"
                value={date}
                onChange={(e) => setDate(e.target.value)}
                className="px-3 py-2 rounded-lg bg-[#11243B] border border-white/[0.08] text-xs text-white font-mono"
              />
            ) : (
              <input
                type="month"
                value={month}
                onChange={(e) => setMonth(e.target.value)}
                className="px-3 py-2 rounded-lg bg-[#11243B] border border-white/[0.08] text-xs text-white font-mono"
              />
            )}
          </div>

          <div className="bg-[#11243B] border border-white/[0.08] rounded-xl overflow-hidden">
            <div className="p-5 border-b border-white/[0.08] flex flex-wrap items-start justify-between gap-4">
              <div>
                <p className="text-xs text-[#D4AF57]">{company.name} · {company.city}</p>
                <h2 className="font-display text-lg font-semibold text-white mt-0.5">{built.title}</h2>
                <p className="text-xs text-[#9BB0C9]">{built.subtitle}</p>
              </div>
              <button
                type="button"
                onClick={handlePDF}
                className="no-print text-xs text-[#D4AF57] hover:text-[#EDD699] inline-flex items-center gap-1 cursor-pointer"
              >
                <Download className="w-3.5 h-3.5" />
                Download PDF
              </button>
            </div>

            {built.summary.length > 0 && (
              <div
                className={`grid grid-cols-2 ${
                  built.summary.length <= 1
                    ? 'sm:grid-cols-1'
                    : built.summary.length === 2
                      ? 'sm:grid-cols-2'
                      : built.summary.length === 3
                        ? 'sm:grid-cols-3'
                        : 'sm:grid-cols-4'
                } divide-y sm:divide-y-0 divide-x divide-white/[0.07] bg-[#0C1C33] border-b border-white/[0.08] text-xs`}
              >
                {built.summary.map((s, i) => (
                  <div key={i} className="p-3.5">
                    <p className="text-[#9BB0C9]">{s.label}</p>
                    <p className="font-mono tabular-nums text-base font-semibold text-[#D4AF57] mt-0.5">
                      {s.value}
                    </p>
                  </div>
                ))}
              </div>
            )}

            <div className="overflow-x-auto">
              <table className="w-full text-xs text-left">
                <thead className="bg-[#0C1C33]/70 text-[#9BB0C9] border-b border-white/[0.08]">
                  <tr>
                    {built.headers.map((h) => (
                      <th key={h} className="py-3 px-4 whitespace-nowrap">
                        {h}
                      </th>
                    ))}
                  </tr>
                </thead>
                <tbody className="divide-y divide-white/[0.06]">
                  {built.rows.length === 0 ? (
                    <tr>
                      <td colSpan={built.headers.length} className="py-10 text-center text-[#9BB0C9]">
                        {pick(lang, 'No records found for this period.', 'इस अवधि के लिए कोई रिकॉर्ड नहीं मिला।')}
                      </td>
                    </tr>
                  ) : (
                    built.rows.map((row, idx) => (
                      <tr key={idx} className="hover:bg-white/[0.02]">
                        {row.map((cell, cIdx) => (
                          <td
                            key={cIdx}
                            className={`py-2.5 px-4 whitespace-nowrap ${
                              String(cell).startsWith('₹') || String(cell).startsWith('-₹')
                                ? 'font-mono tabular-nums text-white'
                                : cIdx === 0
                                  ? 'font-medium text-white'
                                  : 'text-[#9BB0C9]'
                            }`}
                          >
                            {cell}
                          </td>
                        ))}
                      </tr>
                    ))
                  )}
                </tbody>
              </table>
            </div>
          </div>
        </div>
      </div>
    </div>
  );
};
