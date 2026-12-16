import L from "leaflet";
import { escapeHtml, initials } from "../lib/utils";

// Icons are cached so react-leaflet doesn't call setIcon every tick (keeps the CSS glide transition alive).
const cache = new Map<string, L.DivIcon>();
function cached(key: string, make: () => L.DivIcon): L.DivIcon {
  let icon = cache.get(key);
  if (!icon) {
    icon = make();
    cache.set(key, icon);
  }
  return icon;
}

const STORE_SVG =
  '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M3 9l1.6-5h14.8L21 9"/><path d="M3 9h18v1.5a3 3 0 0 1-6 0 3 3 0 0 1-6 0 3 3 0 0 1-6 0z"/><path d="M5 13v7h14v-7"/><path d="M10 20v-4h4v4"/></svg>';

const HOME_SVG =
  '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"><path d="M3 11l9-7 9 7"/><path d="M5 10v10h14V10"/></svg>';

export function riderIcon(name: string, load: number, selected: boolean, online: boolean): L.DivIcon {
  const lvl = Math.min(Math.max(load, 0), 2);
  return cached(`r|${name}|${lvl}|${selected}|${online}`, () =>
    L.divIcon({
      className: "rider-marker",
      iconSize: [34, 34],
      iconAnchor: [17, 17],
      html: `<div class="rider-pin load-${lvl}${selected ? " is-selected" : ""}${online ? "" : " is-offline"}">
        <div class="rider-dot">${escapeHtml(initials(name))}</div>
        <div class="rider-label">${escapeHtml(name.split(" ")[0] ?? name)}<span class="rider-load">${lvl}/2</span></div>
      </div>`,
    }),
  );
}

export function storeIcon(surge = 1): L.DivIcon {
  const level = surge >= 1.5 ? "high" : surge > 1 ? "mid" : "none";
  return cached(`store|${level}|${surge}`, () =>
    L.divIcon({
      className: "store-marker",
      iconSize: [30, 30],
      iconAnchor: [15, 15],
      html: `<div class="store-pin surge-${level}">${STORE_SVG}${
        level === "none" ? "" : `<span class="surge-badge">${surge}x SURGE</span>`
      }</div>`,
    }),
  );
}

export function customerIcon(): L.DivIcon {
  return cached("customer", () =>
    L.divIcon({ className: "customer-marker", iconSize: [26, 32], iconAnchor: [13, 30], html: `<div class="customer-pin">${HOME_SVG}</div>` }),
  );
}
