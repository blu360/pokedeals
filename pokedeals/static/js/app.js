// The application shell: sidebar, top bar, global search, alerts, router and the first-run screen.
import { $, ago, api, debounce, h, icon, logo, store, toast, closeDrawer, cardImage, money } from "./core.js";
import { state, loadPrefs, loadStatus, go, applyAppearance } from "./state.js";

const NAV = [
  ["Overview", [
    ["dashboard", "Dashboard", "layout-dashboard"],
    ["opportunities", "Live Opportunities", "radar"],
    ["explorer", "Market Explorer", "compass"],
    ["trending", "Trending Cards", "trending-up"],
  ]],
  ["Sourcing", [
    ["watchlists", "Watchlists", "star"],
    ["saved", "Saved Searches", "bookmark"],
    ["history", "Deal History", "history"],
    ["alerts", "Alerts", "bell"],
  ]],
  ["Business", [
    ["inventory", "Inventory", "package"],
    ["calc/profit", "Profit Calculator", "calculator"],
    ["calc/grading", "Grading Calculator", "award"],
    ["sales", "Sales & Analytics", "chart-column"],
    ["calc/lot", "Bulk Lot Analyzer", "layers"],
  ]],
  ["System", [
    ["integrations", "Integrations", "plug"],
    ["scanner", "Scanner Status", "activity"],
    ["settings", "Settings", "settings"],
    ["docs", "Documentation", "book-open"],
  ]],
];

const ROUTES = {
  dashboard: () => import("./views/dashboard.js"),
  opportunities: () => import("./views/opportunities.js"),
  explorer: () => import("./views/explorer.js"),
  card: () => import("./views/explorer.js"),
  sets: () => import("./views/sets.js"),
  trending: () => import("./views/trending.js"),
  watchlists: () => import("./views/watchlists.js"),
  saved: () => import("./views/saved.js"),
  history: () => import("./views/history.js"),
  alerts: () => import("./views/alerts.js"),
  inventory: () => import("./views/inventory.js"),
  calc: () => import("./views/calculators.js"),
  sales: () => import("./views/sales.js"),
  integrations: () => import("./views/integrations.js"),
  scanner: () => import("./views/scanner.js"),
  settings: () => import("./views/settings.js"),
  docs: () => import("./views/docs.js"),
  welcome: () => import("./views/onboarding.js"),
};

// ---- sidebar ----
function buildSidebar() {
  const side = $("#sidebar");
  const collapse = h("button", { class: "nav-item", type: "button", title: "Collapse the sidebar" },
    icon(store.get("navCollapsed", false) ? "panel-left-open" : "panel-left-close"), h("span", {}, "Collapse"));
  collapse.addEventListener("click", () => {
    store.set("navCollapsed", !store.get("navCollapsed", false));
    applyAppearance();
    buildSidebar();
  });
  side.replaceChildren(
    h("a", { class: "brand", href: "#/dashboard", "aria-label": "PokeDeals home" }, logo(34),
      h("div", { class: "txt" }, h("div", { class: "name" }, "PokeDeals"), h("div", { class: "tag" }, "Source smarter. Resell for more."))),
    ...NAV.map(([group, items]) => h("div", { class: "nav-group" + (store.get("navClosed", []).includes(group) ? " closed" : "") },
      h("button", { class: "label", type: "button", "aria-expanded": String(!store.get("navClosed", []).includes(group)), on: { click: (e) => {
        const closed = new Set(store.get("navClosed", []));
        closed.has(group) ? closed.delete(group) : closed.add(group);
        store.set("navClosed", [...closed]);
        const g = e.currentTarget.parentElement;
        g.classList.toggle("closed");
        e.currentTarget.setAttribute("aria-expanded", String(!closed.has(group)));
      } } }, group, icon("chevron-down")),
      items.map(([path, label, ic]) => h("a", { class: "nav-item", href: "#/" + path, "data-path": path, title: label },
        icon(ic), h("span", {}, label), path === "alerts" ? h("span", { class: "count", id: "navAlerts", hidden: true }) : null,
        path === "opportunities" ? h("span", { class: "count", id: "navOpps", hidden: true }) : null)))),
    h("div", { class: "side-foot" }, collapse));
  markActive();
}
function markActive() {
  const path = currentPath();
  for (const a of document.querySelectorAll(".nav-item[data-path]")) {
    const p = a.dataset.path;
    const on = path === p || (p !== "dashboard" && path.startsWith(p + "/")) ||
      (p === "explorer" && (path.startsWith("card/") || path.startsWith("sets")));
    a.setAttribute("aria-current", on ? "page" : "false");
  }
}

