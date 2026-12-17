import { ArrowUpRight, ChartColumn, LogOut, Plus, Volume2, VolumeX, Zap } from "lucide-react";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import AnalyticsView from "../components/AnalyticsView";
import CreateOrderModal from "../components/CreateOrderModal";
import LiveMap from "../components/LiveMap";
import OpsFeed from "../components/OpsFeed";
import OrdersBoard from "../components/OrdersBoard";
import RiderDrawer from "../components/RiderDrawer";
import { Button, ConnectionPill, Toast } from "../components/ui";
import { useAuth } from "../context/AuthContext";
import { api, errorMessage } from "../lib/api";
import { useLiveSocket, useNow, useToast } from "../lib/hooks";
import { orderEvent, riderEvent, type OpsEvent } from "../lib/opsEvents";
import {
  type BulkAcceptResult,
  isActive,
  MAX_ACTIVE_ORDERS,
  type OrderDetail,
  type Rider,
  type RiderAdmin,
  type RiderBrief,
  type StateUpdate,
  type Store,
} from "../lib/types";
import { DEVELOPER } from "../lib/brand";
import { loadSoundEnabled, playChime, saveSoundEnabled, type ChimeKind } from "../lib/sound";
import { byDispatchOrder, cx } from "../lib/utils";

const PORTFOLIO_URL = DEVELOPER.portfolioUrl;
const MAX_EVENTS = 150;

// Most significant event in a batch wins; one chime per batch.
const CHIME_FOR: Partial<Record<OpsEvent["kind"], ChimeKind>> = {
  auto_cancelled: "auto_cancel",
  placed: "new_order",
  delivered: "delivered",
};
const CHIME_RANK: ChimeKind[] = ["auto_cancel", "new_order", "delivered"];

const isTypingTarget = (el: EventTarget | null) =>
  el instanceof HTMLElement && (el.isContentEditable || ["INPUT", "TEXTAREA", "SELECT"].includes(el.tagName));

