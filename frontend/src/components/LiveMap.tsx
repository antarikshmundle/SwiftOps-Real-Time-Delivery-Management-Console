import L from "leaflet";
import { CircleDashed, Footprints, Layers } from "lucide-react";
import { useEffect, useMemo, useState, type ReactNode } from "react";
import { Circle, MapContainer, Marker, Polyline, TileLayer, Tooltip, useMap, useMapEvents } from "react-leaflet";
import type { OrderDetail, RiderBrief, Store } from "../lib/types";
import { NAGPUR_CENTER, cx } from "../lib/utils";
import { customerIcon, riderIcon, storeIcon } from "./markers";

type LatLng = [number, number];

interface LiveMapProps {
  stores: Store[];
  riders: RiderBrief[];
  /** Active orders whose route lines + customer pins are drawn. */
  routeOrders?: OrderDetail[];
  selectedRiderId?: number | null;
  onSelectRider?: (id: number) => void;
  /** When this key changes the map fits to `fitPoints`. */
  fitKey?: string;
  fitPoints?: LatLng[];
  zoom?: number;
  className?: string;
  /** Show the Zones/Trails overlay toolbar and telemetry layers. */
  telemetry?: boolean;
}

export const TILE_URL = "https://tile.openstreetmap.org/{z}/{x}/{y}.png";
export const TILE_ATTRIBUTION = '&copy; <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a> contributors';

const ZONE_RADIUS_M = 2000;
const TRAIL_POINTS = 12;
const LAYERS_KEY = "swiftops.mapLayers";

interface LayerState {
  zones: boolean;
  trails: boolean;
}

function loadLayers(): LayerState {
  try {
    const raw = localStorage.getItem(LAYERS_KEY);
    if (raw) return { zones: false, trails: true, ...(JSON.parse(raw) as Partial<LayerState>) };
  } catch {
    /* ignore */
  }
  return { zones: false, trails: true };
}

/** Disable marker glide while zooming so markers don't drift across the map. */
function ZoomGuard() {
  const map = useMapEvents({
    zoomstart: () => map.getContainer().classList.add("is-zooming"),
    zoomend: () => window.setTimeout(() => map.getContainer().classList.remove("is-zooming"), 60),
  });
  return null;
}

/** Keep Leaflet in sync with responsive container size changes. */
export function AutoResize() {
  const map = useMap();
  useEffect(() => {
    const ro = new ResizeObserver(() => map.invalidateSize());
    ro.observe(map.getContainer());
    return () => ro.disconnect();
  }, [map]);
  return null;
}

