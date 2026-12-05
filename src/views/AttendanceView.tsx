import React, { useMemo, useState } from 'react';
import { Calendar, CheckCheck, CloudOff, Download, RefreshCw, Trash2 } from 'lucide-react';
import { ConfirmModal } from '../components/ConfirmModal';
import { apiRequest } from '../lib/api';
import { exportRowsToExcel, exportTableToPDF } from '../lib/exportDocs';
import {
  formatINR,
  formatShortDate,
  getTodayIST,
  makeAttendanceKey,
} from '../shared/finance';
import { pick } from '../shared/i18n';
import type {
  AttendanceRecord,
  AttendanceStatus,
  Company,
  Language,
  OfflineAttendanceDraft,
  Site,
  Worker,
} from '../shared/types';

interface AttendanceViewProps {
  lang: Language;
  token: string | null;
  company: Company;
  sites: Site[];
  workers: Worker[];
  attendance: AttendanceRecord[];
  isOffline: boolean;
  offlineDrafts: OfflineAttendanceDraft[];
  onQueueOfflineDraft: (draft: Omit<OfflineAttendanceDraft, 'id' | 'queuedAt'>) => void;
  onSyncOfflineDrafts: (forceIds?: string[]) => Promise<void>;
  canMarkAttendance: boolean;
  canDelete: boolean;
  onRequireAuth: (reason: string) => void;
  onRefreshState: () => Promise<void>;
  onToast: (msg: string, tone?: 'success' | 'error' | 'info') => void;
}

