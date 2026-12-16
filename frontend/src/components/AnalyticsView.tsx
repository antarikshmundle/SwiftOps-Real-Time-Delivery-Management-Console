import { Download, Gauge, IndianRupee, Package, Percent, RefreshCw, Timer, X } from "lucide-react";
import { useCallback, useEffect, useState, type ReactNode } from "react";
import { api, downloadFile, errorMessage } from "../lib/api";
import type { Analytics, OrderStatus } from "../lib/types";
import { fmtDuration, fmtMoney } from "../lib/utils";
import { Button, Card, STATUS_META, Spinner } from "./ui";

interface Props {
  open: boolean;
  token: string;
  /** Changes whenever order statuses change, triggering a refresh while open. */
  refreshKey: string;
  onClose: () => void;
}

function Kpi({ icon, label, value, hint }: { icon: ReactNode; label: string; value: string; hint?: string }) {
  return (
    <Card className="p-4">
      <div className="flex items-center gap-2 text-xs font-medium text-slate-400">
        {icon}
        {label}
      </div>
      <div className="mt-2 text-2xl font-semibold tracking-tight text-white">{value}</div>
      {hint && <div className="mt-0.5 text-xs text-slate-500">{hint}</div>}
    </Card>
  );
}

export default function AnalyticsView({ open, token, refreshKey, onClose }: Props) {
  const [data, setData] = useState<Analytics | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [exporting, setExporting] = useState(false);
  const [exported, setExported] = useState<string | null>(null);

  const exportCsv = useCallback(async () => {
    setExporting(true);
    setExported(null);
    try {
      const stamp = new Date().toISOString().slice(0, 19).replace(/[-:T]/g, "");
      setExported(await downloadFile("/api/analytics/export", token, `swiftops-orders-${stamp}.csv`));
      setError(null);
    } catch (err) {
      setError(`CSV export failed: ${errorMessage(err)}`);
    } finally {
      setExporting(false);
    }
  }, [token]);

  const load = useCallback(async () => {
    setLoading(true);
    try {
      setData(await api<Analytics>("/api/analytics", { token }));
      setError(null);
    } catch (err) {
      setError(errorMessage(err));
    } finally {
      setLoading(false);
    }
  }, [token]);

  useEffect(() => {
    if (!open) return;
    const t = window.setTimeout(load, 300); // debounce bursts of status changes
    return () => window.clearTimeout(t);
  }, [open, refreshKey, load]);

  if (!open) return null;

  const maxTotal = Math.max(1, ...(data?.orders_per_rider.map((r) => r.total) ?? [1]));
  const riders = [...(data?.orders_per_rider ?? [])].sort((a, b) => b.total - a.total);

  return (
    <div className="fixed inset-0 z-[1500] flex justify-end bg-slate-950/60 backdrop-blur-sm" onMouseDown={onClose}>
      <aside
        onMouseDown={(e) => e.stopPropagation()}
        className="flex h-full w-full max-w-xl flex-col border-l border-slate-800 bg-slate-950 shadow-2xl"
      >
        <header className="flex items-center justify-between border-b border-slate-800 px-5 py-4">
          <div>
            <h2 className="flex items-center gap-2 text-base font-semibold">
              <Gauge className="h-4 w-4 text-indigo-400" /> Analytics
            </h2>
            <p className="text-xs text-slate-500">Live operational metrics</p>
          </div>
          <div className="flex items-center gap-1">
            <Button variant="ghost" size="sm" onClick={load} loading={loading} aria-label="Refresh">
              {!loading && <RefreshCw className="h-3.5 w-3.5" />}
            </Button>
            <button onClick={onClose} className="rounded-lg p-1.5 text-slate-400 hover:bg-slate-800 hover:text-white" aria-label="Close analytics">
              <X className="h-4 w-4" />
            </button>
          </div>
        </header>

        <div className="flex-1 space-y-5 overflow-y-auto p-5">
          <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-slate-800 bg-slate-900/60 px-4 py-3">
            <div className="min-w-0">
              <p className="text-sm font-medium text-slate-200">Ops report</p>
              <p className="truncate text-xs text-slate-500">
                {exported ? `Saved ${exported}` : "All orders · store, rider, status, priority, delivery time"}
              </p>
            </div>
            <Button variant="primary" size="sm" onClick={exportCsv} loading={exporting}>
              {!exporting && <Download className="h-3.5 w-3.5" />} Download CSV Report
            </Button>
          </div>
          {error && <p className="rounded-lg bg-rose-500/10 px-3 py-2 text-sm text-rose-300 ring-1 ring-inset ring-rose-500/30">{error}</p>}
          {!data ? (
            <Spinner label="Loading analytics…" />
          ) : (
            <>
              <div className="grid grid-cols-2 gap-3">
                <Kpi
                  icon={<Timer className="h-3.5 w-3.5" />}
                  label="Avg delivery time"
                  value={fmtDuration(data.avg_delivery_seconds)}
                  hint={data.avg_delivery_minutes != null ? `${data.avg_delivery_minutes} min · placed → delivered` : "No deliveries yet"}
                />
                <Kpi
                  icon={<Percent className="h-3.5 w-3.5" />}
                  label="Cancellation rate"
                  value={`${data.cancellation_rate.toFixed(1)}%`}
                  hint={`${data.status_counts.cancelled} cancelled`}
                />
                <Kpi icon={<Package className="h-3.5 w-3.5" />} label="Total orders" value={String(data.total_orders)} hint={`${data.status_counts.delivered} delivered`} />
                <Kpi icon={<IndianRupee className="h-3.5 w-3.5" />} label="Delivered revenue" value={fmtMoney(data.delivered_revenue)} />
              </div>

              <Card className="p-4">
                <h3 className="mb-3 text-xs font-semibold uppercase tracking-wider text-slate-400">Status breakdown</h3>
                <div className="flex h-2.5 overflow-hidden rounded-full bg-slate-800">
                  {(Object.keys(STATUS_META) as OrderStatus[]).map((s) => {
                    const n = data.status_counts[s] ?? 0;
                    return n ? <div key={s} className={STATUS_META[s].dot} style={{ width: `${(n / Math.max(1, data.total_orders)) * 100}%` }} title={`${STATUS_META[s].label}: ${n}`} /> : null;
                  })}
                </div>
                <div className="mt-3 grid grid-cols-2 gap-x-4 gap-y-1.5 sm:grid-cols-3">
                  {(Object.keys(STATUS_META) as OrderStatus[]).map((s) => (
                    <div key={s} className="flex items-center gap-1.5 text-xs text-slate-400">
                      <span className={`h-2 w-2 rounded-full ${STATUS_META[s].dot}`} />
                      <span className="truncate">{STATUS_META[s].label}</span>
                      <span className="ml-auto font-mono text-slate-200">{data.status_counts[s] ?? 0}</span>
                    </div>
                  ))}
                </div>
              </Card>

              <Card className="p-4">
                <div className="mb-3 flex items-center justify-between">
                  <h3 className="text-xs font-semibold uppercase tracking-wider text-slate-400">Orders per rider</h3>
                  <div className="flex items-center gap-3 text-[11px] text-slate-500">
                    <span className="flex items-center gap-1"><span className="h-2 w-2 rounded-sm bg-emerald-500" />delivered</span>
                    <span className="flex items-center gap-1"><span className="h-2 w-2 rounded-sm bg-indigo-500" />active</span>
                  </div>
                </div>
                <ul className="space-y-2.5">
                  {riders.map((r) => {
                    const other = r.total - r.delivered - r.active;
                    return (
                      <li key={r.rider_id} className="grid grid-cols-[7.5rem_1fr_auto] items-center gap-3 text-xs">
                        <span className="truncate text-slate-300">{r.name}</span>
                        <div className="flex h-2 overflow-hidden rounded-full bg-slate-800" style={{ width: `${(r.total / maxTotal) * 100}%`, minWidth: r.total ? "0.5rem" : 0 }}>
                          <div className="bg-emerald-500" style={{ flexGrow: r.delivered }} />
                          <div className="bg-indigo-500" style={{ flexGrow: r.active }} />
                          <div className="bg-slate-600" style={{ flexGrow: other }} />
                        </div>
                        <span className="font-mono text-slate-400">
                          <span className="text-slate-100">{r.total}</span>
                          {r.active > 0 && <span className="text-indigo-300"> · {r.active} live</span>}
                        </span>
                      </li>
                    );
                  })}
                </ul>
              </Card>
            </>
          )}
        </div>
      </aside>
    </div>
  );
}
