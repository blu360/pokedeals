// What every page may need: preferences, fee profiles, connection status, and navigation.
import { api, store } from "./core.js";

export const state = {
  prefs: null,
  profiles: [],
  status: null,         // /api/status: mode, ebay_env, buyer_zip, db counts
  scanner: null,        // /api/scanner (light polling from the top bar)
};

export async function loadPrefs() {
  const r = await api("/api/prefs");
  state.prefs = r.prefs;
  state.profiles = r.profiles;
  applyAppearance();
  return r;
}
export async function savePrefs(patch) {
  const r = await api("/api/prefs", { method: "PUT", json: patch });
  state.prefs = r.prefs;
  applyAppearance();
  return r.prefs;
}
export async function loadStatus() {
  state.status = await api("/api/status");
  return state.status;
}
export function applyAppearance() {
  const p = state.prefs || {};
  document.documentElement.dataset.theme = p.theme || "dark";
  document.documentElement.dataset.density = p.density || "comfortable";
  document.documentElement.dataset.collapsed = store.get("navCollapsed", false) ? "1" : "0";
}
export const isLive = () => state.status && state.status.mode === "live";
export function go(path) { location.hash = "#/" + path.replace(/^#?\/?/, ""); }
export function profileName(id) {
  const p = state.profiles.find((x) => x.id === id);
  return p ? p.name : id;
}