export const AttendanceView: React.FC<AttendanceViewProps> = ({
  lang,
  token,
  company,
  sites,
  workers,
  attendance,
  isOffline,
  offlineDrafts,
  onQueueOfflineDraft,
  onSyncOfflineDrafts,
  canMarkAttendance,
  canDelete,
  onRequireAuth,
  onRefreshState,
  onToast,
}) => {
  const today = getTodayIST();
  const [tab, setTab] = useState<'daily' | 'monthly'>('daily');
  const [selectedSiteId, setSelectedSiteId] = useState(sites[0]?.id ?? 'ALL');
  const [selectedDate, setSelectedDate] = useState(today);
  const [selectedMonth, setSelectedMonth] = useState(today.slice(0, 7));
  const [savingKey, setSavingKey] = useState<string | null>(null);
  const [pendingCorrection, setPendingCorrection] = useState<{
    worker: Worker;
    site: Site;
    existing: AttendanceRecord;
    newStatus: AttendanceStatus;
  } | null>(null);
  const [bulkConfirm, setBulkConfirm] = useState<{
    status: AttendanceStatus;
    targets: Worker[];
    site: Site;
  } | null>(null);
  const [deleteTarget, setDeleteTarget] = useState<{ rec: AttendanceRecord; workerName: string } | null>(null);
  const [busyModal, setBusyModal] = useState(false);

  const siteMap = useMemo(() => new Map(sites.map((s) => [s.id, s])), [sites]);

  const activeSiteWorkers = useMemo(() => {
    return workers.filter(
      (w) =>
        w.status === 'active' &&
        (selectedSiteId === 'ALL' ? true : w.assignedSiteId === selectedSiteId)
    );
  }, [workers, selectedSiteId]);

  const attByKey = useMemo(() => {
    const m = new Map<string, AttendanceRecord>();
    for (const a of attendance) m.set(a.uniqueKey, a);
    return m;
  }, [attendance]);

  const draftByKey = useMemo(() => {
    const m = new Map<string, OfflineAttendanceDraft>();
    for (const d of offlineDrafts) m.set(makeAttendanceKey(d.workerId, d.siteId, d.date), d);
    return m;
  }, [offlineDrafts]);

  async function saveAttendance(
    worker: Worker,
    site: Site,
    status: AttendanceStatus,
    allowCorrection: boolean,
    existing?: AttendanceRecord
  ) {
    if (isOffline) {
      onQueueOfflineDraft({
        workerId: worker.id,
        siteId: site.id,
        date: selectedDate,
        status,
        remarks: 'Drafted offline',
        expectedUpdatedAt: existing?.updatedAt,
      });
      onToast(
        pick(lang, `Saved offline draft for ${worker.fullName}. Sync when online.`, `${worker.fullName} की हाजिरी ऑफलाइन ड्राफ्ट में सेव हुई।`),
        'info'
      );
      return;
    }

    if (!token) {
      onRequireAuth(pick(lang, 'Sign in or set Owner password to save attendance.', 'हाजिरी सेव करने के लिए लॉगिन करें।'));
      return;
    }

    const key = makeAttendanceKey(worker.id, site.id, selectedDate);
    setSavingKey(key);
    try {
      await apiRequest('/api/erp/attendance', {
        method: 'POST',
        token,
        body: {
          workerId: worker.id,
          siteId: site.id,
          date: selectedDate,
          status,
          allowCorrection,
          remarks: allowCorrection ? `Corrected from ${existing?.status ?? ''} to ${status}` : '',
        },
      });
      onToast(
        `${worker.fullName} · ${status === 'P' ? 'Present' : status === 'H' ? 'Half Day' : 'Absent'}`,
        'success'
      );
      await onRefreshState();
    } catch (err: unknown) {
      onToast(err instanceof Error ? err.message : 'Attendance save failed', 'error');
    } finally {
      setSavingKey(null);
    }
  }

  function handleStatusClick(worker: Worker, status: AttendanceStatus) {
    const site = siteMap.get(worker.assignedSiteId);
    if (!site) return;
    const key = makeAttendanceKey(worker.id, site.id, selectedDate);
    const existing = attByKey.get(key);
    if (existing && existing.status === status) return;
    if (existing) {
      // Module 6 & 7: Require confirmation for attendance corrections and log old/new values
      setPendingCorrection({ worker, site, existing, newStatus: status });
      return;
    }
    void saveAttendance(worker, site, status, false);
  }

  function triggerBulk(status: AttendanceStatus) {
    if (selectedSiteId === 'ALL') {
      onToast(pick(lang, 'Select a specific site first for bulk attendance.', 'बल्क हाजिरी के लिए पहले एक साइट चुनें।'), 'info');
      return;
    }
    const site = siteMap.get(selectedSiteId);
    if (!site) return;
    const unmarked = activeSiteWorkers.filter(
      (w) => !attByKey.has(makeAttendanceKey(w.id, site.id, selectedDate))
    );
    const targets = unmarked.length > 0 ? unmarked : activeSiteWorkers;
    if (targets.length === 0) return;
    setBulkConfirm({ status, targets, site });
  }

  async function executeBulk() {
    if (!bulkConfirm) return;
    if (!token) {
      setBulkConfirm(null);
      onRequireAuth(pick(lang, 'Sign in to save bulk attendance.', 'बल्क हाजिरी सेव करने के लिए लॉगिन करें।'));
      return;
    }
    setBusyModal(true);
    try {
      await apiRequest('/api/erp/attendance/bulk', {
        method: 'POST',
        token,
        body: {
          siteId: bulkConfirm.site.id,
          date: selectedDate,
          allowCorrection: true,
          entries: bulkConfirm.targets.map((w) => ({
            workerId: w.id,
            status: bulkConfirm.status,
            remarks: 'Bulk attendance',
          })),
        },
      });
      onToast(
        pick(
          lang,
          `Marked ${bulkConfirm.targets.length} workers as ${bulkConfirm.status}.`,
          `${bulkConfirm.targets.length} वर्कर की हाजिरी (${bulkConfirm.status}) सेव हुई।`
        ),
        'success'
      );
      setBulkConfirm(null);
      await onRefreshState();
    } catch (err: unknown) {
      onToast(err instanceof Error ? err.message : 'Bulk save failed', 'error');
    } finally {
      setBusyModal(false);
    }
  }

  // Monthly Matrix Days
  const daysInMonth = useMemo(() => {
    const [y, m] = selectedMonth.split('-').map(Number);
    const count = new Date(y, m, 0).getDate();
    return Array.from({ length: count }, (_, i) => String(i + 1).padStart(2, '0'));
  }, [selectedMonth]);

  const dailyCounts = useMemo(() => {
    let p = 0;
    let h = 0;
    let a = 0;
    let u = 0;
    for (const w of activeSiteWorkers) {
      const rec = attByKey.get(makeAttendanceKey(w.id, w.assignedSiteId, selectedDate));
      if (!rec) u++;
      else if (rec.status === 'P') p++;
      else if (rec.status === 'H') h++;
      else a++;
    }
    return { p, h, a, u };
  }, [activeSiteWorkers, attByKey, selectedDate]);

  function handleExportDailyExcel() {
    exportRowsToExcel(
      `daily-attendance-${selectedDate}`,
      'Daily Attendance',
      activeSiteWorkers.map((w) => {
        const rec = attByKey.get(makeAttendanceKey(w.id, w.assignedSiteId, selectedDate));
        return {
          WorkerID: w.workerCode,
          Name: w.fullName,
          Site: siteMap.get(w.assignedSiteId)?.name ?? '',
          Date: selectedDate,
          Status: rec?.status ?? 'UNMARKED',
          DayValue: rec?.dayValue ?? 0,
          WageSnapshotINR: rec?.dailyWageSnapshot ?? w.dailyWage,
          MarkedBy: rec?.markedByName ?? '-',
        };
      })
    );
  }

  function handleExportDailyPDF() {
    exportTableToPDF({
      company,
      filename: `attendance-${selectedDate}`,
      title: 'DAILY ATTENDANCE REGISTER',
      subtitle: `Date: ${formatShortDate(selectedDate)} (Asia/Kolkata)`,
      summaryLines: [
        { label: 'Present (P)', value: String(dailyCounts.p) },
        { label: 'Half Day (H)', value: String(dailyCounts.h) },
        { label: 'Absent (A)', value: String(dailyCounts.a) },
        { label: 'Unmarked', value: String(dailyCounts.u) },
      ],
      headers: ['ID', 'Worker', 'Site', 'Status', 'Day Value', 'Wage Snapshot', 'Marked By'],
      rows: activeSiteWorkers.map((w) => {
        const rec = attByKey.get(makeAttendanceKey(w.id, w.assignedSiteId, selectedDate));
        return [
          w.workerCode,
          w.fullName,
          siteMap.get(w.assignedSiteId)?.name ?? '',
          rec?.status ?? 'UNMARKED',
          rec ? String(rec.dayValue) : '-',
          formatINR(rec?.dailyWageSnapshot ?? w.dailyWage),
          rec?.markedByName ?? '-',
        ];
      }),
    });
  }

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div>
          <h1 className="font-display text-2xl font-semibold text-white">
            {pick(lang, 'Attendance Register', 'हाजिरी रजिस्टर')}
          </h1>
          <p className="text-sm text-[#9BB0C9] mt-0.5">
            {pick(
              lang,
              'Present (1) · Half Day (0.5) · Absent (0) · Duplicate-proof Asia/Kolkata keys with correction audit log.',
              'प्रेजेंट (1) · हाफ-डे (0.5) · एब्सेंट (0) · डुप्लीकेट रोकथाम और ऑडिट लॉग सहित।'
            )}
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          {offlineDrafts.length > 0 && (
            <button
              type="button"
              onClick={() => void onSyncOfflineDrafts()}
              className="px-3.5 py-2 rounded-lg bg-amber-500/15 border border-amber-500/40 text-xs font-medium text-amber-300 hover:bg-amber-500/25 inline-flex items-center gap-1.5 cursor-pointer whitespace-nowrap"
            >
              <RefreshCw className="w-3.5 h-3.5" />
              {pick(lang, `Sync ${offlineDrafts.length} Offline Drafts`, `${offlineDrafts.length} ऑफलाइन ड्राफ्ट सिंक करें`)}
            </button>
          )}
          <button
            type="button"
            onClick={handleExportDailyExcel}
            className="px-3.5 py-2 rounded-lg border border-white/12 text-xs text-[#9BB0C9] hover:text-white hover:bg-white/5 inline-flex items-center gap-1.5 cursor-pointer"
          >
            <Download className="w-3.5 h-3.5" />
            Excel
          </button>
          <button
            type="button"
            onClick={handleExportDailyPDF}
            className="px-3.5 py-2 rounded-lg border border-white/12 text-xs text-[#9BB0C9] hover:text-white hover:bg-white/5 inline-flex items-center gap-1.5 cursor-pointer"
          >
            <Download className="w-3.5 h-3.5" />
            PDF
          </button>
        </div>
      </div>

      {/* Controls Bar */}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex flex-wrap items-center gap-3">
          <div className="flex items-center gap-1 p-1 bg-[#11243B] border border-white/[0.08] rounded-lg">
            <button
              type="button"
              onClick={() => setTab('daily')}
              className={`px-3.5 py-1.5 rounded-md text-xs font-medium cursor-pointer whitespace-nowrap ${
                tab === 'daily' ? 'bg-[#D4AF57] text-[#081426]' : 'text-[#9BB0C9] hover:text-white'
              }`}
            >
              {pick(lang, 'Daily Register', 'दैनिक हाजिरी')}
            </button>
            <button
              type="button"
              onClick={() => setTab('monthly')}
              className={`px-3.5 py-1.5 rounded-md text-xs font-medium cursor-pointer whitespace-nowrap ${
                tab === 'monthly' ? 'bg-[#D4AF57] text-[#081426]' : 'text-[#9BB0C9] hover:text-white'
              }`}
            >
              {pick(lang, 'Monthly Matrix', 'मासिक शीट')}
            </button>
          </div>

          <select
            value={selectedSiteId}
            onChange={(e) => setSelectedSiteId(e.target.value)}
            className="px-3.5 py-2 rounded-lg bg-[#11243B] border border-white/[0.08] text-xs text-white focus:outline-none focus:border-[#D4AF57]"
          >
            <option value="ALL">{pick(lang, 'All Sites', 'सभी साइट्स')}</option>
            {sites.map((s) => (
              <option key={s.id} value={s.id}>
                {s.name}
              </option>
            ))}
          </select>

          {tab === 'daily' ? (
            <div className="inline-flex items-center gap-2 px-3 py-1.5 rounded-lg bg-[#11243B] border border-white/[0.08]">
              <Calendar className="w-3.5 h-3.5 text-[#D4AF57]" />
              <input
                type="date"
                value={selectedDate}
                max={today}
                onChange={(e) => setSelectedDate(e.target.value)}
                className="bg-transparent text-xs text-white font-mono focus:outline-none"
              />
            </div>
          ) : (
            <input
              type="month"
              value={selectedMonth}
              onChange={(e) => setSelectedMonth(e.target.value)}
              className="px-3.5 py-2 rounded-lg bg-[#11243B] border border-white/[0.08] text-xs text-white font-mono focus:outline-none focus:border-[#D4AF57]"
            />
          )}
        </div>

        {tab === 'daily' && canMarkAttendance && !isOffline && (
          <button
            type="button"
            onClick={() => triggerBulk('P')}
            className="px-3.5 py-2 rounded-lg bg-emerald-600/20 hover:bg-emerald-600/30 border border-emerald-500/35 text-xs font-medium text-emerald-300 inline-flex items-center gap-1.5 cursor-pointer whitespace-nowrap"
          >
            <CheckCheck className="w-4 h-4" />
            {pick(lang, 'Bulk Mark Present', 'सभी प्रेजेंट लगाएं')}
          </button>
        )}
      </div>

      {isOffline && (
        <div className="flex items-center gap-2.5 text-xs text-amber-300 bg-amber-500/10 border border-amber-500/25 rounded-lg px-4 py-2.5">
          <CloudOff className="w-4 h-4 shrink-0" />
          <span>
            {pick(
              lang,
              'Offline mode active: attendance taps are saved as local drafts and checked for conflicts when connectivity returns.',
              'ऑफलाइन मोड: हाजिरी लोकल ड्राफ्ट में सेव होगी और नेटवर्क आने पर सिंक होगी।'
            )}
          </span>
        </div>
      )}

      {tab === 'daily' ? (
        <div className="bg-[#11243B] border border-white/[0.08] rounded-xl overflow-hidden">
          {/* Summary Strip */}
          <div className="grid grid-cols-4 divide-x divide-white/[0.07] bg-[#0C1C33] border-b border-white/[0.08] text-xs">
            <div className="p-3.5">
              <span className="text-[#9BB0C9]">{pick(lang, 'Present', 'प्रेजेंट')}</span>
              <p className="font-mono tabular-nums text-lg font-semibold text-emerald-400 mt-0.5">{dailyCounts.p}</p>
            </div>
            <div className="p-3.5">
              <span className="text-[#9BB0C9]">{pick(lang, 'Half Day', 'हाफ-डे')}</span>
              <p className="font-mono tabular-nums text-lg font-semibold text-amber-400 mt-0.5">{dailyCounts.h}</p>
            </div>
            <div className="p-3.5">
              <span className="text-[#9BB0C9]">{pick(lang, 'Absent', 'एब्सेंट')}</span>
              <p className="font-mono tabular-nums text-lg font-semibold text-red-400 mt-0.5">{dailyCounts.a}</p>
            </div>
            <div className="p-3.5">
              <span className="text-[#9BB0C9]">{pick(lang, 'Unmarked', 'बाकी')}</span>
              <p className="font-mono tabular-nums text-lg font-semibold text-white mt-0.5">{dailyCounts.u}</p>
            </div>
          </div>

          <div className="divide-y divide-white/[0.06]">
            {activeSiteWorkers.length === 0 ? (
              <p className="py-10 text-center text-sm text-[#9BB0C9]">
                {pick(lang, 'No active workers assigned to this site.', 'इस साइट पर कोई सक्रिय वर्कर नहीं है।')}
              </p>
            ) : (
              activeSiteWorkers.map((w) => {
                const key = makeAttendanceKey(w.id, w.assignedSiteId, selectedDate);
                const rec = attByKey.get(key);
                const draft = draftByKey.get(key);
                const activeStatus = draft?.status ?? rec?.status ?? null;
                const busy = savingKey === key;

                return (
                  <div
                    key={w.id}
                    className="px-4 sm:px-5 py-3.5 flex flex-col sm:flex-row sm:items-center justify-between gap-3 hover:bg-white/[0.02]"
                  >
                    <div>
                      <div className="flex items-center gap-2">
                        <span className="font-mono text-xs text-[#D4AF57]">{w.workerCode}</span>
                        <span className="font-medium text-white text-sm">{w.fullName}</span>
                        {draft && (
                          <span className="text-[11px] text-amber-300">· Offline draft</span>
                        )}
                      </div>
                      <p className="text-xs text-[#9BB0C9] mt-0.5">
                        {siteMap.get(w.assignedSiteId)?.name ?? '—'} <span aria-hidden="true">·</span>{' '}
                        <span className="font-mono tabular-nums">{formatINR(rec?.dailyWageSnapshot ?? w.dailyWage)}/day</span>
                        {rec && (
                          <>
                            {' '}
                            <span aria-hidden="true">·</span> By {rec.markedByName}
                          </>
                        )}
                      </p>
                    </div>

                    <div className="flex items-center gap-2 shrink-0">
                      {(
                        [
                          ['P', pick(lang, 'Present', 'P · पूरा'), 'bg-emerald-600 text-white border-emerald-500'],
                          ['H', pick(lang, 'Half (0.5)', 'H · आधा'), 'bg-amber-500 text-[#081426] border-amber-400'],
                          ['A', pick(lang, 'Absent', 'A · अनुप.'), 'bg-red-600 text-white border-red-500'],
                        ] as Array<[AttendanceStatus, string, string]>
                      ).map(([code, label, activeCls]) => {
                        const selected = activeStatus === code;
                        return (
                          <button
                            key={code}
                            type="button"
                            disabled={!canMarkAttendance || busy}
                            onClick={() => handleStatusClick(w, code)}
                            className={`min-h-[40px] px-3.5 py-2 rounded-lg text-xs font-semibold border transition-colors cursor-pointer whitespace-nowrap disabled:opacity-50 ${
                              selected
                                ? activeCls
                                : 'bg-[#081426] text-[#9BB0C9] border-white/12 hover:border-white/30 hover:text-white'
                            }`}
                          >
                            {label}
                          </button>
                        );
                      })}
                      {canDelete && rec && !isOffline && (
                        <button
                          type="button"
                          onClick={() => {
                            if (!token) {
                              onRequireAuth('Sign in as Owner to delete attendance.');
                              return;
                            }
                            setDeleteTarget({ rec, workerName: w.fullName });
                          }}
                          title={pick(lang, 'Delete Attendance', 'हाजिरी हटाएं')}
                          className="min-h-[40px] px-2.5 py-2 rounded-lg border border-white/12 text-[#9BB0C9] hover:text-red-400 hover:border-red-500/40 cursor-pointer"
                        >
                          <Trash2 className="w-3.5 h-3.5" />
                        </button>
                      )}
                    </div>
                  </div>
                );
              })
            )}
          </div>
        </div>
      ) : (
        <div className="bg-[#11243B] border border-white/[0.08] rounded-xl overflow-x-auto">
          <table className="w-full text-xs text-left">
            <thead className="bg-[#0C1C33] text-[#9BB0C9] border-b border-white/[0.08]">
              <tr>
                <th className="py-3 px-3 sticky left-0 bg-[#0C1C33] min-w-[150px] z-10">
                  {pick(lang, 'Worker', 'वर्कर')}
                </th>
                {daysInMonth.map((d) => (
                  <th key={d} className="py-3 px-1.5 text-center font-mono">
                    {d}
                  </th>
                ))}
                <th className="py-3 px-3 text-right font-mono text-[#D4AF57]">Total</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-white/[0.06]">
              {activeSiteWorkers.map((w) => {
                let totalDays = 0;
                return (
                  <tr key={w.id} className="hover:bg-white/[0.02]">
                    <td className="py-2.5 px-3 sticky left-0 bg-[#11243B] font-medium text-white whitespace-nowrap z-10">
                      {w.fullName}
                    </td>
                    {daysInMonth.map((d) => {
                      const iso = `${selectedMonth}-${d}`;
                      const rec = attendance.find((a) => a.workerId === w.id && a.date === iso);
                      if (rec) totalDays += rec.dayValue;
                      return (
                        <td key={d} className="py-2 px-1 text-center font-mono">
                          {rec ? (
                            <span
                              className={
                                rec.status === 'P'
                                  ? 'text-emerald-400 font-semibold'
                                  : rec.status === 'H'
                                    ? 'text-amber-400 font-semibold'
                                    : 'text-red-400'
                              }
                            >
                              {rec.status}
                            </span>
                          ) : (
                            <span className="text-white/15">·</span>
                          )}
                        </td>
                      );
                    })}
                    <td className="py-2.5 px-3 text-right font-mono tabular-nums font-semibold text-[#D4AF57]">
                      {totalDays.toFixed(1)}
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      )}

      {/* Attendance Correction Confirmation */}
      <ConfirmModal
        open={Boolean(pendingCorrection)}
        lang={lang}
        busy={busyModal}
        title={pick(lang, 'Confirm Attendance Correction', 'हाजिरी सुधार की पुष्टि करें')}
        description={pick(
          lang,
          'Both the previous and new attendance status will be preserved in the audit log.',
          'पुराना और नया दोनों स्टेटस ऑडिट लॉग में सुरक्षित रखे जाएंगे।'
        )}
        fields={
          pendingCorrection
            ? [
                { label: 'Worker', value: pendingCorrection.worker.fullName },
                { label: 'Site', value: pendingCorrection.site.name },
                { label: 'Date (IST)', value: formatShortDate(selectedDate) },
                { label: 'Old Status', value: pendingCorrection.existing.status },
                { label: 'New Status', value: pendingCorrection.newStatus },
              ]
            : []
        }
        onCancel={() => setPendingCorrection(null)}
        onConfirm={async () => {
          if (!pendingCorrection) return;
          setBusyModal(true);
          const item = pendingCorrection;
          setPendingCorrection(null);
          await saveAttendance(item.worker, item.site, item.newStatus, true, item.existing);
          setBusyModal(false);
        }}
      />

      {/* Bulk Attendance Confirmation */}
      <ConfirmModal
        open={Boolean(bulkConfirm)}
        lang={lang}
        busy={busyModal}
        title={pick(lang, 'Confirm Bulk Attendance', 'बल्क हाजिरी पुष्टि')}
        fields={
          bulkConfirm
            ? [
                { label: 'Site', value: bulkConfirm.site.name },
                { label: 'Date (IST)', value: formatShortDate(selectedDate) },
                { label: 'Workers Included', value: String(bulkConfirm.targets.length) },
                { label: 'Mark Status', value: bulkConfirm.status === 'P' ? 'Present (1 day)' : bulkConfirm.status },
              ]
            : []
        }
        onCancel={() => setBulkConfirm(null)}
        onConfirm={() => void executeBulk()}
      />

      <ConfirmModal
        open={Boolean(deleteTarget)}
        lang={lang}
        tone="danger"
        busy={busyModal}
        title={pick(lang, 'Delete Attendance Entry', 'हाजिरी एंट्री हटाएं')}
        fields={
          deleteTarget
            ? [
                { label: 'Worker', value: deleteTarget.workerName },
                { label: 'Date (IST)', value: formatShortDate(deleteTarget.rec.date) },
                { label: 'Status', value: deleteTarget.rec.status },
              ]
            : []
        }
        onCancel={() => setDeleteTarget(null)}
        onConfirm={async () => {
          if (!deleteTarget) return;
          setBusyModal(true);
          try {
            await apiRequest(`/api/erp/attendance/${deleteTarget.rec.id}`, {
              method: 'DELETE',
              token,
            });
            onToast(pick(lang, 'Attendance record deleted.', 'हाजिरी रिकॉर्ड हटाया गया।'), 'info');
            setDeleteTarget(null);
            await onRefreshState();
          } catch (err: unknown) {
            onToast(err instanceof Error ? err.message : 'Delete failed', 'error');
          } finally {
            setBusyModal(false);
          }
        }}
      />
    </div>
  );
};
