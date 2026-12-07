import React, { useEffect, useState } from 'react';
import { ArrowDown, ArrowRight, CheckCircle2, Clock, Pause, Play, Plus, Trash2, XCircle } from 'lucide-react';
import { useCdc } from '../context/CdcContext';
import { cdcApi, extractApiError } from '../services/api';
import type { CdcTableName } from '../types/cdc';
import { formatDateTime, formatTimestamp, HealthStatusLabel } from '../components/StatusIndicator';
import { RbacAlertBanner } from '../components/RbacAlertBanner';

export function ReplicationPage() {
  const { replication, refreshAll } = useCdc();
  const [activeTable, setActiveTable] = useState<CdcTableName>('products');
  const [sourceRows, setSourceRows] = useState<Array<Record<string, unknown>>>([]);
  const [replicaRows, setReplicaRows] = useState<Array<Record<string, unknown>>>([]);
  const [showTombstones, setShowTombstones] = useState(true);
  const [feedback, setFeedback] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  const loadTables = async () => {
    try {
      const [src, rep] = await Promise.all([
        cdcApi.getSourceRecords(activeTable, 25),
        cdcApi.getReplicaRecords(activeTable, 25, showTombstones),
      ]);
      setSourceRows(src);
      setReplicaRows(rep);
    } catch {
      // ignore transient
    }
  };

  useEffect(() => {
    void loadTables();
  }, [activeTable, showTombstones, replication?.currentCheckpointSeq, replication?.pendingCount]);

  const handleInsertSampleProduct = async () => {
    setError(null);
    setFeedback(null);
    try {
      const res = await cdcApi.insertProduct({
        name: `Cluster Switch ${Math.floor(100 + Math.random() * 900)}`,
        category: 'Networking',
        price: Number((120 + Math.random() * 200).toFixed(2)),
        quantity: 15,
      });
      setFeedback(`Inserted ${res.record.id} (v1) into cdc_source.`);
      await refreshAll();
      await loadTables();
    } catch (err) {
      setError(extractApiError(err, 'Source insert denied'));
    }
  };

  const handleUpdateProduct = async (row: Record<string, unknown>) => {
    setError(null);
    setFeedback(null);
    try {
      const id = String(row.id);
      const nextPrice = Number((Number(row.price) + 10).toFixed(2));
      const res = await cdcApi.updateProduct(id, { price: nextPrice });
      setFeedback(`Updated ${id} to v${res.record.version} (price $${nextPrice}) in cdc_source.`);
      await refreshAll();
      await loadTables();
    } catch (err) {
      setError(extractApiError(err, 'Source update denied'));
    }
  };

  const handleDeleteProduct = async (id: string) => {
    setError(null);
    setFeedback(null);
    try {
      const res = await cdcApi.deleteProduct(id);
      setFeedback(`Deleted ${id} (tombstone v${res.record.version}) in cdc_source.`);
      await refreshAll();
      await loadTables();
    } catch (err) {
      setError(extractApiError(err, 'Source delete denied'));
    }
  };

  const stages = replication?.pipelineStages ?? [];

  return (
    <div className="space-y-6">
      <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3">
        <div>
          <h1 className="text-xl font-semibold tracking-tight">Replication Monitor</h1>
          <p className="text-xs text-[#64748B] dark:text-[#94A3B8] mt-0.5">
            Real-time worker telemetry, pipeline stage tracing, and source-to-replica inspection
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          {replication?.paused ? (
            <button
              type="button"
              onClick={async () => {
                setError(null);
                try {
                  await cdcApi.resumeReplication();
                  await refreshAll();
                } catch (err) {
                  setError(extractApiError(err, 'Resume replication denied'));
                }
              }}
              className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-md text-xs font-medium bg-[#22C55E] text-[#0F1117] whitespace-nowrap"
            >
              <Play className="w-3.5 h-3.5" />
              Resume Replication
            </button>
          ) : (
            <button
              type="button"
              onClick={async () => {
                setError(null);
                try {
                  await cdcApi.pauseReplication();
                  await refreshAll();
                } catch (err) {
                  setError(extractApiError(err, 'Pause replication denied'));
                }
              }}
              className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-md text-xs font-medium border border-[#E2E8F0] dark:border-[#2A3140] bg-[#FFFFFF] dark:bg-[#1B202B] whitespace-nowrap"
            >
              <Pause className="w-3.5 h-3.5 text-[#F59E0B]" />
              Pause Replication
            </button>
          )}
        </div>
      </div>

      <RbacAlertBanner message={error} onDismiss={() => setError(null)} />

      {/* Status Matrix */}
      <section className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-5 gap-4">
        <div className="p-4 rounded-md bg-[#FFFFFF] dark:bg-[#1B202B] border border-[#E2E8F0] dark:border-[#2A3140]">
          <div className="text-xs text-[#64748B] dark:text-[#94A3B8]">Source Connection</div>
          <div className="mt-1.5 text-sm font-mono font-semibold text-[#0F172A] dark:text-[#F8FAFC]">
            {replication?.sourceConnected ? 'CONNECTED · cdc_source' : 'DISCONNECTED'}
          </div>
          <div className="mt-1 text-[11px] text-[#64748B] dark:text-[#94A3B8]">Authoritative Read/Write</div>
        </div>

        <div className="p-4 rounded-md bg-[#FFFFFF] dark:bg-[#1B202B] border border-[#E2E8F0] dark:border-[#2A3140]">
          <div className="text-xs text-[#64748B] dark:text-[#94A3B8]">Replica Connection</div>
          <div className="mt-1.5 text-sm font-mono font-semibold text-[#0F172A] dark:text-[#F8FAFC]">
            {replication?.replicaConnected ? 'CONNECTED · cdc_replica' : 'DISCONNECTED'}
          </div>
          <div className="mt-1 text-[11px] text-[#64748B] dark:text-[#94A3B8]">Read-Only Analytics Target</div>
        </div>

        <div className="p-4 rounded-md bg-[#FFFFFF] dark:bg-[#1B202B] border border-[#E2E8F0] dark:border-[#2A3140]">
          <div className="text-xs text-[#64748B] dark:text-[#94A3B8]">Worker Status</div>
          <div className="mt-1.5">{replication && <HealthStatusLabel status={replication.health} />}</div>
          <div className="mt-1.5 text-[11px] font-mono text-[#64748B] dark:text-[#94A3B8]">
            Poll {replication?.pollIntervalMs ?? 400}ms · Batch {replication?.batchSize ?? 50}
          </div>
        </div>

        <div className="p-4 rounded-md bg-[#FFFFFF] dark:bg-[#1B202B] border border-[#E2E8F0] dark:border-[#2A3140]">
          <div className="text-xs text-[#64748B] dark:text-[#94A3B8]">Checkpoint &amp; Pending</div>
          <div className="mt-1.5 text-lg font-mono tabular-nums font-semibold">
            #{replication?.currentCheckpointSeq ?? 0}
            <span className="text-xs font-normal text-[#64748B] dark:text-[#94A3B8] ml-2">
              ({replication?.pendingCount ?? 0} pending)
            </span>
          </div>
          <div className="mt-1 text-[11px] font-mono text-[#64748B] dark:text-[#94A3B8]">
            Last sync: {formatTimestamp(replication?.lastSyncAt)}
          </div>
        </div>

        <div className="p-4 rounded-md bg-[#FFFFFF] dark:bg-[#1B202B] border border-[#E2E8F0] dark:border-[#2A3140]">
          <div className="text-xs text-[#64748B] dark:text-[#94A3B8]">Replication Latency</div>
          <div className="mt-1.5 text-lg font-mono tabular-nums font-semibold">
            {replication?.avgLatencyMs ?? 0} ms avg
          </div>
          <div className="mt-1 text-[11px] font-mono tabular-nums text-[#64748B] dark:text-[#94A3B8]">
            Max: {replication?.maxLatencyMs ?? 0} ms
          </div>
        </div>
      </section>

      {/* 6-Stage Replication Pipeline Timeline */}
      <section className="p-5 rounded-md bg-[#FFFFFF] dark:bg-[#1B202B] border border-[#E2E8F0] dark:border-[#2A3140]">
        <div className="flex items-center justify-between mb-4">
          <div>
            <h2 className="text-sm font-semibold">End-to-End Replication Pipeline</h2>
            <p className="text-xs text-[#64748B] dark:text-[#94A3B8] mt-0.5">
              Live stage progression from source commit through durable checkpoint acknowledgement
            </p>
          </div>
          <span className="text-xs font-mono text-[#64748B] dark:text-[#94A3B8]">
            Latest seq #{String((replication?.latestSourceEvent as Record<string, unknown> | null)?.sequence_number ?? replication?.currentCheckpointSeq ?? 0)}
          </span>
        </div>

        <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-6 gap-3">
          {stages.map((st, idx) => {
            const Icon =
              st.status === 'completed'
                ? CheckCircle2
                : st.status === 'failed' || st.status === 'blocked'
                  ? XCircle
                  : Clock;
            const color =
              st.status === 'completed'
                ? 'text-[#16A34A] dark:text-[#22C55E]'
                : st.status === 'failed' || st.status === 'blocked'
                  ? 'text-[#DC2626] dark:text-[#EF4444]'
                  : st.status === 'active'
                    ? 'text-[#0284C7] dark:text-[#38BDF8]'
                    : 'text-[#64748B] dark:text-[#94A3B8]';

            return (
              <div
                key={st.stage}
                className="p-3 rounded-md bg-[#F8FAFC] dark:bg-[#0F1117] border border-[#E2E8F0] dark:border-[#2A3140] flex flex-col justify-between"
              >
                <div>
                  <div className="flex items-center justify-between gap-2">
                    <span className="text-[11px] font-mono text-[#64748B] dark:text-[#94A3B8]">0{idx + 1}</span>
                    <Icon className={`w-4 h-4 ${color}`} />
                  </div>
                  <div className="mt-2 text-xs font-semibold">{st.label}</div>
                  <p className="mt-1 text-[11px] text-[#64748B] dark:text-[#94A3B8]">{st.detail}</p>
                </div>
                <div className="mt-3 pt-2 border-t border-[#E2E8F0] dark:border-[#2A3140] flex items-center justify-between text-[11px] font-mono tabular-nums text-[#64748B] dark:text-[#94A3B8]">
                  <span>{st.status.toUpperCase()}</span>
                  <span>{formatTimestamp(st.timestamp)}</span>
                </div>
              </div>
            );
          })}
        </div>
      </section>

      {feedback && (
        <div className="px-4 py-2.5 rounded-md bg-[#38BDF8]/10 border border-[#38BDF8]/30 text-xs text-[#0284C7] dark:text-[#38BDF8] flex items-center justify-between">
          <span>{feedback}</span>
          <button type="button" onClick={() => setFeedback(null)} className="underline">
            Dismiss
          </button>
        </div>
      )}

      {/* Live Source vs Replica Dual-Database Explorer */}
      <section className="rounded-md bg-[#FFFFFF] dark:bg-[#1B202B] border border-[#E2E8F0] dark:border-[#2A3140]">
        <div className="px-4 py-3 border-b border-[#E2E8F0] dark:border-[#2A3140] flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3">
          <div className="flex items-center gap-2">
            <h2 className="text-sm font-semibold">Live Dual-Database Table Comparison</h2>
            <div className="flex items-center gap-1 p-1 rounded-md bg-[#F1F5F9] dark:bg-[#0F1117] border border-[#E2E8F0] dark:border-[#2A3140]">
              {(['products', 'customers', 'orders'] as CdcTableName[]).map((tbl) => (
                <button
                  key={tbl}
                  type="button"
                  onClick={() => setActiveTable(tbl)}
                  className={`px-2.5 py-1 rounded text-xs font-mono transition-colors ${
                    activeTable === tbl
                      ? 'bg-[#FFFFFF] dark:bg-[#1B202B] text-[#0284C7] dark:text-[#38BDF8] font-medium'
                      : 'text-[#64748B] dark:text-[#94A3B8]'
                  }`}
                >
                  {tbl}
                </button>
              ))}
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <label className="inline-flex items-center gap-1.5 text-xs text-[#64748B] dark:text-[#94A3B8] cursor-pointer">
              <input
                type="checkbox"
                checked={showTombstones}
                onChange={(e) => setShowTombstones(e.target.checked)}
                className="rounded border-[#2A3140]"
              />
              Show replica tombstones
            </label>
            {activeTable === 'products' && (
              <button
                type="button"
                onClick={() => void handleInsertSampleProduct()}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-md text-xs font-medium bg-[#0284C7] dark:bg-[#38BDF8] text-white dark:text-[#0F1117] whitespace-nowrap"
              >
                <Plus className="w-3.5 h-3.5" />
                Insert Sample Product
              </button>
            )}
          </div>
        </div>

        <div className="grid grid-cols-1 xl:grid-cols-2 divide-y xl:divide-y-0 xl:divide-x divide-[#E2E8F0] dark:divide-[#2A3140]">
          {/* Source Table */}
          <div className="p-4">
            <div className="flex items-center justify-between mb-2">
              <span className="text-xs font-semibold font-mono text-[#0284C7] dark:text-[#38BDF8]">
                cdc_source.{activeTable} (Authoritative)
              </span>
              <span className="text-[11px] font-mono text-[#64748B] dark:text-[#94A3B8]">
                Top {sourceRows.length} active
              </span>
            </div>
            <div className="overflow-x-auto">
              <table className="w-full text-xs">
                <thead>
                  <tr className="text-left text-[#64748B] dark:text-[#94A3B8] border-b border-[#E2E8F0] dark:border-[#2A3140]">
                    <th className="py-2 pr-2 font-medium">ID</th>
                    <th className="py-2 pr-2 font-medium">Summary</th>
                    <th className="py-2 pr-2 font-medium text-right">Ver</th>
                    <th className="py-2 font-medium text-right">Mutate</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-[#E2E8F0] dark:divide-[#2A3140]">
                  {sourceRows.slice(0, 10).map((row) => (
                    <tr key={String(row.id)}>
                      <td className="py-2 pr-2 font-mono">{String(row.id)}</td>
                      <td className="py-2 pr-2 truncate max-w-[180px]">
                        {activeTable === 'products'
                          ? `${String(row.name)} · $${Number(row.price).toFixed(2)}`
                          : activeTable === 'customers'
                            ? `${String(row.name)} · ${String(row.tier)}`
                            : `${String(row.customer_id)} · $${Number(row.total_amount).toFixed(2)}`}
                      </td>
                      <td className="py-2 pr-2 font-mono tabular-nums text-right">v{String(row.version)}</td>
                      <td className="py-2 text-right whitespace-nowrap space-x-1">
                        {activeTable === 'products' && (
                          <>
                            <button
                              type="button"
                              onClick={() => void handleUpdateProduct(row)}
                              className="px-2 py-0.5 rounded border border-[#E2E8F0] dark:border-[#2A3140] hover:border-[#38BDF8] text-[11px]"
                            >
                              +$10
                            </button>
                            <button
                              type="button"
                              onClick={() => void handleDeleteProduct(String(row.id))}
                              aria-label={`Delete product ${String(row.id)}`}
                              className="p-1 rounded border border-[#E2E8F0] dark:border-[#2A3140] hover:border-[#EF4444] text-[#DC2626] dark:text-[#EF4444] inline-flex align-middle"
                            >
                              <Trash2 className="w-3 h-3" />
                            </button>
                          </>
                        )}
                        {activeTable !== 'products' && (
                          <span className="text-[11px] font-mono text-[#64748B] dark:text-[#94A3B8]">
                            {formatDateTime(String(row.updated_at))}
                          </span>
                        )}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>

          {/* Replica Table */}
          <div className="p-4">
            <div className="flex items-center justify-between mb-2">
              <span className="text-xs font-semibold font-mono text-[#16A34A] dark:text-[#22C55E]">
                cdc_replica.{activeTable} (Read-Only Analytics)
              </span>
              <span className="text-[11px] font-mono text-[#64748B] dark:text-[#94A3B8]">
                Top {replicaRows.length} rows
              </span>
            </div>
            <div className="overflow-x-auto">
              <table className="w-full text-xs">
                <thead>
                  <tr className="text-left text-[#64748B] dark:text-[#94A3B8] border-b border-[#E2E8F0] dark:border-[#2A3140]">
                    <th className="py-2 pr-2 font-medium">ID</th>
                    <th className="py-2 pr-2 font-medium">Summary</th>
                    <th className="py-2 pr-2 font-medium text-right">Ver</th>
                    <th className="py-2 font-medium text-right">State</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-[#E2E8F0] dark:divide-[#2A3140]">
                  {replicaRows.slice(0, 10).map((row) => {
                    const isDeleted = Number(row.is_deleted) === 1;
                    return (
                      <tr key={String(row.id)} className={isDeleted ? 'opacity-60' : ''}>
                        <td className="py-2 pr-2 font-mono">{String(row.id)}</td>
                        <td className="py-2 pr-2 truncate max-w-[180px]">
                          {activeTable === 'products'
                            ? `${String(row.name)} · $${Number(row.price).toFixed(2)}`
                            : activeTable === 'customers'
                              ? `${String(row.name)} · ${String(row.tier)}`
                              : `${String(row.customer_id)} · $${Number(row.total_amount).toFixed(2)}`}
                        </td>
                        <td className="py-2 pr-2 font-mono tabular-nums text-right">v{String(row.version)}</td>
                        <td className="py-2 text-right font-mono text-[11px]">
                          {isDeleted ? (
                            <span className="text-[#DC2626] dark:text-[#EF4444]">TOMBSTONE</span>
                          ) : (
                            <span className="text-[#16A34A] dark:text-[#22C55E]">ACTIVE</span>
                          )}
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          </div>
        </div>
      </section>
    </div>
  );
}
