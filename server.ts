import 'dotenv/config';
import express, { type Request, type Response } from 'express';
import path from 'path';
import fs from 'fs';
import { z } from 'zod';
import { createServer as createViteServer } from 'vite';
import {
  addMoney,
  computeClientBillTotals,
  computeDashboardMetrics,
  computeWorkerKhata,
  formatINR,
  getAttendanceDayValue,
  getNowISTLabel,
  getTodayIST,
  makeAttendanceKey,
  mulMoney,
} from './src/shared/finance.js';
import type {
  AttendanceRecord,
  ClientBill,
  ClientPayment,
  ERPStatePayload,
  ExpenseRecord,
  Site,
  WorkEntry,
  Worker,
  WorkerTransaction,
} from './src/shared/types.js';
import {
  attachAuth,
  canAccessSite,
  hasPermission,
  hashPassword,
  isEnvPasscodeConfigured,
  issueSessionToken,
  requireAuth,
  requirePermission,
  revokeSessionToken,
  scopeDatabaseForUser,
  verifyEnvAdminPasscode,
  verifyPassword,
  type AuthenticatedRequest,
} from './server/auth.js';
import { generateJarvisSpeech, processJarvisCommand, transcribeJarvisAudio } from './server/jarvis.js';
import { COMPANY_ID, erpStore, newId, nowISO, sanitizeUser } from './server/store.js';

const PORT = Number(process.env.PORT ?? 3000);
const IS_PROD = process.env.NODE_ENV === 'production';

// ==================== ZOD VALIDATION SCHEMAS ====================

const DateSchema = z.string().regex(/^\d{4}-\d{2}-\d{2}$/, 'Invalid YYYY-MM-DD date');
const MoneySchema = z.number().finite().min(0).max(100_000_000);
const PositiveMoneySchema = z.number().finite().positive().max(100_000_000);
const PaymentModeSchema = z.enum(['cash', 'gpay', 'phonepe', 'bank_transfer', 'other']);
const AttendanceStatusSchema = z.enum(['P', 'H', 'A']);
const RoleSchema = z.enum(['owner', 'admin', 'supervisor', 'accountant', 'readonly']);
const SafeImageDataUrlSchema = z
  .string()
  .max(2_500_000)
  .refine(
    (v) =>
      v === '' ||
      /^data:image\/(png|jpeg|jpg|webp);base64,[A-Za-z0-9+/=]+$/.test(v) ||
      v.startsWith('/src/assets/images/'),
    'Only PNG, JPEG, or WebP images are permitted'
  )
  .optional();

const SiteInputSchema = z.object({
  name: z.string().trim().min(1, 'Project / Site name is required').max(120),
  clientName: z.string().trim().max(140).default(''),
  location: z.string().trim().max(180).default(''),
  startDate: DateSchema,
  contractRate: MoneySchema.default(0),
  estimatedSqft: z.number().finite().min(0).max(50_000_000).default(0),
  workDescription: z.string().trim().max(600).default(''),
  supervisorName: z.string().trim().max(100).default(''),
  supervisorPhone: z.string().trim().max(20).default(''),
  status: z.enum(['active', 'completed', 'on_hold']).default('active'),
  imageUrl: SafeImageDataUrlSchema,
});

const WorkerInputSchema = z.object({
  fullName: z.string().trim().min(1, 'Worker name is required').max(120),
  fatherName: z.string().trim().max(120).default(''),
  mobile: z.string().trim().max(20).default(''),
  altMobile: z.string().trim().max(20).optional().default(''),
  address: z.string().trim().max(260).default(''),
  dailyWage: PositiveMoneySchema.max(50_000),
  joiningDate: DateSchema,
  assignedSiteId: z.string().trim().min(2),
  status: z.enum(['active', 'inactive']).default('active'),
  hasBankAccount: z.boolean().default(false),
  bankDetails: z.string().trim().max(200).optional().default(''),
  upiId: z.string().trim().max(100).optional().default(''),
  photoUrl: SafeImageDataUrlSchema,
  notes: z.string().trim().max(400).optional().default(''),
});

const TransferWorkerSchema = z.object({
  toSiteId: z.string().trim().min(2),
  effectiveDate: DateSchema,
  newDailyWage: PositiveMoneySchema.max(50_000).optional(),
  reason: z.string().trim().max(240).default('Site transfer'),
});

const AttendanceMarkSchema = z.object({
  workerId: z.string().trim().min(2),
  siteId: z.string().trim().min(2),
  date: DateSchema,
  status: AttendanceStatusSchema,
  remarks: z.string().trim().max(240).optional().default(''),
  allowCorrection: z.boolean().optional().default(false),
});

const BulkAttendanceSchema = z.object({
  siteId: z.string().trim().min(2),
  date: DateSchema,
  entries: z
    .array(
      z.object({
        workerId: z.string().trim().min(2),
        status: AttendanceStatusSchema,
        remarks: z.string().trim().max(240).optional(),
      })
    )
    .min(1)
    .max(500),
  allowCorrection: z.boolean().optional().default(true),
});

const OfflineSyncSchema = z.object({
  drafts: z
    .array(
      z.object({
        id: z.string().min(1),
        workerId: z.string().min(2),
        siteId: z.string().min(2),
        date: DateSchema,
        status: AttendanceStatusSchema,
        remarks: z.string().max(240).optional(),
        expectedUpdatedAt: z.string().optional(),
        forceOverwrite: z.boolean().optional().default(false),
      })
    )
    .max(200),
});

const WorkerTxSchema = z.object({
  workerId: z.string().trim().min(2),
  siteId: z.string().trim().min(2).optional(),
  type: z.enum(['advance', 'salary_payment', 'extra_earning', 'deduction', 'adjustment']),
  amount: z.number().finite().refine((v) => v !== 0 && Math.abs(v) <= 5_000_000, 'Invalid amount'),
  date: DateSchema,
  paymentMode: PaymentModeSchema.default('cash'),
  reference: z.string().trim().max(120).optional().default(''),
  remarks: z.string().trim().max(300).optional().default(''),
  idempotencyKey: z.string().trim().max(100).optional(),
  alsoLogExpense: z.boolean().optional().default(false),
});

const ExpenseInputSchema = z.object({
  siteId: z.string().trim().min(2),
  category: z.enum([
    'worker_kharchi',
    'food',
    'transport',
    'petrol',
    'tools',
    'material',
    'advance',
    'accommodation',
    'other',
  ]),
  amount: PositiveMoneySchema,
  date: DateSchema,
  paymentMode: PaymentModeSchema.default('cash'),
  vendorOrPayee: z.string().trim().max(140).optional().default(''),
  description: z.string().trim().min(2).max(400),
  reference: z.string().trim().max(120).optional().default(''),
  billPhotoDataUrl: SafeImageDataUrlSchema,
  linkedWorkerId: z.string().trim().optional(),
});

const WorkEntryInputSchema = z.object({
  siteId: z.string().trim().min(2),
  tower: z.string().trim().min(1).max(60),
  floor: z.string().trim().min(1).max(60),
  flatNumber: z.string().trim().min(1).max(40),
  category: z.enum([
    'first_coat_putty',
    'second_coat_putty',
    'sanding',
    'primer',
    'first_coat_paint',
    'second_coat_paint',
    'touch_up',
    'other',
  ]),
  workerIds: z.array(z.string()).default([]),
  sqft: PositiveMoneySchema,
  ratePerSqft: PositiveMoneySchema.max(10_000),
  status: z.enum(['pending', 'in_progress', 'completed']).default('in_progress'),
  completionDate: DateSchema.optional().or(z.literal('')),
  remarks: z.string().trim().max(300).optional().default(''),
});

const ClientBillInputSchema = z.object({
  siteId: z.string().trim().min(2),
  clientName: z.string().trim().min(2).max(160),
  billNumber: z.string().trim().min(2).max(80),
  billDate: DateSchema,
  dueDate: DateSchema,
  workDescription: z.string().trim().min(2).max(500),
  sqft: PositiveMoneySchema,
  rate: PositiveMoneySchema.max(10_000),
  holdPercentage: z.number().finite().min(0).max(50).default(5),
  advanceReceived: MoneySchema.default(0),
  paymentReceived: MoneySchema.default(0),
  previousOutstanding: MoneySchema.default(0),
});

const ClientPaymentInputSchema = z.object({
  amount: PositiveMoneySchema,
  date: DateSchema,
  paymentMode: PaymentModeSchema.default('bank_transfer'),
  reference: z.string().trim().max(120).optional().default(''),
  remarks: z.string().trim().max(300).optional().default(''),
});

const CreateUserSchema = z.object({
  name: z.string().trim().min(2).max(100),
  email: z.string().trim().email().max(140),
  phone: z.string().trim().max(20).default(''),
  role: RoleSchema,
  assignedSiteIds: z.array(z.string()).default([]),
  password: z.string().min(6).max(120),
});

const UpdateCompanySchema = z.object({
  name: z.string().trim().min(2).max(140).optional(),
  tagline: z.string().trim().max(200).optional(),
  ownerName: z.string().trim().max(120).optional(),
  phone: z.string().trim().max(30).optional(),
  email: z.string().trim().max(140).optional(),
  address: z.string().trim().max(260).optional(),
  city: z.string().trim().max(80).optional(),
  state: z.string().trim().max(80).optional(),
  gstin: z.string().trim().max(25).optional(),
  defaultLanguage: z.enum(['en', 'hi']).optional(),
  logoUrl: SafeImageDataUrlSchema,
  reminderConfig: z
    .object({
      missingAttendanceHour: z.number().int().min(6).max(22),
      salaryClosingDay: z.number().int().min(1).max(28),
      billDueAlertDays: z.number().int().min(1).max(30),
      highAdvanceThreshold: z.number().min(500).max(200_000),
      enableVoiceReplies: z.boolean(),
    })
    .optional(),
});

// ==================== APP FACTORY ====================

