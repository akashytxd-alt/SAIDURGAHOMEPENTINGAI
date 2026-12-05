import { GoogleGenAI, Type, type FunctionDeclaration } from '@google/genai';
import {
  addMoney,
  computeDashboardMetrics,
  computeNotifications,
  computeOperationalExpensesTotal,
  computeWorkerKhata,
  formatINR,
  formatShortDate,
  getAttendanceDayValue,
  getTodayIST,
  makeAttendanceKey,
  mulMoney,
  subMoney,
} from '../src/shared/finance.js';
import {
  EXPENSE_CATEGORY_LABELS,
  PAYMENT_MODE_LABELS,
  WORK_CATEGORY_LABELS,
} from '../src/shared/i18n.js';
import type {
  AttendanceRecord,
  AttendanceStatus,
  AuditLog,
  ERPDatabase,
  ExpenseCategory,
  PaymentMode,
  PendingConfirmation,
  Site,
  UserAccount,
  WorkCategory,
  WorkEntry,
  Worker,
} from '../src/shared/types.js';
import { canAccessSite, getAllowedSiteIds, hasPermission } from './auth.js';
import { newId, nowISO } from './store.js';

const JARVIS_MODEL = 'gemini-4-hydrogen';
const JARVIS_TTS_MODEL = 'gemini-3.8-flash-lite-tts';
const JARVIS_TRANSCRIBE_MODEL = 'gemini-3.5-transcribe';

let cachedTtsClient: GoogleGenAI | null = null;

function createGeminiClient(): GoogleGenAI | null {
  const apiKey = process.env.GEMINI_API_KEY?.trim();
  if (!apiKey || apiKey === 'MY_GEMINI_API_KEY') return null;
  return new GoogleGenAI({
    apiKey,
    httpOptions: {
      headers: {
        'User-Agent': 'aistudio-build',
      },
    },
  });
}

function createTtsGeminiClient(): GoogleGenAI | null {
  const apiKey = process.env.GEMINI_API_KEY?.trim();
  if (!apiKey || apiKey === 'MY_GEMINI_API_KEY') return null;
  if (!cachedTtsClient) {
    // speechMetadata and speechConfig require v1beta on @google/genai >= 3.0.0
    cachedTtsClient = new GoogleGenAI({
      apiKey,
      apiVersion: 'v1beta',
      httpOptions: {
        headers: {
          'User-Agent': 'aistudio-build',
        },
      },
    });
  }
  return cachedTtsClient;
}

