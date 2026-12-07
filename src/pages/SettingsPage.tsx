import React, { useEffect, useState } from 'react';
import { Lock, RotateCcw, Save, Shield, Trash2, UserPlus } from 'lucide-react';
import { useCdc } from '../context/CdcContext';
import { cdcApi, extractApiError } from '../services/api';
import type { RbacAuditEntry, RbacPermission, RbacRole, RbacUser } from '../types/cdc';
import { formatDateTime } from '../components/StatusIndicator';

const ALL_PERMISSIONS: Array<{ key: RbacPermission; label: string }> = [
  { key: 'telemetry:read', label: 'View Dashboards & Telemetry' },
  { key: 'replica:read', label: 'Query Analytics Replica' },
  { key: 'replication:control', label: 'Pause / Resume Worker' },
  { key: 'recovery:operate', label: 'Simulate Failures & Recover' },
  { key: 'reconciliation:run', label: 'Run 4-Level Reconciliation' },
  { key: 'schema:resolve', label: 'Resolve Quarantined Schemas' },
  { key: 'benchmark:run', label: 'Execute 1,000-Change Benchmark' },
  { key: 'source:write', label: 'Mutate Authoritative Source DB' },
  { key: 'settings:write', label: 'Update Config & Reset Baseline' },
  { key: 'rbac:manage', label: 'Manage RBAC Users & Roles' },
];

