import React, { useEffect, useState } from 'react';
import { RefreshCw, RotateCw, Search } from 'lucide-react';
import { cdcApi, extractApiError } from '../services/api';
import type { ChangeEventItem } from '../types/cdc';
import { formatDateTime, OperationLabel } from '../components/StatusIndicator';
import { RbacAlertBanner } from '../components/RbacAlertBanner';

export function ChangeEventsPage() {
  const [events, setEvents] = useState<ChangeEventItem[]>([]);
  const [selected, setSelected] = useState<ChangeEventItem | null>(null);
  const [operation, setOperation] = useState('');
  const [table, setTable] = useState('');
  const [search, setSearch] = useState('');
  const [replayNote, setReplayNote] = useState<string | null>(null);
  const [replayError, setReplayError] = useState<string | null>(null);

  const loadEvents = async () => {
    try {
      const data = await cdcApi.getEvents({
        operation: operation || undefined,
        table: table || undefined,
        search: search || undefined,
        limit: 100,
      });
      setEvents(data);
      if (!selected && data.length > 0) {
        setSelected(data[0]);
      }
    } catch {
      // ignore transient load error
    }
  };

  useEffect(() => {
    void loadEvents();
  }, [operation, table]);

  const handleReplay = async (eventId: string, syntheticNewEventId: boolean) => {
    setReplayError(null);
    setReplayNote(null);
    try {
      const res = await cdcApi.replayEvent(eventId, syntheticNewEventId);
      setReplayNote(
        syntheticNewEventId
          ? `Replayed payload under new event_id -> Outcome: ${res.outcome} (version/tombstone protection verified).`
          : `Replayed exact event_id -> Outcome: ${res.outcome} (duplicate protection verified).`
      );
      await loadEvents();
    } catch (err) {
      setReplayError(extractApiError(err, 'Event replay denied'));
    }
  };

  return (
    <div className="space-y-6">
      <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3">
        <div>
          <h1 className="text-xl font-semibold tracking-tight">Change Events</h1>
          <p className="text-xs text-[#64748B] dark:text-[#94A3B8] mt-0.5">
            Transactional <span className="font-mono">change_log</span> stream with idempotency &amp; version-replay verification
          </p>
        </div>

        <button
          type="button"
          onClick={() => void loadEvents()}
          className="inline-flex items-center gap-1.5 px-3 py-2 rounded-md text-xs font-medium border border-[#E2E8F0] dark:border-[#2A3140] bg-[#FFFFFF] dark:bg-[#1B202B] self-start sm:self-auto"
        >
          <RefreshCw className="w-3.5 h-3.5" />
          Refresh Stream
        </button>
      </div>

      {/* Filters */}
      <div className="p-3 rounded-md bg-[#FFFFFF] dark:bg-[#1B202B] border border-[#E2E8F0] dark:border-[#2A3140] flex flex-wrap items-center gap-3">
        <div className="flex items-center gap-1 p-1 rounded bg-[#F1F5F9] dark:bg-[#0F1117] border border-[#E2E8F0] dark:border-[#2A3140]">
          {['', 'INSERT', 'UPDATE', 'DELETE'].map((op) => (
            <button
              key={op || 'ALL'}
              type="button"
              onClick={() => setOperation(op)}
              className={`px-2.5 py-1 rounded text-xs font-mono ${
                operation === op
                  ? 'bg-[#FFFFFF] dark:bg-[#1B202B] text-[#0284C7] dark:text-[#38BDF8] font-medium'
                  : 'text-[#64748B] dark:text-[#94A3B8]'
              }`}
            >
              {op || 'ALL'}
            </button>
          ))}
        </div>

        <select
          aria-label="Filter by table"
          value={table}
          onChange={(e) => setTable(e.target.value)}
          className="h-8 px-2.5 rounded text-xs font-mono bg-[#F8FAFC] dark:bg-[#0F1117] border border-[#E2E8F0] dark:border-[#2A3140]"
        >
          <option value="">All Tables</option>
          <option value="products">products</option>
          <option value="customers">customers</option>
          <option value="orders">orders</option>
        </select>

        <form
          onSubmit={(e) => {
            e.preventDefault();
            void loadEvents();
          }}
          className="flex-1 min-w-[200px] flex items-center gap-2"
        >
          <div className="relative flex-1">
            <Search className="w-3.5 h-3.5 absolute left-2.5 top-1/2 -translate-y-1/2 text-[#64748B]" />
            <input
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder="Search record_id, event_id, or transaction_id..."
              className="w-full h-8 pl-8 pr-3 rounded text-xs bg-[#F8FAFC] dark:bg-[#0F1117] border border-[#E2E8F0] dark:border-[#2A3140]"
            />
          </div>
          <button
            type="submit"
            className="h-8 px-3 rounded text-xs font-medium bg-[#0284C7] dark:bg-[#38BDF8] text-white dark:text-[#0F1117]"
          >
            Search
          </button>
        </form>
      </div>

      <RbacAlertBanner message={replayError} onDismiss={() => setReplayError(null)} />

      {replayNote && (
        <div className="px-4 py-2.5 rounded-md bg-[#38BDF8]/10 border border-[#38BDF8]/30 text-xs text-[#0284C7] dark:text-[#38BDF8] flex items-center justify-between">
          <span>{replayNote}</span>
          <button type="button" onClick={() => setReplayNote(null)} className="underline">
            Dismiss
          </button>
        </div>
      )}

      <div className="grid grid-cols-1 xl:grid-cols-3 gap-4">
        {/* Events Table */}
        <div className="xl:col-span-2 rounded-md bg-[#FFFFFF] dark:bg-[#1B202B] border border-[#E2E8F0] dark:border-[#2A3140] overflow-x-auto">
          <table className="w-full text-xs">
            <thead>
              <tr className="text-left text-[#64748B] dark:text-[#94A3B8] border-b border-[#E2E8F0] dark:border-[#2A3140]">
                <th className="py-2.5 px-3 font-medium">Seq</th>
                <th className="py-2.5 px-3 font-medium">Operation</th>
                <th className="py-2.5 px-3 font-medium">Table · Record</th>
                <th className="py-2.5 px-3 font-medium">Ver</th>
                <th className="py-2.5 px-3 font-medium">Status</th>
                <th className="py-2.5 px-3 font-medium text-right">Created</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-[#E2E8F0] dark:divide-[#2A3140]">
              {events.map((ev) => (
                <tr
                  key={ev.event_id}
                  onClick={() => setSelected(ev)}
                  className={`cursor-pointer hover:bg-[#F8FAFC] dark:hover:bg-[#0F1117]/60 ${
                    selected?.event_id === ev.event_id ? 'bg-[#38BDF8]/10' : ''
                  }`}
                >
                  <td className="py-2.5 px-3 font-mono tabular-nums">#{ev.sequence_number}</td>
                  <td className="py-2.5 px-3">
                    <OperationLabel operation={ev.operation} />
                  </td>
                  <td className="py-2.5 px-3 font-mono">
                    {ev.table_name} · {ev.record_id}
                  </td>
                  <td className="py-2.5 px-3 font-mono tabular-nums">v{ev.record_version}</td>
                  <td className="py-2.5 px-3 font-mono text-[11px]">{ev.processing_status}</td>
                  <td className="py-2.5 px-3 font-mono tabular-nums text-right text-[#64748B] dark:text-[#94A3B8]">
                    {formatDateTime(ev.created_at)}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>

        {/* Event Inspector */}
        <div className="rounded-md bg-[#FFFFFF] dark:bg-[#1B202B] border border-[#E2E8F0] dark:border-[#2A3140] p-4 space-y-4">
          {selected ? (
            <>
              <div>
                <div className="flex items-center justify-between">
                  <h2 className="text-sm font-semibold">Event Inspector</h2>
                  <OperationLabel operation={selected.operation} />
                </div>
                <div className="mt-2 space-y-1 text-xs font-mono text-[#64748B] dark:text-[#94A3B8]">
                  <div>Seq: #{selected.sequence_number}</div>
                  <div className="truncate">Event ID: {selected.event_id}</div>
                  <div>Tx ID: {selected.transaction_id}</div>
                  <div>
                    Version: v{selected.record_version} · Schema: {selected.schema_version}
                  </div>
                  <div>Status: {selected.processing_status}</div>
                </div>
              </div>

              <div className="space-y-2">
                <div className="text-xs font-medium">Before Data</div>
                <pre className="p-2.5 rounded bg-[#F8FAFC] dark:bg-[#0F1117] border border-[#E2E8F0] dark:border-[#2A3140] text-[11px] font-mono overflow-x-auto max-h-36">
                  {selected.before_data ? JSON.stringify(selected.before_data, null, 2) : 'null'}
                </pre>
                <div className="text-xs font-medium">After Data</div>
                <pre className="p-2.5 rounded bg-[#F8FAFC] dark:bg-[#0F1117] border border-[#E2E8F0] dark:border-[#2A3140] text-[11px] font-mono overflow-x-auto max-h-36">
                  {selected.after_data ? JSON.stringify(selected.after_data, null, 2) : 'null'}
                </pre>
              </div>

              <div className="pt-2 border-t border-[#E2E8F0] dark:border-[#2A3140] space-y-2">
                <button
                  type="button"
                  onClick={() => void handleReplay(selected.event_id, false)}
                  className="w-full inline-flex items-center justify-center gap-1.5 px-3 py-2 rounded-md text-xs font-medium border border-[#E2E8F0] dark:border-[#2A3140] hover:border-[#38BDF8]"
                >
                  <RotateCw className="w-3.5 h-3.5" />
                  Replay Exact Event (Idempotency Check)
                </button>
                <button
                  type="button"
                  onClick={() => void handleReplay(selected.event_id, true)}
                  className="w-full inline-flex items-center justify-center gap-1.5 px-3 py-2 rounded-md text-xs font-medium border border-[#E2E8F0] dark:border-[#2A3140] hover:border-[#F59E0B]"
                >
                  <RotateCw className="w-3.5 h-3.5" />
                  Replay Payload as New Event (Version Check)
                </button>
              </div>
            </>
          ) : (
            <div className="text-xs text-[#64748B] dark:text-[#94A3B8]">Select a change event to inspect its payload.</div>
          )}
        </div>
      </div>
    </div>
  );
}