function normalizeStr(s: string): string {
  return s
    .toLowerCase()
    .replace(/[^a-z0-9\u0900-\u097f\s]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

export function findWorkerByName(workers: Worker[], query: string): { match: Worker | null; ambiguous: Worker[] } {
  const q = normalizeStr(query);
  if (!q) return { match: null, ambiguous: [] };

  // Common Hindi/Devanagari transliteration helpers
  const hindiMap: Array<[string, string]> = [
    ['राजू', 'raju'],
    ['दीपक', 'deepak'],
    ['सुरेश', 'suresh'],
    ['महेश', 'mahesh'],
    ['रवि', 'ravi'],
    ['किरण', 'kiran'],
    ['रमेश', 'ramesh'],
    ['विक्रम', 'vikram'],
    ['अजय', 'ajay'],
    ['संतोष', 'santosh'],
  ];
  let mapped = q;
  for (const [hi, en] of hindiMap) {
    if (mapped.includes(hi)) mapped = mapped.replace(hi, en);
  }

  const activeFirst = [...workers].sort((a, b) => (a.status === 'active' ? -1 : b.status === 'active' ? 1 : 0));

  const exact = activeFirst.find(
    (w) =>
      normalizeStr(w.fullName) === mapped ||
      normalizeStr(w.workerCode) === mapped ||
      w.mobile.includes(mapped)
  );
  if (exact) return { match: exact, ambiguous: [] };

  const firstNameMatches = activeFirst.filter((w) => {
    const parts = normalizeStr(w.fullName).split(' ');
    return parts.some((p) => p === mapped || (mapped.length >= 3 && p.startsWith(mapped)));
  });
  if (firstNameMatches.length === 1) return { match: firstNameMatches[0], ambiguous: [] };
  if (firstNameMatches.length > 1) return { match: null, ambiguous: firstNameMatches };

  const partial = activeFirst.filter((w) => normalizeStr(w.fullName).includes(mapped));
  if (partial.length === 1) return { match: partial[0], ambiguous: [] };
  return { match: null, ambiguous: partial };
}

export function findSiteByName(sites: Site[], query?: string): Site | null {
  if (!query) return null;
  const q = normalizeStr(query)
    .replace('पीएमआर', 'pmr')
    .replace('अग्रथा', 'agratha')
    .replace('इंडिया सिया', 'india sia')
    .replace('प्रोस्पेरा', 'prospera')
    .replace('तीसरी', 'third');
  if (!q) return null;
  const exact = sites.find((s) => normalizeStr(s.name) === q);
  if (exact) return exact;
  return (
    sites.find((s) => normalizeStr(s.name).includes(q)) ??
    sites.find((s) => q.split(' ').some((tok) => tok.length >= 3 && normalizeStr(s.name).includes(tok))) ??
    null
  );
}

const JARVIS_TOOLS: FunctionDeclaration[] = [
  {
    name: 'get_attendance_summary',
    description: 'Read-only: Get daily attendance counts (present, absent, half-day, unmarked) for today or a specific date, optionally filtered by site name.',
    parameters: {
      type: Type.OBJECT,
      properties: {
        siteName: { type: Type.STRING, description: 'Optional site name such as PMR AGRATHA or INDIA SIA PROSPERA.' },
        date: { type: Type.STRING, description: 'Optional YYYY-MM-DD date in Asia/Kolkata. Defaults to today.' },
      },
    },
  },
  {
    name: 'get_worker_khata',
    description: 'Read-only: Get a worker complete khata, attendance days, earned salary, total advance, paid amount, deductions, and net payable balance.',
    parameters: {
      type: Type.OBJECT,
      properties: {
        workerName: { type: Type.STRING, description: 'Worker name (e.g., Raju, Deepak, Suresh).' },
        month: { type: Type.STRING, description: 'Optional YYYY-MM month filter. Defaults to current month.' },
      },
      required: ['workerName'],
    },
  },
  {
    name: 'get_top_advances',
    description: 'Read-only: Get workers ranked by highest advance taken this month and total advances.',
    parameters: {
      type: Type.OBJECT,
      properties: {
        month: { type: Type.STRING, description: 'Optional YYYY-MM month.' },
      },
    },
  },
  {
    name: 'get_site_summary',
    description: 'Read-only: Get site-wise summary including worker count, attendance, total expenses, work progress sq.ft, and pending bills.',
    parameters: {
      type: Type.OBJECT,
      properties: {
        siteName: { type: Type.STRING, description: 'Optional site name. If omitted, returns all accessible sites.' },
      },
    },
  },
  {
    name: 'get_business_summary',
    description: 'Read-only: Get overall business summary for Sai Durga Home Painting (workers, today attendance, expenses, advances, payments, client billing received & pending).',
    parameters: {
      type: Type.OBJECT,
      properties: {
        month: { type: Type.STRING, description: 'Optional YYYY-MM month filter.' },
      },
    },
  },
  {
    name: 'get_client_billing_summary',
    description: 'Read-only: Get client payment received, retention hold, and pending bills summary.',
    parameters: {
      type: Type.OBJECT,
      properties: {
        siteName: { type: Type.STRING, description: 'Optional site name.' },
      },
    },
  },
  {
    name: 'check_business_problems',
    description:
      'Read-only: Proactively scan the business for any problems, overdue client bills, unmarked daily attendance, workers with excess advances or negative balance, or site cashflow gaps, and explain them like a caring friend with practical advice.',
    parameters: {
      type: Type.OBJECT,
      properties: {
        siteName: { type: Type.STRING, description: 'Optional site name to check specifically.' },
      },
    },
  },
  {
    name: 'get_expenses_summary',
    description:
      'Read-only: Get total operational and material expenses (material, tools, petrol, food, transport, kharchi) and separate worker advances for today, a specific date, or a month, optionally filtered by site.',
    parameters: {
      type: Type.OBJECT,
      properties: {
        siteName: { type: Type.STRING, description: 'Optional site name.' },
        date: { type: Type.STRING, description: 'Optional YYYY-MM-DD date (e.g., today for "aaj ka total kharcha").' },
        month: { type: Type.STRING, description: 'Optional YYYY-MM month filter.' },
      },
    },
  },
  {
    name: 'get_profit_loss_summary',
    description:
      'Read-only: Calculate monthly or overall Profit & Loss (revenue billed/work value minus labour liability, material expenses, and site expenses) across all accessible sites or one site.',
    parameters: {
      type: Type.OBJECT,
      properties: {
        siteName: { type: Type.STRING, description: 'Optional site name.' },
        month: { type: Type.STRING, description: 'Optional YYYY-MM month filter. Defaults to current month.' },
      },
    },
  },
  {
    name: 'get_all_workers_salary',
    description:
      'Read-only: Calculate salary khata (earned wages, advances, payments, deductions, and net payable balance) for all accessible workers or a specific site.',
    parameters: {
      type: Type.OBJECT,
      properties: {
        siteName: { type: Type.STRING, description: 'Optional site name.' },
        month: { type: Type.STRING, description: 'Optional YYYY-MM month filter. Defaults to current month.' },
      },
    },
  },
  {
    name: 'get_daily_site_report',
    description:
      'Read-only: Generate a complete daily site report with today attendance, flat work entries completed, material and site expenses, advances, and pending bills.',
    parameters: {
      type: Type.OBJECT,
      properties: {
        siteName: { type: Type.STRING, description: 'Optional site name. If omitted, summarizes all active sites.' },
        date: { type: Type.STRING, description: 'Optional YYYY-MM-DD date. Defaults to today.' },
      },
    },
  },
  {
    name: 'search_erp_records',
    description:
      'Read-only: Search across workers, painting sites, flat work entries, site expenses, and client bills using a keyword, name, flat number, or bill number.',
    parameters: {
      type: Type.OBJECT,
      properties: {
        query: { type: Type.STRING, description: 'Search keyword (worker name/code, flat number, site name, expense keyword, bill number).' },
      },
      required: ['query'],
    },
  },
  {
    name: 'mark_attendance',
    description:
      'Direct Verified Routine Action: Mark or update a worker daily attendance (P Present, H Half Day, A Absent) and optionally update dailyWage (e.g., "Ramesh ki 700 rupaye hajiri lagao") immediately with database verification.',
    parameters: {
      type: Type.OBJECT,
      properties: {
        workerName: { type: Type.STRING, description: 'Worker name (e.g., Ramesh, Raju, Suresh).' },
        status: { type: Type.STRING, description: 'P (Present), H (Half Day), or A (Absent). Defaults to P.' },
        dailyWage: { type: Type.NUMBER, description: 'Optional daily wage in INR (e.g., 500, 600, 700, 750, 800) if spoken in command.' },
        date: { type: Type.STRING, description: 'Optional YYYY-MM-DD date. Defaults to today.' },
        siteName: { type: Type.STRING, description: 'Optional site name. Defaults to worker assigned site.' },
        remarks: { type: Type.STRING, description: 'Optional remarks.' },
      },
      required: ['workerName'],
    },
  },
  {
    name: 'create_worker',
    description:
      'Direct Verified Routine Action: Add a new painting worker to the ERP database with daily wage and assigned site, verified immediately.',
    parameters: {
      type: Type.OBJECT,
      properties: {
        fullName: { type: Type.STRING, description: 'Worker full name.' },
        dailyWage: { type: Type.NUMBER, description: 'Daily wage in INR (e.g., 500, 600, 700, 750, 800). Defaults to 700.' },
        siteName: { type: Type.STRING, description: 'Assigned site name. Defaults to first accessible active site.' },
        mobile: { type: Type.STRING, description: 'Optional 10-digit mobile number.' },
        fatherName: { type: Type.STRING, description: 'Optional father name.' },
      },
      required: ['fullName'],
    },
  },
  {
    name: 'record_work_entry',
    description:
      'Direct Verified Routine Action: Log a flat-wise painting work entry (sqft x rate) for a site immediately with database verification.',
    parameters: {
      type: Type.OBJECT,
      properties: {
        siteName: { type: Type.STRING, description: 'Site name.' },
        tower: { type: Type.STRING, description: 'Tower or block name.' },
        floor: { type: Type.STRING, description: 'Floor label.' },
        flatNumber: { type: Type.STRING, description: 'Flat number.' },
        category: { type: Type.STRING, description: 'first_coat_putty, second_coat_putty, sanding, primer, first_coat_paint, second_coat_paint, touch_up, other.' },
        sqft: { type: Type.NUMBER, description: 'Area in square feet.' },
        ratePerSqft: { type: Type.NUMBER, description: 'Rate per square foot in INR.' },
      },
      required: ['siteName', 'flatNumber', 'category', 'sqft', 'ratePerSqft'],
    },
  },
  {
    name: 'propose_delete_record',
    description:
      'Write (Confirmation Required, Owner Only): Propose deleting a worker, site, expense, work entry, or client bill. NEVER deletes directly without explicit confirmation.',
    parameters: {
      type: Type.OBJECT,
      properties: {
        entityType: { type: Type.STRING, description: 'One of worker, site, expense, work_entry, bill.' },
        query: { type: Type.STRING, description: 'Name, ID, bill number, flat number, or description of the record to delete.' },
      },
      required: ['entityType', 'query'],
    },
  },
  {
    name: 'propose_mark_attendance',
    description: 'Write (Confirmation Required): Propose marking or updating a worker attendance as Present (P), Half Day (H), or Absent (A).',
    parameters: {
      type: Type.OBJECT,
      properties: {
        workerName: { type: Type.STRING, description: 'Worker name.' },
        status: { type: Type.STRING, description: 'One of P (Present), H (Half Day), A (Absent).' },
        date: { type: Type.STRING, description: 'Optional YYYY-MM-DD date. Defaults to today.' },
        siteName: { type: Type.STRING, description: 'Optional site name. Defaults to worker assigned site.' },
        remarks: { type: Type.STRING, description: 'Optional remarks.' },
      },
      required: ['workerName', 'status'],
    },
  },
  {
    name: 'propose_record_advance',
    description: 'Write (Confirmation Required): Propose giving a salary advance to a worker. Never saves directly.',
    parameters: {
      type: Type.OBJECT,
      properties: {
        workerName: { type: Type.STRING, description: 'Worker name.' },
        amount: { type: Type.NUMBER, description: 'Advance amount in INR rupees (positive number).' },
        paymentMode: { type: Type.STRING, description: 'cash, gpay, phonepe, bank_transfer, or other. Default cash.' },
        date: { type: Type.STRING, description: 'Optional YYYY-MM-DD date. Defaults to today.' },
        remarks: { type: Type.STRING, description: 'Optional remarks.' },
      },
      required: ['workerName', 'amount'],
    },
  },
  {
    name: 'propose_record_payment',
    description: 'Write (Confirmation Required): Propose recording a salary payment made to a worker. Never saves directly.',
    parameters: {
      type: Type.OBJECT,
      properties: {
        workerName: { type: Type.STRING, description: 'Worker name.' },
        amount: { type: Type.NUMBER, description: 'Payment amount in INR rupees (positive number).' },
        paymentMode: { type: Type.STRING, description: 'cash, gpay, phonepe, bank_transfer, or other. Default cash.' },
        date: { type: Type.STRING, description: 'Optional YYYY-MM-DD date.' },
        reference: { type: Type.STRING, description: 'Optional UPI/UTR transaction reference.' },
        remarks: { type: Type.STRING, description: 'Optional remarks.' },
      },
      required: ['workerName', 'amount'],
    },
  },
  {
    name: 'propose_record_expense',
    description: 'Write (Confirmation Required): Propose adding a site operational or material expense (tools, food, transport, petrol, material, accommodation, worker_kharchi, other).',
    parameters: {
      type: Type.OBJECT,
      properties: {
        siteName: { type: Type.STRING, description: 'Site name.' },
        category: { type: Type.STRING, description: 'worker_kharchi, food, transport, petrol, tools, material, accommodation, other.' },
        amount: { type: Type.NUMBER, description: 'Amount in INR rupees.' },
        description: { type: Type.STRING, description: 'Short expense description.' },
        paymentMode: { type: Type.STRING, description: 'cash, gpay, phonepe, bank_transfer, or other.' },
        date: { type: Type.STRING, description: 'Optional YYYY-MM-DD date.' },
      },
      required: ['siteName', 'category', 'amount', 'description'],
    },
  },
  {
    name: 'propose_record_work_entry',
    description: 'Write (Confirmation Required): Propose logging a flat-wise painting work entry (sqft x rate).',
    parameters: {
      type: Type.OBJECT,
      properties: {
        siteName: { type: Type.STRING, description: 'Site name.' },
        tower: { type: Type.STRING, description: 'Tower or block name.' },
        floor: { type: Type.STRING, description: 'Floor label.' },
        flatNumber: { type: Type.STRING, description: 'Flat number.' },
        category: { type: Type.STRING, description: 'first_coat_putty, second_coat_putty, sanding, primer, first_coat_paint, second_coat_paint, touch_up, other.' },
        sqft: { type: Type.NUMBER, description: 'Area in square feet.' },
        ratePerSqft: { type: Type.NUMBER, description: 'Rate per square foot in INR.' },
      },
      required: ['siteName', 'flatNumber', 'category', 'sqft', 'ratePerSqft'],
    },
  },
];

export interface JarvisDataCard {
  title: string;
  titleHindi: string;
  rows: Array<{ label: string; value: string; tone?: 'default' | 'gold' | 'success' | 'warning' | 'danger' }>;
}

export interface JarvisStoreHooks {
  getDb: () => ERPDatabase;
  mutateDb: <T>(fn: (db: ERPDatabase) => T) => T;
  appendAudit: (
    db: ERPDatabase,
    entry: {
      siteId?: string;
      actorId: string;
      actorName: string;
      actorRole: UserAccount['role'];
      action: string;
      entityType: string;
      entityId: string;
      summary: string;
      oldValue?: unknown;
      newValue?: unknown;
      source?: AuditLog['source'];
    }
  ) => AuditLog;
  nextWorkerCode: (db: ERPDatabase) => string;
  nextReceiptNo: (db: ERPDatabase) => string;
}

export interface JarvisTurnResult {
  intent: string;
  replyHindi: string;
  replyEnglish: string;
  requiresConfirmation: boolean;
  confirmation?: PendingConfirmation;
  dataCard?: JarvisDataCard;
  additionalDataCards?: JarvisDataCard[];
  verifiedSaved?: boolean;
  requiresAuthForConfirm?: boolean;
}

function safePaymentMode(raw?: unknown): PaymentMode {
  const s = String(raw ?? 'cash').toLowerCase().trim();
  if (s === 'gpay' || s === 'google pay' || s === 'googlepay') return 'gpay';
  if (s === 'phonepe' || s === 'phone pe') return 'phonepe';
  if (s === 'bank_transfer' || s === 'bank' || s === 'neft' || s === 'imps' || s === 'rtgs') return 'bank_transfer';
  if (s === 'other' || s === 'upi') return 'other';
  return 'cash';
}

function safeExpenseCategory(raw?: unknown): ExpenseCategory {
  const s = String(raw ?? 'other').toLowerCase().trim();
  const valid: ExpenseCategory[] = [
    'worker_kharchi',
    'food',
    'transport',
    'petrol',
    'tools',
    'material',
    'accommodation',
    'other',
  ];
  return valid.includes(s as ExpenseCategory) ? (s as ExpenseCategory) : 'other';
}

function safeWorkCategory(raw?: unknown): WorkCategory {
  const s = String(raw ?? 'other').toLowerCase().trim();
  const valid: WorkCategory[] = [
    'first_coat_putty',
    'second_coat_putty',
    'sanding',
    'primer',
    'first_coat_paint',
    'second_coat_paint',
    'touch_up',
    'other',
  ];
  return valid.includes(s as WorkCategory) ? (s as WorkCategory) : 'other';
}

function safeDateISO(raw?: unknown): string {
  const s = String(raw ?? '').trim();
  if (/^\d{4}-\d{2}-\d{2}$/.test(s)) return s;
  return getTodayIST();
}

export function executeToolIntent(params: {
  name: string;
  args: Record<string, unknown>;
  db: ERPDatabase;
  user: UserAccount | null;
  saveConfirmation: (conf: PendingConfirmation) => void;
  storeHooks?: JarvisStoreHooks;
  persona?: CompanionPersona;
  voiceGender?: VoiceGender;
}): JarvisTurnResult {
  const { name, args, db, user, saveConfirmation, storeHooks, voiceGender = 'female' } = params;
  const isFemaleVoice = voiceGender === 'female' || params.persona === 'aanya';
  const today = getTodayIST();
  const currentMonth = today.slice(0, 7);

  // Scope visible sites and workers to caller's RBAC permissions
  const allowedSiteIds = user ? getAllowedSiteIds(user, db) : new Set(db.sites.map((s) => s.id));
  const visibleSites = db.sites.filter((s) => allowedSiteIds.has(s.id));
  const visibleWorkers = db.workers.filter((w) => allowedSiteIds.has(w.assignedSiteId));
  const isSupervisor = user?.role === 'supervisor';

  if (name === 'get_attendance_summary') {
    const date = safeDateISO(args.date);
    const site = args.siteName ? findSiteByName(visibleSites, String(args.siteName)) : null;
    if (args.siteName && !site) {
      return {
        intent: name,
        replyHindi: `Maaf kijiye, "${args.siteName}" naam ki koi site aapke access mein nahi mili.`,
        replyEnglish: `Could not find an accessible site matching "${args.siteName}".`,
        requiresConfirmation: false,
      };
    }
    const targetWorkers = visibleWorkers.filter(
      (w) => w.status === 'active' && (!site || w.assignedSiteId === site.id)
    );
    const recs = db.attendance.filter(
      (a) => a.date === date && allowedSiteIds.has(a.siteId) && (!site || a.siteId === site.id)
    );
    const present = recs.filter((a) => a.status === 'P');
    const halfDay = recs.filter((a) => a.status === 'H');
    const absent = recs.filter((a) => a.status === 'A');
    const markedIds = new Set(recs.map((a) => a.workerId));
    const unmarked = targetWorkers.filter((w) => !markedIds.has(w.id));
    const scopeLabel = site ? site.name : 'sabhi sites';
    const scopeLabelEn = site ? site.name : 'all sites';

    const absentNames = absent
      .map((a) => db.workers.find((w) => w.id === a.workerId)?.fullName ?? '')
      .filter(Boolean)
      .join(', ');
    const unmarkedNames = unmarked.map((w) => w.fullName).join(', ');

    return {
      intent: name,
      replyHindi: `${formatShortDate(date)} ko ${scopeLabel} par kul ${targetWorkers.length} active workers mein se ${present.length} Present, ${halfDay.length} Half-day, aur ${absent.length} Absent hain.${absentNames ? ` Absent: ${absentNames}.` : ''}${unmarked.length > 0 ? ` ${unmarked.length} worker ki haaziri abhi baaki hai (${unmarkedNames}).` : ''}`,
      replyEnglish: `On ${formatShortDate(date)} across ${scopeLabelEn}: ${present.length} Present, ${halfDay.length} Half-day, ${absent.length} Absent out of ${targetWorkers.length} active workers.${unmarked.length > 0 ? ` ${unmarked.length} unmarked (${unmarkedNames}).` : ''}`,
      requiresConfirmation: false,
      dataCard: {
        title: `Attendance · ${scopeLabelEn} (${formatShortDate(date)})`,
        titleHindi: `हाजिरी · ${site ? site.name : 'सभी साइट्स'} (${formatShortDate(date)})`,
        rows: [
          { label: 'Active Workers', value: String(targetWorkers.length) },
          { label: 'Present (P)', value: String(present.length), tone: 'success' },
          { label: 'Half Day (H)', value: String(halfDay.length), tone: 'warning' },
          { label: 'Absent (A)', value: absentNames ? `${absent.length} (${absentNames})` : String(absent.length), tone: absent.length > 0 ? 'danger' : 'default' },
          { label: 'Unmarked', value: unmarkedNames ? `${unmarked.length} (${unmarkedNames})` : '0', tone: unmarked.length > 0 ? 'warning' : 'success' },
        ],
      },
    };
  }

  if (name === 'get_worker_khata') {
    const q = String(args.workerName ?? '').trim();
    const { match, ambiguous } = findWorkerByName(visibleWorkers, q);
    if (!match) {
      if (ambiguous.length > 0) {
        const names = ambiguous.map((w) => `${w.fullName} (${w.workerCode})`).join(', ');
        return {
          intent: name,
          replyHindi: `"${q}" se milte-julte kai worker hain: ${names}. Kripya poora naam batayein.`,
          replyEnglish: `Multiple workers matched "${q}": ${names}. Please specify the full name.`,
          requiresConfirmation: false,
        };
      }
      return {
        intent: name,
        replyHindi: `"${q}" naam ka koi worker nahi mila.`,
        replyEnglish: `No accessible worker found named "${q}".`,
        requiresConfirmation: false,
      };
    }
    const month = typeof args.month === 'string' && /^\d{4}-\d{2}$/.test(args.month) ? args.month : currentMonth;
    const khata = computeWorkerKhata({
      worker: match,
      sites: db.sites,
      attendance: db.attendance,
      transactions: db.workerTransactions,
      fromDate: `${month}-01`,
      toDate: `${month}-31`,
    });

    return {
      intent: name,
      replyHindi: `${khata.workerName} (${khata.siteName}) ka ${month} khata: Kul haaziri ${khata.totalAttendanceDays} din (${khata.presentDays}P, ${khata.halfDays}H, ${khata.absentDays}A). Kamai ${formatINR(khata.totalEarned)}, Advance ${formatINR(khata.totalAdvance)}, Payment ${formatINR(khata.totalPaid)}, Katouti ${formatINR(khata.deductions)}. Net baaki balance ${formatINR(khata.remainingBalance)} hai.`,
      replyEnglish: `${khata.workerName} (${khata.siteName}) for ${month}: ${khata.totalAttendanceDays} days (${khata.presentDays}P, ${khata.halfDays}H, ${khata.absentDays}A). Earned ${formatINR(khata.totalEarned)}, Advance ${formatINR(khata.totalAdvance)}, Paid ${formatINR(khata.totalPaid)}, Deductions ${formatINR(khata.deductions)}. Net payable balance: ${formatINR(khata.remainingBalance)}.`,
      requiresConfirmation: false,
      dataCard: {
        title: `Khata · ${khata.workerName} (${khata.workerCode})`,
        titleHindi: `खाता · ${khata.workerName} (${khata.workerCode})`,
        rows: [
          { label: 'Site / Daily Wage', value: `${khata.siteName} · ${formatINR(khata.dailyWage)}/day` },
          { label: 'Attendance', value: `${khata.totalAttendanceDays} days (${khata.presentDays}P · ${khata.halfDays}H · ${khata.absentDays}A)` },
          { label: 'Total Earned', value: formatINR(khata.totalEarned), tone: 'success' },
          { label: 'Total Advance', value: formatINR(khata.totalAdvance), tone: 'warning' },
          { label: 'Salary Paid', value: formatINR(khata.totalPaid) },
          { label: 'Deductions', value: formatINR(khata.deductions), tone: khata.deductions > 0 ? 'danger' : 'default' },
          { label: 'Net Remaining Balance', value: formatINR(khata.remainingBalance), tone: 'gold' },
        ],
      },
    };
  }

  if (name === 'get_top_advances') {
    const month = typeof args.month === 'string' && /^\d{4}-\d{2}$/.test(args.month) ? args.month : currentMonth;
    const rows = visibleWorkers
      .map((w) => {
        const adv = addMoney(
          ...db.workerTransactions
            .filter((t) => t.workerId === w.id && t.type === 'advance' && t.date.startsWith(month))
            .map((t) => t.amount)
        );
        return { name: w.fullName, code: w.workerCode, amount: adv };
      })
      .filter((r) => r.amount > 0)
      .sort((a, b) => b.amount - a.amount);

    if (rows.length === 0) {
      return {
        intent: name,
        replyHindi: `${month} mein abhi tak kisi worker ko koi advance nahi diya gaya hai.`,
        replyEnglish: `No worker advances have been recorded in ${month}.`,
        requiresConfirmation: false,
      };
    }
    const total = addMoney(...rows.map((r) => r.amount));
    const top = rows[0];
    return {
      intent: name,
      replyHindi: `${month} mein sabse zyada advance ${top.name} ne liya hai (${formatINR(top.amount)}). Kul advance ${formatINR(total)} hai.`,
      replyEnglish: `Highest advance in ${month}: ${top.name} with ${formatINR(top.amount)}. Total advances across accessible sites: ${formatINR(total)}.`,
      requiresConfirmation: false,
      dataCard: {
        title: `Worker Advances · ${month}`,
        titleHindi: `वर्कर एडवांस · ${month}`,
        rows: [
          ...rows.slice(0, 5).map((r, i) => ({
            label: `${i + 1}. ${r.name} (${r.code})`,
            value: formatINR(r.amount),
            tone: (i === 0 ? 'warning' : 'default') as 'warning' | 'default',
          })),
          { label: 'Total Advances', value: formatINR(total), tone: 'gold' },
        ],
      },
    };
  }

  if (name === 'get_site_summary') {
    const metrics = computeDashboardMetrics({
      sites: visibleSites,
      workers: visibleWorkers,
      attendance: db.attendance.filter((a) => allowedSiteIds.has(a.siteId)),
      transactions: db.workerTransactions.filter((t) => allowedSiteIds.has(t.siteId)),
      expenses: db.expenses.filter((e) => allowedSiteIds.has(e.siteId)),
      workEntries: db.workEntries.filter((w) => allowedSiteIds.has(w.siteId)),
      bills: isSupervisor ? [] : db.bills.filter((b) => allowedSiteIds.has(b.siteId)),
      todayIST: today,
      monthFilter: currentMonth,
    });

    if (args.siteName) {
      const site = findSiteByName(visibleSites, String(args.siteName));
      if (!site) {
        return {
          intent: name,
          replyHindi: `"${args.siteName}" site nahi mili.`,
          replyEnglish: `Site "${args.siteName}" was not found.`,
          requiresConfirmation: false,
        };
      }
      const sum = metrics.siteSummaries.find((s) => s.siteId === site.id)!;
      return {
        intent: name,
        replyHindi: `${sum.siteName}: ${sum.activeWorkers} active workers (aaj ${sum.todayPresent}P, ${sum.todayHalfDay}H, ${sum.todayAbsent}A). Is mahine ka site kharch ${formatINR(sum.expenses)}, worker advance ${formatINR(sum.advances)}, payment ${formatINR(sum.payments)}. Kaam ${sum.progressPct}% complete hai (${sum.completedSqft.toLocaleString('en-IN')} sq.ft).${isSupervisor ? '' : ` Client bill pending ${formatINR(sum.pendingBills)}.`}`,
        replyEnglish: `${sum.siteName}: ${sum.activeWorkers} active workers (${sum.todayPresent}P, ${sum.todayHalfDay}H, ${sum.todayAbsent}A today). Operational expenses ${formatINR(sum.expenses)}, advances ${formatINR(sum.advances)}, payments ${formatINR(sum.payments)}. Work progress: ${sum.progressPct}% (${sum.completedSqft.toLocaleString('en-IN')} sq.ft).${isSupervisor ? '' : ` Pending client bills: ${formatINR(sum.pendingBills)}.`}`,
        requiresConfirmation: false,
        dataCard: {
          title: `Site Report · ${sum.siteName}`,
          titleHindi: `साइट रिपोर्ट · ${sum.siteName}`,
          rows: [
            { label: 'Active Workers / Today', value: `${sum.activeWorkers} · ${sum.todayPresent}P / ${sum.todayHalfDay}H / ${sum.todayAbsent}A` },
            { label: 'Work Progress', value: `${sum.progressPct}% (${sum.completedSqft.toLocaleString('en-IN')} / ${sum.estimatedSqft.toLocaleString('en-IN')} sq.ft)`, tone: 'success' },
            { label: 'Operational Expenses', value: formatINR(sum.expenses) },
            { label: 'Worker Advances', value: formatINR(sum.advances), tone: 'warning' },
            { label: 'Salary Payments', value: formatINR(sum.payments) },
            ...(isSupervisor ? [] : [{ label: 'Pending Client Bills', value: formatINR(sum.pendingBills), tone: 'gold' as const }]),
          ],
        },
      };
    }

    const linesHi = metrics.siteSummaries
      .map((s) => `${s.siteName}: ${s.activeWorkers} workers, aaj ${s.todayPresent} present, progress ${s.progressPct}%, kharch ${formatINR(s.expenses)}`)
      .join(' | ');
    const linesEn = metrics.siteSummaries
      .map((s) => `${s.siteName}: ${s.activeWorkers} workers (${s.todayPresent} present), ${s.progressPct}% complete, expenses ${formatINR(s.expenses)}`)
      .join(' | ');
    return {
      intent: name,
      replyHindi: `Sabhi sites ki sthiti: ${linesHi}.`,
      replyEnglish: `Site overview: ${linesEn}.`,
      requiresConfirmation: false,
      dataCard: {
        title: `All Sites Summary (${currentMonth})`,
        titleHindi: `सभी साइट्स का सारांश (${currentMonth})`,
        rows: metrics.siteSummaries.map((s) => ({
          label: `${s.siteName} (${s.activeWorkers} workers)`,
          value: `${s.todayPresent}P today · ${s.progressPct}% · Exp ${formatINR(s.expenses)}`,
        })),
      },
    };
  }

  if (name === 'get_client_billing_summary') {
    if (isSupervisor) {
      return {
        intent: name,
        replyHindi: 'Maaf kijiye, Supervisor role ko client billing dekhne ki anumati nahi hai.',
        replyEnglish: 'Client billing records are restricted for the Supervisor role.',
        requiresConfirmation: false,
      };
    }
    const site = args.siteName ? findSiteByName(visibleSites, String(args.siteName)) : null;
    const bills = db.bills.filter((b) => allowedSiteIds.has(b.siteId) && (!site || b.siteId === site.id));
    const gross = addMoney(...bills.map((b) => b.grossAmount));
    const hold = addMoney(...bills.map((b) => b.holdAmount));
    const received = addMoney(...bills.map((b) => addMoney(b.advanceReceived, b.paymentReceived)));
    const pending = addMoney(...bills.filter((b) => b.finalBalance > 0).map((b) => b.finalBalance));

    return {
      intent: name,
      replyHindi: `${site ? site.name : 'Sabhi sites'} par kul client billing ${formatINR(gross)} hai. Client se ab tak ${formatINR(received)} payment aa chuka hai, retention hold ${formatINR(hold)} hai, aur ${formatINR(pending)} payment pending hai.`,
      replyEnglish: `Across ${site ? site.name : 'all sites'}: Gross billed ${formatINR(gross)}, received ${formatINR(received)}, retention hold ${formatINR(hold)}, pending balance ${formatINR(pending)}.`,
      requiresConfirmation: false,
      dataCard: {
        title: `Client Billing · ${site ? site.name : 'All Sites'}`,
        titleHindi: `क्लाइंट बिलिंग · ${site ? site.name : 'सभी साइट्स'}`,
        rows: [
          { label: 'Total Bills', value: String(bills.length) },
          { label: 'Gross Billed', value: formatINR(gross) },
          { label: 'Retention / Hold', value: formatINR(hold), tone: 'warning' },
          { label: 'Total Received', value: formatINR(received), tone: 'success' },
          { label: 'Pending Balance', value: formatINR(pending), tone: pending > 0 ? 'danger' : 'gold' },
        ],
      },
    };
  }

  if (name === 'get_business_summary') {
    const month = typeof args.month === 'string' && /^\d{4}-\d{2}$/.test(args.month) ? args.month : currentMonth;
    const m = computeDashboardMetrics({
      sites: visibleSites,
      workers: visibleWorkers,
      attendance: db.attendance.filter((a) => allowedSiteIds.has(a.siteId)),
      transactions: db.workerTransactions.filter((t) => allowedSiteIds.has(t.siteId)),
      expenses: db.expenses.filter((e) => allowedSiteIds.has(e.siteId)),
      workEntries: db.workEntries.filter((w) => allowedSiteIds.has(w.siteId)),
      bills: isSupervisor ? [] : db.bills.filter((b) => allowedSiteIds.has(b.siteId)),
      todayIST: today,
      monthFilter: month,
    });
    const opExp = computeOperationalExpensesTotal(
      db.expenses.filter((e) => allowedSiteIds.has(e.siteId) && e.date.startsWith(month))
    );
    return {
      intent: name,
      replyHindi: `Sai Durga Home Painting (${month}) summary: ${m.totalActiveWorkers} active workers, aaj ${m.todayPresent} Present, ${m.todayHalfDay} Half-day, ${m.todayAbsent} Absent (${m.todayUnmarked} unmarked). Kul salary bani ${formatINR(m.totalSalaryEarned)}, advances ${formatINR(m.totalWorkerAdvances)}, payments ${formatINR(m.totalPaymentsMade)}, baaki worker balance ${formatINR(m.totalOutstandingWorkerBalance)}. Site kharch ${formatINR(opExp)}.${isSupervisor ? '' : ` Client payment prapt ${formatINR(m.totalClientReceived)}, pending bills ${formatINR(m.pendingClientBillsAmount)}.`}`,
      replyEnglish: `Sai Durga Home Painting (${month}): ${m.totalActiveWorkers} active workers (${m.todayPresent}P, ${m.todayHalfDay}H, ${m.todayAbsent}A, ${m.todayUnmarked} unmarked today). Earned ${formatINR(m.totalSalaryEarned)}, advances ${formatINR(m.totalWorkerAdvances)}, paid ${formatINR(m.totalPaymentsMade)}, outstanding worker balance ${formatINR(m.totalOutstandingWorkerBalance)}. Operational expenses ${formatINR(opExp)}.${isSupervisor ? '' : ` Client received ${formatINR(m.totalClientReceived)}, pending bills ${formatINR(m.pendingClientBillsAmount)}.`}`,
      requiresConfirmation: false,
      dataCard: {
        title: `Business Summary · ${month}`,
        titleHindi: `बिज़नेस सारांश · ${month}`,
        rows: [
          { label: 'Active Workers', value: `${m.totalActiveWorkers} (${m.todayPresent}P · ${m.todayHalfDay}H · ${m.todayAbsent}A today)` },
          { label: 'Total Attendance', value: `${m.totalAttendanceDays} days` },
          { label: 'Salary Earned', value: formatINR(m.totalSalaryEarned) },
          { label: 'Worker Advances', value: formatINR(m.totalWorkerAdvances), tone: 'warning' },
          { label: 'Payments Made', value: formatINR(m.totalPaymentsMade), tone: 'success' },
          { label: 'Outstanding Worker Balance', value: formatINR(m.totalOutstandingWorkerBalance), tone: 'gold' },
          { label: 'Operational Expenses', value: formatINR(opExp) },
          ...(isSupervisor ? [] : [{ label: 'Pending Client Bills', value: formatINR(m.pendingClientBillsAmount), tone: 'danger' as const }]),
        ],
      },
    };
  }

  if (name === 'check_business_problems') {
    const targetSite = args.siteName ? findSiteByName(visibleSites, String(args.siteName)) : null;
    const checkSites = targetSite ? [targetSite] : visibleSites;
    const checkSiteIds = new Set(checkSites.map((s) => s.id));
    const checkWorkers = visibleWorkers.filter((w) => checkSiteIds.has(w.assignedSiteId));

    const alerts = computeNotifications({
      sites: checkSites,
      workers: checkWorkers,
      attendance: db.attendance.filter((a) => checkSiteIds.has(a.siteId)),
      transactions: db.workerTransactions.filter((t) => checkSiteIds.has(t.siteId)),
      bills: isSupervisor ? [] : db.bills.filter((b) => checkSiteIds.has(b.siteId)),
      highAdvanceThreshold: db.company.reminderConfig.highAdvanceThreshold,
      salaryClosingDay: db.company.reminderConfig.salaryClosingDay,
      todayIST: today,
    });

    const rows: Array<{ label: string; value: string; tone?: 'default' | 'gold' | 'success' | 'warning' | 'danger' }> = [];
    const speechIssues: string[] = [];

    for (const alert of alerts.slice(0, 6)) {
      rows.push({
        label: alert.titleEn,
        value: alert.messageEn,
        tone: alert.severity === 'danger' ? 'danger' : alert.severity === 'warning' ? 'warning' : 'gold',
      });
      speechIssues.push(alert.messageHi.replace(/[।]/g, ''));
    }

    // Check active sites with zero workers assigned
    for (const s of checkSites.filter((x) => x.status === 'active')) {
      const activeCount = checkWorkers.filter((w) => w.assignedSiteId === s.id && w.status === 'active').length;
      if (activeCount === 0) {
        rows.push({
          label: `No Workers · ${s.name}`,
          value: 'Active site has 0 workers assigned',
          tone: 'warning',
        });
        speechIssues.push(`${s.name} site par abhi koi worker assign nahi hai`);
      }

      if (!isSupervisor) {
        const siteOpExp = computeOperationalExpensesTotal(db.expenses.filter((e) => e.siteId === s.id));
        const siteAdv = addMoney(
          ...db.workerTransactions
            .filter((t) => t.siteId === s.id && t.type === 'advance')
            .map((t) => t.amount)
        );
        const siteCollected = addMoney(
          ...db.bills
            .filter((b) => b.siteId === s.id)
            .map((b) => addMoney(b.advanceReceived, b.paymentReceived))
        );
        const outflow = addMoney(siteOpExp, siteAdv);
        if (outflow > siteCollected + 10000) {
          const gap = outflow - siteCollected;
          rows.push({
            label: `Cashflow Gap · ${s.name}`,
            value: `Outflow ${formatINR(gap)} ahead of receipts`,
            tone: 'danger',
          });
          speechIssues.push(`${s.name} par kharch aur advance collection se ${formatINR(gap)} zyada chal raha hai`);
        }
      }
    }

    if (rows.length === 0) {
      return {
        intent: name,
        replyHindi: isFemaleVoice
          ? 'Ji Boss, aapki dost checkup report bilkul clear hai! Abhi koi overdue bill, unmarked worker ya minus balance problem nahi hai — aap nishchint rahiye Boss, koi bhi dikkat aayi toh main turant aapko report karungi.'
          : 'Dost, tension bilkul mat lo — abhi aapke business mein koi badi problem, overdue bill, ya minus balance worker nahi hai! Naye workers, haaziri ya client bill add karne par main turant nazar rakhunga aur aapko alert karta rahunga.',
        replyEnglish: isFemaleVoice
          ? 'All clear, Boss! No overdue bills, unmarked active workers, or negative worker balances were detected right now.'
          : 'Everything looks clean right now, friend! No overdue bills, unmarked active workers, or negative worker balances were detected.',
        requiresConfirmation: false,
        dataCard: {
          title: isFemaleVoice ? 'Boss Checkup · All Clear' : 'Dost Checkup · All Clear',
          titleHindi: isFemaleVoice ? 'बॉस चेकअप · सब ठीक है' : 'दोस्त चेकअप · सब ठीक है',
          rows: [{ label: 'Business Health', value: 'No urgent problems found', tone: 'success' }],
        },
      };
    }

    const topHighlight = speechIssues.slice(0, 3).join('; ');
    return {
      intent: name,
      replyHindi: isFemaleVoice
        ? `Ji Boss, maine aapke poore business ka checkup kar liya hai — aapki dost report ke mutabik abhi ${rows.length} zaroori baatein dhyan dene wali hain: ${topHighlight}. Boss, aap bilkul chinta mat kijiye, bas hukum kijiye kisko sabse pehle handle karna hai?`
        : `Dost, maine aapke kaam ka poora checkup kiya — abhi ${rows.length} zaroori baatein dhyan dene wali hain: ${topHighlight}. Chinta mat karo, hum ek-ek karke sab handle kar lenge — batao sabse pehle kisko solve karein?`,
      replyEnglish: isFemaleVoice
        ? `Boss, I checked everything and found ${rows.length} items needing your attention: ${rows
            .slice(0, 3)
            .map((r) => `${r.label}: ${r.value}`)
            .join(' | ')}. Tell me your command, Boss.`
        : `Friend, I found ${rows.length} items needing attention: ${rows
            .slice(0, 3)
            .map((r) => `${r.label}: ${r.value}`)
            .join(' | ')}. Tell me which one you want to handle first.`,
      requiresConfirmation: false,
      dataCard: {
        title: `${isFemaleVoice ? 'Boss' : 'Dost'} Problem Checkup (${rows.length})`,
        titleHindi: `${isFemaleVoice ? 'बॉस' : 'दोस्त'} प्रॉब्लम चेकअप (${rows.length})`,
        rows,
      },
    };
  }

  if (name === 'get_expenses_summary') {
    const site = args.siteName ? findSiteByName(visibleSites, String(args.siteName)) : null;
    if (args.siteName && !site) {
      return {
        intent: name,
        replyHindi: `"${args.siteName}" site aapke access mein nahi mili.`,
        replyEnglish: `Accessible site "${args.siteName}" was not found.`,
        requiresConfirmation: false,
      };
    }
    const useMonthOnly = typeof args.month === 'string' && /^\d{4}-\d{2}$/.test(args.month) && !args.date;
    const targetDate = safeDateISO(args.date);
    const targetMonth = useMonthOnly ? String(args.month) : targetDate.slice(0, 7);
    const filterFn = (dStr: string) => (useMonthOnly ? dStr.startsWith(targetMonth) : dStr === targetDate);
    const periodLabelHi = useMonthOnly ? targetMonth : `${formatShortDate(targetDate)}`;
    const periodLabelEn = useMonthOnly ? targetMonth : formatShortDate(targetDate);

    const periodExps = db.expenses.filter(
      (e) => allowedSiteIds.has(e.siteId) && (!site || e.siteId === site.id) && filterFn(e.date)
    );
    const opExps = periodExps.filter((e) => !e.linkedTransactionId && e.category !== 'advance');
    const materialCost = addMoney(...opExps.filter((e) => e.category === 'material').map((e) => e.amount));
    const otherSiteExp = addMoney(...opExps.filter((e) => e.category !== 'material').map((e) => e.amount));
    const totalOpExp = addMoney(materialCost, otherSiteExp);

    const periodAdv = addMoney(
      ...db.workerTransactions
        .filter(
          (t) =>
            allowedSiteIds.has(t.siteId) &&
            (!site || t.siteId === site.id) &&
            t.type === 'advance' &&
            filterFn(t.date)
        )
        .map((t) => t.amount)
    );
    const periodLabourEarned = addMoney(
      ...db.attendance
        .filter((a) => allowedSiteIds.has(a.siteId) && (!site || a.siteId === site.id) && filterFn(a.date))
        .map((a) => mulMoney(a.dayValue, a.dailyWageSnapshot))
    );
    const monthOpTotal = computeOperationalExpensesTotal(
      db.expenses.filter(
        (e) => allowedSiteIds.has(e.siteId) && (!site || e.siteId === site.id) && e.date.startsWith(targetMonth)
      )
    );
    const grandOutflow = addMoney(totalOpExp, periodAdv);

    return {
      intent: name,
      replyHindi: `${site ? site.name : 'Sabhi sites'} par ${periodLabelHi} ka site operational kharch ${formatINR(totalOpExp)} hai (Material: ${formatINR(materialCost)}, Anya site kharch: ${formatINR(otherSiteExp)}). Iske alawa worker advance ${formatINR(periodAdv)} aur labour kamai ${formatINR(periodLabourEarned)} rahi. Is mahine (${targetMonth}) ka kul operational kharch ${formatINR(monthOpTotal)} hai.`,
      replyEnglish: `Expenses for ${site ? site.name : 'all sites'} (${periodLabelEn}): Operational ${formatINR(totalOpExp)} (Material ${formatINR(materialCost)}, Other ${formatINR(otherSiteExp)}), Worker Advances ${formatINR(periodAdv)}, Daily Labour Earned ${formatINR(periodLabourEarned)}. Month (${targetMonth}) operational total: ${formatINR(monthOpTotal)}.`,
      requiresConfirmation: false,
      dataCard: {
        title: `Expenses · ${site ? site.name : 'All Sites'} (${periodLabelEn})`,
        titleHindi: `खर्च सारांश · ${site ? site.name : 'सभी साइट्स'} (${periodLabelHi})`,
        rows: [
          { label: 'Material Expenses', value: formatINR(materialCost) },
          { label: 'Site / Tools / Fuel / Food', value: formatINR(otherSiteExp) },
          { label: 'Total Operational Expense', value: formatINR(totalOpExp), tone: 'warning' },
          { label: 'Worker Advances (Separate)', value: formatINR(periodAdv), tone: 'gold' },
          { label: 'Labour Cost Earned', value: formatINR(periodLabourEarned) },
          { label: 'Cash Outflow (Exp + Adv)', value: formatINR(grandOutflow), tone: 'danger' },
          { label: `Month (${targetMonth}) Op. Exp`, value: formatINR(monthOpTotal) },
        ],
      },
    };
  }

  if (name === 'get_profit_loss_summary') {
    if (isSupervisor) {
      return {
        intent: name,
        replyHindi: 'Maaf kijiye, Supervisor role ko business profit aur client billing dekhne ki anumati nahi hai.',
        replyEnglish: 'Business profit and client billing are restricted for the Supervisor role.',
        requiresConfirmation: false,
      };
    }
    const month = typeof args.month === 'string' && /^\d{4}-\d{2}$/.test(args.month) ? args.month : currentMonth;
    const targetSite = args.siteName ? findSiteByName(visibleSites, String(args.siteName)) : null;
    if (args.siteName && !targetSite) {
      return {
        intent: name,
        replyHindi: `"${args.siteName}" site nahi mili.`,
        replyEnglish: `Site "${args.siteName}" was not found.`,
        requiresConfirmation: false,
      };
    }
    const scopedSites = targetSite ? [targetSite] : visibleSites;
    const scopedIds = new Set(scopedSites.map((s) => s.id));
    const m = computeDashboardMetrics({
      sites: scopedSites,
      workers: visibleWorkers.filter((w) => scopedIds.has(w.assignedSiteId)),
      attendance: db.attendance.filter((a) => scopedIds.has(a.siteId)),
      transactions: db.workerTransactions.filter((t) => scopedIds.has(t.siteId)),
      expenses: db.expenses.filter((e) => scopedIds.has(e.siteId)),
      workEntries: db.workEntries.filter((w) => scopedIds.has(w.siteId)),
      bills: db.bills.filter((b) => scopedIds.has(b.siteId)),
      todayIST: today,
      monthFilter: month,
    });
    const totalLabourCost = addMoney(...m.siteSummaries.map((s) => s.labourCost));
    const totalMaterialCost = addMoney(...m.siteSummaries.map((s) => s.materialExpenses));
    const totalOtherExp = addMoney(...m.siteSummaries.map((s) => s.otherExpenses));
    const totalWorkVal = addMoney(...m.siteSummaries.map((s) => s.workValue));
    const revenueBase = m.totalGrossBilled > 0 ? m.totalGrossBilled : totalWorkVal;
    const totalCost = addMoney(totalLabourCost, m.totalOperationalExpenses);
    const netProfit = subMoney(revenueBase, totalCost);
    const statusWordHi = netProfit >= 0 ? 'munafa (profit)' : 'nuksan (loss)';

    return {
      intent: name,
      replyHindi: `${targetSite ? targetSite.name : 'Sabhi sites'} (${month}) P&L report: Kul revenue base ${formatINR(revenueBase)} (Client billed ${formatINR(m.totalGrossBilled)}, prapt ${formatINR(m.totalClientReceived)}). Labour kamai ${formatINR(totalLabourCost)}, material ${formatINR(totalMaterialCost)}, aur anya kharch ${formatINR(totalOtherExp)}. Estimated net ${statusWordHi} ${formatINR(Math.abs(netProfit))} hai.`,
      replyEnglish: `${targetSite ? targetSite.name : 'Business'} P&L (${month}): Revenue base ${formatINR(revenueBase)} (Billed ${formatINR(m.totalGrossBilled)}, Received ${formatINR(m.totalClientReceived)}). Total Costs: Labour ${formatINR(totalLabourCost)} + Material ${formatINR(totalMaterialCost)} + Other Exp ${formatINR(totalOtherExp)} = ${formatINR(totalCost)}. Estimated Net ${netProfit >= 0 ? 'Profit' : 'Loss'}: ${formatINR(Math.abs(netProfit))}.`,
      requiresConfirmation: false,
      dataCard: {
        title: `Profit & Loss · ${targetSite ? targetSite.name : 'All Sites'} (${month})`,
        titleHindi: `लाभ और हानि · ${targetSite ? targetSite.name : 'सभी साइट्स'} (${month})`,
        rows: [
          { label: 'Billed Revenue', value: formatINR(m.totalGrossBilled), tone: 'success' },
          { label: 'Completed Work Value', value: formatINR(totalWorkVal) },
          { label: 'Labour Cost (Wages)', value: formatINR(totalLabourCost), tone: 'warning' },
          { label: 'Material Expenses', value: formatINR(totalMaterialCost) },
          { label: 'Other Site Expenses', value: formatINR(totalOtherExp) },
          { label: 'Total Project Cost', value: formatINR(totalCost), tone: 'danger' },
          {
            label: netProfit >= 0 ? 'Estimated Net Profit' : 'Estimated Net Loss',
            value: `${netProfit < 0 ? '-' : ''}${formatINR(Math.abs(netProfit))}`,
            tone: netProfit >= 0 ? 'gold' : 'danger',
          },
          ...m.siteSummaries.slice(0, 4).map((s) => ({
            label: `Site · ${s.siteName}`,
            value: `${s.netProfit < 0 ? '-' : '+'}${formatINR(Math.abs(s.netProfit))}`,
            tone: (s.netProfit >= 0 ? 'success' : 'danger') as 'success' | 'danger',
          })),
        ],
      },
    };
  }

  if (name === 'get_all_workers_salary') {
    const month = typeof args.month === 'string' && /^\d{4}-\d{2}$/.test(args.month) ? args.month : currentMonth;
    const site = args.siteName ? findSiteByName(visibleSites, String(args.siteName)) : null;
    if (args.siteName && !site) {
      return {
        intent: name,
        replyHindi: `"${args.siteName}" site nahi mili.`,
        replyEnglish: `Site "${args.siteName}" was not found.`,
        requiresConfirmation: false,
      };
    }
    const targetWorkers = visibleWorkers.filter((w) => !site || w.assignedSiteId === site.id);
    if (targetWorkers.length === 0) {
      return {
        intent: name,
        replyHindi: 'Is site par abhi koi worker maujood nahi hai.',
        replyEnglish: 'No workers are currently registered under this scope.',
        requiresConfirmation: false,
      };
    }
    const khatas = targetWorkers.map((w) =>
      computeWorkerKhata({
        worker: w,
        sites: db.sites,
        attendance: db.attendance,
        transactions: db.workerTransactions,
        fromDate: `${month}-01`,
        toDate: `${month}-31`,
      })
    );
    const totalEarned = addMoney(...khatas.map((k) => k.totalEarned));
    const totalAdvance = addMoney(...khatas.map((k) => k.totalAdvance));
    const totalPaid = addMoney(...khatas.map((k) => k.totalPaid));
    const totalNet = addMoney(...khatas.map((k) => k.remainingBalance));

    const sorted = [...khatas].sort((a, b) => b.remainingBalance - a.remainingBalance);
    return {
      intent: name,
      replyHindi: `${month} ke ${khatas.length} workers ki salary calculation tayyar hai: Kul kamai ${formatINR(totalEarned)}, advance ${formatINR(totalAdvance)}, salary paid ${formatINR(totalPaid)}, aur kul net baaki payment ${formatINR(totalNet)} hai.`,
      replyEnglish: `Salary report for ${khatas.length} workers (${month}): Total Earned ${formatINR(totalEarned)}, Advances ${formatINR(totalAdvance)}, Paid ${formatINR(totalPaid)}, Total Net Remaining Balance ${formatINR(totalNet)}.`,
      requiresConfirmation: false,
      dataCard: {
        title: `Worker Salary Report · ${site ? site.name : 'All Sites'} (${month})`,
        titleHindi: `वर्कर सैलरी रिपोर्ट · ${site ? site.name : 'सभी साइट्स'} (${month})`,
        rows: [
          { label: 'Total Salary Earned', value: formatINR(totalEarned), tone: 'success' },
          { label: 'Total Advances', value: formatINR(totalAdvance), tone: 'warning' },
          { label: 'Already Paid', value: formatINR(totalPaid) },
          { label: 'Net Remaining Balance', value: formatINR(totalNet), tone: 'gold' },
          ...sorted.slice(0, 6).map((k) => ({
            label: `${k.workerName} (${k.totalAttendanceDays}d @ ₹${k.dailyWage})`,
            value: `Net ${formatINR(k.remainingBalance)}`,
            tone: (k.remainingBalance < 0 ? 'danger' : k.remainingBalance > 0 ? 'default' : 'success') as
              | 'danger'
              | 'default'
              | 'success',
          })),
        ],
      },
    };
  }

  if (name === 'get_daily_site_report') {
    const date = safeDateISO(args.date);
    const site = args.siteName ? findSiteByName(visibleSites, String(args.siteName)) : null;
    if (args.siteName && !site) {
      return {
        intent: name,
        replyHindi: `"${args.siteName}" site aapke access mein nahi mili.`,
        replyEnglish: `Accessible site "${args.siteName}" was not found.`,
        requiresConfirmation: false,
      };
    }
    const targetSites = site ? [site] : visibleSites;
    const siteIds = new Set(targetSites.map((s) => s.id));
    const activeW = visibleWorkers.filter((w) => w.status === 'active' && siteIds.has(w.assignedSiteId));
    const attToday = db.attendance.filter((a) => a.date === date && siteIds.has(a.siteId));
    const present = attToday.filter((a) => a.status === 'P').length;
    const half = attToday.filter((a) => a.status === 'H').length;
    const absent = attToday.filter((a) => a.status === 'A').length;
    const labourEarnedToday = addMoney(...attToday.map((a) => mulMoney(a.dayValue, a.dailyWageSnapshot)));

    const expsToday = db.expenses.filter(
      (e) => siteIds.has(e.siteId) && e.date === date && !e.linkedTransactionId && e.category !== 'advance'
    );
    const materialToday = addMoney(...expsToday.filter((e) => e.category === 'material').map((e) => e.amount));
    const opExpToday = addMoney(...expsToday.map((e) => e.amount));
    const advToday = addMoney(
      ...db.workerTransactions
        .filter((t) => siteIds.has(t.siteId) && t.date === date && t.type === 'advance')
        .map((t) => t.amount)
    );
    const workToday = db.workEntries.filter(
      (w) => siteIds.has(w.siteId) && (w.completionDate === date || w.updatedAt.startsWith(date))
    );
    const sqftToday = workToday.reduce((s, w) => s + w.sqft, 0);
    const workValToday = addMoney(...workToday.map((w) => w.totalAmount));
    const pendingBills = isSupervisor
      ? 0
      : addMoney(...db.bills.filter((b) => siteIds.has(b.siteId) && b.finalBalance > 0).map((b) => b.finalBalance));

    const label = site ? site.name : 'sabhi sites';
    const labelEn = site ? site.name : 'All Sites';

    return {
      intent: name,
      replyHindi: `${formatShortDate(date)} ki ${label} daily site report tayyar hai: ${activeW.length} active workers mein ${present} Present, ${half} Half-day, ${absent} Absent (aaj ki labour cost ${formatINR(labourEarnedToday)}). Aaj ka site kharch ${formatINR(opExpToday)} (Material ${formatINR(materialToday)}) aur worker advance ${formatINR(advToday)} raha. Work log: ${sqftToday} sq.ft (${formatINR(workValToday)}).`,
      replyEnglish: `Daily site report for ${labelEn} (${formatShortDate(date)}): ${present}P / ${half}H / ${absent}A of ${activeW.length} workers (Labour ${formatINR(labourEarnedToday)}). Operational expense ${formatINR(opExpToday)} (Material ${formatINR(materialToday)}), Advances ${formatINR(advToday)}. Work logged: ${sqftToday} sq.ft (${formatINR(workValToday)}).`,
      requiresConfirmation: false,
      dataCard: {
        title: `Daily Site Report · ${labelEn} (${formatShortDate(date)})`,
        titleHindi: `दैनिक साइट रिपोर्ट · ${site ? site.name : 'सभी साइट्स'} (${formatShortDate(date)})`,
        rows: [
          { label: 'Attendance Today', value: `${present}P · ${half}H · ${absent}A (${activeW.length} active)`, tone: 'success' },
          { label: 'Today Labour Cost', value: formatINR(labourEarnedToday) },
          { label: 'Work Completed Today', value: `${sqftToday.toLocaleString('en-IN')} sq.ft (${formatINR(workValToday)})` },
          { label: 'Material Expenses', value: formatINR(materialToday) },
          { label: 'Total Site Expenses', value: formatINR(opExpToday), tone: 'warning' },
          { label: 'Worker Advances Today', value: formatINR(advToday), tone: 'gold' },
          ...(isSupervisor ? [] : [{ label: 'Pending Client Bills', value: formatINR(pendingBills), tone: 'danger' as const }]),
        ],
      },
    };
  }

  if (name === 'search_erp_records') {
    const rawQ = String(args.query ?? '').trim();
    const q = normalizeStr(rawQ);
    if (!q) {
      return {
        intent: name,
        replyHindi: 'Kripya search karne ke liye naam, site, flat number ya keyword batayein.',
        replyEnglish: 'Please provide a search keyword (worker, site, flat, expense, or bill).',
        requiresConfirmation: false,
      };
    }

    const matchedWorkers = visibleWorkers.filter(
      (w) => normalizeStr(w.fullName).includes(q) || normalizeStr(w.workerCode).includes(q) || w.mobile.includes(q)
    );
    const matchedSites = visibleSites.filter(
      (s) => normalizeStr(s.name).includes(q) || normalizeStr(s.location).includes(q)
    );
    const matchedWork = db.workEntries.filter(
      (w) =>
        allowedSiteIds.has(w.siteId) &&
        (normalizeStr(w.flatNumber).includes(q) || normalizeStr(w.tower).includes(q) || normalizeStr(w.category).includes(q))
    );
    const matchedExp = db.expenses.filter(
      (e) =>
        allowedSiteIds.has(e.siteId) &&
        (normalizeStr(e.description).includes(q) || normalizeStr(e.vendorOrPayee ?? '').includes(q) || normalizeStr(e.category).includes(q))
    );
    const matchedBills = isSupervisor
      ? []
      : db.bills.filter(
          (b) =>
            allowedSiteIds.has(b.siteId) &&
            (normalizeStr(b.billNumber).includes(q) || normalizeStr(b.clientName).includes(q) || normalizeStr(b.workDescription).includes(q))
        );

    const rows: JarvisDataCard['rows'] = [
      ...matchedSites.slice(0, 3).map((s) => ({ label: `Site · ${s.name}`, value: `${s.location} (${s.status})`, tone: 'gold' as const })),
      ...matchedWorkers.slice(0, 4).map((w) => ({
        label: `Worker · ${w.fullName} (${w.workerCode})`,
        value: `₹${w.dailyWage}/day · ${w.status}`,
        tone: 'success' as const,
      })),
      ...matchedWork.slice(0, 3).map((wk) => ({
        label: `Work · Flat ${wk.flatNumber}`,
        value: `${wk.sqft} sq.ft · ${formatINR(wk.totalAmount)}`,
      })),
      ...matchedExp.slice(0, 3).map((e) => ({
        label: `Expense · ${e.date}`,
        value: `${e.description} · ${formatINR(e.amount)}`,
        tone: 'warning' as const,
      })),
      ...matchedBills.slice(0, 3).map((b) => ({
        label: `Bill · ${b.billNumber}`,
        value: `${b.clientName} · Bal ${formatINR(b.finalBalance)}`,
        tone: (b.finalBalance > 0 ? 'danger' : 'success') as 'danger' | 'success',
      })),
    ];

    if (rows.length === 0) {
      return {
        intent: name,
        replyHindi: `"${rawQ}" se juda koi record database mein nahi mila.`,
        replyEnglish: `No records matched "${rawQ}" in your accessible ERP data.`,
        requiresConfirmation: false,
      };
    }

    return {
      intent: name,
      replyHindi: `"${rawQ}" search karne par kul ${matchedSites.length} sites, ${matchedWorkers.length} workers, ${matchedWork.length} work entries, ${matchedExp.length} expenses aur ${matchedBills.length} bills mile.`,
      replyEnglish: `Search results for "${rawQ}": ${matchedSites.length} sites, ${matchedWorkers.length} workers, ${matchedWork.length} work entries, ${matchedExp.length} expenses, ${matchedBills.length} bills.`,
      requiresConfirmation: false,
      dataCard: {
        title: `Search Results · "${rawQ}"`,
        titleHindi: `खोज परिणाम · "${rawQ}"`,
        rows: rows.slice(0, 8),
      },
    };
  }

  // ==================== DIRECT ROUTINE REVERSIBLE WRITE ACTIONS (VERIFIED IN DB) ====================

  if (name === 'mark_attendance') {
    if (user && !hasPermission(user.role, 'mark_attendance')) {
      return {
        intent: name,
        replyHindi: 'Aapke role ko haaziri lagane ki anumati nahi hai.',
        replyEnglish: `Your role (${user.role}) cannot modify attendance.`,
        requiresConfirmation: false,
      };
    }
    const { match, ambiguous } = findWorkerByName(visibleWorkers, String(args.workerName ?? ''));
    if (!match) {
      return {
        intent: name,
        replyHindi:
          ambiguous.length > 0
            ? `Kai worker mile: ${ambiguous.map((w) => w.fullName).join(', ')}. Kripya poora naam batayein.`
            : `"${args.workerName}" naam ka koi worker nahi mila. Agar naya worker add karna hai toh "Naya worker add karo" bolein.`,
        replyEnglish:
          ambiguous.length > 0
            ? `Multiple workers matched: ${ambiguous.map((w) => w.fullName).join(', ')}. Please specify full name.`
            : `Worker "${args.workerName}" was not found.`,
        requiresConfirmation: false,
      };
    }
    const rawStatus = String(args.status ?? 'P').toUpperCase().trim();
    const status: AttendanceStatus = rawStatus.startsWith('H') ? 'H' : rawStatus.startsWith('A') ? 'A' : 'P';
    const site = args.siteName
      ? findSiteByName(visibleSites, String(args.siteName))
      : db.sites.find((s) => s.id === match.assignedSiteId) ?? null;
    if (!site || (user && !canAccessSite(user, site.id))) {
      return {
        intent: name,
        replyHindi: 'Chuni gayi site par aapko access nahi hai.',
        replyEnglish: 'You do not have access to the specified site.',
        requiresConfirmation: false,
      };
    }
    const date = safeDateISO(args.date);
    const requestedWageRaw = args.dailyWage !== undefined ? Number(args.dailyWage) : undefined;
    const requestedWage =
      requestedWageRaw !== undefined && Number.isFinite(requestedWageRaw) && requestedWageRaw >= 100 && requestedWageRaw <= 25000
        ? Math.round(requestedWageRaw)
        : undefined;

    if (requestedWage !== undefined && user && !hasPermission(user.role, 'manage_workers')) {
      return {
        intent: name,
        replyHindi: 'Aapke role ko worker ki daily wage badalne ki anumati nahi hai.',
        replyEnglish: `Your role (${user.role}) cannot modify worker daily wages.`,
        requiresConfirmation: false,
      };
    }

    if (storeHooks && user) {
      const uniqueKey = makeAttendanceKey(match.id, site.id, date);
      let wasUpdated = false;
      let effectiveWage = match.dailyWage;
      try {
        storeHooks.mutateDb((d) => {
          const w = d.workers.find((x) => x.id === match.id);
          if (!w) throw new Error('Worker record missing during attendance save.');
          const now = nowISO();
          if (requestedWage !== undefined && requestedWage !== w.dailyWage) {
            const oldWage = w.dailyWage;
            w.dailyWage = requestedWage;
            w.updatedAt = now;
            storeHooks.appendAudit(d, {
              siteId: site.id,
              actorId: user.id,
              actorName: user.name,
              actorRole: user.role,
              action: 'WORKER_UPDATED',
              entityType: 'worker',
              entityId: w.id,
              summary: `JARVIS updated ${w.fullName} daily wage: ${formatINR(oldWage)} -> ${formatINR(requestedWage)}`,
              oldValue: { dailyWage: oldWage },
              newValue: { dailyWage: requestedWage },
              source: 'jarvis_ai',
            });
          }
          effectiveWage = w.dailyWage;

          const existing = d.attendance.find((a) => a.uniqueKey === uniqueKey);
          if (existing) {
            wasUpdated = true;
            const oldVal = { status: existing.status, dayValue: existing.dayValue, dailyWageSnapshot: existing.dailyWageSnapshot };
            existing.status = status;
            existing.dayValue = getAttendanceDayValue(status);
            existing.dailyWageSnapshot = w.dailyWage;
            existing.remarks = String(args.remarks ?? existing.remarks ?? 'Updated via JARVIS voice assistant');
            existing.markedByName = user.name;
            existing.updatedAt = now;
            storeHooks.appendAudit(d, {
              siteId: site.id,
              actorId: user.id,
              actorName: user.name,
              actorRole: user.role,
              action: 'ATTENDANCE_CORRECTED',
              entityType: 'attendance',
              entityId: existing.id,
              summary: `JARVIS updated attendance for ${w.fullName} (${date}, ${site.name}): ${oldVal.status} -> ${status} @ ${formatINR(w.dailyWage)}`,
              oldValue: oldVal,
              newValue: { status: existing.status, dayValue: existing.dayValue, dailyWageSnapshot: existing.dailyWageSnapshot },
              source: 'jarvis_ai',
            });
          } else {
            const created: AttendanceRecord = {
              id: newId('att'),
              companyId: d.company.id || 'cmp_saidurga',
              uniqueKey,
              workerId: w.id,
              siteId: site.id,
              date,
              status,
              dayValue: getAttendanceDayValue(status),
              dailyWageSnapshot: w.dailyWage,
              remarks: String(args.remarks ?? 'Marked via JARVIS voice assistant'),
              markedByName: user.name,
              createdAt: now,
              updatedAt: now,
              createdBy: user.id,
            };
            d.attendance.push(created);
            storeHooks.appendAudit(d, {
              siteId: site.id,
              actorId: user.id,
              actorName: user.name,
              actorRole: user.role,
              action: 'ATTENDANCE_MARKED',
              entityType: 'attendance',
              entityId: created.id,
              summary: `JARVIS marked ${w.fullName} as ${status} at ${site.name} on ${date} @ ${formatINR(w.dailyWage)}`,
              newValue: { status: created.status, dayValue: created.dayValue, wageSnapshot: created.dailyWageSnapshot },
              source: 'jarvis_ai',
            });
          }
        });

        // Explicit read-back DB verification before confirming success
        const verifiedDb = storeHooks.getDb();
        const verifiedAtt = verifiedDb.attendance.find((a) => a.uniqueKey === uniqueKey);
        const verifiedWorker = verifiedDb.workers.find((w) => w.id === match.id);
        const wageVerified = requestedWage === undefined || verifiedWorker?.dailyWage === requestedWage;

        if (!verifiedAtt || verifiedAtt.status !== status || !wageVerified) {
          return {
            intent: name,
            replyHindi: `Database verification failed: ${match.fullName} ki haaziri save nahi ho saki. Kripya dobara check karein.`,
            replyEnglish: `Database verification failed: Could not verify saved attendance for ${match.fullName}.`,
            requiresConfirmation: false,
            verifiedSaved: false,
          };
        }

        const earnedToday = mulMoney(verifiedAtt.dayValue, verifiedAtt.dailyWageSnapshot);
        const statusLabelHi = status === 'P' ? 'Present' : status === 'H' ? 'Half Day' : 'Absent';
        return {
          intent: name,
          replyHindi: `${match.fullName} (${site.name}) ki ${formatShortDate(date)} ki haaziri ${statusLabelHi} (${formatINR(verifiedAtt.dailyWageSnapshot)}/day, kamai ${formatINR(earnedToday)}) database mein ${wasUpdated ? 'update aur verify' : 'save aur verify'} ho gayi hai.`,
          replyEnglish: `Verified saved: ${match.fullName} marked ${statusLabelHi} on ${formatShortDate(date)} at ${site.name} (${formatINR(verifiedAtt.dailyWageSnapshot)}/day, earned ${formatINR(earnedToday)}).`,
          requiresConfirmation: false,
          verifiedSaved: true,
          dataCard: {
            title: `Verified Attendance · ${match.fullName}`,
            titleHindi: `सत्यापित हाजिरी · ${match.fullName}`,
            rows: [
              { label: 'Worker', value: `${match.fullName} (${match.workerCode})` },
              { label: 'Site / Date', value: `${site.name} · ${formatShortDate(date)}` },
              { label: 'Status', value: `${statusLabelHi} (${verifiedAtt.dayValue} day)`, tone: status === 'P' ? 'success' : status === 'H' ? 'warning' : 'danger' },
              { label: 'Daily Wage', value: formatINR(effectiveWage) },
              { label: 'Earned Today', value: formatINR(earnedToday), tone: 'gold' },
            ],
          },
        };
      } catch (err: unknown) {
        const msg = err instanceof Error ? err.message : 'Attendance save failed.';
        return {
          intent: name,
          replyHindi: `Haaziri save karne mein dikkat aayi: ${msg}`,
          replyEnglish: `Failed to save attendance: ${msg}`,
          requiresConfirmation: false,
          verifiedSaved: false,
        };
      }
    }
  }

  if (name === 'create_worker') {
    if (!user) {
      return {
        intent: name,
        replyHindi: 'Naya worker add karne ke liye pehle login karein.',
        replyEnglish: 'Please sign in before creating a worker.',
        requiresConfirmation: false,
        requiresAuthForConfirm: true,
      };
    }
    if (!hasPermission(user.role, 'manage_workers')) {
      return {
        intent: name,
        replyHindi: 'Aapke role ko naya worker add karne ki anumati nahi hai.',
        replyEnglish: `Your role (${user.role}) cannot create workers.`,
        requiresConfirmation: false,
      };
    }
    const fullName = String(args.fullName ?? '').trim().slice(0, 120);
    if (fullName.length < 2) {
      return {
        intent: name,
        replyHindi: 'Kripya worker ka poora naam batayein.',
        replyEnglish: 'Please specify a valid worker name.',
        requiresConfirmation: false,
      };
    }
    const site = args.siteName ? findSiteByName(visibleSites, String(args.siteName)) : visibleSites[0] ?? null;
    if (!site) {
      return {
        intent: name,
        replyHindi: 'Koi active site nahi mili jahan worker assign kiya ja sake.',
        replyEnglish: 'No accessible site found to assign this worker.',
        requiresConfirmation: false,
      };
    }
    const wageRaw = args.dailyWage !== undefined ? Number(args.dailyWage) : 700;
    const dailyWage = Number.isFinite(wageRaw) && wageRaw >= 100 && wageRaw <= 25000 ? Math.round(wageRaw) : 700;
    const mobile = String(args.mobile ?? '').replace(/\D/g, '').slice(0, 10);
    const fatherName = String(args.fatherName ?? '').trim().slice(0, 120);

    if (storeHooks) {
      try {
        const created = storeHooks.mutateDb((d) => {
          const now = nowISO();
          const worker: Worker = {
            id: newId('wrk'),
            companyId: d.company.id || 'cmp_saidurga',
            workerCode: storeHooks.nextWorkerCode(d),
            fullName,
            fatherName,
            mobile,
            address: String(args.address ?? '').trim().slice(0, 200),
            dailyWage,
            joiningDate: today,
            assignedSiteId: site.id,
            status: 'active',
            hasBankAccount: false,
            createdAt: now,
            updatedAt: now,
            createdBy: user.id,
          };
          d.workers.push(worker);
          d.workerAssignments.push({
            id: newId('asg'),
            companyId: d.company.id || 'cmp_saidurga',
            workerId: worker.id,
            siteId: site.id,
            startDate: worker.joiningDate,
            dailyWageAtAssignment: worker.dailyWage,
            reason: 'Added via JARVIS assistant',
            createdAt: now,
            updatedAt: now,
            createdBy: user.id,
          });
          storeHooks.appendAudit(d, {
            siteId: site.id,
            actorId: user.id,
            actorName: user.name,
            actorRole: user.role,
            action: 'WORKER_CREATED',
            entityType: 'worker',
            entityId: worker.id,
            summary: `JARVIS added worker ${worker.fullName} (${worker.workerCode}) at ${site.name} @ ${formatINR(worker.dailyWage)}/day`,
            newValue: worker,
            source: 'jarvis_ai',
          });
          return worker;
        });

        const verified = storeHooks.getDb().workers.find((w) => w.id === created.id);
        if (!verified) {
          return {
            intent: name,
            replyHindi: `Database verification failed: Worker ${fullName} save verify nahi ho paya.`,
            replyEnglish: `Database verification failed for new worker ${fullName}.`,
            requiresConfirmation: false,
            verifiedSaved: false,
          };
        }
        return {
          intent: name,
          replyHindi: `Naya worker ${verified.fullName} (${verified.workerCode}) ${site.name} par ₹${verified.dailyWage}/day mazdoori ke saath database mein save aur verify ho gaya hai.`,
          replyEnglish: `Verified saved: Created worker ${verified.fullName} (${verified.workerCode}) at ${site.name} at ${formatINR(verified.dailyWage)}/day.`,
          requiresConfirmation: false,
          verifiedSaved: true,
          dataCard: {
            title: `Worker Created · ${verified.fullName}`,
            titleHindi: `नया वर्कर सेव · ${verified.fullName}`,
            rows: [
              { label: 'Worker Code', value: verified.workerCode, tone: 'gold' },
              { label: 'Site', value: site.name },
              { label: 'Daily Wage', value: `${formatINR(verified.dailyWage)}/day`, tone: 'success' },
              { label: 'Joining Date', value: formatShortDate(verified.joiningDate) },
            ],
          },
        };
      } catch (err: unknown) {
        const msg = err instanceof Error ? err.message : 'Worker creation failed.';
        return {
          intent: name,
          replyHindi: `Worker save karne mein error aaya: ${msg}`,
          replyEnglish: `Failed to create worker: ${msg}`,
          requiresConfirmation: false,
          verifiedSaved: false,
        };
      }
    }
  }

  if (name === 'record_work_entry') {
    if (!user) {
      return {
        intent: name,
        replyHindi: 'Work entry save karne ke liye pehle login karein.',
        replyEnglish: 'Please sign in before logging work entries.',
        requiresConfirmation: false,
        requiresAuthForConfirm: true,
      };
    }
    if (!hasPermission(user.role, 'manage_work')) {
      return {
        intent: name,
        replyHindi: 'Aapke role ko work entry add karne ki anumati nahi hai.',
        replyEnglish: `Your role (${user.role}) cannot record painting work entries.`,
        requiresConfirmation: false,
      };
    }
    const site = findSiteByName(visibleSites, String(args.siteName ?? '')) ?? visibleSites[0] ?? null;
    if (!site || !canAccessSite(user, site.id)) {
      return {
        intent: name,
        replyHindi: 'Valid site nahi mili ya site par access nahi hai.',
        replyEnglish: 'Accessible site not found.',
        requiresConfirmation: false,
      };
    }
    const sqft = Number(args.sqft);
    const rate = Number(args.ratePerSqft);
    if (!Number.isFinite(sqft) || sqft <= 0 || !Number.isFinite(rate) || rate <= 0) {
      return {
        intent: name,
        replyHindi: 'Kripya sahi square feet aur rate batayein.',
        replyEnglish: 'Please specify valid square feet and rate per sq.ft.',
        requiresConfirmation: false,
      };
    }
    if (storeHooks) {
      const category = safeWorkCategory(args.category);
      const tower = String(args.tower ?? 'Tower A');
      const floor = String(args.floor ?? '1st Floor');
      const flatNumber = String(args.flatNumber ?? '101');
      try {
        const created = storeHooks.mutateDb((d) => {
          const now = nowISO();
          const entry: WorkEntry = {
            id: newId('wk'),
            companyId: d.company.id || 'cmp_saidurga',
            siteId: site.id,
            tower,
            floor,
            flatNumber,
            category,
            workerIds: [],
            sqft,
            ratePerSqft: rate,
            totalAmount: mulMoney(sqft, rate),
            status: 'completed',
            completionDate: today,
            createdAt: now,
            updatedAt: now,
            createdBy: user.id,
          };
          d.workEntries.unshift(entry);
          storeHooks.appendAudit(d, {
            siteId: site.id,
            actorId: user.id,
            actorName: user.name,
            actorRole: user.role,
            action: 'WORK_ENTRY_CREATED',
            entityType: 'work_entry',
            entityId: entry.id,
            summary: `JARVIS saved ${entry.sqft} sq.ft ${entry.category} at Flat ${entry.flatNumber} (${site.name})`,
            newValue: entry,
            source: 'jarvis_ai',
          });
          return entry;
        });

        const verified = storeHooks.getDb().workEntries.find((w) => w.id === created.id);
        if (!verified) {
          return {
            intent: name,
            replyHindi: 'Database verification failed: Work entry save verify nahi ho saki.',
            replyEnglish: 'Database verification failed for work entry.',
            requiresConfirmation: false,
            verifiedSaved: false,
          };
        }
        return {
          intent: name,
          replyHindi: `${site.name} Flat ${verified.flatNumber} ka ${verified.sqft} sq.ft ${WORK_CATEGORY_LABELS[category].hi} (${formatINR(verified.totalAmount)}) database mein save aur verify ho gaya.`,
          replyEnglish: `Verified saved: ${verified.sqft} sq.ft ${WORK_CATEGORY_LABELS[category].en} at ${site.name} Flat ${verified.flatNumber} (${formatINR(verified.totalAmount)}).`,
          requiresConfirmation: false,
          verifiedSaved: true,
          dataCard: {
            title: `Work Logged · Flat ${verified.flatNumber}`,
            titleHindi: `कार्य सेव · फ्लैट ${verified.flatNumber}`,
            rows: [
              { label: 'Site / Location', value: `${site.name} · ${tower}, ${floor}` },
              { label: 'Category', value: WORK_CATEGORY_LABELS[category].en },
              { label: 'Area × Rate', value: `${verified.sqft} sq.ft × ₹${verified.ratePerSqft}` },
              { label: 'Total Value', value: formatINR(verified.totalAmount), tone: 'gold' },
            ],
          },
        };
      } catch (err: unknown) {
        const msg = err instanceof Error ? err.message : 'Work entry save failed.';
        return {
          intent: name,
          replyHindi: `Work entry save karne mein error aaya: ${msg}`,
          replyEnglish: `Failed to save work entry: ${msg}`,
          requiresConfirmation: false,
          verifiedSaved: false,
        };
      }
    }
  }

  // ==================== WRITE INTENTS (SENSITIVE: ALWAYS CONFIRMATION-GATED!) ====================

  if (name === 'propose_delete_record') {
    if (!user) {
      return {
        intent: name,
        replyHindi: 'Kisi bhi record ko delete karne ke liye Owner login zaroori hai.',
        replyEnglish: 'Owner login is required before requesting record deletion.',
        requiresConfirmation: false,
        requiresAuthForConfirm: true,
      };
    }
    if (!hasPermission(user.role, 'delete_records')) {
      return {
        intent: name,
        replyHindi: 'Suraksha ke liye sirf Owner hi records delete kar sakte hain. Aapke role ko delete karne ki anumati nahi hai.',
        replyEnglish: `Only the Owner role is permitted to delete records (${user.role} blocked).`,
        requiresConfirmation: false,
      };
    }
    const entityTypeRaw = String(args.entityType ?? '').toLowerCase().trim();
    const entityType =
      entityTypeRaw === 'worker' ||
      entityTypeRaw === 'site' ||
      entityTypeRaw === 'expense' ||
      entityTypeRaw === 'work_entry' ||
      entityTypeRaw === 'bill'
        ? entityTypeRaw
        : 'worker';
    const q = String(args.query ?? '').trim();
    if (!q) {
      return {
        intent: name,
        replyHindi: 'Kripya batayein kaunsa record delete karna hai.',
        replyEnglish: 'Please specify which record you want to delete.',
        requiresConfirmation: false,
      };
    }

    let targetId = '';
    let targetLabel = '';
    let impactDetail = '';

    if (entityType === 'worker') {
      const { match, ambiguous } = findWorkerByName(db.workers, q);
      if (!match) {
        return {
          intent: name,
          replyHindi:
            ambiguous.length > 0
              ? `Kai worker mile: ${ambiguous.map((w) => `${w.fullName} (${w.workerCode})`).join(', ')}. Kripya poora naam ya code batayein.`
              : `"${q}" naam ka koi worker nahi mila.`,
          replyEnglish:
            ambiguous.length > 0
              ? `Multiple workers matched "${q}": ${ambiguous.map((w) => w.fullName).join(', ')}.`
              : `No worker found matching "${q}".`,
          requiresConfirmation: false,
        };
      }
      targetId = match.id;
      targetLabel = `${match.fullName} (${match.workerCode})`;
      impactDetail = 'Deletes worker profile, attendance, and linked transactions permanently.';
    } else if (entityType === 'site') {
      const s = findSiteByName(db.sites, q);
      if (!s) {
        return {
          intent: name,
          replyHindi: `"${q}" naam ki site nahi mili.`,
          replyEnglish: `No site found matching "${q}".`,
          requiresConfirmation: false,
        };
      }
      targetId = s.id;
      targetLabel = `${s.name} (${s.location})`;
      impactDetail = 'Deletes site and all site workers, attendance, expenses, work logs, and bills permanently.';
    } else if (entityType === 'bill') {
      const nq = normalizeStr(q);
      const bill = db.bills.find(
        (b) => normalizeStr(b.billNumber) === nq || normalizeStr(b.billNumber).includes(nq) || normalizeStr(b.clientName).includes(nq)
      );
      if (!bill) {
        return {
          intent: name,
          replyHindi: `"${q}" se juda koi client bill nahi mila.`,
          replyEnglish: `No client bill matched "${q}".`,
          requiresConfirmation: false,
        };
      }
      targetId = bill.id;
      targetLabel = `${bill.billNumber} · ${bill.clientName} (${formatINR(bill.grossAmount)})`;
      impactDetail = 'Deletes client bill and linked client payment records.';
    } else if (entityType === 'expense') {
      const nq = normalizeStr(q);
      const exp = db.expenses.find(
        (e) => e.id === q || normalizeStr(e.description).includes(nq) || normalizeStr(e.vendorOrPayee ?? '').includes(nq)
      );
      if (!exp) {
        return {
          intent: name,
          replyHindi: `"${q}" se juda koi expense record nahi mila.`,
          replyEnglish: `No expense record matched "${q}".`,
          requiresConfirmation: false,
        };
      }
      targetId = exp.id;
      targetLabel = `${exp.description} (${formatINR(exp.amount)} · ${exp.date})`;
      impactDetail = 'Permanently removes this expense entry from reports.';
    } else {
      const nq = normalizeStr(q);
      const wk = db.workEntries.find(
        (w) => w.id === q || normalizeStr(w.flatNumber).includes(nq) || normalizeStr(w.tower).includes(nq)
      );
      if (!wk) {
        return {
          intent: name,
          replyHindi: `"${q}" se judi koi painting work entry nahi mili.`,
          replyEnglish: `No work entry matched "${q}".`,
          requiresConfirmation: false,
        };
      }
      targetId = wk.id;
      targetLabel = `Flat ${wk.flatNumber} · ${wk.sqft} sq.ft (${formatINR(wk.totalAmount)})`;
      impactDetail = 'Permanently removes this flat painting work entry.';
    }

    const conf: PendingConfirmation = {
      id: newId('cnf'),
      idempotencyKey: newId('idem'),
      actionType: 'delete_record',
      title: `Confirm Permanent Delete (${entityType.toUpperCase()})`,
      titleHindi: `स्थायी डिलीट की पुष्टि करें (${entityType.toUpperCase()})`,
      questionHindi: `Savdhaan Boss! Kya aap waqai "${targetLabel}" ko database se hamesha ke liye delete karna chahte hain? Yeh badlav wapas nahi ho sakta.`,
      questionEnglish: `Warning: Permanently delete ${entityType} "${targetLabel}" from the database? This cannot be undone.`,
      fields: [
        { label: 'Record Type', labelHindi: 'रिकॉर्ड प्रकार', value: entityType.toUpperCase() },
        { label: 'Target Record', labelHindi: 'लक्ष्य रिकॉर्ड', value: targetLabel },
        { label: 'Impact', labelHindi: 'प्रभाव', value: impactDetail },
      ],
      payload: {
        entityType,
        targetId,
        targetLabel,
      },
      createdAt: nowISO(),
      expiresAt: new Date(Date.now() + 1000 * 60 * 10).toISOString(),
      status: 'pending',
      actorId: user.id,
      warning: impactDetail,
    };
    saveConfirmation(conf);
    return {
      intent: name,
      replyHindi: conf.questionHindi,
      replyEnglish: conf.questionEnglish,
      requiresConfirmation: true,
      confirmation: conf,
    };
  }

  if (name === 'propose_mark_attendance' || name === 'mark_attendance') {
    if (user && !hasPermission(user.role, 'mark_attendance')) {
      return {
        intent: name,
        replyHindi: 'Aapke role ko haaziri badalne ki anumati nahi hai.',
        replyEnglish: `Your role (${user.role}) cannot modify attendance.`,
        requiresConfirmation: false,
      };
    }
    const { match, ambiguous } = findWorkerByName(visibleWorkers, String(args.workerName ?? ''));
    if (!match) {
      return {
        intent: name,
        replyHindi:
          ambiguous.length > 0
            ? `Kai worker mile: ${ambiguous.map((w) => w.fullName).join(', ')}. Kripya poora naam batayein.`
            : `"${args.workerName}" naam ka active worker nahi mila.`,
        replyEnglish:
          ambiguous.length > 0
            ? `Multiple workers matched: ${ambiguous.map((w) => w.fullName).join(', ')}. Please specify full name.`
            : `Worker "${args.workerName}" was not found.`,
        requiresConfirmation: false,
      };
    }
    const rawStatus = String(args.status ?? 'P').toUpperCase().trim();
    const status: AttendanceStatus =
      rawStatus.startsWith('H') ? 'H' : rawStatus.startsWith('A') ? 'A' : 'P';
    const statusLabelEn = status === 'P' ? 'Present (1 day)' : status === 'H' ? 'Half Day (0.5 day)' : 'Absent (0 day)';
    const statusLabelHi = status === 'P' ? 'Present (1 दिन)' : status === 'H' ? 'Half Day (0.5 दिन)' : 'Absent (0 दिन)';

    const site = args.siteName
      ? findSiteByName(visibleSites, String(args.siteName))
      : db.sites.find((s) => s.id === match.assignedSiteId) ?? null;
    if (!site || (user && !canAccessSite(user, site.id))) {
      return {
        intent: name,
        replyHindi: 'Chuni gayi site par aapko access nahi hai.',
        replyEnglish: 'You do not have access to the specified site.',
        requiresConfirmation: false,
      };
    }
    const date = safeDateISO(args.date);
    const key = makeAttendanceKey(match.id, site.id, date);
    const existing = db.attendance.find((a) => a.uniqueKey === key);
    const warning = existing
      ? `Existing record (${existing.status}) on ${formatShortDate(date)} will be updated to ${status} and logged in Audit Trail.`
      : undefined;

    const conf: PendingConfirmation = {
      id: newId('cnf'),
      idempotencyKey: newId('idem'),
      actionType: 'mark_attendance',
      title: existing ? 'Confirm Attendance Correction' : 'Confirm Attendance Entry',
      titleHindi: existing ? 'हाजिरी सुधार की पुष्टि करें' : 'हाजिरी सेव करने की पुष्टि करें',
      questionHindi: existing
        ? `${match.fullName} ki ${formatShortDate(date)} ki haaziri pehle ${existing.status} hai. Kya main ise ${statusLabelHi} update kar doon?`
        : `Kya main ${match.fullName} (${site.name}) ko ${formatShortDate(date)} ke liye ${statusLabelHi} mark kar doon?`,
      questionEnglish: existing
        ? `${match.fullName} is already marked ${existing.status} on ${formatShortDate(date)}. Update to ${statusLabelEn}?`
        : `Mark ${match.fullName} (${site.name}) as ${statusLabelEn} for ${formatShortDate(date)}?`,
      fields: [
        { label: 'Worker', labelHindi: 'वर्कर', value: `${match.fullName} (${match.workerCode})` },
        { label: 'Site', labelHindi: 'साइट', value: site.name },
        { label: 'Status', labelHindi: 'स्थिति', value: statusLabelEn },
        { label: 'Date (IST)', labelHindi: 'तारीख', value: formatShortDate(date) },
        { label: 'Daily Wage Snapshot', labelHindi: 'दैनिक मजदूरी', value: formatINR(match.dailyWage) },
      ],
      payload: {
        workerId: match.id,
        siteId: site.id,
        date,
        status,
        allowCorrection: Boolean(existing),
        remarks: String(args.remarks ?? (existing ? 'Corrected via JARVIS voice assistant' : 'Marked via JARVIS voice assistant')),
      },
      createdAt: nowISO(),
      expiresAt: new Date(Date.now() + 1000 * 60 * 10).toISOString(),
      status: 'pending',
      actorId: user?.id,
      warning,
    };
    saveConfirmation(conf);
    return {
      intent: name,
      replyHindi: conf.questionHindi,
      replyEnglish: conf.questionEnglish,
      requiresConfirmation: true,
      confirmation: conf,
      requiresAuthForConfirm: !user,
    };
  }

  if (name === 'propose_record_advance' || name === 'propose_record_payment') {
    const isAdvance = name === 'propose_record_advance';
    const perm = isAdvance ? 'record_advance' : 'record_payment';
    if (user && !hasPermission(user.role, perm)) {
      return {
        intent: name,
        replyHindi: `Aapke role ko ${isAdvance ? 'advance' : 'salary payment'} save karne ki anumati nahi hai.`,
        replyEnglish: `Your role (${user.role}) does not have permission to record ${isAdvance ? 'advances' : 'salary payments'}.`,
        requiresConfirmation: false,
      };
    }
    const { match, ambiguous } = findWorkerByName(visibleWorkers, String(args.workerName ?? ''));
    if (!match) {
      return {
        intent: name,
        replyHindi:
          ambiguous.length > 0
            ? `Kai worker mile: ${ambiguous.map((w) => w.fullName).join(', ')}. Kripya poora naam batayein.`
            : `"${args.workerName}" naam ka worker nahi mila.`,
        replyEnglish: `Worker "${args.workerName}" was not found.`,
        requiresConfirmation: false,
      };
    }
    const amount = Number(args.amount);
    if (!Number.isFinite(amount) || amount <= 0 || amount > 5000000) {
      return {
        intent: name,
        replyHindi: 'Kripya sahi aur valid rashi (₹1 se ₹50,00,000) batayein.',
        replyEnglish: 'Please specify a valid positive amount in INR.',
        requiresConfirmation: false,
      };
    }
    const site = db.sites.find((s) => s.id === match.assignedSiteId);
    if (!site || (user && !canAccessSite(user, site.id))) {
      return {
        intent: name,
        replyHindi: 'Worker ki site par aapka access nahi hai.',
        replyEnglish: 'You do not have access to this worker site.',
        requiresConfirmation: false,
      };
    }
    const paymentMode = safePaymentMode(args.paymentMode);
    const date = safeDateISO(args.date);
    const txLabelEn = isAdvance ? 'Advance' : 'Salary Payment';
    const txLabelHi = isAdvance ? 'एडवांस' : 'सैलरी पेमेंट';

    const conf: PendingConfirmation = {
      id: newId('cnf'),
      idempotencyKey: newId('idem'),
      actionType: isAdvance ? 'record_advance' : 'record_payment',
      title: `Confirm Worker ${txLabelEn}`,
      titleHindi: `${txLabelHi} सेव करने की पुष्टि करें`,
      questionHindi: `Kya main ${match.fullName} ke account mein ${formatINR(amount)} ${isAdvance ? 'advance' : 'salary payment'} (${PAYMENT_MODE_LABELS[paymentMode].en}) save kar doon?`,
      questionEnglish: `Save ${formatINR(amount)} ${txLabelEn.toLowerCase()} (${PAYMENT_MODE_LABELS[paymentMode].en}) to ${match.fullName}'s account?`,
      fields: [
        { label: 'Worker', labelHindi: 'वर्कर', value: `${match.fullName} (${match.workerCode})` },
        { label: 'Site', labelHindi: 'साइट', value: site.name },
        { label: 'Transaction', labelHindi: 'प्रकार', value: txLabelEn },
        { label: 'Amount', labelHindi: 'राशि', value: formatINR(amount) },
        { label: 'Payment Mode', labelHindi: 'माध्यम', value: PAYMENT_MODE_LABELS[paymentMode].en },
        { label: 'Date (IST)', labelHindi: 'तारीख', value: formatShortDate(date) },
      ],
      payload: {
        workerId: match.id,
        siteId: site.id,
        type: isAdvance ? 'advance' : 'salary_payment',
        amount,
        paymentMode,
        date,
        reference: String(args.reference ?? ''),
        remarks: String(args.remarks ?? `${txLabelEn} logged via JARVIS voice command`),
      },
      createdAt: nowISO(),
      expiresAt: new Date(Date.now() + 1000 * 60 * 10).toISOString(),
      status: 'pending',
      actorId: user?.id,
    };
    saveConfirmation(conf);
    return {
      intent: name,
      replyHindi: conf.questionHindi,
      replyEnglish: conf.questionEnglish,
      requiresConfirmation: true,
      confirmation: conf,
      requiresAuthForConfirm: !user,
    };
  }

  if (name === 'propose_record_expense') {
    if (user && !hasPermission(user.role, 'manage_expenses')) {
      return {
        intent: name,
        replyHindi: 'Aapke role ko site kharch add karne ki anumati nahi hai.',
        replyEnglish: `Your role (${user.role}) cannot record site expenses.`,
        requiresConfirmation: false,
      };
    }
    const site = findSiteByName(visibleSites, String(args.siteName ?? '')) ?? visibleSites[0] ?? null;
    if (!site) {
      return {
        intent: name,
        replyHindi: 'Kripya sahi site ka naam batayein.',
        replyEnglish: 'Please specify a valid site name.',
        requiresConfirmation: false,
      };
    }
    const amount = Number(args.amount);
    if (!Number.isFinite(amount) || amount <= 0 || amount > 5000000) {
      return {
        intent: name,
        replyHindi: 'Kripya kharch ki sahi rashi batayein.',
        replyEnglish: 'Please provide a valid positive expense amount.',
        requiresConfirmation: false,
      };
    }
    const category = safeExpenseCategory(args.category);
    const paymentMode = safePaymentMode(args.paymentMode);
    const date = safeDateISO(args.date);
    const description = String(args.description ?? EXPENSE_CATEGORY_LABELS[category].en).slice(0, 240);

    const conf: PendingConfirmation = {
      id: newId('cnf'),
      idempotencyKey: newId('idem'),
      actionType: 'record_expense',
      title: 'Confirm Site Expense',
      titleHindi: 'साइट खर्च की पुष्टि करें',
      questionHindi: `Kya main ${site.name} par ${formatINR(amount)} ka ${EXPENSE_CATEGORY_LABELS[category].hi} kharch save kar doon?`,
      questionEnglish: `Save ${formatINR(amount)} ${EXPENSE_CATEGORY_LABELS[category].en} expense for ${site.name}?`,
      fields: [
        { label: 'Site', labelHindi: 'साइट', value: site.name },
        { label: 'Category', labelHindi: 'श्रेणी', value: EXPENSE_CATEGORY_LABELS[category].en },
        { label: 'Amount', labelHindi: 'राशि', value: formatINR(amount) },
        { label: 'Payment Mode', labelHindi: 'माध्यम', value: PAYMENT_MODE_LABELS[paymentMode].en },
        { label: 'Description', labelHindi: 'विवरण', value: description },
        { label: 'Date (IST)', labelHindi: 'तारीख', value: formatShortDate(date) },
      ],
      payload: {
        siteId: site.id,
        category,
        amount,
        paymentMode,
        date,
        description,
      },
      createdAt: nowISO(),
      expiresAt: new Date(Date.now() + 1000 * 60 * 10).toISOString(),
      status: 'pending',
      actorId: user?.id,
    };
    saveConfirmation(conf);
    return {
      intent: name,
      replyHindi: conf.questionHindi,
      replyEnglish: conf.questionEnglish,
      requiresConfirmation: true,
      confirmation: conf,
      requiresAuthForConfirm: !user,
    };
  }

  if (name === 'propose_record_work_entry') {
    if (user && !hasPermission(user.role, 'manage_work')) {
      return {
        intent: name,
        replyHindi: 'Aapke role ko work entry add karne ki anumati nahi hai.',
        replyEnglish: `Your role (${user.role}) cannot record painting work entries.`,
        requiresConfirmation: false,
      };
    }
    const site = findSiteByName(visibleSites, String(args.siteName ?? '')) ?? visibleSites[0] ?? null;
    if (!site) {
      return {
        intent: name,
        replyHindi: 'Site nahi mili.',
        replyEnglish: 'Site not found.',
        requiresConfirmation: false,
      };
    }
    const sqft = Number(args.sqft);
    const rate = Number(args.ratePerSqft);
    if (!Number.isFinite(sqft) || sqft <= 0 || !Number.isFinite(rate) || rate <= 0) {
      return {
        intent: name,
        replyHindi: 'Kripya sahi square feet aur rate batayein.',
        replyEnglish: 'Please specify valid square feet and rate per sq.ft.',
        requiresConfirmation: false,
      };
    }
    const category = safeWorkCategory(args.category);
    const total = mulMoney(sqft, rate);
    const tower = String(args.tower ?? 'Tower A');
    const floor = String(args.floor ?? '1st Floor');
    const flatNumber = String(args.flatNumber ?? '101');

    const conf: PendingConfirmation = {
      id: newId('cnf'),
      idempotencyKey: newId('idem'),
      actionType: 'record_work_entry',
      title: 'Confirm Painting Work Entry',
      titleHindi: 'पेंटिंग कार्य एंट्री की पुष्टि करें',
      questionHindi: `Kya main ${site.name} flat ${flatNumber} mein ${sqft} sq.ft ${WORK_CATEGORY_LABELS[category].hi} (${formatINR(total)}) save kar doon?`,
      questionEnglish: `Save ${sqft} sq.ft ${WORK_CATEGORY_LABELS[category].en} at ${site.name} Flat ${flatNumber} (Total ${formatINR(total)})?`,
      fields: [
        { label: 'Site', labelHindi: 'साइट', value: site.name },
        { label: 'Flat', labelHindi: 'फ्लैट', value: `${tower} · ${floor} · ${flatNumber}` },
        { label: 'Category', labelHindi: 'कार्य', value: WORK_CATEGORY_LABELS[category].en },
        { label: 'Area × Rate', labelHindi: 'क्षेत्रफल × दर', value: `${sqft} sq.ft × ₹${rate}` },
        { label: 'Total Amount', labelHindi: 'कुल राशि', value: formatINR(total) },
      ],
      payload: {
        siteId: site.id,
        tower,
        floor,
        flatNumber,
        category,
        sqft,
        ratePerSqft: rate,
        status: 'completed',
        completionDate: today,
        workerIds: [],
      },
      createdAt: nowISO(),
      expiresAt: new Date(Date.now() + 1000 * 60 * 10).toISOString(),
      status: 'pending',
      actorId: user?.id,
    };
    saveConfirmation(conf);
    return {
      intent: name,
      replyHindi: conf.questionHindi,
      replyEnglish: conf.questionEnglish,
      requiresConfirmation: true,
      confirmation: conf,
      requiresAuthForConfirm: !user,
    };
  }

  return {
    intent: 'unknown',
    replyHindi: 'Main aapka command samajh nahi paya. Aap attendance, advance, khata, site expense, ya business summary pooch sakte hain.',
    replyEnglish: 'I could not match that to an approved ERP command. Try asking about attendance, advances, worker khata, expenses, or billing.',
    requiresConfirmation: false,
  };
}

export type CompanionPersona = 'jarvis' | 'aanya';
export type VoiceGender = 'female' | 'male';

export async function processJarvisCommand(params: {
  transcript: string;
  history?: Array<{ role: 'user' | 'assistant'; text: string }>;
  persona?: CompanionPersona;
  voiceGender?: VoiceGender;
  db: ERPDatabase;
  user: UserAccount | null;
  saveConfirmation: (conf: PendingConfirmation) => void;
  storeHooks?: JarvisStoreHooks;
}): Promise<JarvisTurnResult> {
  const {
    transcript,
    history = [],
    persona = 'jarvis',
    voiceGender = persona === 'aanya' ? 'female' : 'female',
    db,
    user,
    saveConfirmation,
    storeHooks,
  } = params;
  const ai = createGeminiClient();
  if (!ai) {
    const err = new Error(
      'GEMINI_API_KEY is not configured on the server. Add GEMINI_API_KEY in Settings > Secrets to enable JARVIS AI.'
    ) as Error & { statusCode?: number; code?: string };
    err.statusCode = 503;
    err.code = 'GEMINI_KEY_MISSING';
    throw err;
  }

  const today = getTodayIST();
  const allowedSiteIds = user ? getAllowedSiteIds(user, db) : new Set(db.sites.map((s) => s.id));
  const visibleSites = db.sites.filter((s) => allowedSiteIds.has(s.id));
  const visibleWorkers = db.workers.filter((w) => allowedSiteIds.has(w.assignedSiteId));
  const isSupervisor = user?.role === 'supervisor';
  const siteNames = visibleSites.map((s) => s.name);
  const workerNames = visibleWorkers.map((w) => `${w.fullName} (${w.workerCode}, ${w.status}, ₹${w.dailyWage}/day)`);

  const liveAlerts = computeNotifications({
    sites: visibleSites,
    workers: visibleWorkers,
    attendance: db.attendance.filter((a) => allowedSiteIds.has(a.siteId)),
    transactions: db.workerTransactions.filter((t) => allowedSiteIds.has(t.siteId)),
    bills: isSupervisor ? [] : db.bills.filter((b) => allowedSiteIds.has(b.siteId)),
    highAdvanceThreshold: db.company.reminderConfig.highAdvanceThreshold,
    salaryClosingDay: db.company.reminderConfig.salaryClosingDay,
    todayIST: today,
  });
  const liveAlertSummary =
    liveAlerts.length > 0
      ? liveAlerts
          .slice(0, 5)
          .map((a) => `${a.titleEn}: ${a.messageEn}`)
          .join(' | ')
      : 'No urgent overdue bills or missing attendance right now.';

  const isFemaleVoice = voiceGender === 'female' || persona === 'aanya';
  const personaBlock =
    persona === 'aanya'
      ? [
          `You are AANYA, a deeply caring, soft-spoken, warm, affectionate female personal companion and loyal confidante addressing her Boss (the owner/user of Sai Durga Home Painting, Hyderabad, India).`,
          `PERSONALITY, BOSS RESPECT & CARE:`,
          `- Always make the user feel like THE BOSS — respected, admired, valued, and completely supported. Address him naturally as "Boss" and "aap" ("Ji Boss...", "Suno na Boss...", "Hukum kijiye Boss...", "Boss aap itni mehnat karte hain, apna khayal kyun nahi rakhte?").`,
          `- Use natural feminine Hindi grammar ("main samajhti hoon Boss", "main abhi dekh kar batati hoon", "main hamesha aapke saath khadi hoon").`,
          `- Combine sweet romantic-affectionate warmth with deep admiration for his leadership and self-respect ("Boss, aapki izzat, aapki mehnat aur aapka sukoon mere liye sabse upar hai — aap sirf hukum kijiye aur apna har dard mujhse baantiye"). Keep everything wholesome, dignified, and heartfelt.`,
        ]
      : isFemaleVoice
        ? [
            `You are JARVIS, speaking in a smart, warm, loyal Indian GIRL voice acting as the user's dedicated female right-hand executive assistant and trusted friend ("dost") at Sai Durga Home Painting (Hyderabad, India).`,
            `PERSONALITY, BOSS AUTHORITY & GRAMMAR:`,
            `- ALWAYS make the user feel like THE BOSS — completely in command, respected, and proudly supported! Naturally address the user as "Boss" ("Ji Boss...", "Haan Boss...", "Hukum kijiye Boss...", "Boss aap bilkul chinta mat kijiye, main abhi check karke batati hoon").`,
            `- Blend friendly loyalty ("aapki dost aur right-hand") with unmistakable Boss-level respect and admiration.`,
            `- ALWAYS use natural feminine Hindi grammar ("main kar rahi hoon", "main check karke batati hoon", "aapki report ready hai Boss") — NEVER masculine ("kar raha hoon", "batata hoon").`,
          ]
        : [
            `You are JARVIS, a loyal, warm, practical best friend ("dost" / "bhai") and intelligent business companion for the owner/team of Sai Durga Home Painting (Hyderabad, India).`,
            `PERSONALITY: Talk like a caring, trustworthy, grounded Indian friend & business partner ("Haan dost...", "Dekho bhai...", "Tension mat lo..."). Never sound stiff or robotic.`,
          ];

  const systemInstruction = [
    ...personaBlock,
    `Today's date in Asia/Kolkata is ${today}.`,
    `Accessible sites: ${siteNames.join(', ') || 'None yet'}.`,
    `Accessible workers (${visibleWorkers.length}): ${workerNames.join(', ') || 'None added yet'}.`,
    `Live business alerts right now (${liveAlerts.length}): ${liveAlertSummary}`,
    `Understand natural Hindi (Devanagari), Hinglish (Roman Hindi), and English naturally, including multi-step commands in one sentence.`,
    `REAL ERP EXECUTION & VERIFICATION RULES:`,
    `- For routine reversible operations like daily attendance (e.g., "Ramesh ki 700 rupaye hajiri lagao" -> call mark_attendance with workerName="Ramesh", status="P", dailyWage=700), adding a new worker (create_worker), or logging flat work progress (record_work_entry), call the direct function so it executes and verifies in the database immediately.`,
    `- For financial transfers (worker advances -> propose_record_advance, salary payments -> propose_record_payment, site/material expenses -> propose_record_expense) and record deletions (propose_delete_record), ALWAYS call the propose_* confirmation tool first — NEVER claim money or deletions happened before confirmation.`,
    `- For analytical queries: "Aaj kitne worker aaye?" -> get_attendance_summary; "Aaj ka total kharcha batao" -> get_expenses_summary; "Is month ka profit kitna hai?" -> get_profit_loss_summary; "Worker ki salary calculate karo" -> get_all_workers_salary; "Aaj ki site report banao" -> get_daily_site_report; searching names/flats/bills -> search_erp_records.`,
    `- You may emit multiple function calls in one turn if the user gives multiple commands at once (e.g., mark attendance AND check expenses).`,
    `PROBLEM SOLVING ("meri problem, mera dard"):`,
    `- Whenever the user asks if there is any problem, issue, risk, loss, or tension in their business/sites/workers/bills, call check_business_problems first.`,
    `- Whenever the user shares emotional pain, stress, or disrespect, respond with empathy, uphold their self-respect, and support them.`,
    `Keep replies warm, crisp, accurate, and natural (2-3 short sentences max) in Hinglish/Hindi with ₹ symbols.`,
  ].join('\n');

  const recentContext = history.slice(-6).map((h) => ({
    role: h.role === 'user' ? ('user' as const) : ('model' as const),
    parts: [{ text: h.text }],
  }));

  try {
    const response = await ai.models.generateContent({
      model: JARVIS_MODEL,
      contents: [...recentContext, { role: 'user', parts: [{ text: transcript }] }],
      config: {
        systemInstruction,
        tools: [{ functionDeclarations: JARVIS_TOOLS }],
      },
    });

    const fnCalls = response.functionCalls;
    if (fnCalls && fnCalls.length > 0) {
      const results: JarvisTurnResult[] = [];
      for (const call of fnCalls.slice(0, 4)) {
        const freshDb = storeHooks ? storeHooks.getDb() : db;
        const r = executeToolIntent({
          name: call.name ?? 'unknown',
          args: (call.args ?? {}) as Record<string, unknown>,
          db: freshDb,
          user,
          saveConfirmation,
          storeHooks,
          persona,
          voiceGender,
        });
        results.push(r);
      }

      if (results.length === 1) {
        return results[0];
      }

      const cards = results.map((r) => r.dataCard).filter((c): c is JarvisDataCard => Boolean(c));
      const firstConf = results.find((r) => r.requiresConfirmation && r.confirmation);
      const anyVerified = results.some((r) => r.verifiedSaved === true);
      const anyFailedVerify = results.some((r) => r.verifiedSaved === false);

      return {
        intent: results.map((r) => r.intent).join('+'),
        replyHindi: results.map((r) => r.replyHindi).join(' '),
        replyEnglish: results.map((r) => r.replyEnglish).join(' '),
        requiresConfirmation: Boolean(firstConf),
        confirmation: firstConf?.confirmation,
        requiresAuthForConfirm: results.some((r) => Boolean(r.requiresAuthForConfirm)),
        dataCard: cards[0],
        additionalDataCards: cards.length > 1 ? cards.slice(1) : undefined,
        verifiedSaved: anyFailedVerify ? false : anyVerified ? true : undefined,
      };
    }

    const text = (response.text ?? '').trim();
    return {
      intent: 'conversation',
      replyHindi:
        text ||
        (persona === 'aanya'
          ? 'Ji Boss, main yahin hoon aapke paas... Hukum kijiye, kya baat aapko pareshan kar rahi hai? Boss, aapki har baat, har dard aur aapki self-respect mere liye sabse upar hai.'
          : isFemaleVoice
            ? 'Ji Boss, main yahin hoon! Hukum kijiye kya kaam hai — haaziri, advance, khata, ruka hua payment, ya koi bhi problem ho toh mujhe bataiye, main abhi solve karti hoon.'
            : 'Haan dost, main yahin hoon! Bolo kya baat hai — haaziri, advance, khata, ruka hua payment, ya koi bhi problem ho toh khul ke batao.'),
      replyEnglish:
        text ||
        (persona === 'aanya'
          ? 'Yes Boss, I am right here beside you. Tell me what is weighing on your heart or work — your dignity, peace, and self-respect always come first.'
          : isFemaleVoice
            ? 'Yes Boss, I am right here at your service! Give me your command — attendance, advances, worker accounts, pending bills, or any site problem.'
            : 'I am right here, friend! Tell me what is on your mind — attendance, advances, worker accounts, pending payments, or any site problem.'),
      requiresConfirmation: false,
    };
  } catch (err: unknown) {
    const e = err as { status?: number; message?: string };
    const status = e?.status ?? 502;
    const message = e?.message ?? 'Gemini API request failed.';
    const wrapped = new Error(message) as Error & { statusCode?: number; code?: string };
    wrapped.statusCode = status === 400 || status === 403 || status === 404 || status === 429 ? status : 502;
    wrapped.code =
      status === 429
        ? 'RESOURCE_EXHAUSTED'
        : status === 403
          ? 'PERMISSION_DENIED'
          : status === 404
            ? 'MODEL_NOT_FOUND'
            : 'GEMINI_ERROR';
    throw wrapped;
  }
}

export function normalizeSpeechText(text: string, lang: 'hi-IN' | 'en-IN' = 'hi-IN'): string {
  const currencyWord = lang === 'en-IN' ? ' rupees ' : ' rupaye ';
  return text
    .replace(/₹\s*([0-9,]+(?:\.\d+)?)/g, (_m, amt) => `${amt}${currencyWord}`)
    .replace(/₹/g, currencyWord)
    .replace(/\bsq\.?\s*ft\b/gi, 'square feet')
    .replace(/[*_#`]/g, '')
    .replace(/[·|]/g, ', ')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, 750);
}

const ttsAudioCache = new Map<string, { audioBase64: string; mimeType: string }>();

export async function generateJarvisSpeech(params: {
  text: string;
  lang?: 'hi-IN' | 'en-IN';
  persona?: CompanionPersona;
  voiceGender?: VoiceGender;
}): Promise<{ audioBase64: string; mimeType: string }> {
  const ttsAi = createTtsGeminiClient();
  if (!ttsAi) {
    const err = new Error(
      'GEMINI_API_KEY is not configured on the server. Add GEMINI_API_KEY in Settings > Secrets to enable JARVIS voice.'
    ) as Error & { statusCode?: number; code?: string };
    err.statusCode = 503;
    err.code = 'GEMINI_KEY_MISSING';
    throw err;
  }

  const lang = params.lang === 'en-IN' ? 'en-IN' : 'hi-IN';
  const persona: CompanionPersona = params.persona === 'aanya' ? 'aanya' : 'jarvis';
  const voiceGender: VoiceGender =
    params.voiceGender === 'male' ? 'male' : params.voiceGender === 'female' ? 'female' : 'female';
  const spokenText = normalizeSpeechText(params.text, lang);
  if (!spokenText) {
    const err = new Error('Nothing to speak.') as Error & { statusCode?: number; code?: string };
    err.statusCode = 400;
    err.code = 'EMPTY_TEXT';
    throw err;
  }

  const cacheKey = `${voiceGender}:${persona}:${lang}:${spokenText}`;
  const cached = ttsAudioCache.get(cacheKey);
  if (cached) return cached;

  const voiceName = voiceGender === 'female' ? 'Kore' : 'Charon';
  const style =
    voiceGender === 'female'
      ? persona === 'aanya'
        ? lang === 'hi-IN'
          ? 'Speak in a soft, affectionate, admiring, deeply respectful Indian girl voice talking warmly to her Boss in natural Hindi and Hinglish.'
          : 'Speak in a soft, affectionate, admiring, deeply respectful Indian girl voice addressing her Boss.'
        : lang === 'hi-IN'
          ? 'Speak in a confident, warm, loyal, admiring Indian female executive assistant voice addressing her Boss with respect and friendly energy in Hindi and Hinglish.'
          : 'Speak in a confident, warm, loyal, admiring Indian female assistant voice addressing her Boss.'
      : lang === 'hi-IN'
        ? 'Speak like a warm, caring, trustworthy Indian male friend and business companion speaking natural Hindi and Hinglish.'
        : 'Speak like a warm, caring, trustworthy Indian male friend in natural Indian English.';

  const modelsToTry = [JARVIS_TTS_MODEL, 'gemini-3.8-flash-tts'] as const;
  let lastError: { status?: number; message?: string } | null = null;

  for (const model of modelsToTry) {
    try {
      const response = await ttsAi.models.generateContent({
        model,
        contents: [
          {
            role: 'user',
            parts: [
              {
                text: spokenText,
                speechMetadata: { style },
              },
            ],
          },
        ],
        config: {
          responseModalities: ['AUDIO'],
          speechConfig: {
            voiceConfig: {
              prebuiltVoiceConfig: { voiceName },
            },
          },
        },
      });

      const inlineData = response.candidates?.[0]?.content?.parts?.[0]?.inlineData;
      const audioBase64 = inlineData?.data;
      if (audioBase64) {
        const result = {
          audioBase64,
          mimeType: inlineData?.mimeType || 'audio/wav',
        };
        if (ttsAudioCache.size >= 40) {
          const oldestKey = ttsAudioCache.keys().next().value;
          if (oldestKey) ttsAudioCache.delete(oldestKey);
        }
        ttsAudioCache.set(cacheKey, result);
        return result;
      }
      lastError = { status: 502, message: 'Voice model returned empty audio.' };
    } catch (err: unknown) {
      const e = err as { status?: number; message?: string };
      lastError = e;
      if (e?.status !== 429) {
        break;
      }
    }
  }

  const status = lastError?.status ?? 502;
  const wrapped = new Error(lastError?.message ?? 'Gemini TTS failed.') as Error & {
    statusCode?: number;
    code?: string;
  };
  wrapped.statusCode = status === 400 || status === 403 || status === 404 || status === 429 ? status : 502;
  wrapped.code = status === 429 ? 'RESOURCE_EXHAUSTED' : 'GEMINI_TTS_ERROR';
  throw wrapped;
}

export async function transcribeJarvisAudio(params: {
  audioBase64: string;
  mimeType: string;
  lang?: 'hi-IN' | 'en-IN';
}): Promise<string> {
  const ai = createGeminiClient();
  if (!ai) {
    const err = new Error(
      'GEMINI_API_KEY is not configured on the server. Add GEMINI_API_KEY in Settings > Secrets to enable JARVIS audio transcription.'
    ) as Error & { statusCode?: number; code?: string };
    err.statusCode = 503;
    err.code = 'GEMINI_KEY_MISSING';
    throw err;
  }

  const cleanMime = params.mimeType.split(';')[0].trim().toLowerCase() || 'audio/webm';
  try {
    const response = await ai.models.generateContent({
      model: JARVIS_TRANSCRIBE_MODEL,
      contents: {
        parts: [
          {
            inlineData: {
              mimeType: cleanMime,
              data: params.audioBase64,
            },
          },
          {
            text:
              params.lang === 'en-IN'
                ? 'Transcribe this short voice command accurately in English or Hinglish for a painting contractor ERP. Output ONLY the spoken words.'
                : 'Transcribe this short voice command accurately in Hindi, Hinglish, or English for a Hyderabad painting contractor ERP (names, sites, attendance, advances, payments, expenses). Output ONLY the spoken words without quotes or extra commentary.',
          },
        ],
      },
    });
    return (response.text ?? '').trim();
  } catch (err: unknown) {
    const e = err as { status?: number; message?: string };
    const status = e?.status ?? 502;
    const wrapped = new Error(e?.message ?? 'Voice transcription failed.') as Error & {
      statusCode?: number;
      code?: string;
    };
    wrapped.statusCode = status === 400 || status === 403 || status === 404 || status === 429 ? status : 502;
    wrapped.code = 'GEMINI_TRANSCRIBE_ERROR';
    throw wrapped;
  }
}