export function SettingsPage() {
  const { refreshAll, auth, roleMatrix, hasPermission, setRbacModalOpen, bootstrapRequired } = useCdc();
  const [pollIntervalMs, setPollIntervalMs] = useState('400');
  const [batchSize, setBatchSize] = useState('50');
  const [environment, setEnvironment] = useState('local-dual-db');
  const [driverInfo, setDriverInfo] = useState<{
    driver: string;
    sourceDb: { name: string; mode: string; connected: boolean };
    replicaDb: { name: string; mode: string; connected: boolean };
  } | null>(null);
  const [savedMsg, setSavedMsg] = useState<string | null>(null);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  // RBAC Admin State
  const [users, setUsers] = useState<RbacUser[]>([]);
  const [auditEntries, setAuditEntries] = useState<RbacAuditEntry[]>([]);
  const [newUserForm, setNewUserForm] = useState({
    email: '',
    displayName: '',
    role: 'Operator' as RbacRole,
    password: '',
  });

  const canManageRbac = hasPermission('rbac:manage');

  const loadRbacData = async () => {
    if (!canManageRbac) {
      setUsers([]);
      setAuditEntries([]);
      return;
    }
    try {
      const [u, a] = await Promise.all([cdcApi.rbac.listUsers(), cdcApi.rbac.getAuditLog(30)]);
      setUsers(u);
      setAuditEntries(a);
    } catch {
      // ignore if permission changed
    }
  };

  useEffect(() => {
    void cdcApi.getSettings().then((s) => {
      setPollIntervalMs(String(s.pollIntervalMs));
      setBatchSize(String(s.batchSize));
      setEnvironment(s.environment);
      setDriverInfo({ driver: s.driver, sourceDb: s.sourceDb, replicaDb: s.replicaDb });
    });
  }, []);

  useEffect(() => {
    void loadRbacData();
  }, [canManageRbac, auth.userId]);

  const handleSave = async (e: React.FormEvent) => {
    e.preventDefault();
    setErrorMsg(null);
    setSavedMsg(null);
    try {
      await cdcApi.updateSettings({
        pollIntervalMs: Number(pollIntervalMs),
        batchSize: Number(batchSize),
        environment,
      });
      await refreshAll();
      setSavedMsg('Worker configuration updated.');
    } catch (err) {
      setErrorMsg(extractApiError(err));
      await loadRbacData();
    }
  };

  const handleReset = async () => {
    setErrorMsg(null);
    setSavedMsg(null);
    try {
      await cdcApi.resetBaseline();
      await refreshAll();
      setSavedMsg('Reset and reseeded clean 165-record baseline across both databases.');
    } catch (err) {
      setErrorMsg(extractApiError(err));
      await loadRbacData();
    }
  };

  const handleCreateUser = async (e: React.FormEvent) => {
    e.preventDefault();
    setErrorMsg(null);
    setSavedMsg(null);
    try {
      const created = await cdcApi.rbac.createUser(newUserForm);
      setNewUserForm({ email: '', displayName: '', role: 'Operator', password: '' });
      setSavedMsg(`Created ${created.role} account for ${created.email}.`);
      await loadRbacData();
    } catch (err) {
      setErrorMsg(extractApiError(err));
    }
  };

  const handleRoleChange = async (userId: string, role: RbacRole) => {
    setErrorMsg(null);
    setSavedMsg(null);
    try {
      const updated = await cdcApi.rbac.updateUserRole(userId, role);
      setSavedMsg(`Updated ${updated.email} to role ${updated.role}.`);
      await loadRbacData();
    } catch (err) {
      setErrorMsg(extractApiError(err));
    }
  };

  const handleDeleteUser = async (userId: string, email: string) => {
    setErrorMsg(null);
    setSavedMsg(null);
    try {
      await cdcApi.rbac.deleteUser(userId);
      setSavedMsg(`Removed RBAC user ${email}.`);
      await loadRbacData();
    } catch (err) {
      setErrorMsg(extractApiError(err));
    }
  };

  return (
    <div className="space-y-6 max-w-5xl">
      <div>
        <h1 className="text-xl font-semibold tracking-tight">Settings &amp; Access Control</h1>
        <p className="text-xs text-[#64748B] dark:text-[#94A3B8] mt-0.5">
          Isolated database connections, worker tuning, role-based access control, and security audit trail
        </p>
      </div>

      {savedMsg && (
        <div className="px-4 py-2.5 rounded-md bg-[#22C55E]/10 border border-[#22C55E]/30 text-xs text-[#16A34A] dark:text-[#22C55E] flex items-center justify-between">
          <span>{savedMsg}</span>
          <button type="button" onClick={() => setSavedMsg(null)} className="underline">
            Dismiss
          </button>
        </div>
      )}

      {errorMsg && (
        <div className="px-4 py-2.5 rounded-md bg-[#EF4444]/10 border border-[#EF4444]/30 text-xs text-[#DC2626] dark:text-[#EF4444] flex items-center justify-between">
          <span>{errorMsg}</span>
          <button type="button" onClick={() => setErrorMsg(null)} className="underline">
            Dismiss
          </button>
        </div>
      )}

      {/* Database Isolation Overview */}
      <section className="grid grid-cols-1 md:grid-cols-2 gap-4">
        <div className="p-4 rounded-md bg-[#FFFFFF] dark:bg-[#1B202B] border border-[#E2E8F0] dark:border-[#2A3140] space-y-2">
          <div className="text-xs font-mono text-[#0284C7] dark:text-[#38BDF8]">SOURCE DATABASE</div>
          <div className="text-sm font-semibold">{driverInfo?.sourceDb.name ?? 'cdc_source'}</div>
          <p className="text-xs text-[#64748B] dark:text-[#94A3B8]">{driverInfo?.sourceDb.mode}</p>
          <div className="text-xs font-mono">
            Engine: {driverInfo?.driver ?? 'sqlite-dual-instance'} · Status:{' '}
            {driverInfo?.sourceDb.connected ? 'CONNECTED' : 'DISCONNECTED'}
          </div>
        </div>

        <div className="p-4 rounded-md bg-[#FFFFFF] dark:bg-[#1B202B] border border-[#E2E8F0] dark:border-[#2A3140] space-y-2">
          <div className="text-xs font-mono text-[#16A34A] dark:text-[#22C55E]">REPLICA DATABASE</div>
          <div className="text-sm font-semibold">{driverInfo?.replicaDb.name ?? 'cdc_replica'}</div>
          <p className="text-xs text-[#64748B] dark:text-[#94A3B8]">{driverInfo?.replicaDb.mode}</p>
          <div className="text-xs font-mono">
            Engine: {driverInfo?.driver ?? 'sqlite-dual-instance'} · Status:{' '}
            {driverInfo?.replicaDb.connected ? 'CONNECTED' : 'DISCONNECTED'}
          </div>
        </div>
      </section>

      {/* Worker Tuning Form */}
      <form
        onSubmit={(e) => void handleSave(e)}
        className="p-5 rounded-md bg-[#FFFFFF] dark:bg-[#1B202B] border border-[#E2E8F0] dark:border-[#2A3140] space-y-4"
      >
        <div className="flex items-center justify-between gap-2">
          <h2 className="text-sm font-semibold">Replication Worker Parameters</h2>
          <span className="text-[11px] font-mono text-[#64748B] dark:text-[#94A3B8]">Requires: Admin</span>
        </div>
        <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
          <div>
            <label htmlFor="cfg-env" className="block text-xs font-medium mb-1">
              Environment Profile
            </label>
            <select
              id="cfg-env"
              value={environment}
              onChange={(e) => setEnvironment(e.target.value)}
              className="w-full px-3 py-2 rounded-md text-xs font-mono bg-[#F8FAFC] dark:bg-[#0F1117] border border-[#E2E8F0] dark:border-[#2A3140]"
            >
              <option value="local-dual-db">local-dual-db</option>
              <option value="docker-pg-dual">docker-pg-dual</option>
              <option value="staging-cluster">staging-cluster</option>
            </select>
          </div>

          <div>
            <label htmlFor="cfg-poll" className="block text-xs font-medium mb-1">
              Poll Interval (ms)
            </label>
            <input
              id="cfg-poll"
              type="number"
              min="100"
              max="10000"
              value={pollIntervalMs}
              onChange={(e) => setPollIntervalMs(e.target.value)}
              className="w-full px-3 py-2 rounded-md text-xs font-mono bg-[#F8FAFC] dark:bg-[#0F1117] border border-[#E2E8F0] dark:border-[#2A3140]"
            />
          </div>

          <div>
            <label htmlFor="cfg-batch" className="block text-xs font-medium mb-1">
              Batch Size (events/poll)
            </label>
            <input
              id="cfg-batch"
              type="number"
              min="1"
              max="500"
              value={batchSize}
              onChange={(e) => setBatchSize(e.target.value)}
              className="w-full px-3 py-2 rounded-md text-xs font-mono bg-[#F8FAFC] dark:bg-[#0F1117] border border-[#E2E8F0] dark:border-[#2A3140]"
            />
          </div>
        </div>

        <div className="flex flex-wrap items-center justify-between gap-3 pt-2 border-t border-[#E2E8F0] dark:border-[#2A3140]">
          <button
            type="button"
            onClick={() => void handleReset()}
            className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-md text-xs font-medium border border-[#EF4444]/40 text-[#DC2626] dark:text-[#EF4444] hover:bg-[#EF4444]/10"
          >
            <RotateCcw className="w-3.5 h-3.5" />
            Reset &amp; Reseed Baseline (165 Records)
          </button>

          <button
            type="submit"
            className="inline-flex items-center gap-1.5 px-4 py-2 rounded-md text-xs font-medium bg-[#0284C7] dark:bg-[#38BDF8] text-white dark:text-[#0F1117]"
          >
            <Save className="w-3.5 h-3.5" />
            Save Configuration
          </button>
        </div>
      </form>

      {/* Role-Based Access Control (RBAC) */}
      <section className="p-5 rounded-md bg-[#FFFFFF] dark:bg-[#1B202B] border border-[#E2E8F0] dark:border-[#2A3140] space-y-5">
        <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-2 pb-3 border-b border-[#E2E8F0] dark:border-[#2A3140]">
          <div className="flex items-center gap-2">
            <Shield className="w-4 h-4 text-[#0284C7] dark:text-[#38BDF8]" />
            <div>
              <h2 className="text-sm font-semibold">Role-Based Access Control (RBAC)</h2>
              <p className="text-xs text-[#64748B] dark:text-[#94A3B8]">
                Active session: <span className="font-mono">{auth.email}</span> · Role:{' '}
                <span className="font-mono font-semibold">{auth.role}</span>
              </p>
            </div>
          </div>

          <button
            type="button"
            onClick={() => setRbacModalOpen(true)}
            className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-md text-xs font-medium border border-[#E2E8F0] dark:border-[#2A3140] hover:border-[#38BDF8] self-start sm:self-auto"
          >
            <Lock className="w-3.5 h-3.5" />
            {bootstrapRequired ? 'Claim Admin Account' : auth.authenticated ? 'Switch Account' : 'Sign In'}
          </button>
        </div>

        {/* Permissions Matrix */}
        <div>
          <h3 className="text-xs font-semibold mb-2">Role Permissions Matrix</h3>
          <div className="overflow-x-auto">
            <table className="w-full text-xs">
              <thead>
                <tr className="text-left text-[#64748B] dark:text-[#94A3B8] border-b border-[#E2E8F0] dark:border-[#2A3140]">
                  <th className="py-2 pr-4 font-medium">Permission</th>
                  <th className="py-2 px-3 font-medium text-center">Viewer</th>
                  <th className="py-2 px-3 font-medium text-center">Operator</th>
                  <th className="py-2 px-3 font-medium text-center">Admin</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[#E2E8F0] dark:divide-[#2A3140]">
                {ALL_PERMISSIONS.map((perm) => (
                  <tr key={perm.key}>
                    <td className="py-2 pr-4">
                      <span className="font-medium">{perm.label}</span>
                      <span className="ml-2 font-mono text-[11px] text-[#64748B] dark:text-[#94A3B8]">
                        {perm.key}
                      </span>
                    </td>
                    {(['Viewer', 'Operator', 'Admin'] as RbacRole[]).map((role) => {
                      const granted = roleMatrix ? roleMatrix[role]?.includes(perm.key) : false;
                      return (
                        <td key={role} className="py-2 px-3 text-center font-mono">
                          {granted ? (
                            <span className="text-[#16A34A] dark:text-[#22C55E]">ALLOW</span>
                          ) : (
                            <span className="text-[#94A3B8]">DENY</span>
                          )}
                        </td>
                      );
                    })}
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>

        {/* User Management (Admin Only) */}
        {canManageRbac ? (
          <div className="pt-4 border-t border-[#E2E8F0] dark:border-[#2A3140] space-y-4">
            <h3 className="text-xs font-semibold">Manage Operator Accounts</h3>
            <form onSubmit={(e) => void handleCreateUser(e)} className="grid grid-cols-1 sm:grid-cols-5 gap-2">
              <input
                type="email"
                required
                placeholder="operator@cdc.local"
                value={newUserForm.email}
                onChange={(e) => setNewUserForm({ ...newUserForm, email: e.target.value })}
                className="px-2.5 py-2 rounded-md text-xs bg-[#F8FAFC] dark:bg-[#0F1117] border border-[#E2E8F0] dark:border-[#2A3140]"
              />
              <input
                type="text"
                required
                placeholder="Display Name"
                value={newUserForm.displayName}
                onChange={(e) => setNewUserForm({ ...newUserForm, displayName: e.target.value })}
                className="px-2.5 py-2 rounded-md text-xs bg-[#F8FAFC] dark:bg-[#0F1117] border border-[#E2E8F0] dark:border-[#2A3140]"
              />
              <select
                aria-label="New user role"
                value={newUserForm.role}
                onChange={(e) => setNewUserForm({ ...newUserForm, role: e.target.value as RbacRole })}
                className="px-2.5 py-2 rounded-md text-xs font-mono bg-[#F8FAFC] dark:bg-[#0F1117] border border-[#E2E8F0] dark:border-[#2A3140]"
              >
                <option value="Viewer">Viewer</option>
                <option value="Operator">Operator</option>
                <option value="Admin">Admin</option>
              </select>
              <input
                type="password"
                required
                minLength={8}
                placeholder="Password (min 8)"
                value={newUserForm.password}
                onChange={(e) => setNewUserForm({ ...newUserForm, password: e.target.value })}
                className="px-2.5 py-2 rounded-md text-xs bg-[#F8FAFC] dark:bg-[#0F1117] border border-[#E2E8F0] dark:border-[#2A3140]"
              />
              <button
                type="submit"
                className="inline-flex items-center justify-center gap-1.5 px-3 py-2 rounded-md text-xs font-medium bg-[#0284C7] dark:bg-[#38BDF8] text-white dark:text-[#0F1117] whitespace-nowrap"
              >
                <UserPlus className="w-3.5 h-3.5" />
                Add User
              </button>
            </form>

            <div className="overflow-x-auto">
              <table className="w-full text-xs">
                <thead>
                  <tr className="text-left text-[#64748B] dark:text-[#94A3B8] border-b border-[#E2E8F0] dark:border-[#2A3140]">
                    <th className="py-2 pr-3 font-medium">Email</th>
                    <th className="py-2 pr-3 font-medium">Name</th>
                    <th className="py-2 pr-3 font-medium">Role</th>
                    <th className="py-2 pr-3 font-medium">Created</th>
                    <th className="py-2 font-medium text-right">Actions</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-[#E2E8F0] dark:divide-[#2A3140]">
                  {users.map((u) => (
                    <tr key={u.id}>
                      <td className="py-2 pr-3 font-mono">{u.email}</td>
                      <td className="py-2 pr-3">{u.display_name}</td>
                      <td className="py-2 pr-3">
                        <select
                          aria-label={`Role for ${u.email}`}
                          value={u.role}
                          disabled={u.id === auth.userId}
                          onChange={(e) => void handleRoleChange(u.id, e.target.value as RbacRole)}
                          className="px-2 py-1 rounded text-xs font-mono bg-[#F8FAFC] dark:bg-[#0F1117] border border-[#E2E8F0] dark:border-[#2A3140] disabled:opacity-60"
                        >
                          <option value="Viewer">Viewer</option>
                          <option value="Operator">Operator</option>
                          <option value="Admin">Admin</option>
                        </select>
                      </td>
                      <td className="py-2 pr-3 font-mono tabular-nums text-[#64748B] dark:text-[#94A3B8]">
                        {formatDateTime(u.created_at)}
                      </td>
                      <td className="py-2 text-right">
                        {u.id === auth.userId ? (
                          <span className="text-[11px] font-mono text-[#64748B] dark:text-[#94A3B8]">Current Session</span>
                        ) : (
                          <button
                            type="button"
                            onClick={() => void handleDeleteUser(u.id, u.email)}
                            aria-label={`Delete user ${u.email}`}
                            className="p-1 rounded border border-[#E2E8F0] dark:border-[#2A3140] hover:border-[#EF4444] text-[#DC2626] dark:text-[#EF4444]"
                          >
                            <Trash2 className="w-3.5 h-3.5" />
                          </button>
                        )}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>

            {/* RBAC Audit Log */}
            <div className="pt-3 border-t border-[#E2E8F0] dark:border-[#2A3140]">
              <h3 className="text-xs font-semibold mb-2">RBAC Access Audit Log</h3>
              <div className="max-h-56 overflow-y-auto divide-y divide-[#E2E8F0] dark:divide-[#2A3140] border border-[#E2E8F0] dark:border-[#2A3140] rounded-md">
                {auditEntries.map((entry) => (
                  <div key={entry.id} className="px-3 py-2 flex items-start justify-between gap-3 text-xs">
                    <div className="min-w-0">
                      <div className="flex items-center gap-2 font-mono text-[11px]">
                        <span
                          className={
                            entry.outcome === 'DENIED'
                              ? 'text-[#DC2626] dark:text-[#EF4444] font-semibold'
                              : entry.outcome === 'ALLOWED'
                                ? 'text-[#16A34A] dark:text-[#22C55E] font-semibold'
                                : 'text-[#0284C7] dark:text-[#38BDF8] font-semibold'
                          }
                        >
                          {entry.outcome}
                        </span>
                        <span className="text-[#0F172A] dark:text-[#F8FAFC]">{entry.action}</span>
                        <span className="text-[#64748B] dark:text-[#94A3B8]">
                          by {entry.actor_email} ({entry.actor_role})
                        </span>
                      </div>
                      <p className="text-[#64748B] dark:text-[#94A3B8] mt-0.5">{entry.detail}</p>
                    </div>
                    <span className="font-mono tabular-nums text-[11px] text-[#64748B] dark:text-[#94A3B8] shrink-0">
                      {formatDateTime(entry.created_at)}
                    </span>
                  </div>
                ))}
              </div>
            </div>
          </div>
        ) : (
          <div className="p-4 rounded-md bg-[#F8FAFC] dark:bg-[#0F1117] border border-[#E2E8F0] dark:border-[#2A3140] text-xs text-[#64748B] dark:text-[#94A3B8] flex items-center justify-between gap-3">
            <span>
              Sign in with an <strong className="text-[#0F172A] dark:text-[#F8FAFC]">Admin</strong> account to create
              Viewer/Operator/Admin users, modify roles, and inspect the RBAC security audit log.
            </span>
          </div>
        )}
      </section>
    </div>
  );
}
