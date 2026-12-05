export type Language = 'en' | 'hi';

export type UserRole = 'owner' | 'admin' | 'supervisor' | 'accountant' | 'readonly';

export type SiteStatus = 'active' | 'completed' | 'on_hold';

export type WorkerStatus = 'active' | 'inactive';

export type AttendanceStatus = 'P' | 'H' | 'A';

export type PaymentMode = 'cash' | 'gpay' | 'phonepe' | 'bank_transfer' | 'other';

export type WorkerTransactionType =
  | 'advance'
  | 'salary_payment'
  | 'extra_earning'
  | 'deduction'
  | 'adjustment';

export type ExpenseCategory =
  | 'worker_kharchi'
  | 'food'
  | 'transport'
  | 'petrol'
  | 'tools'
  | 'material'
  | 'advance'
  | 'accommodation'
  | 'other';

export type WorkCategory =
  | 'first_coat_putty'
  | 'second_coat_putty'
  | 'sanding'
  | 'primer'
  | 'first_coat_paint'
  | 'second_coat_paint'
  | 'touch_up'
  | 'other';

export type WorkStatus = 'pending' | 'in_progress' | 'completed';

export type BillStatus = 'pending' | 'partial' | 'paid' | 'overdue';

export interface BaseRecord {
  id: string;
  companyId: string;
  createdAt: string;
  updatedAt: string;
  createdBy: string;
}

export interface Company {
  id: string;
  name: string;
  tagline: string;
  ownerName: string;
  phone: string;
  email: string;
  address: string;
  city: string;
  state: string;
  gstin: string;
  currency: 'INR';
  currencySymbol: '₹';
  timezone: 'Asia/Kolkata';
  defaultLanguage: Language;
  logoUrl: string;
  reminderConfig: {
    missingAttendanceHour: number;
    salaryClosingDay: number;
    billDueAlertDays: number;
    highAdvanceThreshold: number;
    enableVoiceReplies: boolean;
  };
  updatedAt: string;
}

export interface UserAccount {
  id: string;
  companyId: string;
  name: string;
  email: string;
  phone: string;
  role: UserRole;
  assignedSiteIds: string[];
  active: boolean;
  passwordHash?: string;
  passwordSalt?: string;
  createdAt: string;
  updatedAt: string;
}

export type PublicUser = Omit<UserAccount, 'passwordHash' | 'passwordSalt'>;

export interface Site extends BaseRecord {
  name: string;
  clientName: string;
  location: string;
  startDate: string;
  contractRate: number;
  estimatedSqft: number;
  workDescription: string;
  supervisorName: string;
  supervisorPhone: string;
  status: SiteStatus;
  imageUrl?: string;
}

export interface Worker extends BaseRecord {
  workerCode: string;
  fullName: string;
  fatherName: string;
  mobile: string;
  altMobile?: string;
  address: string;
  dailyWage: number;
  joiningDate: string;
  assignedSiteId: string;
  status: WorkerStatus;
  hasBankAccount: boolean;
  bankDetails?: string;
  upiId?: string;
  photoUrl?: string;
  notes?: string;
}

export interface WorkerAssignment extends BaseRecord {
  workerId: string;
  siteId: string;
  fromSiteId?: string;
  startDate: string;
  endDate?: string;
  dailyWageAtAssignment: number;
  reason?: string;
}

export interface AttendanceRecord extends BaseRecord {
  uniqueKey: string; // `${workerId}_${siteId}_${date}`
  workerId: string;
  siteId: string;
  date: string; // YYYY-MM-DD in Asia/Kolkata
  status: AttendanceStatus;
  dayValue: number; // 1 | 0.5 | 0
  dailyWageSnapshot: number;
  remarks?: string;
  markedByName: string;
}

export interface WorkerTransaction extends BaseRecord {
  workerId: string;
  siteId: string;
  type: WorkerTransactionType;
  amount: number;
  date: string; // YYYY-MM-DD
  paymentMode: PaymentMode;
  reference?: string;
  remarks?: string;
  idempotencyKey?: string;
  receiptNo: string;
  linkedExpenseId?: string;
  closedMonth?: string; // YYYY-MM if settled
}

