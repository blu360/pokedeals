// Shared building blocks: DOM helper, API client, formatting, icons, drawer / modal / toast, and small SVG charts.
import { ICONS } from "./icons.js";

export const $ = (sel, root = document) => root.querySelector(sel);

// Build DOM without innerHTML: listing titles are third-party text and must never be parsed as markup.
export function h(tag, props, ...kids) {
  const node = document.createElement(tag);
  for (const [k, v] of Object.entries(props || {})) {
    if (v == null || v === false) continue;
    if (k === "class") node.className = v;
    else if (k === "on") for (const [ev, fn] of Object.entries(v)) node.addEventListener(ev, fn);
    else if (k === "style" && typeof v === "object") Object.assign(node.style, v);
    else node.setAttribute(k, v === true ? "" : v);
  }
  append(node, kids);
  return node;
}
function append(node, kids) {
  for (const kid of kids.flat(Infinity)) {
    if (kid == null || kid === false) continue;
    node.append(kid.nodeType ? kid : document.createTextNode(String(kid)));
  }
}

const SVGNS = "http://www.w3.org/2000/svg";
export function icon(name, cls = "") {
  const svg = document.createElementNS(SVGNS, "svg");
  svg.setAttribute("viewBox", "0 0 24 24");
  svg.setAttribute("fill", "none");
  svg.setAttribute("stroke", "currentColor");
  svg.setAttribute("stroke-width", "2");
  svg.setAttribute("stroke-linecap", "round");
  svg.setAttribute("stroke-linejoin", "round");
  svg.setAttribute("aria-hidden", "true");
  svg.setAttribute("class", "icon " + cls);
  for (const [tag, attrs] of ICONS[name] || []) {
    const el = document.createElementNS(SVGNS, tag);
    for (const [k, v] of Object.entries(attrs)) el.setAttribute(k, v);
    svg.append(el);
  }
  return svg;
}

// ---- API ----
export class ApiError extends Error {
  constructor(message, status, body) { super(message); this.status = status; this.body = body; }
}
export async function api(path, opts = {}) {
  const init = { ...opts, headers: { ...(opts.headers || {}) } };
  if (opts.json !== undefined) {
    init.method = init.method || "POST";
    init.headers["Content-Type"] = "application/json";
    init.body = JSON.stringify(opts.json);
    delete init.json;
  }
  let res;
  try {
    res = await fetch(path, init);
  } catch (e) {
    throw new ApiError("Cannot reach PokeDeals. Is it still running?", 0, null);
  }
  if (!res.ok) {
    let body = null, detail = res.statusText;
    try { body = await res.json(); detail = typeof body.detail === "string" ? body.detail : JSON.stringify(body.detail); } catch {}
    if (res.status === 401 && body && body.token_required) askForToken();
    throw new ApiError(detail || `Request failed (${res.status})`, res.status, body);
  }
  const type = res.headers.get("content-type") || "";
  return type.includes("json") ? res.json() : res.text();
}
let tokenAsked = false;
function askForToken() {
  if (tokenAsked) return;
  tokenAsked = true;
  modal({
    title: "Access token required",
    body: [h("p", {}, "This PokeDeals server asks for an access token (POKEDEALS_ACCESS_TOKEN)."),
      h("div", { class: "field", style: { marginTop: "12px" } }, h("label", { for: "tok" }, "Token"),
        h("input", { id: "tok", type: "password", autocomplete: "off" }))],
    confirm: "Continue",
    onConfirm: () => {
      const v = $("#tok").value.trim();
      document.cookie = `pd_token=${encodeURIComponent(v)}; path=/; SameSite=Strict`;
      location.reload();
    },
  });
}

export const store = {
  get(k, d) { try { const v = localStorage.getItem("pd." + k); return v == null ? d : JSON.parse(v); } catch { return d; } },
  set(k, v) { try { localStorage.setItem("pd." + k, JSON.stringify(v)); } catch {} },
};

