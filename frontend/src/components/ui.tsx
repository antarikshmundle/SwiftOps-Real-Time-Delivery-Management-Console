import { CircleCheck, Info, LoaderCircle, Wifi, WifiOff, X } from "lucide-react";
import type { ButtonHTMLAttributes, ReactNode } from "react";
import type { ToastState } from "../lib/hooks";
import type { OrderStatus } from "../lib/types";
import { cx } from "../lib/utils";

export const STATUS_META: Record<OrderStatus, { label: string; badge: string; dot: string }> = {
  placed: { label: "Placed", badge: "bg-sky-500/10 text-sky-300 ring-sky-500/30", dot: "bg-sky-400" },
  accepted: { label: "Accepted / Waiting", badge: "bg-amber-500/10 text-amber-300 ring-amber-500/30", dot: "bg-amber-400" },
  rider_assigned: { label: "Rider Assigned", badge: "bg-violet-500/10 text-violet-300 ring-violet-500/30", dot: "bg-violet-400" },
  picked_up: { label: "Picked Up", badge: "bg-indigo-500/10 text-indigo-300 ring-indigo-500/30", dot: "bg-indigo-400" },
  delivered: { label: "Delivered", badge: "bg-emerald-500/10 text-emerald-300 ring-emerald-500/30", dot: "bg-emerald-400" },
  cancelled: { label: "Cancelled", badge: "bg-rose-500/10 text-rose-300 ring-rose-500/30", dot: "bg-rose-400" },
};

export function StatusBadge({ status }: { status: OrderStatus }) {
  const m = STATUS_META[status];
  return (
    <span className={cx("inline-flex items-center gap-1.5 rounded-full px-2 py-0.5 text-[11px] font-medium ring-1 ring-inset", m.badge)}>
      <span className={cx("h-1.5 w-1.5 rounded-full", m.dot)} />
      {m.label}
    </span>
  );
}

export function LoadBadge({ load, max = 2 }: { load: number; max?: number }) {
  const cls =
    load >= max
      ? "bg-rose-500/15 text-rose-300 ring-rose-500/30"
      : load > 0
        ? "bg-amber-500/15 text-amber-300 ring-amber-500/30"
        : "bg-emerald-500/15 text-emerald-300 ring-emerald-500/30";
  return (
    <span className={cx("rounded-md px-1.5 py-0.5 font-mono text-[11px] font-semibold ring-1 ring-inset", cls)}>
      {load}/{max}
    </span>
  );
}

export function ConnectionPill({ connected }: { connected: boolean }) {
  return (
    <span
      className={cx(
        "inline-flex items-center gap-1.5 rounded-full px-2.5 py-1 text-xs font-medium ring-1 ring-inset",
        connected ? "bg-emerald-500/10 text-emerald-300 ring-emerald-500/30" : "bg-rose-500/10 text-rose-300 ring-rose-500/30",
      )}
      title={connected ? "Live updates connected" : "Reconnecting…"}
    >
      {connected ? (
        <>
          <span className="relative flex h-2 w-2">
            <span className="absolute inline-flex h-full w-full animate-ping rounded-full bg-emerald-400 opacity-60" />
            <span className="relative inline-flex h-2 w-2 rounded-full bg-emerald-400" />
          </span>
          <Wifi className="hidden h-3.5 w-3.5 sm:block" />
          <span className="hidden sm:inline">Live</span>
        </>
      ) : (
        <>
          <WifiOff className="h-3.5 w-3.5" />
          <span className="hidden sm:inline">Offline</span>
        </>
      )}
    </span>
  );
}

type Variant = "primary" | "secondary" | "danger" | "ghost";
const VARIANTS: Record<Variant, string> = {
  primary: "bg-indigo-500 text-white hover:bg-indigo-400 focus-visible:outline-indigo-400",
  secondary: "bg-slate-800 text-slate-100 ring-1 ring-inset ring-slate-700 hover:bg-slate-700",
  danger: "bg-rose-500/10 text-rose-300 ring-1 ring-inset ring-rose-500/30 hover:bg-rose-500/20",
  ghost: "text-slate-300 hover:bg-slate-800 hover:text-white",
};

export function Button({
  variant = "secondary",
  loading = false,
  size = "md",
  className,
  children,
  disabled,
  ...rest
}: ButtonHTMLAttributes<HTMLButtonElement> & { variant?: Variant; loading?: boolean; size?: "sm" | "md" }) {
  return (
    <button
      {...rest}
      disabled={disabled || loading}
      className={cx(
        "inline-flex items-center justify-center gap-1.5 rounded-lg font-medium transition focus-visible:outline-2 focus-visible:outline-offset-2 disabled:cursor-not-allowed disabled:opacity-50",
        size === "sm" ? "px-2.5 py-1 text-xs" : "px-3.5 py-2 text-sm",
        VARIANTS[variant],
        className,
      )}
    >
      {loading && <LoaderCircle className="h-3.5 w-3.5 animate-spin" />}
      {children}
    </button>
  );
}

export function Card({ className, children }: { className?: string; children: ReactNode }) {
  return <div className={cx("rounded-xl border border-slate-800 bg-slate-900", className)}>{children}</div>;
}

export function Spinner({ label }: { label?: string }) {
  return (
    <div className="flex items-center justify-center gap-2 p-6 text-sm text-slate-400">
      <LoaderCircle className="h-4 w-4 animate-spin" />
      {label}
    </div>
  );
}

export function Toast({ toast, onClose }: { toast: ToastState | null; onClose: () => void }) {
  if (!toast) return null;
  const tone =
    toast.kind === "error"
      ? "border-rose-500/40 text-rose-200"
      : toast.kind === "success"
        ? "border-emerald-500/40 text-emerald-200"
        : "border-slate-700 text-slate-200";
  const Icon = toast.kind === "success" ? CircleCheck : Info;
  return (
    <div className="pointer-events-none fixed inset-x-0 bottom-4 z-[3000] flex justify-center px-4">
      <div
        key={toast.id}
        role="status"
        className={cx("pointer-events-auto flex max-w-md items-start gap-2 rounded-lg border bg-slate-900/95 px-4 py-3 text-sm shadow-2xl backdrop-blur", tone)}
      >
        <Icon className="mt-0.5 h-4 w-4 shrink-0" />
        <span className="flex-1">{toast.message}</span>
        <button onClick={onClose} className="text-slate-500 hover:text-slate-200" aria-label="Dismiss">
          <X className="h-4 w-4" />
        </button>
      </div>
    </div>
  );
}
