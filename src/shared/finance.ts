import type {
  AttendanceRecord,
  AttendanceStatus,
  BillStatus,
  ClientBill,
  DashboardMetrics,
  ExpenseRecord,
  Site,
  SmartNotification,
  WorkEntry,
  Worker,
  WorkerKhataSummary,
  WorkerTransaction,
} from './types.js';

/**
 * Decimal-safe integer paise arithmetic (1 INR = 100 paise).
 * Prevents IEEE-754 floating-point drift across financial ledgers and billing.
 */
export function toPaise(rupees: number): number {
  if (!Number.isFinite(rupees)) return 0;
  return Math.round((rupees + Number.EPSILON) * 100);
}

export function fromPaise(paise: number): number {
  if (!Number.isFinite(paise)) return 0;
  return Math.round(paise) / 100;
}

export function addMoney(...values: number[]): number {
  return fromPaise(values.reduce((sum, v) => sum + toPaise(v), 0));
}

export function subMoney(a: number, b: number): number {
  return fromPaise(toPaise(a) - toPaise(b));
}

export function mulMoney(amount: number, factor: number): number {
  if (!Number.isFinite(amount) || !Number.isFinite(factor)) return 0;
  return fromPaise(Math.round(amount * factor * 100));
}

export function pctMoney(amount: number, pct: number): number {
  if (!Number.isFinite(amount) || !Number.isFinite(pct)) return 0;
  return fromPaise(Math.round((toPaise(amount) * pct) / 100));
}

export function roundRupeeDisplay(amount: number): number {
  return Math.round(fromPaise(toPaise(amount)));
}

export function formatINR(amount: number, showDecimals = false): string {
  const safe = Number.isFinite(amount) ? amount : 0;
  const isNeg = safe < 0;
  const abs = Math.abs(safe);
  const formatted = new Intl.NumberFormat('en-IN', {
    minimumFractionDigits: showDecimals ? 2 : 0,
    maximumFractionDigits: showDecimals ? 2 : 0,
  }).format(showDecimals ? fromPaise(toPaise(abs)) : Math.round(abs));
  return `${isNeg ? '-' : ''}₹${formatted}`;
}

export function formatNumberIN(n: number, decimals = 0): string {
  const safe = Number.isFinite(n) ? n : 0;
  return new Intl.NumberFormat('en-IN', {
    minimumFractionDigits: decimals,
    maximumFractionDigits: decimals,
  }).format(safe);
}

/**
 * Returns current date string YYYY-MM-DD in Asia/Kolkata timezone.
 */
