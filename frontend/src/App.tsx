import { useEffect, useState } from "react";

const API_URL = import.meta.env.VITE_API_URL ?? "http://localhost:8000";

type Health = "checking" | "ok" | "down";

export default function App() {
  const [health, setHealth] = useState<Health>("checking");

  useEffect(() => {
    fetch(`${API_URL}/health`)
      .then((r) => setHealth(r.ok ? "ok" : "down"))
      .catch(() => setHealth("down"));
  }, []);

  const badge = {
    checking: "bg-slate-700 text-slate-200",
    ok: "bg-emerald-600 text-white",
    down: "bg-rose-600 text-white",
  }[health];

  return (
    <main className="flex min-h-screen flex-col items-center justify-center gap-4">
      <h1 className="text-3xl font-bold tracking-tight">SwiftOps</h1>
      <p className="text-slate-400">Real-Time Delivery Management Console</p>
      <span className={`rounded-full px-3 py-1 text-sm font-medium ${badge}`}>API: {health}</span>
    </main>
  );
}
