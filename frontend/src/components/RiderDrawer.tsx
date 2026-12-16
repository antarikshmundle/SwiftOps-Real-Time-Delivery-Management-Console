import { Layers, Mail, Navigation, Package, Timer, X } from "lucide-react";
import type { OrderDetail, Rider } from "../lib/types";
import { MAX_ACTIVE_ORDERS } from "../lib/types";
import { RIDER_SPEED_MPS, cx, fmtDistance, fmtDuration, fmtMoney, haversineKm, sequenceStops, waypointOf } from "../lib/utils";
import { LoadBadge, StatusBadge } from "./ui";

export function orderTarget(o: OrderDetail): { label: string; lat: number; lng: number } {
  return o.status === "rider_assigned"
    ? { label: o.store.name, lat: o.store.lat, lng: o.store.lng }
    : { label: o.customer_name, lat: o.customer_lat, lng: o.customer_lng };
}

function AvailabilitySwitch({
  online,
  busy,
  onChange,
}: {
  online: boolean;
  busy: boolean;
  onChange: (next: boolean) => void;
}) {
  return (
    <button
      type="button"
      role="switch"
      aria-checked={online}
      aria-label={online ? "Set rider offline" : "Set rider online"}
      disabled={busy}
      onClick={() => onChange(!online)}
      className={cx(
        "relative inline-flex h-6 w-11 shrink-0 items-center rounded-full transition-colors focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-indigo-400 disabled:opacity-60",
        online ? "bg-emerald-500" : "bg-slate-700",
      )}
    >
      <span className={cx("inline-block h-5 w-5 rounded-full bg-white shadow transition-transform", online ? "translate-x-5" : "translate-x-0.5", busy && "animate-pulse")} />
    </button>
  );
}

