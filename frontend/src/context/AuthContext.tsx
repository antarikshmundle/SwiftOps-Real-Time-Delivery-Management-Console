import { createContext, useCallback, useContext, useEffect, useMemo, useState, type ReactNode } from "react";
import { api, ApiError, setUnauthorizedHandler } from "../lib/api";
import type { LoginResponse, User } from "../lib/types";

const TOKEN_KEY = "swiftops.token";
const USER_KEY = "swiftops.user";

interface AuthContextValue {
  token: string | null;
  user: User | null;
  ready: boolean;
  login: (email: string, password: string) => Promise<User>;
  logout: () => void;
}

const AuthContext = createContext<AuthContextValue | null>(null);

function readCachedUser(): User | null {
  try {
    const raw = localStorage.getItem(USER_KEY);
    return raw ? (JSON.parse(raw) as User) : null;
  } catch {
    return null;
  }
}

export function AuthProvider({ children }: { children: ReactNode }) {
  const [token, setToken] = useState<string | null>(() => localStorage.getItem(TOKEN_KEY));
  const [user, setUser] = useState<User | null>(() => (localStorage.getItem(TOKEN_KEY) ? readCachedUser() : null));
  const [ready, setReady] = useState(() => !localStorage.getItem(TOKEN_KEY) || readCachedUser() !== null);

  const logout = useCallback(() => {
    localStorage.removeItem(TOKEN_KEY);
    localStorage.removeItem(USER_KEY);
    setToken(null);
    setUser(null);
    setReady(true);
  }, []);

  useEffect(() => {
    setUnauthorizedHandler(logout);
    return () => setUnauthorizedHandler(null);
  }, [logout]);

  // Validate a persisted token (expired/revoked -> logout).
  useEffect(() => {
    if (!token) return;
    const ctrl = new AbortController();
    api<User>("/api/auth/me", { token, signal: ctrl.signal })
      .then((u) => {
        setUser(u);
        localStorage.setItem(USER_KEY, JSON.stringify(u));
      })
      .catch((err) => {
        if (err instanceof ApiError && err.status === 401) logout();
      })
      .finally(() => {
        if (!ctrl.signal.aborted) setReady(true);
      });
    return () => ctrl.abort();
  }, [token, logout]);

  const login = useCallback(async (email: string, password: string) => {
    const res = await api<LoginResponse>("/api/auth/login", { method: "POST", body: { email, password } });
    localStorage.setItem(TOKEN_KEY, res.access_token);
    localStorage.setItem(USER_KEY, JSON.stringify(res.user));
    setUser(res.user);
    setToken(res.access_token);
    setReady(true);
    return res.user;
  }, []);

  const value = useMemo(() => ({ token, user, ready, login, logout }), [token, user, ready, login, logout]);
  return <AuthContext.Provider value={value}>{children}</AuthContext.Provider>;
}

export function useAuth(): AuthContextValue {
  const ctx = useContext(AuthContext);
  if (!ctx) throw new Error("useAuth must be used inside <AuthProvider>");
  return ctx;
}
