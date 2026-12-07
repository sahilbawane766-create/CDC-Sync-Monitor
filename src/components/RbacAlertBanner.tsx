import React from 'react';
import { Lock } from 'lucide-react';
import { useCdc } from '../context/CdcContext';

interface RbacAlertBannerProps {
  message: string | null;
  onDismiss: () => void;
}

export function RbacAlertBanner({ message, onDismiss }: RbacAlertBannerProps) {
  const { auth, bootstrapRequired, setRbacModalOpen } = useCdc();
  if (!message) return null;

  return (
    <div
      role="alert"
      className="px-4 py-2.5 rounded-md bg-[#EF4444]/10 border border-[#EF4444]/30 text-xs text-[#DC2626] dark:text-[#EF4444] flex flex-col sm:flex-row sm:items-center sm:justify-between gap-2"
    >
      <div className="flex items-center gap-2 min-w-0">
        <Lock className="w-3.5 h-3.5 shrink-0" />
        <span className="break-words">{message}</span>
      </div>
      <div className="flex items-center gap-3 shrink-0 self-end sm:self-auto">
        {!auth.authenticated && (
          <button
            type="button"
            onClick={() => setRbacModalOpen(true)}
            className="px-2.5 py-1 rounded bg-[#0284C7] dark:bg-[#38BDF8] text-white dark:text-[#0F1117] font-medium whitespace-nowrap"
          >
            {bootstrapRequired ? 'Claim Admin Access' : 'Sign In'}
          </button>
        )}
        <button type="button" onClick={onDismiss} className="underline whitespace-nowrap">
          Dismiss
        </button>
      </div>
    </div>
  );
}
