import { Ban, Check, CheckCheck, ChevronDown, Clock, Flame, MapPin, Search, Shuffle, Star, Timer, Truck, X } from "lucide-react";
import { memo, useDeferredValue, useMemo, useState } from "react";
import { AUTO_CANCEL_SECONDS, type OrderDetail, type OrderStatus, type Rider, type Store } from "../lib/types";
import { byDispatchOrder, cx, fmtClock, fmtDuration, fmtMoney, timeAgo, toMs } from "../lib/utils";
import { Button, STATUS_META, StatusBadge } from "./ui";

const TABS: OrderStatus[] = ["placed", "accepted", "rider_assigned", "picked_up", "delivered", "cancelled"];
const RENDER_LIMIT = 100;
export const SLA_WARN_SECONDS = 30;

const slaRemaining = (o: OrderDetail, now: number) => AUTO_CANCEL_SECONDS - (now - toMs(o.created_at)) / 1000;

export const PRIORITY_STATUSES: OrderStatus[] = ["placed", "accepted", "rider_assigned", "picked_up"];

function sortFor(status: OrderStatus): (a: OrderDetail, b: OrderDetail) => number {
  switch (status) {
    case "placed": // priority first, then most urgent (oldest)
      return (a, b) => Number(b.is_priority) - Number(a.is_priority) || toMs(a.created_at) - toMs(b.created_at);
    case "accepted":
    case "rider_assigned":
    case "picked_up":
      return byDispatchOrder;
    case "delivered":
      return (a, b) => toMs(b.delivered_at) - toMs(a.delivered_at);
    default:
      return (a, b) => toMs(b.created_at) - toMs(a.created_at);
  }
}

interface Props {
  orders: OrderDetail[];
  stores: Store[];
  riders: Record<number, Rider>;
  now: number;
  busyIds: Set<number>;
  onAccept: (id: number) => void;
  onCancel: (id: number) => void;
  onTogglePriority: (id: number) => void;
  onReassign: (id: number) => void;
  onSelectRider: (id: number) => void;
  onBulkAccept: () => void;
  bulkAccepting: boolean;
}