export function getTodayIST(refDate: Date = new Date()): string {
  const parts = new Intl.DateTimeFormat('en-CA', {
    timeZone: 'Asia/Kolkata',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).formatToParts(refDate);
  const year = parts.find((p) => p.type === 'year')?.value ?? '2026';
  const month = parts.find((p) => p.type === 'month')?.value ?? '01';
  const day = parts.find((p) => p.type === 'day')?.value ?? '01';
  return `${year}-${month}-${day}`;
}

export function getNowISTLabel(refDate: Date = new Date()): string {
  return new Intl.DateTimeFormat('en-IN', {
    timeZone: 'Asia/Kolkata',
    day: '2-digit',
    month: 'short',
    year: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
    hour12: true,
  }).format(refDate);
}

export function getMonthIST(refDate: Date = new Date()): string {
  return getTodayIST(refDate).slice(0, 7);
}

export function getAttendanceDayValue(status: AttendanceStatus): number {
  if (status === 'P') return 1;
  if (status === 'H') return 0.5;
  return 0;
}

export function makeAttendanceKey(workerId: string, siteId: string, date: string): string {
  return `${workerId}_${siteId}_${date}`;
}

export function shiftDateISO(dateISO: string, deltaDays: number): string {
  const [y, m, d] = dateISO.split('-').map(Number);
  const dt = new Date(Date.UTC(y, m - 1, d + deltaDays));
  const yy = dt.getUTCFullYear();
  const mm = String(dt.getUTCMonth() + 1).padStart(2, '0');
  const dd = String(dt.getUTCDate()).padStart(2, '0');
  return `${yy}-${mm}-${dd}`;
}

export function formatShortDate(dateISO: string): string {
  if (!dateISO || dateISO.length < 10) return dateISO;
  const [y, m, d] = dateISO.slice(0, 10).split('-').map(Number);
  const months = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
  return `${String(d).padStart(2, '0')} ${months[(m - 1) % 12]} ${y}`;
}

/**
 * Decimal-safe Client Bill calculator (Module 12).
 */
export function computeClientBillTotals(input: {
  sqft: number;
  rate: number;
  holdPercentage: number;
  advanceReceived: number;
  paymentReceived: number;
  previousOutstanding: number;
  dueDate: string;
  todayIST?: string;
}): {
  grossAmount: number;
  holdAmount: number;
  finalBalance: number;
  status: BillStatus;
} {
  const grossPaise = Math.round(input.sqft * input.rate * 100);
  const holdPaise = Math.round((grossPaise * input.holdPercentage) / 100);
  const finalPaise =
    toPaise(input.previousOutstanding) +
    grossPaise -
    holdPaise -
    toPaise(input.advanceReceived) -
    toPaise(input.paymentReceived);

  const grossAmount = fromPaise(grossPaise);
  const holdAmount = fromPaise(holdPaise);
  const finalBalance = fromPaise(finalPaise);
  const totalPaid = toPaise(input.advanceReceived) + toPaise(input.paymentReceived);
  const today = input.todayIST ?? getTodayIST();

  let status: BillStatus = 'pending';
  if (finalPaise <= 0) {
    status = 'paid';
  } else if (input.dueDate && input.dueDate < today) {
    status = 'overdue';
  } else if (totalPaid > 0) {
    status = 'partial';
  }

  return { grossAmount, holdAmount, finalBalance, status };
}

/**
 * Compute Worker Khata & Salary Engine (Module 8).
 * Preserves historical site-wise attendance & dailyWageSnapshot when a worker transfers sites.
 * Advances are NEVER double-counted as expenses. Salary payments are NEVER counted as new earnings.
 */
export function computeWorkerKhata(params: {
  worker: Worker;
  sites: Site[];
  attendance: AttendanceRecord[];
  transactions: WorkerTransaction[];
  fromDate?: string;
  toDate?: string;
  siteFilterId?: string;
}): WorkerKhataSummary {
  const { worker, sites, attendance, transactions, fromDate, toDate, siteFilterId } = params;
  const siteMap = new Map(sites.map((s) => [s.id, s.name]));

  const inRange = (d: string) => {
    if (fromDate && d < fromDate) return false;
    if (toDate && d > toDate) return false;
    return true;
  };

  const wAtt = attendance.filter(
    (a) => a.workerId === worker.id && inRange(a.date) && (!siteFilterId || siteFilterId === 'ALL' || a.siteId === siteFilterId)
  );
  const wTx = transactions.filter(
    (t) => t.workerId === worker.id && inRange(t.date) && (!siteFilterId || siteFilterId === 'ALL' || t.siteId === siteFilterId)
  );

  let presentDays = 0;
  let halfDays = 0;
  let absentDays = 0;
  let attendanceEarnedPaise = 0;

  const breakdownMap = new Map<
    string,
    {
      siteId: string;
      siteName: string;
      presentDays: number;
      halfDays: number;
      absentDays: number;
      totalDays: number;
      earnedPaise: number;
      advancesPaise: number;
      paidPaise: number;
    }
  >();

  const ensureSiteBucket = (sid: string) => {
    let bucket = breakdownMap.get(sid);
    if (!bucket) {
      bucket = {
        siteId: sid,
        siteName: siteMap.get(sid) ?? 'Unknown Site',
        presentDays: 0,
        halfDays: 0,
        absentDays: 0,
        totalDays: 0,
        earnedPaise: 0,
        advancesPaise: 0,
        paidPaise: 0,
      };
      breakdownMap.set(sid, bucket);
    }
    return bucket;
  };

  for (const rec of wAtt) {
    const b = ensureSiteBucket(rec.siteId);
    const wage = rec.dailyWageSnapshot > 0 ? rec.dailyWageSnapshot : worker.dailyWage;
    if (rec.status === 'P') {
      presentDays += 1;
      b.presentDays += 1;
      b.totalDays += 1;
      const earned = toPaise(wage);
      attendanceEarnedPaise += earned;
      b.earnedPaise += earned;
    } else if (rec.status === 'H') {
      halfDays += 1;
      b.halfDays += 1;
      b.totalDays += 0.5;
      const earned = Math.round(toPaise(wage) * 0.5);
      attendanceEarnedPaise += earned;
      b.earnedPaise += earned;
    } else {
      absentDays += 1;
      b.absentDays += 1;
    }
  }

  let extraEarningsPaise = 0;
  let adjustmentsPaise = 0;
  let totalAdvancePaise = 0;
  let totalPaidPaise = 0;
  let deductionsPaise = 0;

  for (const tx of wTx) {
    const b = ensureSiteBucket(tx.siteId);
    const p = toPaise(tx.amount);
    switch (tx.type) {
      case 'extra_earning':
        extraEarningsPaise += p;
        b.earnedPaise += p;
        break;
      case 'adjustment':
        adjustmentsPaise += p;
        break;
      case 'advance':
        totalAdvancePaise += p;
        b.advancesPaise += p;
        break;
      case 'salary_payment':
        totalPaidPaise += p;
        b.paidPaise += p;
        break;
      case 'deduction':
        deductionsPaise += p;
        break;
    }
  }

  const totalEarnedPaise = attendanceEarnedPaise + extraEarningsPaise;
  const netPayablePaise =
    totalEarnedPaise + adjustmentsPaise - totalAdvancePaise - totalPaidPaise - deductionsPaise;

  return {
    workerId: worker.id,
    workerCode: worker.workerCode,
    workerName: worker.fullName,
    mobile: worker.mobile,
    siteId: worker.assignedSiteId,
    siteName: siteMap.get(worker.assignedSiteId) ?? 'Unassigned',
    status: worker.status,
    hasBankAccount: worker.hasBankAccount,
    dailyWage: worker.dailyWage,
    presentDays,
    halfDays,
    absentDays,
    totalAttendanceDays: presentDays + halfDays * 0.5,
    attendanceEarned: fromPaise(attendanceEarnedPaise),
    extraEarnings: fromPaise(extraEarningsPaise),
    totalEarned: fromPaise(totalEarnedPaise),
    adjustments: fromPaise(adjustmentsPaise),
    totalAdvance: fromPaise(totalAdvancePaise),
    totalPaid: fromPaise(totalPaidPaise),
    deductions: fromPaise(deductionsPaise),
    netPayable: fromPaise(netPayablePaise),
    remainingBalance: fromPaise(netPayablePaise),
    siteBreakdown: Array.from(breakdownMap.values()).map((b) => ({
      siteId: b.siteId,
      siteName: b.siteName,
      presentDays: b.presentDays,
      halfDays: b.halfDays,
      absentDays: b.absentDays,
      totalDays: b.totalDays,
      earned: fromPaise(b.earnedPaise),
      advances: fromPaise(b.advancesPaise),
      paid: fromPaise(b.paidPaise),
    })),
  };
}

/**
 * Operational Expenses exclude `advance` records that are already linked to a WorkerTransaction
 * so advances are NEVER double-counted in profit & loss or total expenses.
 */
export function computeOperationalExpensesTotal(expenses: ExpenseRecord[]): number {
  let paise = 0;
  for (const e of expenses) {
    if (e.category === 'advance' && e.linkedTransactionId) {
      continue;
    }
    paise += toPaise(e.amount);
  }
  return fromPaise(paise);
}

/**
 * Compute all 12 real-time Dashboard Metrics directly from persisted database arrays.
 */
export function computeDashboardMetrics(params: {
  sites: Site[];
  workers: Worker[];
  attendance: AttendanceRecord[];
  transactions: WorkerTransaction[];
  expenses: ExpenseRecord[];
  workEntries: WorkEntry[];
  bills: ClientBill[];
  todayIST?: string;
  monthFilter?: string; // 'YYYY-MM' or 'ALL'
  siteFilterId?: string; // 'ALL' or site.id
}): DashboardMetrics {
  const todayDate = params.todayIST ?? getTodayIST();
  const month = params.monthFilter ?? todayDate.slice(0, 7);
  const siteFilter = params.siteFilterId && params.siteFilterId !== 'ALL' ? params.siteFilterId : null;

  const visibleSites = siteFilter ? params.sites.filter((s) => s.id === siteFilter) : params.sites;
  const visibleSiteIds = new Set(visibleSites.map((s) => s.id));

  const visibleWorkers = siteFilter
    ? params.workers.filter((w) => w.assignedSiteId === siteFilter)
    : params.workers;
  const activeWorkers = visibleWorkers.filter((w) => w.status === 'active');

  const inMonth = (d: string) => (month === 'ALL' ? true : d.startsWith(month));

  const filteredAtt = params.attendance.filter(
    (a) => visibleSiteIds.has(a.siteId) && inMonth(a.date)
  );
  const todayAtt = params.attendance.filter(
    (a) => visibleSiteIds.has(a.siteId) && a.date === todayDate
  );

  // Use one status per active worker for today's headcount
  const todayByWorker = new Map<string, AttendanceStatus>();
  for (const a of todayAtt) {
    todayByWorker.set(a.workerId, a.status);
  }

  let todayPresent = 0;
  let todayHalfDay = 0;
  let todayAbsent = 0;
  for (const status of todayByWorker.values()) {
    if (status === 'P') todayPresent += 1;
    else if (status === 'H') todayHalfDay += 1;
    else todayAbsent += 1;
  }
  const todayUnmarked = Math.max(0, activeWorkers.length - todayByWorker.size);

  // Worker khata totals across period
  const khataFrom = month === 'ALL' ? undefined : `${month}-01`;
  const khataTo = month === 'ALL' ? undefined : `${month}-31`;
  const khatas = params.workers.map((w) =>
    computeWorkerKhata({
      worker: w,
      sites: params.sites,
      attendance: params.attendance,
      transactions: params.transactions,
      fromDate: khataFrom,
      toDate: khataTo,
      siteFilterId: siteFilter ?? 'ALL',
    })
  );

  const totalAttendanceDays = khatas.reduce((s, k) => s + k.totalAttendanceDays, 0);
  const totalWorkerAdvances = addMoney(...khatas.map((k) => k.totalAdvance));
  const totalSalaryEarned = addMoney(...khatas.map((k) => k.totalEarned));
  const totalPaymentsMade = addMoney(...khatas.map((k) => k.totalPaid));
  const totalOutstandingWorkerBalance = addMoney(...khatas.map((k) => k.remainingBalance));
  const totalSalaryPayable = addMoney(...khatas.filter((k) => k.remainingBalance > 0).map((k) => k.remainingBalance));

  const filteredExpenses = params.expenses.filter(
    (e) => visibleSiteIds.has(e.siteId) && inMonth(e.date)
  );
  const totalOperationalExpenses = computeOperationalExpensesTotal(filteredExpenses);
  const totalCashOutflow = addMoney(totalOperationalExpenses, totalWorkerAdvances, totalPaymentsMade);

  const filteredBills = params.bills.filter((b) => visibleSiteIds.has(b.siteId));
  const totalGrossBilled = addMoney(...filteredBills.map((b) => b.grossAmount));
  const totalClientReceived = addMoney(
    ...filteredBills.map((b) => addMoney(b.advanceReceived, b.paymentReceived))
  );
  const totalHoldRetention = addMoney(...filteredBills.map((b) => b.holdAmount));
  const pendingBillsList = filteredBills.filter((b) => b.finalBalance > 0);
  const pendingClientBillsAmount = addMoney(...pendingBillsList.map((b) => b.finalBalance));

  const filteredWork = params.workEntries.filter((w) => visibleSiteIds.has(w.siteId));
  const totalCompletedSqft = filteredWork
    .filter((w) => w.status === 'completed')
    .reduce((s, w) => s + w.sqft, 0);
  const totalEstimatedSqft = visibleSites.reduce((s, st) => s + (st.estimatedSqft || 0), 0);
  const overallProgressPct =
    totalEstimatedSqft > 0 ? Math.min(100, Math.round((totalCompletedSqft / totalEstimatedSqft) * 100)) : 0;

  const siteSummaries = visibleSites.map((site) => {
    const sWorkers = params.workers.filter((w) => w.assignedSiteId === site.id && w.status === 'active');
    const sToday = params.attendance.filter((a) => a.siteId === site.id && a.date === todayDate);
    const sp = sToday.filter((a) => a.status === 'P').length;
    const sh = sToday.filter((a) => a.status === 'H').length;
    const sa = sToday.filter((a) => a.status === 'A').length;
    const sMonthAtt = filteredAtt.filter((a) => a.siteId === site.id);
    const sDays = sMonthAtt.reduce((sum, a) => sum + getAttendanceDayValue(a.status), 0);

    const sWork = params.workEntries.filter((w) => w.siteId === site.id);
    const sCompletedSqft = sWork.filter((w) => w.status === 'completed').reduce((s, w) => s + w.sqft, 0);
    const sWorkValue = addMoney(...sWork.map((w) => w.totalAmount));
    const sProgress =
      site.estimatedSqft > 0 ? Math.min(100, Math.round((sCompletedSqft / site.estimatedSqft) * 100)) : 0;

    const sMonthExpList = params.expenses.filter((e) => e.siteId === site.id && inMonth(e.date));
    const sExp = computeOperationalExpensesTotal(sMonthExpList);
    const sMaterialExp = computeOperationalExpensesTotal(
      sMonthExpList.filter((e) => e.category === 'material')
    );
    const sOtherExp = subMoney(sExp, sMaterialExp);
    const sTx = params.transactions.filter((t) => t.siteId === site.id && inMonth(t.date));
    const sAdv = addMoney(...sTx.filter((t) => t.type === 'advance').map((t) => t.amount));
    const sPaid = addMoney(...sTx.filter((t) => t.type === 'salary_payment').map((t) => t.amount));
    const sEarnedPaise = sMonthAtt.reduce(
      (sum, a) => sum + Math.round(toPaise(a.dailyWageSnapshot) * getAttendanceDayValue(a.status)),
      0
    );
    const sExtra = addMoney(...sTx.filter((t) => t.type === 'extra_earning').map((t) => t.amount));
    const sDed = addMoney(...sTx.filter((t) => t.type === 'deduction').map((t) => t.amount));
    const sAdj = addMoney(...sTx.filter((t) => t.type === 'adjustment').map((t) => t.amount));
    const sLabourCost = addMoney(fromPaise(sEarnedPaise), sExtra);
    const sSalaryPayable = subMoney(
      addMoney(sLabourCost, sAdj),
      addMoney(sAdv, sPaid, sDed)
    );

    const sBills = params.bills.filter((b) => b.siteId === site.id);
    const sGross = addMoney(...sBills.map((b) => b.grossAmount));
    const sPending = addMoney(...sBills.filter((b) => b.finalBalance > 0).map((b) => b.finalBalance));
    const sRevenueBase = sGross > 0 ? sGross : sWorkValue;
    const sNetProfit = subMoney(sRevenueBase, addMoney(sLabourCost, sExp));

    return {
      siteId: site.id,
      siteName: site.name,
      status: site.status,
      location: site.location,
      supervisorName: site.supervisorName,
      activeWorkers: sWorkers.length,
      todayPresent: sp,
      todayHalfDay: sh,
      todayAbsent: sa,
      todayUnmarked: Math.max(0, sWorkers.length - sToday.length),
      totalAttendanceDays: sDays,
      completedSqft: sCompletedSqft,
      estimatedSqft: site.estimatedSqft,
      progressPct: sProgress,
      workValue: sWorkValue,
      labourCost: sLabourCost,
      materialExpenses: sMaterialExp,
      otherExpenses: sOtherExp,
      expenses: sExp,
      advances: sAdv,
      payments: sPaid,
      salaryPayable: sSalaryPayable,
      grossBilled: sGross,
      pendingBills: sPending,
      netProfit: sNetProfit,
      imageUrl: site.imageUrl,
    };
  });

  // 14-day attendance trend ending todayIST
  const attendanceTrend: DashboardMetrics['attendanceTrend'] = [];
  for (let i = 13; i >= 0; i--) {
    const d = shiftDateISO(todayDate, -i);
    const dayRecs = params.attendance.filter((a) => visibleSiteIds.has(a.siteId) && a.date === d);
    attendanceTrend.push({
      date: d,
      label: d.slice(8, 10) + '/' + d.slice(5, 7),
      present: dayRecs.filter((a) => a.status === 'P').length,
      halfDay: dayRecs.filter((a) => a.status === 'H').length,
      absent: dayRecs.filter((a) => a.status === 'A').length,
    });
  }

  return {
    todayDate,
    month,
    totalActiveWorkers: activeWorkers.length,
    totalWorkers: visibleWorkers.length,
    todayPresent,
    todayAbsent,
    todayHalfDay,
    todayUnmarked,
    totalAttendanceDays,
    totalWorkerAdvances,
    totalSalaryEarned,
    totalSalaryPayable,
    totalPaymentsMade,
    totalOutstandingWorkerBalance,
    totalOperationalExpenses,
    totalCashOutflow,
    totalGrossBilled,
    totalClientReceived,
    totalHoldRetention,
    pendingClientBillsAmount,
    pendingClientBillsCount: pendingBillsList.length,
    totalCompletedSqft,
    totalEstimatedSqft,
    overallProgressPct,
    siteSummaries,
    attendanceTrend,
  };
}

/**
 * Dynamic notifications derived directly from live database state (Module 17).
 */
export function computeNotifications(params: {
  sites: Site[];
  workers: Worker[];
  attendance: AttendanceRecord[];
  transactions: WorkerTransaction[];
  bills: ClientBill[];
  highAdvanceThreshold: number;
  salaryClosingDay: number;
  todayIST?: string;
}): SmartNotification[] {
  const today = params.todayIST ?? getTodayIST();
  const month = today.slice(0, 7);
  const items: SmartNotification[] = [];

  // 1. Missing daily attendance per active site
  for (const site of params.sites.filter((s) => s.status === 'active')) {
    const siteWorkers = params.workers.filter((w) => w.assignedSiteId === site.id && w.status === 'active');
    if (siteWorkers.length === 0) continue;
    const marked = params.attendance.filter((a) => a.siteId === site.id && a.date === today).length;
    const missing = siteWorkers.length - marked;
    if (missing > 0) {
      items.push({
        id: `att_${site.id}_${today}`,
        severity: 'warning',
        type: 'missing_attendance',
        titleEn: `Missing Attendance · ${site.name}`,
        titleHi: `हाजिरी बाकी · ${site.name}`,
        messageEn: `${missing} of ${siteWorkers.length} active workers unmarked today.`,
        messageHi: `आज ${siteWorkers.length} में से ${missing} वर्कर की हाजिरी बाकी है।`,
        module: 'attendance',
        siteId: site.id,
      });
    }
  }

  // 2. Overdue / pending client bills
  for (const bill of params.bills.filter((b) => b.finalBalance > 0)) {
    const overdue = bill.dueDate < today;
    items.push({
      id: `bill_${bill.id}`,
      severity: overdue ? 'danger' : 'info',
      type: 'pending_bill',
      titleEn: `${overdue ? 'Overdue' : 'Pending'} Bill · ${bill.billNumber}`,
      titleHi: `${overdue ? 'बकाया (देर)' : 'बाकी'} बिल · ${bill.billNumber}`,
      messageEn: `${bill.clientName} owes ${formatINR(bill.finalBalance)} (Due ${formatShortDate(bill.dueDate)}).`,
      messageHi: `${bill.clientName} से ${formatINR(bill.finalBalance)} बाकी हैं (तिथि ${formatShortDate(bill.dueDate)})।`,
      module: 'billing',
      siteId: bill.siteId,
    });
  }

  // 3. High worker advances
  for (const w of params.workers.filter((x) => x.status === 'active')) {
    const khata = computeWorkerKhata({
      worker: w,
      sites: params.sites,
      attendance: params.attendance,
      transactions: params.transactions,
      fromDate: `${month}-01`,
      toDate: `${month}-31`,
    });
    if (khata.totalAdvance >= params.highAdvanceThreshold) {
      items.push({
        id: `adv_${w.id}_${month}`,
        severity: khata.remainingBalance < 0 ? 'danger' : 'warning',
        type: 'high_advance',
        titleEn: `High Advance · ${w.fullName}`,
        titleHi: `अधिक एडवांस · ${w.fullName}`,
        messageEn: `Taken ${formatINR(khata.totalAdvance)} advance this month (Net balance ${formatINR(khata.remainingBalance)}).`,
        messageHi: `इस महीने ${formatINR(khata.totalAdvance)} एडवांस लिया (बाकी ${formatINR(khata.remainingBalance)})।`,
        module: 'khata',
        siteId: w.assignedSiteId,
      });
    }
  }

  // 4. Monthly closing reminder near end/start of month
  const dayOfMonth = Number(today.slice(8, 10));
  if (Math.abs(dayOfMonth - params.salaryClosingDay) <= 3) {
    items.push({
      id: `close_${month}`,
      severity: 'info',
      type: 'monthly_closing',
      titleEn: `Monthly Salary Closing`,
      titleHi: `मासिक सैलरी क्लोजिंग`,
      messageEn: `Review worker khata balances and close ${month} payroll on day ${params.salaryClosingDay}.`,
      messageHi: `वर्कर खाता जाँचें और ${month} की सैलरी क्लोजिंग पूरी करें।`,
      module: 'khata',
    });
  }

  return items;
}
