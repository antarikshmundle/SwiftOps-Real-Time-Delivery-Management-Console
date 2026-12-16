import { ChartColumn, LogOut, Plus, Zap } from "lucide-react";
import { useCallback, useEffect, useMemo, useState } from "react";
import AnalyticsView from "../components/AnalyticsView";
import CreateOrderModal from "../components/CreateOrderModal";
import LiveMap from "../components/LiveMap";
import OrdersBoard from "../components/OrdersBoard";
import RiderDrawer from "../components/RiderDrawer";
import { Button, ConnectionPill, Toast } from "../components/ui";
import { useAuth } from "../context/AuthContext";
import { api, errorMessage } from "../lib/api";
import { useLiveSocket, useNow, useToast } from "../lib/hooks";
import { isActive, MAX_ACTIVE_ORDERS, type OrderDetail, type Rider, type RiderAdmin, type StateUpdate, type Store } from "../lib/types";
import { cx, toMs } from "../lib/utils";

export default function AdminDashboard() {
  const { token, user, logout } = useAuth();
  const [orders, setOrders] = useState<Record<number, OrderDetail>>({});
  const [riders, setRiders] = useState<Record<number, Rider>>({});
  const [stores, setStores] = useState<Store[]>([]);
  const [selectedRiderId, setSelectedRiderId] = useState<number | null>(null);
  const [showCreate, setShowCreate] = useState(false);
  const [showAnalytics, setShowAnalytics] = useState(false);
  const [busyIds, setBusyIds] = useState<Set<number>>(() => new Set());
  const { toast, showToast, dismissToast } = useToast();
  const now = useNow(1000);

  const upsertOrders = useCallback((list: OrderDetail[]) => {
    if (!list.length) return;
    setOrders((prev) => {
      const next = { ...prev };
      for (const o of list) next[o.id] = o;
      return next;
    });
  }, []);

  const hydrate = useCallback(async () => {
    if (!token) return;
    try {
      const [o, r, s] = await Promise.all([
        api<OrderDetail[]>("/api/orders?limit=1000", { token }),
        api<RiderAdmin[]>("/api/riders", { token }),
        api<Store[]>("/api/stores", { token }),
      ]);
      setOrders(Object.fromEntries(o.map((x) => [x.id, x])));
      setRiders(Object.fromEntries(r.map((x) => [x.id, x])));
      setStores(s);
    } catch (err) {
      showToast(errorMessage(err), "error");
    }
  }, [token, showToast]);

  const onUpdate = useCallback(
    (u: StateUpdate) => {
      upsertOrders(u.orders);
      if (u.riders.length) {
        setRiders((prev) => {
          const next = { ...prev };
          for (const r of u.riders) next[r.id] = { ...prev[r.id], ...r };
          return next;
        });
      }
    },
    [upsertOrders],
  );

  useEffect(() => {
    void hydrate();
  }, [hydrate]);
  const connected = useLiveSocket(token, onUpdate, hydrate);

  const orderAction = useCallback(
    async (id: number, action: "accept" | "cancel") => {
      if (!token) return;
      setBusyIds((s) => new Set(s).add(id));
      try {
        const o = await api<OrderDetail>(`/api/orders/${id}/${action}`, { method: "POST", token });
        upsertOrders([o]);
        if (action === "cancel") showToast(`Order #${id} cancelled`, "info");
        else if (o.status === "rider_assigned") showToast(`Order #${id} assigned to ${o.rider?.name ?? "rider"}`, "success");
        else showToast(`Order #${id} accepted — waiting for a free rider`, "info");
      } catch (err) {
        showToast(errorMessage(err), "error");
      } finally {
        setBusyIds((s) => {
          const n = new Set(s);
          n.delete(id);
          return n;
        });
      }
    },
    [token, upsertOrders, showToast],
  );
  const onAccept = useCallback((id: number) => void orderAction(id, "accept"), [orderAction]);
  const onCancel = useCallback((id: number) => void orderAction(id, "cancel"), [orderAction]);

  const orderList = useMemo(() => Object.values(orders), [orders]);
  const riderList = useMemo(() => Object.values(riders).sort((a, b) => a.id - b.id), [riders]);
  const activeByRider = useMemo(() => {
    const m = new Map<number, OrderDetail[]>();
    for (const o of orderList) {
      if (!isActive(o) || o.rider_id == null) continue;
      if (!m.has(o.rider_id)) m.set(o.rider_id, []);
      m.get(o.rider_id)!.push(o);
    }
    for (const l of m.values()) l.sort((a, b) => toMs(a.accepted_at) - toMs(b.accepted_at) || a.id - b.id);
    return m;
  }, [orderList]);

  const stats = useMemo(() => {
    const online = riderList.filter((r) => r.is_online);
    return {
      online: online.length,
      freeSlots: online.reduce((n, r) => n + Math.max(0, MAX_ACTIVE_ORDERS - r.active_orders_count), 0),
      waiting: orderList.filter((o) => o.status === "accepted").length,
      inFlight: orderList.filter(isActive).length,
    };
  }, [riderList, orderList]);

  const analyticsKey = useMemo(() => orderList.map((o) => o.status[0]).join("") + orderList.length, [orderList]);
  const selectedRider = selectedRiderId != null ? riders[selectedRiderId] : undefined;
  const selectedOrders = selectedRiderId != null ? activeByRider.get(selectedRiderId) ?? [] : [];

  return (
    <div className="flex h-dvh flex-col bg-slate-950 text-slate-100">
      <header className="flex shrink-0 items-center gap-2 border-b border-slate-800 bg-slate-950/90 px-3 py-2.5 backdrop-blur sm:gap-3 sm:px-4">
        <div className="flex items-center gap-2">
          <div className="grid h-8 w-8 place-items-center rounded-lg bg-indigo-500">
            <Zap className="h-4 w-4 text-white" />
          </div>
          <div className="leading-tight">
            <div className="text-sm font-semibold">SwiftOps</div>
            <div className="hidden text-[11px] text-slate-500 sm:block">Operations Console · Nagpur</div>
          </div>
        </div>
        <ConnectionPill connected={connected} />
        <div className="ml-auto flex items-center gap-1.5 sm:gap-2">
          <Button variant={showAnalytics ? "primary" : "secondary"} onClick={() => setShowAnalytics((v) => !v)} aria-label="Analytics">
            <ChartColumn className="h-4 w-4" /> <span className="hidden sm:inline">Analytics</span>
          </Button>
          <Button variant="primary" onClick={() => setShowCreate(true)} disabled={!stores.length} aria-label="New order">
            <Plus className="h-4 w-4" /> <span className="hidden sm:inline">New Order</span>
          </Button>
          <span className="hidden text-xs text-slate-500 md:inline">{user?.name}</span>
          <Button variant="ghost" onClick={logout} aria-label="Log out">
            <LogOut className="h-4 w-4" />
          </Button>
        </div>
      </header>

      <div className="flex min-h-0 flex-1 flex-col lg:flex-row">
        <section className="order-2 flex min-h-0 flex-1 flex-col border-slate-800 lg:order-1 lg:w-[420px] lg:flex-none lg:border-r">
          <div className="grid grid-cols-4 gap-px border-b border-slate-800 bg-slate-800 text-center">
            {[
              ["Riders online", stats.online],
              ["Free slots", stats.freeSlots],
              ["In flight", stats.inFlight],
              ["Waiting", stats.waiting],
            ].map(([label, value]) => (
              <div key={label} className="bg-slate-950 px-2 py-2">
                <div className={cx("font-mono text-base font-semibold", label === "Waiting" && Number(value) > 0 ? "text-amber-300" : "text-white")}>{value}</div>
                <div className="text-[10px] uppercase tracking-wider text-slate-500">{label}</div>
              </div>
            ))}
          </div>
          <OrdersBoard
            orders={orderList}
            riders={riders}
            now={now}
            busyIds={busyIds}
            onAccept={onAccept}
            onCancel={onCancel}
            onSelectRider={setSelectedRiderId}
          />
        </section>

        <section className="relative order-1 h-[45dvh] shrink-0 lg:order-2 lg:h-auto lg:flex-1">
          <LiveMap
            stores={stores}
            riders={riderList}
            routeOrders={selectedOrders}
            selectedRiderId={selectedRiderId}
            onSelectRider={setSelectedRiderId}
          />
          {selectedRider && <RiderDrawer rider={selectedRider} activeOrders={selectedOrders} onClose={() => setSelectedRiderId(null)} />}
        </section>
      </div>

      {showCreate && token && (
        <CreateOrderModal
          stores={stores}
          token={token}
          onClose={() => setShowCreate(false)}
          onCreated={(o) => {
            upsertOrders([o]);
            setShowCreate(false);
            showToast(`Order #${o.id} placed for ${o.customer_name}`, "success");
          }}
        />
      )}
      {token && <AnalyticsView open={showAnalytics} token={token} refreshKey={analyticsKey} onClose={() => setShowAnalytics(false)} />}
      <Toast toast={toast} onClose={dismissToast} />
    </div>
  );
}
