import React, { useState } from 'react';
import {
  BookOpen,
  Download,
  Edit3,
  History,
  KeyRound,
  LogOut,
  Plus,
  RotateCcw,
  Shield,
  Trash2,
  Upload,
  Users,
  X,
} from 'lucide-react';
import { ConfirmModal } from '../components/ConfirmModal';
import { apiRequest, saveOfflineDrafts } from '../lib/api';
import { ROLE_LABELS, pick } from '../shared/i18n';
import type {
  AuditLog,
  Company,
  Language,
  PublicUser,
  Site,
  UserRole,
} from '../shared/types';

interface SettingsViewProps {
  lang: Language;
  onChangeLang: (l: Language) => void;
  token: string | null;
  currentUser: PublicUser | null;
  company: Company;
  sites: Site[];
  users: PublicUser[];
  auditLogs: AuditLog[];
  onRequireAuth: (reason: string) => void;
  onLogout: () => Promise<void>;
  onRefreshState: () => Promise<void>;
  onToast: (msg: string, tone?: 'success' | 'error' | 'info') => void;
}

export const SettingsView: React.FC<SettingsViewProps> = ({
  lang,
  onChangeLang,
  token,
  currentUser,
  company,
  sites,
  users,
  auditLogs,
  onRequireAuth,
  onLogout,
  onRefreshState,
  onToast,
}) => {
  const [tab, setTab] = useState<'company' | 'users' | 'audit' | 'backup' | 'guide'>('company');
  const [compForm, setCompForm] = useState({ ...company });
  const [saving, setSaving] = useState(false);

  // Change password
  const [pwForm, setPwForm] = useState({ currentPassword: '', newPassword: '' });

  // New / Edit user modal
  const [userModalOpen, setUserModalOpen] = useState(false);
  const [editingUser, setEditingUser] = useState<PublicUser | null>(null);
  const [deleteUserTarget, setDeleteUserTarget] = useState<PublicUser | null>(null);
  const [userForm, setUserForm] = useState({
    name: '',
    email: '',
    phone: '',
    role: 'supervisor' as UserRole,
    assignedSiteIds: [] as string[],
    password: '',
  });

  // Audit filter
  const [auditQuery, setAuditQuery] = useState('');
  const [resetConfirmOpen, setResetConfirmOpen] = useState(false);

  const canManageSettings = currentUser?.role === 'owner' || currentUser?.role === 'admin';
  const canManageUsers = currentUser?.role === 'owner';

  async function saveCompany(e: React.FormEvent) {
    e.preventDefault();
    if (!token) {
      onRequireAuth('Sign in as Owner or Admin to update company settings.');
      return;
    }
    setSaving(true);
    try {
      await apiRequest('/api/erp/company', {
        method: 'PUT',
        token,
        body: {
          name: compForm.name,
          tagline: compForm.tagline,
          ownerName: compForm.ownerName,
          phone: compForm.phone,
          email: compForm.email,
          address: compForm.address,
          city: compForm.city,
          state: compForm.state,
          gstin: compForm.gstin,
          defaultLanguage: compForm.defaultLanguage,
          logoUrl: compForm.logoUrl,
          reminderConfig: compForm.reminderConfig,
        },
      });
      onToast(pick(lang, 'Company settings saved.', 'कंपनी सेटिंग्स सेव हो गईं।'), 'success');
      await onRefreshState();
    } catch (err: unknown) {
      onToast(err instanceof Error ? err.message : 'Save failed', 'error');
    } finally {
      setSaving(false);
    }
  }

  async function changePassword(e: React.FormEvent) {
    e.preventDefault();
    if (!token) {
      onRequireAuth('Sign in first.');
      return;
    }
    setSaving(true);
    try {
      await apiRequest('/api/auth/change-password', {
        method: 'POST',
        token,
        body: pwForm,
      });
      setPwForm({ currentPassword: '', newPassword: '' });
      onToast(pick(lang, 'Password updated.', 'पासवर्ड बदल गया।'), 'success');
    } catch (err: unknown) {
      onToast(err instanceof Error ? err.message : 'Password change failed', 'error');
    } finally {
      setSaving(false);
    }
  }

  function openAddUser() {
    setEditingUser(null);
    setUserForm({ name: '', email: '', phone: '', role: 'supervisor', assignedSiteIds: [], password: '' });
    setUserModalOpen(true);
  }

  function openEditUser(u: PublicUser) {
    setEditingUser(u);
    setUserForm({
      name: u.name,
      email: u.email,
      phone: u.phone ?? '',
      role: u.role,
      assignedSiteIds: [...u.assignedSiteIds],
      password: '',
    });
    setUserModalOpen(true);
  }

  async function saveUser(e: React.FormEvent) {
    e.preventDefault();
    setSaving(true);
    try {
      if (editingUser) {
        await apiRequest(`/api/erp/users/${editingUser.id}`, {
          method: 'PUT',
          token,
          body: {
            name: userForm.name,
            email: userForm.email,
            phone: userForm.phone,
            role: userForm.role,
            assignedSiteIds: userForm.assignedSiteIds,
            ...(userForm.password.trim() ? { newPassword: userForm.password } : {}),
          },
        });
        onToast(pick(lang, 'User updated.', 'यूज़र अपडेट हो गया।'), 'success');
      } else {
        await apiRequest('/api/erp/users', {
          method: 'POST',
          token,
          body: userForm,
        });
        onToast(pick(lang, 'User account created.', 'नया यूज़र अकाउंट बनाया गया।'), 'success');
      }
      setUserModalOpen(false);
      setEditingUser(null);
      setUserForm({ name: '', email: '', phone: '', role: 'supervisor', assignedSiteIds: [], password: '' });
      await onRefreshState();
    } catch (err: unknown) {
      onToast(err instanceof Error ? err.message : 'Save user failed', 'error');
    } finally {
      setSaving(false);
    }
  }

  async function confirmDeleteUser() {
    if (!deleteUserTarget) return;
    setSaving(true);
    try {
      await apiRequest(`/api/erp/users/${deleteUserTarget.id}`, { method: 'DELETE', token });
      onToast(pick(lang, `Deleted ${deleteUserTarget.name}.`, `${deleteUserTarget.name} को हटाया गया।`), 'info');
      setDeleteUserTarget(null);
      await onRefreshState();
    } catch (err: unknown) {
      onToast(err instanceof Error ? err.message : 'Delete failed', 'error');
    } finally {
      setSaving(false);
    }
  }

  async function toggleUserActive(u: PublicUser) {
    try {
      await apiRequest(`/api/erp/users/${u.id}`, {
        method: 'PUT',
        token,
        body: { active: !u.active },
      });
      await onRefreshState();
      onToast(`${u.name} ${!u.active ? 'activated' : 'deactivated'}.`, 'info');
    } catch (err: unknown) {
      onToast(err instanceof Error ? err.message : 'Update failed', 'error');
    }
  }

  async function downloadBackup() {
    if (!token) {
      onRequireAuth('Sign in as Owner to export a full JSON backup.');
      return;
    }
    try {
      const data = await apiRequest<unknown>('/api/erp/backup', { token });
      const blob = new Blob([JSON.stringify(data, null, 2)], { type: 'application/json' });
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = `sai-durga-erp-backup-${new Date().toISOString().slice(0, 10)}.json`;
      a.click();
      URL.revokeObjectURL(url);
      onToast(pick(lang, 'Backup downloaded.', 'बैकअप डाउनलोड हो गया।'), 'success');
    } catch (err: unknown) {
      onToast(err instanceof Error ? err.message : 'Backup failed', 'error');
    }
  }

  async function restoreBackup(e: React.ChangeEvent<HTMLInputElement>) {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    if (!token) {
      onRequireAuth('Sign in as Owner to restore a backup.');
      return;
    }
    try {
      const text = await file.text();
      const parsed = JSON.parse(text);
      await apiRequest('/api/erp/restore', { method: 'POST', token, body: parsed });
      onToast(pick(lang, 'Backup restored successfully.', 'बैकअप सफलतापूर्वक रिस्टोर हुआ।'), 'success');
      await onRefreshState();
    } catch (err: unknown) {
      onToast(err instanceof Error ? err.message : 'Invalid backup file', 'error');
    }
  }

  async function handleResetZero() {
    if (!token) {
      onRequireAuth(pick(lang, 'Sign in as Owner to reset all data to 0,0.', 'सारा डेटा 0,0 करने के लिए Owner लॉगिन करें।'));
      return;
    }
    setSaving(true);
    try {
      await apiRequest('/api/erp/reset-zero', { method: 'POST', token });
      saveOfflineDrafts([]);
      setResetConfirmOpen(false);
      onToast(pick(lang, 'All business data has been reset to 0,0.', 'सारा बिज़नेस डेटा 0,0 कर दिया गया है।'), 'success');
      await onRefreshState();
    } catch (err: unknown) {
      onToast(err instanceof Error ? err.message : 'Reset failed', 'error');
    } finally {
      setSaving(false);
    }
  }

  function handleLogoUpload(e: React.ChangeEvent<HTMLInputElement>) {
    const file = e.target.files?.[0];
    if (!file) return;
    if (!['image/png', 'image/jpeg', 'image/webp'].includes(file.type)) {
      onToast('Only PNG, JPEG, or WebP logos allowed.', 'error');
      return;
    }
    const reader = new FileReader();
    reader.onload = () => setCompForm((prev) => ({ ...prev, logoUrl: String(reader.result ?? '') }));
    reader.readAsDataURL(file);
  }

  const filteredAudit = auditLogs.filter((l) => {
    const q = auditQuery.trim().toLowerCase();
    if (!q) return true;
    return (
      l.summary.toLowerCase().includes(q) ||
      l.action.toLowerCase().includes(q) ||
      l.actorName.toLowerCase().includes(q)
    );
  });

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div>
          <h1 className="font-display text-2xl font-semibold text-white">
            {pick(lang, 'Settings, Access & Audit', 'सेटिंग्स, यूज़र और ऑडिट')}
          </h1>
          <p className="text-sm text-[#9BB0C9] mt-0.5">
            {company.currency} ({company.currencySymbol}) · {company.timezone} ·{' '}
            {currentUser
              ? `${currentUser.name} (${ROLE_LABELS[currentUser.role][lang]})`
              : pick(lang, 'Preview Mode — Not signed in', 'प्रीव्यू मोड — लॉगिन नहीं')}
          </p>
        </div>
        {currentUser ? (
          <button
            type="button"
            onClick={() => void onLogout()}
            className="px-4 py-2 rounded-lg border border-red-500/35 text-red-300 hover:bg-red-500/10 text-xs font-medium inline-flex items-center gap-1.5 cursor-pointer"
          >
            <LogOut className="w-3.5 h-3.5" />
            {pick(lang, 'Sign Out', 'लॉगआउट')}
          </button>
        ) : (
          <button
            type="button"
            onClick={() => onRequireAuth('Sign in or set Owner password.')}
            className="px-4 py-2 rounded-lg bg-[#D4AF57] text-[#081426] font-semibold text-xs cursor-pointer"
          >
            {pick(lang, 'Sign In / Set Owner Password', 'लॉगिन / ओनर पासवर्ड सेट करें')}
          </button>
        )}
      </div>

      {/* Tabs */}
      <div className="flex items-center gap-1 p-1 bg-[#11243B] border border-white/[0.08] rounded-lg overflow-x-auto w-fit max-w-full">
        {(
          [
            ['company', pick(lang, 'Company & Reminders', 'कंपनी व रिमाइंडर'), Shield],
            ['users', pick(lang, 'Users & Roles', 'यूज़र व रोल'), Users],
            ['audit', pick(lang, 'Audit History', 'ऑडिट लॉग'), History],
            ['backup', pick(lang, 'Backup & Restore', 'बैकअप व रिस्टोर'), Download],
            ['guide', pick(lang, 'Hindi User Guide', 'हिंदी गाइड'), BookOpen],
          ] as const
        ).map(([id, label, Icon]) => (
          <button
            key={id}
            type="button"
            onClick={() => setTab(id)}
            className={`px-3.5 py-2 rounded-md text-xs font-medium inline-flex items-center gap-1.5 whitespace-nowrap cursor-pointer ${
              tab === id ? 'bg-[#D4AF57] text-[#081426]' : 'text-[#9BB0C9] hover:text-white'
            }`}
          >
            <Icon className="w-3.5 h-3.5" />
            {label}
          </button>
        ))}
      </div>

      {tab === 'company' && (
        <div className="grid grid-cols-1 xl:grid-cols-3 gap-6">
          <form
            onSubmit={saveCompany}
            className="xl:col-span-2 bg-[#11243B] border border-white/[0.08] rounded-xl p-6 space-y-5 text-sm"
          >
            <div className="flex items-center gap-4 pb-4 border-b border-white/[0.08]">
              <img
                src={compForm.logoUrl}
                alt="Company emblem"
                className="w-16 h-16 rounded-xl object-cover border border-[#D4AF57]/40 bg-[#081426]"
              />
              <div>
                <p className="font-display font-semibold text-white">{compForm.name}</p>
                <input
                  type="file"
                  accept="image/png,image/jpeg,image/webp"
                  onChange={handleLogoUpload}
                  className="mt-1.5 text-xs text-[#9BB0C9] file:mr-2 file:py-1 file:px-2.5 file:rounded file:border-0 file:bg-[#081426] file:text-[#D4AF57]"
                />
              </div>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
              <div>
                <label className="block text-xs text-[#9BB0C9] mb-1">Business Name</label>
                <input
                  value={compForm.name}
                  onChange={(e) => setCompForm({ ...compForm, name: e.target.value })}
                  className="w-full px-3 py-2 rounded-lg bg-[#081426] border border-white/12 text-white"
                />
              </div>
              <div>
                <label className="block text-xs text-[#9BB0C9] mb-1">Owner / Signatory</label>
                <input
                  value={compForm.ownerName}
                  onChange={(e) => setCompForm({ ...compForm, ownerName: e.target.value })}
                  className="w-full px-3 py-2 rounded-lg bg-[#081426] border border-white/12 text-white"
                />
              </div>
              <div>
                <label className="block text-xs text-[#9BB0C9] mb-1">Phone</label>
                <input
                  value={compForm.phone}
                  onChange={(e) => setCompForm({ ...compForm, phone: e.target.value })}
                  className="w-full px-3 py-2 rounded-lg bg-[#081426] border border-white/12 text-white font-mono"
                />
              </div>
              <div>
                <label className="block text-xs text-[#9BB0C9] mb-1">Email</label>
                <input
                  value={compForm.email}
                  onChange={(e) => setCompForm({ ...compForm, email: e.target.value })}
                  className="w-full px-3 py-2 rounded-lg bg-[#081426] border border-white/12 text-white"
                />
              </div>
              <div className="sm:col-span-2">
                <label className="block text-xs text-[#9BB0C9] mb-1">Address</label>
                <input
                  value={compForm.address}
                  onChange={(e) => setCompForm({ ...compForm, address: e.target.value })}
                  className="w-full px-3 py-2 rounded-lg bg-[#081426] border border-white/12 text-white"
                />
              </div>
              <div>
                <label className="block text-xs text-[#9BB0C9] mb-1">City</label>
                <input
                  value={compForm.city}
                  onChange={(e) => setCompForm({ ...compForm, city: e.target.value })}
                  className="w-full px-3 py-2 rounded-lg bg-[#081426] border border-white/12 text-white"
                />
              </div>
              <div>
                <label className="block text-xs text-[#9BB0C9] mb-1">GSTIN (Optional)</label>
                <input
                  value={compForm.gstin}
                  onChange={(e) => setCompForm({ ...compForm, gstin: e.target.value })}
                  className="w-full px-3 py-2 rounded-lg bg-[#081426] border border-white/12 text-white font-mono"
                />
              </div>
            </div>

            <div className="pt-4 border-t border-white/[0.08] space-y-3">
              <h3 className="font-display text-sm font-semibold text-[#D4AF57]">
                {pick(lang, 'Notification Reminder Thresholds', 'रिमाइंडर सेटिंग्स')}
              </h3>
              <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
                <div>
                  <label className="block text-xs text-[#9BB0C9] mb-1">High Advance Alert (₹)</label>
                  <input
                    type="number"
                    min="500"
                    value={compForm.reminderConfig.highAdvanceThreshold}
                    onChange={(e) =>
                      setCompForm({
                        ...compForm,
                        reminderConfig: {
                          ...compForm.reminderConfig,
                          highAdvanceThreshold: Number(e.target.value) || 4000,
                        },
                      })
                    }
                    className="w-full px-3 py-2 rounded-lg bg-[#081426] border border-white/12 text-white font-mono"
                  />
                </div>
                <div>
                  <label className="block text-xs text-[#9BB0C9] mb-1">Salary Closing Day (1-28)</label>
                  <input
                    type="number"
                    min="1"
                    max="28"
                    value={compForm.reminderConfig.salaryClosingDay}
                    onChange={(e) =>
                      setCompForm({
                        ...compForm,
                        reminderConfig: {
                          ...compForm.reminderConfig,
                          salaryClosingDay: Number(e.target.value) || 1,
                        },
                      })
                    }
                    className="w-full px-3 py-2 rounded-lg bg-[#081426] border border-white/12 text-white font-mono"
                  />
                </div>
                <div>
                  <label className="block text-xs text-[#9BB0C9] mb-1">App Interface Language</label>
                  <select
                    value={lang}
                    onChange={(e) => {
                      const next = e.target.value as Language;
                      onChangeLang(next);
                      setCompForm({ ...compForm, defaultLanguage: next });
                    }}
                    className="w-full px-3 py-2 rounded-lg bg-[#081426] border border-white/12 text-white"
                  >
                    <option value="en">English</option>
                    <option value="hi">हिंदी (Hindi)</option>
                  </select>
                </div>
              </div>
            </div>

            {canManageSettings && (
              <div className="flex justify-end">
                <button
                  type="submit"
                  disabled={saving}
                  className="px-5 py-2.5 rounded-lg bg-[#D4AF57] hover:bg-[#E2C26B] text-[#081426] font-semibold cursor-pointer"
                >
                  {saving ? 'Saving...' : pick(lang, 'Save Changes', 'सेटिंग्स सेव करें')}
                </button>
              </div>
            )}
          </form>

          {/* Change Password Box */}
          <form
            onSubmit={changePassword}
            className="bg-[#11243B] border border-white/[0.08] rounded-xl p-6 space-y-4 h-fit text-sm"
          >
            <div className="flex items-center gap-2 text-[#D4AF57]">
              <KeyRound className="w-4 h-4" />
              <h3 className="font-display text-base font-semibold text-white">
                {pick(lang, 'Change Password', 'पासवर्ड बदलें')}
              </h3>
            </div>
            <div>
              <label className="block text-xs text-[#9BB0C9] mb-1">Current Password</label>
              <input
                type="password"
                required
                value={pwForm.currentPassword}
                onChange={(e) => setPwForm({ ...pwForm, currentPassword: e.target.value })}
                className="w-full px-3 py-2 rounded-lg bg-[#081426] border border-white/12 text-white"
              />
            </div>
            <div>
              <label className="block text-xs text-[#9BB0C9] mb-1">New Password (min 6 chars)</label>
              <input
                type="password"
                required
                minLength={6}
                value={pwForm.newPassword}
                onChange={(e) => setPwForm({ ...pwForm, newPassword: e.target.value })}
                className="w-full px-3 py-2 rounded-lg bg-[#081426] border border-white/12 text-white"
              />
            </div>
            <button
              type="submit"
              disabled={saving || !currentUser}
              className="w-full py-2.5 rounded-lg border border-[#D4AF57]/50 text-[#D4AF57] hover:bg-[#D4AF57]/10 font-medium cursor-pointer disabled:opacity-40"
            >
              {pick(lang, 'Update Password', 'पासवर्ड अपडेट करें')}
            </button>
          </form>
        </div>
      )}

      {tab === 'users' && (
        <div className="space-y-4">
          <div className="flex items-center justify-between">
            <p className="text-xs text-[#9BB0C9]">
              {pick(
                lang,
                'Role-based access control: Supervisors can ONLY view & record data for their assigned sites.',
                'रोल-बेस्ड एक्सेस: सुपरवाइजर केवल अपनी असाइन की गई साइट्स ही देख सकते हैं।'
              )}
            </p>
            {canManageUsers && (
              <button
                type="button"
                onClick={openAddUser}
                className="px-4 py-2 rounded-lg bg-[#D4AF57] hover:bg-[#E2C26B] text-[#081426] font-semibold text-xs inline-flex items-center gap-1.5 cursor-pointer"
              >
                <Plus className="w-3.5 h-3.5" />
                Add User
              </button>
            )}
          </div>
          <div className="bg-[#11243B] border border-white/[0.08] rounded-xl overflow-x-auto">
            <table className="w-full text-sm text-left">
              <thead className="bg-[#0C1C33] text-xs text-[#9BB0C9] border-b border-white/[0.08]">
                <tr>
                  <th className="py-3 px-4">Name / Email</th>
                  <th className="py-3 px-4">Role</th>
                  <th className="py-3 px-4">Site Access Scope</th>
                  <th className="py-3 px-4">Status</th>
                  <th className="py-3 px-4 text-right">Action</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-white/[0.06]">
                {users.length === 0 ? (
                  <tr>
                    <td colSpan={5} className="py-8 text-center text-[#9BB0C9] text-xs">
                      Sign in as Owner to manage team users and site supervisor logins.
                    </td>
                  </tr>
                ) : (
                  users.map((u) => (
                    <tr key={u.id}>
                      <td className="py-3 px-4">
                        <p className="font-medium text-white">{u.name}</p>
                        <p className="text-xs text-[#6C839E]">{u.email}</p>
                      </td>
                      <td className="py-3 px-4 text-xs text-[#D4AF57]">{ROLE_LABELS[u.role][lang]}</td>
                      <td className="py-3 px-4 text-xs text-[#9BB0C9]">
                        {u.role === 'owner' || u.role === 'admin' || u.role === 'accountant'
                          ? 'All company sites'
                          : u.assignedSiteIds.length > 0
                            ? u.assignedSiteIds
                                .map((sid) => sites.find((s) => s.id === sid)?.name ?? sid)
                                .join(', ')
                            : 'All sites (read-only)'}
                      </td>
                      <td className={`py-3 px-4 text-xs ${u.active ? 'text-emerald-400' : 'text-red-400'}`}>
                        {u.active ? 'Active' : 'Disabled'}
                      </td>
                      <td className="py-3 px-4 text-right whitespace-nowrap">
                        {canManageUsers && (
                          <div className="inline-flex items-center gap-2">
                            <button
                              type="button"
                              onClick={() => openEditUser(u)}
                              title="Edit User"
                              className="p-1.5 text-[#9BB0C9] hover:text-white rounded hover:bg-white/5 cursor-pointer"
                            >
                              <Edit3 className="w-3.5 h-3.5" />
                            </button>
                            {u.id !== currentUser?.id && (
                              <>
                                <button
                                  type="button"
                                  onClick={() => void toggleUserActive(u)}
                                  className="text-xs text-[#9BB0C9] hover:text-white cursor-pointer"
                                >
                                  {u.active ? 'Disable' : 'Enable'}
                                </button>
                                <button
                                  type="button"
                                  onClick={() => setDeleteUserTarget(u)}
                                  title="Delete User"
                                  className="p-1.5 text-[#9BB0C9] hover:text-red-400 rounded hover:bg-white/5 cursor-pointer"
                                >
                                  <Trash2 className="w-3.5 h-3.5" />
                                </button>
                              </>
                            )}
                          </div>
                        )}
                      </td>
                    </tr>
                  ))
                )}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {tab === 'audit' && (
        <div className="space-y-4">
          <input
            type="text"
            value={auditQuery}
            onChange={(e) => setAuditQuery(e.target.value)}
            placeholder={pick(lang, 'Filter audit log by action, worker, or actor…', 'ऑडिट लॉग खोजें…')}
            className="w-full max-w-md px-3.5 py-2 rounded-lg bg-[#11243B] border border-white/[0.08] text-xs text-white"
          />
          <div className="bg-[#11243B] border border-white/[0.08] rounded-xl divide-y divide-white/[0.06] max-h-[60vh] overflow-y-auto">
            {filteredAudit.length === 0 ? (
              <p className="py-10 text-center text-xs text-[#9BB0C9]">No audit events found.</p>
            ) : (
              filteredAudit.map((l) => (
                <div key={l.id} className="px-5 py-3.5 text-xs space-y-1">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <span className="font-mono text-[#D4AF57]">{l.action}</span>
                    <span className="text-[#6C839E]">
                      {l.actorName} ({l.actorRole}) · {l.source} ·{' '}
                      {new Date(l.createdAt).toLocaleString('en-IN', { timeZone: 'Asia/Kolkata' })}
                    </span>
                  </div>
                  <p className="text-white text-sm">{l.summary}</p>
                </div>
              ))
            )}
          </div>
        </div>
      )}

      {tab === 'backup' && (
        <div className="grid grid-cols-1 md:grid-cols-2 gap-6">
          <div className="bg-[#11243B] border border-white/[0.08] rounded-xl p-6 space-y-4">
            <h3 className="font-display text-base font-semibold text-white">
              {pick(lang, 'Export Database Backup (JSON)', 'डेटाबेस बैकअप डाउनलोड करें')}
            </h3>
            <p className="text-xs text-[#9BB0C9] leading-relaxed">
              Downloads a complete snapshot of sites, workers, assignments, attendance, khata transactions, expenses, painting work entries, client bills, and audit logs. User password hashes are excluded for safety.
            </p>
            <button
              type="button"
              onClick={() => void downloadBackup()}
              className="px-4 py-2.5 rounded-lg bg-[#D4AF57] hover:bg-[#E2C26B] text-[#081426] font-semibold text-xs inline-flex items-center gap-2 cursor-pointer"
            >
              <Download className="w-4 h-4" />
              Download Backup JSON
            </button>
          </div>
          <div className="bg-[#11243B] border border-white/[0.08] rounded-xl p-6 space-y-4">
            <h3 className="font-display text-base font-semibold text-white">
              {pick(lang, 'Restore from Backup', 'बैकअप रिस्टोर करें')}
            </h3>
            <p className="text-xs text-[#9BB0C9] leading-relaxed">
              Owner-only validated restore. Preserves active server password hashes and security settings while restoring business collections atomically.
            </p>
            <label className="inline-flex items-center gap-2 px-4 py-2.5 rounded-lg border border-white/15 hover:bg-white/5 text-white text-xs font-medium cursor-pointer">
              <Upload className="w-4 h-4 text-[#D4AF57]" />
              Select Backup JSON File
              <input type="file" accept="application/json" onChange={restoreBackup} className="hidden" />
            </label>
          </div>
          <div className="md:col-span-2 bg-[#11243B] border border-red-500/25 rounded-xl p-6 flex flex-col sm:flex-row sm:items-center justify-between gap-4">
            <div className="space-y-1.5 max-w-xl">
              <h3 className="font-display text-base font-semibold text-red-300">
                {pick(lang, 'Reset All Business Data to 0,0', 'सारा बिज़नेस डेटा 0,0 (शून्य) करें')}
              </h3>
              <p className="text-xs text-[#9BB0C9] leading-relaxed">
                {pick(
                  lang,
                  'Owner-only action. Clears all workers, attendance, advances, salary payments, expenses, painting work entries, and client bills to 0 while keeping your company profile, sites, and user logins.',
                  'केवल Owner के लिए। सभी वर्कर, हाजिरी, एडवांस, सैलरी पेमेंट, खर्च, काम और क्लाइंट बिल को 0 कर देता है (कंपनी, साइट्स और लॉगिन सुरक्षित रहते हैं)।'
                )}
              </p>
            </div>
            <button
              type="button"
              onClick={() => {
                if (!token) {
                  onRequireAuth(pick(lang, 'Sign in as Owner to reset all data to 0,0.', 'सारा डेटा 0,0 करने के लिए Owner लॉगिन करें।'));
                  return;
                }
                setResetConfirmOpen(true);
              }}
              className="px-4 py-2.5 rounded-lg bg-red-600/90 hover:bg-red-500 text-white font-semibold text-xs inline-flex items-center gap-2 shrink-0 cursor-pointer"
            >
              <RotateCcw className="w-4 h-4" />
              {pick(lang, 'Reset All Data to 0,0', 'सारा डेटा 0,0 करें')}
            </button>
          </div>
        </div>
      )}

      {tab === 'guide' && (
        <div className="bg-[#11243B] border border-white/[0.08] rounded-xl p-6 space-y-5 text-sm leading-relaxed text-[#9BB0C9]">
          <h2 className="font-display text-lg font-semibold text-[#D4AF57]">
            साईं दुर्गा AI – JARVIS · हिंदी यूज़र मैनुअल (Quick Start)
          </h2>
          <div className="grid grid-cols-1 md:grid-cols-2 gap-6">
            <div className="space-y-2">
              <h3 className="font-semibold text-white">1. बोलकर कमांड कैसे दें (JARVIS Voice)</h3>
              <ul className="list-disc pl-5 space-y-1 text-xs">
                <li>हाजिरी: “राजू को प्रेजेंट करो” / “Raju ko half day karo” / “Aaj PMR site par kitne worker aaye?”</li>
                <li>एडवांस: “Raju ko 2000 rupaye advance diya” / “Is mahine sabse zyada advance kisne liya?”</li>
                <li>खाता: “Raju ka khata batao” / “Deepak ki salary kitni bani?”</li>
                <li>साइट व खर्च: “India Sia Prospera ka total expense batao”</li>
                <li>बिज़नेस: “Aaj ka business summary batao” / “Client se kitna payment pending hai?”</li>
              </ul>
            </div>
            <div className="space-y-2">
              <h3 className="font-semibold text-white">2. सुरक्षा और कन्फर्मेशन नियम</h3>
              <ul className="list-disc pl-5 space-y-1 text-xs">
                <li>कोई भी एडवांस, पेमेंट, खर्च या हाजिरी बिना <strong>Confirm</strong> बटन दबाए सेव नहीं होती।</li>
                <li>एक ही दिन, साइट और वर्कर की डुप्लीकेट हाजिरी अपने-आप रुकती है; सुधार करने पर पुराना व नया मान ऑडिट लॉग में सेव होता है।</li>
                <li>सुपरवाइजर लॉगिन केवल अपनी असाइन की गई साइट्स का ही डेटा देख व बदल सकता है।</li>
                <li>एडवांस को खर्च रजिस्टर में जोड़ने पर भी लाभ-हानि (P&amp;L) में डबल काउंट नहीं होता।</li>
              </ul>
            </div>
          </div>
        </div>
      )}

      {/* Add / Edit User Modal */}
      {userModalOpen && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-[#050D1A]/80 backdrop-blur-sm p-4">
          <div className="w-full max-w-md bg-[#11243B] border border-white/12 rounded-xl p-6 max-h-[90vh] overflow-y-auto">
            <div className="flex items-center justify-between mb-4">
              <h3 className="font-display text-lg font-semibold text-white">
                {editingUser ? pick(lang, `Edit ${editingUser.name}`, `${editingUser.name} बदलें`) : pick(lang, 'Create Team User', 'नया यूज़र जोड़ें')}
              </h3>
              <button type="button" onClick={() => setUserModalOpen(false)} className="p-1.5 text-[#9BB0C9] hover:text-white cursor-pointer">
                <X className="w-4 h-4" />
              </button>
            </div>
            <form onSubmit={saveUser} className="space-y-4 text-sm">
              <div>
                <label className="block text-xs text-[#9BB0C9] mb-1">Full Name *</label>
                <input
                  required
                  value={userForm.name}
                  onChange={(e) => setUserForm({ ...userForm, name: e.target.value })}
                  className="w-full px-3 py-2 rounded-lg bg-[#081426] border border-white/12 text-white"
                />
              </div>
              <div>
                <label className="block text-xs text-[#9BB0C9] mb-1">Email *</label>
                <input
                  type="email"
                  required
                  value={userForm.email}
                  onChange={(e) => setUserForm({ ...userForm, email: e.target.value })}
                  className="w-full px-3 py-2 rounded-lg bg-[#081426] border border-white/12 text-white"
                />
              </div>
              <div>
                <label className="block text-xs text-[#9BB0C9] mb-1">Phone</label>
                <input
                  value={userForm.phone}
                  onChange={(e) => setUserForm({ ...userForm, phone: e.target.value })}
                  className="w-full px-3 py-2 rounded-lg bg-[#081426] border border-white/12 text-white font-mono"
                />
              </div>
              <div>
                <label className="block text-xs text-[#9BB0C9] mb-1">
                  {editingUser ? 'New Password (optional, min 6 chars)' : 'Password (min 6 chars) *'}
                </label>
                <input
                  type="password"
                  required={!editingUser}
                  minLength={6}
                  value={userForm.password}
                  onChange={(e) => setUserForm({ ...userForm, password: e.target.value })}
                  className="w-full px-3 py-2 rounded-lg bg-[#081426] border border-white/12 text-white"
                />
              </div>
              <div>
                <label className="block text-xs text-[#9BB0C9] mb-1">Role *</label>
                <select
                  value={userForm.role}
                  disabled={editingUser?.id === currentUser?.id}
                  onChange={(e) => setUserForm({ ...userForm, role: e.target.value as UserRole })}
                  className="w-full px-3 py-2 rounded-lg bg-[#081426] border border-white/12 text-white disabled:opacity-60"
                >
                  {editingUser?.role === 'owner' && <option value="owner">Owner</option>}
                  <option value="supervisor">Supervisor (Assigned Sites Only)</option>
                  <option value="accountant">Accountant</option>
                  <option value="admin">Admin</option>
                  <option value="readonly">Read-only</option>
                </select>
              </div>
              {(userForm.role === 'supervisor' || userForm.role === 'readonly') && (
                <div>
                  <label className="block text-xs text-[#9BB0C9] mb-1.5">Assigned Sites</label>
                  <div className="space-y-1.5 bg-[#081426] p-3 rounded-lg border border-white/10">
                    {sites.map((s) => (
                      <label key={s.id} className="flex items-center gap-2 text-xs text-white cursor-pointer">
                        <input
                          type="checkbox"
                          checked={userForm.assignedSiteIds.includes(s.id)}
                          onChange={(e) =>
                            setUserForm((prev) => ({
                              ...prev,
                              assignedSiteIds: e.target.checked
                                ? [...prev.assignedSiteIds, s.id]
                                : prev.assignedSiteIds.filter((id) => id !== s.id),
                            }))
                          }
                          className="accent-[#D4AF57]"
                        />
                        {s.name}
                      </label>
                    ))}
                  </div>
                </div>
              )}
              <div className="flex justify-end gap-3 pt-2">
                <button
                  type="button"
                  onClick={() => setUserModalOpen(false)}
                  className="px-4 py-2 rounded-lg border border-white/12 text-[#9BB0C9] cursor-pointer"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={saving}
                  className="px-5 py-2 rounded-lg bg-[#D4AF57] text-[#081426] font-semibold cursor-pointer"
                >
                  {editingUser ? 'Save Changes' : 'Create User'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      <ConfirmModal
        open={Boolean(deleteUserTarget)}
        lang={lang}
        tone="danger"
        busy={saving}
        title={pick(lang, 'Delete Team User', 'टीम यूज़र हटाएं')}
        fields={
          deleteUserTarget
            ? [
                { label: 'Name', value: deleteUserTarget.name },
                { label: 'Email', value: deleteUserTarget.email },
                { label: 'Role', value: ROLE_LABELS[deleteUserTarget.role][lang] },
              ]
            : []
        }
        onCancel={() => setDeleteUserTarget(null)}
        onConfirm={() => void confirmDeleteUser()}
      />

      <ConfirmModal
        open={resetConfirmOpen}
        lang={lang}
        tone="danger"
        busy={saving}
        title={pick(lang, 'Confirm Reset All Data to 0,0', 'सारा डेटा 0,0 करने की पुष्टि करें')}
        description={pick(
          lang,
          'This will clear all workers, attendance, advances, payments, expenses, painting work entries, and client bills to 0.',
          'इससे सभी वर्कर, हाजिरी, एडवांस, पेमेंट, खर्च, पेंटिंग काम और क्लाइंट बिल शून्य (0) हो जाएंगे।'
        )}
        fields={[
          { label: pick(lang, 'Scope', 'दायरा'), value: pick(lang, 'All transactional & worker records', 'सभी लेन-देन व वर्कर रिकॉर्ड') },
          { label: pick(lang, 'Preserved', 'सुरक्षित रहेगा'), value: pick(lang, 'Company, Sites, User Accounts', 'कंपनी, साइट्स, लॉगिन') },
        ]}
        warning={pick(
          lang,
          'Tip: Download a JSON backup first if you ever want to restore previous records.',
          'सुझाव: यदि पुराना डेटा वापस चाहिए तो पहले JSON बैकअप डाउनलोड कर लें।'
        )}
        confirmLabel={pick(lang, 'Yes, Reset to 0,0', 'हाँ, 0,0 करें')}
        onConfirm={() => void handleResetZero()}
        onCancel={() => setResetConfirmOpen(false)}
      />
    </div>
  );
};
