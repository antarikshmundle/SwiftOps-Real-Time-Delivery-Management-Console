import { useCallback, useEffect, useRef, useState } from "react";
import { io } from "socket.io-client";
import { API_URL } from "./api";
import type { StateUpdate } from "./types";

/** Ticks every `intervalMs` so timers re-render. */
export function useNow(intervalMs = 1000): number {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    const t = window.setInterval(() => setNow(Date.now()), intervalMs);
    return () => window.clearInterval(t);
  }, [intervalMs]);
  return now;
}

/**
 * Socket.IO connection authenticated with the JWT. `onConnect` fires on every (re)connect,
 * so callers re-hydrate over REST and never miss updates sent while disconnected.
 */
export function useLiveSocket(
  token: string | null,
  onUpdate: (u: StateUpdate) => void,
  onConnect?: () => void,
): boolean {
  const [connected, setConnected] = useState(false);
  const updateRef = useRef(onUpdate);
  const connectRef = useRef(onConnect);
  updateRef.current = onUpdate;
  connectRef.current = onConnect;

  useEffect(() => {
    if (!token) return;
    const socket = io(API_URL, {
      path: "/socket.io",
      auth: { token },
      transports: ["websocket", "polling"],
      reconnectionDelayMax: 5000,
    });
    socket.on("connect", () => {
      setConnected(true);
      connectRef.current?.();
    });
    socket.on("disconnect", () => setConnected(false));
    socket.on("connect_error", () => setConnected(false));
    socket.on("state_update", (u: StateUpdate) => updateRef.current(u));
    return () => {
      socket.removeAllListeners();
      socket.disconnect();
      setConnected(false);
    };
  }, [token]);

  return connected;
}

export type ToastKind = "success" | "error" | "info";
export interface ToastState {
  id: number;
  kind: ToastKind;
  message: string;
}

export function useToast(timeoutMs = 4000) {
  const [toast, setToast] = useState<ToastState | null>(null);
  const timer = useRef<number | undefined>(undefined);
  const showToast = useCallback(
    (message: string, kind: ToastKind = "info") => {
      window.clearTimeout(timer.current);
      setToast({ id: Date.now(), kind, message });
      timer.current = window.setTimeout(() => setToast(null), timeoutMs);
    },
    [timeoutMs],
  );
  useEffect(() => () => window.clearTimeout(timer.current), []);
  return { toast, showToast, dismissToast: () => setToast(null) };
}
