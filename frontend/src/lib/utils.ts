export const NAGPUR_CENTER: [number, number] = [21.135, 79.07];
export const RIDER_SPEED_MPS = 65; // 0.0006 deg/s, mirrors backend simulation

export const toMs = (iso: string | null | undefined) => (iso ? Date.parse(iso) : NaN);

type Waypointed = {
  id: number;
  status: string;
  is_priority: boolean;
  accepted_at: string | null;
  customer_lat: number;
  customer_lng: number;
  store: { lat: number; lng: number; name: string };
  customer_name: string;
};

/** Next physical stop of an active order: store until picked up, then the customer. */
export function waypointOf(o: Waypointed): { lat: number; lng: number; label: string; kind: "pickup" | "dropoff" } {
  return o.status === "rider_assigned"
    ? { lat: o.store.lat, lng: o.store.lng, label: o.store.name, kind: "pickup" }
    : { lat: o.customer_lat, lng: o.customer_lng, label: o.customer_name, kind: "dropoff" };
}

/**
 * Display mirror of the backend's smart waypoint sequencing (services/dispatch.pick_next_task):
 * priority first, then nearest next stop from the rider (Haversine), then FIFO. Index 0 = Stop 1.
 */
export function sequenceStops<T extends Waypointed>(rider: { current_lat: number; current_lng: number } | null | undefined, orders: T[]): T[] {
  if (!rider) return [...orders].sort(byDispatchOrder);
  const dist = (o: T) => {
    const w = waypointOf(o);
    return haversineKm(rider.current_lat, rider.current_lng, w.lat, w.lng);
  };
  return [...orders].sort(
    (a, b) => Number(b.is_priority) - Number(a.is_priority) || dist(a) - dist(b) || toMs(a.accepted_at) - toMs(b.accepted_at) || a.id - b.id,
  );
}

/** Mirrors the backend dispatch queue: priority first, then oldest accepted, then id. */
export function byDispatchOrder(
  a: { is_priority: boolean; accepted_at: string | null; id: number },
  b: { is_priority: boolean; accepted_at: string | null; id: number },
): number {
  return Number(b.is_priority) - Number(a.is_priority) || toMs(a.accepted_at) - toMs(b.accepted_at) || a.id - b.id;
}

const pad = (n: number) => String(n).padStart(2, "0");

export function fmtClock(seconds: number): string {
  const s = Math.max(0, Math.floor(seconds));
  return `${Math.floor(s / 60)}:${pad(s % 60)}`;
}

export function fmtDuration(seconds: number | null | undefined): string {
  if (seconds == null || !Number.isFinite(seconds)) return "—";
  const s = Math.max(0, Math.round(seconds));
  const h = Math.floor(s / 3600);
  const m = Math.floor((s % 3600) / 60);
  if (h) return `${h}h ${pad(m)}m`;
  if (m) return `${m}m ${pad(s % 60)}s`;
  return `${s}s`;
}

export function timeAgo(iso: string | null | undefined, now: number): string {
  const ms = toMs(iso);
  if (Number.isNaN(ms)) return "—";
  const s = Math.max(0, (now - ms) / 1000);
  if (s < 60) return `${Math.floor(s)}s ago`;
  if (s < 3600) return `${Math.floor(s / 60)}m ago`;
  if (s < 86400) return `${Math.floor(s / 3600)}h ago`;
  return `${Math.floor(s / 86400)}d ago`;
}

const inr = new Intl.NumberFormat("en-IN", { style: "currency", currency: "INR", maximumFractionDigits: 2 });
export const fmtMoney = (n: number) => inr.format(n);

export function fmtDistance(km: number): string {
  return km < 1 ? `${Math.round(km * 1000)} m` : `${km.toFixed(1)} km`;
}

export function haversineKm(lat1: number, lng1: number, lat2: number, lng2: number): number {
  const toRad = (d: number) => (d * Math.PI) / 180;
  const dLat = toRad(lat2 - lat1);
  const dLng = toRad(lng2 - lng1);
  const a = Math.sin(dLat / 2) ** 2 + Math.cos(toRad(lat1)) * Math.cos(toRad(lat2)) * Math.sin(dLng / 2) ** 2;
  return 2 * 6371.0088 * Math.asin(Math.sqrt(a));
}

export function escapeHtml(s: string): string {
  return s.replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]!);
}

export function initials(name: string): string {
  return name
    .split(/\s+/)
    .filter(Boolean)
    .slice(0, 2)
    .map((p) => p[0]!.toUpperCase())
    .join("");
}

export const cx = (...classes: (string | false | null | undefined)[]) => classes.filter(Boolean).join(" ");