export default function RiderDrawer({
  rider,
  activeOrders,
  onClose,
  onToggleAvailability,
  toggling = false,
}: {
  rider: Rider;
  activeOrders: OrderDetail[];
  onClose: () => void;
  onToggleAvailability: (riderId: number, isOnline: boolean) => void;
  toggling?: boolean;
}) {
  const load = rider.active_orders_count;
  const status = !rider.is_online ? "Offline" : load === 0 ? "Idle" : load >= MAX_ACTIVE_ORDERS ? "At capacity" : "On delivery";

  return (
    <aside className="fixed inset-x-0 bottom-0 z-[1200] max-h-[70dvh] overflow-y-auto rounded-t-2xl border border-slate-800 bg-slate-900/95 shadow-2xl backdrop-blur lg:absolute lg:inset-x-auto lg:bottom-auto lg:right-3 lg:top-3 lg:max-h-[calc(100%-1.5rem)] lg:w-80 lg:rounded-2xl">
      <header className="flex items-start justify-between gap-3 border-b border-slate-800 p-4">
        <div className="min-w-0">
          <p className="text-[11px] font-medium uppercase tracking-wider text-slate-500">Rider #{rider.id}</p>
          <h2 className="truncate text-base font-semibold text-white">{rider.name}</h2>
          {rider.email && (
            <p className="mt-0.5 flex items-center gap-1 truncate text-xs text-slate-400">
              <Mail className="h-3 w-3" /> {rider.email}
            </p>
          )}
        </div>
        <button onClick={onClose} className="rounded-lg p-1 text-slate-400 hover:bg-slate-800 hover:text-white" aria-label="Close rider panel">
          <X className="h-4 w-4" />
        </button>
      </header>

      <div className="grid grid-cols-2 gap-2 p-4">
        <div className="col-span-2 flex items-center justify-between gap-3 rounded-lg bg-slate-950/60 p-2.5 ring-1 ring-inset ring-slate-800">
          <div className="min-w-0">
            <p className="text-sm font-medium">{rider.is_online ? "Online" : "Offline"}</p>
            <p className="text-[11px] text-slate-500">
              {rider.is_online
                ? load > 0
                  ? "Must finish active orders before going offline"
                  : "Eligible for auto-assignment"
                : "Excluded from auto-assignment"}
            </p>
          </div>
          <AvailabilitySwitch online={rider.is_online} busy={toggling} onChange={(next) => onToggleAvailability(rider.id, next)} />
        </div>
        <div className="rounded-lg bg-slate-950/60 p-2.5 ring-1 ring-inset ring-slate-800">
          <p className="text-[11px] text-slate-500">Status</p>
          <p className="mt-0.5 flex items-center gap-1.5 text-sm font-medium">
            <span className={cx("h-2 w-2 rounded-full", rider.is_online ? "bg-emerald-400" : "bg-slate-500")} />
            {status}
          </p>
        </div>
        <div className="rounded-lg bg-slate-950/60 p-2.5 ring-1 ring-inset ring-slate-800">
          <p className="text-[11px] text-slate-500">Load</p>
          <div className="mt-1">
            <LoadBadge load={load} />
          </div>
        </div>
        <div className="col-span-2 rounded-lg bg-slate-950/60 p-2.5 font-mono text-[11px] text-slate-400 ring-1 ring-inset ring-slate-800">
          {rider.current_lat.toFixed(5)}, {rider.current_lng.toFixed(5)}
        </div>
      </div>

      <div className="px-4 pb-4">
        <h3 className="mb-2 flex items-center gap-1.5 text-xs font-semibold uppercase tracking-wider text-slate-400">
          <Package className="h-3.5 w-3.5" /> Active orders
          {activeOrders.length >= 2 && (
            <span
              className="ml-auto inline-flex items-center gap-1 rounded-full bg-violet-500/15 px-2 py-0.5 text-[10px] font-bold text-violet-200 ring-1 ring-inset ring-violet-500/40"
              title="Smart batching: priority first, then nearest waypoint"
            >
              <Layers className="h-3 w-3" /> BATCHED ({activeOrders.length})
            </span>
          )}
        </h3>
        {activeOrders.length === 0 ? (
          <p className="rounded-lg border border-dashed border-slate-800 p-4 text-center text-xs text-slate-500">No active orders</p>
        ) : (
          <ul className="space-y-2">
            {sequenceStops(rider, activeOrders).map((o, i) => {
              const t = waypointOf(o);
              const km = haversineKm(rider.current_lat, rider.current_lng, t.lat, t.lng);
              return (
                <li key={o.id} className={cx("rounded-lg border bg-slate-950/40 p-3", i === 0 ? "border-indigo-500/40" : "border-slate-800")}>
                  <div className="flex items-center justify-between gap-2">
                    <span className="text-sm font-medium">
                      <span
                        className={cx(
                          "mr-1.5 rounded px-1.5 py-0.5 text-[10px] font-bold uppercase",
                          i === 0 ? "bg-indigo-500/20 text-indigo-200" : "bg-slate-800 text-slate-400",
                        )}
                      >
                        Stop {i + 1}
                      </span>
                      <span className="font-mono text-xs text-slate-500">#{o.id}</span> {o.customer_name}
                    </span>
                    <StatusBadge status={o.status} />
                  </div>
                  <p className="mt-1 text-xs text-slate-400">
                    {o.store.name} · {fmtMoney(o.amount)}
                    {o.eta_seconds != null && (
                      <span className="ml-2 inline-flex items-center gap-1 rounded-full bg-emerald-500/10 px-1.5 font-mono text-[10px] font-semibold text-emerald-300">
                        <Timer className="h-3 w-3" /> ETA ~{fmtDuration(o.eta_seconds)}
                      </span>
                    )}
                  </p>
                  <p className={cx("mt-2 flex items-center gap-1 text-xs", i === 0 ? "text-indigo-300" : "text-slate-500")}>
                    <Navigation className="h-3 w-3" />
                    {i === 0 ? "Now heading to" : "Then:"} {t.kind === "pickup" ? "pickup @" : "drop-off @"} {t.label}
                    <span className="ml-auto text-slate-400">
                      {fmtDistance(km)}
                      {i === 0 && ` · ~${fmtDuration((km * 1000) / RIDER_SPEED_MPS)}`}
                    </span>
                  </p>
                </li>
              );
            })}
          </ul>
        )}
        <div className="mt-3 flex items-center gap-3 text-[11px] text-slate-500">
          <span className="flex items-center gap-1"><span className="h-0.5 w-4 border-t-2 border-dashed border-amber-500" /> to store</span>
          <span className="flex items-center gap-1"><span className="h-0.5 w-4 bg-emerald-500" /> to customer</span>
        </div>
      </div>
    </aside>
  );
}
