import React, { useEffect, useState } from 'react';
import {
  Area,
  AreaChart,
  Bar,
  BarChart,
  CartesianGrid,
  Line,
  LineChart,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from 'recharts';
import { Pause, Play, Plus, RefreshCw, ShieldCheck } from 'lucide-react';
import { useCdc } from '../context/CdcContext';
import { cdcApi, extractApiError } from '../services/api';
import type { DashboardMetrics } from '../types/cdc';
import { formatTimestamp, HealthStatusLabel } from '../components/StatusIndicator';
import { RbacAlertBanner } from '../components/RbacAlertBanner';

export function OverviewPage() {
  const { overview, activity, refreshAll, theme } = useCdc();
  const [metrics, setMetrics] = useState<DashboardMetrics | null>(null);
  const [showInsertModal, setShowInsertModal] = useState(false);
  const [productForm, setProductForm] = useState({ name: '', category: 'Compute', price: '149.00', quantity: '24' });
  const [submitting, setSubmitting] = useState(false);
  const [actionMessage, setActionMessage] = useState<string | null>(null);
  const [actionError, setActionError] = useState<string | null>(null);

  const loadMetrics = async () => {
    try {
      const m = await cdcApi.getMetrics();
      setMetrics(m);
    } catch {
      // Ignore transient load error
    }
  };

  useEffect(() => {
    void loadMetrics();
    const t = setInterval(() => void loadMetrics(), 4000);
    return () => clearInterval(t);
  }, []);

  const handleTogglePause = async () => {
    if (!overview) return;
    setActionError(null);
    setActionMessage(null);
    try {
      if (overview.paused) {
        await cdcApi.resumeReplication();
      } else {
        await cdcApi.pauseReplication();
      }
      await Promise.all([refreshAll(), loadMetrics()]);
    } catch (err) {
      setActionError(extractApiError(err, 'Replication control denied'));
    }
  };

  const handleQuickInsert = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!productForm.name.trim()) return;
    setSubmitting(true);
    setActionError(null);
    setActionMessage(null);
    try {
      await cdcApi.insertProduct({
        name: productForm.name.trim(),
        category: productForm.category,
        price: Number(productForm.price),
        quantity: Number(productForm.quantity),
      });
      setProductForm({ name: '', category: 'Compute', price: '149.00', quantity: '24' });
      setShowInsertModal(false);
      setActionMessage('Inserted product into cdc_source and captured transactional CDC event.');
      await Promise.all([refreshAll(), loadMetrics()]);
    } catch (err) {
      setShowInsertModal(false);
      setActionError(extractApiError(err, 'Source mutation denied'));
    } finally {
      setSubmitting(false);
    }
  };

  const chartGridColor = theme === 'dark' ? '#2A3140' : '#E2E8F0';
  const chartTextColor = theme === 'dark' ? '#94A3B8' : '#64748B';
  const tooltipBg = theme === 'dark' ? '#151922' : '#FFFFFF';
  const tooltipBorder = theme === 'dark' ? '#2A3140' : '#E2E8F0';

  const timeseries = (metrics?.timeseries ?? []).map((item) => ({
    ...item,
    time: formatTimestamp(item.recorded_at),
  }));

  const opData = metrics?.operationDistribution ?? [];
  const tableComparison = overview?.tableComparison ?? [];

  return (
    <div className="space-y-6">
      {/* Page Action Header */}
      <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3">
        <div>
          <h1 className="text-xl font-semibold tracking-tight text-[#0F172A] dark:text-[#F8FAFC]">
            Replication Overview
          </h1>
          <p className="text-xs text-[#64748B] dark:text-[#94A3B8] mt-0.5">
            Authoritative source <span className="font-mono">cdc_source</span> to analytics replica{' '}
            <span className="font-mono">cdc_replica</span>
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            onClick={() => setShowInsertModal(true)}
            className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-md text-xs font-medium bg-[#0284C7] dark:bg-[#38BDF8] text-white dark:text-[#0F1117] hover:opacity-90 transition-opacity whitespace-nowrap shrink-0"
          >
            <Plus className="w-3.5 h-3.5" />
            Insert Source Product
          </button>
          <button
            type="button"
            onClick={() => void handleTogglePause()}
            className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-md text-xs font-medium border border-[#E2E8F0] dark:border-[#2A3140] bg-[#FFFFFF] dark:bg-[#1B202B] hover:border-[#38BDF8]/60 whitespace-nowrap shrink-0"
          >
            {overview?.paused ? <Play className="w-3.5 h-3.5 text-[#22C55E]" /> : <Pause className="w-3.5 h-3.5 text-[#F59E0B]" />}
            {overview?.paused ? 'Resume Worker' : 'Pause Worker'}
          </button>
          <button
            type="button"
            onClick={() => void Promise.all([refreshAll(), loadMetrics()])}
            aria-label="Refresh metrics"
            className="inline-flex items-center gap-1.5 px-3 py-2 rounded-md text-xs font-medium border border-[#E2E8F0] dark:border-[#2A3140] bg-[#FFFFFF] dark:bg-[#1B202B] hover:border-[#38BDF8]/60 whitespace-nowrap shrink-0"
          >
            <RefreshCw className="w-3.5 h-3.5" />
            Refresh
          </button>
        </div>
      </div>

      <RbacAlertBanner message={actionError} onDismiss={() => setActionError(null)} />

      {actionMessage && (
        <div className="px-4 py-2.5 rounded-md bg-[#22C55E]/10 border border-[#22C55E]/30 text-xs text-[#16A34A] dark:text-[#22C55E] flex items-center justify-between gap-2">
          <span>{actionMessage}</span>
          <button type="button" onClick={() => setActionMessage(null)} className="underline">
            Dismiss
          </button>
        </div>
      )}

      {/* 6 KPI Cards */}
      <section aria-label="Key replication metrics" className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-6 gap-4">
        <div className="p-4 rounded-md bg-[#FFFFFF] dark:bg-[#1B202B] border border-[#E2E8F0] dark:border-[#2A3140]">
          <div className="text-xs text-[#64748B] dark:text-[#94A3B8]">Replication Status</div>
          <div className="mt-2">
            <HealthStatusLabel status={overview?.replicationStatus ?? 'Healthy'} />
          </div>
          <div className="mt-2 text-[11px] font-mono text-[#64748B] dark:text-[#94A3B8]">
            {overview?.paused ? 'Worker paused' : 'Worker polling'}
          </div>
        </div>

        <div className="p-4 rounded-md bg-[#FFFFFF] dark:bg-[#1B202B] border border-[#E2E8F0] dark:border-[#2A3140]">
          <div className="text-xs text-[#64748B] dark:text-[#94A3B8]">Source Records</div>
          <div className="mt-1.5 text-2xl font-semibold font-mono tabular-nums text-[#0F172A] dark:text-[#F8FAFC]">
            {overview?.sourceRecords ?? '—'}
          </div>
          <div className="mt-1.5 text-[11px] text-[#64748B] dark:text-[#94A3B8]">Active rows in cdc_source</div>
        </div>

        <div className="p-4 rounded-md bg-[#FFFFFF] dark:bg-[#1B202B] border border-[#E2E8F0] dark:border-[#2A3140]">
          <div className="text-xs text-[#64748B] dark:text-[#94A3B8]">Replica Records</div>
          <div className="mt-1.5 text-2xl font-semibold font-mono tabular-nums text-[#0F172A] dark:text-[#F8FAFC]">
            {overview?.replicaRecords ?? '—'}
          </div>
          <div className="mt-1.5 text-[11px] text-[#64748B] dark:text-[#94A3B8]">Active rows in cdc_replica</div>
        </div>

        <div className="p-4 rounded-md bg-[#FFFFFF] dark:bg-[#1B202B] border border-[#E2E8F0] dark:border-[#2A3140]">
          <div className="text-xs text-[#64748B] dark:text-[#94A3B8]">Pending Events</div>
          <div
            className={`mt-1.5 text-2xl font-semibold font-mono tabular-nums ${
              (overview?.pendingEvents ?? 0) > 0 ? 'text-[#D97706] dark:text-[#F59E0B]' : 'text-[#0F172A] dark:text-[#F8FAFC]'
            }`}
          >
            {overview?.pendingEvents ?? 0}
          </div>
          <div className="mt-1.5 text-[11px] text-[#64748B] dark:text-[#94A3B8]">Awaiting worker apply</div>
        </div>

        <div className="p-4 rounded-md bg-[#FFFFFF] dark:bg-[#1B202B] border border-[#E2E8F0] dark:border-[#2A3140]">
          <div className="text-xs text-[#64748B] dark:text-[#94A3B8]">Replication Lag</div>
          <div className="mt-1.5 text-2xl font-semibold font-mono tabular-nums text-[#0F172A] dark:text-[#F8FAFC]">
            {overview ? `${overview.replicationLagMs} ms` : '—'}
          </div>
          <div className="mt-1.5 text-[11px] text-[#64748B] dark:text-[#94A3B8]">Mean end-to-end latency</div>
        </div>

        <div className="p-4 rounded-md bg-[#FFFFFF] dark:bg-[#1B202B] border border-[#E2E8F0] dark:border-[#2A3140]">
          <div className="text-xs text-[#64748B] dark:text-[#94A3B8]">Checkpoint Position</div>
          <div className="mt-1.5 text-2xl font-semibold font-mono tabular-nums text-[#0284C7] dark:text-[#38BDF8]">
            #{overview?.checkpointPosition ?? 0}
          </div>
          <div className="mt-1.5 text-[11px] font-mono tabular-nums text-[#64748B] dark:text-[#94A3B8]">
            {overview?.totalProcessedEvents ?? 0} processed
          </div>
        </div>
      </section>

      {/* 6 Real-Data Monitoring Graphs */}
      <section aria-label="Monitoring charts" className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-3 gap-4">
        {/* 1. Replication lag over time */}
        <div className="p-4 rounded-md bg-[#FFFFFF] dark:bg-[#1B202B] border border-[#E2E8F0] dark:border-[#2A3140]">
          <div className="flex items-center justify-between mb-3">
            <h2 className="text-xs font-semibold text-[#0F172A] dark:text-[#F8FAFC]">Replication Lag Over Time</h2>
            <span className="text-[11px] font-mono text-[#64748B] dark:text-[#94A3B8]">ms</span>
          </div>
          <div className="h-44">
            <ResponsiveContainer width="100%" height="100%">
              <AreaChart data={timeseries}>
                <CartesianGrid strokeDasharray="3 3" stroke={chartGridColor} />
                <XAxis dataKey="time" tick={{ fontSize: 10, fill: chartTextColor }} />
                <YAxis tick={{ fontSize: 10, fill: chartTextColor }} width={34} />
                <Tooltip contentStyle={{ backgroundColor: tooltipBg, borderColor: tooltipBorder, fontSize: 12 }} />
                <Area type="monotone" dataKey="lag_ms" name="Lag (ms)" stroke="#38BDF8" fill="#38BDF8" fillOpacity={0.16} strokeWidth={2} isAnimationActive={false} />
              </AreaChart>
            </ResponsiveContainer>
          </div>
        </div>

        {/* 2. Events processed per minute */}
        <div className="p-4 rounded-md bg-[#FFFFFF] dark:bg-[#1B202B] border border-[#E2E8F0] dark:border-[#2A3140]">
          <div className="flex items-center justify-between mb-3">
            <h2 className="text-xs font-semibold text-[#0F172A] dark:text-[#F8FAFC]">Events Processed Per Minute</h2>
            <span className="text-[11px] font-mono text-[#64748B] dark:text-[#94A3B8]">ev/min</span>
          </div>
          <div className="h-44">
            <ResponsiveContainer width="100%" height="100%">
              <LineChart data={timeseries}>
                <CartesianGrid strokeDasharray="3 3" stroke={chartGridColor} />
                <XAxis dataKey="time" tick={{ fontSize: 10, fill: chartTextColor }} />
                <YAxis tick={{ fontSize: 10, fill: chartTextColor }} width={34} />
                <Tooltip contentStyle={{ backgroundColor: tooltipBg, borderColor: tooltipBorder, fontSize: 12 }} />
                <Line type="monotone" dataKey="events_per_min" name="Events/min" stroke="#22C55E" strokeWidth={2} dot={false} isAnimationActive={false} />
              </LineChart>
            </ResponsiveContainer>
          </div>
        </div>

        {/* 3. Insert/update/delete distribution */}
        <div className="p-4 rounded-md bg-[#FFFFFF] dark:bg-[#1B202B] border border-[#E2E8F0] dark:border-[#2A3140]">
          <div className="flex items-center justify-between mb-3">
            <h2 className="text-xs font-semibold text-[#0F172A] dark:text-[#F8FAFC]">Operation Distribution</h2>
            <span className="text-[11px] font-mono text-[#64748B] dark:text-[#94A3B8]">change_log</span>
          </div>
          <div className="h-44">
            <ResponsiveContainer width="100%" height="100%">
              <BarChart data={opData}>
                <CartesianGrid strokeDasharray="3 3" stroke={chartGridColor} />
                <XAxis dataKey="operation" tick={{ fontSize: 10, fill: chartTextColor }} />
                <YAxis tick={{ fontSize: 10, fill: chartTextColor }} width={36} />
                <Tooltip contentStyle={{ backgroundColor: tooltipBg, borderColor: tooltipBorder, fontSize: 12 }} />
                <Bar dataKey="count" name="Events" fill="#38BDF8" radius={[3, 3, 0, 0]} maxBarSize={44} isAnimationActive={false} />
              </BarChart>
            </ResponsiveContainer>
          </div>
        </div>

        {/* 4. Pending events over time */}
        <div className="p-4 rounded-md bg-[#FFFFFF] dark:bg-[#1B202B] border border-[#E2E8F0] dark:border-[#2A3140]">
          <div className="flex items-center justify-between mb-3">
            <h2 className="text-xs font-semibold text-[#0F172A] dark:text-[#F8FAFC]">Pending Events Queue</h2>
            <span className="text-[11px] font-mono text-[#64748B] dark:text-[#94A3B8]">backlog</span>
          </div>
          <div className="h-44">
            <ResponsiveContainer width="100%" height="100%">
              <AreaChart data={timeseries}>
                <CartesianGrid strokeDasharray="3 3" stroke={chartGridColor} />
                <XAxis dataKey="time" tick={{ fontSize: 10, fill: chartTextColor }} />
                <YAxis tick={{ fontSize: 10, fill: chartTextColor }} width={34} />
                <Tooltip contentStyle={{ backgroundColor: tooltipBg, borderColor: tooltipBorder, fontSize: 12 }} />
                <Area type="monotone" dataKey="pending_events" name="Pending" stroke="#F59E0B" fill="#F59E0B" fillOpacity={0.16} strokeWidth={2} isAnimationActive={false} />
              </AreaChart>
            </ResponsiveContainer>
          </div>
        </div>

        {/* 5. Replication errors over time */}
        <div className="p-4 rounded-md bg-[#FFFFFF] dark:bg-[#1B202B] border border-[#E2E8F0] dark:border-[#2A3140]">
          <div className="flex items-center justify-between mb-3">
            <h2 className="text-xs font-semibold text-[#0F172A] dark:text-[#F8FAFC]">Replication Errors Over Time</h2>
            <span className="text-[11px] font-mono text-[#64748B] dark:text-[#94A3B8]">cumulative</span>
          </div>
          <div className="h-44">
            <ResponsiveContainer width="100%" height="100%">
              <LineChart data={timeseries}>
                <CartesianGrid strokeDasharray="3 3" stroke={chartGridColor} />
                <XAxis dataKey="time" tick={{ fontSize: 10, fill: chartTextColor }} />
                <YAxis tick={{ fontSize: 10, fill: chartTextColor }} width={34} allowDecimals={false} />
                <Tooltip contentStyle={{ backgroundColor: tooltipBg, borderColor: tooltipBorder, fontSize: 12 }} />
                <Line type="monotone" dataKey="error_count" name="Errors" stroke="#EF4444" strokeWidth={2} dot={false} isAnimationActive={false} />
              </LineChart>
            </ResponsiveContainer>
          </div>
        </div>

        {/* 6. Source vs replica record counts */}
        <div className="p-4 rounded-md bg-[#FFFFFF] dark:bg-[#1B202B] border border-[#E2E8F0] dark:border-[#2A3140]">
          <div className="flex items-center justify-between mb-3">
            <h2 className="text-xs font-semibold text-[#0F172A] dark:text-[#F8FAFC]">Source vs Replica Records</h2>
            <span className="text-[11px] font-mono text-[#64748B] dark:text-[#94A3B8]">per table</span>
          </div>
          <div className="h-44">
            <ResponsiveContainer width="100%" height="100%">
              <BarChart data={tableComparison}>
                <CartesianGrid strokeDasharray="3 3" stroke={chartGridColor} />
                <XAxis dataKey="table" tick={{ fontSize: 10, fill: chartTextColor }} />
                <YAxis tick={{ fontSize: 10, fill: chartTextColor }} width={34} />
                <Tooltip contentStyle={{ backgroundColor: tooltipBg, borderColor: tooltipBorder, fontSize: 12 }} />
                <Bar dataKey="source" name="Source" fill="#38BDF8" radius={[3, 3, 0, 0]} maxBarSize={36} isAnimationActive={false} />
                <Bar dataKey="replica" name="Replica" fill="#22C55E" radius={[3, 3, 0, 0]} maxBarSize={36} isAnimationActive={false} />
              </BarChart>
            </ResponsiveContainer>
          </div>
        </div>
      </section>

      {/* Recent Activity Feed + Latest Reconciliation Summary */}
      <div className="grid grid-cols-1 lg:grid-cols-3 gap-4">
        <section className="lg:col-span-2 rounded-md bg-[#FFFFFF] dark:bg-[#1B202B] border border-[#E2E8F0] dark:border-[#2A3140]">
          <div className="px-4 py-3 border-b border-[#E2E8F0] dark:border-[#2A3140] flex items-center justify-between">
            <h2 className="text-sm font-semibold text-[#0F172A] dark:text-[#F8FAFC]">Recent Activity Feed</h2>
            <span className="text-xs font-mono text-[#64748B] dark:text-[#94A3B8]">
              {activity.length} latest events
            </span>
          </div>
          <div className="divide-y divide-[#E2E8F0] dark:divide-[#2A3140] max-h-80 overflow-y-auto">
            {activity.map((entry) => {
              const badgeClass =
                entry.severity === 'success'
                  ? 'text-[#16A34A] dark:text-[#22C55E]'
                  : entry.severity === 'warning'
                    ? 'text-[#D97706] dark:text-[#F59E0B]'
                    : entry.severity === 'error'
                      ? 'text-[#DC2626] dark:text-[#EF4444]'
                      : 'text-[#0284C7] dark:text-[#38BDF8]';
              return (
                <div key={entry.id} className="px-4 py-2.5 flex items-start justify-between gap-3 text-xs">
                  <div className="min-w-0">
                    <div className="flex items-center gap-2">
                      <span className={`font-mono font-medium text-[11px] ${badgeClass}`}>{entry.event_type}</span>
                      <span className="text-[#94A3B8]" aria-hidden="true">
                        ·
                      </span>
                      <span className="font-medium text-[#0F172A] dark:text-[#F8FAFC] truncate">{entry.title}</span>
                    </div>
                    <p className="text-[#64748B] dark:text-[#94A3B8] mt-0.5">{entry.detail}</p>
                  </div>
                  <span className="font-mono tabular-nums text-[11px] text-[#64748B] dark:text-[#94A3B8] shrink-0">
                    {formatTimestamp(entry.created_at)}
                  </span>
                </div>
              );
            })}
          </div>
        </section>

        <section className="rounded-md bg-[#FFFFFF] dark:bg-[#1B202B] border border-[#E2E8F0] dark:border-[#2A3140] p-4 flex flex-col justify-between">
          <div>
            <div className="flex items-center gap-2 text-sm font-semibold text-[#0F172A] dark:text-[#F8FAFC]">
              <ShieldCheck className="w-4 h-4 text-[#0284C7] dark:text-[#38BDF8]" />
              Consistency Verification
            </div>
            <p className="text-xs text-[#64748B] dark:text-[#94A3B8] mt-1">
              4-level reconciliation compares row counts, primary keys, normalized field content, and SHA-256 checksums.
            </p>

            <div className="mt-4 space-y-2 text-xs">
              {tableComparison.map((row) => (
                <div
                  key={row.table}
                  className="flex items-center justify-between py-1.5 border-b border-[#E2E8F0] dark:border-[#2A3140] last:border-0"
                >
                  <span className="font-mono text-[#0F172A] dark:text-[#F8FAFC]">{row.table}</span>
                  <span className="font-mono tabular-nums text-[#64748B] dark:text-[#94A3B8]">
                    {row.source} src / {row.replica} rep
                  </span>
                </div>
              ))}
            </div>
          </div>

          <button
            type="button"
            onClick={async () => {
              setActionError(null);
              setActionMessage(null);
              try {
                const report = await cdcApi.runReconciliation();
                setActionMessage(
                  `Reconciliation ${report.report_id}: ${report.overall_status} (${report.matching_records} matching, ${report.mismatched_records} mismatched).`
                );
                await refreshAll();
              } catch (err) {
                setActionError(extractApiError(err, 'Reconciliation run denied'));
              }
            }}
            className="mt-4 w-full py-2 px-3 rounded-md text-xs font-medium border border-[#E2E8F0] dark:border-[#2A3140] hover:border-[#38BDF8] text-[#0F172A] dark:text-[#F8FAFC]"
          >
            Run 4-Level Reconciliation
          </button>
        </section>
      </div>

      {/* Insert Product Modal */}
      {showInsertModal && (
        <div className="fixed inset-0 z-50 bg-black/60 flex items-center justify-center p-4">
          <div className="w-full max-w-md rounded-md bg-[#FFFFFF] dark:bg-[#1B202B] border border-[#E2E8F0] dark:border-[#2A3140] p-5">
            <h2 className="text-sm font-semibold">Insert Product into Source Database</h2>
            <p className="text-xs text-[#64748B] dark:text-[#94A3B8] mt-1">
              Commits the business row and its <span className="font-mono">change_log</span> event in one atomic transaction.
            </p>
            <form onSubmit={(e) => void handleQuickInsert(e)} className="mt-4 space-y-3">
              <div>
                <label htmlFor="prod-name" className="block text-xs font-medium mb-1">
                  Product Name
                </label>
                <input
                  id="prod-name"
                  required
                  value={productForm.name}
                  onChange={(e) => setProductForm({ ...productForm, name: e.target.value })}
                  placeholder="e.g. NVMe Storage Node X4"
                  className="w-full px-3 py-2 rounded-md text-xs bg-[#F8FAFC] dark:bg-[#0F1117] border border-[#E2E8F0] dark:border-[#2A3140]"
                />
              </div>
              <div className="grid grid-cols-3 gap-2">
                <div>
                  <label htmlFor="prod-cat" className="block text-xs font-medium mb-1">
                    Category
                  </label>
                  <select
                    id="prod-cat"
                    value={productForm.category}
                    onChange={(e) => setProductForm({ ...productForm, category: e.target.value })}
                    className="w-full px-2 py-2 rounded-md text-xs bg-[#F8FAFC] dark:bg-[#0F1117] border border-[#E2E8F0] dark:border-[#2A3140]"
                  >
                    <option value="Compute">Compute</option>
                    <option value="Storage">Storage</option>
                    <option value="Networking">Networking</option>
                    <option value="Security">Security</option>
                    <option value="Observability">Observability</option>
                  </select>
                </div>
                <div>
                  <label htmlFor="prod-price" className="block text-xs font-medium mb-1">
                    Price
                  </label>
                  <input
                    id="prod-price"
                    type="number"
                    step="0.01"
                    min="0"
                    required
                    value={productForm.price}
                    onChange={(e) => setProductForm({ ...productForm, price: e.target.value })}
                    className="w-full px-2.5 py-2 rounded-md text-xs font-mono bg-[#F8FAFC] dark:bg-[#0F1117] border border-[#E2E8F0] dark:border-[#2A3140]"
                  />
                </div>
                <div>
                  <label htmlFor="prod-qty" className="block text-xs font-medium mb-1">
                    Quantity
                  </label>
                  <input
                    id="prod-qty"
                    type="number"
                    min="0"
                    required
                    value={productForm.quantity}
                    onChange={(e) => setProductForm({ ...productForm, quantity: e.target.value })}
                    className="w-full px-2.5 py-2 rounded-md text-xs font-mono bg-[#F8FAFC] dark:bg-[#0F1117] border border-[#E2E8F0] dark:border-[#2A3140]"
                  />
                </div>
              </div>
              <div className="flex items-center justify-end gap-2 pt-2">
                <button
                  type="button"
                  onClick={() => setShowInsertModal(false)}
                  className="px-3 py-1.5 rounded-md text-xs border border-[#E2E8F0] dark:border-[#2A3140]"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={submitting}
                  className="px-3.5 py-1.5 rounded-md text-xs font-medium bg-[#0284C7] dark:bg-[#38BDF8] text-white dark:text-[#0F1117] disabled:opacity-50"
                >
                  {submitting ? 'Committing...' : 'Commit Source Transaction'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}
    </div>
  );
}