export default function OrdersBoard({
  orders,
  stores,
  riders,
  now,
  busyIds,
  onAccept,
  onCancel,
  onTogglePriority,
  onReassign,
  onSelectRider,
  onBulkAccept,
  bulkAccepting,
}: Props) {
  const [tab, setTab] = useState<OrderStatus>("placed");
  const [query, setQuery] = useState("");
  const [storeId, setStoreId] = useState<number | "all">("all");
  const q = useDeferredValue(query.trim().toLowerCase().replace(/^#/, ""));

  const filtered = useMemo(
    () =>
      orders.filter(
        (o) =>
          (storeId === "all" || o.store_id === storeId) &&
          (!q || String(o.id).startsWith(q) || o.customer_name.toLowerCase().includes(q)),
      ),
    [orders, storeId, q],
  );

  const grouped = useMemo(() => {
    const g = Object.fromEntries(TABS.map((s) => [s, [] as OrderDetail[]])) as Record<OrderStatus, OrderDetail[]>;
    for (const o of filtered) g[o.status].push(o);
    for (const s of TABS) g[s].sort(sortFor(s));
    return g;
  }, [filtered]);

  const atRisk = grouped.placed.filter((o) => slaRemaining(o, now) < SLA_WARN_SECONDS).length;
  const list = grouped[tab];
  const filtering = q !== "" || storeId !== "all";

  return (
    <div className="flex min-h-0 flex-1 flex-col">
      <div className="flex gap-2 border-b border-slate-800 px-3 pt-3 pb-2">
        <label className="relative min-w-0 flex-1">
          <Search className="pointer-events-none absolute left-2.5 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-slate-500" />
          <input
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder="Search #ID or customer"
            aria-label="Search orders by ID or customer name"
            className="w-full rounded-lg border border-slate-800 bg-slate-900 py-1.5 pl-8 pr-7 text-xs text-slate-100 placeholder-slate-500 outline-none focus:border-indigo-500"
          />
          {query && (
            <button onClick={() => setQuery("")} className="absolute right-2 top-1/2 -translate-y-1/2 text-slate-500 hover:text-slate-200" aria-label="Clear search">
              <X className="h-3.5 w-3.5" />
            </button>
          )}
        </label>
        <select
          value={storeId}
          onChange={(e) => setStoreId(e.target.value === "all" ? "all" : Number(e.target.value))}
          aria-label="Filter by store"
          className="w-36 shrink-0 rounded-lg border border-slate-800 bg-slate-900 px-2 py-1.5 text-xs text-slate-100 outline-none focus:border-indigo-500"
        >
          <option value="all">All stores</option>
          {stores.map((s) => (
            <option key={s.id} value={s.id}>
              {s.name.replace(/^SwiftOps\s+/, "")}
            </option>
          ))}
        </select>
      </div>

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
            {s === "placed" && atRisk > 0 && (
              <span className="animate-pulse rounded-md bg-rose-500 px-1.5 font-mono text-[10px] font-semibold text-white" title={`${atRisk} order(s) about to auto-cancel`}>
                {atRisk}!
              </span>
            )}
          </button>
        ))}
      </div>

      {tab === "placed" && (
        <div className="flex items-center justify-between gap-2 border-b border-slate-800 bg-slate-900/40 px-3 py-1.5">
          <span className="text-[11px] text-slate-400">
            {grouped.placed.length} awaiting acceptance{filtering && " (filtered)"}
            <span className="hidden text-slate-600 sm:inline"> · bulk takes the 10 oldest</span>
          </span>
          <Button
            size="sm"
            variant="primary"
            loading={bulkAccepting}
            disabled={orders.every((o) => o.status !== "placed")}
            onClick={onBulkAccept}
            title="Accept up to 10 oldest placed orders and auto-assign riders (2-order cap enforced server-side)"
          >
            {!bulkAccepting && <CheckCheck className="h-3.5 w-3.5" />} Accept All Placed
          </Button>
        </div>
      )}

      <div className="min-h-0 flex-1 space-y-2 overflow-y-auto p-3">
        {list.length === 0 && (
          <div className="rounded-xl border border-dashed border-slate-800 p-8 text-center text-sm text-slate-500">
            {filtering ? "No orders match the current filters" : `No ${STATUS_META[tab].label.toLowerCase()} orders`}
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
            onTogglePriority={onTogglePriority}
            onReassign={onReassign}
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
  onTogglePriority,
  onReassign,
  onSelectRider,
}: {
  order: OrderDetail;
  riderName?: string;
  now: number;
  busy: boolean;
  onAccept: (id: number) => void;
  onCancel: (id: number) => void;
  onTogglePriority: (id: number) => void;
  onReassign: (id: number) => void;
  onSelectRider: (id: number) => void;
}) {
  const canCancel = o.status === "placed" || o.status === "accepted";
  const canPrioritize = PRIORITY_STATUSES.includes(o.status);
  const remaining = o.status === "placed" ? slaRemaining(o, now) : 0;
  const pct = Math.max(0, Math.min(100, (remaining / AUTO_CANCEL_SECONDS) * 100));
  const critical = o.status === "placed" && remaining < SLA_WARN_SECONDS;

  return (
    <article
      className={cx(
        "rounded-xl border bg-slate-900 p-3 transition",
        critical
          ? "border-rose-500/60 shadow-[0_0_0_1px_rgba(244,63,94,0.25),0_0_18px_-4px_rgba(244,63,94,0.45)]"
          : o.is_priority
            ? "border-yellow-400/50 shadow-[inset_3px_0_0_0_rgba(250,204,21,0.9)]"
            : "border-slate-800 hover:border-slate-700",
      )}
    >
      <div className="flex items-start justify-between gap-2">
        <div className="min-w-0">
          <div className="flex items-center gap-1.5">
            {canPrioritize && (
              <button
                onClick={() => onTogglePriority(o.id)}
                disabled={busy}
                aria-pressed={o.is_priority}
                aria-label={o.is_priority ? `Remove priority from order ${o.id}` : `Mark order ${o.id} as priority`}
                title={o.is_priority ? "Remove priority" : "Mark as priority — dispatched first"}
                className={cx(
                  "-ml-1 rounded-md p-0.5 transition disabled:opacity-50",
                  o.is_priority ? "text-yellow-400 hover:text-yellow-300" : "text-slate-600 hover:bg-slate-800 hover:text-yellow-300",
                )}
              >
                <Star className="h-3.5 w-3.5" fill={o.is_priority ? "currentColor" : "none"} />
              </button>
            )}
            <span className="font-mono text-xs text-slate-500">#{o.id}</span>
            <h3 className="truncate text-sm font-semibold text-slate-100">{o.customer_name}</h3>
            {o.is_priority && (
              <span className="shrink-0 rounded bg-gradient-to-r from-yellow-300 to-amber-400 px-1.5 py-px text-[9px] font-extrabold tracking-[0.12em] text-slate-950 shadow-sm shadow-amber-500/40">
                PRIORITY
              </span>
            )}
          </div>
          <p className="mt-0.5 flex items-center gap-1 truncate text-xs text-slate-400">
            <MapPin className="h-3 w-3 shrink-0" />
            {o.store.name}
          </p>
        </div>
        <div className="flex flex-col items-end gap-1">
          <div className="text-sm font-semibold text-slate-100">{fmtMoney(o.amount)}</div>
          {critical ? (
            <span className="inline-flex animate-pulse items-center gap-1 rounded-full bg-gradient-to-r from-rose-500 to-amber-500 px-2 py-0.5 text-[11px] font-semibold text-white shadow-lg shadow-rose-500/30">
              <Flame className="h-3 w-3" /> SLA {fmtClock(remaining)}
            </span>
          ) : (
            <StatusBadge status={o.status} />
          )}
        </div>
      </div>

      {o.status === "placed" && (
        <div className="mt-3">
          <div className="flex items-center justify-between text-[11px]">
            <span className={cx("flex items-center gap-1", critical ? "font-medium text-rose-300" : "text-slate-400")}>
              <Clock className="h-3 w-3" />
              {remaining > 0 ? <>Auto-cancel in {fmtClock(remaining)}</> : "Auto-cancelling…"}
            </span>
            <span className="text-slate-500">placed {timeAgo(o.created_at, now)}</span>
          </div>
          <div className="mt-1 h-1 overflow-hidden rounded-full bg-slate-800">
            <div
              className={cx("h-full rounded-full transition-[width] duration-1000 ease-linear", critical ? "bg-gradient-to-r from-rose-500 to-amber-400" : "bg-sky-500")}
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
          <span className="flex items-center gap-2 text-slate-500">
            {o.status === "delivered"
              ? `in ${fmtDuration((toMs(o.delivered_at) - toMs(o.created_at)) / 1000)}`
              : o.status === "picked_up"
                ? "→ customer"
                : "→ store"}
            {o.eta_seconds != null && (
              <span
                className="inline-flex items-center gap-1 rounded-full bg-emerald-500/10 px-1.5 py-0.5 font-mono text-[10px] font-semibold text-emerald-300 ring-1 ring-inset ring-emerald-500/30"
                title="Live ETA to customer (server-computed each tick)"
              >
                <Timer className="h-3 w-3" />
                ETA ~{fmtDuration(o.eta_seconds)}
              </span>
            )}
          </span>
        </div>
      )}

      {o.status === "rider_assigned" && (
        <div className="mt-2 flex justify-end">
          <Button
            size="sm"
            variant="ghost"
            disabled={busy}
            onClick={() => onReassign(o.id)}
            title="Force-reassign to the nearest other online rider with a free slot"
            className="text-fuchsia-300 ring-1 ring-inset ring-fuchsia-500/30 hover:bg-fuchsia-500/10 hover:text-fuchsia-200"
          >
            <Shuffle className="h-3.5 w-3.5" /> Reassign
          </Button>
        </div>
      )}

      <StatusTimeline order={o} />

      {canCancel && (
        <div className="mt-3 flex gap-2">
          {o.status === "placed" && (
            <Button variant="primary" size="sm" className="flex-1" loading={busy} onClick={() => onAccept(o.id)}>
              <Check className="h-3.5 w-3.5" /> Accept
            </Button>
          )}
          <Button variant="danger" size="sm" className={o.status === "accepted" ? "flex-1" : ""} disabled={busy} onClick={() => onCancel(o.id)}>
            <Ban className="h-3.5 w-3.5" /> Cancel
          </Button>
        </div>
      )}
    </article>
  );
});

