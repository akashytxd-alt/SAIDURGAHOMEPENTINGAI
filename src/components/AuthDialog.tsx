import React, { useState } from 'react';
import { Lock, ShieldCheck, X } from 'lucide-react';
import { apiRequest } from '../lib/api';
import { pick } from '../shared/i18n';
import type { Language, PublicUser } from '../shared/types';

interface AuthDialogProps {
  open: boolean;
  canClose: boolean;
  ownerClaimed: boolean;
  envPasscodeConfigured: boolean;
  lang: Language;
  reason?: string;
  onClose: () => void;
  onSuccess: (token: string, user: PublicUser) => void;
}

export const AuthDialog: React.FC<AuthDialogProps> = ({
  open,
  canClose,
  ownerClaimed,
  envPasscodeConfigured,
  lang,
  reason,
  onClose,
  onSuccess,
}) => {
  const showClaimDefault = !ownerClaimed && !envPasscodeConfigured;
  const [mode, setMode] = useState<'claim' | 'login'>(showClaimDefault ? 'claim' : 'login');
  const [name, setName] = useState('Sai Durga Owner');
  const [email, setEmail] = useState('owner@saidurgapainting.in');
  const [password, setPassword] = useState('');
  const [confirmPass, setConfirmPass] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  if (!open) return null;

  const isClaim = mode === 'claim' && showClaimDefault;

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    setError(null);
    if (isClaim && password !== confirmPass) {
      setError(pick(lang, 'Passwords do not match.', 'पासवर्ड मेल नहीं खा रहे हैं।'));
      return;
    }
    if (password.length < (isClaim ? 6 : 1)) {
      setError(pick(lang, 'Password must be at least 6 characters.', 'पासवर्ड कम से कम 6 अक्षरों का होना चाहिए।'));
      return;
    }
    setBusy(true);
    try {
      const endpoint = isClaim ? '/api/auth/claim-owner' : '/api/auth/login';
      const body = isClaim ? { name, email, password } : { email, password };
      const res = await apiRequest<{ token: string; user: PublicUser }>(endpoint, {
        method: 'POST',
        body,
      });
      setPassword('');
      setConfirmPass('');
      onSuccess(res.token, res.user);
    } catch (err: unknown) {
      setError(err instanceof Error ? err.message : 'Authentication failed.');
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-[#050D1A]/80 backdrop-blur-sm p-4">
      <div className="w-full max-w-md bg-[#11243B] border border-white/10 rounded-xl p-6 text-[#F5F7FA]">
        <div className="flex items-start justify-between gap-4 mb-5">
          <div className="flex items-center gap-3">
            <div className="w-10 h-10 rounded-lg bg-[#D4AF57]/15 border border-[#D4AF57]/30 flex items-center justify-center text-[#D4AF57]">
              {isClaim ? <ShieldCheck className="w-5 h-5" /> : <Lock className="w-5 h-5" />}
            </div>
            <div>
              <h2 className="font-display text-lg font-semibold leading-tight">
                {isClaim
                  ? pick(lang, 'Set Owner Password', 'ओनर पासवर्ड सेट करें')
                  : pick(lang, 'Sign In to ERP', 'ईआरपी लॉगिन')}
              </h2>
              <p className="text-xs text-[#9BB0C9] mt-0.5">Sai Durga Home Painting · Hyderabad</p>
            </div>
          </div>
          {canClose && (
            <button
              type="button"
              onClick={onClose}
              className="p-2 text-[#9BB0C9] hover:text-white rounded-lg hover:bg-white/5"
              aria-label="Close dialog"
            >
              <X className="w-4 h-4" />
            </button>
          )}
        </div>

        {reason && (
          <p className="text-xs text-[#E2C26B] bg-[#D4AF57]/10 border border-[#D4AF57]/25 rounded-lg px-3 py-2 mb-4">
            {reason}
          </p>
        )}

        {isClaim && (
          <p className="text-xs text-[#9BB0C9] leading-relaxed mb-4">
            {pick(
              lang,
              'First-time security setup: create the Owner password to unlock attendance marking, advances, billing, user roles, and JARVIS voice confirmations. Passwords are salted and hashed on the server.',
              'पहली बार सुरक्षा सेटअप: हाजिरी, एडवांस, बिलिंग, यूज़र रोल और जार्विस पुष्टि शुरू करने के लिए ओनर पासवर्ड सेट करें।'
            )}
          </p>
        )}

        <form onSubmit={handleSubmit} className="space-y-4">
          {isClaim && (
            <div>
              <label className="block text-xs text-[#9BB0C9] mb-1.5">
                {pick(lang, 'Owner Name', 'मालिक का नाम')}
              </label>
              <input
                type="text"
                required
                value={name}
                onChange={(e) => setName(e.target.value)}
                className="w-full px-3.5 py-2.5 rounded-lg bg-[#081426] border border-white/10 text-sm text-white focus:outline-none focus:border-[#D4AF57]"
              />
            </div>
          )}

          <div>
            <label className="block text-xs text-[#9BB0C9] mb-1.5">
              {pick(lang, 'Email Address', 'ईमेल पता')}
            </label>
            <input
              type="email"
              required
              value={email}
              onChange={(e) => setEmail(e.target.value)}
              className="w-full px-3.5 py-2.5 rounded-lg bg-[#081426] border border-white/10 text-sm text-white focus:outline-none focus:border-[#D4AF57]"
            />
          </div>

          <div>
            <label className="block text-xs text-[#9BB0C9] mb-1.5">
              {isClaim
                ? pick(lang, 'New Owner Password (min 6 chars)', 'नया पासवर्ड (कम से कम 6 अक्षर)')
                : pick(lang, 'Password / Passcode', 'पासवर्ड')}
            </label>
            <input
              type="password"
              required
              autoFocus
              value={password}
              onChange={(e) => setPassword(e.target.value)}
              placeholder="••••••••"
              className="w-full px-3.5 py-2.5 rounded-lg bg-[#081426] border border-white/10 text-sm text-white focus:outline-none focus:border-[#D4AF57]"
            />
          </div>

          {isClaim && (
            <div>
              <label className="block text-xs text-[#9BB0C9] mb-1.5">
                {pick(lang, 'Confirm Password', 'पासवर्ड दोहराएं')}
              </label>
              <input
                type="password"
                required
                value={confirmPass}
                onChange={(e) => setConfirmPass(e.target.value)}
                placeholder="••••••••"
                className="w-full px-3.5 py-2.5 rounded-lg bg-[#081426] border border-white/10 text-sm text-white focus:outline-none focus:border-[#D4AF57]"
              />
            </div>
          )}

          {error && (
            <p className="text-xs text-red-400 bg-red-500/10 border border-red-500/25 rounded-lg px-3 py-2">
              {error}
            </p>
          )}

          <button
            type="submit"
            disabled={busy}
            className="w-full py-2.5 px-4 rounded-lg bg-[#D4AF57] hover:bg-[#E2C26B] disabled:opacity-50 text-[#081426] font-semibold text-sm transition-colors cursor-pointer"
          >
            {busy
              ? pick(lang, 'Verifying...', 'जाँच हो रही है...')
              : isClaim
                ? pick(lang, 'Claim Owner Access', 'ओनर एक्सेस शुरू करें')
                : pick(lang, 'Sign In', 'लॉगिन करें')}
          </button>
        </form>

        {showClaimDefault && (
          <div className="mt-4 pt-3 border-t border-white/8 text-center">
            <button
              type="button"
              onClick={() => setMode(isClaim ? 'login' : 'claim')}
              className="text-xs text-[#9BB0C9] hover:text-[#D4AF57] transition-colors cursor-pointer"
            >
              {isClaim
                ? pick(lang, 'Already set a password? Sign In', 'पहले से पासवर्ड है? लॉगिन करें')
                : pick(lang, 'First time here? Set Owner Password', 'पहली बार? ओनर पासवर्ड सेट करें')}
            </button>
          </div>
        )}
      </div>
    </div>
  );
};
