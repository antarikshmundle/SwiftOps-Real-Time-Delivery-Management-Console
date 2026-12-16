import { Ban, Check, Clock, MapPin, Truck } from "lucide-react";
import { memo, useMemo, useState } from "react";
import { AUTO_CANCEL_SECONDS, type OrderDetail, type OrderStatus, type Rider } from "../lib/types";
import { cx, fmtClock, fmtDuration, fmtMoney, timeAgo, toMs } from "../lib/utils";
import { Button, STATUS_META, StatusBadge } from "./ui";

const TABS: OrderStatus[] = ["placed", "accepted", "rider_assigned", "picked_up", "delivered", "cancelled"];
const RENDER_LIMIT = 100;

function sortFor(status: OrderStatus): (a: OrderDetail, b: OrderDetail) => number {
  switch (status) {
    case "placed": // most urgent (oldest) first
      return (a, b) => toMs(a.created_at) - toMs(b.created_at);
    case "accepted":
    case "rider_assigned":
    case "picked_up":
      return (a, b) => toMs(a.accepted_at) - toMs(b.accepted_at) || a.id - b.id;
    case "delivered":
      return (a, b) => toMs(b.delivered_at) - toMs(a.delivered_at);
    default:
      return (a, b) => toMs(b.created_at) - toMs(a.created_at);
  }
}

interface Props {
  orders: OrderDetail[];
  riders: Record<number, Rider>;
  now: number;
  busyIds: Set<number>;
  onAccept: (id: number) => void;
  onCancel: (id: number) => void;
  onSelectRider: (id: number) => void;
}

export default function OrdersBoard({ orders, riders, now, busyIds, onAccept, onCancel, onSelectRider }: Props) {
  const [tab, setTab] = useState<OrderStatus>("placed");

  const grouped = useMemo(() => {
    const g = Object.fromEntries(TABS.map((s) => [s, [] as OrderDetail[]])) as Record<OrderStatus, OrderDetail[]>;
    for (const o of orders) g[o.status].push(o);
    for (const s of TABS) g[s].sort(sortFor(s));
    return g;
  }, [orders]);

  const list = grouped[tab];

  return (
    <div className="flex min-h-0 flex-1 flex-col">
      <div className="no-scrollbar flex gap-1 overflow-x-auto border-b border-slate-800 px-3 py-2">
        {TABS.map((s) => (
          <button
            key={s}
            onClick={() => setTab(s)}
            className={cx(
              "flex shrink-0 items-center gap-1.5 rounded-lg px-2.5 py-1.5 text-xs font-medium transition",
              tab === s ? "bg-slate-800 text-white ring-1 ring-inset ring-slate-700" : "text-slate-400 hover:bg-slate-900 hover:text-slate-200",
            )}
          >
            <span className={cx("h-1.5 w-1.5 rounded-full", STATUS_META[s].dot)} />
            {STATUS_META[s].label}
            <span className="rounded-md bg-slate-950/60 px-1.5 font-mono text-[10px] text-slate-300">{grouped[s].length}</span>
          </button>
        ))}
      </div>

      <div className="min-h-0 flex-1 space-y-2 overflow-y-auto p-3">
        {list.length === 0 && (
          <div className="rounded-xl border border-dashed border-slate-800 p-8 text-center text-sm text-slate-500">
            No {STATUS_META[tab].label.toLowerCase()} orders
          </div>
        )}
        {list.slice(0, RENDER_LIMIT).map((o) => (
          <OrderCard
            key={o.id}
            order={o}
            riderName={o.rider_id != null ? riders[o.rider_id]?.name ?? o.rider?.name : undefined}
            now={o.status === "placed" ? now : 0}
            busy={busyIds.has(o.id)}
            onAccept={onAccept}
            onCancel={onCancel}
            onSelectRider={onSelectRider}
          />
        ))}
        {list.length > RENDER_LIMIT && (
          <p className="py-2 text-center text-xs text-slate-500">
            Showing latest {RENDER_LIMIT} of {list.length}
          </p>
        )}
      </div>
    </div>
  );
}