const TIME_FMT = new Intl.DateTimeFormat(undefined, { hour: "2-digit", minute: "2-digit", second: "2-digit" });
const DATE_FMT = new Intl.DateTimeFormat(undefined, { month: "short", day: "numeric" });

function fmtStamp(iso: string): string {
  const d = new Date(toMs(iso));
  const sameDay = d.toDateString() === new Date().toDateString();
  return sameDay ? TIME_FMT.format(d) : `${DATE_FMT.format(d)} ${TIME_FMT.format(d)}`;
}

type Step = { key: string; label: string; at: string | null | undefined; tone: string };

function timelineSteps(o: OrderDetail): Step[] {
  const steps: Step[] = [
    { key: "placed", label: "Placed", at: o.created_at, tone: "bg-sky-400" },
    { key: "accepted", label: "Accepted", at: o.accepted_at, tone: "bg-amber-400" },
  ];
  if (o.status === "cancelled") {
    steps.push({ key: "cancelled", label: "Cancelled", at: o.cancelled_at, tone: "bg-rose-400" });
    return steps.filter((s) => s.key !== "accepted" || s.at); // never-accepted cancels skip that step
  }
  steps.push(
    { key: "picked_up", label: "Picked Up", at: o.picked_up_at, tone: "bg-violet-400" },
    { key: "delivered", label: "Delivered", at: o.delivered_at, tone: "bg-emerald-400" },
  );
  return steps;
}

