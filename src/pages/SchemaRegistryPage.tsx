import React, { useEffect, useState } from 'react';
import { AlertTriangle, CheckCircle2, FileWarning, ShieldAlert } from 'lucide-react';
import { useCdc } from '../context/CdcContext';
import { cdcApi, extractApiError } from '../services/api';
import type { QuarantinedEvent, SchemaRegistryEntry } from '../types/cdc';
import { formatDateTime } from '../components/StatusIndicator';
import { RbacAlertBanner } from '../components/RbacAlertBanner';

export function SchemaRegistryPage() {
  const { refreshAll } = useCdc();
  const [data, setData] = useState<{
    sourceSchemaVersion: string;
    replicaSchemaVersion: string;
    compatibilityStatus: string;
    schemas: SchemaRegistryEntry[];
    quarantinedEvents: QuarantinedEvent[];
  } | null>(null);
  const [note, setNote] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  const loadSchema = async () => {
    try {
      const res = await cdcApi.getSchemaStatus();
      setData(res);
    } catch {
      // ignore transient load error
    }
  };

  useEffect(() => {
    void loadSchema();
  }, []);

  const handleInjectUnsupported = async () => {
    setError(null);
    setNote(null);
    try {
      await cdcApi.injectUnsupportedSchema('2.5.0-breaking');
      setNote('Injected event with unsupported schema 2.5.0-breaking. Compatibility gate quarantined it without advancing checkpoint.');
      await Promise.all([loadSchema(), refreshAll()]);
    } catch (err) {
      setError(extractApiError(err, 'Schema injection denied'));
    }
  };

  const handleResolve = async (eventId: string, action: 'skip' | 'approve_schema') => {
    setError(null);
    setNote(null);
    try {
      await cdcApi.resolveQuarantine(eventId, action);
      setNote(
        action === 'skip'
          ? 'Quarantined event skipped safely; stream resumed.'
          : 'Schema version approved in registry; event applied and stream resumed.'
      );
      await Promise.all([loadSchema(), refreshAll()]);
    } catch (err) {
      setError(extractApiError(err, 'Quarantine resolution denied'));
    }
  };

  const activeQuarantines = (data?.quarantinedEvents ?? []).filter((q) => q.status === 'QUARANTINED');

  return (
    <div className="space-y-6">
      <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3">
        <div>
          <h1 className="text-xl font-semibold tracking-tight">Schema Registry &amp; Compatibility Gate</h1>
          <p className="text-xs text-[#64748B] dark:text-[#94A3B8] mt-0.5">
            Prevents unsafe schema drift by quarantining incompatible events before replica mutation
          </p>
        </div>

        <button
          type="button"
          onClick={() => void handleInjectUnsupported()}
          className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-md text-xs font-medium border border-[#F59E0B]/50 text-[#D97706] dark:text-[#F59E0B] hover:bg-[#F59E0B]/10 self-start sm:self-auto"
        >
          <FileWarning className="w-3.5 h-3.5" />
          Inject Unsupported Schema Event (v2.5.0)
        </button>
      </div>

      {/* Schema KPIs */}
      <section className="grid grid-cols-1 sm:grid-cols-3 gap-4">
        <div className="p-4 rounded-md bg-[#FFFFFF] dark:bg-[#1B202B] border border-[#E2E8F0] dark:border-[#2A3140]">
          <div className="text-xs text-[#64748B] dark:text-[#94A3B8]">Source Schema Version</div>
          <div className="mt-1.5 text-xl font-mono font-semibold">{data?.sourceSchemaVersion ?? '1.0.0'}</div>
        </div>
        <div className="p-4 rounded-md bg-[#FFFFFF] dark:bg-[#1B202B] border border-[#E2E8F0] dark:border-[#2A3140]">
          <div className="text-xs text-[#64748B] dark:text-[#94A3B8]">Replica Schema Version</div>
          <div className="mt-1.5 text-xl font-mono font-semibold">{data?.replicaSchemaVersion ?? '1.0.0'}</div>
        </div>
        <div className="p-4 rounded-md bg-[#FFFFFF] dark:bg-[#1B202B] border border-[#E2E8F0] dark:border-[#2A3140]">
          <div className="text-xs text-[#64748B] dark:text-[#94A3B8]">Compatibility Gate</div>
          <div className="mt-1.5 flex items-center gap-2 text-sm font-semibold">
            {activeQuarantines.length > 0 ? (
              <>
                <ShieldAlert className="w-4 h-4 text-[#EF4444]" />
                <span className="text-[#DC2626] dark:text-[#EF4444]">{data?.compatibilityStatus}</span>
              </>
            ) : (
              <>
                <CheckCircle2 className="w-4 h-4 text-[#22C55E]" />
                <span className="text-[#16A34A] dark:text-[#22C55E]">Compatible</span>
              </>
            )}
          </div>
        </div>
      </section>

      <RbacAlertBanner message={error} onDismiss={() => setError(null)} />

      {note && (
        <div className="px-4 py-2.5 rounded-md bg-[#38BDF8]/10 border border-[#38BDF8]/30 text-xs text-[#0284C7] dark:text-[#38BDF8] flex items-center justify-between">
          <span>{note}</span>
          <button type="button" onClick={() => setNote(null)} className="underline">
            Dismiss
          </button>
        </div>
      )}

      {/* Quarantined Events */}
      <section className="rounded-md bg-[#FFFFFF] dark:bg-[#1B202B] border border-[#E2E8F0] dark:border-[#2A3140]">
        <div className="px-4 py-3 border-b border-[#E2E8F0] dark:border-[#2A3140] flex items-center justify-between">
          <h2 className="text-sm font-semibold">Quarantined Incompatible Events</h2>
          <span className="text-xs font-mono text-[#64748B] dark:text-[#94A3B8]">
            {activeQuarantines.length} active
          </span>
        </div>

        {(data?.quarantinedEvents ?? []).length === 0 ? (
          <div className="p-6 text-center text-xs text-[#64748B] dark:text-[#94A3B8]">
            No incompatible schema events detected. Use &ldquo;Inject Unsupported Schema Event&rdquo; above to test the compatibility gate.
          </div>
        ) : (
          <div className="divide-y divide-[#E2E8F0] dark:divide-[#2A3140]">
            {(data?.quarantinedEvents ?? []).map((q) => (
              <div key={q.event_id} className="p-4 flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3 text-xs">
                <div className="space-y-1">
                  <div className="flex items-center gap-2">
                    <AlertTriangle className={`w-4 h-4 ${q.status === 'QUARANTINED' ? 'text-[#EF4444]' : 'text-[#22C55E]'}`} />
                    <span className="font-mono font-semibold">
                      Seq #{q.sequence_number} · {q.table_name}.{q.record_id}
                    </span>
                    <span className="font-mono text-[#D97706] dark:text-[#F59E0B]">schema {q.schema_version}</span>
                    <span className="font-mono text-[#64748B] dark:text-[#94A3B8]">[{q.status}]</span>
                  </div>
                  <p className="text-[#64748B] dark:text-[#94A3B8]">{q.reason}</p>
                </div>

                {q.status === 'QUARANTINED' && (
                  <div className="flex items-center gap-2 shrink-0">
                    <button
                      type="button"
                      onClick={() => void handleResolve(q.event_id, 'skip')}
                      className="px-3 py-1.5 rounded-md text-xs font-medium border border-[#E2E8F0] dark:border-[#2A3140] hover:border-[#38BDF8]"
                    >
                      Quarantine &amp; Skip
                    </button>
                    <button
                      type="button"
                      onClick={() => void handleResolve(q.event_id, 'approve_schema')}
                      className="px-3 py-1.5 rounded-md text-xs font-medium bg-[#0284C7] dark:bg-[#38BDF8] text-white dark:text-[#0F1117]"
                    >
                      Approve Schema &amp; Resume
                    </button>
                  </div>
                )}
              </div>
            ))}
          </div>
        )}
      </section>

      {/* Supported Schema History */}
      <section className="rounded-md bg-[#FFFFFF] dark:bg-[#1B202B] border border-[#E2E8F0] dark:border-[#2A3140]">
        <div className="px-4 py-3 border-b border-[#E2E8F0] dark:border-[#2A3140] text-sm font-semibold">
          Registered Schema Versions
        </div>
        <div className="overflow-x-auto">
          <table className="w-full text-xs">
            <thead>
              <tr className="text-left text-[#64748B] dark:text-[#94A3B8] border-b border-[#E2E8F0] dark:border-[#2A3140]">
                <th className="py-2.5 px-4 font-medium">Version</th>
                <th className="py-2.5 px-4 font-medium">Status</th>
                <th className="py-2.5 px-4 font-medium">Compatible With</th>
                <th className="py-2.5 px-4 font-medium">Description</th>
                <th className="py-2.5 px-4 font-medium text-right">Applied At</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-[#E2E8F0] dark:divide-[#2A3140]">
              {(data?.schemas ?? []).map((s) => (
                <tr key={s.version}>
                  <td className="py-2.5 px-4 font-mono font-semibold">{s.version}</td>
                  <td className="py-2.5 px-4 font-mono text-[#22C55E]">{s.status}</td>
                  <td className="py-2.5 px-4 font-mono">{s.compatible_with}</td>
                  <td className="py-2.5 px-4 text-[#64748B] dark:text-[#94A3B8]">{s.description}</td>
                  <td className="py-2.5 px-4 font-mono tabular-nums text-right text-[#64748B] dark:text-[#94A3B8]">
                    {formatDateTime(s.applied_at)}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </section>
    </div>
  );
}