const OrderCard = memo(function OrderCard({
  order: o,
  riderName,
  now,
  busy,
  onAccept,
  onCancel,
  onSelectRider,
}: {
  order: OrderDetail;
  riderName?: string;
  now: number;
  busy: boolean;
  onAccept: (id: number) => void;
  onCancel: (id: number) => void;
  onSelectRider: (id: number) => void;
}) {
  const canCancel = o.status === "placed" || o.status === "accepted";
  const remaining = o.status === "placed" ? AUTO_CANCEL_SECONDS - (now - toMs(o.created_at)) / 1000 : 0;
  const pct = Math.max(0, Math.min(100, (remaining / AUTO_CANCEL_SECONDS) * 100));

  return (
    <article className="rounded-xl border border-slate-800 bg-slate-900 p-3 transition hover:border-slate-700">
      <div className="flex items-start justify-between gap-2">
        <div className="min-w-0">
          <div className="flex items-center gap-2">
            <span className="font-mono text-xs text-slate-500">#{o.id}</span>
            <h3 className="truncate text-sm font-semibold text-slate-100">{o.customer_name}</h3>
          </div>
          <p className="mt-0.5 flex items-center gap-1 truncate text-xs text-slate-400">
            <MapPin className="h-3 w-3 shrink-0" />
            {o.store.name}
          </p>
        </div>
        <div className="text-right">
          <div className="text-sm font-semibold text-slate-100">{fmtMoney(o.amount)}</div>
          <StatusBadge status={o.status} />
        </div>
      </div>

      {o.status === "placed" && (
        <div className="mt-3">
          <div className="flex items-center justify-between text-[11px]">
            <span className={cx("flex items-center gap-1", remaining < 30 ? "text-rose-300" : "text-slate-400")}>
              <Clock className="h-3 w-3" />
              {remaining > 0 ? <>Auto-cancel in {fmtClock(remaining)}</> : "Auto-cancelling…"}
            </span>
            <span className="text-slate-500">placed {timeAgo(o.created_at, now)}</span>
          </div>
          <div className="mt-1 h-1 overflow-hidden rounded-full bg-slate-800">
            <div
              className={cx("h-full rounded-full transition-[width] duration-1000 ease-linear", remaining < 30 ? "bg-rose-500" : "bg-sky-500")}
              style={{ width: `${pct}%` }}
            />
          </div>
        </div>
      )}

      {o.status === "accepted" && (
        <p className="mt-2 rounded-lg bg-amber-500/5 px-2 py-1.5 text-[11px] text-amber-200/90 ring-1 ring-inset ring-amber-500/20">
          All riders at capacity — auto-assigns as soon as a slot frees up.
        </p>
      )}

      {(o.status === "rider_assigned" || o.status === "picked_up" || o.status === "delivered") && o.rider_id != null && (
        <div className="mt-2 flex items-center justify-between text-xs">
          <button
            onClick={() => onSelectRider(o.rider_id!)}
            className="flex items-center gap-1 text-indigo-300 hover:text-indigo-200 hover:underline"
          >
            <Truck className="h-3.5 w-3.5" />
            {riderName ?? `Rider ${o.rider_id}`}
          </button>
          <span className="text-slate-500">
            {o.status === "delivered"
              ? `in ${fmtDuration((toMs(o.delivered_at) - toMs(o.created_at)) / 1000)}`
              : o.status === "picked_up"
                ? "→ customer"
                : "→ store"}
          </span>
        </div>
      )}

      {(o.status === "placed" || canCancel) && (
        <div className="mt-3 flex gap-2">
          {o.status === "placed" && (
            <Button variant="primary" size="sm" className="flex-1" loading={busy} onClick={() => onAccept(o.id)}>
              <Check className="h-3.5 w-3.5" /> Accept
            </Button>
          )}
          {canCancel && (
            <Button variant="danger" size="sm" className={o.status === "accepted" ? "flex-1" : ""} disabled={busy} onClick={() => onCancel(o.id)}>
              <Ban className="h-3.5 w-3.5" /> Cancel
            </Button>
          )}
        </div>
      )}
    </article>
  );
});
