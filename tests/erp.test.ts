import assert from 'node:assert/strict';
import http from 'node:http';
import type { AddressInfo } from 'node:net';
import { createApp } from '../server.js';
import { createERPStore } from '../server/store.js';
import { executeToolIntent, normalizeSpeechText } from '../server/jarvis.js';
import { normalizeClientSpeechText, speakJarvisReply, speakText } from '../src/lib/speech.js';
import {
  computeClientBillTotals,
  computeDashboardMetrics,
  computeOperationalExpensesTotal,
  computeWorkerKhata,
  getTodayIST,
} from '../src/shared/finance.js';

async function runTests() {
  const store = createERPStore({ persistToDisk: false, todayOverride: '2026-12-04', seedDemoData: true });
  const app = createApp(store);
  const server = http.createServer(app);
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', () => resolve()));
  const { port } = server.address() as AddressInfo;
  const base = `http://127.0.0.1:${port}`;

  async function req(path: string, opts: { method?: string; token?: string; body?: unknown } = {}) {
    const res = await fetch(`${base}${path}`, {
      method: opts.method ?? 'GET',
      headers: {
        ...(opts.body !== undefined ? { 'Content-Type': 'application/json' } : {}),
        ...(opts.token ? { Authorization: `Bearer ${opts.token}` } : {}),
      },
      body: opts.body !== undefined ? JSON.stringify(opts.body) : undefined,
    });
    const json = await res.json();
    return { status: res.status, json };
  }

  let passed = 0;
  const step = async (name: string, fn: () => Promise<void> | void) => {
    await fn();
    passed += 1;
    console.log(`  PASS  ${name}`);
  };

  try {
    let ownerToken = '';
    let supervisorToken = '';
    let newWorkerId = '';

    await step('1. Unauthenticated write is blocked (401)', async () => {
      const r = await req('/api/erp/workers', {
        method: 'POST',
        body: { fullName: 'Test', mobile: '9999999999', dailyWage: 700, joiningDate: '2026-12-01', assignedSiteId: 'site_pmr_agratha' },
      });
      assert.equal(r.status, 401);
    });

    await step('2. First-run Owner claim works once and locks permanently', async () => {
      const r1 = await req('/api/auth/claim-owner', {
        method: 'POST',
        body: { email: 'owner@saidurgapainting.in', password: 'StrongTestPassword123' },
      });
      assert.equal(r1.status, 200);
      assert.ok(r1.json.token);
      ownerToken = r1.json.token;

      // Second claim must fail with 409
      const r2 = await req('/api/auth/claim-owner', {
        method: 'POST',
        body: { password: 'AnotherPassword123' },
      });
      assert.equal(r2.status, 409);

      // Unauthenticated read after claim requires login
      const rState = await req('/api/erp/state');
      assert.equal(rState.json.auth.requiresLoginForRead, true);
      assert.equal(rState.json.workers.length, 0);
    });

    await step('3. Worker creation auto-generates unique code & assignment', async () => {
      const r = await req('/api/erp/workers', {
        method: 'POST',
        token: ownerToken,
        body: {
          fullName: 'Naveen Rao',
          fatherName: 'Satya Rao',
          mobile: '9849900011',
          dailyWage: 800,
          joiningDate: '2026-12-01',
          assignedSiteId: 'site_pmr_agratha',
          hasBankAccount: false,
        },
      });
      assert.equal(r.status, 201);
      assert.equal(r.json.workerCode, 'SDW-011');
      assert.equal(r.json.hasBankAccount, false);
      newWorkerId = r.json.id;
    });

    await step('4. Duplicate attendance blocked by unique key; correction audits old & new', async () => {
      const a1 = await req('/api/erp/attendance', {
        method: 'POST',
        token: ownerToken,
        body: { workerId: newWorkerId, siteId: 'site_pmr_agratha', date: '2026-12-01', status: 'P' },
      });
      assert.equal(a1.status, 201);

      const dup = await req('/api/erp/attendance', {
        method: 'POST',
        token: ownerToken,
        body: { workerId: newWorkerId, siteId: 'site_pmr_agratha', date: '2026-12-01', status: 'H' },
      });
      assert.equal(dup.status, 409);

      const corr = await req('/api/erp/attendance', {
        method: 'POST',
        token: ownerToken,
        body: {
          workerId: newWorkerId,
          siteId: 'site_pmr_agratha',
          date: '2026-12-01',
          status: 'H',
          allowCorrection: true,
        },
      });
      assert.equal(corr.status, 200);
      assert.equal(corr.json.dayValue, 0.5);

      const log = store.get().auditLogs.find((l) => l.action === 'ATTENDANCE_CORRECTED' && l.entityId === corr.json.id);
      assert.ok(log);
      assert.equal((log.oldValue as { status: string }).status, 'P');
      assert.equal((log.newValue as { status: string }).status, 'H');
    });

    await step('5. Site transfer preserves historical site & wage snapshot in Khata', async () => {
      const tr = await req(`/api/erp/workers/${newWorkerId}/transfer`, {
        method: 'POST',
        token: ownerToken,
        body: {
          toSiteId: 'site_india_sia',
          effectiveDate: '2026-12-02',
          newDailyWage: 900,
          reason: 'Block B finish',
        },
      });
      assert.equal(tr.status, 200);

      // Mark Present on new site at ₹900/day
      const a2 = await req('/api/erp/attendance', {
        method: 'POST',
        token: ownerToken,
        body: { workerId: newWorkerId, siteId: 'site_india_sia', date: '2026-12-02', status: 'P' },
      });
      assert.equal(a2.status, 201);

      // Half day at 800 (=400) + Full day at 900 (=900) = 1300
      const db = store.get();
      const w = db.workers.find((x) => x.id === newWorkerId)!;
      const khata = computeWorkerKhata({
        worker: w,
        sites: db.sites,
        attendance: db.attendance,
        transactions: db.workerTransactions,
      });
      assert.equal(khata.totalAttendanceDays, 1.5);
      assert.equal(khata.totalEarned, 1300);
      assert.equal(khata.siteBreakdown.length, 2);
    });

    await step('6. Advances, partial payments, idempotency, and zero double-counting in expenses', async () => {
      const t1 = await req('/api/erp/transactions', {
        method: 'POST',
        token: ownerToken,
        body: {
          workerId: newWorkerId,
          type: 'advance',
          amount: 500,
          date: '2026-12-02',
          paymentMode: 'cash',
          idempotencyKey: 'unique-adv-001',
        },
      });
      assert.equal(t1.status, 201);

      // Duplicate transaction blocked
      const tDup = await req('/api/erp/transactions', {
        method: 'POST',
        token: ownerToken,
        body: {
          workerId: newWorkerId,
          type: 'advance',
          amount: 500,
          date: '2026-12-02',
          paymentMode: 'cash',
          idempotencyKey: 'unique-adv-001',
        },
      });
      assert.equal(tDup.status, 409);

      // Partial salary payment
      const t2 = await req('/api/erp/transactions', {
        method: 'POST',
        token: ownerToken,
        body: {
          workerId: newWorkerId,
          type: 'salary_payment',
          amount: 300,
          date: '2026-12-03',
          paymentMode: 'phonepe',
        },
      });
      assert.equal(t2.status, 201);

      // Linked advance expense should NOT inflate operational expenses
      const opBefore = computeOperationalExpensesTotal(store.get().expenses);
      const expAdv = await req('/api/erp/expenses', {
        method: 'POST',
        token: ownerToken,
        body: {
          siteId: 'site_india_sia',
          category: 'advance',
          amount: 200,
          date: '2026-12-03',
          description: 'Site advance linked to Naveen',
          linkedWorkerId: newWorkerId,
        },
      });
      assert.equal(expAdv.status, 201);
      const opAfter = computeOperationalExpensesTotal(store.get().expenses);
      assert.equal(opBefore, opAfter);

      // Khata check: 1300 earned - 500 adv - 200 linked adv - 300 paid = 300 net payable
      const db = store.get();
      const w = db.workers.find((x) => x.id === newWorkerId)!;
      const khata = computeWorkerKhata({
        worker: w,
        sites: db.sites,
        attendance: db.attendance,
        transactions: db.workerTransactions,
      });
      assert.equal(khata.totalAdvance, 700);
      assert.equal(khata.totalPaid, 300);
      assert.equal(khata.remainingBalance, 300);
    });

    await step('7. Decimal-safe client billing calculation', () => {
      const calc = computeClientBillTotals({
        sqft: 1234.5,
        rate: 18.75,
        holdPercentage: 5,
        advanceReceived: 5000,
        paymentReceived: 10000,
        previousOutstanding: 1250.25,
        dueDate: '2026-12-20',
        todayIST: '2026-12-04',
      });
      assert.equal(calc.grossAmount, 23146.88);
      assert.equal(calc.holdAmount, 1157.34);
      assert.equal(calc.finalBalance, 8239.79);
      assert.equal(calc.status, 'partial');
    });

    await step('8. Supervisor RBAC & strict site isolation', async () => {
      const cu = await req('/api/erp/users', {
        method: 'POST',
        token: ownerToken,
        body: {
          name: 'PMR Supervisor Test',
          email: 'sup.test@saidurgapainting.in',
          role: 'supervisor',
          assignedSiteIds: ['site_pmr_agratha'],
          password: 'SupPassword123',
        },
      });
      assert.equal(cu.status, 201);

      const login = await req('/api/auth/login', {
        method: 'POST',
        body: { email: 'sup.test@saidurgapainting.in', password: 'SupPassword123' },
      });
      assert.equal(login.status, 200);
      supervisorToken = login.json.token;

      // Scoped state only sees PMR AGRATHA and zero client bills
      const supState = await req('/api/erp/state', { token: supervisorToken });
      assert.equal(supState.json.sites.length, 1);
      assert.equal(supState.json.sites[0].id, 'site_pmr_agratha');
      assert.equal(supState.json.bills.length, 0);

      // Cannot log expense on unassigned site INDIA SIA
      const forbiddenExp = await req('/api/erp/expenses', {
        method: 'POST',
        token: supervisorToken,
        body: {
          siteId: 'site_india_sia',
          category: 'food',
          amount: 200,
          date: '2026-12-04',
          description: 'Unauthorized site tea',
        },
      });
      assert.equal(forbiddenExp.status, 403);

      // Cannot create client bill
      const forbiddenBill = await req('/api/erp/bills', {
        method: 'POST',
        token: supervisorToken,
        body: {
          siteId: 'site_pmr_agratha',
          clientName: 'Test',
          billNumber: 'UNAUTH-1',
          billDate: '2026-12-04',
          dueDate: '2026-12-10',
          workDescription: 'Test',
          sqft: 100,
          rate: 10,
        },
      });
      assert.equal(forbiddenBill.status, 403);
    });

    await step('9. JARVIS AI write intent never saves without confirmation, prevents replay', async () => {
      const txCountBefore = store.get().workerTransactions.length;
      const owner = store.get().users.find((u) => u.role === 'owner')!;
      const proposed = executeToolIntent({
        name: 'propose_record_advance',
        args: { workerName: 'Raju', amount: 2000, paymentMode: 'cash' },
        db: store.get(),
        user: owner,
        saveConfirmation: (c) => store.savePendingConfirmation(c),
      });
      assert.equal(proposed.requiresConfirmation, true);
      assert.ok(proposed.confirmation);
      // MUST NOT have written yet
      assert.equal(store.get().workerTransactions.length, txCountBefore);

      // Confirm executes atomically
      const confirmed = await req('/api/jarvis/confirm', {
        method: 'POST',
        token: ownerToken,
        body: { confirmationId: proposed.confirmation.id, decision: 'confirm' },
      });
      assert.equal(confirmed.status, 200);
      assert.equal(store.get().workerTransactions.length, txCountBefore + 1);

      // Replaying same confirmationId is blocked (409)
      const replay = await req('/api/jarvis/confirm', {
        method: 'POST',
        token: ownerToken,
        body: { confirmationId: proposed.confirmation.id, decision: 'confirm' },
      });
      assert.equal(replay.status, 409);
    });

    await step('10. Reset-zero clears all business records to 0,0 while keeping auth & sites', async () => {
      const resetRes = await req('/api/erp/reset-zero', {
        method: 'POST',
        token: ownerToken,
      });
      assert.equal(resetRes.status, 200);
      const db = store.get();
      assert.equal(db.workers.length, 0);
      assert.equal(db.attendance.length, 0);
      assert.equal(db.workerTransactions.length, 0);
      assert.equal(db.expenses.length, 0);
      assert.equal(db.workEntries.length, 0);
      assert.equal(db.bills.length, 0);
      assert.equal(db.clientPayments.length, 0);
      assert.equal(db.sites.length, 3);
      assert.equal(db.security.ownerClaimed, true);
    });

    await step('11. Full Add, Edit, and Delete for Projects/Sites, Workers, Bills, and Users', async () => {
      // Add project with only name & startDate
      const sAdd = await req('/api/erp/sites', {
        method: 'POST',
        token: ownerToken,
        body: { name: 'MY CUSTOM PROJECT', startDate: '2026-12-05' },
      });
      assert.equal(sAdd.status, 201);
      const customSiteId = sAdd.json.id;

      // Rename project
      const sEdit = await req(`/api/erp/sites/${customSiteId}`, {
        method: 'PUT',
        token: ownerToken,
        body: { name: 'RENAMED PROJECT' },
      });
      assert.equal(sEdit.status, 200);
      assert.equal(sEdit.json.name, 'RENAMED PROJECT');

      // Add worker without mobile (quick name-first entry)
      const wAdd = await req('/api/erp/workers', {
        method: 'POST',
        token: ownerToken,
        body: { fullName: 'Quick Painter', dailyWage: 700, joiningDate: '2026-12-05', assignedSiteId: customSiteId },
      });
      assert.equal(wAdd.status, 201);

      // Edit worker name
      const wEdit = await req(`/api/erp/workers/${wAdd.json.id}`, {
        method: 'PUT',
        token: ownerToken,
        body: { fullName: 'Edited Painter' },
      });
      assert.equal(wEdit.status, 200);
      assert.equal(wEdit.json.fullName, 'Edited Painter');

      // Delete worker
      const wDel = await req(`/api/erp/workers/${wAdd.json.id}`, { method: 'DELETE', token: ownerToken });
      assert.equal(wDel.status, 200);
      assert.equal(store.get().workers.some((x) => x.id === wAdd.json.id), false);

      // Create, edit & delete bill
      const bAdd = await req('/api/erp/bills', {
        method: 'POST',
        token: ownerToken,
        body: {
          siteId: customSiteId,
          clientName: 'Client A',
          billNumber: 'BILL-EDIT-1',
          billDate: '2026-12-05',
          dueDate: '2026-12-15',
          workDescription: 'Putty work',
          sqft: 1000,
          rate: 20,
        },
      });
      assert.equal(bAdd.status, 201);
      const bEdit = await req(`/api/erp/bills/${bAdd.json.id}`, {
        method: 'PUT',
        token: ownerToken,
        body: { clientName: 'Client Renamed' },
      });
      assert.equal(bEdit.status, 200);
      assert.equal(bEdit.json.clientName, 'Client Renamed');
      const bDel = await req(`/api/erp/bills/${bAdd.json.id}`, { method: 'DELETE', token: ownerToken });
      assert.equal(bDel.status, 200);

      // Delete site
      const sDel = await req(`/api/erp/sites/${customSiteId}`, { method: 'DELETE', token: ownerToken });
      assert.equal(sDel.status, 200);
      assert.equal(store.get().sites.some((s) => s.id === customSiteId), false);
    });

    await step('12. Voice TTS & transcription endpoints enforce auth, validation, and speech normalization', async () => {
      assert.equal(
        normalizeSpeechText('Raju ko ₹2,000 advance diya · 150 sq.ft', 'hi-IN'),
        'Raju ko 2,000 rupaye advance diya , 150 square feet'
      );

      // Unauthenticated call when locked returns 401
      const unauthTts = await req('/api/jarvis/tts', { method: 'POST', body: { text: 'Namaste' } });
      assert.equal(unauthTts.status, 401);

      // Authenticated empty text returns 400
      const badTts = await req('/api/jarvis/tts', { method: 'POST', token: ownerToken, body: { text: '   ' } });
      assert.equal(badTts.status, 400);

      // Unauthenticated transcribe returns 401
      const unauthTr = await req('/api/jarvis/transcribe', {
        method: 'POST',
        body: { audioBase64: 'AAAAAAAAAAAAAAAAAAAA', mimeType: 'audio/webm' },
      });
      assert.equal(unauthTr.status, 401);

      // Authenticated invalid mime returns 400
      const badTr = await req('/api/jarvis/transcribe', {
        method: 'POST',
        token: ownerToken,
        body: { audioBase64: 'AAAAAAAAAAAAAAAAAAAA', mimeType: 'text/plain' },
      });
      assert.equal(badTr.status, 400);

      // Invalid persona or voiceGender on TTS returns 400
      const badPersona = await req('/api/jarvis/tts', {
        method: 'POST',
        token: ownerToken,
        body: { text: 'Namaste', persona: 'invalid_persona' },
      });
      assert.equal(badPersona.status, 400);

      const badGender = await req('/api/jarvis/tts', {
        method: 'POST',
        token: ownerToken,
        body: { text: 'Namaste', voiceGender: 'other' },
      });
      assert.equal(badGender.status, 400);

      // Boss & Dostana check_business_problems reports clean state when zeroed
      const owner = store.get().users.find((u) => u.role === 'owner')!;
      const bossCheck = executeToolIntent({
        name: 'check_business_problems',
        args: {},
        db: store.get(),
        user: owner,
        saveConfirmation: (c) => store.savePendingConfirmation(c),
        voiceGender: 'female',
      });
      assert.equal(bossCheck.intent, 'check_business_problems');
      assert.equal(bossCheck.requiresConfirmation, false);
      assert.ok(bossCheck.replyHindi.includes('Boss'));

      const maleCheck = executeToolIntent({
        name: 'check_business_problems',
        args: {},
        db: store.get(),
        user: owner,
        saveConfirmation: (c) => store.savePendingConfirmation(c),
        voiceGender: 'male',
      });
      assert.ok(maleCheck.replyHindi.includes('Dost'));

      // Speech helpers never crash on undefined/null/empty text
      assert.equal(normalizeClientSpeechText(undefined), '');
      assert.equal(normalizeClientSpeechText(null), '');
      assert.equal(speakText(undefined), false);
      assert.equal(await speakJarvisReply({ text: undefined }), 'cancelled');
      assert.equal(await speakJarvisReply({ text: '   ' }), 'cancelled');
    });

    await step('13. JARVIS real ERP execution (create_worker, mark_attendance + wage verify), reporting & search', async () => {
      const owner = store.get().users.find((u) => u.role === 'owner')!;
      const supervisor = store.get().users.find((u) => u.role === 'supervisor')!;
      const storeHooks = {
        getDb: () => store.get(),
        mutateDb: <T,>(fn: (d: ReturnType<typeof store.get>) => T) => store.mutate(fn),
        appendAudit: (d: ReturnType<typeof store.get>, e: Parameters<typeof store.appendAudit>[1]) =>
          store.appendAudit(d, e),
        nextWorkerCode: (d: ReturnType<typeof store.get>) => store.nextWorkerCode(d),
        nextReceiptNo: (d: ReturnType<typeof store.get>) => store.nextReceiptNo(d),
      };

      // Create worker via JARVIS & verify in DB
      const createdW = executeToolIntent({
        name: 'create_worker',
        args: { fullName: 'Ramesh Verma', dailyWage: 600, siteName: 'PMR AGRATHA' },
        db: store.get(),
        user: owner,
        saveConfirmation: (c) => store.savePendingConfirmation(c),
        storeHooks,
      });
      assert.equal(createdW.requiresConfirmation, false);
      assert.equal(createdW.verifiedSaved, true);
      const ramesh = store.get().workers.find((w) => w.fullName === 'Ramesh Verma');
      assert.ok(ramesh);
      assert.equal(ramesh.dailyWage, 600);

      // Routine voice hajiri + wage update: "Ramesh ki 700 rupaye hajiri lagao"
      const todayIST = getTodayIST();
      const monthIST = todayIST.slice(0, 7);
      const attRes = executeToolIntent({
        name: 'mark_attendance',
        args: { workerName: 'Ramesh', status: 'P', dailyWage: 700 },
        db: store.get(),
        user: owner,
        saveConfirmation: (c) => store.savePendingConfirmation(c),
        storeHooks,
      });
      assert.equal(attRes.requiresConfirmation, false);
      assert.equal(attRes.verifiedSaved, true);
      const updatedRamesh = store.get().workers.find((w) => w.id === ramesh.id)!;
      assert.equal(updatedRamesh.dailyWage, 700);
      const attRow = store.get().attendance.find((a) => a.workerId === ramesh.id && a.date === todayIST);
      assert.ok(attRow);
      assert.equal(attRow.status, 'P');
      assert.equal(attRow.dailyWageSnapshot, 700);

      // Add material expense & client bill to verify site P&L metrics
      const expRes = await req('/api/erp/expenses', {
        method: 'POST',
        token: ownerToken,
        body: {
          siteId: 'site_pmr_agratha',
          category: 'material',
          amount: 1500,
          date: todayIST,
          description: 'Asian Paints Primer 20L',
        },
      });
      assert.equal(expRes.status, 201);

      const billRes = await req('/api/erp/bills', {
        method: 'POST',
        token: ownerToken,
        body: {
          siteId: 'site_pmr_agratha',
          clientName: 'PMR Builders',
          billNumber: 'PMR-BILL-01',
          billDate: todayIST,
          dueDate: todayIST,
          workDescription: 'Interior primer & putty',
          sqft: 1000,
          rate: 20,
        },
      });
      assert.equal(billRes.status, 201);

      const dbNow = store.get();
      const metrics = computeDashboardMetrics({
        sites: dbNow.sites,
        workers: dbNow.workers,
        attendance: dbNow.attendance,
        transactions: dbNow.workerTransactions,
        expenses: dbNow.expenses,
        workEntries: dbNow.workEntries,
        bills: dbNow.bills,
        todayIST,
        monthFilter: monthIST,
      });
      const pmrSummary = metrics.siteSummaries.find((s) => s.siteId === 'site_pmr_agratha')!;
      assert.equal(pmrSummary.labourCost, 700);
      assert.equal(pmrSummary.materialExpenses, 1500);
      assert.equal(pmrSummary.netProfit, 20000 - (700 + 1500));

      // Analytical JARVIS read intents
      const expSum = executeToolIntent({
        name: 'get_expenses_summary',
        args: { date: todayIST },
        db: dbNow,
        user: owner,
        saveConfirmation: (c) => store.savePendingConfirmation(c),
      });
      assert.ok(expSum.dataCard);
      assert.ok(expSum.replyHindi.includes('1,500'));

      const plSum = executeToolIntent({
        name: 'get_profit_loss_summary',
        args: { siteName: 'PMR AGRATHA', month: monthIST },
        db: dbNow,
        user: owner,
        saveConfirmation: (c) => store.savePendingConfirmation(c),
      });
      assert.ok(plSum.dataCard);
      assert.ok(plSum.replyHindi.includes('17,800'));

      // Supervisor blocked from reading P&L
      const supPl = executeToolIntent({
        name: 'get_profit_loss_summary',
        args: { month: monthIST },
        db: dbNow,
        user: supervisor,
        saveConfirmation: (c) => store.savePendingConfirmation(c),
      });
      assert.equal(supPl.dataCard, undefined);
      assert.ok(supPl.replyEnglish.toLowerCase().includes('restricted'));

      const salSum = executeToolIntent({
        name: 'get_all_workers_salary',
        args: { month: monthIST },
        db: dbNow,
        user: owner,
        saveConfirmation: (c) => store.savePendingConfirmation(c),
      });
      assert.ok(salSum.dataCard);
      assert.ok(salSum.replyHindi.includes('700'));

      const dailySite = executeToolIntent({
        name: 'get_daily_site_report',
        args: { siteName: 'PMR AGRATHA', date: todayIST },
        db: dbNow,
        user: owner,
        saveConfirmation: (c) => store.savePendingConfirmation(c),
      });
      assert.ok(dailySite.dataCard);

      const searchRes = executeToolIntent({
        name: 'search_erp_records',
        args: { query: 'Ramesh' },
        db: dbNow,
        user: owner,
        saveConfirmation: (c) => store.savePendingConfirmation(c),
      });
      assert.ok(searchRes.dataCard);
      assert.ok(searchRes.replyHindi.includes('1 workers'));
    });

    await step('14. JARVIS confirmation-gated delete_record & backup export verification', async () => {
      const owner = store.get().users.find((u) => u.role === 'owner')!;
      const supervisor = store.get().users.find((u) => u.role === 'supervisor')!;

      // Supervisor cannot propose delete
      const supDel = executeToolIntent({
        name: 'propose_delete_record',
        args: { entityType: 'worker', query: 'Ramesh' },
        db: store.get(),
        user: supervisor,
        saveConfirmation: (c) => store.savePendingConfirmation(c),
      });
      assert.equal(supDel.requiresConfirmation, false);

      // Owner delete proposal never deletes directly
      const delProp = executeToolIntent({
        name: 'propose_delete_record',
        args: { entityType: 'worker', query: 'Ramesh' },
        db: store.get(),
        user: owner,
        saveConfirmation: (c) => store.savePendingConfirmation(c),
      });
      assert.equal(delProp.requiresConfirmation, true);
      assert.ok(delProp.confirmation);
      assert.ok(store.get().workers.some((w) => w.fullName === 'Ramesh Verma'));

      // Confirm deletion executes & read-back verifies removal
      const delConfirmed = await req('/api/jarvis/confirm', {
        method: 'POST',
        token: ownerToken,
        body: { confirmationId: delProp.confirmation.id, decision: 'confirm' },
      });
      assert.equal(delConfirmed.status, 200);
      assert.equal(delConfirmed.json.verifiedSaved, true);
      assert.equal(store.get().workers.some((w) => w.fullName === 'Ramesh Verma'), false);

      // Backup endpoint exports full recoverable state
      const backupRes = await req('/api/erp/backup', { token: ownerToken });
      assert.equal(backupRes.status, 200);
      assert.ok(backupRes.json.company);
      assert.ok(Array.isArray(backupRes.json.sites));
    });

    console.log(`\nAll ${passed} ERP automated tests passed.`);
  } finally {
    server.close();
  }
}

runTests().catch((err) => {
  console.error('TEST FAILURE:', err);
  process.exit(1);
});
