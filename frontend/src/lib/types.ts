export type Role = "admin" | "rider";
export type OrderStatus = "placed" | "accepted" | "rider_assigned" | "picked_up" | "delivered" | "cancelled";

export interface User {
  id: number;
  name: string;
  email: string;
  role: Role;
}

export interface LoginResponse {
  access_token: string;
  token_type: "bearer";
  user: User;
}

export interface Store {
  id: number;
  name: string;
  address: string;
  lat: number;
  lng: number;
  /** Present on /api/stores and admin state_update (server-computed zone surge). */
  surge_multiplier?: number;
  active_orders?: number;
  nearby_free_slots?: number;
}

export interface RiderBrief {
  id: number;
  user_id: number;
  name: string;
  current_lat: number;
  current_lng: number;
  is_online: boolean;
  active_orders_count: number;
}

export interface Rider extends RiderBrief {
  email?: string;
}

export interface Order {
  id: number;
  store_id: number;
  rider_id: number | null;
  customer_name: string;
  customer_lat: number;
  customer_lng: number;
  amount: number;
  status: OrderStatus;
  is_priority: boolean;
  /** Server-computed live ETA (seconds) for rider_assigned / picked_up; null otherwise. */
  eta_seconds: number | null;
  created_at: string;
  accepted_at: string | null;
  picked_up_at: string | null;
  delivered_at: string | null;
  cancelled_at?: string | null;
}

export interface OrderDetail extends Order {
  store: Store;
  rider: RiderBrief | null;
}

export interface RiderAdmin extends RiderBrief {
  email: string;
  active_orders: Order[];
}

export interface RiderOrders {
  rider: RiderBrief;
  active: OrderDetail[];
  past: OrderDetail[];
}

export interface StateUpdate {
  ts: string;
  orders: OrderDetail[];
  riders: RiderBrief[];
  /** Admin room only: stores with live surge. */
  stores?: Store[];
}

export interface RiderStats {
  rider_id: number;
  name: string;
  total: number;
  delivered: number;
  active: number;
}

export interface Analytics {
  total_orders: number;
  status_counts: Record<OrderStatus, number>;
  avg_delivery_seconds: number | null;
  avg_delivery_minutes: number | null;
  cancellation_rate: number;
  delivered_revenue: number;
  orders_per_rider: RiderStats[];
}

// Display-only mirrors of backend rules (enforcement lives server-side).
export const ACTIVE_STATUSES: OrderStatus[] = ["rider_assigned", "picked_up"];
export const AUTO_CANCEL_SECONDS = 120;
export const MAX_ACTIVE_ORDERS = 2;

export const isActive = (o: Pick<Order, "status">) => ACTIVE_STATUSES.includes(o.status);

export interface BulkAcceptResult {
  accepted_count: number;
  assigned_count: number;
  waiting_count: number;
  order_ids: number[];
}
