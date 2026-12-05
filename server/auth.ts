import crypto from 'crypto';
import type { Request, Response, NextFunction } from 'express';
import type { ERPDatabase, PublicUser, UserAccount, UserRole } from '../src/shared/types.js';
import { sanitizeUser } from './store.js';

// Session signing secret read from env or ephemeral 32-byte random fallback in memory
const SESSION_SECRET =
  process.env.SESSION_SECRET && process.env.SESSION_SECRET.trim().length >= 16
    ? process.env.SESSION_SECRET.trim()
    : crypto.randomBytes(32).toString('hex');

const TOKEN_TTL_MS = 1000 * 60 * 60 * 12; // 12 hours

// Revoked token JTIs (cleared automatically when expired)
const revokedTokens = new Map<string, number>();

export function hashPassword(password: string, existingSalt?: string): { hash: string; salt: string } {
  const salt = existingSalt ?? crypto.randomBytes(16).toString('hex');
  const derived = crypto.scryptSync(password, salt, 64).toString('hex');
  return { hash: derived, salt };
}

export function verifyPassword(password: string, hash?: string, salt?: string): boolean {
  if (!hash || !salt || !password) return false;
  try {
    const derived = crypto.scryptSync(password, salt, 64);
    const stored = Buffer.from(hash, 'hex');
    if (derived.length !== stored.length) return false;
    return crypto.timingSafeEqual(derived, stored);
  } catch {
    return false;
  }
}

export function verifyEnvAdminPasscode(input: string): boolean {
  const envPass = process.env.ADMIN_PASSCODE?.trim();
  if (!envPass) return false;
  const a = crypto.createHash('sha256').update(input).digest();
  const b = crypto.createHash('sha256').update(envPass).digest();
  return crypto.timingSafeEqual(a, b);
}

export function isEnvPasscodeConfigured(): boolean {
  return Boolean(process.env.ADMIN_PASSCODE && process.env.ADMIN_PASSCODE.trim().length > 0);
}

interface TokenPayload {
  jti: string;
  uid: string;
  role: UserRole;
  cid: string;
  exp: number;
}

export function issueSessionToken(user: UserAccount): string {
  const payload: TokenPayload = {
    jti: crypto.randomBytes(12).toString('hex'),
    uid: user.id,
    role: user.role,
    cid: user.companyId,
    exp: Date.now() + TOKEN_TTL_MS,
  };
  const body = Buffer.from(JSON.stringify(payload)).toString('base64url');
  const sig = crypto.createHmac('sha256', SESSION_SECRET).update(body).digest('base64url');
  return `${body}.${sig}`;
}

export function revokeSessionToken(token: string): void {
  const parsed = verifySessionToken(token);
  if (parsed) {
    revokedTokens.set(parsed.jti, parsed.exp);
  }
  const now = Date.now();
  for (const [k, exp] of revokedTokens.entries()) {
    if (exp < now) revokedTokens.delete(k);
  }
}

export function verifySessionToken(token: string): TokenPayload | null {
  if (!token || typeof token !== 'string') return null;
  const parts = token.split('.');
  if (parts.length !== 2) return null;
  const [body, sig] = parts;
  const expectedSig = crypto.createHmac('sha256', SESSION_SECRET).update(body).digest('base64url');
  const a = Buffer.from(sig);
  const b = Buffer.from(expectedSig);
  if (a.length !== b.length || !crypto.timingSafeEqual(a, b)) return null;
  try {
    const payload = JSON.parse(Buffer.from(body, 'base64url').toString('utf8')) as TokenPayload;
    if (!payload.uid || !payload.exp || payload.exp < Date.now()) return null;
    if (revokedTokens.has(payload.jti)) return null;
    return payload;
  } catch {
    return null;
  }
}

export function extractBearerToken(req: Request): string | null {
  const header = req.headers.authorization;
  if (!header || typeof header !== 'string') return null;
  const match = /^Bearer\s+(.+)$/i.exec(header.trim());
  return match ? match[1].trim() : null;
}

export type Permission =
  | 'read_all_sites'
  | 'manage_sites'
  | 'manage_workers'
  | 'mark_attendance'
  | 'record_advance'
  | 'record_payment'
  | 'manage_expenses'
  | 'manage_work'
  | 'manage_billing'
  | 'close_month'
  | 'manage_settings'
  | 'manage_users'
  | 'backup_restore'
  | 'delete_records'
  | 'view_audit';

const ROLE_PERMISSIONS: Record<UserRole, Set<Permission>> = {
  owner: new Set([
    'read_all_sites',
    'manage_sites',
    'manage_workers',
    'mark_attendance',
    'record_advance',
    'record_payment',
    'manage_expenses',
    'manage_work',
    'manage_billing',
    'close_month',
    'manage_settings',
    'manage_users',
    'backup_restore',
    'delete_records',
    'view_audit',
  ]),
  admin: new Set([
    'read_all_sites',
    'manage_sites',
    'manage_workers',
    'mark_attendance',
    'record_advance',
    'record_payment',
    'manage_expenses',
    'manage_work',
    'manage_billing',
    'close_month',
    'manage_settings',
    'view_audit',
  ]),
  supervisor: new Set([
    'mark_attendance',
    'record_advance',
    'manage_expenses',
    'manage_work',
  ]),
  accountant: new Set([
    'read_all_sites',
    'record_advance',
    'record_payment',
    'manage_expenses',
    'manage_billing',
    'close_month',
    'view_audit',
  ]),
  readonly: new Set([]),
};

