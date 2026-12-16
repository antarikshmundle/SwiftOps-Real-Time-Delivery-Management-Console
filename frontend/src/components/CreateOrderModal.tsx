import type { Marker as LeafletMarker } from "leaflet";
import { Crosshair, Plus, Shuffle, X } from "lucide-react";
import { useEffect, useMemo, useState, type FormEvent } from "react";
import { MapContainer, Marker, TileLayer, useMap, useMapEvents } from "react-leaflet";
import { api, errorMessage } from "../lib/api";
import type { OrderDetail, Store } from "../lib/types";
import { AutoResize, TILE_ATTRIBUTION, TILE_URL } from "./LiveMap";
import { customerIcon, storeIcon } from "./markers";
import { Button } from "./ui";

const NAMES = ["Amit Joshi", "Pooja Sharma", "Rahul Bhagat", "Kavita Nair", "Sagar Dongre", "Megha Jain", "Nikhil Tiwari", "Shruti Pande"];
const OFFSET = 0.02; // ~2 km around the store

const round6 = (n: number) => Math.round(n * 1e6) / 1e6;
const jitter = () => (Math.random() * 2 - 1) * OFFSET;
const randomPoint = (s: Store) => ({ lat: round6(s.lat + jitter()), lng: round6(s.lng + jitter()) });

function Recenter({ lat, lng }: { lat: number; lng: number }) {
  const map = useMap();
  useEffect(() => {
    map.setView([lat, lng], 13);
  }, [lat, lng, map]);
  return null;
}

function ClickToPin({ onPick }: { onPick: (lat: number, lng: number) => void }) {
  useMapEvents({ click: (e) => onPick(round6(e.latlng.lat), round6(e.latlng.lng)) });
  return null;
}

interface Props {
  stores: Store[];
  token: string;
  onClose: () => void;
  onCreated: (order: OrderDetail) => void;
}