// ---- top bar ----
function buildTopbar() {
  const bar = $("#topbar");
  const input = h("input", { type: "search", placeholder: "Search cards, sets or numbers like 4/102", "aria-label": "Search the card catalogue",
    autocomplete: "off", role: "combobox", "aria-expanded": "false", "aria-controls": "suggest" });
  const box = h("div", { class: "suggest", id: "suggest", role: "listbox", hidden: true });
  let options = [], active = -1;
  const pick = (i) => { const o = options[i]; if (o) { box.hidden = true; input.value = ""; o.go(); } };
  const draw = (r, text) => {
    options = [];
    const kids = [];
    if (r.cards.length) {
      kids.push(h("div", { class: "grp" }, "Cards"));
      for (const c of r.cards) {
        const i = options.length;
        options.push({ go: () => go("card/" + c.id) });
        kids.push(h("div", { class: "opt", role: "option", id: "sg" + i, on: { mousedown: (e) => { e.preventDefault(); pick(i); } } },
          c.thumb ? h("img", { src: c.thumb, alt: "", loading: "lazy", referrerpolicy: "no-referrer" }) : h("div", { class: "noimg", style: { width: "28px", height: "39px", minHeight: 0 } }),
          h("div", {}, h("div", {}, c.name, " ", h("span", { class: "sub" }, "#" + c.local_id)), h("div", { class: "sub" }, c.set_name)),
          h("span", { class: "spacer" }), h("span", { class: "num sub" }, money(c.market_price))));
      }
    }
    if (r.sets.length) {
      kids.push(h("div", { class: "grp" }, "Sets"));
      for (const s of r.sets) {
        const i = options.length;
        options.push({ go: () => go("sets/" + s.id) });
        kids.push(h("div", { class: "opt", role: "option", id: "sg" + i, on: { mousedown: (e) => { e.preventDefault(); pick(i); } } },
          icon("layers"), h("div", {}, s.name), h("span", { class: "spacer" }), h("span", { class: "sub" }, (s.release_date || "").slice(0, 4))));
      }
    }
    const i = options.length;
    options.push({ go: () => go("explorer?q=" + encodeURIComponent(text)) });
    kids.push(h("div", { class: "opt", role: "option", id: "sg" + i, on: { mousedown: (e) => { e.preventDefault(); pick(i); } } },
      icon("search"), `Search the explorer for “${text}”`));
    box.replaceChildren(...kids);
    active = -1;
    box.hidden = false;
    input.setAttribute("aria-expanded", "true");
  };
  const lookup = debounce(async () => {
    const text = input.value.trim();
    if (text.length < 2) { box.hidden = true; input.setAttribute("aria-expanded", "false"); return; }
    try { draw(await api("/api/suggest?q=" + encodeURIComponent(text)), text); } catch {}
  }, 180);
  input.addEventListener("input", lookup);
  input.addEventListener("blur", () => setTimeout(() => { box.hidden = true; input.setAttribute("aria-expanded", "false"); }, 120));
  input.addEventListener("keydown", (e) => {
    if (e.key === "ArrowDown" || e.key === "ArrowUp") {
      e.preventDefault();
      if (!options.length) return;
      active = (active + (e.key === "ArrowDown" ? 1 : -1) + options.length) % options.length;
      for (const el of box.querySelectorAll(".opt")) el.setAttribute("aria-selected", String(el.id === "sg" + active));
      input.setAttribute("aria-activedescendant", "sg" + active);
    } else if (e.key === "Enter") {
      e.preventDefault();
      if (active >= 0) pick(active);
      else if (input.value.trim()) { box.hidden = true; go("explorer?q=" + encodeURIComponent(input.value.trim())); input.value = ""; }
    } else if (e.key === "Escape") { box.hidden = true; input.blur(); }
  });

  const bell = h("button", { class: "icon-btn", type: "button", "aria-label": "Alerts", title: "Alerts" }, icon("bell"),
    h("span", { class: "badge-dot", id: "bellCount", hidden: true }));
  const bellWrap = h("div", { style: { position: "relative" } }, bell);
  bell.addEventListener("click", () => toggleAlerts(bellWrap));
  const menu = h("button", { class: "icon-btn menu-btn", type: "button", "aria-label": "Open navigation" }, icon("menu"));
  menu.addEventListener("click", () => {
    const html = document.documentElement;
    html.dataset.navOpen = html.dataset.navOpen === "1" ? "0" : "1";
  });
  bar.replaceChildren(menu,
    h("div", { class: "gsearch" }, icon("search"), input, h("kbd", {}, "/"), box),
    h("div", { class: "top-right" },
      h("button", { class: "status-pill", id: "scanPill", type: "button", title: "Scanner status", on: { click: () => go("scanner") } },
        h("span", { class: "dot" }), h("span", {}, "Connecting…")),
      h("span", { class: "sub last-scan", id: "lastScan" }),
      bellWrap,
      h("a", { class: "icon-btn", href: "#/settings", "aria-label": "Settings", title: "Settings" }, icon("settings"))));
  document.addEventListener("keydown", (e) => {
    if (e.key === "/" && !/INPUT|TEXTAREA|SELECT/.test(document.activeElement.tagName)) { e.preventDefault(); input.focus(); }
  });
}

