import React from 'react';
import { AlertTriangle, CheckCircle2, X } from 'lucide-react';
import { pick } from '../shared/i18n';
import type { Language } from '../shared/types';

interface ConfirmModalProps {
  open: boolean;
  title: string;
  description?: string;
  fields: Array<{ label: string; value: string }>;
  warning?: string;
  tone?: 'gold' | 'danger';
  busy?: boolean;
  lang: Language;
  confirmLabel?: string;
  onConfirm: () => void;
  onCancel: () => void;
}

export const ConfirmModal: React.FC<ConfirmModalProps> = ({
  open,
  title,
  description,
  fields,
  warning,
  tone = 'gold',
  busy = false,
  lang,
  confirmLabel,
  onConfirm,
  onCancel,
}) => {
  if (!open) return null;

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-[#050D1A]/80 backdrop-blur-sm p-4">
      <div className="w-full max-w-md bg-[#11243B] border border-white/12 rounded-xl p-6 text-[#F5F7FA]">
        <div className="flex items-start justify-between gap-3 mb-4">
          <div className="flex items-center gap-2.5">
            {tone === 'danger' ? (
              <AlertTriangle className="w-5 h-5 text-red-400 shrink-0" />
            ) : (
              <CheckCircle2 className="w-5 h-5 text-[#D4AF57] shrink-0" />
            )}
            <h3 className="font-display text-base font-semibold">{title}</h3>
          </div>
          <button
            type="button"
            onClick={onCancel}
            disabled={busy}
            className="p-1.5 text-[#9BB0C9] hover:text-white rounded-lg hover:bg-white/5"
            aria-label="Cancel"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        {description && <p className="text-sm text-[#9BB0C9] mb-4">{description}</p>}

        <dl className="divide-y divide-white/8 border-y border-white/8 my-4">
          {fields.map((f, i) => (
            <div key={i} className="flex items-center justify-between gap-4 py-2.5 text-sm">
              <dt className="text-[#9BB0C9]">{f.label}</dt>
              <dd className="text-white font-medium text-right font-mono tabular-nums">{f.value}</dd>
            </div>
          ))}
        </dl>

        {warning && (
          <p className="text-xs text-amber-300 bg-amber-500/10 border border-amber-500/25 rounded-lg px-3 py-2 mb-4">
            {warning}
          </p>
        )}

        <div className="flex items-center justify-end gap-3 mt-5">
          <button
            type="button"
            onClick={onCancel}
            disabled={busy}
            className="px-4 py-2 text-sm text-[#9BB0C9] hover:text-white rounded-lg border border-white/12 hover:bg-white/5 transition-colors cursor-pointer"
          >
            {pick(lang, 'Cancel', 'रद्द करें')}
          </button>
          <button
            type="button"
            onClick={onConfirm}
            disabled={busy}
            className={`px-5 py-2 text-sm font-semibold rounded-lg transition-colors cursor-pointer disabled:opacity-50 ${
              tone === 'danger'
                ? 'bg-red-600 hover:bg-red-500 text-white'
                : 'bg-[#D4AF57] hover:bg-[#E2C26B] text-[#081426]'
            }`}
          >
            {busy
              ? pick(lang, 'Saving...', 'सेव हो रहा है...')
              : confirmLabel ?? pick(lang, 'Confirm & Save', 'पुष्टि करें व सेव करें')}
          </button>
        </div>
      </div>
    </div>
  );
};