export interface ExpenseRecord extends BaseRecord {
  siteId: string;
  category: ExpenseCategory;
  amount: number;
  date: string;
  paymentMode: PaymentMode;
  vendorOrPayee?: string;
  description: string;
  billPhotoDataUrl?: string;
  reference?: string;
  linkedWorkerId?: string;
  linkedTransactionId?: string;
}

export interface WorkEntry extends BaseRecord {
  siteId: string;
  tower: string;
  floor: string;
  flatNumber: string;
  category: WorkCategory;
  workerIds: string[];
  sqft: number;
  ratePerSqft: number;
  totalAmount: number;
  status: WorkStatus;
  completionDate?: string;
  remarks?: string;
}

export interface ClientBill extends BaseRecord {
  siteId: string;
  clientName: string;
  billNumber: string;
  billDate: string;
  dueDate: string;
  workDescription: string;
  sqft: number;
  rate: number;
  grossAmount: number;
  holdPercentage: number;
  holdAmount: number;
  advanceReceived: number;
  paymentReceived: number;
  previousOutstanding: number;
  finalBalance: number;
  status: BillStatus;
}

export interface ClientPayment extends BaseRecord {
  billId: string;
  siteId: string;
  amount: number;
  date: string;
  paymentMode: PaymentMode;
  reference?: string;
  remarks?: string;
}

export interface MonthlyClosing extends BaseRecord {
  month: string; // YYYY-MM
  siteId: string; // 'ALL' or specific site
  closedByName: string;
  totalEarned: number;
  totalAdvances: number;
  totalPaid: number;
  totalBalanceCarried: number;
  workerCount: number;
}

export interface AuditLog {
  id: string;
  companyId: string;
  siteId?: string;
  actorId: string;
  actorName: string;
  actorRole: UserRole;
  action: string;
  entityType: string;
  entityId: string;
  summary: string;
  oldValue?: unknown;
  newValue?: unknown;
  source: 'ui' | 'jarvis_ai' | 'offline_sync' | 'system';
  createdAt: string;
}

export interface AICommandLog {
  id: string;
  companyId: string;
  actorId: string;
  actorName: string;
  transcript: string;
  intent: string;
  responseHindi: string;
  responseEnglish: string;
  requiresConfirmation: boolean;
  status: 'answered' | 'pending_confirmation' | 'confirmed' | 'cancelled' | 'rejected' | 'error';
  createdAt: string;
  resolvedAt?: string;
}

export type JarvisActionType =
  | 'mark_attendance'
  | 'record_advance'
  | 'record_payment'
  | 'record_expense'
  | 'record_work_entry'
  | 'delete_record';

export interface PendingConfirmation {
  id: string;
  idempotencyKey: string;
  actionType: JarvisActionType;
  title: string;
  titleHindi: string;
  questionHindi: string;
  questionEnglish: string;
  fields: Array<{ label: string; labelHindi: string; value: string }>;
  payload: Record<string, unknown>;
  createdAt: string;
  expiresAt: string;
  status: 'pending' | 'confirmed' | 'cancelled';
  actorId?: string;
  warning?: string;
}

export interface ERPDatabase {
  schemaVersion: number;
  security: {
    ownerClaimed: boolean;
    claimedAt?: string;
  };
  company: Company;
  users: UserAccount[];
  sites: Site[];
  workers: Worker[];
  workerAssignments: WorkerAssignment[];
  attendance: AttendanceRecord[];
  workerTransactions: WorkerTransaction[];
  expenses: ExpenseRecord[];
  workEntries: WorkEntry[];
  bills: ClientBill[];
  clientPayments: ClientPayment[];
  monthlyClosings: MonthlyClosing[];
  auditLogs: AuditLog[];
  aiCommandLogs: AICommandLog[];
}