async function toggleAlerts(wrap) {
  const open = wrap.querySelector(".popover");
  if (open) { open.remove(); return; }
  const pop = h("div", { class: "popover", role: "dialog", "aria-label": "Recent alerts" },
    h("div", { class: "head" }, h("h3", {}, "Alerts"), h("span", { class: "spacer" }),
      h("a", { class: "btn xs ghost", href: "#/alerts" }, "All alerts and settings")),
    h("div", { class: "item sub" }, "Loading…"));
  wrap.append(pop);
  const away = (e) => { if (!wrap.contains(e.target)) { pop.remove(); document.removeEventListener("mousedown", away); } };
  document.addEventListener("mousedown", away);
  try {
    const r = await api("/api/alerts");
    pop.replaceChildren(pop.firstChild, ...(r.alerts.length ? r.alerts.slice(0, 12).map((a) =>
      h("div", { class: "item" }, h("div", { class: "row" }, a.priority === "high" ? h("span", { class: "badge risk" }, "High") : null,
        h("b", {}, a.title.length > 90 ? a.title.slice(0, 90) + "…" : a.title)),
        h("div", { class: "sub" }, ago(a.at), a.results ? " · sent to " + Object.keys(a.results).join(", ") : " · in-app only")))
      : [h("div", { class: "item sub" }, "No alerts yet. When a listing reaches your alert level or matches a watchlist rule, it shows up here.")]));
    if (r.unread) { await api("/api/alerts/read", { method: "POST" }); setBadge(0); }
  } catch (e) { pop.lastChild.textContent = e.message; }
}
function setBadge(n) {
  const b = $("#bellCount"), nav = $("#navAlerts");
  if (b) { b.hidden = !n; b.textContent = n > 99 ? "99+" : n; }
  if (nav) { nav.hidden = !n; nav.textContent = n; }
}

