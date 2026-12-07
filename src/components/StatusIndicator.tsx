import { AlertTriangle, CheckCircle2, Clock, RefreshCw, XCircle } from 'lucide-react';
import type { ReplicationHealth } from '../types/cdc';

export function formatTimestamp(iso: string | null | undefined): string {
  if (!iso) return '—';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return String(iso);
  return d.toLocaleTimeString([], { hour12: false, hour: '2-digit', minute: '2-digit', second: '2-digit' });
}

export function formatDateTime(iso: string | null | undefined): string {
  if (!iso) return '—';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return String(iso);
  return `${d.toLocaleDateString([], { month: 'short', day: '2-digit' })} ${d.toLocaleTimeString([], {
    hour12: false,
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit',
  })}`;
}

export function HealthStatusLabel({ status }: { status: ReplicationHealth }) {
  switch (status) {
    case 'Healthy':
      return (
        <span className="inline-flex items-center gap-1.5 px-2 py-0.5 rounded text-xs font-medium bg-[#22C55E]/15 text-[#16A34A] dark:text-[#22C55E] border border-[#22C55E]/30 whitespace-nowrap">
          <CheckCircle2 className="w-3.5 h-3.5 shrink-0" />
          Healthy
        </span>
      );
    case 'Delayed':
      return (
        <span className="inline-flex items-center gap-1.5 px-2 py-0.5 rounded text-xs font-medium bg-[#F59E0B]/15 text-[#D97706] dark:text-[#F59E0B] border border-[#F59E0B]/30 whitespace-nowrap">
          <Clock className="w-3.5 h-3.5 shrink-0" />
          Delayed
        </span>
      );
    case 'Recovering':
      return (
        <span className="inline-flex items-center gap-1.5 px-2 py-0.5 rounded text-xs font-medium bg-[#38BDF8]/15 text-[#0284C7] dark:text-[#38BDF8] border border-[#38BDF8]/30 whitespace-nowrap">
          <RefreshCw className="w-3.5 h-3.5 shrink-0" />
          Recovering
        </span>
      );
    case 'Disconnected':
      return (
        <span className="inline-flex items-center gap-1.5 px-2 py-0.5 rounded text-xs font-medium bg-[#EF4444]/15 text-[#DC2626] dark:text-[#EF4444] border border-[#EF4444]/30 whitespace-nowrap">
          <AlertTriangle className="w-3.5 h-3.5 shrink-0" />
          Disconnected
        </span>
      );
    case 'Failed':
    default:
      return (
        <span className="inline-flex items-center gap-1.5 px-2 py-0.5 rounded text-xs font-medium bg-[#EF4444]/15 text-[#DC2626] dark:text-[#EF4444] border border-[#EF4444]/30 whitespace-nowrap">
          <XCircle className="w-3.5 h-3.5 shrink-0" />
          Failed
        </span>
      );
  }
}

export function OperationLabel({ operation }: { operation: string }) {
  if (operation === 'INSERT') {
    return (
      <span className="inline-flex items-center px-1.5 py-0.5 rounded text-[11px] font-mono font-medium bg-[#22C55E]/15 text-[#16A34A] dark:text-[#22C55E] border border-[#22C55E]/25">
        INSERT
      </span>
    );
  }
  if (operation === 'UPDATE') {
    return (
      <span className="inline-flex items-center px-1.5 py-0.5 rounded text-[11px] font-mono font-medium bg-[#38BDF8]/15 text-[#0284C7] dark:text-[#38BDF8] border border-[#38BDF8]/25">
        UPDATE
      </span>
    );
  }
  return (
    <span className="inline-flex items-center px-1.5 py-0.5 rounded text-[11px] font-mono font-medium bg-[#EF4444]/15 text-[#DC2626] dark:text-[#EF4444] border border-[#EF4444]/25">
      DELETE
    </span>
  );
}
