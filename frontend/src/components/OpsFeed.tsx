import { Activity, ChevronDown, ChevronUp, X } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import type { OpsEvent, OpsEventKind } from "../lib/opsEvents";
import { cx } from "../lib/utils";

const KIND_STYLE: Record<OpsEventKind, { dot: string; label: string }> = {
  placed: { dot: "bg-sky-400", label: "NEW" },
  accepted: { dot: "bg-amber-400", label: "WAIT" },
  assigned: { dot: "bg-violet-400", label: "ASSIGN" },
  picked_up: { dot: "bg-indigo-400", label: "PICKUP" },
  delivered: { dot: "bg-emerald-400", label: "DONE" },
  auto_cancelled: { dot: "bg-rose-500", label: "SLA" },
  cancelled: { dot: "bg-rose-400", label: "CANCEL" },
  online: { dot: "bg-emerald-400", label: "ONLINE" },
  offline: { dot: "bg-slate-400", label: "OFFLINE" },
  priority: { dot: "bg-yellow-400", label: "PRIO" },
  reassigned: { dot: "bg-fuchsia-400", label: "REASSIGN" },
};

const timeFmt = new Intl.DateTimeFormat("en-IN", { hour: "2-digit", minute: "2-digit", second: "2-digit", hour12: false });

interface Props {
  events: OpsEvent[]; // newest first
  onSelectRider: (id: number) => void;
  onClear: () => void;
}

export default function OpsFeed({ events, onSelectRider, onClear }: Props) {
  const [open, setOpen] = useState(false);
  const [unread, setUnread] = useState(0);
  const lastSeen = useRef<string | undefined>(events[0]?.id);

  useEffect(() => {
    const latest = events[0]?.id;
    if (open) {
      lastSeen.current = latest;
      setUnread(0);
    } else if (latest && latest !== lastSeen.current) {
      const idx = events.findIndex((e) => e.id === lastSeen.current);
      setUnread(idx === -1 ? events.length : idx);
    }
  }, [events, open]);

  const latest = events[0];

  return (
    <div
      className={cx(
        "absolute bottom-3 left-3 z-[1100] w-[calc(100%-1.5rem)] max-w-sm overflow-hidden rounded-xl border border-slate-800 bg-slate-950/90 shadow-2xl backdrop-blur",
      )}
    >
      <button
        onClick={() => setOpen((v) => !v)}
        className="flex w-full items-center gap-2 px-3 py-2 text-left text-xs hover:bg-slate-900/60"
        aria-expanded={open}
      >
        <Activity className="h-3.5 w-3.5 shrink-0 text-indigo-400" />
        <span className="font-semibold text-slate-200">Live Ops</span>
        {!open && unread > 0 && (
          <span className="rounded-full bg-indigo-500 px-1.5 font-mono text-[10px] font-semibold text-white">{unread > 99 ? "99+" : unread}</span>
        )}
        <span className="min-w-0 flex-1 truncate text-slate-400">{!open && latest ? latest.text : open ? `${events.length} events` : "Waiting for activity…"}</span>
        {open ? <ChevronDown className="h-3.5 w-3.5 text-slate-500" /> : <ChevronUp className="h-3.5 w-3.5 text-slate-500" />}
      </button>

      {open && (
        <div className="border-t border-slate-800">
          <ul className="max-h-64 overflow-y-auto py-1">
            {events.length === 0 && <li className="px-3 py-4 text-center text-xs text-slate-500">No events yet — try ⚡ Simulate Rush.</li>}
            {events.map((e) => {
              const s = KIND_STYLE[e.kind];
              return (
                <li key={e.id}>
                  <button
                    disabled={e.riderId == null}
                    onClick={() => e.riderId != null && onSelectRider(e.riderId)}
                    className="flex w-full items-start gap-2 px-3 py-1.5 text-left text-xs enabled:hover:bg-slate-900 disabled:cursor-default"
                  >
                    <span className="mt-0.5 font-mono text-[10px] text-slate-500">{timeFmt.format(e.ts)}</span>
                    <span className={cx("mt-1.5 h-1.5 w-1.5 shrink-0 rounded-full", s.dot)} />
                    <span className="w-14 shrink-0 font-mono text-[10px] font-semibold text-slate-500">{s.label}</span>
                    <span className="flex-1 text-slate-300">{e.text}</span>
                  </button>
                </li>
              );
            })}
          </ul>
          {events.length > 0 && (
            <button onClick={onClear} className="flex w-full items-center justify-center gap-1 border-t border-slate-800 py-1.5 text-[11px] text-slate-500 hover:text-slate-300">
              <X className="h-3 w-3" /> Clear log
            </button>
          )}
        </div>
      )}
    </div>
  );
}