const STATE_TEXT = {
  scanning: ["busy", "Scanning"], idle: ["ok", "Live"], paused: ["warn", "Paused"], "rate-limited": ["warn", "Slowed by eBay"],
  failing: ["bad", "Scanner failing"], stopped: ["bad", "Stopped"], disconnected: ["warn", "eBay not connected"],
  "setting-up": ["busy", "Setting up"],
};
export async function refreshScanner() {
  try {
    const s = await api("/api/scanner");
    state.scanner = s;
    const [cls, text] = STATE_TEXT[s.state] || ["", s.state];
    // never "Live" without a successful scan
    const label = s.state === "idle" && !s.last_success_at ? "Waiting for first scan" : text;
    const pill = $("#scanPill");
    pill.replaceChildren(h("span", { class: "dot " + (s.state === "idle" && !s.last_success_at ? "busy" : cls) }), h("span", {}, label));
    pill.title = s.job ? "Now: " + s.job : s.error ? "Last error: " + s.error : "Scanner status";
    $("#lastScan").textContent = s.last_success_at ? "Updated " + ago(s.last_success_at) : "";
    const n = $("#navOpps");
    if (n) { n.hidden = !s.opportunities; n.textContent = s.opportunities || ""; }
  } catch {}
  try { setBadge((await api("/api/alerts")).unread); } catch {}
}

// ---- router ----
function currentPath() { return location.hash.replace(/^#\/?/, "") || "dashboard"; }
let cleanup = null, routeSeq = 0;
async function route() {
  const full = currentPath();
  const [pathPart, query] = full.split("?");
  const parts = pathPart.split("/").filter(Boolean);
  const key = parts[0] || "dashboard";
  if (key !== "welcome" && state.prefs && !state.prefs.onboarded && !store.get("onboardingDeferred", false)) {
    location.replace("#/welcome");
    return;
  }
  const loader = ROUTES[key];
  closeDrawer();
  document.documentElement.dataset.navOpen = "0";
  if (typeof cleanup === "function") { try { cleanup(); } catch {} }
  cleanup = null;
  markActive();
  const main = $("#main");
  const seq = ++routeSeq;
  if (!loader) { location.replace("#/dashboard"); return; }
  main.replaceChildren(h("div", { class: "skel", style: { height: "120px" } }));
  try {
    const mod = await loader();
    if (seq !== routeSeq) return;
    main.replaceChildren();
    cleanup = await mod.render(main, { parts, params: new URLSearchParams(query || ""), path: full });
    window.scrollTo(0, 0);
  } catch (e) {
    console.error(e);
    main.replaceChildren(h("div", { class: "notice bad" }, icon("circle-x"), h("div", {}, h("b", {}, "This page could not load. "), e.message)));
  }
}

// ---- first start: the catalogue is still downloading ----
async function waitForSetup() {
  let s;
  try { s = await api("/api/setup"); } catch { return; }
  if (s.state === "ready") return;
  const fill = h("i", { style: { width: s.percent + "%" } });
  const msg = h("div", { class: "sub" });
  const screen = h("div", { class: "setup-screen" }, h("div", { class: "setup-card" },
    h("div", { class: "brand", style: { padding: 0, marginBottom: "16px" } }, h("div", { class: "mark" }, "PD"), h("div", { class: "name" }, "Setting up PokeDeals")),
    h("p", {}, "Downloading every Pokémon card and its price. This happens once and takes a few minutes; opportunities start appearing as soon as it finishes."),
    h("div", { class: "bar", style: { height: "10px", margin: "18px 0 8px" } }, fill), msg));
  document.body.append(screen);
  for (;;) {
    fill.style.width = s.percent + "%";
    msg.textContent = s.state === "error" ? "Setup failed: " + s.error + ". Check the internet connection and restart PokeDeals." : `${s.percent}% · ${s.message}`;
    if (s.state === "error") return new Promise(() => {});
    if (s.state === "ready") break;
    await new Promise((r) => setTimeout(r, 2000));
    try { s = await api("/api/setup"); } catch {}
  }
  screen.remove();
}

async function boot() {
  buildSidebar();
  buildTopbar();
  await waitForSetup();
  try { await Promise.all([loadPrefs(), loadStatus()]); } catch (e) { toast(e.message, { kind: "err" }); }
  window.addEventListener("hashchange", route);
  await route();
  refreshScanner();
  setInterval(() => { if (!document.hidden) refreshScanner(); }, 20000);
  window.addEventListener("pd:scanner", refreshScanner);       // pages ask for a refresh after scanner actions
}
boot();