export interface WorkerKhataSummary {
  workerId: string;
  workerCode: string;
  workerName: string;
  mobile: string;
  siteId: string;
  siteName: string;
  status: WorkerStatus;
  hasBankAccount: boolean;
  dailyWage: number;
  presentDays: number;
  halfDays: number;
  absentDays: number;
  totalAttendanceDays: number;
  attendanceEarned: number;
  extraEarnings: number;
  totalEarned: number;
  adjustments: number;
  totalAdvance: number;
  totalPaid: number;
  deductions: number;
  netPayable: number;
  remainingBalance: number;
  siteBreakdown: Array<{
    siteId: string;
    siteName: string;
    presentDays: number;
    halfDays: number;
    absentDays: number;
    totalDays: number;
    earned: number;
    advances: number;
    paid: number;
  }>;
}

export interface DashboardMetrics {
  todayDate: string;
  month: string;
  totalActiveWorkers: number;
  totalWorkers: number;
  todayPresent: number;
  todayAbsent: number;
  todayHalfDay: number;
  todayUnmarked: number;
  totalAttendanceDays: number;
  totalWorkerAdvances: number;
  totalSalaryEarned: number;
  totalSalaryPayable: number;
  totalPaymentsMade: number;
  totalOutstandingWorkerBalance: number;
  totalOperationalExpenses: number;
  totalCashOutflow: number;
  totalGrossBilled: number;
  totalClientReceived: number;
  totalHoldRetention: number;
  pendingClientBillsAmount: number;
  pendingClientBillsCount: number;
  totalCompletedSqft: number;
  totalEstimatedSqft: number;
  overallProgressPct: number;
  siteSummaries: Array<{
    siteId: string;
    siteName: string;
    status: SiteStatus;
    location: string;
    supervisorName: string;
    activeWorkers: number;
    todayPresent: number;
    todayHalfDay: number;
    todayAbsent: number;
    todayUnmarked: number;
    totalAttendanceDays: number;
    completedSqft: number;
    estimatedSqft: number;
    progressPct: number;
    workValue: number;
    labourCost: number;
    materialExpenses: number;
    otherExpenses: number;
    expenses: number;
    advances: number;
    payments: number;
    salaryPayable: number;
    grossBilled: number;
    pendingBills: number;
    netProfit: number;
    imageUrl?: string;
  }>;
  attendanceTrend: Array<{
    date: string;
    label: string;
    present: number;
    halfDay: number;
    absent: number;
  }>;
}

export interface SmartNotification {
  id: string;
  severity: 'info' | 'warning' | 'danger';
  type: 'missing_attendance' | 'pending_bill' | 'pending_salary' | 'high_advance' | 'monthly_closing' | 'site_update';
  titleEn: string;
  titleHi: string;
  messageEn: string;
  messageHi: string;
  module: NavModule;
  siteId?: string;
}

export type NavModule =
  | 'dashboard'
  | 'jarvis'
  | 'sites'
  | 'workers'
  | 'attendance'
  | 'khata'
  | 'payments'
  | 'expenses'
  | 'work'
  | 'billing'
  | 'reports'
  | 'settings';

export interface OfflineAttendanceDraft {
  id: string;
  workerId: string;
  siteId: string;
  date: string;
  status: AttendanceStatus;
  remarks?: string;
  queuedAt: string;
  expectedUpdatedAt?: string;
}

export interface ERPStatePayload {
  auth: {
    authenticated: boolean;
    ownerClaimed: boolean;
    envPasscodeConfigured: boolean;
    user: PublicUser | null;
    requiresLoginForRead: boolean;
  };
  company: Company;
  users: PublicUser[];
  sites: Site[];
  workers: Worker[];
  workerAssignments: WorkerAssignment[];
  attendance: AttendanceRecord[];
  workerTransactions: WorkerTransaction[];
  expenses: ExpenseRecord[];
  workEntries: WorkEntry[];
  bills: ClientBill[];
  clientPayments: ClientPayment[];
  monthlyClosings: MonthlyClosing[];
  auditLogs: AuditLog[];
  aiCommandLogs: AICommandLog[];
  serverTimeIST: string;
  todayIST: string;
}
