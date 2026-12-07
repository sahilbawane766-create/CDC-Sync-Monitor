import React, { useEffect, useState } from 'react';
import { Lock, Shield, X } from 'lucide-react';
import { useCdc } from '../context/CdcContext';
import { extractApiError } from '../services/api';

export function RbacAuthModal() {
  const { rbacModalOpen, setRbacModalOpen, bootstrapRequired, bootstrapAdmin, login } = useCdc();
  const [mode, setMode] = useState<'bootstrap' | 'login'>(bootstrapRequired ? 'bootstrap' : 'login');
  const [email, setEmail] = useState('');
  const [displayName, setDisplayName] = useState('Infrastructure Admin');
  const [password, setPassword] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);

  useEffect(() => {
    if (rbacModalOpen) {
      setMode(bootstrapRequired ? 'bootstrap' : 'login');
      setError(null);
      setPassword('');
    }
  }, [rbacModalOpen, bootstrapRequired]);

  if (!rbacModalOpen) return null;

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    setSubmitting(true);
    try {
      if (mode === 'bootstrap') {
        await bootstrapAdmin({ email, displayName, password });
      } else {
        await login({ email, password });
      }
      setPassword('');
    } catch (err) {
      setError(extractApiError(err, 'Authentication failed'));
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div className="fixed inset-0 z-50 bg-black/65 flex items-center justify-center p-4" role="dialog" aria-modal="true" aria-labelledby="rbac-modal-title">
      <div className="w-full max-w-md rounded-md bg-[#FFFFFF] dark:bg-[#1B202B] border border-[#E2E8F0] dark:border-[#2A3140] p-5 space-y-4">
        <div className="flex items-start justify-between gap-3">
          <div className="flex items-center gap-2">
            {mode === 'bootstrap' ? (
              <Shield className="w-4 h-4 text-[#0284C7] dark:text-[#38BDF8]" />
            ) : (
              <Lock className="w-4 h-4 text-[#0284C7] dark:text-[#38BDF8]" />
            )}
            <h2 id="rbac-modal-title" className="text-sm font-semibold">
              {mode === 'bootstrap' ? 'Claim Initial Admin Account' : 'Operator & Admin Sign In'}
            </h2>
          </div>
          <button
            type="button"
            onClick={() => setRbacModalOpen(false)}
            aria-label="Close authentication modal"
            className="p-1 rounded text-[#64748B] hover:text-[#0F172A] dark:hover:text-[#F8FAFC]"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        {bootstrapRequired && (
          <div className="flex items-center gap-1 p-1 rounded bg-[#F1F5F9] dark:bg-[#0F1117] border border-[#E2E8F0] dark:border-[#2A3140]">
            <button
              type="button"
              onClick={() => {
                setMode('bootstrap');
                setError(null);
              }}
              className={`flex-1 py-1.5 rounded text-xs font-medium ${
                mode === 'bootstrap'
                  ? 'bg-[#FFFFFF] dark:bg-[#1B202B] text-[#0284C7] dark:text-[#38BDF8]'
                  : 'text-[#64748B] dark:text-[#94A3B8]'
              }`}
            >
              Claim Admin
            </button>
            <button
              type="button"
              onClick={() => {
                setMode('login');
                setError(null);
              }}
              className={`flex-1 py-1.5 rounded text-xs font-medium ${
                mode === 'login'
                  ? 'bg-[#FFFFFF] dark:bg-[#1B202B] text-[#0284C7] dark:text-[#38BDF8]'
                  : 'text-[#64748B] dark:text-[#94A3B8]'
              }`}
            >
              Sign In
            </button>
          </div>
        )}

        <p className="text-xs text-[#64748B] dark:text-[#94A3B8]">
          {mode === 'bootstrap'
            ? 'No Admin account has been claimed yet. Set your Admin credentials to unlock source mutations, worker controls, and RBAC user management.'
            : 'Sign in with an Admin, Operator, or Viewer account. Session tokens are kept in memory only and verified server-side.'}
        </p>

        {error && (
          <div className="px-3 py-2 rounded bg-[#EF4444]/10 border border-[#EF4444]/30 text-xs text-[#DC2626] dark:text-[#EF4444]">
            {error}
          </div>
        )}

        <form onSubmit={(e) => void handleSubmit(e)} className="space-y-3">
          <div>
            <label htmlFor="rbac-email" className="block text-xs font-medium mb-1">
              Email Address
            </label>
            <input
              id="rbac-email"
              type="email"
              required
              value={email}
              onChange={(e) => setEmail(e.target.value)}
              placeholder="admin@cdc.local"
              className="w-full px-3 py-2 rounded-md text-xs bg-[#F8FAFC] dark:bg-[#0F1117] border border-[#E2E8F0] dark:border-[#2A3140]"
            />
          </div>

          {mode === 'bootstrap' && (
            <div>
              <label htmlFor="rbac-display-name" className="block text-xs font-medium mb-1">
                Display Name
              </label>
              <input
                id="rbac-display-name"
                type="text"
                required
                value={displayName}
                onChange={(e) => setDisplayName(e.target.value)}
                className="w-full px-3 py-2 rounded-md text-xs bg-[#F8FAFC] dark:bg-[#0F1117] border border-[#E2E8F0] dark:border-[#2A3140]"
              />
            </div>
          )}

          <div>
            <label htmlFor="rbac-password" className="block text-xs font-medium mb-1">
              Password {mode === 'bootstrap' ? '(min 8 characters)' : ''}
            </label>
            <input
              id="rbac-password"
              type="password"
              required
              minLength={mode === 'bootstrap' ? 8 : 1}
              value={password}
              onChange={(e) => setPassword(e.target.value)}
              placeholder="••••••••"
              className="w-full px-3 py-2 rounded-md text-xs bg-[#F8FAFC] dark:bg-[#0F1117] border border-[#E2E8F0] dark:border-[#2A3140]"
            />
          </div>

          <div className="flex items-center justify-end gap-2 pt-2">
            <button
              type="button"
              onClick={() => setRbacModalOpen(false)}
              className="px-3 py-1.5 rounded-md text-xs border border-[#E2E8F0] dark:border-[#2A3140]"
            >
              Cancel
            </button>
            <button
              type="submit"
              disabled={submitting}
              className="px-4 py-1.5 rounded-md text-xs font-medium bg-[#0284C7] dark:bg-[#38BDF8] text-white dark:text-[#0F1117] disabled:opacity-50"
            >
              {submitting
                ? 'Verifying...'
                : mode === 'bootstrap'
                  ? 'Claim Admin Account'
                  : 'Sign In'}
            </button>
          </div>
        </form>
      </div>
    </div>
  );
}
