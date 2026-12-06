// Live Opportunities: the sourcing terminal.
import {
  TIERS, ago, api, debounce, emptyState, field, h, icon, modal, money, segmented, select, skeletonGrid, store, toast, until,
} from "../core.js";
import { oppCard, oppRow, oppTable } from "../opp.js";
import { go, isLive, state } from "../state.js";

const TIER_ORDER = ["exceptional", "strong", "moderate", "fair", "overpriced", "review"];
const DEFAULTS = {
  q: "", tiers: ["exceptional", "strong", "moderate"], min_profit: null, min_roi: null, max_cost: null, conditions: [],
  sort: null, set: "", number: "", rarity: "", variant: "", min_confidence: null, valuation: "any", format: "any",
  max_age_hours: null, max_shipping: null, risk: "any", intl: false, watchlist: false, confirmed: false, dismissed: false,
};
const LABELS = {
  q: "Search", min_profit: "Min profit $", min_roi: "Min ROI %", max_cost: "Max cost $", conditions: "Condition", set: "Set",
  number: "Card #", rarity: "Rarity", variant: "Variant", min_confidence: "Min match", valuation: "Valuation", format: "Format",
  max_age_hours: "Max age h", max_shipping: "Max shipping $", risk: "Risk", intl: "International", watchlist: "Watchlist only",
  confirmed: "Seller-stated condition", dismissed: "Show dismissed",
};
const SORTS = [["score", "Best score"], ["profit", "Highest net profit"], ["roi", "Highest ROI"], ["margin", "Highest margin"],
  ["discount", "Largest market discount"], ["newest", "Newest listings"], ["cost", "Lowest acquisition cost"],
  ["confidence", "Highest match confidence"], ["ending", "Auctions ending soon"]];

export function filtersToQuery(f, extra = {}) {
  const p = new URLSearchParams();
  p.set("tiers", f.tiers.join(","));
  for (const [k, v] of Object.entries(f)) {
    if (k === "tiers" || v == null || v === "" || v === false || v === "any" || (Array.isArray(v) && !v.length)) continue;
    p.set(k, Array.isArray(v) ? v.join(",") : String(v));
  }
  for (const [k, v] of Object.entries(extra)) p.set(k, String(v));
  return p;
}

