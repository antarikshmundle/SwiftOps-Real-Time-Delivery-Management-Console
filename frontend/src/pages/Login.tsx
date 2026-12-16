import { Lock, Mail, Truck, Zap } from "lucide-react";
import { useState, type FormEvent } from "react";
import { Button } from "../components/ui";
import { useAuth } from "../context/AuthContext";
import { errorMessage } from "../lib/api";

const DEMOS = [
  { label: "Fill Admin Demo", email: "admin@swiftops.dev", password: "admin123", icon: Zap },
  { label: "Fill Rider 1 Demo", email: "rider1@swiftops.dev", password: "rider123", icon: Truck },
];

export default function Login() {
  const { login } = useAuth();
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    setError(null);
    setLoading(true);
    try {
      await login(email.trim(), password);
    } catch (err) {
      setError(errorMessage(err));
      setLoading(false);
    }
  };

  const input =
    "w-full rounded-lg border border-slate-700 bg-slate-950 py-2.5 pl-9 pr-3 text-sm text-slate-100 placeholder-slate-600 outline-none focus:border-indigo-500 focus:ring-1 focus:ring-indigo-500";

  return (
    <main className="relative flex min-h-dvh items-center justify-center overflow-hidden bg-slate-950 px-4">
      <div className="pointer-events-none absolute inset-0 bg-[radial-gradient(ellipse_at_top,rgba(99,102,241,0.15),transparent_60%)]" />
      <div className="relative w-full max-w-sm">
        <div className="mb-8 flex flex-col items-center text-center">
          <div className="mb-3 grid h-12 w-12 place-items-center rounded-2xl bg-indigo-500 shadow-lg shadow-indigo-500/30">
            <Zap className="h-6 w-6 text-white" />
          </div>
          <h1 className="text-2xl font-semibold tracking-tight">SwiftOps</h1>
          <p className="mt-1 text-sm text-slate-400">Real-time delivery operations console</p>
        </div>

        <form onSubmit={submit} className="space-y-4 rounded-2xl border border-slate-800 bg-slate-900/80 p-6 shadow-2xl backdrop-blur">
          <label className="block">
            <span className="mb-1 block text-xs font-medium text-slate-400">Email</span>
            <div className="relative">
              <Mail className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-slate-500" />
              <input className={input} type="email" autoComplete="email" value={email} onChange={(e) => setEmail(e.target.value)} placeholder="you@swiftops.dev" required />
            </div>
          </label>
          <label className="block">
            <span className="mb-1 block text-xs font-medium text-slate-400">Password</span>
            <div className="relative">
              <Lock className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-slate-500" />
              <input className={input} type="password" autoComplete="current-password" value={password} onChange={(e) => setPassword(e.target.value)} placeholder="••••••••" required />
            </div>
          </label>

          {error && <p className="rounded-lg bg-rose-500/10 px-3 py-2 text-sm text-rose-300 ring-1 ring-inset ring-rose-500/30">{error}</p>}

          <Button type="submit" variant="primary" loading={loading} className="w-full py-2.5">
            Sign in
          </Button>

          <div className="relative py-1 text-center text-[11px] uppercase tracking-wider text-slate-600">
            <span className="relative z-10 bg-slate-900 px-2">Demo accounts</span>
            <span className="absolute inset-x-0 top-1/2 border-t border-slate-800" />
          </div>

          <div className="grid grid-cols-2 gap-2">
            {DEMOS.map(({ label, email: e, password: p, icon: Icon }) => (
              <Button
                key={label}
                type="button"
                size="sm"
                className="py-2"
                onClick={() => {
                  setEmail(e);
                  setPassword(p);
                  setError(null);
                }}
              >
                <Icon className="h-3.5 w-3.5" /> {label}
              </Button>
            ))}
          </div>
        </form>
      </div>
    </main>
  );
}