export function createApp(store = erpStore) {
  const app = express();
  app.use(express.json({ limit: '8mb' }));

  // Basic security headers (iframe-friendly: no X-Frame-Options blocking AI Studio preview)
  app.use((_req, res, next) => {
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('Referrer-Policy', 'strict-origin-when-cross-origin');
    next();
  });

  app.use(attachAuth(() => store.get()));

  // ==================== AUTH ROUTES ====================

  app.get('/api/auth/status', (req: AuthenticatedRequest, res: Response) => {
    const db = store.get();
    res.json({
      authenticated: Boolean(req.authUser),
      ownerClaimed: db.security.ownerClaimed,
      envPasscodeConfigured: isEnvPasscodeConfigured(),
      user: req.authUser ? sanitizeUser(req.authUser) : null,
      ownerEmail: db.users.find((u) => u.role === 'owner')?.email ?? 'owner@saidurgapainting.in',
    });
  });

  // One-time first-run Owner password claim route (locks permanently once claimed or when ADMIN_PASSCODE env is set)
  app.post('/api/auth/claim-owner', (req: Request, res: Response) => {
    if (isEnvPasscodeConfigured()) {
      res.status(403).json({
        error: 'Owner passcode is managed by the server ADMIN_PASSCODE environment variable. Use Sign In.',
      });
      return;
    }
    const schema = z.object({
      name: z.string().trim().min(2).max(100).optional(),
      email: z.string().trim().email().max(140).optional(),
      password: z.string().min(6, 'Password must be at least 6 characters').max(120),
    });
    const parsed = schema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: parsed.error.issues[0]?.message ?? 'Invalid input' });
      return;
    }

    try {
      const result = store.mutate((db) => {
        if (db.security.ownerClaimed) {
          throw Object.assign(new Error('Owner account has already been claimed. Please sign in.'), { status: 409 });
        }
        const owner = db.users.find((u) => u.role === 'owner');
        if (!owner) {
          throw Object.assign(new Error('Owner record missing.'), { status: 500 });
        }
        const { hash, salt } = hashPassword(parsed.data.password);
        owner.passwordHash = hash;
        owner.passwordSalt = salt;
        if (parsed.data.name) owner.name = parsed.data.name;
        if (parsed.data.email) owner.email = parsed.data.email.toLowerCase();
        owner.updatedAt = nowISO();
        db.security.ownerClaimed = true;
        db.security.claimedAt = nowISO();

        store.appendAudit(db, {
          actorId: owner.id,
          actorName: owner.name,
          actorRole: owner.role,
          action: 'OWNER_ACCOUNT_CLAIMED',
          entityType: 'user',
          entityId: owner.id,
          summary: `Owner credentials configured for ${owner.email}`,
          source: 'system',
        });
        return owner;
      });

      const token = issueSessionToken(result);
      res.json({ token, user: sanitizeUser(result) });
    } catch (err: unknown) {
      const e = err as { status?: number; message?: string };
      res.status(e.status ?? 500).json({ error: e.message ?? 'Claim failed' });
    }
  });

  app.post('/api/auth/login', (req: Request, res: Response) => {
    const schema = z.object({
      email: z.string().trim().email().max(140),
      password: z.string().min(1).max(120),
    });
    const parsed = schema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: 'Valid email and password are required.' });
      return;
    }
    const db = store.get();
    const emailLower = parsed.data.email.toLowerCase();
    const user = db.users.find((u) => u.email.toLowerCase() === emailLower);
    if (!user || !user.active) {
      res.status(401).json({ error: 'Invalid email or password.' });
      return;
    }

    let valid = false;
    if (user.role === 'owner' && isEnvPasscodeConfigured()) {
      // Configured ADMIN_PASSCODE always overrides any claimed fallback hash
      valid = verifyEnvAdminPasscode(parsed.data.password);
    } else {
      valid = verifyPassword(parsed.data.password, user.passwordHash, user.passwordSalt);
    }

    if (!valid) {
      res.status(401).json({ error: 'Invalid email or password.' });
      return;
    }

    const token = issueSessionToken(user);
    store.mutate((d) => {
      store.appendAudit(d, {
        actorId: user.id,
        actorName: user.name,
        actorRole: user.role,
        action: 'USER_LOGIN',
        entityType: 'user',
        entityId: user.id,
        summary: `${user.name} (${user.role}) signed in`,
        source: 'system',
      });
    });

    res.json({ token, user: sanitizeUser(user) });
  });

  app.post('/api/auth/logout', requireAuth, (req: AuthenticatedRequest, res: Response) => {
    if (req.authToken) revokeSessionToken(req.authToken);
    res.json({ ok: true });
  });

  app.post('/api/auth/change-password', requireAuth, (req: AuthenticatedRequest, res: Response) => {
    const schema = z.object({
      currentPassword: z.string().min(1).max(120),
      newPassword: z.string().min(6).max(120),
    });
    const parsed = schema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: parsed.error.issues[0]?.message ?? 'Invalid input' });
      return;
    }
    const caller = req.authUser!;
    if (caller.role === 'owner' && isEnvPasscodeConfigured()) {
      res.status(400).json({
        error: 'Owner passcode is controlled by the ADMIN_PASSCODE secret on the server.',
      });
      return;
    }
    if (!verifyPassword(parsed.data.currentPassword, caller.passwordHash, caller.passwordSalt)) {
      res.status(401).json({ error: 'Current password is incorrect.' });
      return;
    }
    store.mutate((db) => {
      const u = db.users.find((x) => x.id === caller.id);
      if (!u) return;
      const { hash, salt } = hashPassword(parsed.data.newPassword);
      u.passwordHash = hash;
      u.passwordSalt = salt;
      u.updatedAt = nowISO();
      store.appendAudit(db, {
        actorId: u.id,
        actorName: u.name,
        actorRole: u.role,
        action: 'PASSWORD_CHANGED',
        entityType: 'user',
        entityId: u.id,
        summary: `${u.name} updated account password`,
        source: 'ui',
      });
    });
    res.json({ ok: true });
  });

  // ==================== ERP STATE & DASHBOARD ====================

  app.get('/api/erp/state', (req: AuthenticatedRequest, res: Response) => {
    const db = store.get();
    const locked = db.security.ownerClaimed || isEnvPasscodeConfigured();
    if (locked && !req.authUser) {
      // Once Owner has claimed password (or env passcode is configured), reads require authentication
      const minimal: ERPStatePayload = {
        auth: {
          authenticated: false,
          ownerClaimed: db.security.ownerClaimed,
          envPasscodeConfigured: isEnvPasscodeConfigured(),
          user: null,
          requiresLoginForRead: true,
        },
        company: db.company,
        users: [],
        sites: [],
        workers: [],
        workerAssignments: [],
        attendance: [],
        workerTransactions: [],
        expenses: [],
        workEntries: [],
        bills: [],
        clientPayments: [],
        monthlyClosings: [],
        auditLogs: [],
        aiCommandLogs: [],
        serverTimeIST: getNowISTLabel(),
        todayIST: getTodayIST(),
      };
      res.json(minimal);
      return;
    }

    const scoped = scopeDatabaseForUser(db, req.authUser ?? null);
    const payload: ERPStatePayload = {
      auth: {
        authenticated: Boolean(req.authUser),
        ownerClaimed: db.security.ownerClaimed,
        envPasscodeConfigured: isEnvPasscodeConfigured(),
        user: req.authUser ? sanitizeUser(req.authUser) : null,
        requiresLoginForRead: false,
      },
      company: db.company,
      ...scoped,
      serverTimeIST: getNowISTLabel(),
      todayIST: getTodayIST(),
    };
    res.json(payload);
  });

  // ==================== SITES ====================

  app.post('/api/erp/sites', requirePermission('manage_sites'), (req: AuthenticatedRequest, res: Response) => {
    const parsed = SiteInputSchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: parsed.error.issues[0]?.message ?? 'Invalid site data' });
      return;
    }
    const actor = req.authUser!;
    const site = store.mutate((db) => {
      const now = nowISO();
      const created: Site = {
        id: newId('site'),
        companyId: COMPANY_ID,
        ...parsed.data,
        createdAt: now,
        updatedAt: now,
        createdBy: actor.id,
      };
      db.sites.push(created);
      store.appendAudit(db, {
        siteId: created.id,
        actorId: actor.id,
        actorName: actor.name,
        actorRole: actor.role,
        action: 'SITE_CREATED',
        entityType: 'site',
        entityId: created.id,
        summary: `Created site ${created.name} (${created.location})`,
        newValue: created,
      });
      return created;
    });
    res.status(201).json(site);
  });

  app.put('/api/erp/sites/:id', requirePermission('manage_sites'), (req: AuthenticatedRequest, res: Response) => {
    const parsed = SiteInputSchema.partial().safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: parsed.error.issues[0]?.message ?? 'Invalid site update' });
      return;
    }
    const actor = req.authUser!;
    try {
      const updated = store.mutate((db) => {
        const site = db.sites.find((s) => s.id === req.params.id);
        if (!site) throw Object.assign(new Error('Site not found'), { status: 404 });
        const oldSnap = { ...site };
        Object.assign(site, parsed.data, { updatedAt: nowISO() });
        store.appendAudit(db, {
          siteId: site.id,
          actorId: actor.id,
          actorName: actor.name,
          actorRole: actor.role,
          action: 'SITE_UPDATED',
          entityType: 'site',
          entityId: site.id,
          summary: `Updated site ${site.name}`,
          oldValue: oldSnap,
          newValue: site,
        });
        return site;
      });
      res.json(updated);
    } catch (err: unknown) {
      const e = err as { status?: number; message?: string };
      res.status(e.status ?? 500).json({ error: e.message ?? 'Update failed' });
    }
  });

  app.delete('/api/erp/sites/:id', requirePermission('delete_records'), (req: AuthenticatedRequest, res: Response) => {
    const actor = req.authUser!;
    try {
      store.mutate((db) => {
        const idx = db.sites.findIndex((s) => s.id === req.params.id);
        if (idx === -1) throw Object.assign(new Error('Site not found'), { status: 404 });
        const [removed] = db.sites.splice(idx, 1);
        const removedWorkerIds = new Set(
          db.workers.filter((w) => w.assignedSiteId === removed.id).map((w) => w.id)
        );
        db.workers = db.workers.filter((w) => w.assignedSiteId !== removed.id);
        db.workerAssignments = db.workerAssignments.filter(
          (a) => a.siteId !== removed.id && !removedWorkerIds.has(a.workerId)
        );
        db.attendance = db.attendance.filter((a) => a.siteId !== removed.id);
        db.workerTransactions = db.workerTransactions.filter((t) => t.siteId !== removed.id);
        db.expenses = db.expenses.filter((e) => e.siteId !== removed.id);
        db.workEntries = db.workEntries.filter((w) => w.siteId !== removed.id);
        const removedBillIds = new Set(db.bills.filter((b) => b.siteId === removed.id).map((b) => b.id));
        db.bills = db.bills.filter((b) => b.siteId !== removed.id);
        db.clientPayments = db.clientPayments.filter(
          (p) => p.siteId !== removed.id && !removedBillIds.has(p.billId)
        );
        for (const u of db.users) {
          if (u.assignedSiteIds.includes(removed.id)) {
            u.assignedSiteIds = u.assignedSiteIds.filter((sid) => sid !== removed.id);
          }
        }
        store.appendAudit(db, {
          actorId: actor.id,
          actorName: actor.name,
          actorRole: actor.role,
          action: 'SITE_DELETED',
          entityType: 'site',
          entityId: removed.id,
          summary: `Deleted project/site ${removed.name}`,
          oldValue: removed,
        });
      });
      res.json({ ok: true });
    } catch (err: unknown) {
      const e = err as { status?: number; message?: string };
      res.status(e.status ?? 500).json({ error: e.message ?? 'Delete failed' });
    }
  });

  // ==================== WORKERS ====================

  app.post('/api/erp/workers', requirePermission('manage_workers'), (req: AuthenticatedRequest, res: Response) => {
    const parsed = WorkerInputSchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: parsed.error.issues[0]?.message ?? 'Invalid worker data' });
      return;
    }
    const actor = req.authUser!;
    try {
      const worker = store.mutate((db) => {
        const site = db.sites.find((s) => s.id === parsed.data.assignedSiteId);
        if (!site) throw Object.assign(new Error('Assigned site does not exist'), { status: 400 });
        const now = nowISO();
        const created: Worker = {
          id: newId('wrk'),
          companyId: COMPANY_ID,
          workerCode: store.nextWorkerCode(db),
          ...parsed.data,
          createdAt: now,
          updatedAt: now,
          createdBy: actor.id,
        };
        db.workers.push(created);
        db.workerAssignments.push({
          id: newId('asg'),
          companyId: COMPANY_ID,
          workerId: created.id,
          siteId: site.id,
          startDate: created.joiningDate,
          dailyWageAtAssignment: created.dailyWage,
          reason: 'Initial assignment',
          createdAt: now,
          updatedAt: now,
          createdBy: actor.id,
        });
        store.appendAudit(db, {
          siteId: site.id,
          actorId: actor.id,
          actorName: actor.name,
          actorRole: actor.role,
          action: 'WORKER_CREATED',
          entityType: 'worker',
          entityId: created.id,
          summary: `Added worker ${created.fullName} (${created.workerCode}) at ${site.name} · ₹${created.dailyWage}/day`,
          newValue: created,
        });
        return created;
      });
      res.status(201).json(worker);
    } catch (err: unknown) {
      const e = err as { status?: number; message?: string };
      res.status(e.status ?? 500).json({ error: e.message ?? 'Create failed' });
    }
  });

  app.put('/api/erp/workers/:id', requirePermission('manage_workers'), (req: AuthenticatedRequest, res: Response) => {
    const parsed = WorkerInputSchema.partial().safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: parsed.error.issues[0]?.message ?? 'Invalid worker update' });
      return;
    }
    const actor = req.authUser!;
    try {
      const updated = store.mutate((db) => {
        const w = db.workers.find((x) => x.id === req.params.id);
        if (!w) throw Object.assign(new Error('Worker not found'), { status: 404 });
        if (parsed.data.assignedSiteId) {
          const siteExists = db.sites.some((s) => s.id === parsed.data.assignedSiteId);
          if (!siteExists) throw Object.assign(new Error('Assigned site not found'), { status: 400 });
        }
        const oldSnap = { ...w };
        Object.assign(w, parsed.data, { updatedAt: nowISO() });
        store.appendAudit(db, {
          siteId: w.assignedSiteId,
          actorId: actor.id,
          actorName: actor.name,
          actorRole: actor.role,
          action: 'WORKER_UPDATED',
          entityType: 'worker',
          entityId: w.id,
          summary: `Updated worker ${w.fullName} (${w.workerCode})`,
          oldValue: oldSnap,
          newValue: w,
        });
        return w;
      });
      res.json(updated);
    } catch (err: unknown) {
      const e = err as { status?: number; message?: string };
      res.status(e.status ?? 500).json({ error: e.message ?? 'Update failed' });
    }
  });

  app.delete('/api/erp/workers/:id', requirePermission('delete_records'), (req: AuthenticatedRequest, res: Response) => {
    const actor = req.authUser!;
    try {
      store.mutate((db) => {
        const idx = db.workers.findIndex((w) => w.id === req.params.id);
        if (idx === -1) throw Object.assign(new Error('Worker not found'), { status: 404 });
        const [removed] = db.workers.splice(idx, 1);
        const removedTxIds = new Set(
          db.workerTransactions.filter((t) => t.workerId === removed.id).map((t) => t.id)
        );
        db.workerAssignments = db.workerAssignments.filter((a) => a.workerId !== removed.id);
        db.attendance = db.attendance.filter((a) => a.workerId !== removed.id);
        db.workerTransactions = db.workerTransactions.filter((t) => t.workerId !== removed.id);
        db.expenses = db.expenses.filter(
          (e) => !e.linkedTransactionId || !removedTxIds.has(e.linkedTransactionId)
        );
        for (const entry of db.workEntries) {
          if (entry.workerIds.includes(removed.id)) {
            entry.workerIds = entry.workerIds.filter((wid) => wid !== removed.id);
          }
        }
        store.appendAudit(db, {
          siteId: removed.assignedSiteId,
          actorId: actor.id,
          actorName: actor.name,
          actorRole: actor.role,
          action: 'WORKER_DELETED',
          entityType: 'worker',
          entityId: removed.id,
          summary: `Deleted worker ${removed.fullName} (${removed.workerCode})`,
          oldValue: removed,
        });
      });
      res.json({ ok: true });
    } catch (err: unknown) {
      const e = err as { status?: number; message?: string };
      res.status(e.status ?? 500).json({ error: e.message ?? 'Delete failed' });
    }
  });

  app.post('/api/erp/workers/:id/transfer', requirePermission('manage_workers'), (req: AuthenticatedRequest, res: Response) => {
    const parsed = TransferWorkerSchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: parsed.error.issues[0]?.message ?? 'Invalid transfer request' });
      return;
    }
    const actor = req.authUser!;
    try {
      const updated = store.mutate((db) => {
        const w = db.workers.find((x) => x.id === req.params.id);
        if (!w) throw Object.assign(new Error('Worker not found'), { status: 404 });
        const toSite = db.sites.find((s) => s.id === parsed.data.toSiteId);
        if (!toSite) throw Object.assign(new Error('Destination site not found'), { status: 400 });
        const fromSite = db.sites.find((s) => s.id === w.assignedSiteId);
        if (w.assignedSiteId === toSite.id) {
          throw Object.assign(new Error('Worker is already assigned to this site'), { status: 400 });
        }
        const now = nowISO();
        const prevWage = w.dailyWage;
        const prevSiteId = w.assignedSiteId;
        // Close active assignment
        const openAsg = [...db.workerAssignments]
          .reverse()
          .find((a) => a.workerId === w.id && !a.endDate);
        if (openAsg) {
          openAsg.endDate = parsed.data.effectiveDate;
          openAsg.updatedAt = now;
        }
        const newWage = parsed.data.newDailyWage ?? w.dailyWage;
        w.assignedSiteId = toSite.id;
        w.dailyWage = newWage;
        w.updatedAt = now;

        db.workerAssignments.push({
          id: newId('asg'),
          companyId: COMPANY_ID,
          workerId: w.id,
          fromSiteId: prevSiteId,
          siteId: toSite.id,
          startDate: parsed.data.effectiveDate,
          dailyWageAtAssignment: newWage,
          reason: parsed.data.reason,
          createdAt: now,
          updatedAt: now,
          createdBy: actor.id,
        });

        store.appendAudit(db, {
          siteId: toSite.id,
          actorId: actor.id,
          actorName: actor.name,
          actorRole: actor.role,
          action: 'WORKER_TRANSFERRED',
          entityType: 'worker',
          entityId: w.id,
          summary: `Transferred ${w.fullName} from ${fromSite?.name ?? prevSiteId} to ${toSite.name} (wage ₹${prevWage} → ₹${newWage})`,
          oldValue: { siteId: prevSiteId, dailyWage: prevWage },
          newValue: { siteId: toSite.id, dailyWage: newWage, effectiveDate: parsed.data.effectiveDate },
        });
        return w;
      });
      res.json(updated);
    } catch (err: unknown) {
      const e = err as { status?: number; message?: string };
      res.status(e.status ?? 500).json({ error: e.message ?? 'Transfer failed' });
    }
  });

  // ==================== ATTENDANCE (UNIQUE KEY + AUDIT OLD/NEW) ====================

  function upsertAttendanceRecord(
    db: ReturnType<typeof store.get>,
    params: {
      workerId: string;
      siteId: string;
      date: string;
      status: 'P' | 'H' | 'A';
      remarks?: string;
      allowCorrection: boolean;
      actor: NonNullable<AuthenticatedRequest['authUser']>;
      source: 'ui' | 'jarvis_ai' | 'offline_sync';
    }
  ): { record: AttendanceRecord; updated: boolean } {
    const worker = db.workers.find((w) => w.id === params.workerId);
    if (!worker) throw Object.assign(new Error('Worker not found'), { status: 404 });
    const site = db.sites.find((s) => s.id === params.siteId);
    if (!site) throw Object.assign(new Error('Site not found'), { status: 404 });
    if (!canAccessSite(params.actor, site.id)) {
      throw Object.assign(new Error('You do not have access to this site'), { status: 403 });
    }

    const uniqueKey = makeAttendanceKey(worker.id, site.id, params.date);
    const existing = db.attendance.find((a) => a.uniqueKey === uniqueKey);
    const now = nowISO();

    if (existing) {
      if (!params.allowCorrection) {
        throw Object.assign(
          new Error(`Duplicate attendance blocked for ${worker.fullName} at ${site.name} on ${params.date}. Use correction mode.`),
          { status: 409, code: 'DUPLICATE_ATTENDANCE' }
        );
      }
      const oldValue = {
        status: existing.status,
        dayValue: existing.dayValue,
        remarks: existing.remarks,
      };
      existing.status = params.status;
      existing.dayValue = getAttendanceDayValue(params.status);
      existing.remarks = params.remarks ?? existing.remarks;
      existing.markedByName = params.actor.name;
      existing.updatedAt = now;

      store.appendAudit(db, {
        siteId: site.id,
        actorId: params.actor.id,
        actorName: params.actor.name,
        actorRole: params.actor.role,
        action: 'ATTENDANCE_CORRECTED',
        entityType: 'attendance',
        entityId: existing.id,
        summary: `Updated attendance for ${worker.fullName} (${params.date}, ${site.name}): ${oldValue.status} → ${params.status}`,
        oldValue,
        newValue: { status: existing.status, dayValue: existing.dayValue, remarks: existing.remarks },
        source: params.source,
      });
      return { record: existing, updated: true };
    }

    const created: AttendanceRecord = {
      id: newId('att'),
      companyId: COMPANY_ID,
      uniqueKey,
      workerId: worker.id,
      siteId: site.id,
      date: params.date,
      status: params.status,
      dayValue: getAttendanceDayValue(params.status),
      dailyWageSnapshot: worker.dailyWage,
      remarks: params.remarks || undefined,
      markedByName: params.actor.name,
      createdAt: now,
      updatedAt: now,
      createdBy: params.actor.id,
    };
    db.attendance.push(created);

    store.appendAudit(db, {
      siteId: site.id,
      actorId: params.actor.id,
      actorName: params.actor.name,
      actorRole: params.actor.role,
      action: 'ATTENDANCE_MARKED',
      entityType: 'attendance',
      entityId: created.id,
      summary: `Marked ${worker.fullName} as ${params.status} at ${site.name} on ${params.date}`,
      newValue: { status: created.status, dayValue: created.dayValue, wageSnapshot: created.dailyWageSnapshot },
      source: params.source,
    });
    return { record: created, updated: false };
  }

  app.post('/api/erp/attendance', requirePermission('mark_attendance'), (req: AuthenticatedRequest, res: Response) => {
    const parsed = AttendanceMarkSchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: parsed.error.issues[0]?.message ?? 'Invalid attendance payload' });
      return;
    }
    try {
      const result = store.mutate((db) =>
        upsertAttendanceRecord(db, {
          ...parsed.data,
          actor: req.authUser!,
          source: 'ui',
        })
      );
      res.status(result.updated ? 200 : 201).json(result.record);
    } catch (err: unknown) {
      const e = err as { status?: number; code?: string; message?: string };
      res.status(e.status ?? 500).json({ error: e.message ?? 'Attendance error', code: e.code });
    }
  });

  app.delete('/api/erp/attendance/:id', requirePermission('delete_records'), (req: AuthenticatedRequest, res: Response) => {
    const actor = req.authUser!;
    try {
      store.mutate((db) => {
        const idx = db.attendance.findIndex((a) => a.id === req.params.id);
        if (idx === -1) throw Object.assign(new Error('Attendance record not found'), { status: 404 });
        const [removed] = db.attendance.splice(idx, 1);
        const worker = db.workers.find((w) => w.id === removed.workerId);
        store.appendAudit(db, {
          siteId: removed.siteId,
          actorId: actor.id,
          actorName: actor.name,
          actorRole: actor.role,
          action: 'ATTENDANCE_DELETED',
          entityType: 'attendance',
          entityId: removed.id,
          summary: `Deleted attendance (${removed.status}) for ${worker?.fullName ?? removed.workerId} on ${removed.date}`,
          oldValue: removed,
        });
      });
      res.json({ ok: true });
    } catch (err: unknown) {
      const e = err as { status?: number; message?: string };
      res.status(e.status ?? 500).json({ error: e.message ?? 'Delete failed' });
    }
  });

  app.post('/api/erp/attendance/bulk', requirePermission('mark_attendance'), (req: AuthenticatedRequest, res: Response) => {
    const parsed = BulkAttendanceSchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: parsed.error.issues[0]?.message ?? 'Invalid bulk payload' });
      return;
    }
    const actor = req.authUser!;
    if (!canAccessSite(actor, parsed.data.siteId)) {
      res.status(403).json({ error: 'You do not have access to this site.' });
      return;
    }
    try {
      const records = store.mutate((db) =>
        parsed.data.entries.map((entry) =>
          upsertAttendanceRecord(db, {
            workerId: entry.workerId,
            siteId: parsed.data.siteId,
            date: parsed.data.date,
            status: entry.status,
            remarks: entry.remarks,
            allowCorrection: parsed.data.allowCorrection,
            actor,
            source: 'ui',
          }).record
        )
      );
      res.json({ count: records.length, records });
    } catch (err: unknown) {
      const e = err as { status?: number; message?: string };
      res.status(e.status ?? 500).json({ error: e.message ?? 'Bulk attendance failed' });
    }
  });

  app.post('/api/erp/attendance/sync-offline', requirePermission('mark_attendance'), (req: AuthenticatedRequest, res: Response) => {
    const parsed = OfflineSyncSchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: 'Invalid offline draft batch.' });
      return;
    }
    const actor = req.authUser!;
    const synced: string[] = [];
    const conflicts: Array<{
      draftId: string;
      workerName: string;
      date: string;
      serverStatus: string;
      draftStatus: string;
      serverUpdatedAt: string;
    }> = [];

    store.mutate((db) => {
      for (const draft of parsed.data.drafts) {
        if (!canAccessSite(actor, draft.siteId)) continue;
        const key = makeAttendanceKey(draft.workerId, draft.siteId, draft.date);
        const existing = db.attendance.find((a) => a.uniqueKey === key);
        if (
          existing &&
          !draft.forceOverwrite &&
          existing.status !== draft.status &&
          (!draft.expectedUpdatedAt || existing.updatedAt !== draft.expectedUpdatedAt)
        ) {
          const w = db.workers.find((x) => x.id === draft.workerId);
          conflicts.push({
            draftId: draft.id,
            workerName: w?.fullName ?? draft.workerId,
            date: draft.date,
            serverStatus: existing.status,
            draftStatus: draft.status,
            serverUpdatedAt: existing.updatedAt,
          });
          continue;
        }
        upsertAttendanceRecord(db, {
          workerId: draft.workerId,
          siteId: draft.siteId,
          date: draft.date,
          status: draft.status,
          remarks: draft.remarks ?? 'Synced from offline draft',
          allowCorrection: true,
          actor,
          source: 'offline_sync',
        });
        synced.push(draft.id);
      }
    });

    res.json({ synced, conflicts });
  });

  // ==================== WORKER TRANSACTIONS (ADVANCES, PAYMENTS, EXTRA, DEDUCTIONS) ====================

  function recordWorkerTransaction(
    db: ReturnType<typeof store.get>,
    params: {
      workerId: string;
      siteId?: string;
      type: WorkerTransaction['type'];
      amount: number;
      date: string;
      paymentMode: WorkerTransaction['paymentMode'];
      reference?: string;
      remarks?: string;
      idempotencyKey?: string;
      alsoLogExpense?: boolean;
      actor: NonNullable<AuthenticatedRequest['authUser']>;
      source: 'ui' | 'jarvis_ai';
    }
  ): WorkerTransaction {
    if (params.idempotencyKey) {
      const dup = db.workerTransactions.find((t) => t.idempotencyKey === params.idempotencyKey);
      if (dup) {
        throw Object.assign(new Error('Duplicate transaction blocked by idempotency check.'), {
          status: 409,
          code: 'DUPLICATE_TRANSACTION',
        });
      }
    }
    const worker = db.workers.find((w) => w.id === params.workerId);
    if (!worker) throw Object.assign(new Error('Worker not found'), { status: 404 });
    const siteId = params.siteId || worker.assignedSiteId;
    const site = db.sites.find((s) => s.id === siteId);
    if (!site) throw Object.assign(new Error('Site not found'), { status: 404 });
    if (!canAccessSite(params.actor, site.id)) {
      throw Object.assign(new Error('You do not have access to this site'), { status: 403 });
    }
    if (params.type !== 'adjustment' && params.amount <= 0) {
      throw Object.assign(new Error('Amount must be greater than zero'), { status: 400 });
    }

    const now = nowISO();
    const tx: WorkerTransaction = {
      id: newId('tx'),
      companyId: COMPANY_ID,
      workerId: worker.id,
      siteId: site.id,
      type: params.type,
      amount: Math.round(params.amount * 100) / 100,
      date: params.date,
      paymentMode: params.paymentMode,
      reference: params.reference || undefined,
      remarks: params.remarks || undefined,
      idempotencyKey: params.idempotencyKey || undefined,
      receiptNo: store.nextReceiptNo(db),
      createdAt: now,
      updatedAt: now,
      createdBy: params.actor.id,
    };

    // If user explicitly requests showing advance inside site expense ledger too, link it so P&L NEVER double-counts!
    if (params.alsoLogExpense && params.type === 'advance') {
      const exp: ExpenseRecord = {
        id: newId('exp'),
        companyId: COMPANY_ID,
        siteId: site.id,
        category: 'advance',
        amount: tx.amount,
        date: tx.date,
        paymentMode: tx.paymentMode,
        vendorOrPayee: worker.fullName,
        description: `Linked worker advance · ${worker.fullName} (${tx.receiptNo})`,
        reference: tx.reference,
        linkedWorkerId: worker.id,
        linkedTransactionId: tx.id,
        createdAt: now,
        updatedAt: now,
        createdBy: params.actor.id,
      };
      tx.linkedExpenseId = exp.id;
      db.expenses.unshift(exp);
    }

    db.workerTransactions.unshift(tx);
    store.appendAudit(db, {
      siteId: site.id,
      actorId: params.actor.id,
      actorName: params.actor.name,
      actorRole: params.actor.role,
      action: `TX_${tx.type.toUpperCase()}_CREATED`,
      entityType: 'worker_transaction',
      entityId: tx.id,
      summary: `Recorded ${tx.type} of ${formatINR(tx.amount)} for ${worker.fullName} via ${tx.paymentMode} (${tx.receiptNo})`,
      newValue: tx,
      source: params.source,
    });
    return tx;
  }

  app.post('/api/erp/transactions', requireAuth, (req: AuthenticatedRequest, res: Response) => {
    const parsed = WorkerTxSchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: parsed.error.issues[0]?.message ?? 'Invalid transaction' });
      return;
    }
    const actor = req.authUser!;
    const neededPerm = parsed.data.type === 'advance' ? 'record_advance' : 'record_payment';
    if (!hasPermission(actor.role, neededPerm)) {
      res.status(403).json({ error: `Role '${actor.role}' cannot record ${parsed.data.type}.` });
      return;
    }
    try {
      const tx = store.mutate((db) =>
        recordWorkerTransaction(db, {
          ...parsed.data,
          actor,
          source: 'ui',
        })
      );
      res.status(201).json(tx);
    } catch (err: unknown) {
      const e = err as { status?: number; code?: string; message?: string };
      res.status(e.status ?? 500).json({ error: e.message ?? 'Transaction failed', code: e.code });
    }
  });

  app.delete('/api/erp/transactions/:id', requirePermission('delete_records'), (req: AuthenticatedRequest, res: Response) => {
    const actor = req.authUser!;
    try {
      store.mutate((db) => {
        const idx = db.workerTransactions.findIndex((t) => t.id === req.params.id);
        if (idx === -1) throw Object.assign(new Error('Transaction not found'), { status: 404 });
        const [removed] = db.workerTransactions.splice(idx, 1);
        if (removed.linkedExpenseId) {
          db.expenses = db.expenses.filter((e) => e.id !== removed.linkedExpenseId);
        }
        const worker = db.workers.find((w) => w.id === removed.workerId);
        store.appendAudit(db, {
          siteId: removed.siteId,
          actorId: actor.id,
          actorName: actor.name,
          actorRole: actor.role,
          action: 'TX_DELETED',
          entityType: 'worker_transaction',
          entityId: removed.id,
          summary: `Deleted ${removed.type} of ${formatINR(removed.amount)} for ${worker?.fullName ?? removed.workerId} (${removed.receiptNo})`,
          oldValue: removed,
        });
      });
      res.json({ ok: true });
    } catch (err: unknown) {
      const e = err as { status?: number; message?: string };
      res.status(e.status ?? 500).json({ error: e.message ?? 'Delete failed' });
    }
  });

  // Monthly salary closing snapshot
  app.post('/api/erp/closings', requirePermission('close_month'), (req: AuthenticatedRequest, res: Response) => {
    const schema = z.object({
      month: z.string().regex(/^\d{4}-\d{2}$/),
      siteId: z.string().default('ALL'),
    });
    const parsed = schema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: 'Valid YYYY-MM month required.' });
      return;
    }
    const actor = req.authUser!;
    try {
      const closing = store.mutate((db) => {
        const dup = db.monthlyClosings.find(
          (c) => c.month === parsed.data.month && c.siteId === parsed.data.siteId
        );
        if (dup) throw Object.assign(new Error(`Month ${parsed.data.month} is already closed for this scope.`), { status: 409 });
        const workers = parsed.data.siteId === 'ALL'
          ? db.workers
          : db.workers.filter((w) => w.assignedSiteId === parsed.data.siteId);
        const khatas = workers.map((w) =>
          computeWorkerKhata({
            worker: w,
            sites: db.sites,
            attendance: db.attendance,
            transactions: db.workerTransactions,
            fromDate: `${parsed.data.month}-01`,
            toDate: `${parsed.data.month}-31`,
            siteFilterId: parsed.data.siteId,
          })
        );
        const now = nowISO();
        const rec = {
          id: newId('cls'),
          companyId: COMPANY_ID,
          month: parsed.data.month,
          siteId: parsed.data.siteId,
          closedByName: actor.name,
          totalEarned: addMoney(...khatas.map((k) => k.totalEarned)),
          totalAdvances: addMoney(...khatas.map((k) => k.totalAdvance)),
          totalPaid: addMoney(...khatas.map((k) => k.totalPaid)),
          totalBalanceCarried: addMoney(...khatas.map((k) => k.remainingBalance)),
          workerCount: khatas.filter((k) => k.totalAttendanceDays > 0 || k.totalAdvance > 0 || k.totalPaid > 0).length,
          createdAt: now,
          updatedAt: now,
          createdBy: actor.id,
        };
        db.monthlyClosings.unshift(rec);
        store.appendAudit(db, {
          siteId: parsed.data.siteId === 'ALL' ? undefined : parsed.data.siteId,
          actorId: actor.id,
          actorName: actor.name,
          actorRole: actor.role,
          action: 'MONTH_CLOSED',
          entityType: 'monthly_closing',
          entityId: rec.id,
          summary: `Closed payroll for ${rec.month} · Earned ${formatINR(rec.totalEarned)}, Carried ${formatINR(rec.totalBalanceCarried)}`,
          newValue: rec,
        });
        return rec;
      });
      res.status(201).json(closing);
    } catch (err: unknown) {
      const e = err as { status?: number; message?: string };
      res.status(e.status ?? 500).json({ error: e.message ?? 'Closing failed' });
    }
  });

  // ==================== EXPENSES ====================

  app.post('/api/erp/expenses', requirePermission('manage_expenses'), (req: AuthenticatedRequest, res: Response) => {
    const parsed = ExpenseInputSchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: parsed.error.issues[0]?.message ?? 'Invalid expense' });
      return;
    }
    const actor = req.authUser!;
    if (!canAccessSite(actor, parsed.data.siteId)) {
      res.status(403).json({ error: 'You do not have access to this site.' });
      return;
    }
    try {
      const exp = store.mutate((db) => {
        const site = db.sites.find((s) => s.id === parsed.data.siteId);
        if (!site) throw Object.assign(new Error('Site not found'), { status: 404 });
        const now = nowISO();
        let linkedTxId: string | undefined;

        // If expense category is 'advance' and linkedWorkerId provided, create linked worker transaction
        // so the advance is recorded properly in worker khata AND excluded from double-counting in operational P&L!
        if (parsed.data.category === 'advance' && parsed.data.linkedWorkerId) {
          const worker = db.workers.find((w) => w.id === parsed.data.linkedWorkerId);
          if (!worker) throw Object.assign(new Error('Linked worker not found'), { status: 400 });
          const tx: WorkerTransaction = {
            id: newId('tx'),
            companyId: COMPANY_ID,
            workerId: worker.id,
            siteId: site.id,
            type: 'advance',
            amount: Math.round(parsed.data.amount * 100) / 100,
            date: parsed.data.date,
            paymentMode: parsed.data.paymentMode,
            reference: parsed.data.reference || undefined,
            remarks: parsed.data.description,
            receiptNo: store.nextReceiptNo(db),
            createdAt: now,
            updatedAt: now,
            createdBy: actor.id,
          };
          linkedTxId = tx.id;
          db.workerTransactions.unshift(tx);
        }

        const created: ExpenseRecord = {
          id: newId('exp'),
          companyId: COMPANY_ID,
          ...parsed.data,
          amount: Math.round(parsed.data.amount * 100) / 100,
          linkedTransactionId: linkedTxId,
          createdAt: now,
          updatedAt: now,
          createdBy: actor.id,
        };
        if (linkedTxId) {
          const linkedTx = db.workerTransactions.find((t) => t.id === linkedTxId);
          if (linkedTx) linkedTx.linkedExpenseId = created.id;
        }
        db.expenses.unshift(created);
        store.appendAudit(db, {
          siteId: site.id,
          actorId: actor.id,
          actorName: actor.name,
          actorRole: actor.role,
          action: 'EXPENSE_CREATED',
          entityType: 'expense',
          entityId: created.id,
          summary: `Logged ${created.category} expense of ${formatINR(created.amount)} at ${site.name}`,
          newValue: { ...created, billPhotoDataUrl: created.billPhotoDataUrl ? '[attached]' : undefined },
        });
        return created;
      });
      res.status(201).json(exp);
    } catch (err: unknown) {
      const e = err as { status?: number; message?: string };
      res.status(e.status ?? 500).json({ error: e.message ?? 'Expense failed' });
    }
  });

  app.put('/api/erp/expenses/:id', requirePermission('manage_expenses'), (req: AuthenticatedRequest, res: Response) => {
    const parsed = ExpenseInputSchema.partial().safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: parsed.error.issues[0]?.message ?? 'Invalid expense update' });
      return;
    }
    const actor = req.authUser!;
    try {
      const updated = store.mutate((db) => {
        const exp = db.expenses.find((e) => e.id === req.params.id);
        if (!exp) throw Object.assign(new Error('Expense not found'), { status: 404 });
        if (!canAccessSite(actor, exp.siteId)) throw Object.assign(new Error('Forbidden site'), { status: 403 });
        const oldSnap = { ...exp, billPhotoDataUrl: undefined };
        Object.assign(exp, parsed.data, { updatedAt: nowISO() });
        if (exp.linkedTransactionId && parsed.data.amount !== undefined) {
          const tx = db.workerTransactions.find((t) => t.id === exp.linkedTransactionId);
          if (tx) {
            tx.amount = Math.round(parsed.data.amount * 100) / 100;
            tx.updatedAt = nowISO();
          }
        }
        store.appendAudit(db, {
          siteId: exp.siteId,
          actorId: actor.id,
          actorName: actor.name,
          actorRole: actor.role,
          action: 'EXPENSE_UPDATED',
          entityType: 'expense',
          entityId: exp.id,
          summary: `Updated expense ${exp.description} (${formatINR(exp.amount)})`,
          oldValue: oldSnap,
          newValue: { ...exp, billPhotoDataUrl: undefined },
        });
        return exp;
      });
      res.json(updated);
    } catch (err: unknown) {
      const e = err as { status?: number; message?: string };
      res.status(e.status ?? 500).json({ error: e.message ?? 'Expense update failed' });
    }
  });

  app.delete('/api/erp/expenses/:id', requirePermission('delete_records'), (req: AuthenticatedRequest, res: Response) => {
    const actor = req.authUser!;
    try {
      store.mutate((db) => {
        const idx = db.expenses.findIndex((e) => e.id === req.params.id);
        if (idx === -1) throw Object.assign(new Error('Expense not found'), { status: 404 });
        const [removed] = db.expenses.splice(idx, 1);
        if (removed.linkedTransactionId) {
          db.workerTransactions = db.workerTransactions.filter((t) => t.id !== removed.linkedTransactionId);
        }
        store.appendAudit(db, {
          siteId: removed.siteId,
          actorId: actor.id,
          actorName: actor.name,
          actorRole: actor.role,
          action: 'EXPENSE_DELETED',
          entityType: 'expense',
          entityId: removed.id,
          summary: `Deleted expense ${removed.description} (${formatINR(removed.amount)})`,
          oldValue: { ...removed, billPhotoDataUrl: undefined },
        });
      });
      res.json({ ok: true });
    } catch (err: unknown) {
      const e = err as { status?: number; message?: string };
      res.status(e.status ?? 500).json({ error: e.message ?? 'Delete failed' });
    }
  });

  // ==================== PAINTING WORK ENTRIES ====================

  app.post('/api/erp/work', requirePermission('manage_work'), (req: AuthenticatedRequest, res: Response) => {
    const parsed = WorkEntryInputSchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: parsed.error.issues[0]?.message ?? 'Invalid work entry' });
      return;
    }
    const actor = req.authUser!;
    if (!canAccessSite(actor, parsed.data.siteId)) {
      res.status(403).json({ error: 'Forbidden site.' });
      return;
    }
    const entry = store.mutate((db) => {
      const now = nowISO();
      const totalAmount = mulMoney(parsed.data.sqft, parsed.data.ratePerSqft);
      const created: WorkEntry = {
        id: newId('wk'),
        companyId: COMPANY_ID,
        ...parsed.data,
        completionDate: parsed.data.completionDate || undefined,
        totalAmount,
        createdAt: now,
        updatedAt: now,
        createdBy: actor.id,
      };
      db.workEntries.unshift(created);
      store.appendAudit(db, {
        siteId: created.siteId,
        actorId: actor.id,
        actorName: actor.name,
        actorRole: actor.role,
        action: 'WORK_ENTRY_CREATED',
        entityType: 'work_entry',
        entityId: created.id,
        summary: `Logged ${created.sqft} sq.ft ${created.category} · Flat ${created.flatNumber} (${formatINR(created.totalAmount)})`,
        newValue: created,
      });
      return created;
    });
    res.status(201).json(entry);
  });

  app.put('/api/erp/work/:id', requirePermission('manage_work'), (req: AuthenticatedRequest, res: Response) => {
    const parsed = WorkEntryInputSchema.partial().safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: parsed.error.issues[0]?.message ?? 'Invalid work update' });
      return;
    }
    const actor = req.authUser!;
    try {
      const updated = store.mutate((db) => {
        const entry = db.workEntries.find((w) => w.id === req.params.id);
        if (!entry) throw Object.assign(new Error('Work entry not found'), { status: 404 });
        if (!canAccessSite(actor, entry.siteId)) throw Object.assign(new Error('Forbidden site'), { status: 403 });
        const oldSnap = { ...entry };
        Object.assign(entry, parsed.data, { updatedAt: nowISO() });
        entry.totalAmount = mulMoney(entry.sqft, entry.ratePerSqft);
        if (entry.status === 'completed' && !entry.completionDate) {
          entry.completionDate = getTodayIST();
        }
        store.appendAudit(db, {
          siteId: entry.siteId,
          actorId: actor.id,
          actorName: actor.name,
          actorRole: actor.role,
          action: 'WORK_ENTRY_UPDATED',
          entityType: 'work_entry',
          entityId: entry.id,
          summary: `Updated Flat ${entry.flatNumber} ${entry.category} (${entry.status}, ${formatINR(entry.totalAmount)})`,
          oldValue: oldSnap,
          newValue: entry,
        });
        return entry;
      });
      res.json(updated);
    } catch (err: unknown) {
      const e = err as { status?: number; message?: string };
      res.status(e.status ?? 500).json({ error: e.message ?? 'Update failed' });
    }
  });

  app.delete('/api/erp/work/:id', requirePermission('delete_records'), (req: AuthenticatedRequest, res: Response) => {
    const actor = req.authUser!;
    try {
      store.mutate((db) => {
        const idx = db.workEntries.findIndex((w) => w.id === req.params.id);
        if (idx === -1) throw Object.assign(new Error('Work entry not found'), { status: 404 });
        const [removed] = db.workEntries.splice(idx, 1);
        store.appendAudit(db, {
          siteId: removed.siteId,
          actorId: actor.id,
          actorName: actor.name,
          actorRole: actor.role,
          action: 'WORK_ENTRY_DELETED',
          entityType: 'work_entry',
          entityId: removed.id,
          summary: `Deleted Flat ${removed.flatNumber} ${removed.category}`,
          oldValue: removed,
        });
      });
      res.json({ ok: true });
    } catch (err: unknown) {
      const e = err as { status?: number; message?: string };
      res.status(e.status ?? 500).json({ error: e.message ?? 'Delete failed' });
    }
  });

  // ==================== CLIENT BILLING & PAYMENTS ====================

  app.post('/api/erp/bills', requirePermission('manage_billing'), (req: AuthenticatedRequest, res: Response) => {
    const parsed = ClientBillInputSchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: parsed.error.issues[0]?.message ?? 'Invalid bill data' });
      return;
    }
    const actor = req.authUser!;
    try {
      const bill = store.mutate((db) => {
        if (db.bills.some((b) => b.billNumber.toLowerCase() === parsed.data.billNumber.toLowerCase())) {
          throw Object.assign(new Error(`Bill number ${parsed.data.billNumber} already exists.`), { status: 409 });
        }
        const calc = computeClientBillTotals({
          sqft: parsed.data.sqft,
          rate: parsed.data.rate,
          holdPercentage: parsed.data.holdPercentage,
          advanceReceived: parsed.data.advanceReceived,
          paymentReceived: parsed.data.paymentReceived,
          previousOutstanding: parsed.data.previousOutstanding,
          dueDate: parsed.data.dueDate,
        });
        const now = nowISO();
        const created: ClientBill = {
          id: newId('bill'),
          companyId: COMPANY_ID,
          ...parsed.data,
          ...calc,
          createdAt: now,
          updatedAt: now,
          createdBy: actor.id,
        };
        db.bills.unshift(created);
        store.appendAudit(db, {
          siteId: created.siteId,
          actorId: actor.id,
          actorName: actor.name,
          actorRole: actor.role,
          action: 'BILL_CREATED',
          entityType: 'bill',
          entityId: created.id,
          summary: `Created bill ${created.billNumber} for ${created.clientName} · Gross ${formatINR(created.grossAmount)}, Net Balance ${formatINR(created.finalBalance)}`,
          newValue: created,
        });
        return created;
      });
      res.status(201).json(bill);
    } catch (err: unknown) {
      const e = err as { status?: number; message?: string };
      res.status(e.status ?? 500).json({ error: e.message ?? 'Create bill failed' });
    }
  });

  app.post('/api/erp/bills/:id/payments', requirePermission('manage_billing'), (req: AuthenticatedRequest, res: Response) => {
    const parsed = ClientPaymentInputSchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: parsed.error.issues[0]?.message ?? 'Invalid payment' });
      return;
    }
    const actor = req.authUser!;
    try {
      const result = store.mutate((db) => {
        const bill = db.bills.find((b) => b.id === req.params.id);
        if (!bill) throw Object.assign(new Error('Bill not found'), { status: 404 });
        const now = nowISO();
        const payment: ClientPayment = {
          id: newId('cp'),
          companyId: COMPANY_ID,
          billId: bill.id,
          siteId: bill.siteId,
          amount: Math.round(parsed.data.amount * 100) / 100,
          date: parsed.data.date,
          paymentMode: parsed.data.paymentMode,
          reference: parsed.data.reference || undefined,
          remarks: parsed.data.remarks || undefined,
          createdAt: now,
          updatedAt: now,
          createdBy: actor.id,
        };
        db.clientPayments.unshift(payment);
        const oldBal = bill.finalBalance;
        bill.paymentReceived = addMoney(bill.paymentReceived, payment.amount);
        const recalc = computeClientBillTotals({
          sqft: bill.sqft,
          rate: bill.rate,
          holdPercentage: bill.holdPercentage,
          advanceReceived: bill.advanceReceived,
          paymentReceived: bill.paymentReceived,
          previousOutstanding: bill.previousOutstanding,
          dueDate: bill.dueDate,
        });
        bill.finalBalance = recalc.finalBalance;
        bill.status = recalc.status;
        bill.updatedAt = now;

        store.appendAudit(db, {
          siteId: bill.siteId,
          actorId: actor.id,
          actorName: actor.name,
          actorRole: actor.role,
          action: 'BILL_PAYMENT_RECORDED',
          entityType: 'client_payment',
          entityId: payment.id,
          summary: `Received ${formatINR(payment.amount)} against ${bill.billNumber} (Balance ${formatINR(oldBal)} → ${formatINR(bill.finalBalance)})`,
          oldValue: { finalBalance: oldBal },
          newValue: { payment, finalBalance: bill.finalBalance, status: bill.status },
        });
        return { bill, payment };
      });
      res.status(201).json(result);
    } catch (err: unknown) {
      const e = err as { status?: number; message?: string };
      res.status(e.status ?? 500).json({ error: e.message ?? 'Payment failed' });
    }
  });

  app.put('/api/erp/bills/:id', requirePermission('manage_billing'), (req: AuthenticatedRequest, res: Response) => {
    const parsed = ClientBillInputSchema.partial().safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: parsed.error.issues[0]?.message ?? 'Invalid bill update' });
      return;
    }
    const actor = req.authUser!;
    try {
      const updated = store.mutate((db) => {
        const bill = db.bills.find((b) => b.id === req.params.id);
        if (!bill) throw Object.assign(new Error('Bill not found'), { status: 404 });
        if (
          parsed.data.billNumber &&
          parsed.data.billNumber.toLowerCase() !== bill.billNumber.toLowerCase() &&
          db.bills.some((b) => b.id !== bill.id && b.billNumber.toLowerCase() === parsed.data.billNumber!.toLowerCase())
        ) {
          throw Object.assign(new Error(`Bill number ${parsed.data.billNumber} already exists.`), { status: 409 });
        }
        const oldSnap = { ...bill };
        Object.assign(bill, parsed.data);
        const recalc = computeClientBillTotals({
          sqft: bill.sqft,
          rate: bill.rate,
          holdPercentage: bill.holdPercentage,
          advanceReceived: bill.advanceReceived,
          paymentReceived: bill.paymentReceived,
          previousOutstanding: bill.previousOutstanding,
          dueDate: bill.dueDate,
        });
        Object.assign(bill, recalc, { updatedAt: nowISO() });
        store.appendAudit(db, {
          siteId: bill.siteId,
          actorId: actor.id,
          actorName: actor.name,
          actorRole: actor.role,
          action: 'BILL_UPDATED',
          entityType: 'bill',
          entityId: bill.id,
          summary: `Updated bill ${bill.billNumber} (${bill.clientName}) · Balance ${formatINR(bill.finalBalance)}`,
          oldValue: oldSnap,
          newValue: bill,
        });
        return bill;
      });
      res.json(updated);
    } catch (err: unknown) {
      const e = err as { status?: number; message?: string };
      res.status(e.status ?? 500).json({ error: e.message ?? 'Bill update failed' });
    }
  });

  app.delete('/api/erp/bills/:id', requirePermission('delete_records'), (req: AuthenticatedRequest, res: Response) => {
    const actor = req.authUser!;
    try {
      store.mutate((db) => {
        const idx = db.bills.findIndex((b) => b.id === req.params.id);
        if (idx === -1) throw Object.assign(new Error('Bill not found'), { status: 404 });
        const [removed] = db.bills.splice(idx, 1);
        db.clientPayments = db.clientPayments.filter((p) => p.billId !== removed.id);
        store.appendAudit(db, {
          siteId: removed.siteId,
          actorId: actor.id,
          actorName: actor.name,
          actorRole: actor.role,
          action: 'BILL_DELETED',
          entityType: 'bill',
          entityId: removed.id,
          summary: `Deleted client bill ${removed.billNumber} (${removed.clientName})`,
          oldValue: removed,
        });
      });
      res.json({ ok: true });
    } catch (err: unknown) {
      const e = err as { status?: number; message?: string };
      res.status(e.status ?? 500).json({ error: e.message ?? 'Delete failed' });
    }
  });

  // ==================== SETTINGS, USERS, BACKUP & RESTORE ====================

  app.put('/api/erp/company', requirePermission('manage_settings'), (req: AuthenticatedRequest, res: Response) => {
    const parsed = UpdateCompanySchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: parsed.error.issues[0]?.message ?? 'Invalid company settings' });
      return;
    }
    const actor = req.authUser!;
    const company = store.mutate((db) => {
      Object.assign(db.company, parsed.data, { updatedAt: nowISO() });
      store.appendAudit(db, {
        actorId: actor.id,
        actorName: actor.name,
        actorRole: actor.role,
        action: 'COMPANY_UPDATED',
        entityType: 'company',
        entityId: db.company.id,
        summary: `Updated company profile & reminder settings`,
      });
      return db.company;
    });
    res.json(company);
  });

  app.post('/api/erp/users', requirePermission('manage_users'), (req: AuthenticatedRequest, res: Response) => {
    const parsed = CreateUserSchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: parsed.error.issues[0]?.message ?? 'Invalid user data' });
      return;
    }
    const actor = req.authUser!;
    try {
      const user = store.mutate((db) => {
        const emailLower = parsed.data.email.toLowerCase();
        if (db.users.some((u) => u.email.toLowerCase() === emailLower)) {
          throw Object.assign(new Error('A user with this email already exists.'), { status: 409 });
        }
        const { hash, salt } = hashPassword(parsed.data.password);
        const now = nowISO();
        const created = {
          id: newId('usr'),
          companyId: COMPANY_ID,
          name: parsed.data.name,
          email: emailLower,
          phone: parsed.data.phone,
          role: parsed.data.role,
          assignedSiteIds: parsed.data.assignedSiteIds,
          active: true,
          passwordHash: hash,
          passwordSalt: salt,
          createdAt: now,
          updatedAt: now,
        };
        db.users.push(created);
        store.appendAudit(db, {
          actorId: actor.id,
          actorName: actor.name,
          actorRole: actor.role,
          action: 'USER_CREATED',
          entityType: 'user',
          entityId: created.id,
          summary: `Created ${created.role} account for ${created.name} (${created.email})`,
        });
        return sanitizeUser(created);
      });
      res.status(201).json(user);
    } catch (err: unknown) {
      const e = err as { status?: number; message?: string };
      res.status(e.status ?? 500).json({ error: e.message ?? 'User creation failed' });
    }
  });

  app.put('/api/erp/users/:id', requirePermission('manage_users'), (req: AuthenticatedRequest, res: Response) => {
    const schema = z.object({
      name: z.string().trim().min(2).max(100).optional(),
      email: z.string().trim().email().max(140).optional(),
      phone: z.string().trim().max(20).optional(),
      role: RoleSchema.optional(),
      assignedSiteIds: z.array(z.string()).optional(),
      active: z.boolean().optional(),
      newPassword: z.string().min(6).max(120).optional(),
    });
    const parsed = schema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: parsed.error.issues[0]?.message ?? 'Invalid user update' });
      return;
    }
    const actor = req.authUser!;
    try {
      const updated = store.mutate((db) => {
        const u = db.users.find((x) => x.id === req.params.id);
        if (!u) throw Object.assign(new Error('User not found'), { status: 404 });
        if (u.id === actor.id && parsed.data.active === false) {
          throw Object.assign(new Error('You cannot deactivate your own active account.'), { status: 400 });
        }
        if (parsed.data.email !== undefined) {
          const emailLower = parsed.data.email.toLowerCase();
          if (db.users.some((x) => x.id !== u.id && x.email.toLowerCase() === emailLower)) {
            throw Object.assign(new Error('Another user already uses this email.'), { status: 409 });
          }
          u.email = emailLower;
        }
        if (parsed.data.name !== undefined) u.name = parsed.data.name;
        if (parsed.data.phone !== undefined) u.phone = parsed.data.phone;
        if (parsed.data.role !== undefined) u.role = parsed.data.role;
        if (parsed.data.assignedSiteIds !== undefined) u.assignedSiteIds = parsed.data.assignedSiteIds;
        if (parsed.data.active !== undefined) u.active = parsed.data.active;
        if (parsed.data.newPassword) {
          const { hash, salt } = hashPassword(parsed.data.newPassword);
          u.passwordHash = hash;
          u.passwordSalt = salt;
        }
        u.updatedAt = nowISO();
        store.appendAudit(db, {
          actorId: actor.id,
          actorName: actor.name,
          actorRole: actor.role,
          action: 'USER_UPDATED',
          entityType: 'user',
          entityId: u.id,
          summary: `Updated user ${u.name} (${u.role}, active=${u.active})`,
        });
        return sanitizeUser(u);
      });
      res.json(updated);
    } catch (err: unknown) {
      const e = err as { status?: number; message?: string };
      res.status(e.status ?? 500).json({ error: e.message ?? 'User update failed' });
    }
  });

  app.delete('/api/erp/users/:id', requirePermission('manage_users'), (req: AuthenticatedRequest, res: Response) => {
    const actor = req.authUser!;
    try {
      store.mutate((db) => {
        const idx = db.users.findIndex((x) => x.id === req.params.id);
        if (idx === -1) throw Object.assign(new Error('User not found'), { status: 404 });
        const target = db.users[idx];
        if (target.id === actor.id) {
          throw Object.assign(new Error('You cannot delete your own signed-in account.'), { status: 400 });
        }
        if (target.role === 'owner' && db.users.filter((u) => u.role === 'owner' && u.active).length <= 1) {
          throw Object.assign(new Error('Cannot delete the last active owner account.'), { status: 400 });
        }
        const [removed] = db.users.splice(idx, 1);
        store.appendAudit(db, {
          actorId: actor.id,
          actorName: actor.name,
          actorRole: actor.role,
          action: 'USER_DELETED',
          entityType: 'user',
          entityId: removed.id,
          summary: `Deleted user ${removed.name} (${removed.email})`,
        });
      });
      res.json({ ok: true });
    } catch (err: unknown) {
      const e = err as { status?: number; message?: string };
      res.status(e.status ?? 500).json({ error: e.message ?? 'User delete failed' });
    }
  });

  app.get('/api/erp/backup', requirePermission('backup_restore'), (_req: AuthenticatedRequest, res: Response) => {
    const db = store.get();
    // Strip password hashes from downloadable backup for safety
    const safeBackup = {
      ...db,
      exportedAt: nowISO(),
      users: db.users.map(sanitizeUser),
    };
    res.setHeader('Content-Disposition', `attachment; filename="sai-durga-erp-backup-${getTodayIST()}.json"`);
    res.json(safeBackup);
  });

  app.post('/api/erp/restore', requirePermission('backup_restore'), (req: AuthenticatedRequest, res: Response) => {
    const schema = z.object({
      schemaVersion: z.number().int().min(1),
      company: z.object({ id: z.string(), name: z.string() }).passthrough(),
      sites: z.array(z.any()),
      workers: z.array(z.any()),
      workerAssignments: z.array(z.any()),
      attendance: z.array(z.any()),
      workerTransactions: z.array(z.any()),
      expenses: z.array(z.any()),
      workEntries: z.array(z.any()),
      bills: z.array(z.any()),
      clientPayments: z.array(z.any()),
      monthlyClosings: z.array(z.any()).default([]),
      auditLogs: z.array(z.any()).default([]),
      aiCommandLogs: z.array(z.any()).default([]),
    });
    const parsed = schema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: 'Invalid backup file structure.' });
      return;
    }
    const actor = req.authUser!;
    store.mutate((db) => {
      // Preserve live security & password hashes on restore
      const c = parsed.data.company as Partial<typeof db.company>;
      db.company = {
        ...db.company,
        id: typeof c.id === 'string' && c.id.trim() ? c.id : db.company.id,
        name: typeof c.name === 'string' && c.name.trim() ? c.name : db.company.name,
        tagline: typeof c.tagline === 'string' ? c.tagline : db.company.tagline,
        ownerName: typeof c.ownerName === 'string' ? c.ownerName : db.company.ownerName,
        phone: typeof c.phone === 'string' ? c.phone : db.company.phone,
        email: typeof c.email === 'string' ? c.email : db.company.email,
        address: typeof c.address === 'string' ? c.address : db.company.address,
        city: typeof c.city === 'string' ? c.city : db.company.city,
        state: typeof c.state === 'string' ? c.state : db.company.state,
        gstin: typeof c.gstin === 'string' ? c.gstin : db.company.gstin,
        currency: 'INR',
        currencySymbol: '₹',
        timezone: 'Asia/Kolkata',
        defaultLanguage: c.defaultLanguage === 'hi' ? 'hi' : c.defaultLanguage === 'en' ? 'en' : db.company.defaultLanguage,
        updatedAt: new Date().toISOString(),
      };
      db.sites = parsed.data.sites;
      db.workers = parsed.data.workers;
      db.workerAssignments = parsed.data.workerAssignments;
      db.attendance = parsed.data.attendance;
      db.workerTransactions = parsed.data.workerTransactions;
      db.expenses = parsed.data.expenses;
      db.workEntries = parsed.data.workEntries;
      db.bills = parsed.data.bills;
      db.clientPayments = parsed.data.clientPayments;
      db.monthlyClosings = parsed.data.monthlyClosings;
      db.auditLogs = parsed.data.auditLogs;
      db.aiCommandLogs = parsed.data.aiCommandLogs;
      store.appendAudit(db, {
        actorId: actor.id,
        actorName: actor.name,
        actorRole: actor.role,
        action: 'BACKUP_RESTORED',
        entityType: 'company',
        entityId: db.company.id,
        summary: `Restored backup (${db.sites.length} sites, ${db.workers.length} workers, ${db.attendance.length} attendance records)`,
      });
    });
    res.json({ ok: true });
  });

  app.post('/api/erp/reset-zero', requirePermission('backup_restore'), (req: AuthenticatedRequest, res: Response) => {
    const actor = req.authUser!;
    const ts = nowISO();
    store.mutate((db) => {
      db.sites = db.sites.map((s) => ({
        ...s,
        contractRate: 0,
        estimatedSqft: 0,
        updatedAt: ts,
      }));
      db.workers = [];
      db.workerAssignments = [];
      db.attendance = [];
      db.workerTransactions = [];
      db.expenses = [];
      db.workEntries = [];
      db.bills = [];
      db.clientPayments = [];
      db.monthlyClosings = [];
      db.auditLogs = [];
      db.aiCommandLogs = [];
      store.appendAudit(db, {
        actorId: actor.id,
        actorName: actor.name,
        actorRole: actor.role,
        action: 'DATA_RESET_TO_ZERO',
        entityType: 'company',
        entityId: db.company.id,
        summary: 'Reset all workers, attendance, advances, payments, expenses, work entries, and client bills to 0,0',
      });
    });
    res.json({ ok: true });
  });

  // ==================== JARVIS AI ASSISTANT (SERVER-SIDE GEMINI + TWO-STEP CONFIRMATION) ====================

  app.post('/api/jarvis/command', async (req: AuthenticatedRequest, res: Response) => {
    const db = store.get();
    const locked = db.security.ownerClaimed || isEnvPasscodeConfigured();
    if (locked && !req.authUser) {
      res.status(401).json({ error: 'Please sign in to use JARVIS AI.', code: 'AUTH_REQUIRED' });
      return;
    }
    const schema = z.object({
      transcript: z.string().trim().min(1).max(600),
      persona: z.enum(['jarvis', 'aanya']).optional().default('jarvis'),
      voiceGender: z.enum(['female', 'male']).optional().default('female'),
      history: z
        .array(
          z.object({
            role: z.enum(['user', 'assistant']),
            text: z.string().max(1000),
          })
        )
        .max(12)
        .optional(),
    });
    const parsed = schema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: 'Please enter or speak a valid command.' });
      return;
    }

    const actor = req.authUser ?? null;
    try {
      const result = await processJarvisCommand({
        transcript: parsed.data.transcript,
        history: parsed.data.history,
        persona: parsed.data.persona,
        voiceGender: parsed.data.voiceGender,
        db,
        user: actor,
        saveConfirmation: (conf) => store.savePendingConfirmation(conf),
        storeHooks: {
          getDb: () => store.get(),
          mutateDb: (fn) => store.mutate(fn),
          appendAudit: (d, e) => store.appendAudit(d, e),
          nextWorkerCode: (d) => store.nextWorkerCode(d),
          nextReceiptNo: (d) => store.nextReceiptNo(d),
        },
      });

      const safeReplyHindi =
        (typeof result.replyHindi === 'string' && result.replyHindi.trim()) ||
        (typeof result.replyEnglish === 'string' && result.replyEnglish.trim()) ||
        'Ji Boss, main yahin hoon! Hukum kijiye kya kaam hai?';
      const safeReplyEnglish =
        (typeof result.replyEnglish === 'string' && result.replyEnglish.trim()) || safeReplyHindi;
      const safeResult = {
        ...result,
        replyHindi: safeReplyHindi,
        replyEnglish: safeReplyEnglish,
      };

      store.mutate((d) => {
        d.aiCommandLogs.unshift({
          id: newId('ai'),
          companyId: COMPANY_ID,
          actorId: actor?.id ?? 'preview',
          actorName: actor?.name ?? 'Preview Visitor',
          transcript: parsed.data.transcript,
          intent: safeResult.intent,
          responseHindi: safeResult.replyHindi,
          responseEnglish: safeResult.replyEnglish,
          requiresConfirmation: safeResult.requiresConfirmation,
          status: safeResult.requiresConfirmation
            ? 'pending_confirmation'
            : safeResult.verifiedSaved
              ? 'confirmed'
              : 'answered',
          createdAt: nowISO(),
          resolvedAt: safeResult.verifiedSaved ? nowISO() : undefined,
        });
        if (d.aiCommandLogs.length > 500) d.aiCommandLogs.length = 500;
      });

      res.json(safeResult);
    } catch (err: unknown) {
      const e = err as { statusCode?: number; code?: string; message?: string };
      res.status(e.statusCode ?? 502).json({
        error: e.message ?? 'JARVIS AI could not process the command right now.',
        code: e.code ?? 'GEMINI_ERROR',
      });
    }
  });

  app.post('/api/jarvis/confirm', requireAuth, (req: AuthenticatedRequest, res: Response) => {
    const schema = z.object({
      confirmationId: z.string().min(3),
      decision: z.enum(['confirm', 'cancel']),
    });
    const parsed = schema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: 'Invalid confirmation request.' });
      return;
    }

    const conf = store.getPendingConfirmation(parsed.data.confirmationId);
    if (!conf) {
      res.status(404).json({ error: 'Confirmation request not found or expired.' });
      return;
    }
    if (conf.status !== 'pending') {
      res.status(409).json({
        error: `This action was already ${conf.status}. Duplicate execution prevented.`,
        code: 'ALREADY_RESOLVED',
      });
      return;
    }
    if (new Date(conf.expiresAt).getTime() < Date.now()) {
      conf.status = 'cancelled';
      res.status(410).json({ error: 'Confirmation expired. Please repeat your command.' });
      return;
    }

    const actor = req.authUser!;
    if (parsed.data.decision === 'cancel') {
      conf.status = 'cancelled';
      store.mutate((db) => {
        const log = db.aiCommandLogs.find((l) => l.status === 'pending_confirmation');
        if (log) {
          log.status = 'cancelled';
          log.resolvedAt = nowISO();
        }
        store.appendAudit(db, {
          actorId: actor.id,
          actorName: actor.name,
          actorRole: actor.role,
          action: 'JARVIS_ACTION_CANCELLED',
          entityType: conf.actionType,
          entityId: conf.id,
          summary: `Cancelled JARVIS proposed action: ${conf.title}`,
          source: 'jarvis_ai',
        });
      });
      res.json({
        status: 'cancelled',
        replyHindi: 'Theek hai, yeh entry cancel kar di gayi hai. Koi badlav save nahi hua.',
        replyEnglish: 'Cancelled. No changes were saved to the database.',
      });
      return;
    }

    // Re-validate RBAC & execute atomically inside store.mutate
    try {
      const outcome = store.mutate((db) => {
        const p = conf.payload;
        if (conf.actionType === 'mark_attendance') {
          if (!hasPermission(actor.role, 'mark_attendance')) {
            throw Object.assign(new Error('Forbidden'), { status: 403 });
          }
          const { record } = upsertAttendanceRecord(db, {
            workerId: String(p.workerId),
            siteId: String(p.siteId),
            date: String(p.date),
            status: p.status as 'P' | 'H' | 'A',
            remarks: String(p.remarks ?? 'Marked via JARVIS'),
            allowCorrection: Boolean(p.allowCorrection),
            actor,
            source: 'jarvis_ai',
          });
          const w = db.workers.find((x) => x.id === record.workerId);
          return {
            replyHindi: `${w?.fullName ?? 'Worker'} ki haaziri (${record.status}) successfully save ho gayi hai.`,
            replyEnglish: `Attendance (${record.status}) for ${w?.fullName ?? 'Worker'} has been saved.`,
            entity: record,
          };
        }

        if (conf.actionType === 'record_advance' || conf.actionType === 'record_payment') {
          const isAdv = conf.actionType === 'record_advance';
          if (!hasPermission(actor.role, isAdv ? 'record_advance' : 'record_payment')) {
            throw Object.assign(new Error('Forbidden'), { status: 403 });
          }
          const tx = recordWorkerTransaction(db, {
            workerId: String(p.workerId),
            siteId: String(p.siteId),
            type: isAdv ? 'advance' : 'salary_payment',
            amount: Number(p.amount),
            date: String(p.date),
            paymentMode: p.paymentMode as WorkerTransaction['paymentMode'],
            reference: String(p.reference ?? ''),
            remarks: String(p.remarks ?? ''),
            idempotencyKey: conf.idempotencyKey,
            actor,
            source: 'jarvis_ai',
          });
          return {
            replyHindi: `${formatINR(tx.amount)} ${isAdv ? 'advance' : 'salary payment'} successfully save ho gaya (Receipt ${tx.receiptNo}).`,
            replyEnglish: `Saved ${formatINR(tx.amount)} ${isAdv ? 'advance' : 'salary payment'} (Receipt ${tx.receiptNo}).`,
            entity: tx,
          };
        }

        if (conf.actionType === 'record_expense') {
          if (!hasPermission(actor.role, 'manage_expenses')) {
            throw Object.assign(new Error('Forbidden'), { status: 403 });
          }
          const siteId = String(p.siteId);
          if (!canAccessSite(actor, siteId)) throw Object.assign(new Error('Forbidden site'), { status: 403 });
          const now = nowISO();
          const exp: ExpenseRecord = {
            id: newId('exp'),
            companyId: COMPANY_ID,
            siteId,
            category: p.category as ExpenseRecord['category'],
            amount: Math.round(Number(p.amount) * 100) / 100,
            date: String(p.date),
            paymentMode: p.paymentMode as ExpenseRecord['paymentMode'],
            description: String(p.description ?? 'Site expense'),
            createdAt: now,
            updatedAt: now,
            createdBy: actor.id,
          };
          db.expenses.unshift(exp);
          store.appendAudit(db, {
            siteId,
            actorId: actor.id,
            actorName: actor.name,
            actorRole: actor.role,
            action: 'EXPENSE_CREATED',
            entityType: 'expense',
            entityId: exp.id,
            summary: `JARVIS saved ${exp.category} expense of ${formatINR(exp.amount)}`,
            newValue: exp,
            source: 'jarvis_ai',
          });
          return {
            replyHindi: `${formatINR(exp.amount)} ka kharch successfully save ho gaya hai.`,
            replyEnglish: `Saved expense of ${formatINR(exp.amount)}.`,
            entity: exp,
          };
        }

        if (conf.actionType === 'record_work_entry') {
          if (!hasPermission(actor.role, 'manage_work')) {
            throw Object.assign(new Error('Forbidden'), { status: 403 });
          }
          const siteId = String(p.siteId);
          if (!canAccessSite(actor, siteId)) throw Object.assign(new Error('Forbidden site'), { status: 403 });
          const now = nowISO();
          const sqft = Number(p.sqft);
          const ratePerSqft = Number(p.ratePerSqft);
          const entry: WorkEntry = {
            id: newId('wk'),
            companyId: COMPANY_ID,
            siteId,
            tower: String(p.tower ?? 'Tower A'),
            floor: String(p.floor ?? '1st Floor'),
            flatNumber: String(p.flatNumber ?? '101'),
            category: p.category as WorkEntry['category'],
            workerIds: [],
            sqft,
            ratePerSqft,
            totalAmount: mulMoney(sqft, ratePerSqft),
            status: 'completed',
            completionDate: String(p.completionDate ?? getTodayIST()),
            createdAt: now,
            updatedAt: now,
            createdBy: actor.id,
          };
          db.workEntries.unshift(entry);
          store.appendAudit(db, {
            siteId,
            actorId: actor.id,
            actorName: actor.name,
            actorRole: actor.role,
            action: 'WORK_ENTRY_CREATED',
            entityType: 'work_entry',
            entityId: entry.id,
            summary: `JARVIS saved ${entry.sqft} sq.ft ${entry.category} at Flat ${entry.flatNumber}`,
            newValue: entry,
            source: 'jarvis_ai',
          });
          return {
            replyHindi: `Flat ${entry.flatNumber} ka ${entry.sqft} sq.ft work entry (${formatINR(entry.totalAmount)}) save aur verify ho gaya.`,
            replyEnglish: `Saved ${entry.sqft} sq.ft work entry for Flat ${entry.flatNumber} (${formatINR(entry.totalAmount)}).`,
            entity: entry,
          };
        }

        if (conf.actionType === 'delete_record') {
          if (!hasPermission(actor.role, 'delete_records')) {
            throw Object.assign(new Error('Forbidden: Owner permission required to delete records'), { status: 403 });
          }
          const entityType = String(p.entityType ?? '');
          const targetId = String(p.targetId ?? '');
          const targetLabel = String(p.targetLabel ?? targetId);

          if (entityType === 'worker') {
            const idx = db.workers.findIndex((w) => w.id === targetId);
            if (idx === -1) throw Object.assign(new Error('Worker record not found'), { status: 404 });
            const [removed] = db.workers.splice(idx, 1);
            const removedTxIds = new Set(db.workerTransactions.filter((t) => t.workerId === removed.id).map((t) => t.id));
            db.workerAssignments = db.workerAssignments.filter((a) => a.workerId !== removed.id);
            db.attendance = db.attendance.filter((a) => a.workerId !== removed.id);
            db.workerTransactions = db.workerTransactions.filter((t) => t.workerId !== removed.id);
            db.expenses = db.expenses.filter((e) => !e.linkedTransactionId || !removedTxIds.has(e.linkedTransactionId));
            for (const entry of db.workEntries) {
              if (entry.workerIds.includes(removed.id)) {
                entry.workerIds = entry.workerIds.filter((wid) => wid !== removed.id);
              }
            }
            store.appendAudit(db, {
              siteId: removed.assignedSiteId,
              actorId: actor.id,
              actorName: actor.name,
              actorRole: actor.role,
              action: 'WORKER_DELETED',
              entityType: 'worker',
              entityId: removed.id,
              summary: `JARVIS deleted worker ${removed.fullName} (${removed.workerCode})`,
              oldValue: removed,
              source: 'jarvis_ai',
            });
            return {
              replyHindi: `${targetLabel} ka record database se permanently delete aur verify ho gaya hai.`,
              replyEnglish: `Deleted ${targetLabel} from the database.`,
              entity: { id: removed.id, deleted: true, entityType },
            };
          }

          if (entityType === 'site') {
            const idx = db.sites.findIndex((s) => s.id === targetId);
            if (idx === -1) throw Object.assign(new Error('Site not found'), { status: 404 });
            const [removed] = db.sites.splice(idx, 1);
            const removedWorkerIds = new Set(db.workers.filter((w) => w.assignedSiteId === removed.id).map((w) => w.id));
            db.workers = db.workers.filter((w) => w.assignedSiteId !== removed.id);
            db.workerAssignments = db.workerAssignments.filter((a) => a.siteId !== removed.id && !removedWorkerIds.has(a.workerId));
            db.attendance = db.attendance.filter((a) => a.siteId !== removed.id);
            db.workerTransactions = db.workerTransactions.filter((t) => t.siteId !== removed.id);
            db.expenses = db.expenses.filter((e) => e.siteId !== removed.id);
            db.workEntries = db.workEntries.filter((w) => w.siteId !== removed.id);
            const removedBillIds = new Set(db.bills.filter((b) => b.siteId === removed.id).map((b) => b.id));
            db.bills = db.bills.filter((b) => b.siteId !== removed.id);
            db.clientPayments = db.clientPayments.filter((cp) => cp.siteId !== removed.id && !removedBillIds.has(cp.billId));
            store.appendAudit(db, {
              actorId: actor.id,
              actorName: actor.name,
              actorRole: actor.role,
              action: 'SITE_DELETED',
              entityType: 'site',
              entityId: removed.id,
              summary: `JARVIS deleted site ${removed.name}`,
              oldValue: removed,
              source: 'jarvis_ai',
            });
            return {
              replyHindi: `Site ${targetLabel} database se delete aur verify ho gayi hai.`,
              replyEnglish: `Deleted site ${targetLabel} from the database.`,
              entity: { id: removed.id, deleted: true, entityType },
            };
          }

          if (entityType === 'expense') {
            const idx = db.expenses.findIndex((e) => e.id === targetId);
            if (idx === -1) throw Object.assign(new Error('Expense not found'), { status: 404 });
            const [removed] = db.expenses.splice(idx, 1);
            if (removed.linkedTransactionId) {
              db.workerTransactions = db.workerTransactions.filter((t) => t.id !== removed.linkedTransactionId);
            }
            store.appendAudit(db, {
              siteId: removed.siteId,
              actorId: actor.id,
              actorName: actor.name,
              actorRole: actor.role,
              action: 'EXPENSE_DELETED',
              entityType: 'expense',
              entityId: removed.id,
              summary: `JARVIS deleted expense ${removed.description}`,
              oldValue: { ...removed, billPhotoDataUrl: undefined },
              source: 'jarvis_ai',
            });
            return {
              replyHindi: `Expense ${targetLabel} delete aur verify ho gaya hai.`,
              replyEnglish: `Deleted expense ${targetLabel}.`,
              entity: { id: removed.id, deleted: true, entityType },
            };
          }

          if (entityType === 'work_entry') {
            const idx = db.workEntries.findIndex((w) => w.id === targetId);
            if (idx === -1) throw Object.assign(new Error('Work entry not found'), { status: 404 });
            const [removed] = db.workEntries.splice(idx, 1);
            store.appendAudit(db, {
              siteId: removed.siteId,
              actorId: actor.id,
              actorName: actor.name,
              actorRole: actor.role,
              action: 'WORK_ENTRY_DELETED',
              entityType: 'work_entry',
              entityId: removed.id,
              summary: `JARVIS deleted Flat ${removed.flatNumber} work entry`,
              oldValue: removed,
              source: 'jarvis_ai',
            });
            return {
              replyHindi: `Work entry ${targetLabel} delete aur verify ho gayi hai.`,
              replyEnglish: `Deleted work entry ${targetLabel}.`,
              entity: { id: removed.id, deleted: true, entityType },
            };
          }

          if (entityType === 'bill') {
            const idx = db.bills.findIndex((b) => b.id === targetId);
            if (idx === -1) throw Object.assign(new Error('Bill not found'), { status: 404 });
            const [removed] = db.bills.splice(idx, 1);
            db.clientPayments = db.clientPayments.filter((cp) => cp.billId !== removed.id);
            store.appendAudit(db, {
              siteId: removed.siteId,
              actorId: actor.id,
              actorName: actor.name,
              actorRole: actor.role,
              action: 'BILL_DELETED',
              entityType: 'bill',
              entityId: removed.id,
              summary: `JARVIS deleted bill ${removed.billNumber}`,
              oldValue: removed,
              source: 'jarvis_ai',
            });
            return {
              replyHindi: `Bill ${targetLabel} delete aur verify ho gaya hai.`,
              replyEnglish: `Deleted bill ${targetLabel}.`,
              entity: { id: removed.id, deleted: true, entityType },
            };
          }

          throw Object.assign(new Error('Unsupported delete entity type'), { status: 400 });
        }

        throw Object.assign(new Error('Unsupported action type'), { status: 400 });
      });

      // Read-back verification against persisted store before confirming success
      const verifiedDb = store.get();
      const entityId = (outcome.entity as { id?: string } | undefined)?.id;
      let verifiedSaved = true;
      if (conf.actionType === 'mark_attendance') {
        verifiedSaved = Boolean(entityId && verifiedDb.attendance.some((a) => a.id === entityId));
      } else if (conf.actionType === 'record_advance' || conf.actionType === 'record_payment') {
        verifiedSaved = Boolean(entityId && verifiedDb.workerTransactions.some((t) => t.id === entityId));
      } else if (conf.actionType === 'record_expense') {
        verifiedSaved = Boolean(entityId && verifiedDb.expenses.some((e) => e.id === entityId));
      } else if (conf.actionType === 'record_work_entry') {
        verifiedSaved = Boolean(entityId && verifiedDb.workEntries.some((w) => w.id === entityId));
      } else if (conf.actionType === 'delete_record') {
        const et = String(conf.payload.entityType ?? '');
        const tid = String(conf.payload.targetId ?? '');
        if (et === 'worker') verifiedSaved = !verifiedDb.workers.some((w) => w.id === tid);
        else if (et === 'site') verifiedSaved = !verifiedDb.sites.some((s) => s.id === tid);
        else if (et === 'expense') verifiedSaved = !verifiedDb.expenses.some((e) => e.id === tid);
        else if (et === 'work_entry') verifiedSaved = !verifiedDb.workEntries.some((w) => w.id === tid);
        else if (et === 'bill') verifiedSaved = !verifiedDb.bills.some((b) => b.id === tid);
      }

      if (!verifiedSaved) {
        throw Object.assign(new Error('Database read-back verification failed after update.'), { status: 500 });
      }

      conf.status = 'confirmed';
      store.mutate((db) => {
        const log = db.aiCommandLogs.find((l) => l.status === 'pending_confirmation');
        if (log) {
          log.status = 'confirmed';
          log.responseHindi = outcome.replyHindi;
          log.responseEnglish = outcome.replyEnglish;
          log.resolvedAt = nowISO();
        }
      });

      res.json({ status: 'confirmed', verifiedSaved: true, ...outcome });
    } catch (err: unknown) {
      const e = err as { status?: number; code?: string; message?: string };
      res.status(e.status ?? 500).json({ error: e.message ?? 'Confirmation failed', code: e.code });
    }
  });

  app.post('/api/jarvis/tts', async (req: AuthenticatedRequest, res: Response) => {
    const db = store.get();
    const locked = db.security.ownerClaimed || isEnvPasscodeConfigured();
    if (locked && !req.authUser) {
      res.status(401).json({ error: 'Please sign in to play JARVIS voice.', code: 'AUTH_REQUIRED' });
      return;
    }
    const schema = z.object({
      text: z.string().trim().min(1).max(800),
      lang: z.enum(['hi-IN', 'en-IN']).optional().default('hi-IN'),
      persona: z.enum(['jarvis', 'aanya']).optional().default('jarvis'),
      voiceGender: z.enum(['female', 'male']).optional().default('female'),
    });
    const parsed = schema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: 'Text is required for voice synthesis.' });
      return;
    }
    try {
      const audio = await generateJarvisSpeech(parsed.data);
      res.json(audio);
    } catch (err: unknown) {
      const e = err as { statusCode?: number; code?: string; message?: string };
      res.status(e.statusCode ?? 502).json({
        error: e.message ?? 'Voice synthesis failed.',
        code: e.code ?? 'GEMINI_TTS_ERROR',
      });
    }
  });

  app.post('/api/jarvis/transcribe', async (req: AuthenticatedRequest, res: Response) => {
    const db = store.get();
    const locked = db.security.ownerClaimed || isEnvPasscodeConfigured();
    if (locked && !req.authUser) {
      res.status(401).json({ error: 'Please sign in to use voice transcription.', code: 'AUTH_REQUIRED' });
      return;
    }
    const schema = z.object({
      audioBase64: z.string().trim().min(16).max(6_500_000),
      mimeType: z
        .string()
        .trim()
        .regex(/^audio\/[a-z0-9.+-]+(;.*)?$/i, 'Invalid audio MIME type'),
      lang: z.enum(['hi-IN', 'en-IN']).optional().default('hi-IN'),
    });
    const parsed = schema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: parsed.error.issues[0]?.message ?? 'Valid audio recording is required.' });
      return;
    }
    try {
      const transcript = await transcribeJarvisAudio(parsed.data);
      res.json({ transcript });
    } catch (err: unknown) {
      const e = err as { statusCode?: number; code?: string; message?: string };
      res.status(e.statusCode ?? 502).json({
        error: e.message ?? 'Audio transcription failed.',
        code: e.code ?? 'GEMINI_TRANSCRIBE_ERROR',
      });
    }
  });

  // Health & quick dashboard check
  app.get('/api/health', (_req: Request, res: Response) => {
    const db = store.get();
    const metrics = computeDashboardMetrics({
      sites: db.sites,
      workers: db.workers,
      attendance: db.attendance,
      transactions: db.workerTransactions,
      expenses: db.expenses,
      workEntries: db.workEntries,
      bills: db.bills,
    });
    res.json({
      ok: true,
      todayIST: metrics.todayDate,
      sites: db.sites.length,
      workers: db.workers.length,
    });
  });

  return app;
}