export async function render(root, { params }) {
  let f = { ...DEFAULTS, ...store.get("oppFilters", {}) };
  if (!f.sort) f.sort = state.prefs?.default_sort || "score";
  const fromPreset = params.get("preset");
  let view = store.get("oppView", state.prefs?.default_view || "grid");
  let showAdv = store.get("oppAdv", false);
  let rows = [], total = 0, offset = 0, loading = false, seq = 0;
  const seen = new Set();
  let baseline = false;
  const LIMIT = 60;

  const statusLine = h("div", { class: "row sub" });
  const results = h("div", {});
  const more = h("div", { style: { textAlign: "center", marginTop: "16px" } });
  const chips = h("div", { class: "chips-row" });
  const activeRow = h("div", { class: "chips-row" });
  const countLine = h("span", { class: "sub" });
  const presetSel = h("select", { "aria-label": "Saved filter presets", style: { width: "190px" } });

  const save = () => store.set("oppFilters", f);
  const syncs = [];                       // put the inputs back in step with `f` after a preset or reset
  const reload = debounce(() => load(true), 250);
  const set = (k, v) => { f[k] = v; save(); reload(); drawActive(); };

  // ---- primary filters ----
  const numInput = (k, ph, step = "1") => {
    const el = h("input", { type: "number", class: "num", step, placeholder: ph, value: f[k] ?? "", "aria-label": LABELS[k] });
    el.addEventListener("input", () => set(k, el.value === "" ? null : Number(el.value)));
    syncs.push(() => { el.value = f[k] ?? ""; });
    return el;
  };
  const q = h("input", { type: "search", placeholder: "Card, set or title…", value: f.q, "aria-label": "Search opportunities" });
  q.addEventListener("input", () => set("q", q.value.trim()));
  syncs.push(() => { q.value = f.q || ""; });
  const cond = select("cond", [["", "Any condition"], ["NM", "Near Mint"], ["LP", "Lightly Played"], ["MP", "Moderately Played"], ["HP", "Heavily Played"], ["DMG", "Damaged"]], f.conditions[0] || "");
  cond.addEventListener("change", () => set("conditions", cond.value ? [cond.value] : []));
  syncs.push(() => { cond.value = f.conditions[0] || ""; });
  const graded = select("graded", [["raw", "Raw cards"], ["graded", "Graded (needs a graded price source)"]], "raw");
  graded.querySelector('option[value="graded"]').disabled = true;
  graded.title = "Graded cards need a graded price source; see Documentation → Data sources.";
  const sortSel = select("sort", SORTS, f.sort);
  sortSel.addEventListener("change", () => set("sort", sortSel.value));
  syncs.push(() => { sortSel.value = f.sort; });
  const filters = h("div", { class: "filters" },
    h("div", { class: "field grow" }, h("label", {}, "Search"), q),
    h("div", { class: "field" }, h("label", {}, "Min profit ($)"), numInput("min_profit", "any", "1")),
    h("div", { class: "field" }, h("label", {}, "Min ROI (%)"), numInput("min_roi", "any")),
    h("div", { class: "field" }, h("label", {}, "Max cost ($)"), numInput("max_cost", "any", "1")),
    h("div", { class: "field", style: { width: "160px" } }, h("label", {}, "Condition"), cond),
    h("div", { class: "field", style: { width: "150px" } }, h("label", {}, "Raw or graded"), graded),
    h("div", { class: "field", style: { width: "200px" } }, h("label", {}, "Sort"), sortSel));

  // ---- advanced ----
  const txt = (k, ph) => {
    const el = h("input", { type: "text", placeholder: ph, value: f[k] || "" });
    el.addEventListener("input", () => set(k, el.value.trim()));
    syncs.push(() => { el.value = f[k] || ""; });
    return el;
  };
  const sel = (k, opts) => {
    const el = select(k, opts, f[k]);
    el.addEventListener("change", () => set(k, el.value));
    syncs.push(() => { el.value = f[k]; });
    return el;
  };
  const chk = (k, label) => {
    const el = h("input", { type: "checkbox" });
    el.checked = !!f[k];
    el.addEventListener("change", () => set(k, el.checked));
    syncs.push(() => { el.checked = !!f[k]; });
    return h("label", { class: "check" }, el, label);
  };
  const conf = select("mc", [["", "Any"], ["0.8", "80%+"], ["0.9", "90%+"], ["0.95", "95%+"]], f.min_confidence == null ? "" : String(f.min_confidence));
  conf.addEventListener("change", () => set("min_confidence", conf.value ? Number(conf.value) : null));
  syncs.push(() => { conf.value = f.min_confidence == null ? "" : String(f.min_confidence); });
  const adv = h("div", { class: "adv", hidden: !showAdv },
    field("Set", txt("set", "e.g. Base Set")), field("Card number", txt("number", "e.g. 4")), field("Rarity", txt("rarity", "e.g. Rare Holo")),
    field("Variant", txt("variant", "holofoil, reverse…")), field("Match confidence", conf),
    field("Valuation", sel("valuation", [["any", "Any"], ["sales", "Based on condition sales"]])),
    field("Listing format", sel("format", [["any", "Any"], ["bin", "Buy It Now"], ["auction", "Auction"]])),
    field("Listing age (max hours)", numInput("max_age_hours", "any")), field("Shipping (max $)", numInput("max_shipping", "any", "0.5")),
    field("Risk flags", sel("risk", [["any", "Any"], ["low", "Only minor flags"], ["none", "No flags at all"]])),
    field("Language", h("select", { disabled: true, title: "Only English cards are scanned: TCGplayer prices are for English cards." }, h("option", {}, "English"))),
    h("div", { class: "field" }, h("label", {}, "Options"), h("div", { class: "stack", style: { gap: "4px" } },
      chk("intl", "International sellers"), chk("watchlist", "Watchlist cards only"), chk("confirmed", "Seller-stated condition"), chk("dismissed", "Show dismissed"))));
  const advBtn = h("button", { class: "btn sm", type: "button", "aria-expanded": String(showAdv) }, icon("sliders-horizontal"), "Advanced filters");
  advBtn.addEventListener("click", () => { showAdv = !showAdv; store.set("oppAdv", showAdv); adv.hidden = !showAdv; advBtn.setAttribute("aria-expanded", String(showAdv)); });
  filters.append(adv);

  const viewSeg = segmented([["grid", "Card grid", "layout-grid"], ["table", "Compact table", "table"], ["list", "Detailed list", "list"]], view,
    (v) => { view = v; store.set("oppView", v); draw(); }, "View");

  // ---- presets ----
  async function loadPresets() {
    try {
      const ps = (await api("/api/presets")).presets;
      presetSel.replaceChildren(h("option", { value: "" }, "Presets…"), ...ps.map((p) => h("option", { value: String(p.id) }, p.name)),
        h("option", { value: "__save" }, "+ Save current filters…"), h("option", { value: "__manage" }, "Manage presets"));
      presetSel.onchange = () => {
        const v = presetSel.value;
        presetSel.value = "";
        if (v === "__save") return savePreset();
        if (v === "__manage") return go("saved");
        const p = ps.find((x) => String(x.id) === v);
        if (p) applyFilters(p.filters, p.name);
      };
      if (fromPreset) { const p = ps.find((x) => String(x.id) === fromPreset); if (p) applyFilters(p.filters, p.name); }
    } catch {}
  }
  function applyFilters(pf, name) {
    f = { ...DEFAULTS, sort: f.sort, ...pf };
    save();
    toast(`Preset “${name}” applied.`, { kind: "ok", ms: 2500 });
    rebuild();
  }
  function savePreset() {
    modal({ title: "Save filters as a preset", body: field("Name", h("input", { name: "name", maxlength: "60", required: true })), confirm: "Save preset",
      onConfirm: async (form) => {
        const { tiers, ...rest } = f;
        await api("/api/presets", { json: { name: form.elements.name.value, filters: { ...Object.fromEntries(Object.entries(rest).filter(([, v]) => v != null && v !== "" && v !== false && v !== "any" && !(Array.isArray(v) && !v.length))), tiers } } });
        toast("Preset saved.", { kind: "ok" });
        loadPresets();
      } });
  }

  function drawChips(counts = {}) {
    chips.replaceChildren(...TIER_ORDER.map((t) => {
      const on = f.tiers.includes(t);
      const b = h("button", { class: "chip t-" + t, type: "button", "aria-pressed": String(on), title: TIERS[t].tip },
        icon(TIERS[t].icon), TIERS[t].label, h("span", { class: "n" }, counts[t] ?? ""));
      b.addEventListener("click", () => {
        f.tiers = on ? f.tiers.filter((x) => x !== t) : [...f.tiers, t];
        save(); drawChips(counts); load(true);
      });
      return b;
    }), h("span", { class: "spacer" }), countLine);
  }
  function drawActive() {
    const items = Object.entries(f).filter(([k, v]) => k !== "tiers" && k !== "sort" && v != null && v !== "" && v !== false && v !== "any" && !(Array.isArray(v) && !v.length));
    if (!items.length) { activeRow.replaceChildren(); return; }
    activeRow.replaceChildren(...items.map(([k, v]) => h("span", { class: "chip removable" }, `${LABELS[k]}: ${Array.isArray(v) ? v.join(", ") : v === true ? "on" : v}`,
      h("button", { type: "button", "aria-label": "Remove filter " + LABELS[k], on: { click: () => { f[k] = DEFAULTS[k]; save(); rebuild(); } } }, icon("x")))),
      h("button", { class: "btn xs ghost", type: "button", on: { click: () => { f = { ...DEFAULTS, sort: f.sort, tiers: f.tiers }; save(); rebuild(); } } }, icon("rotate-ccw"), "Reset filters"));
  }

  function draw() {
    if (!rows.length) return;
    const shown = view === "table" ? oppTable(rows, () => load(true)) : view === "list"
      ? h("div", { class: "opp-list" }, rows.map((r) => oppRow(r, () => load(true))))
      : h("div", { class: "opp-grid" }, rows.map((r) => oppCard(r, () => load(true))));
    results.replaceChildren(shown);
    more.replaceChildren(rows.length < total ? h("button", { class: "btn", type: "button", on: { click: () => load(false) } }, `Load more (${total - rows.length} left)`) : "");
  }

  function emptyFor(data) {
    if (!isLive()) return emptyState("plug", "Connect eBay to see live opportunities",
      "PokeDeals needs your own free eBay developer keys to look at listings. It takes about five minutes.",
      h("a", { class: "btn primary", href: "#/integrations" }, icon("plug"), "Connect eBay"),
      h("a", { class: "btn", href: "#/explorer" }, icon("compass"), "Explore the card database"));
    const sc = data.feed || {};
    if (!sc.last_success_at && (sc.cycling || sc.job))
      return emptyState("loader-circle", "Scanning eBay for the first time", `Now: ${sc.job || "searching"}. Opportunities appear here as they are found; this usually takes a minute or two.`);
    const filtered = Object.values(data.counts || {}).reduce((a, b) => a + b, 0) > 0;
    return emptyState(filtered ? "filter" : "radar", filtered ? "Nothing matches these filters" : "No opportunities right now",
      filtered ? "Other tiers have listings: switch on more tier chips above, or loosen the filters."
        : `The scanner is running${sc.last_success_at ? " and last checked eBay " + ago(sc.last_success_at) : ""}. New listings are checked about every minute.`,
      filtered ? h("button", { class: "btn", type: "button", on: { click: () => { f = { ...DEFAULTS, sort: f.sort }; save(); rebuild(); } } }, icon("rotate-ccw"), "Reset filters") : null,
      h("a", { class: "btn", href: "#/watchlists" }, icon("star"), "Create a watchlist"),
      h("a", { class: "btn", href: "#/explorer" }, icon("compass"), "Explore cards"),
      h("button", { class: "btn primary", type: "button", on: { click: scanNow } }, icon("refresh-cw"), "Scan now"));
  }

  async function load(reset, quiet = false) {
    if (loading && !reset) return;
    const mine = ++seq;
    loading = true;
    if (reset) { offset = 0; if (!quiet && !rows.length) results.replaceChildren(skeletonGrid(8)); }
    try {
      const want = reset ? Math.max(LIMIT, quiet ? rows.length : 0) : LIMIT;
      const data = await api("/api/opportunities?" + filtersToQuery(f, { offset: reset ? 0 : rows.length, limit: Math.min(200, want) }));
      if (mine !== seq) return;
      const fresh = data.rows.filter((r) => !seen.has(r.id));
      for (const r of data.rows) seen.add(r.id);
      if (baseline && reset) announce(fresh.filter((r) => ["exceptional", "strong"].includes(r.opportunity?.tier)));
      baseline = true;
      rows = reset ? data.rows : rows.concat(data.rows);
      total = data.total;
      drawChips(data.counts);
      countLine.textContent = `${total.toLocaleString()} shown of ${data.tracked.toLocaleString()} tracked` + (data.older ? ` · ${data.older.toLocaleString()} older listings searchable` : "");
      drawStatus(data.feed);
      if (!rows.length) { results.replaceChildren(emptyFor(data)); more.replaceChildren(); }
      else draw();
    } catch (e) {
      if (mine === seq) results.replaceChildren(h("div", { class: "notice bad" }, icon("circle-x"), h("div", {}, h("b", {}, "Could not load opportunities. "), e.message)));
    } finally { loading = false; }
  }
  function announce(fresh) {
    for (const r of fresh.slice(0, 12)) r._arrive = true;
    setTimeout(() => { for (const r of fresh) delete r._arrive; }, 3000);
    for (const r of fresh.slice(0, 3)) {
      const o = r.opportunity;
      toast(h("div", {}, h("b", {}, `${o.tier === "exceptional" ? "Exceptional" : "Strong"}: ${r.card ? r.card.name : r.title}`),
        h("div", { class: "sub" }, `${money(o.acquisition.total)} · est. profit ${money(o.net_profit, { sign: true })}`)),
        { kind: "gold", image: r.image, onClick: () => import("../opp.js").then((m) => m.openOpportunity(r)) });
      if (document.hidden && store.get("desktopNotify", false) && "Notification" in window && Notification.permission === "granted") {
        try { new Notification(`${r.card ? r.card.name : "New opportunity"}: est. profit ${money(o.net_profit, { sign: true })}`, { body: `${money(o.acquisition.total)} delivered · ${r.title}`, icon: r.image || undefined, tag: r.id }); } catch {}
      }
    }
  }
  function drawStatus(sc) {
    if (!sc) { statusLine.replaceChildren(icon("plug"), "eBay not connected"); return; }
    const parts = [];
    parts.push(h("span", { class: "dot " + (sc.paused ? "warn" : sc.cycling || sc.job ? "busy" : sc.last_success_at ? "ok" : "busy") }));
    parts.push(sc.paused ? "Scanner paused" : sc.job ? "Now: " + sc.job : sc.last_success_at ? "Watching eBay" : "Waiting for the first scan");
    if (sc.last_success_at) parts.push(" · last refresh " + ago(sc.last_success_at));
    if (sc.next_cycle_at) parts.push(" · next full scan in " + until(sc.next_cycle_at));
    statusLine.replaceChildren(...parts);
  }
  async function scanNow() {
    try { await api("/api/scanner/scan", { method: "POST" }); toast("Scan started.", { kind: "ok" }); window.dispatchEvent(new Event("pd:scanner")); }
    catch (e) { toast(e.message, { kind: "err" }); }
  }

  function rebuild() {
    for (const fn of syncs) fn();
    drawActive();
    drawChips();
    load(true);
  }

  root.append(
    h("div", { class: "page-head" },
      h("div", { class: "titles" }, h("h1", {}, "Live Opportunities"),
        h("p", {}, "Potentially profitable Pokémon card listings, valued against market prices and your selling costs."), h("div", { style: { marginTop: "8px" } }, statusLine)),
      h("div", { class: "actions" }, presetSel)),
    filters,
    h("div", { class: "row", style: { marginTop: "12px" } }, advBtn, h("span", { class: "spacer" }), viewSeg),
    chips, activeRow, results, more);
  drawChips();
  drawActive();
  loadPresets();
  await load(true);
  const timer = setInterval(() => { if (!document.hidden || store.get("desktopNotify", false)) load(true, true); }, 25000);
  return () => clearInterval(timer);
}