export default function AdminDashboard() {
  const { token, user, logout } = useAuth();
  const [orders, setOrders] = useState<Record<number, OrderDetail>>({});
  const [riders, setRiders] = useState<Record<number, Rider>>({});
  const [stores, setStores] = useState<Store[]>([]);
  const [events, setEvents] = useState<OpsEvent[]>([]);
  const [selectedRiderId, setSelectedRiderId] = useState<number | null>(null);
  const [showCreate, setShowCreate] = useState(false);
  const [showAnalytics, setShowAnalytics] = useState(false);
  const [busyIds, setBusyIds] = useState<Set<number>>(() => new Set());
  const [rushing, setRushing] = useState(false);
  const [togglingRider, setTogglingRider] = useState<number | null>(null);
  const [soundOn, setSoundOn] = useState(loadSoundEnabled);
  const { toast, showToast, dismissToast } = useToast();
  const now = useNow(1000);

  // Refs mirror state synchronously so REST responses and socket pushes for the same change
  // are diffed against the latest snapshot -> each ops event is logged exactly once.
  const ordersRef = useRef(orders);
  const ridersRef = useRef(riders);
  const soundRef = useRef(soundOn);
  soundRef.current = soundOn;

  const pushEvents = useCallback((evs: OpsEvent[]) => {
    if (!evs.length) return;
    if (soundRef.current) {
      const kinds = new Set(evs.map((e) => CHIME_FOR[e.kind]).filter(Boolean));
      const chime = CHIME_RANK.find((k) => kinds.has(k));
      if (chime) playChime(chime);
    }
    setEvents((prev) => [...[...evs].reverse(), ...prev].slice(0, MAX_EVENTS));
  }, []);

  const toggleSound = useCallback(() => {
    const next = !soundRef.current;
    soundRef.current = next;
    saveSoundEnabled(next);
    if (next) playChime("unmute"); // runs inside the click gesture -> unlocks the AudioContext
    setSoundOn(next);
  }, []);

  const applyOrders = useCallback(
    (list: OrderDetail[]) => {
      if (!list.length) return;
      const prev = ordersRef.current;
      const next = { ...prev };
      const evs: OpsEvent[] = [];
      for (const o of list) {
        const ev = orderEvent(prev[o.id], o, o.rider_id != null ? ridersRef.current[o.rider_id]?.name : undefined);
        if (ev) evs.push(ev);
        next[o.id] = o;
      }
      ordersRef.current = next;
      setOrders(next);
      pushEvents(evs);
    },
    [pushEvents],
  );

  const applyRiders = useCallback(
    (list: RiderBrief[]) => {
      if (!list.length) return;
      const prev = ridersRef.current;
      const next = { ...prev };
      const evs: OpsEvent[] = [];
      for (const r of list) {
        const merged = { ...prev[r.id], ...r };
        const ev = riderEvent(prev[r.id], merged);
        if (ev) evs.push(ev);
        next[r.id] = merged;
      }
      ridersRef.current = next;
      setRiders(next);
      pushEvents(evs);
    },
    [pushEvents],
  );

  const hydrate = useCallback(async () => {
    if (!token) return;
    try {
      const [o, r, s] = await Promise.all([
        api<OrderDetail[]>("/api/orders?limit=1000", { token }),
        api<RiderAdmin[]>("/api/riders", { token }),
        api<Store[]>("/api/stores", { token }),
      ]);
      ordersRef.current = Object.fromEntries(o.map((x) => [x.id, x]));
      ridersRef.current = Object.fromEntries(r.map((x) => [x.id, x]));
      setOrders(ordersRef.current);
      setRiders(ridersRef.current);
      setStores(s);
    } catch (err) {
      showToast(errorMessage(err), "error");
    }
  }, [token, showToast]);

  const onUpdate = useCallback(
    (u: StateUpdate) => {
      applyRiders(u.riders); // riders first so order events can name the rider
      applyOrders(u.orders);
      if (u.stores) setStores(u.stores);
    },
    [applyOrders, applyRiders],
  );

  useEffect(() => {
    void hydrate();
  }, [hydrate]);
  const connected = useLiveSocket(token, onUpdate, hydrate);

  const orderAction = useCallback(
    async (id: number, action: "accept" | "cancel" | "priority" | "reassign") => {
      if (!token) return;
      setBusyIds((s) => new Set(s).add(id));
      try {
        const o = await api<OrderDetail>(`/api/orders/${id}/${action}`, { method: "POST", token });
        applyOrders([o]); // rider loads follow via the server's state_update broadcast
        if (action === "reassign") {
          showToast(`Order #${id} reassigned to ${o.rider?.name ?? "rider"}`, "success");
        } else if (action === "priority")
          showToast(o.is_priority ? `★ Order #${id} is now PRIORITY — dispatched first` : `Order #${id} priority removed`, "info");
        else if (action === "cancel") showToast(`Order #${id} cancelled`, "info");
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
    [token, applyOrders, showToast],
  );
  const onAccept = useCallback((id: number) => void orderAction(id, "accept"), [orderAction]);
  const onCancel = useCallback((id: number) => void orderAction(id, "cancel"), [orderAction]);
  const onTogglePriority = useCallback((id: number) => void orderAction(id, "priority"), [orderAction]);
  const onReassign = useCallback((id: number) => void orderAction(id, "reassign"), [orderAction]);

  const [bulkAccepting, setBulkAccepting] = useState(false);
  const bulkAccept = useCallback(async () => {
    if (!token) return;
    setBulkAccepting(true);
    try {
      const r = await api<BulkAcceptResult>("/api/orders/bulk-accept", { method: "POST", token });
      if (!r.accepted_count) showToast("No placed orders to accept", "info");
      else
        showToast(
          `Accepted ${r.accepted_count} • ${r.assigned_count} assigned, ${r.waiting_count} waiting`,
          r.waiting_count ? "info" : "success",
        );
      // Order/rider state arrives via the server's state_update broadcast.
    } catch (err) {
      showToast(errorMessage(err), "error");
    } finally {
      setBulkAccepting(false);
    }
  }, [token, showToast]);

  // Keyboard shortcuts: N = new order, A = analytics, Esc = close drawers/modals.
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        setShowCreate(false);
        setShowAnalytics(false);
        setSelectedRiderId(null);
        return;
      }
      if (e.ctrlKey || e.metaKey || e.altKey || e.repeat || isTypingTarget(e.target)) return;
      const key = e.key.toLowerCase();
      if (key === "n" && stores.length) {
        e.preventDefault();
        setShowAnalytics(false);
        setShowCreate(true);
      } else if (key === "a" && !showCreate) {
        e.preventDefault();
        setShowAnalytics((v) => !v);
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [stores.length, showCreate]);

  const simulateRush = useCallback(async () => {
    if (!token) return;
    setRushing(true);
    try {
      const created = await api<OrderDetail[]>("/api/orders/simulate-rush", { method: "POST", token });
      applyOrders(created);
      showToast(`⚡ Rush: ${created.length} orders placed — accept within 2 min`, "success");
    } catch (err) {
      showToast(errorMessage(err), "error");
    } finally {
      setRushing(false);
    }
  }, [token, applyOrders, showToast]);

  const toggleAvailability = useCallback(
    async (riderId: number, isOnline: boolean) => {
      if (!token) return;
      setTogglingRider(riderId);
      try {
        const r = await api<RiderBrief>(`/api/riders/${riderId}/availability`, { method: "PATCH", token, body: { is_online: isOnline } });
        applyRiders([r]);
        showToast(`${r.name} is now ${r.is_online ? "online" : "offline"}`, "success");
      } catch (err) {
        showToast(errorMessage(err), "error");
      } finally {
        setTogglingRider(null);
      }
    },
    [token, applyRiders, showToast],
  );

  const orderList = useMemo(() => Object.values(orders), [orders]);
  const riderList = useMemo(() => Object.values(riders).sort((a, b) => a.id - b.id), [riders]);
  const activeByRider = useMemo(() => {
    const m = new Map<number, OrderDetail[]>();
    for (const o of orderList) {
      if (!isActive(o) || o.rider_id == null) continue;
      if (!m.has(o.rider_id)) m.set(o.rider_id, []);
      m.get(o.rider_id)!.push(o);
    }
    for (const l of m.values()) l.sort(byDispatchOrder);
    return m;
  }, [orderList]);

  const stats = useMemo(() => {
    const online = riderList.filter((r) => r.is_online);
    return {
      online: online.length,
      freeSlots: online.reduce((n, r) => n + Math.max(0, MAX_ACTIVE_ORDERS - r.active_orders_count), 0),
      waiting: orderList.filter((o) => o.status === "accepted").length,
      inFlight: orderList.filter(isActive).length,
      utilization: online.length
        ? Math.round((online.reduce((n, r) => n + r.active_orders_count, 0) / (online.length * MAX_ACTIVE_ORDERS)) * 100)
        : 0,
      peakSurge: stores.reduce((m, s) => Math.max(m, s.surge_multiplier ?? 1), 1),
    };
  }, [riderList, orderList, stores]);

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
        <a
          href={PORTFOLIO_URL}
          target="_blank"
          rel="noopener noreferrer"
          className="hidden items-center gap-0.5 text-[11px] text-slate-500 transition hover:text-indigo-300 xl:inline-flex"
        >
          Built by Antariksh Mundle <ArrowUpRight className="h-3 w-3" />
        </a>
        <div className="ml-auto flex items-center gap-1.5 sm:gap-2">
          <Button
            variant="ghost"
            onClick={toggleSound}
            aria-pressed={soundOn}
            aria-label={soundOn ? "Mute alert chimes" : "Unmute alert chimes"}
            title={soundOn ? "Chimes on (new order · delivery · auto-cancel)" : "Chimes muted"}
            className={soundOn ? "text-indigo-300" : "text-slate-500"}
          >
            {soundOn ? <Volume2 className="h-4 w-4" /> : <VolumeX className="h-4 w-4" />}
          </Button>
          <Button
            variant={showAnalytics ? "primary" : "secondary"}
            onClick={() => setShowAnalytics((v) => !v)}
            aria-label="Analytics"
            aria-keyshortcuts="A"
            title="Analytics (A)"
          >
            <ChartColumn className="h-4 w-4" /> <span className="hidden sm:inline">Analytics</span>
          </Button>
          <Button
            variant="secondary"
            onClick={simulateRush}
            loading={rushing}
            disabled={!stores.length}
            aria-label="Simulate rush: place 5 random orders"
            title="Place 5 random orders across all stores"
            className="text-amber-200 ring-amber-500/30 hover:bg-amber-500/10"
          >
            {!rushing && <span aria-hidden>⚡</span>}
            <span className="hidden md:inline">Simulate Rush (5)</span>
          </Button>
          <Button
            variant="primary"
            onClick={() => setShowCreate(true)}
            disabled={!stores.length}
            aria-label="New order"
            aria-keyshortcuts="N"
            title="New order (N)"
          >
            <Plus className="h-4 w-4" /> <span className="hidden sm:inline">New Order</span>
          </Button>
          <span className="hidden text-xs text-slate-500 2xl:inline">{user?.name}</span>
          <Button variant="ghost" onClick={logout} aria-label="Log out">
            <LogOut className="h-4 w-4" />
          </Button>
        </div>
      </header>

      <div className="flex min-h-0 flex-1 flex-col lg:flex-row">
        <section className="order-2 flex min-h-0 flex-1 flex-col border-slate-800 lg:order-1 lg:w-[420px] lg:flex-none lg:border-r">
          <div className="grid grid-cols-3 gap-px border-b border-slate-800 bg-slate-800 text-center">
            {(
              [
                ["Riders online", String(stats.online), "text-white"],
                ["Free slots", String(stats.freeSlots), "text-white"],
                ["In flight", String(stats.inFlight), "text-white"],
                ["Waiting", String(stats.waiting), stats.waiting > 0 ? "text-amber-300" : "text-white"],
                [
                  "Fleet util.",
                  `${stats.utilization}%`,
                  stats.utilization >= 85 ? "text-red-300" : stats.utilization >= 60 ? "text-amber-300" : "text-emerald-300",
                ],
                [
                  "Peak surge",
                  `${stats.peakSurge.toFixed(stats.peakSurge % 1 ? 2 : 1)}x`,
                  stats.peakSurge >= 1.5 ? "text-red-300" : stats.peakSurge > 1 ? "text-amber-300" : "text-white",
                ],
              ] as const
            ).map(([label, value, tone]) => (
              <div key={label} className="bg-slate-950 px-2 py-1.5">
                <div className={cx("font-mono text-base font-semibold", tone)}>{value}</div>
                <div className="text-[10px] uppercase tracking-wider text-slate-500">{label}</div>
              </div>
            ))}
          </div>
          <OrdersBoard
            orders={orderList}
            stores={stores}
            riders={riders}
            now={now}
            busyIds={busyIds}
            onAccept={onAccept}
            onCancel={onCancel}
            onTogglePriority={onTogglePriority}
            onReassign={onReassign}
            onBulkAccept={bulkAccept}
            bulkAccepting={bulkAccepting}
            onSelectRider={setSelectedRiderId}
          />
          <footer className="flex shrink-0 items-center justify-between gap-2 border-t border-slate-800 px-3 py-1.5">
            <span className="hidden items-center gap-1 text-[10px] text-slate-600 sm:flex" aria-label="Keyboard shortcuts">
              {[["N", "new"], ["A", "analytics"], ["Esc", "close"]].map(([k, label]) => (
                <span key={k} className="flex items-center gap-1">
                  <kbd className="rounded border border-slate-700 bg-slate-900 px-1 font-mono text-[10px] text-slate-400">{k}</kbd>
                  {label}
                </span>
              ))}
            </span>
            <a
              href={PORTFOLIO_URL}
              target="_blank"
              rel="noopener noreferrer"
              className="inline-flex items-center gap-0.5 text-[11px] text-slate-500 transition hover:text-indigo-300"
            >
              Built by Antariksh Mundle <ArrowUpRight className="h-3 w-3" />
            </a>
          </footer>
        </section>

        <section className="relative order-1 h-[45dvh] shrink-0 lg:order-2 lg:h-auto lg:flex-1">
          <LiveMap
            stores={stores}
            riders={riderList}
            routeOrders={selectedOrders}
            selectedRiderId={selectedRiderId}
            onSelectRider={setSelectedRiderId}
            telemetry
          />
          <OpsFeed events={events} onSelectRider={setSelectedRiderId} onClear={() => setEvents([])} />
          {selectedRider && (
            <RiderDrawer
              rider={selectedRider}
              activeOrders={selectedOrders}
              onClose={() => setSelectedRiderId(null)}
              onToggleAvailability={toggleAvailability}
              toggling={togglingRider === selectedRider.id}
            />
          )}
        </section>
      </div>

      {showCreate && token && (
        <CreateOrderModal
          stores={stores}
          token={token}
          onClose={() => setShowCreate(false)}
          onCreated={(o) => {
            applyOrders([o]);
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