function FitBounds({ fitKey, points }: { fitKey: string; points: LatLng[] }) {
  const map = useMap();
  useEffect(() => {
    if (!points.length) return;
    if (points.length === 1) map.setView(points[0]!, Math.max(map.getZoom(), 15));
    else map.fitBounds(L.latLngBounds(points), { padding: [48, 48], maxZoom: 16 });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [fitKey, map]);
  return null;
}

/**
 * Client-side breadcrumb history fed by state_update ticks: last TRAIL_POINTS positions
 * per rider with active orders. Idle riders' trails are dropped.
 */
function useRiderTrails(riders: RiderBrief[], enabled: boolean): Record<number, LatLng[]> {
  const [trails, setTrails] = useState<Record<number, LatLng[]>>({});
  useEffect(() => {
    if (!enabled) return;
    setTrails((prev) => {
      const next: Record<number, LatLng[]> = {};
      let changed = false;
      for (const r of riders) {
        const hist = prev[r.id] ?? [];
        if (r.active_orders_count === 0) {
          if (hist.length) changed = true;
          continue;
        }
        const last = hist[hist.length - 1];
        if (last && last[0] === r.current_lat && last[1] === r.current_lng) {
          next[r.id] = hist;
          continue;
        }
        next[r.id] = [...hist, [r.current_lat, r.current_lng] as LatLng].slice(-(TRAIL_POINTS + 1));
        changed = true;
      }
      return changed || Object.keys(prev).length !== Object.keys(next).length ? next : prev;
    });
  }, [riders, enabled]);
  return trails;
}

function LayerToggle({
  active,
  onClick,
  icon,
  label,
}: {
  active: boolean;
  onClick: () => void;
  icon: ReactNode;
  label: string;
}) {
  return (
    <button
      type="button"
      onClick={onClick}
      aria-pressed={active}
      className={cx(
        "flex items-center gap-1.5 rounded-md px-2 py-1 text-[11px] font-medium transition",
        active ? "bg-indigo-500/20 text-indigo-200 ring-1 ring-inset ring-indigo-400/40" : "text-slate-400 hover:bg-slate-800 hover:text-slate-200",
      )}
    >
      {icon}
      {label}
      <span className={cx("h-1.5 w-1.5 rounded-full", active ? "bg-indigo-400" : "bg-slate-600")} />
    </button>
  );
}

export default function LiveMap({
  stores,
  riders,
  routeOrders = [],
  selectedRiderId = null,
  onSelectRider,
  fitKey,
  fitPoints,
  zoom = 13,
  className,
  telemetry = false,
}: LiveMapProps) {
  const riderById = useMemo(() => new Map(riders.map((r) => [r.id, r])), [riders]);
  const [layers, setLayers] = useState<LayerState>(loadLayers);
  const trails = useRiderTrails(riders, telemetry);

  const toggle = (key: keyof LayerState) =>
    setLayers((prev) => {
      const next = { ...prev, [key]: !prev[key] };
      try {
        localStorage.setItem(LAYERS_KEY, JSON.stringify(next));
      } catch {
        /* ignore */
      }
      return next;
    });

  const showZones = telemetry && layers.zones;
  const showTrails = telemetry && layers.trails;

  return (
    <div className={cx("relative h-full w-full", className)}>
      <MapContainer center={NAGPUR_CENTER} zoom={zoom} className="dark-map h-full w-full" zoomControl>
        <TileLayer url={TILE_URL} attribution={TILE_ATTRIBUTION} maxZoom={19} />
        <ZoomGuard />
        <AutoResize />
        {fitKey !== undefined && fitPoints && <FitBounds fitKey={fitKey} points={fitPoints} />}

        {showZones &&
          stores.map((s) => (
            <Circle
              key={`zone-${s.id}`}
              center={[s.lat, s.lng]}
              radius={ZONE_RADIUS_M}
              interactive={false}
              pathOptions={{ color: "#818cf8", weight: 1.25, opacity: 0.55, dashArray: "5 7", fillColor: "#6366f1", fillOpacity: 0.05 }}
            />
          ))}

        {showTrails &&
          Object.entries(trails).flatMap(([riderId, pts]) => {
            // Exclude the newest point: the marker is still gliding toward it, so the trail stays behind.
            const path = pts.slice(0, -1);
            const n = path.length;
            return path.slice(1).map((p, i) => (
              <Polyline
                key={`trail-${riderId}-${i}`}
                positions={[path[i]!, p]}
                interactive={false}
                pathOptions={{ color: "#a5b4fc", weight: 3, opacity: 0.06 + 0.6 * ((i + 1) / Math.max(1, n - 1)), lineCap: "round" }}
              />
            ));
          })}

        {routeOrders.map((o) => {
          const r = o.rider_id != null ? riderById.get(o.rider_id) : undefined;
          const riderPos: LatLng | null = r ? [r.current_lat, r.current_lng] : null;
          return (
            <FragmentRoute
              key={`route-${o.id}`}
              order={o}
              riderPos={riderPos}
              storePos={[o.store.lat, o.store.lng]}
              custPos={[o.customer_lat, o.customer_lng]}
            />
          );
        })}

        {stores.map((s) => (
          <Marker key={`store-${s.id}`} position={[s.lat, s.lng]} icon={storeIcon(s.surge_multiplier ?? 1)} zIndexOffset={-100}>
            <Tooltip direction="top" offset={[0, -14]}>
              <div className="font-semibold">{s.name}</div>
              <div className="text-[11px] opacity-70">{s.address}</div>
              {s.surge_multiplier !== undefined && (
                <div className="mt-1 text-[11px]">
                  <span className={(s.surge_multiplier ?? 1) > 1 ? "font-semibold text-amber-300" : "text-emerald-300"}>
                    {s.surge_multiplier}x {(s.surge_multiplier ?? 1) > 1 ? "surge" : "normal"}
                  </span>
                  <span className="opacity-70">
                    {" "}· {s.active_orders ?? 0} open orders / {s.nearby_free_slots ?? 0} free slots nearby
                  </span>
                </div>
              )}
            </Tooltip>
          </Marker>
        ))}

        {riders.map((r) => (
          <Marker
            key={`rider-${r.id}`}
            position={[r.current_lat, r.current_lng]}
            icon={riderIcon(r.name, r.active_orders_count, r.id === selectedRiderId, r.is_online)}
            zIndexOffset={r.id === selectedRiderId ? 1000 : 100}
            eventHandlers={onSelectRider ? { click: () => onSelectRider(r.id) } : undefined}
          />
        ))}
      </MapContainer>

      {telemetry && (
        <div
          role="toolbar"
          aria-label="Map telemetry layers"
          className="absolute left-14 top-3 z-[1000] flex items-center gap-1 rounded-lg border border-slate-800 bg-slate-950/85 p-1 shadow-xl backdrop-blur"
        >
          <Layers className="mx-1 h-3.5 w-3.5 text-slate-500" aria-hidden />
          <LayerToggle active={layers.zones} onClick={() => toggle("zones")} icon={<CircleDashed className="h-3 w-3" />} label="Zones" />
          <LayerToggle active={layers.trails} onClick={() => toggle("trails")} icon={<Footprints className="h-3 w-3" />} label="Trails" />
        </div>
      )}
    </div>
  );
}

function FragmentRoute({
  order,
  riderPos,
  storePos,
  custPos,
}: {
  order: OrderDetail;
  riderPos: LatLng | null;
  storePos: LatLng;
  custPos: LatLng;
}) {
  const toStore = order.status === "rider_assigned";
  return (
    <>
      {riderPos && toStore && (
        <Polyline positions={[riderPos, storePos]} pathOptions={{ color: "#f59e0b", weight: 4, opacity: 0.9, dashArray: "8 8" }} />
      )}
      <Polyline
        positions={toStore || !riderPos ? [storePos, custPos] : [riderPos, custPos]}
        pathOptions={{ color: "#10b981", weight: 4, opacity: toStore ? 0.45 : 0.9, dashArray: toStore ? "4 10" : undefined }}
      />
      <Marker position={custPos} icon={customerIcon()}>
        <Tooltip direction="top" offset={[0, -28]}>
          <div className="font-semibold">
            #{order.id} · {order.customer_name}
            {order.is_priority && <span className="ml-1 text-yellow-400">★</span>}
          </div>
          <div className="text-[11px] opacity-70">{toStore ? "Awaiting pickup" : "Out for delivery"}</div>
        </Tooltip>
      </Marker>
    </>
  );
}