export default function CreateOrderModal({ stores, token, onClose, onCreated }: Props) {
  const [storeId, setStoreId] = useState<number>(stores[0]?.id ?? 0);
  const store = useMemo(() => stores.find((s) => s.id === storeId), [stores, storeId]);
  const [customerName, setCustomerName] = useState(() => NAMES[Math.floor(Math.random() * NAMES.length)]!);
  const [lat, setLat] = useState("");
  const [lng, setLng] = useState("");
  const [amount, setAmount] = useState(() => String(Math.round(150 + Math.random() * 850)));
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const randomize = () => {
    if (!store) return;
    const p = randomPoint(store);
    setLat(String(p.lat));
    setLng(String(p.lng));
  };

  useEffect(randomize, [store]); // new store -> fresh nearby customer location

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => e.key === "Escape" && onClose();
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [onClose]);

  const latN = Number(lat);
  const lngN = Number(lng);
  const amountN = Number(amount);
  const validPoint = lat !== "" && lng !== "" && Math.abs(latN) <= 90 && Math.abs(lngN) <= 180;

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    setError(null);
    if (!store) return setError("Select a store");
    if (!customerName.trim()) return setError("Customer name is required");
    if (!validPoint) return setError("Latitude must be within ±90 and longitude within ±180");
    if (!(amountN > 0)) return setError("Amount must be greater than 0");
    setSubmitting(true);
    try {
      const order = await api<OrderDetail>("/api/orders", {
        method: "POST",
        token,
        body: {
          store_id: store.id,
          customer_name: customerName.trim(),
          customer_lat: latN,
          customer_lng: lngN,
          amount: Math.round(amountN * 100) / 100,
        },
      });
      onCreated(order);
    } catch (err) {
      setError(errorMessage(err));
    } finally {
      setSubmitting(false);
    }
  };

  const input =
    "w-full rounded-lg border border-slate-700 bg-slate-950 px-3 py-2 text-sm text-slate-100 placeholder-slate-600 outline-none focus:border-indigo-500 focus:ring-1 focus:ring-indigo-500";

  return (
    <div className="fixed inset-0 z-[2000] flex items-end justify-center bg-slate-950/70 backdrop-blur-sm sm:items-center sm:p-4" onMouseDown={onClose}>
      <form
        onSubmit={submit}
        onMouseDown={(e) => e.stopPropagation()}
        className="max-h-[95dvh] w-full max-w-2xl overflow-y-auto rounded-t-2xl border border-slate-800 bg-slate-900 shadow-2xl sm:rounded-2xl"
      >
        <header className="flex items-center justify-between border-b border-slate-800 px-5 py-4">
          <h2 className="text-base font-semibold">New order</h2>
          <button type="button" onClick={onClose} className="rounded-lg p-1 text-slate-400 hover:bg-slate-800 hover:text-white" aria-label="Close">
            <X className="h-4 w-4" />
          </button>
        </header>

        <div className="grid gap-5 p-5 md:grid-cols-2">
          <div className="space-y-4">
            <label className="block">
              <span className="mb-1 block text-xs font-medium text-slate-400">Store</span>
              <select className={input} value={storeId} onChange={(e) => setStoreId(Number(e.target.value))}>
                {stores.map((s) => (
                  <option key={s.id} value={s.id}>
                    {s.name}
                  </option>
                ))}
              </select>
            </label>
            <label className="block">
              <span className="mb-1 block text-xs font-medium text-slate-400">Customer name</span>
              <input className={input} value={customerName} maxLength={120} onChange={(e) => setCustomerName(e.target.value)} required />
            </label>
            <div className="grid grid-cols-2 gap-3">
              <label className="block">
                <span className="mb-1 block text-xs font-medium text-slate-400">Customer lat</span>
                <input className={input} type="number" step="0.000001" min={-90} max={90} value={lat} onChange={(e) => setLat(e.target.value)} required />
              </label>
              <label className="block">
                <span className="mb-1 block text-xs font-medium text-slate-400">Customer lng</span>
                <input className={input} type="number" step="0.000001" min={-180} max={180} value={lng} onChange={(e) => setLng(e.target.value)} required />
              </label>
            </div>
            <label className="block">
              <span className="mb-1 block text-xs font-medium text-slate-400">Amount (₹)</span>
              <input className={input} type="number" step="0.01" min="0.01" value={amount} onChange={(e) => setAmount(e.target.value)} required />
            </label>
          </div>

          <div className="flex flex-col">
            <div className="mb-1 flex items-center justify-between">
              <span className="flex items-center gap-1 text-xs font-medium text-slate-400">
                <Crosshair className="h-3.5 w-3.5" /> Click map to pin customer
              </span>
              <Button type="button" size="sm" variant="ghost" onClick={randomize}>
                <Shuffle className="h-3.5 w-3.5" /> Randomize
              </Button>
            </div>
            <div className="h-64 overflow-hidden rounded-lg border border-slate-800 md:h-full md:min-h-64">
              {store && (
                <MapContainer center={[store.lat, store.lng]} zoom={13} className="dark-map h-full w-full">
                  <TileLayer url={TILE_URL} attribution={TILE_ATTRIBUTION} />
                  <AutoResize />
                  <Recenter lat={store.lat} lng={store.lng} />
                  <ClickToPin onPick={(a, b) => { setLat(String(a)); setLng(String(b)); }} />
                  <Marker position={[store.lat, store.lng]} icon={storeIcon()} />
                  {validPoint && (
                    <Marker
                      position={[latN, lngN]}
                      icon={customerIcon()}
                      draggable
                      eventHandlers={{
                        dragend: (e) => {
                          const p = (e.target as LeafletMarker).getLatLng();
                          setLat(String(round6(p.lat)));
                          setLng(String(round6(p.lng)));
                        },
                      }}
                    />
                  )}
                </MapContainer>
              )}
            </div>
          </div>
        </div>

        {error && <p className="mx-5 mb-4 rounded-lg bg-rose-500/10 px-3 py-2 text-sm text-rose-300 ring-1 ring-inset ring-rose-500/30">{error}</p>}

        <footer className="flex justify-end gap-2 border-t border-slate-800 px-5 py-4">
          <Button type="button" variant="ghost" onClick={onClose}>
            Cancel
          </Button>
          <Button type="submit" variant="primary" loading={submitting}>
            <Plus className="h-4 w-4" /> Place order
          </Button>
        </footer>
      </form>
    </div>
  );
}