/** Expandable per-order status timeline: Placed -> Accepted -> Picked Up -> Delivered (or Cancelled). */
function StatusTimeline({ order: o }: { order: OrderDetail }) {
  const [open, setOpen] = useState(false);
  const steps = timelineSteps(o);
  const done = steps.filter((s) => s.at).length;
  return (
    <div className="mt-2 border-t border-slate-800/70 pt-1.5">
      <button
        onClick={() => setOpen((v) => !v)}
        aria-expanded={open}
        aria-label={`${open ? "Hide" : "Show"} status timeline for order ${o.id}`}
        className="flex w-full items-center gap-1.5 text-[11px] text-slate-500 hover:text-slate-300"
      >
        <span className="flex gap-0.5" aria-hidden>
          {steps.map((s) => (
            <span key={s.key} className={cx("h-1 w-3 rounded-full", s.at ? s.tone : "bg-slate-700")} />
          ))}
        </span>
        Timeline · {done}/{steps.length}
        <ChevronDown className={cx("ml-auto h-3.5 w-3.5 transition-transform", open && "rotate-180")} />
      </button>
      {open && (
        <ol className="relative mt-2 ml-1.5 space-y-2 border-l border-slate-800 pl-3">
          {steps.map((s, i) => {
            const prev = steps.slice(0, i).reverse().find((p) => p.at);
            const delta = s.at && prev?.at ? (toMs(s.at) - toMs(prev.at)) / 1000 : null;
            return (
              <li key={s.key} className="relative">
                <span
                  className={cx(
                    "absolute top-1 -left-[17px] h-2 w-2 rounded-full ring-2 ring-slate-900",
                    s.at ? s.tone : "bg-slate-700",
                  )}
                />
                <div className="flex items-baseline justify-between gap-2 text-[11px]">
                  <span className={s.at ? "font-medium text-slate-200" : "text-slate-600"}>{s.label}</span>
                  <span className="font-mono text-slate-400">
                    {s.at ? fmtStamp(s.at) : "—"}
                    {delta != null && delta >= 0 && <span className="ml-1.5 text-slate-600">+{fmtDuration(delta)}</span>}
                  </span>
                </div>
              </li>
            );
          })}
        </ol>
      )}
    </div>
  );
}
