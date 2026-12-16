import { AUTO_CANCEL_SECONDS, type OrderDetail, type Rider } from "./types";
import { fmtDuration, toMs } from "./utils";

export type OpsEventKind =
  | "placed"
  | "accepted"
  | "assigned"
  | "picked_up"
  | "delivered"
  | "auto_cancelled"
  | "cancelled"
  | "priority"
  | "reassigned"
  | "online"
  | "offline";

export interface OpsEvent {
  id: string;
  ts: number;
  kind: OpsEventKind;
  text: string;
  orderId?: number;
  riderId?: number;
}

let seq = 0;
const make = (kind: OpsEventKind, text: string, extra: Partial<OpsEvent> = {}): OpsEvent => ({
  id: `${Date.now()}-${++seq}`,
  ts: Date.now(),
  kind,
  text,
  ...extra,
});

/** Derive a human-readable event from an order's before/after snapshot (null if nothing notable). */
export function orderEvent(before: OrderDetail | undefined, o: OrderDetail, riderName?: string): OpsEvent | null {
  const rider = riderName ?? o.rider?.name ?? (o.rider_id != null ? `Rider ${o.rider_id}` : "Rider");
  const ref = { orderId: o.id, riderId: o.rider_id ?? undefined };

  if (!before) {
    return o.status === "placed"
      ? make("placed", `#${o.id} placed · ${o.customer_name} via ${o.store.name}`, ref)
      : null;
  }
  if (before.status === o.status) {
    if (o.status === "rider_assigned" && before.rider_id !== o.rider_id && before.rider_id != null) {
      const from = before.rider?.name ?? `Rider ${before.rider_id}`;
      return make("reassigned", `#${o.id} force-reassigned · ${from} → ${rider}`, ref);
    }
    return before.is_priority !== o.is_priority
      ? make("priority", o.is_priority ? `#${o.id} flagged PRIORITY · jumps the dispatch queue` : `#${o.id} priority removed`, ref)
      : null;
  }

  switch (o.status) {
    case "accepted":
      return make("accepted", `#${o.id} accepted · waiting for a free rider (all at 2/2)`, ref);
    case "rider_assigned":
      return make("assigned", `#${o.id} auto-assigned to ${rider} · nearest with free slot`, ref);
    case "picked_up":
      return make("picked_up", `${rider} picked up #${o.id} at ${o.store.name}`, ref);
    case "delivered":
      return make(
        "delivered",
        `${rider} delivered #${o.id} to ${o.customer_name} · ${fmtDuration((toMs(o.delivered_at) - toMs(o.created_at)) / 1000)}`,
        ref,
      );
    case "cancelled": {
      const ageS = (Date.now() - toMs(o.created_at)) / 1000;
      return before.status === "placed" && ageS >= AUTO_CANCEL_SECONDS - 2
        ? make("auto_cancelled", `#${o.id} auto-cancelled · not accepted within 2m SLA`, ref)
        : make("cancelled", `#${o.id} cancelled by admin`, ref);
    }
    default:
      return null;
  }
}

export function riderEvent(before: Rider | undefined, r: Rider): OpsEvent | null {
  if (!before || before.is_online === r.is_online) return null;
  return make(r.is_online ? "online" : "offline", `${r.name} went ${r.is_online ? "online" : "offline"}`, { riderId: r.id });
}
