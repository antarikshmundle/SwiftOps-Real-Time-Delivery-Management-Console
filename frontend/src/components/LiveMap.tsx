import L from "leaflet";
import { useEffect, useMemo } from "react";
import { MapContainer, Marker, Polyline, TileLayer, Tooltip, useMap, useMapEvents } from "react-leaflet";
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
}

export const TILE_URL = "https://tile.openstreetmap.org/{z}/{x}/{y}.png";
export const TILE_ATTRIBUTION = '&copy; <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a> contributors';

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
}: LiveMapProps) {
  const riderById = useMemo(() => new Map(riders.map((r) => [r.id, r])), [riders]);

  return (
    <MapContainer center={NAGPUR_CENTER} zoom={zoom} className={cx("dark-map h-full w-full", className)} zoomControl>
      <TileLayer url={TILE_URL} attribution={TILE_ATTRIBUTION} maxZoom={19} />
      <ZoomGuard />
      <AutoResize />
      {fitKey !== undefined && fitPoints && <FitBounds fitKey={fitKey} points={fitPoints} />}

      {routeOrders.map((o) => {
        const r = o.rider_id != null ? riderById.get(o.rider_id) : undefined;
        const riderPos: LatLng | null = r ? [r.current_lat, r.current_lng] : null;
        const storePos: LatLng = [o.store.lat, o.store.lng];
        const custPos: LatLng = [o.customer_lat, o.customer_lng];
        return (
          <FragmentRoute key={`route-${o.id}`} order={o} riderPos={riderPos} storePos={storePos} custPos={custPos} />
        );
      })}

      {stores.map((s) => (
        <Marker key={`store-${s.id}`} position={[s.lat, s.lng]} icon={storeIcon()} zIndexOffset={-100}>
          <Tooltip direction="top" offset={[0, -14]}>
            <div className="font-semibold">{s.name}</div>
            <div className="text-[11px] opacity-70">{s.address}</div>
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
          <div className="font-semibold">#{order.id} · {order.customer_name}</div>
          <div className="text-[11px] opacity-70">{toStore ? "Awaiting pickup" : "Out for delivery"}</div>
        </Tooltip>
      </Marker>
    </>
  );
}