async function startServer() {
  const app = createApp(erpStore);

  if (IS_PROD) {
    const distDir = path.resolve(process.cwd(), 'dist');
    const imagesDir = path.resolve(process.cwd(), 'src/assets/images');
    app.use('/src/assets/images', express.static(imagesDir, { maxAge: '7d', index: false }));
    app.use(express.static(distDir));
    app.get('*', (_req, res) => {
      res.sendFile(path.resolve(distDir, 'index.html'));
    });
  } else {
    const vite = await createViteServer({
      server: { middlewareMode: true },
      appType: 'spa',
    });
    app.use(vite.middlewares);

    // Fallback to index.html for SPA routes
    app.use('*', async (req, res, next) => {
      if (req.originalUrl.startsWith('/api/')) return next();
      try {
        const raw = fs.readFileSync(path.resolve(process.cwd(), 'index.html'), 'utf8');
        const html = await vite.transformIndexHtml(req.originalUrl, raw);
        res.status(200).set({ 'Content-Type': 'text/html' }).end(html);
      } catch (e) {
        next(e);
      }
    });
  }

  app.listen(PORT, '0.0.0.0', () => {
    console.log(`SAI DURGA AI – JARVIS ERP running at http://0.0.0.0:${PORT}`);
  });
}

// Only bind port when run directly (allows automated test suite to import createApp cleanly)
const isDirectRun =
  process.argv[1] && path.resolve(process.argv[1]) === path.resolve(process.cwd(), 'server.ts');
if (isDirectRun) {
  startServer().catch((err) => {
    console.error('Failed to start server:', err);
    process.exit(1);
  });
}
