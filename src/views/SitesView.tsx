import React, { useMemo, useState } from 'react';
import { ArrowLeft, Building2, Download, Edit3, Plus, Trash2, X } from 'lucide-react';
import { ConfirmModal } from '../components/ConfirmModal';
import { apiRequest, ApiError } from '../lib/api';
import { exportRowsToExcel, exportTableToPDF } from '../lib/exportDocs';
import {
  addMoney,
  computeOperationalExpensesTotal,
  formatINR,
  formatNumberIN,
  formatShortDate,
  getTodayIST,
  mulMoney,
  subMoney,
} from '../shared/finance';
import { EXPENSE_CATEGORY_LABELS, SITE_STATUS_LABELS, WORK_CATEGORY_LABELS, pick } from '../shared/i18n';
import type {
  AttendanceRecord,
  ClientBill,
  Company,
  ExpenseRecord,
  Language,
  Site,
  SiteStatus,
  WorkEntry,
  Worker,
  WorkerTransaction,
} from '../shared/types';

interface SitesViewProps {
  lang: Language;
  token: string | null;
  company: Company;
  sites: Site[];
  workers: Worker[];
  attendance: AttendanceRecord[];
  transactions: WorkerTransaction[];
  expenses: ExpenseRecord[];
  workEntries: WorkEntry[];
  bills: ClientBill[];
  focusedSiteId: string | null;
  onFocusSite: (id: string | null) => void;
  canManageSites: boolean;
  canDelete: boolean;
  isSupervisor: boolean;
  onRequireAuth: (reason: string) => void;
  onRefreshState: () => Promise<void>;
  onToast: (msg: string, tone?: 'success' | 'error' | 'info') => void;
}

const emptyForm = () => ({
  name: '',
  clientName: '',
  location: '',
  startDate: getTodayIST(),
  contractRate: '0',
  estimatedSqft: '0',
  workDescription: '',
  supervisorName: '',
  supervisorPhone: '',
  status: 'active' as SiteStatus,
});

