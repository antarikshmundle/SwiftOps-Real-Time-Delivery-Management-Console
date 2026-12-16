/** Tiny Web Audio chime synth — no assets. The AudioContext is created lazily on a user gesture. */
export type ChimeKind = "new_order" | "delivered" | "auto_cancel" | "unmute";

const STORAGE_KEY = "swiftops.sound";

// [frequency Hz, start offset s, duration s]
const PATTERNS: Record<ChimeKind, [number, number, number][]> = {
  new_order: [[659.25, 0, 0.16], [880, 0.11, 0.24]], // E5 -> A5, rising
  delivered: [[1046.5, 0, 0.22]], // C6, single soft ping
  auto_cancel: [[392, 0, 0.18], [293.66, 0.14, 0.3]], // G4 -> D4, falling
  unmute: [[783.99, 0, 0.14]],
};

let ctx: AudioContext | null = null;

function context(): AudioContext | null {
  if (typeof window === "undefined") return null;
  const Ctor = window.AudioContext ?? (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
  if (!Ctor) return null;
  ctx ??= new Ctor();
  if (ctx.state === "suspended") void ctx.resume();
  return ctx;
}

export function playChime(kind: ChimeKind, volume = 0.05): void {
  const ac = context();
  if (!ac) return;
  const t0 = ac.currentTime + 0.01;
  for (const [freq, offset, dur] of PATTERNS[kind]) {
    const osc = ac.createOscillator();
    const gain = ac.createGain();
    osc.type = "sine";
    osc.frequency.setValueAtTime(freq, t0 + offset);
    // Soft attack + exponential release avoids clicks.
    gain.gain.setValueAtTime(0.0001, t0 + offset);
    gain.gain.exponentialRampToValueAtTime(volume, t0 + offset + 0.015);
    gain.gain.exponentialRampToValueAtTime(0.0001, t0 + offset + dur);
    osc.connect(gain).connect(ac.destination);
    osc.start(t0 + offset);
    osc.stop(t0 + offset + dur + 0.02);
  }
}

export function loadSoundEnabled(): boolean {
  try {
    return localStorage.getItem(STORAGE_KEY) === "on";
  } catch {
    return false;
  }
}

export function saveSoundEnabled(on: boolean): void {
  try {
    localStorage.setItem(STORAGE_KEY, on ? "on" : "off");
  } catch {
    /* storage unavailable */
  }
}
