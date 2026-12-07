import React, { useState } from 'react';
import {
  AlertOctagon,
  CheckCircle2,
  DatabaseZap,
  Pause,
  Play,
  RefreshCw,
  RotateCcw,
  ShieldCheck,
  Zap,
} from 'lucide-react';
import { useCdc } from '../context/CdcContext';
import { cdcApi, extractApiError } from '../services/api';
import { formatTimestamp } from '../components/StatusIndicator';
import { RbacAlertBanner } from '../components/RbacAlertBanner';
import type { ReconciliationReport } from '../types/cdc';

export function RecoveryPage() {
  const { replication, overview, refreshAll } = useCdc();
  const [busy, setBusy] = useState(false);
  const [statusMessage, setStatusMessage] = useState<string | null>(null);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);
  const [verifyReport, setVerifyReport] = useState<ReconciliationReport | null>(null);

  const runAction = async (label: string, fn: () => Promise<unknown>) => {
    setBusy(true);
    setErrorMessage(null);
    setStatusMessage(null);
    try {
      await fn();
      await refreshAll();
      setStatusMessage(label);
    } catch (err) {
      setErrorMessage(extractApiError(err, 'Recovery action denied'));
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="space-y-6">
      <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3">
        <div>
          <h1 className="text-xl font-semibold tracking-tight">Failure Simulation &amp; Recovery</h1>
          <p className="text-xs text-[#64748B] dark:text-[#94A3B8] mt-0.5">
            Interrupt worker execution, queue real source changes, simulate crash-before-ack, and verify consistent catch-up
          </p>
        </div>
      </div>

      {/* Live Snapshot Strip */}
      <section className="grid grid-cols-2 lg:grid-cols-5 gap-4">
        <div className="p-4 rounded-md bg-[#FFFFFF] dark:bg-[#1B202B] border border-[#E2E8F0] dark:border-[#2A3140]">
          <div className="text-xs text-[#64748B] dark:text-[#94A3B8]">Source Records</div>
          <div className="mt-1 text-xl font-mono tabular-nums font-semibold">{overview?.sourceRecords ?? 0}</div>
        </div>
        <div className="p-4 rounded-md bg-[#FFFFFF] dark:bg-[#1B202B] border border-[#E2E8F0] dark:border-[#2A3140]">
          <div className="text-xs text-[#64748B] dark:text-[#94A3B8]">Replica Records</div>
          <div className="mt-1 text-xl font-mono tabular-nums font-semibold">{overview?.replicaRecords ?? 0}</div>
        </div>
        <div className="p-4 rounded-md bg-[#FFFFFF] dark:bg-[#1B202B] border border-[#E2E8F0] dark:border-[#2A3140]">
          <div className="text-xs text-[#64748B] dark:text-[#94A3B8]">Pending Events</div>
          <div className="mt-1 text-xl font-mono tabular-nums font-semibold text-[#D97706] dark:text-[#F59E0B]">
            {replication?.pendingCount ?? 0}
          </div>
        </div>
        <div className="p-4 rounded-md bg-[#FFFFFF] dark:bg-[#1B202B] border border-[#E2E8F0] dark:border-[#2A3140]">
          <div className="text-xs text-[#64748B] dark:text-[#94A3B8]">Checkpoint</div>
          <div className="mt-1 text-xl font-mono tabular-nums font-semibold text-[#0284C7] dark:text-[#38BDF8]">
            #{replication?.currentCheckpointSeq ?? 0}
          </div>
        </div>
        <div className="p-4 rounded-md bg-[#FFFFFF] dark:bg-[#1B202B] border border-[#E2E8F0] dark:border-[#2A3140]">
          <div className="text-xs text-[#64748B] dark:text-[#94A3B8]">Crash-Before-Ack</div>
          <div className="mt-1 text-sm font-mono font-semibold">
            {replication?.crashBeforeAckArmed ? 'ARMED (Next Event)' : 'Disarmed'}
          </div>
        </div>
      </section>

      <RbacAlertBanner message={errorMessage} onDismiss={() => setErrorMessage(null)} />

      {statusMessage && (
        <div className="px-4 py-2.5 rounded-md bg-[#38BDF8]/10 border border-[#38BDF8]/30 text-xs text-[#0284C7] dark:text-[#38BDF8] flex items-center justify-between">
          <span>{statusMessage}</span>
          <button type="button" onClick={() => setStatusMessage(null)} className="underline">
            Dismiss
          </button>
        </div>
      )}

      {/* Operator Control Matrix */}
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
        <section className="p-5 rounded-md bg-[#FFFFFF] dark:bg-[#1B202B] border border-[#E2E8F0] dark:border-[#2A3140] space-y-4">
          <h2 className="text-sm font-semibold">Operator Simulation Controls</h2>
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
            <button
              type="button"
              disabled={busy}
              onClick={() => void runAction('Replication worker paused.', () => cdcApi.pauseReplication())}
              className="inline-flex items-center justify-center gap-2 px-3 py-2.5 rounded-md text-xs font-medium border border-[#E2E8F0] dark:border-[#2A3140] hover:border-[#F59E0B] disabled:opacity-50"
            >
              <Pause className="w-3.5 h-3.5 text-[#F59E0B]" />
              Pause Replication
            </button>

            <button
              type="button"
              disabled={busy}
              onClick={() => void runAction('Replication worker resumed.', () => cdcApi.resumeReplication())}
              className="inline-flex items-center justify-center gap-2 px-3 py-2.5 rounded-md text-xs font-medium bg-[#22C55E] text-[#0F1117] disabled:opacity-50"
            >
              <Play className="w-3.5 h-3.5" />
              Resume Replication
            </button>

            <button
              type="button"
              disabled={busy}
              onClick={() =>
                void runAction('Simulated immediate worker failure.', () => cdcApi.simulateFailure('immediate'))
              }
              className="inline-flex items-center justify-center gap-2 px-3 py-2.5 rounded-md text-xs font-medium border border-[#EF4444]/40 text-[#DC2626] dark:text-[#EF4444] hover:bg-[#EF4444]/10 disabled:opacity-50"
            >
              <AlertOctagon className="w-3.5 h-3.5" />
              Simulate Worker Failure
            </button>

            <button
              type="button"
              disabled={busy}
              onClick={() =>
                void runAction(
                  'Armed crash-before-ack: next event will commit to replica then crash before checkpoint.',
                  () => cdcApi.simulateFailure('crash_before_ack')
                )
              }
              className="inline-flex items-center justify-center gap-2 px-3 py-2.5 rounded-md text-xs font-medium border border-[#F59E0B]/40 text-[#D97706] dark:text-[#F59E0B] hover:bg-[#F59E0B]/10 disabled:opacity-50"
            >
              <Zap className="w-3.5 h-3.5" />
              Arm Crash-Before-Ack
            </button>

            <button
              type="button"
              disabled={busy}
              onClick={() =>
                void runAction('Simulated Source DB disconnect.', () => cdcApi.simulateDisconnect('source'))
              }
              className="inline-flex items-center justify-center gap-2 px-3 py-2.5 rounded-md text-xs font-medium border border-[#E2E8F0] dark:border-[#2A3140] hover:border-[#EF4444] disabled:opacity-50"
            >
              <DatabaseZap className="w-3.5 h-3.5 text-[#EF4444]" />
              Simulate Source Disconnect
            </button>

            <button
              type="button"
              disabled={busy}
              onClick={() =>
                void runAction('Simulated Replica DB disconnect.', () => cdcApi.simulateDisconnect('replica'))
              }
              className="inline-flex items-center justify-center gap-2 px-3 py-2.5 rounded-md text-xs font-medium border border-[#E2E8F0] dark:border-[#2A3140] hover:border-[#EF4444] disabled:opacity-50"
            >
              <DatabaseZap className="w-3.5 h-3.5 text-[#EF4444]" />
              Simulate Replica Disconnect
            </button>

            <button
              type="button"
              disabled={busy}
              onClick={() =>
                void runAction('Reconnected Source & Replica and resumed worker.', () => cdcApi.reconnectAndResume())
              }
              className="inline-flex items-center justify-center gap-2 px-3 py-2.5 rounded-md text-xs font-medium border border-[#38BDF8]/40 text-[#0284C7] dark:text-[#38BDF8] hover:bg-[#38BDF8]/10 disabled:opacity-50"
            >
              <RefreshCw className="w-3.5 h-3.5" />
              Reconnect &amp; Resume
            </button>

            <button
              type="button"
              disabled={busy}
              onClick={() =>
                void runAction('Replayed pending events from last checkpoint.', () => cdcApi.replayPending())
              }
              className="inline-flex items-center justify-center gap-2 px-3 py-2.5 rounded-md text-xs font-medium border border-[#E2E8F0] dark:border-[#2A3140] hover:border-[#38BDF8] disabled:opacity-50"
            >
              <RotateCcw className="w-3.5 h-3.5" />
              Replay Pending Events
            </button>
          </div>

          <div className="pt-3 border-t border-[#E2E8F0] dark:border-[#2A3140] flex flex-col sm:flex-row gap-2.5">
            <button
              type="button"
              disabled={busy}
              onClick={() =>
                void runAction(
                  'Executed 10 inserts, 5 updates, and 3 deletes on cdc_source.',
                  () => cdcApi.runScenario1053()
                )
              }
              className="flex-1 px-3.5 py-2 rounded-md text-xs font-medium bg-[#0284C7] dark:bg-[#38BDF8] text-white dark:text-[#0F1117] disabled:opacity-50 whitespace-nowrap"
            >
              Run 10 / 5 / 3 Change Batch
            </button>

            <button
              type="button"
              disabled={busy}
              onClick={async () => {
                setBusy(true);
                setErrorMessage(null);
                setStatusMessage(null);
                try {
                  const res = await cdcApi.verifyRecovery();
                  setVerifyReport(res.reconciliation);
                  await refreshAll();
                  setStatusMessage(
                    `Recovery Verification: ${res.reconciliation.overall_status} (${res.reconciliation.matching_records} matching, ${res.reconciliation.mismatched_records} mismatched).`
                  );
                } catch (err) {
                  setErrorMessage(extractApiError(err, 'Recovery verification denied'));
                } finally {
                  setBusy(false);
                }
              }}
              className="flex-1 inline-flex items-center justify-center gap-1.5 px-3.5 py-2 rounded-md text-xs font-medium border border-[#22C55E]/50 text-[#16A34A] dark:text-[#22C55E] hover:bg-[#22C55E]/10 disabled:opacity-50 whitespace-nowrap"
            >
              <ShieldCheck className="w-3.5 h-3.5" />
              Run Recovery Verification
            </button>
          </div>
        </section>

        {/* Recovery Timeline */}
        <section className="p-5 rounded-md bg-[#FFFFFF] dark:bg-[#1B202B] border border-[#E2E8F0] dark:border-[#2A3140] flex flex-col">
          <div className="flex items-center justify-between mb-3">
            <h2 className="text-sm font-semibold">Recovery Execution Timeline</h2>
            <span className="text-xs font-mono text-[#64748B] dark:text-[#94A3B8]">
              {replication?.recoveryTimeline.length ?? 0} actions
            </span>
          </div>

          {verifyReport && (
            <div className="mb-3 p-3 rounded bg-[#22C55E]/10 border border-[#22C55E]/30 text-xs flex items-center justify-between">
              <div className="flex items-center gap-2 font-medium text-[#16A34A] dark:text-[#22C55E]">
                <CheckCircle2 className="w-4 h-4" />
                <span>
                  Verified: {verifyReport.overall_status} · {verifyReport.total_source_records} src /{' '}
                  {verifyReport.total_replica_records} rep
                </span>
              </div>
              <span className="font-mono text-[11px]">{verifyReport.report_id}</span>
            </div>
          )}

          <div className="flex-1 max-h-80 overflow-y-auto divide-y divide-[#E2E8F0] dark:divide-[#2A3140]">
            {(replication?.recoveryTimeline ?? []).length === 0 ? (
              <div className="py-10 text-center text-xs text-[#64748B] dark:text-[#94A3B8]">
                Trigger a pause, disconnect, or scenario batch to inspect live recovery steps.
              </div>
            ) : (
              (replication?.recoveryTimeline ?? []).map((item, i) => (
                <div key={`${item.timestamp}-${i}`} className="py-2.5 flex items-start justify-between gap-3 text-xs">
                  <div>
                    <div className="font-semibold text-[#0F172A] dark:text-[#F8FAFC]">{item.step}</div>
                    <p className="text-[#64748B] dark:text-[#94A3B8] mt-0.5">{item.detail}</p>
                  </div>
                  <span className="font-mono tabular-nums text-[11px] text-[#64748B] dark:text-[#94A3B8] shrink-0">
                    {formatTimestamp(item.timestamp)}
                  </span>
                </div>
              ))
            )}
          </div>
        </section>
      </div>
    </div>
  );
}