export const SitesView: React.FC<SitesViewProps> = ({
  lang,
  token,
  company,
  sites,
  workers,
  attendance,
  transactions,
  expenses,
  workEntries,
  bills,
  focusedSiteId,
  onFocusSite,
  canManageSites,
  canDelete,
  isSupervisor,
  onRequireAuth,
  onRefreshState,
  onToast,
}) => {
  const [statusFilter, setStatusFilter] = useState<'all' | SiteStatus>('all');
  const [modalOpen, setModalOpen] = useState(false);
  const [editingSite, setEditingSite] = useState<Site | null>(null);
  const [deleteTarget, setDeleteTarget] = useState<Site | null>(null);
  const [form, setForm] = useState(emptyForm);
  const [saving, setSaving] = useState(false);
  const [detailTab, setDetailTab] = useState<'workers' | 'expenses' | 'work' | 'bills'>('workers');

  const today = getTodayIST();
  const currentMonth = today.slice(0, 7);

  const visibleSites = useMemo(() => {
    return sites.filter((s) => (statusFilter === 'all' ? true : s.status === statusFilter));
  }, [sites, statusFilter]);

  const focusedSite = useMemo(
    () => (focusedSiteId ? sites.find((s) => s.id === focusedSiteId) ?? null : null),
    [sites, focusedSiteId]
  );

  function openAdd() {
    if (!token) {
      onRequireAuth(pick(lang, 'Sign in as Owner or Admin to add a new construction site.', 'नई साइट जोड़ने के लिए लॉगिन करें।'));
      return;
    }
    setEditingSite(null);
    setForm(emptyForm());
    setModalOpen(true);
  }

  function openEdit(site: Site) {
    if (!token) {
      onRequireAuth(pick(lang, 'Sign in to edit site details.', 'साइट विवरण बदलने के लिए लॉगिन करें।'));
      return;
    }
    setEditingSite(site);
    setForm({
      name: site.name,
      clientName: site.clientName,
      location: site.location,
      startDate: site.startDate,
      contractRate: String(site.contractRate),
      estimatedSqft: String(site.estimatedSqft),
      workDescription: site.workDescription,
      supervisorName: site.supervisorName,
      supervisorPhone: site.supervisorPhone,
      status: site.status,
    });
    setModalOpen(true);
  }

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    setSaving(true);
    try {
      const payload = {
        ...form,
        contractRate: Number(form.contractRate) || 0,
        estimatedSqft: Number(form.estimatedSqft) || 0,
      };
      if (editingSite) {
        await apiRequest(`/api/erp/sites/${editingSite.id}`, {
          method: 'PUT',
          token,
          body: payload,
        });
        onToast(pick(lang, 'Site updated.', 'साइट अपडेट हो गई।'), 'success');
      } else {
        await apiRequest('/api/erp/sites', {
          method: 'POST',
          token,
          body: payload,
        });
        onToast(pick(lang, 'New site created.', 'नई साइट जोड़ी गई।'), 'success');
      }
      setModalOpen(false);
      await onRefreshState();
    } catch (err: unknown) {
      if (err instanceof ApiError && err.status === 401) {
        onRequireAuth('Sign in required.');
      } else {
        onToast(err instanceof Error ? err.message : 'Save failed', 'error');
      }
    } finally {
      setSaving(false);
    }
  }

  function requestDelete(site: Site) {
    if (!token) {
      onRequireAuth(pick(lang, 'Sign in as Owner to delete a project/site.', 'प्रोजेक्ट/साइट हटाने के लिए Owner लॉगिन करें।'));
      return;
    }
    setDeleteTarget(site);
  }

  async function confirmDeleteSite() {
    if (!deleteTarget) return;
    setSaving(true);
    try {
      await apiRequest(`/api/erp/sites/${deleteTarget.id}`, {
        method: 'DELETE',
        token,
      });
      if (focusedSiteId === deleteTarget.id) {
        onFocusSite(null);
      }
      onToast(
        pick(lang, `Deleted project ${deleteTarget.name}.`, `प्रोजेक्ट ${deleteTarget.name} हटाया गया।`),
        'info'
      );
      setDeleteTarget(null);
      await onRefreshState();
    } catch (err: unknown) {
      if (err instanceof ApiError && err.status === 401) {
        onRequireAuth('Sign in required.');
      } else {
        onToast(err instanceof Error ? err.message : 'Delete failed', 'error');
      }
    } finally {
      setSaving(false);
    }
  }

  // Dedicated Site Detail Workspace
  if (focusedSite) {
    const sWorkers = workers.filter((w) => w.assignedSiteId === focusedSite.id);
    const sToday = attendance.filter((a) => a.siteId === focusedSite.id && a.date === today);
    const sExpenses = expenses.filter((e) => e.siteId === focusedSite.id);
    const sTx = transactions.filter((t) => t.siteId === focusedSite.id);
    const sWork = workEntries.filter((w) => w.siteId === focusedSite.id);
    const sBills = bills.filter((b) => b.siteId === focusedSite.id);

    const completedSqft = sWork.filter((w) => w.status === 'completed').reduce((s, w) => s + w.sqft, 0);
    const pct =
      focusedSite.estimatedSqft > 0
        ? Math.min(100, Math.round((completedSqft / focusedSite.estimatedSqft) * 100))
        : 0;
    const totalExp = computeOperationalExpensesTotal(sExpenses);
    const materialExp = addMoney(
      ...sExpenses
        .filter((e) => !e.linkedTransactionId && e.category !== 'advance' && e.category === 'material')
        .map((e) => e.amount)
    );
    const otherSiteExp = subMoney(totalExp, materialExp);
    const sAllAtt = attendance.filter((a) => a.siteId === focusedSite.id);
    const labourCost = addMoney(
      ...sAllAtt.map((a) => mulMoney(a.dayValue, a.dailyWageSnapshot)),
      ...sTx.filter((t) => t.type === 'extra_earning').map((t) => t.amount)
    );
    const grossBilled = addMoney(...sBills.map((b) => b.grossAmount));
    const workValue = addMoney(...sWork.map((w) => w.totalAmount));
    const revenueBase = grossBilled > 0 ? grossBilled : workValue;
    const siteProfit = subMoney(revenueBase, addMoney(labourCost, totalExp));
    const totalAdv = addMoney(...sTx.filter((t) => t.type === 'advance').map((t) => t.amount));
    const totalPaid = addMoney(...sTx.filter((t) => t.type === 'salary_payment').map((t) => t.amount));
    const pendingBill = addMoney(...sBills.filter((b) => b.finalBalance > 0).map((b) => b.finalBalance));

    const handleSiteExcel = () => {
      exportRowsToExcel(
        `site-report-${focusedSite.name}-${currentMonth}`,
        focusedSite.name,
        sExpenses.map((e) => ({
          Date: e.date,
          Category: EXPENSE_CATEGORY_LABELS[e.category].en,
          Description: e.description,
          Vendor: e.vendorOrPayee || '-',
          Mode: e.paymentMode,
          AmountINR: e.amount,
        }))
      );
    };

    const handleSitePDF = () => {
      exportTableToPDF({
        company,
        filename: `site-summary-${focusedSite.name}`,
        title: `SITE REPORT: ${focusedSite.name}`,
        subtitle: `${focusedSite.clientName} · ${focusedSite.location}`,
        summaryLines: [
          { label: 'Active Workers', value: String(sWorkers.filter((w) => w.status === 'active').length) },
          { label: 'Progress', value: `${pct}% (${completedSqft} sq.ft)` },
          { label: 'Labour Cost', value: formatINR(labourCost) },
          { label: 'Material Expenses', value: formatINR(materialExp) },
          { label: 'Total Operational Exp.', value: formatINR(totalExp) },
          ...(isSupervisor ? [] : [{ label: 'Est. Site Profit/Loss', value: formatINR(siteProfit) }]),
        ],
        headers: ['Tower / Flat', 'Category', 'Sq.ft', 'Rate', 'Amount', 'Status'],
        rows: sWork.map((w) => [
          `${w.tower} · ${w.flatNumber}`,
          WORK_CATEGORY_LABELS[w.category].en,
          w.sqft,
          `Rs. ${w.ratePerSqft}`,
          formatINR(w.totalAmount),
          w.status,
        ]),
      });
    };

    const handleDailySitePDF = () => {
      const todayExp = computeOperationalExpensesTotal(sExpenses.filter((e) => e.date === today));
      const todayMat = addMoney(
        ...sExpenses
          .filter((e) => e.date === today && !e.linkedTransactionId && e.category === 'material')
          .map((e) => e.amount)
      );
      const todayLabour = addMoney(...sToday.map((a) => mulMoney(a.dayValue, a.dailyWageSnapshot)));
      const todayAdv = addMoney(...sTx.filter((t) => t.date === today && t.type === 'advance').map((t) => t.amount));

      exportTableToPDF({
        company,
        filename: `daily-site-report-${focusedSite.name}-${today}`,
        title: `DAILY SITE REPORT · ${focusedSite.name}`,
        subtitle: `Date: ${formatShortDate(today)} · ${focusedSite.location} · Supervisor: ${focusedSite.supervisorName || 'Unassigned'}`,
        summaryLines: [
          {
            label: 'Today Attendance',
            value: `${sToday.filter((a) => a.status === 'P').length}P · ${sToday.filter((a) => a.status === 'H').length}H · ${sToday.filter((a) => a.status === 'A').length}A`,
          },
          { label: 'Today Labour Cost', value: formatINR(todayLabour) },
          { label: 'Today Material / Site Exp.', value: `${formatINR(todayMat)} / ${formatINR(todayExp)}` },
          { label: 'Today Worker Advances', value: formatINR(todayAdv) },
          { label: 'Cumulative Site Profit/Loss', value: isSupervisor ? 'Restricted' : formatINR(siteProfit) },
        ],
        headers: ['Worker Code', 'Worker Name', 'Status', 'Daily Wage', 'Earned Today', 'Remarks'],
        rows: sWorkers.map((w) => {
          const att = sToday.find((a) => a.workerId === w.id);
          const earned = att ? mulMoney(att.dayValue, att.dailyWageSnapshot) : 0;
          return [
            w.workerCode,
            w.fullName,
            att ? att.status : 'Unmarked',
            formatINR(att?.dailyWageSnapshot ?? w.dailyWage),
            formatINR(earned),
            att?.remarks || '-',
          ];
        }),
      });
    };

    return (
      <div className="space-y-6">
        <div className="flex flex-wrap items-center justify-between gap-4">
          <button
            type="button"
            onClick={() => onFocusSite(null)}
            className="inline-flex items-center gap-2 text-sm text-[#9BB0C9] hover:text-white cursor-pointer"
          >
            <ArrowLeft className="w-4 h-4" />
            {pick(lang, 'All Sites', 'सभी साइट्स')}
          </button>
          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              onClick={handleDailySitePDF}
              className="px-3.5 py-2 rounded-lg border border-sky-400/30 bg-sky-500/10 text-xs text-sky-200 hover:bg-sky-500/20 inline-flex items-center gap-1.5 cursor-pointer whitespace-nowrap"
            >
              <Download className="w-3.5 h-3.5" />
              {pick(lang, 'Daily Site Report', 'दैनिक साइट रिपोर्ट')}
            </button>
            <button
              type="button"
              onClick={handleSiteExcel}
              className="px-3.5 py-2 rounded-lg border border-white/12 text-xs text-[#9BB0C9] hover:text-white hover:bg-white/5 inline-flex items-center gap-1.5 cursor-pointer whitespace-nowrap"
            >
              <Download className="w-3.5 h-3.5" />
              Excel
            </button>
            <button
              type="button"
              onClick={handleSitePDF}
              className="px-3.5 py-2 rounded-lg border border-white/12 text-xs text-[#9BB0C9] hover:text-white hover:bg-white/5 inline-flex items-center gap-1.5 cursor-pointer whitespace-nowrap"
            >
              <Download className="w-3.5 h-3.5" />
              PDF
            </button>
            {canManageSites && (
              <button
                type="button"
                onClick={() => openEdit(focusedSite)}
                className="px-4 py-2 rounded-lg bg-[#D4AF57] hover:bg-[#E2C26B] text-[#081426] font-semibold text-xs inline-flex items-center gap-1.5 cursor-pointer whitespace-nowrap"
              >
                <Edit3 className="w-3.5 h-3.5" />
                {pick(lang, 'Edit Site', 'साइट बदलें')}
              </button>
            )}
            {canDelete && (
              <button
                type="button"
                onClick={() => requestDelete(focusedSite)}
                className="px-3.5 py-2 rounded-lg border border-red-500/35 text-red-300 hover:bg-red-500/10 text-xs font-medium inline-flex items-center gap-1.5 cursor-pointer whitespace-nowrap"
              >
                <Trash2 className="w-3.5 h-3.5" />
                {pick(lang, 'Delete', 'हटाएं')}
              </button>
            )}
          </div>
        </div>

        {/* Site Banner */}
        <div className="bg-[#11243B] border border-white/[0.08] rounded-xl overflow-hidden">
          <div className="relative h-44 bg-[#0C1C33]">
            {focusedSite.imageUrl ? (
              <img
                src={focusedSite.imageUrl}
                alt={focusedSite.name}
                referrerPolicy="no-referrer"
                className="w-full h-full object-cover"
              />
            ) : (
              <div className="w-full h-full flex items-center justify-center bg-[radial-gradient(circle_at_top,#193250,#081426)]">
                <Building2 className="w-12 h-12 text-[#D4AF57]/40" />
              </div>
            )}
            <div className="absolute inset-0 bg-gradient-to-t from-[#081426] via-[#081426]/45 to-transparent" />
            <div className="absolute bottom-4 left-6 right-6 flex flex-col sm:flex-row sm:items-end justify-between gap-2">
              <div>
                <p className="text-xs text-[#D4AF57]">
                  {focusedSite.clientName} <span aria-hidden="true">·</span> {SITE_STATUS_LABELS[focusedSite.status][lang]}
                </p>
                <h1 className="font-display text-2xl font-semibold text-white mt-0.5">{focusedSite.name}</h1>
                <p className="text-xs text-[#9BB0C9] mt-0.5">
                  {focusedSite.location} <span aria-hidden="true">·</span> Started {formatShortDate(focusedSite.startDate)}{' '}
                  <span aria-hidden="true">·</span> Supervisor: {focusedSite.supervisorName || 'Unassigned'}
                  {focusedSite.supervisorPhone ? ` (${focusedSite.supervisorPhone})` : ''}
                </p>
              </div>
              <div className="text-left sm:text-right">
                <p className="text-xs text-[#9BB0C9]">{pick(lang, 'Contract Rate', 'कॉन्ट्रैक्ट दर')}</p>
                <p className="font-mono tabular-nums text-lg font-semibold text-[#D4AF57]">
                  ₹{focusedSite.contractRate.toFixed(2)} / sq.ft
                </p>
              </div>
            </div>
          </div>

          <div className="grid grid-cols-2 lg:grid-cols-5 divide-y lg:divide-y-0 divide-x divide-white/[0.07] border-t border-white/[0.08]">
            <div className="p-4">
              <p className="text-xs text-[#9BB0C9]">{pick(lang, 'Workers / Today', 'वर्कर / आज')}</p>
              <p className="font-mono tabular-nums text-lg font-semibold text-white mt-1">
                {sWorkers.filter((w) => w.status === 'active').length} · {sToday.filter((a) => a.status === 'P').length}P
              </p>
            </div>
            <div className="p-4">
              <p className="text-xs text-[#9BB0C9]">{pick(lang, 'Progress', 'प्रगति')}</p>
              <p className="font-mono tabular-nums text-lg font-semibold text-[#D4AF57] mt-1">
                {pct}% ({formatNumberIN(completedSqft)} ft²)
              </p>
            </div>
            <div className="p-4">
              <p className="text-xs text-[#9BB0C9]">{pick(lang, 'Operational Exp.', 'साइट खर्च')}</p>
              <p className="font-mono tabular-nums text-lg font-semibold text-white mt-1">
                {formatINR(totalExp)}
              </p>
            </div>
            <div className="p-4">
              <p className="text-xs text-[#9BB0C9]">{pick(lang, 'Advances / Paid', 'एडवांस / पेमेंट')}</p>
              <p className="font-mono tabular-nums text-lg font-semibold text-emerald-400 mt-1">
                {formatINR(totalAdv)} / {formatINR(totalPaid)}
              </p>
            </div>
            <div className="p-4">
              <p className="text-xs text-[#9BB0C9]">
                {isSupervisor ? pick(lang, 'Est. Area', 'अनुमानित क्षेत्र') : pick(lang, 'Pending Bills', 'बाकी बिल')}
              </p>
              <p className="font-mono tabular-nums text-lg font-semibold text-amber-400 mt-1">
                {isSupervisor ? `${formatNumberIN(focusedSite.estimatedSqft)} ft²` : formatINR(pendingBill)}
              </p>
            </div>
          </div>

          <div className="grid grid-cols-2 lg:grid-cols-4 divide-y lg:divide-y-0 divide-x divide-white/[0.07] border-t border-white/[0.08] bg-[#0B1B31]/60">
            <div className="p-4">
              <p className="text-xs text-[#9BB0C9]">{pick(lang, 'Labour Cost (Wages)', 'लेबर खर्च (मजदूरी)')}</p>
              <p className="font-mono tabular-nums text-base font-semibold text-white mt-1">
                {formatINR(labourCost)}
              </p>
            </div>
            <div className="p-4">
              <p className="text-xs text-[#9BB0C9]">{pick(lang, 'Material Expenses', 'मटेरियल खर्च')}</p>
              <p className="font-mono tabular-nums text-base font-semibold text-white mt-1">
                {formatINR(materialExp)}
              </p>
            </div>
            <div className="p-4">
              <p className="text-xs text-[#9BB0C9]">{pick(lang, 'Other Site Expenses', 'अन्य साइट खर्च')}</p>
              <p className="font-mono tabular-nums text-base font-semibold text-white mt-1">
                {formatINR(otherSiteExp)}
              </p>
            </div>
            <div className="p-4">
              <p className="text-xs text-[#9BB0C9]">
                {isSupervisor
                  ? pick(lang, 'Work Value', 'काम का मूल्य')
                  : siteProfit >= 0
                    ? pick(lang, 'Est. Site Profit', 'अनुमानित साइट लाभ')
                    : pick(lang, 'Est. Site Loss', 'अनुमानित साइट हानि')}
              </p>
              <p
                className={`font-mono tabular-nums text-base font-semibold mt-1 ${
                  isSupervisor
                    ? 'text-[#D4AF57]'
                    : siteProfit >= 0
                      ? 'text-emerald-400'
                      : 'text-red-400'
                }`}
              >
                {isSupervisor
                  ? formatINR(workValue)
                  : `${siteProfit < 0 ? '-' : '+'}${formatINR(Math.abs(siteProfit))}`}
              </p>
            </div>
          </div>
        </div>

        {focusedSite.workDescription && (
          <p className="text-sm text-[#9BB0C9] bg-[#11243B] border border-white/[0.08] rounded-xl px-5 py-3.5">
            {focusedSite.workDescription}
          </p>
        )}

        {/* Site Sub-Tabs */}
        <div className="flex items-center gap-1 p-1 bg-[#11243B] border border-white/[0.08] rounded-lg w-fit overflow-x-auto max-w-full">
          {(
            [
              ['workers', `${pick(lang, 'Workers', 'वर्कर')} (${sWorkers.length})`],
              ['expenses', `${pick(lang, 'Expenses', 'खर्च')} (${sExpenses.length})`],
              ['work', `${pick(lang, 'Work Progress', 'पेंटिंग काम')} (${sWork.length})`],
              ...(!isSupervisor ? [['bills', `${pick(lang, 'Client Bills', 'क्लाइंट बिल')} (${sBills.length})`]] : []),
            ] as Array<[typeof detailTab, string]>
          ).map(([key, label]) => (
            <button
              key={key}
              type="button"
              onClick={() => setDetailTab(key)}
              className={`px-3.5 py-1.5 rounded-md text-xs font-medium whitespace-nowrap cursor-pointer transition-colors ${
                detailTab === key ? 'bg-[#D4AF57] text-[#081426]' : 'text-[#9BB0C9] hover:text-white'
              }`}
            >
              {label}
            </button>
          ))}
        </div>

        {/* Sub-Tab Table */}
        <div className="bg-[#11243B] border border-white/[0.08] rounded-xl overflow-x-auto">
          {detailTab === 'workers' && (
            <table className="w-full text-sm text-left">
              <thead className="bg-[#0C1C33] text-xs text-[#9BB0C9] border-b border-white/[0.08]">
                <tr>
                  <th className="py-3 px-4">ID</th>
                  <th className="py-3 px-4">{pick(lang, 'Worker Name', 'नाम')}</th>
                  <th className="py-3 px-4">{pick(lang, 'Mobile', 'मोबाइल')}</th>
                  <th className="py-3 px-4 text-right">{pick(lang, 'Daily Wage', 'मजदूरी')}</th>
                  <th className="py-3 px-4">{pick(lang, 'Status', 'स्थिति')}</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-white/[0.06]">
                {sWorkers.length === 0 ? (
                  <tr>
                    <td colSpan={5} className="py-8 text-center text-[#9BB0C9]">
                      {pick(lang, 'No workers assigned to this site yet.', 'इस साइट पर अभी कोई वर्कर नहीं है।')}
                    </td>
                  </tr>
                ) : (
                  sWorkers.map((w) => (
                    <tr key={w.id} className="hover:bg-white/[0.02]">
                      <td className="py-3 px-4 font-mono text-xs text-[#D4AF57]">{w.workerCode}</td>
                      <td className="py-3 px-4 font-medium text-white">{w.fullName}</td>
                      <td className="py-3 px-4 font-mono text-xs text-[#9BB0C9]">{w.mobile}</td>
                      <td className="py-3 px-4 font-mono tabular-nums text-right text-white">
                        {formatINR(w.dailyWage)}
                      </td>
                      <td className={`py-3 px-4 text-xs ${w.status === 'active' ? 'text-emerald-400' : 'text-[#6C839E]'}`}>
                        {w.status === 'active' ? 'Active' : 'Inactive'}
                      </td>
                    </tr>
                  ))
                )}
              </tbody>
            </table>
          )}

          {detailTab === 'expenses' && (
            <table className="w-full text-sm text-left">
              <thead className="bg-[#0C1C33] text-xs text-[#9BB0C9] border-b border-white/[0.08]">
                <tr>
                  <th className="py-3 px-4">{pick(lang, 'Date', 'तारीख')}</th>
                  <th className="py-3 px-4">{pick(lang, 'Category', 'श्रेणी')}</th>
                  <th className="py-3 px-4">{pick(lang, 'Description', 'विवरण')}</th>
                  <th className="py-3 px-4 text-right">{pick(lang, 'Amount', 'राशि')}</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-white/[0.06]">
                {sExpenses.length === 0 ? (
                  <tr>
                    <td colSpan={4} className="py-8 text-center text-[#9BB0C9]">
                      {pick(lang, 'No expenses logged for this site.', 'इस साइट पर कोई खर्च दर्ज नहीं है।')}
                    </td>
                  </tr>
                ) : (
                  sExpenses.map((e) => (
                    <tr key={e.id} className="hover:bg-white/[0.02]">
                      <td className="py-3 px-4 font-mono text-xs text-[#9BB0C9]">{formatShortDate(e.date)}</td>
                      <td className="py-3 px-4 text-xs text-[#D4AF57]">{EXPENSE_CATEGORY_LABELS[e.category][lang]}</td>
                      <td className="py-3 px-4 text-white">{e.description}</td>
                      <td className="py-3 px-4 font-mono tabular-nums text-right text-white">
                        {formatINR(e.amount)}
                      </td>
                    </tr>
                  ))
                )}
              </tbody>
            </table>
          )}

          {detailTab === 'work' && (
            <table className="w-full text-sm text-left">
              <thead className="bg-[#0C1C33] text-xs text-[#9BB0C9] border-b border-white/[0.08]">
                <tr>
                  <th className="py-3 px-4">{pick(lang, 'Flat', 'फ्लैट')}</th>
                  <th className="py-3 px-4">{pick(lang, 'Category', 'कार्य')}</th>
                  <th className="py-3 px-4 text-right">Sq.ft</th>
                  <th className="py-3 px-4 text-right">{pick(lang, 'Rate', 'दर')}</th>
                  <th className="py-3 px-4 text-right">{pick(lang, 'Amount', 'राशि')}</th>
                  <th className="py-3 px-4">{pick(lang, 'Status', 'स्थिति')}</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-white/[0.06]">
                {sWork.length === 0 ? (
                  <tr>
                    <td colSpan={6} className="py-8 text-center text-[#9BB0C9]">
                      {pick(lang, 'No painting work entries yet.', 'अभी कोई कार्य एंट्री नहीं है।')}
                    </td>
                  </tr>
                ) : (
                  sWork.map((w) => (
                    <tr key={w.id} className="hover:bg-white/[0.02]">
                      <td className="py-3 px-4 text-white font-medium">
                        {w.tower} · {w.flatNumber}
                      </td>
                      <td className="py-3 px-4 text-[#9BB0C9]">{WORK_CATEGORY_LABELS[w.category][lang]}</td>
                      <td className="py-3 px-4 font-mono tabular-nums text-right text-white">
                        {formatNumberIN(w.sqft)}
                      </td>
                      <td className="py-3 px-4 font-mono tabular-nums text-right text-[#9BB0C9]">
                        ₹{w.ratePerSqft.toFixed(2)}
                      </td>
                      <td className="py-3 px-4 font-mono tabular-nums text-right text-[#D4AF57]">
                        {formatINR(w.totalAmount)}
                      </td>
                      <td className="py-3 px-4 text-xs capitalize text-emerald-400">{w.status.replace('_', ' ')}</td>
                    </tr>
                  ))
                )}
              </tbody>
            </table>
          )}

          {detailTab === 'bills' && !isSupervisor && (
            <table className="w-full text-sm text-left">
              <thead className="bg-[#0C1C33] text-xs text-[#9BB0C9] border-b border-white/[0.08]">
                <tr>
                  <th className="py-3 px-4">{pick(lang, 'Bill No.', 'बिल नं.')}</th>
                  <th className="py-3 px-4">{pick(lang, 'Date', 'तारीख')}</th>
                  <th className="py-3 px-4 text-right">{pick(lang, 'Gross', 'कुल बिल')}</th>
                  <th className="py-3 px-4 text-right">{pick(lang, 'Hold', 'होल्ड')}</th>
                  <th className="py-3 px-4 text-right">{pick(lang, 'Balance', 'बाकी')}</th>
                  <th className="py-3 px-4">{pick(lang, 'Status', 'स्थिति')}</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-white/[0.06]">
                {sBills.length === 0 ? (
                  <tr>
                    <td colSpan={6} className="py-8 text-center text-[#9BB0C9]">
                      {pick(lang, 'No client bills generated for this site.', 'इस साइट का कोई बिल नहीं बना है।')}
                    </td>
                  </tr>
                ) : (
                  sBills.map((b) => (
                    <tr key={b.id} className="hover:bg-white/[0.02]">
                      <td className="py-3 px-4 font-mono text-xs text-white">{b.billNumber}</td>
                      <td className="py-3 px-4 font-mono text-xs text-[#9BB0C9]">{formatShortDate(b.billDate)}</td>
                      <td className="py-3 px-4 font-mono tabular-nums text-right text-white">
                        {formatINR(b.grossAmount)}
                      </td>
                      <td className="py-3 px-4 font-mono tabular-nums text-right text-amber-400">
                        {formatINR(b.holdAmount)}
                      </td>
                      <td className="py-3 px-4 font-mono tabular-nums text-right text-[#D4AF57]">
                        {formatINR(b.finalBalance)}
                      </td>
                      <td className="py-3 px-4 text-xs capitalize text-white">{b.status}</td>
                    </tr>
                  ))
                )}
              </tbody>
            </table>
          )}
        </div>

        {/* Reusable Modal */}
        {modalOpen && (
          <SiteFormModal
            lang={lang}
            editing={Boolean(editingSite)}
            form={form}
            saving={saving}
            onChange={setForm}
            onClose={() => setModalOpen(false)}
            onSubmit={handleSubmit}
          />
        )}

        <ConfirmModal
          open={Boolean(deleteTarget)}
          lang={lang}
          tone="danger"
          busy={saving}
          title={pick(lang, 'Delete Project / Site', 'प्रोजेक्ट / साइट हटाएं')}
          description={pick(
            lang,
            'This will permanently remove this project/site and its linked workers, attendance, expenses, work entries, and bills.',
            'यह प्रोजेक्ट/साइट और इससे जुड़े वर्कर, हाजिरी, खर्च, काम और बिल हटा दिए जाएंगे।'
          )}
          fields={
            deleteTarget
              ? [
                  { label: pick(lang, 'Project Name', 'प्रोजेक्ट नाम'), value: deleteTarget.name },
                  {
                    label: pick(lang, 'Workers Assigned', 'जुड़े वर्कर'),
                    value: String(workers.filter((w) => w.assignedSiteId === deleteTarget.id).length),
                  },
                ]
              : []
          }
          onCancel={() => setDeleteTarget(null)}
          onConfirm={() => void confirmDeleteSite()}
        />
      </div>
    );
  }

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div>
          <h1 className="font-display text-2xl font-semibold text-white">
            {pick(lang, 'Construction Sites', 'निर्माण साइट्स')}
          </h1>
          <p className="text-sm text-[#9BB0C9] mt-0.5">
            {pick(
              lang,
              'Isolated workers, attendance, expenses, work progress & bills per site.',
              'प्रत्येक साइट का अलग वर्कर, हाजिरी, खर्च, काम और बिल रिकॉर्ड।'
            )}
          </p>
        </div>
        {canManageSites && (
          <button
            type="button"
            onClick={openAdd}
            className="px-4 py-2.5 rounded-lg bg-[#D4AF57] hover:bg-[#E2C26B] text-[#081426] font-semibold text-sm inline-flex items-center gap-1.5 cursor-pointer whitespace-nowrap"
          >
            <Plus className="w-4 h-4" />
            {pick(lang, 'Add Site', 'नई साइट जोड़ें')}
          </button>
        )}
      </div>

      {/* Filter Bar */}
      <div className="flex items-center gap-1 p-1 bg-[#11243B] border border-white/[0.08] rounded-lg w-fit">
        {(['all', 'active', 'on_hold', 'completed'] as const).map((st) => (
          <button
            key={st}
            type="button"
            onClick={() => setStatusFilter(st)}
            className={`px-3.5 py-1.5 rounded-md text-xs font-medium cursor-pointer whitespace-nowrap transition-colors ${
              statusFilter === st ? 'bg-[#D4AF57] text-[#081426]' : 'text-[#9BB0C9] hover:text-white'
            }`}
          >
            {st === 'all' ? pick(lang, 'All', 'सभी') : SITE_STATUS_LABELS[st][lang]}
          </button>
        ))}
      </div>

      <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-3 gap-6">
        {visibleSites.map((site) => {
          const sWorkers = workers.filter((w) => w.assignedSiteId === site.id && w.status === 'active');
          const sWork = workEntries.filter((w) => w.siteId === site.id && w.status === 'completed');
          const doneSqft = sWork.reduce((sum, w) => sum + w.sqft, 0);
          const pct = site.estimatedSqft > 0 ? Math.min(100, Math.round((doneSqft / site.estimatedSqft) * 100)) : 0;
          const sExp = computeOperationalExpensesTotal(expenses.filter((e) => e.siteId === site.id));
          const sPending = addMoney(
            ...bills.filter((b) => b.siteId === site.id && b.finalBalance > 0).map((b) => b.finalBalance)
          );

          return (
            <div
              key={site.id}
              className="bg-[#11243B] border border-white/[0.08] rounded-xl overflow-hidden flex flex-col"
            >
              <div className="relative h-40 bg-[#0C1C33]">
                {site.imageUrl ? (
                  <img
                    src={site.imageUrl}
                    alt={site.name}
                    referrerPolicy="no-referrer"
                    className="w-full h-full object-cover"
                  />
                ) : (
                  <div className="w-full h-full flex flex-col items-center justify-center bg-[radial-gradient(circle_at_top,#193250,#081426)]">
                    <Building2 className="w-9 h-9 text-[#D4AF57]/50 mb-1" />
                    <span className="text-xs text-[#6C839E]">
                      {pick(lang, 'Click Edit to rename site', 'नाम बदलने के लिए Edit करें')}
                    </span>
                  </div>
                )}
                <div className="absolute inset-0 bg-gradient-to-t from-[#081426]/95 via-[#081426]/30 to-transparent" />
                <div className="absolute bottom-3 left-4 right-4">
                  <p className="text-xs text-[#9BB0C9] truncate">{site.clientName}</p>
                  <h2 className="font-display text-lg font-semibold text-white truncate">{site.name}</h2>
                </div>
              </div>

              <div className="p-5 space-y-4 flex-1 flex flex-col justify-between">
                <div className="space-y-1 text-xs text-[#9BB0C9]">
                  <p>
                    {site.location} <span aria-hidden="true">·</span>{' '}
                    <span
                      className={
                        site.status === 'active'
                          ? 'text-emerald-400'
                          : site.status === 'completed'
                            ? 'text-[#D4AF57]'
                            : 'text-amber-400'
                      }
                    >
                      {SITE_STATUS_LABELS[site.status][lang]}
                    </span>
                  </p>
                  <p>
                    {pick(lang, 'Supervisor', 'सुपरवाइजर')}: {site.supervisorName || 'Unassigned'}{' '}
                    <span aria-hidden="true">·</span> ₹{site.contractRate.toFixed(2)}/ft²
                  </p>
                </div>

                <div>
                  <div className="flex justify-between text-xs mb-1">
                    <span className="text-[#9BB0C9]">{pick(lang, 'Completion', 'प्रगति')}</span>
                    <span className="font-mono tabular-nums text-[#D4AF57]">
                      {pct}% · {formatNumberIN(doneSqft)} / {formatNumberIN(site.estimatedSqft)} ft²
                    </span>
                  </div>
                  <div className="h-1.5 bg-[#081426] rounded-full overflow-hidden">
                    <div className="h-full bg-[#D4AF57]" style={{ width: `${pct}%` }} />
                  </div>
                </div>

                <div className="grid grid-cols-3 gap-2 pt-3 border-t border-white/[0.07] text-xs">
                  <div>
                    <p className="text-[#6C839E]">{pick(lang, 'Workers', 'वर्कर')}</p>
                    <p className="font-mono tabular-nums text-white font-semibold mt-0.5">{sWorkers.length}</p>
                  </div>
                  <div>
                    <p className="text-[#6C839E]">{pick(lang, 'Expenses', 'खर्च')}</p>
                    <p className="font-mono tabular-nums text-white font-semibold mt-0.5">{formatINR(sExp)}</p>
                  </div>
                  <div className="text-right">
                    <p className="text-[#6C839E]">
                      {isSupervisor ? pick(lang, 'Start', 'शुरू') : pick(lang, 'Pending', 'बाकी')}
                    </p>
                    <p className="font-mono tabular-nums text-[#D4AF57] font-semibold mt-0.5">
                      {isSupervisor ? site.startDate.slice(5) : formatINR(sPending)}
                    </p>
                  </div>
                </div>

                <div className="flex items-center gap-2 pt-2">
                  <button
                    type="button"
                    onClick={() => onFocusSite(site.id)}
                    className="flex-1 py-2 px-3 rounded-lg bg-[#081426] hover:bg-[#193250] border border-white/10 text-xs font-medium text-white cursor-pointer"
                  >
                    {pick(lang, 'Open Workspace', 'डिटेल खोलें')}
                  </button>
                  {canManageSites && (
                    <button
                      type="button"
                      onClick={() => openEdit(site)}
                      className="py-2 px-3 rounded-lg border border-white/10 hover:border-[#D4AF57]/50 text-xs text-[#9BB0C9] hover:text-[#D4AF57] cursor-pointer"
                    >
                      {pick(lang, 'Edit', 'बदलें')}
                    </button>
                  )}
                  {canDelete && (
                    <button
                      type="button"
                      onClick={() => requestDelete(site)}
                      title={pick(lang, 'Delete Site', 'साइट हटाएं')}
                      className="p-2 rounded-lg border border-white/10 hover:border-red-500/40 text-[#9BB0C9] hover:text-red-400 cursor-pointer"
                    >
                      <Trash2 className="w-3.5 h-3.5" />
                    </button>
                  )}
                </div>
              </div>
            </div>
          );
        })}
      </div>

      {modalOpen && (
        <SiteFormModal
          lang={lang}
          editing={Boolean(editingSite)}
          form={form}
          saving={saving}
          onChange={setForm}
          onClose={() => setModalOpen(false)}
          onSubmit={handleSubmit}
        />
      )}

      <ConfirmModal
        open={Boolean(deleteTarget)}
        lang={lang}
        tone="danger"
        busy={saving}
        title={pick(lang, 'Delete Project / Site', 'प्रोजेक्ट / साइट हटाएं')}
        description={pick(
          lang,
          'This will permanently remove this project/site and its linked workers, attendance, expenses, work entries, and bills.',
          'यह प्रोजेक्ट/साइट और इससे जुड़े वर्कर, हाजिरी, खर्च, काम और बिल हटा दिए जाएंगे।'
        )}
        fields={
          deleteTarget
            ? [
                { label: pick(lang, 'Project Name', 'प्रोजेक्ट नाम'), value: deleteTarget.name },
                {
                  label: pick(lang, 'Workers Assigned', 'जुड़े वर्कर'),
                  value: String(workers.filter((w) => w.assignedSiteId === deleteTarget.id).length),
                },
              ]
            : []
        }
        onCancel={() => setDeleteTarget(null)}
        onConfirm={() => void confirmDeleteSite()}
      />
    </div>
  );
};