// ---- formatting ----
export const money = (n, opts = {}) => {
  if (n == null || Number.isNaN(n)) return "—";
  const s = Math.abs(n).toLocaleString("en-US", { minimumFractionDigits: opts.whole ? 0 : 2, maximumFractionDigits: opts.whole ? 0 : 2 });
  return (n < 0 ? "−$" : opts.sign && n > 0 ? "+$" : "$") + s;
};
export const pct = (n, digits = 0) => (n == null || Number.isNaN(n) ? "—" : `${n.toFixed(digits)}%`);
export const num = (n) => (n == null ? "—" : n.toLocaleString("en-US"));
export const plural = (n, word, many) => `${num(n)} ${n === 1 ? word : many || word + "s"}`;
export function ago(iso) {
  if (!iso) return "never";
  const s = (Date.now() - new Date(iso).getTime()) / 1000;
  if (s < 0) return "in " + until(iso);
  if (s < 45) return "just now";
  if (s < 3600) return `${Math.round(s / 60)} min ago`;
  if (s < 86400) return `${Math.round(s / 3600)} h ago`;
  return `${Math.round(s / 86400)} d ago`;
}
export function until(iso) {
  const s = (new Date(iso).getTime() - Date.now()) / 1000;
  if (s < 60) return "under a minute";
  if (s < 3600) return `${Math.round(s / 60)} min`;
  return `${Math.round(s / 3600)} h`;
}
export const dateStr = (iso) => (iso ? new Date(iso).toLocaleDateString(undefined, { year: "numeric", month: "short", day: "numeric" }) : "—");
export const today = () => new Date().toISOString().slice(0, 10);
export const safeUrl = (u) => (typeof u === "string" && /^https:\/\//i.test(u) ? u : null);
export const profitClass = (n) => (n == null ? "" : n > 0 ? "pos" : n < 0 ? "neg" : "");

export const COND_NAMES = { NM: "Near Mint", LP: "Lightly Played", MP: "Moderately Played", HP: "Heavily Played", DMG: "Damaged" };
export const TIERS = {
  exceptional: { label: "Exceptional", icon: "sparkles", tip: "High profit and high ROI under your thresholds" },
  strong: { label: "Strong", icon: "trending-up", tip: "Good profit and ROI" },
  moderate: { label: "Moderate", icon: "check", tip: "Some profit after costs" },
  fair: { label: "Fair price", icon: "gauge", tip: "About break-even after selling costs" },
  overpriced: { label: "Overpriced", icon: "arrow-down-right", tip: "Would lose money after selling costs" },
  review: { label: "Needs review", icon: "triangle-alert", tip: "The price or the card match can't be trusted without a look" },
};
export function tierBadge(tier, wouldBe) {
  const t = TIERS[tier] || { label: tier, icon: "info" };
  return h("span", { class: "tier " + tier, title: wouldBe ? `Would be ${TIERS[wouldBe]?.label || wouldBe} if trusted. ${t.tip}` : t.tip },
    icon(t.icon), t.label);
}
export function condBadge(r) {
  const v = r.valuation;
  const code = v ? v.condition : r.card_condition;
  if (!code) return null;
  const assumed = v && v.flags.some((f) => f.startsWith("condition-assumed"));
  if (assumed) return h("span", { class: "badge cond unknown", title: `Condition not stated; valued as ${COND_NAMES[code]} as a placeholder` }, "Cond. ?");
  return h("span", { class: "badge cond " + code, title: COND_NAMES[code] }, code);
}
export const ebayBig = (u) => (u ? u.replace(/s-l\d+/, "s-l1600") : u);
export const ebayThumb = (u, size = 500) => (u ? u.replace(/s-l\d+/, `s-l${size}`) : u);
export const cardImage = (c, size = "high") => (c && c.image ? `${c.image}/${size}.webp` : null);
export function img(src, alt, cls = "") {
  if (!src) return h("div", { class: "noimg " + cls }, icon("image-off"));
  const el = h("img", { src, alt, loading: "lazy", decoding: "async", referrerpolicy: "no-referrer", class: cls });
  el.addEventListener("error", () => el.replaceWith(h("div", { class: "noimg " + cls }, icon("image-off"))), { once: true });
  return el;
}
export function soldUrl(c) {
  const q = `${c.name} ${c.local_id ?? c.number}${c.official_count ? "/" + c.official_count : ""}`;
  return "https://www.ebay.com/sch/i.html?_nkw=" + encodeURIComponent(q) + "&_sacat=183454&LH_Sold=1&LH_Complete=1&_sop=13";
}
export function extLink(href, text, cls = "btn sm") {
  const url = safeUrl(href);
  if (!url) return null;
  return h("a", { class: cls, href: url, target: "_blank", rel: "noopener noreferrer" }, text, icon("external-link"));
}

// ---- toasts ----
export function toast(message, { kind = "", image = null, onClick = null, ms = 6000 } = {}) {
  let box = $("#toasts");
  if (!box) { box = h("div", { id: "toasts", class: "toasts", "aria-live": "polite" }); document.body.append(box); }
  const t = h("div", { class: `toast ${kind}${onClick ? " click" : ""}`, role: "status" }, image ? img(image, "") : null,
    h("div", {}, message));
  if (onClick) t.addEventListener("click", () => { onClick(); t.remove(); });
  box.append(t);
  setTimeout(() => t.remove(), ms);
}
export function errorToast(e) { toast(e.message || String(e), { kind: "err" }); }

// ---- drawer and modal ----
let drawerClose = null;
export function drawer(build) {
  closeDrawer();
  const scrim = h("div", { class: "scrim" });
  const panel = h("aside", { class: "drawer", role: "dialog", "aria-modal": "true" });
  const close = () => { scrim.remove(); panel.remove(); document.removeEventListener("keydown", onKey); drawerClose = null; };
  const onKey = (e) => { if (e.key === "Escape") close(); };
  scrim.addEventListener("click", close);
  document.addEventListener("keydown", onKey);
  document.body.append(scrim, panel);
  drawerClose = close;
  build(panel, close);
  panel.querySelector("button, a, input")?.focus({ preventScroll: true });
  return close;
}
export function closeDrawer() { if (drawerClose) drawerClose(); }

export function modal({ title, body, confirm = "Save", cancel = "Cancel", danger = false, onConfirm, onCancel, wide = false }) {
  const scrim = h("div", { class: "scrim" });
  const errBox = h("div", { class: "error-text", role: "alert" });
  const ok = h("button", { class: "btn " + (danger ? "danger solid" : "primary"), type: "submit" }, confirm);
  let done = false;
  const close = () => {
    scrim.remove(); box.remove(); document.removeEventListener("keydown", onKey);
    if (!done && onCancel) onCancel();
  };
  const onKey = (e) => { if (e.key === "Escape") close(); };
  const form = h("form", {}, h("div", { class: "mh" }, h("h2", {}, title), h("span", { class: "spacer" }),
    h("button", { class: "icon-btn", type: "button", "aria-label": "Close", on: { click: close } }, icon("x"))),
    h("div", { class: "mb" }, body, errBox),
    h("div", { class: "mf" }, cancel ? h("button", { class: "btn ghost", type: "button", on: { click: close } }, cancel) : null, ok));
  const box = h("div", { class: "modal", role: "dialog", "aria-modal": "true", style: wide ? { width: "min(860px, calc(100vw - 24px))" } : null }, form);
  form.addEventListener("submit", async (e) => {
    e.preventDefault();
    errBox.textContent = "";
    ok.disabled = true;
    try {
      const keep = onConfirm ? await onConfirm(form) : false;
      if (keep !== true) { done = true; close(); }
    } catch (err) { errBox.textContent = err.message || String(err); }
    finally { ok.disabled = false; }
  });
  scrim.addEventListener("click", close);
  document.addEventListener("keydown", onKey);
  document.body.append(scrim, box);
  form.querySelector("input, select, textarea")?.focus();
  return close;
}
export function confirmBox(title, text, confirmText = "Confirm", danger = true) {
  return new Promise((resolve) => {
    modal({ title, body: h("p", {}, text), confirm: confirmText, danger,
      onConfirm: () => resolve(true), onCancel: () => resolve(false) });
  });
}

// ---- small building blocks ----
export function field(label, input, hint) {
  const id = input.id || "f" + Math.random().toString(36).slice(2, 8);
  input.id = id;
  return h("div", { class: "field" }, h("label", { for: id }, label), input, hint ? h("div", { class: "hint" }, hint) : null);
}
export function moneyInput(name, value, attrs = {}) {
  return h("div", { class: "input-prefix" }, h("span", {}, "$"),
    h("input", { name, type: "number", step: "0.01", min: "0", inputmode: "decimal", class: "num", value: value ?? "", ...attrs }));
}
export function select(name, options, value, attrs = {}) {
  const s = h("select", { name, ...attrs }, options.map(([v, label]) => h("option", { value: v }, label)));
  if (value != null) s.value = value;
  return s;
}
export function segmented(options, value, onChange, label) {
  const wrap = h("div", { class: "seg", role: "group", "aria-label": label });
  for (const [v, text, ic] of options) {
    const b = h("button", { type: "button", "aria-pressed": String(v === value), title: text }, ic ? icon(ic) : null, ic ? h("span", { class: "sr-only" }, text) : text);
    b.addEventListener("click", () => {
      for (const x of wrap.children) x.setAttribute("aria-pressed", "false");
      b.setAttribute("aria-pressed", "true");
      onChange(v);
    });
    wrap.append(b);
  }
  return wrap;
}
export function emptyState(ic, title, text, ...actions) {
  return h("div", { class: "empty" }, h("div", { class: "ill" }, icon(ic)), h("h3", {}, title), text ? h("p", {}, text) : null,
    actions.length ? h("div", { class: "actions", style: { justifyContent: "center" } }, actions) : null);
}
export function skeletonGrid(n = 8, height = 330) {
  return h("div", { class: "opp-grid" }, Array.from({ length: n }, () => h("div", { class: "skel", style: { height: height + "px" } })));
}
export function kpi(ic, label, value, sub, opts = {}) {
  return h("div", { class: "kpi" + (opts.accent ? " accent" : "") },
    h("div", { class: "k" }, icon(ic), label, opts.estimate ? h("span", { class: "note-est", title: "An estimate, not money in hand" }, "Est.") : null),
    h("div", { class: "v " + (opts.cls || "") }, value), sub ? h("div", { class: "s" }, sub) : null);
}
export function panel(title, ...body) {
  const opts = body.length && body[0] && body[0].__opts ? body.shift() : {};
  return h("section", { class: "panel" }, h("div", { class: "ph" }, opts.icon ? icon(opts.icon) : null, h("h2", {}, title),
    opts.sub ? h("span", { class: "sub" }, opts.sub) : null, h("span", { class: "spacer" }), opts.actions || null),
    h("div", { class: "pb" + (opts.flush ? " flush" : "") }, body));
}
export const opts = (o) => ({ __opts: true, ...o });

export function debounce(fn, ms = 250) {
  let t;
  return (...a) => { clearTimeout(t); t = setTimeout(() => fn(...a), ms); };
}
export function formData(form) {
  const out = {};
  for (const el of form.elements) {
    if (!el.name) continue;
    if (el.type === "checkbox") out[el.name] = el.checked;
    else if (el.type === "number") out[el.name] = el.value === "" ? null : Number(el.value);
    else out[el.name] = el.value;
  }
  return out;
}
export function download(path) {
  const a = h("a", { href: path, download: "" });
  document.body.append(a); a.click(); a.remove();
}

// ---- charts (SVG, no library) ----
let tipEl = null;
function tip(e, text) {
  if (!tipEl) { tipEl = h("div", { class: "chart-tip" }); document.body.append(tipEl); }
  tipEl.textContent = text;
  tipEl.style.display = "block";
  tipEl.style.left = e.clientX + 12 + "px";
  tipEl.style.top = e.clientY + 12 + "px";
}
const hideTip = () => { if (tipEl) tipEl.style.display = "none"; };
function svgEl(tag, attrs) {
  const el = document.createElementNS(SVGNS, tag);
  for (const [k, v] of Object.entries(attrs)) el.setAttribute(k, v);
  return el;
}
// series: [{name, color, values: [number]}], labels: [string]
export function chart({ labels, series, type = "bar", height = 200, format = (v) => money(v, { whole: true }), stacked = false, label }) {
  const W = 640, H = height, P = { l: 52, r: 10, t: 10, b: 26 };
  const svg = svgEl("svg", { viewBox: `0 0 ${W} ${H}`, class: "chart", role: "img", "aria-label": label || "chart",
    preserveAspectRatio: "none" });
  const totals = labels.map((_, i) => stacked ? series.reduce((s, x) => s + Math.max(0, x.values[i] || 0), 0)
    : Math.max(...series.map((x) => x.values[i] ?? 0)));
  const mins = labels.map((_, i) => Math.min(0, ...series.map((x) => x.values[i] ?? 0)));
  let max = Math.max(1, ...totals), min = Math.min(0, ...mins);
  if (type === "line") {
    const all = series.flatMap((x) => x.values.filter((v) => v != null));
    if (all.length) { max = Math.max(...all); min = Math.min(...all); const pad = (max - min) * 0.1 || max * 0.1 || 1; max += pad; min = Math.max(0, min - pad); }
  }
  const y = (v) => P.t + (H - P.t - P.b) * (1 - (v - min) / (max - min || 1));
  for (let i = 0; i <= 3; i++) {
    const v = min + (max - min) * (i / 3), yy = y(v);
    svg.append(svgEl("line", { x1: P.l, x2: W - P.r, y1: yy, y2: yy, class: "grid-line" }));
    const t = svgEl("text", { x: P.l - 6, y: yy + 3, "text-anchor": "end" }); t.textContent = format(v); svg.append(t);
  }
  const n = labels.length, slot = (W - P.l - P.r) / Math.max(1, n);
  const every = Math.ceil(n / 8);
  labels.forEach((lab, i) => {
    if (i % every) return;
    const t = svgEl("text", { x: P.l + slot * i + slot / 2, y: H - 8, "text-anchor": "middle" }); t.textContent = lab; svg.append(t);
  });
  if (type === "bar") {
    const bw = Math.max(2, (slot * 0.7) / (stacked ? 1 : series.length));
    labels.forEach((lab, i) => {
      let base = 0;
      series.forEach((s, k) => {
        const v = s.values[i] || 0;
        const x = P.l + slot * i + slot * 0.15 + (stacked ? 0 : k * bw);
        const y0 = stacked ? y(base + Math.max(0, v)) : y(Math.max(0, v));
        const y1 = stacked ? y(base) : y(Math.min(0, v));
        const r = svgEl("rect", { x, y: Math.min(y0, y1), width: bw, height: Math.max(1, Math.abs(y1 - y0)), fill: s.color, rx: 2 });
        r.addEventListener("mousemove", (e) => tip(e, `${lab} · ${s.name}: ${format(v)}`));
        r.addEventListener("mouseleave", hideTip);
        svg.append(r);
        if (stacked) base += Math.max(0, v);
      });
    });
  } else {
    series.forEach((s) => {
      const pts = s.values.map((v, i) => (v == null ? null : [P.l + slot * i + slot / 2, y(v)])).filter(Boolean);
      if (!pts.length) return;
      svg.append(svgEl("polyline", { points: pts.map((p) => p.join(",")).join(" "), fill: "none", stroke: s.color, "stroke-width": 2 }));
      s.values.forEach((v, i) => {
        if (v == null) return;
        const c = svgEl("circle", { cx: P.l + slot * i + slot / 2, cy: y(v), r: 3.5, fill: s.color });
        c.addEventListener("mousemove", (e) => tip(e, `${labels[i]} · ${s.name}: ${format(v)}`));
        c.addEventListener("mouseleave", hideTip);
        svg.append(c);
      });
    });
  }
  const legend = series.length > 1 ? h("div", { class: "legend" }, series.map((s) => h("span", {}, h("i", { style: { background: s.color } }), s.name))) : null;
  return h("div", {}, svg, legend);
}
export const COLORS = { accent: "#8B5CF6", pos: "#22C55E", neg: "#EF4444", gold: "#F59E0B", info: "#60A5FA", muted: "#7C8499" };

// The PokeDeals mark: a tilted trading card with a lightning bolt, and a green "%" badge for the deal.
export function logo(size = 34) {
  const id = "lg" + Math.random().toString(36).slice(2, 7);
  const svg = svgEl("svg", { viewBox: "0 0 56 56", width: size, height: size, class: "logo", "aria-hidden": "true" });
  const defs = svgEl("defs", {});
  const card = svgEl("linearGradient", { id: id + "c", x1: 0, y1: 0, x2: 1, y2: 1 });
  card.append(svgEl("stop", { offset: "0", "stop-color": "#F472B6" }), svgEl("stop", { offset: "1", "stop-color": "#7C3AED" }));
  const bolt = svgEl("linearGradient", { id: id + "b", x1: 0, y1: 0, x2: 0, y2: 1 });
  bolt.append(svgEl("stop", { offset: "0", "stop-color": "#FDE68A" }), svgEl("stop", { offset: "1", "stop-color": "#F59E0B" }));
  defs.append(card, bolt);
  const g = svgEl("g", { transform: "rotate(-9 28 28)" });
  g.append(svgEl("rect", { x: 10, y: 4, width: 32, height: 44, rx: 6, fill: `url(#${id}c)` }),
    svgEl("rect", { x: 14, y: 9, width: 24, height: 20, rx: 3, fill: "#fff", opacity: ".93" }),
    svgEl("path", { d: "M29 11 20 23h6l-3 9 10-13h-6z", fill: `url(#${id}b)`, stroke: "#D97706", "stroke-width": ".8", "stroke-linejoin": "round" }),
    svgEl("rect", { x: 14, y: 33, width: 14, height: 3, rx: 1.5, fill: "#fff", opacity: ".85" }),
    svgEl("rect", { x: 14, y: 39, width: 20, height: 3, rx: 1.5, fill: "#fff", opacity: ".55" }));
  const badge = svgEl("circle", { cx: 42, cy: 41, r: 11, fill: "#22C55E", stroke: "#0B0D14", "stroke-width": 2.5 });
  const pct = svgEl("text", { x: 42, y: 46, "text-anchor": "middle", "font-size": 14, "font-weight": 800, fill: "#fff", "font-family": "Inter, system-ui, sans-serif" });
  pct.textContent = "%";
  svg.append(defs, g, badge, pct);
  return svg;
}
