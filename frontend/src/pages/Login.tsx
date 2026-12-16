import { ArrowUpRight, Globe, Lock, Mail, Truck, Zap } from "lucide-react";
import { useState, type FormEvent } from "react";
import { Button } from "../components/ui";
import { useAuth } from "../context/AuthContext";
import { errorMessage } from "../lib/api";
import { DEVELOPER } from "../lib/brand";
import { initials } from "../lib/utils";

function GitHubMark({ className }: { className?: string }) {
  return (
    <svg viewBox="0 0 24 24" fill="currentColor" aria-hidden className={className}>
      <path d="M12 .5a11.5 11.5 0 0 0-3.64 22.41c.58.1.79-.25.79-.56v-2c-3.2.7-3.88-1.37-3.88-1.37-.52-1.33-1.28-1.69-1.28-1.69-1.05-.72.08-.7.08-.7 1.16.08 1.77 1.19 1.77 1.19 1.03 1.77 2.7 1.26 3.36.96.1-.75.4-1.26.73-1.55-2.55-.29-5.24-1.28-5.24-5.69 0-1.26.45-2.29 1.19-3.1-.12-.29-.52-1.46.11-3.05 0 0 .97-.31 3.17 1.18a10.9 10.9 0 0 1 5.77 0c2.2-1.49 3.17-1.18 3.17-1.18.63 1.59.23 2.76.11 3.05.74.81 1.19 1.84 1.19 3.1 0 4.42-2.69 5.39-5.26 5.68.41.36.78 1.06.78 2.14v3.17c0 .31.21.67.8.56A11.5 11.5 0 0 0 12 .5Z" />
    </svg>
  );
}

function DeveloperCard() {
  const link =
    "inline-flex flex-1 items-center justify-center gap-1.5 rounded-lg bg-slate-800/80 px-3 py-2 text-xs font-medium text-slate-200 ring-1 ring-inset ring-slate-700 transition hover:bg-slate-700 hover:text-white";
  return (
    <section aria-label="About the developer" className="mt-4 rounded-2xl border border-slate-800 bg-slate-900/60 p-4 backdrop-blur">
      <p className="mb-3 text-[10px] font-semibold uppercase tracking-[0.18em] text-slate-500">Engineered by</p>
      <div className="flex items-center gap-3">
        <div className="grid h-10 w-10 shrink-0 place-items-center rounded-full bg-gradient-to-br from-indigo-500 to-fuchsia-500 text-sm font-bold text-white shadow-lg shadow-indigo-500/20">
          {initials(DEVELOPER.name)}
        </div>
        <div className="min-w-0">
          <p className="truncate text-sm font-semibold text-white">{DEVELOPER.name}</p>
          <p className="truncate text-xs text-slate-400">{DEVELOPER.subtitle}</p>
        </div>
      </div>
      <div className="mt-3 flex gap-2">
        <a href={DEVELOPER.portfolioUrl} target="_blank" rel="noopener noreferrer" className={link}>
          <Globe className="h-3.5 w-3.5" /> Portfolio <ArrowUpRight className="h-3 w-3 opacity-60" />
        </a>
        <a href={DEVELOPER.repoUrl} target="_blank" rel="noopener noreferrer" className={link}>
          <GitHubMark className="h-3.5 w-3.5" /> GitHub Repo <ArrowUpRight className="h-3 w-3 opacity-60" />
        </a>
      </div>
    </section>
  );
}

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
    <main className="relative flex min-h-dvh items-center justify-center overflow-hidden bg-slate-950 px-4 py-8">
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

        <DeveloperCard />
      </div>
    </main>
  );
}