interface SiteFormModalProps {
  lang: Language;
  editing: boolean;
  form: ReturnType<typeof emptyForm>;
  saving: boolean;
  onChange: (next: ReturnType<typeof emptyForm>) => void;
  onClose: () => void;
  onSubmit: (e: React.FormEvent) => void;
}

const SiteFormModal: React.FC<SiteFormModalProps> = ({
  lang,
  editing,
  form,
  saving,
  onChange,
  onClose,
  onSubmit,
}) => (
  <div className="fixed inset-0 z-50 flex items-center justify-center bg-[#050D1A]/80 backdrop-blur-sm p-4">
    <div className="w-full max-w-lg bg-[#11243B] border border-white/12 rounded-xl p-6 max-h-[90vh] overflow-y-auto">
      <div className="flex items-center justify-between mb-5">
        <h3 className="font-display text-lg font-semibold text-white">
          {editing ? pick(lang, 'Edit Site Details', 'साइट विवरण बदलें') : pick(lang, 'Add Construction Site', 'नई साइट जोड़ें')}
        </h3>
        <button type="button" onClick={onClose} className="p-1.5 text-[#9BB0C9] hover:text-white cursor-pointer">
          <X className="w-4 h-4" />
        </button>
      </div>
      <form onSubmit={onSubmit} className="space-y-4 text-sm">
        <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
          <div className="sm:col-span-2">
            <label className="block text-xs text-[#9BB0C9] mb-1">{pick(lang, 'Project / Site Name *', 'प्रोजेक्ट / साइट का नाम *')}</label>
            <input
              required
              value={form.name}
              onChange={(e) => onChange({ ...form, name: e.target.value })}
              placeholder={pick(lang, 'Enter project or site name', 'प्रोजेक्ट या साइट का नाम लिखें')}
              className="w-full px-3.5 py-2 rounded-lg bg-[#081426] border border-white/12 text-white focus:outline-none focus:border-[#D4AF57]"
            />
          </div>
          <div>
            <label className="block text-xs text-[#9BB0C9] mb-1">{pick(lang, 'Client / Company', 'क्लाइंट / कंपनी')}</label>
            <input
              value={form.clientName}
              onChange={(e) => onChange({ ...form, clientName: e.target.value })}
              className="w-full px-3.5 py-2 rounded-lg bg-[#081426] border border-white/12 text-white focus:outline-none focus:border-[#D4AF57]"
            />
          </div>
          <div>
            <label className="block text-xs text-[#9BB0C9] mb-1">{pick(lang, 'Location', 'लोकेशन')}</label>
            <input
              value={form.location}
              onChange={(e) => onChange({ ...form, location: e.target.value })}
              className="w-full px-3.5 py-2 rounded-lg bg-[#081426] border border-white/12 text-white focus:outline-none focus:border-[#D4AF57]"
            />
          </div>
          <div>
            <label className="block text-xs text-[#9BB0C9] mb-1">{pick(lang, 'Start Date', 'शुरुआत तिथि')}</label>
            <input
              type="date"
              required
              value={form.startDate}
              onChange={(e) => onChange({ ...form, startDate: e.target.value })}
              className="w-full px-3.5 py-2 rounded-lg bg-[#081426] border border-white/12 text-white font-mono focus:outline-none focus:border-[#D4AF57]"
            />
          </div>
          <div>
            <label className="block text-xs text-[#9BB0C9] mb-1">{pick(lang, 'Status', 'स्थिति')}</label>
            <select
              value={form.status}
              onChange={(e) => onChange({ ...form, status: e.target.value as SiteStatus })}
              className="w-full px-3.5 py-2 rounded-lg bg-[#081426] border border-white/12 text-white focus:outline-none focus:border-[#D4AF57]"
            >
              <option value="active">Active</option>
              <option value="on_hold">On Hold</option>
              <option value="completed">Completed</option>
            </select>
          </div>
          <div>
            <label className="block text-xs text-[#9BB0C9] mb-1">{pick(lang, 'Contract Rate (₹/sq.ft)', 'दर (₹/वर्ग फुट)')}</label>
            <input
              type="number"
              step="0.01"
              min="0"
              value={form.contractRate}
              onChange={(e) => onChange({ ...form, contractRate: e.target.value })}
              className="w-full px-3.5 py-2 rounded-lg bg-[#081426] border border-white/12 text-white font-mono focus:outline-none focus:border-[#D4AF57]"
            />
          </div>
          <div>
            <label className="block text-xs text-[#9BB0C9] mb-1">{pick(lang, 'Estimated Area (sq.ft)', 'अनुमानित क्षेत्रफल')}</label>
            <input
              type="number"
              min="0"
              value={form.estimatedSqft}
              onChange={(e) => onChange({ ...form, estimatedSqft: e.target.value })}
              className="w-full px-3.5 py-2 rounded-lg bg-[#081426] border border-white/12 text-white font-mono focus:outline-none focus:border-[#D4AF57]"
            />
          </div>
          <div>
            <label className="block text-xs text-[#9BB0C9] mb-1">{pick(lang, 'Supervisor Name', 'सुपरवाइजर नाम')}</label>
            <input
              value={form.supervisorName}
              onChange={(e) => onChange({ ...form, supervisorName: e.target.value })}
              className="w-full px-3.5 py-2 rounded-lg bg-[#081426] border border-white/12 text-white focus:outline-none focus:border-[#D4AF57]"
            />
          </div>
          <div>
            <label className="block text-xs text-[#9BB0C9] mb-1">{pick(lang, 'Supervisor Phone', 'सुपरवाइजर फोन')}</label>
            <input
              value={form.supervisorPhone}
              onChange={(e) => onChange({ ...form, supervisorPhone: e.target.value })}
              className="w-full px-3.5 py-2 rounded-lg bg-[#081426] border border-white/12 text-white font-mono focus:outline-none focus:border-[#D4AF57]"
            />
          </div>
          <div className="sm:col-span-2">
            <label className="block text-xs text-[#9BB0C9] mb-1">{pick(lang, 'Work Description', 'काम का विवरण')}</label>
            <textarea
              rows={3}
              value={form.workDescription}
              onChange={(e) => onChange({ ...form, workDescription: e.target.value })}
              className="w-full px-3.5 py-2 rounded-lg bg-[#081426] border border-white/12 text-white focus:outline-none focus:border-[#D4AF57]"
            />
          </div>
        </div>
        <div className="flex justify-end gap-3 pt-3">
          <button
            type="button"
            onClick={onClose}
            className="px-4 py-2 rounded-lg border border-white/12 text-[#9BB0C9] hover:text-white cursor-pointer"
          >
            {pick(lang, 'Cancel', 'रद्द करें')}
          </button>
          <button
            type="submit"
            disabled={saving}
            className="px-5 py-2 rounded-lg bg-[#D4AF57] hover:bg-[#E2C26B] text-[#081426] font-semibold cursor-pointer disabled:opacity-50"
          >
            {saving ? pick(lang, 'Saving...', 'सेव हो रहा...') : pick(lang, 'Save Site', 'साइट सेव करें')}
          </button>
        </div>
      </form>
    </div>
  </div>
);