export function hasPermission(role: UserRole, permission: Permission): boolean {
  return ROLE_PERMISSIONS[role]?.has(permission) ?? false;
}

export function canAccessSite(user: PublicUser | UserAccount, siteId: string): boolean {
  if (!siteId) return true;
  if (user.role === 'owner' || user.role === 'admin' || user.role === 'accountant') return true;
  if (user.role === 'readonly' && user.assignedSiteIds.length === 0) return true;
  return user.assignedSiteIds.includes(siteId);
}

export function getAllowedSiteIds(user: PublicUser | UserAccount, db: ERPDatabase): Set<string> {
  if (user.role === 'owner' || user.role === 'admin' || user.role === 'accountant') {
    return new Set(db.sites.map((s) => s.id));
  }
  if (user.role === 'readonly' && user.assignedSiteIds.length === 0) {
    return new Set(db.sites.map((s) => s.id));
  }
  return new Set(user.assignedSiteIds);
}

export function scopeDatabaseForUser(db: ERPDatabase, user: PublicUser | UserAccount | null) {
  if (!user || user.role === 'owner' || user.role === 'admin' || user.role === 'accountant') {
    return {
      users: user && hasPermission(user.role, 'manage_users') ? db.users.map(sanitizeUser) : user ? [sanitizeUser(user)] : [],
      sites: db.sites,
      workers: db.workers,
      workerAssignments: db.workerAssignments,
      attendance: db.attendance,
      workerTransactions: db.workerTransactions,
      expenses: db.expenses,
      workEntries: db.workEntries,
      bills: db.bills,
      clientPayments: db.clientPayments,
      monthlyClosings: db.monthlyClosings,
      auditLogs: user && !hasPermission(user.role, 'view_audit') ? [] : db.auditLogs,
      aiCommandLogs: db.aiCommandLogs,
    };
  }

  const allowed = getAllowedSiteIds(user, db);
  const workers = db.workers.filter((w) => allowed.has(w.assignedSiteId));
  const workerIds = new Set(workers.map((w) => w.id));
  const isSupervisor = user.role === 'supervisor';

  return {
    users: [sanitizeUser(user)],
    sites: db.sites.filter((s) => allowed.has(s.id)),
    workers,
    workerAssignments: db.workerAssignments.filter((a) => allowed.has(a.siteId) || workerIds.has(a.workerId)),
    attendance: db.attendance.filter((a) => allowed.has(a.siteId)),
    workerTransactions: db.workerTransactions.filter((t) => allowed.has(t.siteId)),
    expenses: db.expenses.filter((e) => allowed.has(e.siteId)),
    workEntries: db.workEntries.filter((w) => allowed.has(w.siteId)),
    bills: isSupervisor ? [] : db.bills.filter((b) => allowed.has(b.siteId)),
    clientPayments: isSupervisor ? [] : db.clientPayments.filter((p) => allowed.has(p.siteId)),
    monthlyClosings: db.monthlyClosings.filter((c) => c.siteId === 'ALL' || allowed.has(c.siteId)),
    auditLogs: db.auditLogs.filter((l) => !l.siteId || allowed.has(l.siteId)).slice(0, 100),
    aiCommandLogs: db.aiCommandLogs.filter((l) => l.actorId === user.id),
  };
}

export interface AuthenticatedRequest extends Request {
  authUser?: UserAccount;
  authToken?: string;
}

export function attachAuth(getDb: () => ERPDatabase) {
  return (req: AuthenticatedRequest, _res: Response, next: NextFunction) => {
    const token = extractBearerToken(req);
    if (token) {
      const payload = verifySessionToken(token);
      if (payload) {
        const user = getDb().users.find((u) => u.id === payload.uid && u.active);
        if (user) {
          req.authUser = user;
          req.authToken = token;
        }
      }
    }
    next();
  };
}

export function requireAuth(req: AuthenticatedRequest, res: Response, next: NextFunction) {
  if (!req.authUser) {
    res.status(401).json({
      error: 'Authentication required. Please sign in or claim the Owner account.',
      code: 'AUTH_REQUIRED',
    });
    return;
  }
  next();
}

export function requirePermission(permission: Permission) {
  return (req: AuthenticatedRequest, res: Response, next: NextFunction) => {
    if (!req.authUser) {
      res.status(401).json({ error: 'Authentication required.', code: 'AUTH_REQUIRED' });
      return;
    }
    if (!hasPermission(req.authUser.role, permission)) {
      res.status(403).json({
        error: `Role '${req.authUser.role}' does not have permission for this action.`,
        code: 'FORBIDDEN',
      });
      return;
    }
    next();
  };
}
