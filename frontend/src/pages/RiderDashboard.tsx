import { CircleCheck, Clock, LogOut, Navigation, Package, Timer, Truck, Zap } from "lucide-react";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import LiveMap from "../components/LiveMap";
import { orderTarget } from "../components/RiderDrawer";
import { Button, Card, ConnectionPill, Spinner, StatusBadge, Toast } from "../components/ui";
import { useAuth } from "../context/AuthContext";
import { api, errorMessage } from "../lib/api";
import { useLiveSocket, useNow, useToast } from "../lib/hooks";
import { isActive, MAX_ACTIVE_ORDERS, type OrderDetail, type RiderBrief, type RiderOrders, type StateUpdate, type Store } from "../lib/types";
import { RIDER_SPEED_MPS, cx, fmtDistance, fmtDuration, fmtMoney, haversineKm, sequenceStops, timeAgo, toMs } from "../lib/utils";

const HISTORY_LIMIT = 50;

export default function RiderDashboard() {
  const { token, user, logout } = useAuth();
  const [rider, setRider] = useState<RiderBrief | null>(null);
  const [orders, setOrders] = useState<Record<number, OrderDetail>>({});
  const [loadError, setLoadError] = useState<string | null>(null);
  const { toast, showToast, dismissToast } = useToast();
  const now = useNow(1000);

  const hydrate = useCallback(async () => {
    if (!token) return;
    try {
      const data = await api<RiderOrders>(`/api/riders/me/orders?past_limit=${HISTORY_LIMIT}`, { token });
      setRider(data.rider);
      setOrders(Object.fromEntries([...data.active, ...data.past].map((o) => [o.id, o])));
      setLoadError(null);
    } catch (err) {
      setLoadError(errorMessage(err));
    }
  }, [token]);

  const ordersRef = useRef(orders);
  ordersRef.current = orders;
  const riderIdRef = useRef<number | null>(null);
  riderIdRef.current = rider?.id ?? null;

  const onUpdate = useCallback(
    (u: StateUpdate) => {
      setRider((prev) => u.riders.find((r) => r.id === prev?.id) ?? prev);
      if (!u.orders.length) return;
      const me = riderIdRef.current;
      for (const o of u.orders) {
        const before = ordersRef.current[o.id];
        if (before && me != null && o.rider_id !== me) {
          showToast(`Order #${o.id} was reassigned by ops`, "info");
          continue;
        }
        if (!before && o.status === "rider_assigned") showToast(`New order #${o.id} assigned · pick up at ${o.store.name}`, "success");
        else if (before?.status === "picked_up" && o.status === "delivered") showToast(`Order #${o.id} delivered`, "success");
      }
      setOrders((prev) => {
        const next = { ...prev };
        for (const o of u.orders) {
          if (me != null && o.rider_id !== me) delete next[o.id]; // reassigned away
          else next[o.id] = o;
        }
        return next;
      });
    },
    [showToast],
  );

  useEffect(() => {
    void hydrate();
  }, [hydrate]);
  const connected = useLiveSocket(token, onUpdate, hydrate);

  const all = useMemo(() => Object.values(orders), [orders]);
  const active = useMemo(
    () => sequenceStops(rider, all.filter(isActive)),
    [all, rider],
  );
  const past = useMemo(
    () =>
      all
        .filter((o) => !isActive(o))
        .sort((a, b) => toMs(b.delivered_at ?? b.created_at) - toMs(a.delivered_at ?? a.created_at))
        .slice(0, HISTORY_LIMIT),
    [all],
  );
  const stores = useMemo(() => {
    const m = new Map<number, Store>();
    for (const o of active) m.set(o.store.id, o.store);
    return [...m.values()];
  }, [active]);

  const fitKey = `${rider?.id ?? 0}|${active.map((o) => `${o.id}:${o.status}`).join(",")}`;
  const fitPoints = useMemo<[number, number][]>(() => {
    if (!rider) return [];
    const pts: [number, number][] = [[rider.current_lat, rider.current_lng]];
    for (const o of active) pts.push([o.store.lat, o.store.lng], [o.customer_lat, o.customer_lng]);
    return pts;
    // Positions are read once per fitKey change; rider movement shouldn't re-fit.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [fitKey]);

  const current = active[0];
  const target = current ? orderTarget(current) : null;
  const km = rider && target ? haversineKm(rider.current_lat, rider.current_lng, target.lat, target.lng) : null;
  const load = rider?.active_orders_count ?? 0;
  const deliveredToday = past.filter((o) => o.status === "delivered" && now - toMs(o.delivered_at) < 86_400_000).length;

  return (
    <div className="min-h-dvh bg-slate-950 text-slate-100">
      <header className="sticky top-0 z-[1100] flex items-center gap-3 border-b border-slate-800 bg-slate-950/90 px-4 py-2.5 backdrop-blur">
        <div className="grid h-8 w-8 place-items-center rounded-lg bg-indigo-500">
          <Zap className="h-4 w-4 text-white" />
        </div>
        <div className="min-w-0 leading-tight">
          <div className="text-sm font-semibold">Rider Portal</div>
          <div className="truncate text-[11px] text-slate-500">{user?.name}</div>
        </div>
        <ConnectionPill connected={connected} />
        <Button variant="ghost" className="ml-auto" onClick={logout} aria-label="Log out">
          <LogOut className="h-4 w-4" /> <span className="hidden sm:inline">Logout</span>
        </Button>
      </header>

      {!rider ? (
        loadError ? (
          <p className="m-6 rounded-lg bg-rose-500/10 p-4 text-sm text-rose-300 ring-1 ring-inset ring-rose-500/30">{loadError}</p>
        ) : (
          <Spinner label="Loading your shift…" />
        )
      ) : (
        <main className="mx-auto max-w-6xl space-y-4 p-4">
          <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
            <Card className="p-4">
              <p className="text-xs text-slate-400">Status</p>
              <p className="mt-1 flex items-center gap-2 text-lg font-semibold">
                <span className={cx("h-2.5 w-2.5 rounded-full", rider.is_online ? "bg-emerald-400 shadow-[0_0_10px] shadow-emerald-400" : "bg-slate-500")} />
                {rider.is_online ? "Online" : "Offline"}
              </p>
            </Card>
            <Card className="p-4">
              <p className="text-xs text-slate-400">Slots in use</p>
              <p className="mt-1 text-lg font-semibold">
                {load} <span className="text-slate-500">/ {MAX_ACTIVE_ORDERS} active orders</span>
              </p>
              <div className="mt-2 flex gap-1">
                {Array.from({ length: MAX_ACTIVE_ORDERS }, (_, i) => (
                  <div key={i} className={cx("h-1.5 flex-1 rounded-full", i < load ? (load >= MAX_ACTIVE_ORDERS ? "bg-rose-500" : "bg-amber-500") : "bg-slate-800")} />
                ))}
              </div>
            </Card>
            <Card className="col-span-2 p-4">
              <p className="text-xs text-slate-400">Current task</p>
              {current && target ? (
                <>
                  <p className="mt-1 flex items-center gap-2 truncate text-lg font-semibold">
                    <Navigation className="h-4 w-4 shrink-0 text-indigo-400" />
                    {current.status === "rider_assigned" ? "Pick up at" : "Deliver to"} {target.label}
                  </p>
                  {km != null && (
                    <p className="text-xs text-slate-400">
                      #{current.id} · {fmtDistance(km)} away · ETA ~{fmtDuration((km * 1000) / RIDER_SPEED_MPS)}
                    </p>
                  )}
                </>
              ) : (
                <p className="mt-1 text-lg font-semibold text-slate-400">Waiting for assignment…</p>
              )}
            </Card>
          </div>

          <div className="grid gap-4 lg:grid-cols-5">
            <Card className="h-[340px] overflow-hidden lg:col-span-3 lg:h-[420px]">
              <LiveMap stores={stores} riders={[rider]} routeOrders={active} selectedRiderId={rider.id} fitKey={fitKey} fitPoints={fitPoints} zoom={14} />
            </Card>

            <Card className="flex flex-col lg:col-span-2">
              <h2 className="flex items-center gap-2 border-b border-slate-800 px-4 py-3 text-sm font-semibold">
                <Package className="h-4 w-4 text-indigo-400" /> Active orders
                <span className="ml-auto font-mono text-xs text-slate-500">{active.length}</span>
              </h2>
              <div className="flex-1 space-y-2 overflow-y-auto p-3">
                {active.length === 0 && (
                  <p className="rounded-lg border border-dashed border-slate-800 p-6 text-center text-sm text-slate-500">
                    No active orders. New assignments appear here instantly.
                  </p>
                )}
                {active.map((o, i) => (
                  <div key={o.id} className={cx("rounded-xl border p-3", i === 0 ? "border-indigo-500/40 bg-indigo-500/5" : "border-slate-800 bg-slate-950/40")}>
                    <div className="flex items-center justify-between gap-2">
                      <span className="text-sm font-semibold">
                        <span className="font-mono text-xs text-slate-500">#{o.id}</span> {o.customer_name}
                        {o.is_priority && (
                          <span className="ml-2 rounded bg-gradient-to-r from-yellow-300 to-amber-400 px-1.5 py-px align-middle text-[9px] font-extrabold tracking-[0.12em] text-slate-950">
                            PRIORITY
                          </span>
                        )}
                      </span>
                      <span className="flex items-center gap-1.5">
                        <span className="rounded bg-slate-800 px-1.5 py-0.5 text-[10px] font-bold uppercase text-slate-300">Stop {i + 1}</span>
                        <StatusBadge status={o.status} />
                      </span>
                    </div>
                    <div className="mt-2 space-y-1 text-xs text-slate-400">
                      {o.eta_seconds != null && (
                        <p className="flex items-center gap-1.5 text-emerald-300">
                          <Timer className="h-3.5 w-3.5" /> ETA ~{fmtDuration(o.eta_seconds)} to customer
                        </p>
                      )}
                      <p className="flex items-center gap-1.5">
                        <Truck className="h-3.5 w-3.5" /> Pickup: <span className="text-slate-200">{o.store.name}</span>
                      </p>
                      <p className="flex items-center gap-1.5">
                        <Clock className="h-3.5 w-3.5" /> Assigned {timeAgo(o.accepted_at, now)}
                        <span className="ml-auto font-medium text-slate-200">{fmtMoney(o.amount)}</span>
                      </p>
                    </div>
                  </div>
                ))}
              </div>
            </Card>
          </div>

          <Card>
            <h2 className="flex items-center gap-2 border-b border-slate-800 px-4 py-3 text-sm font-semibold">
              <CircleCheck className="h-4 w-4 text-emerald-400" /> Completed history
              <span className="ml-auto text-xs font-normal text-slate-500">{deliveredToday} delivered in last 24h</span>
            </h2>
            {past.length === 0 ? (
              <p className="p-6 text-center text-sm text-slate-500">No completed orders yet.</p>
            ) : (
              <div className="overflow-x-auto">
                <table className="w-full text-left text-sm">
                  <thead className="text-[11px] uppercase tracking-wider text-slate-500">
                    <tr>
                      <th className="px-4 py-2 font-medium">Order</th>
                      <th className="px-4 py-2 font-medium">Store</th>
                      <th className="px-4 py-2 font-medium">Status</th>
                      <th className="hidden px-4 py-2 font-medium sm:table-cell">Duration</th>
                      <th className="px-4 py-2 text-right font-medium">Amount</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-800">
                    {past.map((o) => (
                      <tr key={o.id} className="hover:bg-slate-800/30">
                        <td className="px-4 py-2.5">
                          <div className="font-medium">{o.customer_name}</div>
                          <div className="font-mono text-[11px] text-slate-500">
                            #{o.id} · {timeAgo(o.delivered_at ?? o.created_at, now)}
                          </div>
                        </td>
                        <td className="px-4 py-2.5 text-slate-300">{o.store.name}</td>
                        <td className="px-4 py-2.5">
                          <StatusBadge status={o.status} />
                        </td>
                        <td className="hidden px-4 py-2.5 text-slate-400 sm:table-cell">
                          {o.delivered_at ? fmtDuration((toMs(o.delivered_at) - toMs(o.created_at)) / 1000) : "—"}
                        </td>
                        <td className="px-4 py-2.5 text-right font-medium">{fmtMoney(o.amount)}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </Card>
        </main>
      )}
      <Toast toast={toast} onClose={dismissToast} />
    </div>
  );
}
