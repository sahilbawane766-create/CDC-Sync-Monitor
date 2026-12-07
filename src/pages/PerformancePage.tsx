import React, { useEffect, useState } from 'react';
import { Bar, BarChart, CartesianGrid, ResponsiveContainer, Tooltip, XAxis, YAxis } from 'recharts';
import { Gauge, Play } from 'lucide-react';
import { useCdc } from '../context/CdcContext';
import { cdcApi, extractApiError } from '../services/api';
import type { BenchmarkResult } from '../types/cdc';
import { formatDateTime } from '../components/StatusIndicator';
import { RbacAlertBanner } from '../components/RbacAlertBanner';

export function PerformancePage() {
  const { replication, overview, refreshAll, theme } = useCdc();
  const [results, setResults] = useState<BenchmarkResult[]>([]);
  const [running, setRunning] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const loadBenchmarks = async () => {
    try {
      const list = await cdcApi.getBenchmarkResults();
      setResults(list);
    } catch {
      // ignore transient load error
    }
  };

  useEffect(() => {
    void loadBenchmarks();
  }, []);

  const handleRunBenchmark = async () => {
    setRunning(true);
    setError(null);
    try {
      await cdcApi.runBenchmark(1000);
      await Promise.all([loadBenchmarks(), refreshAll()]);
    } catch (err) {
      setError(extractApiError(err, 'Benchmark run denied'));
    } finally {
      setRunning(false);
    }
  };

  const latest = results[0] ?? null;
  const chartGridColor = theme === 'dark' ? '#2A3140' : '#E2E8F0';
  const chartTextColor = theme === 'dark' ? '#94A3B8' : '#64748B';
  const tooltipBg = theme === 'dark' ? '#151922' : '#FFFFFF';
  const tooltipBorder = theme === 'dark' ? '#2A3140' : '#E2E8F0';

  return (
    <div className="space-y-6">
      <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3">
        <div>
          <h1 className="text-xl font-semibold tracking-tight">Performance &amp; Benchmarking</h1>
          <p className="text-xs text-[#64748B] dark:text-[#94A3B8] mt-0.5">
            Measured end-to-end CDC throughput, latency, catch-up duration, and key-level verification under load
          </p>
        </div>

        <button
          type="button"
          disabled={running}
          onClick={() => void handleRunBenchmark()}
          className="inline-flex items-center gap-1.5 px-4 py-2 rounded-md text-xs font-medium bg-[#0284C7] dark:bg-[#38BDF8] text-white dark:text-[#0F1117] disabled:opacity-50 self-start sm:self-auto"
        >
          <Play className="w-3.5 h-3.5" />
          {running ? 'Running 1,000 Changes...' : 'Run 1,000-Change Benchmark'}
        </button>
      </div>

      <RbacAlertBanner message={error} onDismiss={() => setError(null)} />

      {/* Live Performance Stats */}
      <section className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-6 gap-4">
        <div className="p-4 rounded-md bg-[#FFFFFF] dark:bg-[#1B202B] border border-[#E2E8F0] dark:border-[#2A3140]">
          <div className="text-xs text-[#64748B] dark:text-[#94A3B8]">Total Generated</div>
          <div className="mt-1.5 text-xl font-mono tabular-nums font-semibold">
            {overview?.totalSourceEvents ?? 0}
          </div>
        </div>
        <div className="p-4 rounded-md bg-[#FFFFFF] dark:bg-[#1B202B] border border-[#E2E8F0] dark:border-[#2A3140]">
          <div className="text-xs text-[#64748B] dark:text-[#94A3B8]">Throughput</div>
          <div className="mt-1.5 text-xl font-mono tabular-nums font-semibold text-[#0284C7] dark:text-[#38BDF8]">
            {latest ? `${latest.events_per_sec} ev/s` : '—'}
          </div>
        </div>
        <div className="p-4 rounded-md bg-[#FFFFFF] dark:bg-[#1B202B] border border-[#E2E8F0] dark:border-[#2A3140]">
          <div className="text-xs text-[#64748B] dark:text-[#94A3B8]">Avg Latency</div>
          <div className="mt-1.5 text-xl font-mono tabular-nums font-semibold">
            {replication?.avgLatencyMs ?? 0} ms
          </div>
        </div>
        <div className="p-4 rounded-md bg-[#FFFFFF] dark:bg-[#1B202B] border border-[#E2E8F0] dark:border-[#2A3140]">
          <div className="text-xs text-[#64748B] dark:text-[#94A3B8]">Max Latency</div>
          <div className="mt-1.5 text-xl font-mono tabular-nums font-semibold">
            {replication?.maxLatencyMs ?? 0} ms
          </div>
        </div>
        <div className="p-4 rounded-md bg-[#FFFFFF] dark:bg-[#1B202B] border border-[#E2E8F0] dark:border-[#2A3140]">
          <div className="text-xs text-[#64748B] dark:text-[#94A3B8]">Last Catch-Up</div>
          <div className="mt-1.5 text-xl font-mono tabular-nums font-semibold">
            {latest ? `${latest.catchup_time_ms} ms` : '—'}
          </div>
        </div>
        <div className="p-4 rounded-md bg-[#FFFFFF] dark:bg-[#1B202B] border border-[#E2E8F0] dark:border-[#2A3140]">
          <div className="text-xs text-[#64748B] dark:text-[#94A3B8]">Failures / Retries</div>
          <div className="mt-1.5 text-xl font-mono tabular-nums font-semibold">
            {replication?.failureCount ?? 0} / {replication?.retryCount ?? 0}
          </div>
        </div>
      </section>

      {results.length > 0 ? (
        <>
          <section className="p-4 rounded-md bg-[#FFFFFF] dark:bg-[#1B202B] border border-[#E2E8F0] dark:border-[#2A3140]">
            <div className="flex items-center justify-between mb-3">
              <h2 className="text-sm font-semibold">Measured Benchmark Throughput (events/sec)</h2>
              <span className="text-xs font-mono text-[#64748B] dark:text-[#94A3B8]">
                {results.length} recorded runs
              </span>
            </div>
            <div className="h-56">
              <ResponsiveContainer width="100%" height="100%">
                <BarChart data={[...results].reverse()}>
                  <CartesianGrid strokeDasharray="3 3" stroke={chartGridColor} />
                  <XAxis dataKey="id" tick={{ fontSize: 10, fill: chartTextColor }} />
                  <YAxis tick={{ fontSize: 10, fill: chartTextColor }} width={45} />
                  <Tooltip contentStyle={{ backgroundColor: tooltipBg, borderColor: tooltipBorder, fontSize: 12 }} />
                  <Bar dataKey="events_per_sec" name="Events / sec" fill="#38BDF8" radius={[3, 3, 0, 0]} maxBarSize={48} isAnimationActive={false} />
                </BarChart>
              </ResponsiveContainer>
            </div>
          </section>

          <section className="rounded-md bg-[#FFFFFF] dark:bg-[#1B202B] border border-[#E2E8F0] dark:border-[#2A3140] overflow-x-auto">
            <table className="w-full text-xs">
              <thead>
                <tr className="text-left text-[#64748B] dark:text-[#94A3B8] border-b border-[#E2E8F0] dark:border-[#2A3140]">
                  <th className="py-2.5 px-4 font-medium">Run ID</th>
                  <th className="py-2.5 px-4 font-medium text-right">Changes</th>
                  <th className="py-2.5 px-4 font-medium text-right">Duration</th>
                  <th className="py-2.5 px-4 font-medium text-right">Throughput</th>
                  <th className="py-2.5 px-4 font-medium text-right">Avg / Max Lat</th>
                  <th className="py-2.5 px-4 font-medium text-right">Catch-Up</th>
                  <th className="py-2.5 px-4 font-medium text-right">Key Mismatches</th>
                  <th className="py-2.5 px-4 font-medium text-right">Started</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[#E2E8F0] dark:divide-[#2A3140]">
                {results.map((r) => (
                  <tr key={r.id}>
                    <td className="py-2.5 px-4 font-mono">{r.id}</td>
                    <td className="py-2.5 px-4 font-mono tabular-nums text-right">{r.total_changes}</td>
                    <td className="py-2.5 px-4 font-mono tabular-nums text-right">{r.duration_ms} ms</td>
                    <td className="py-2.5 px-4 font-mono tabular-nums text-right text-[#0284C7] dark:text-[#38BDF8]">
                      {r.events_per_sec} ev/s
                    </td>
                    <td className="py-2.5 px-4 font-mono tabular-nums text-right">
                      {r.avg_latency_ms} / {r.max_latency_ms} ms
                    </td>
                    <td className="py-2.5 px-4 font-mono tabular-nums text-right">{r.catchup_time_ms} ms</td>
                    <td className="py-2.5 px-4 font-mono tabular-nums text-right text-[#22C55E]">
                      {r.key_mismatches}
                    </td>
                    <td className="py-2.5 px-4 font-mono tabular-nums text-right text-[#64748B] dark:text-[#94A3B8]">
                      {formatDateTime(r.started_at)}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </section>
        </>
      ) : (
        <div className="p-8 rounded-md bg-[#FFFFFF] dark:bg-[#1B202B] border border-[#E2E8F0] dark:border-[#2A3140] text-center space-y-2">
          <Gauge className="w-6 h-6 mx-auto text-[#0284C7] dark:text-[#38BDF8]" />
          <div className="text-sm font-medium">No benchmark runs recorded yet</div>
          <p className="text-xs text-[#64748B] dark:text-[#94A3B8] max-w-md mx-auto">
            Use &ldquo;Run 1,000-Change Benchmark&rdquo; above to execute 600 inserts, 250 updates, and 150 deletes and measure catch-up latency with key-level verification.
          </p>
        </div>
      )}
    </div>
  );
}
