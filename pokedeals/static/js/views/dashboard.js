// Dashboard: market overview, the best current opportunities, activity and the business at a glance.
import { COLORS, ago, api, chart, emptyState, h, icon, kpi, money, num, opts, panel, pct, plural, profitClass, skeletonGrid, toast } from "../core.js";
import { oppCard } from "../opp.js";
import { portfolioPanel } from "../portfolio.js";
import { go, isLive, state } from "../state.js";

const SCAN_TEXT = { scanning: "Scanning", idle: "Healthy", paused: "Paused", "rate-limited": "Slowed by eBay", failing: "Failing",
  stopped: "Stopped", disconnected: "Not connected", "setting-up": "Setting up" };

export async function render(root) {
  const body = h("div", { class: "stack" }, skeletonGrid(4, 120));
  root.append(
    h("div", { class: "page-head" },
      h("div", { class: "titles" }, h("h1", {}, "Market Overview"),
        h("p", {}, "Monitor the market, discover profitable opportunities, and track your Pokémon card inventory.")),
      h("div", { class: "actions" },
        h("button", { class: "btn primary", type: "button", on: { click: scan } }, icon("refresh-cw"), "Scan Market"),
        h("a", { class: "btn", href: "#/watchlists" }, icon("star"), "Create Watchlist"),
        h("a", { class: "btn", href: "#/inventory?add=1" }, icon("plus"), "Add Inventory"))),
    body);

  async function scan() {
    try { await api("/api/scanner/scan", { method: "POST" }); toast("Scan started.", { kind: "ok" }); window.dispatchEvent(new Event("pd:scanner")); }
    catch (e) { toast(e.message, { kind: "err" }); }
  }

  async function load() {
    let d;
    try { d = await api("/api/dashboard"); } catch (e) {
      body.replaceChildren(h("div", { class: "notice bad" }, icon("circle-x"), e.message)); return;
    }
    const k = d.kpis, sc = d.scanner;
    const scanTone = { idle: "pos", scanning: "info", paused: "gold", "rate-limited": "gold", failing: "neg", stopped: "neg", disconnected: "gold" }[sc.state] || "";
    const market = h("div", { class: "kpis five" },
      kpi("radar", "Opportunities", num(k.active_opportunities), "Moderate or better, US sellers", { accent: true }),
      kpi("sparkles", "Exceptional", num(k.exceptional), "your highest tier", { cls: k.exceptional ? "gold" : "" }),
      kpi("percent", "Avg. margin", k.avg_margin == null ? "—" : pct(k.avg_margin, 1), "estimated, across opportunities", { estimate: true }),
      kpi("star", "Watchlist matches", num(k.watchlist_matches), "listings meeting your rules"),
      kpi("activity", "Scanner", SCAN_TEXT[sc.state] || sc.state, sc.last_success_at ? "last scan " + ago(sc.last_success_at) : "no successful scan yet", { cls: scanTone }));
    const business = h("div", { class: "kpis four" },
      kpi("package", "Inventory value", money(k.inventory_value, { whole: true }), k.unvalued_items ? `${k.unvalued_items} item(s) without an estimate` : `${plural(k.inventory_copies, "copy", "copies")} held`, { estimate: true }),
      kpi("wallet", "Acquisition cost", money(k.inventory_cost, { whole: true }), "what you paid for what you hold"),
      kpi("trending-up", "Unrealized gain", money(k.unrealized, { whole: true, sign: true }), "estimate, until sold", { estimate: true, cls: profitClass(k.unrealized) }),
      kpi("dollar-sign", "Realized profit", money(k.realized_profit, { sign: true }), "from recorded sales", { cls: profitClass(k.realized_profit) }));

    const featured = d.featured.length
      ? h("div", { class: "opp-grid" }, d.featured.map((r) => oppCard(r, load)))
      : !isLive() ? emptyState("plug", "Connect eBay to start finding opportunities", "Everything else works without it: the card database, calculators and inventory.",
          h("a", { class: "btn primary", href: "#/integrations" }, icon("plug"), "Connect eBay"))
        : emptyState("radar", "No active opportunities yet", sc.last_success_at ? `Last scan ${ago(sc.last_success_at)}. New listings are checked about every minute.` : "The first scan is under way.",
          h("a", { class: "btn", href: "#/opportunities" }, "Open Live Opportunities"));

    const disc = d.discoveries;
    const discChart = disc.length >= 2
      ? chart({ labels: disc.map((x) => x.day.slice(5)), stacked: true, format: (v) => Math.round(v),
          series: [{ name: "Exceptional", color: COLORS.gold, values: disc.map((x) => x.exceptional) },
                   { name: "Strong", color: COLORS.pos, values: disc.map((x) => x.strong) },
                   { name: "Moderate", color: COLORS.info, values: disc.map((x) => x.moderate) }], label: "Opportunities found per day" })
      : h("p", { class: "sub" }, "This chart fills in as PokeDeals runs: it counts opportunities on the day they are first found (at least two days of history are needed).");
    const months = d.monthly;
    const moneyChart = months.length
      ? chart({ labels: months.map((m) => m.month), series: [{ name: "Acquisition spending", color: COLORS.info, values: months.map((m) => m.acquisitions) },
          { name: "Sales revenue", color: COLORS.accent, values: months.map((m) => m.revenue) }, { name: "Realized profit", color: COLORS.pos, values: months.map((m) => m.profit) }], label: "Money by month" })
      : h("p", { class: "sub" }, "Record purchases in Inventory and sales in Sales & Analytics to see spending, revenue and profit by month here.");
    const recent = d.recent.length ? h("div", { class: "table-wrap" }, h("table", { class: "t" }, h("tbody", {}, d.recent.map((x) =>
      h("tr", { class: x.card_id ? "clickable" : "", on: { click: () => x.card_id && go("card/" + x.card_id) } },
        h("td", {}, h("div", { class: "two" }, h("div", {}, x.card_name), h("div", { class: "sub" }, x.set_name || ""))),
        h("td", {}, h("span", { class: "tier " + x.tier }, x.tier)),
        h("td", { class: "num " + profitClass(x.profit) }, money(x.profit, { sign: true })),
        h("td", { class: "sub" }, ago(x.first_seen)))))))
      : h("p", { class: "sub" }, "Opportunities are listed here the moment they are first found.");
    const freq = d.frequent.length ? h("div", { class: "table-wrap" }, h("table", { class: "t" }, h("tbody", {}, d.frequent.map((x) =>
      h("tr", { class: "clickable", on: { click: () => go("card/" + x.card_id) } },
        h("td", {}, h("div", { class: "two" }, h("div", {}, x.card_name), h("div", { class: "sub" }, x.set_name))),
        h("td", { class: "num" }, plural(x.times, "time")), h("td", { class: "num sub" }, "avg " + money(x.avg_profit, { sign: true })))))))
      : h("p", { class: "sub" }, "Cards that keep turning up as opportunities over the past week.");
    const buys = d.recent_purchases.length ? h("table", { class: "t" }, h("tbody", {}, d.recent_purchases.map((x) => h("tr", {},
      h("td", {}, x.name), h("td", { class: "sub" }, x.purchase_date || ""), h("td", { class: "num" }, money(x.cost_basis))))))
      : h("p", { class: "sub" }, "Nothing recorded yet. Use “Mark purchased” on an opportunity, or Add Inventory.");
    const sales = d.recent_sales.length ? h("table", { class: "t" }, h("tbody", {}, d.recent_sales.map((x) => h("tr", {},
      h("td", {}, x.item_name || "—"), h("td", { class: "sub" }, x.sale_date), h("td", { class: "num " + profitClass(x.realized) }, money(x.realized, { sign: true }))))))
      : h("p", { class: "sub" }, "Record sales to track realized profit.");

    body.replaceChildren(
      h("div", { class: "section-title" }, "Market intelligence"), market,
      panel("Featured opportunities", opts({ icon: "sparkles", sub: "highest scores right now; profits are estimates",
        actions: h("a", { class: "btn sm", href: "#/opportunities" }, "View all", icon("chevron-right")) }), featured),
      h("div", { class: "grid cols-3" },
        panel("Opportunity discoveries", opts({ icon: "chart-column", sub: "last 30 days" }), discChart),
        panel("Recently discovered", opts({ icon: "clock", flush: true }), recent),
        panel("Most frequently detected", opts({ icon: "trending-up", sub: "7 days", flush: true }), freq)),
      h("div", { class: "section-title" }, "Business performance"), business,
      h("div", { class: "grid side" }, portfolioPanel({ scope: state.prefs?.user_type === "collector" ? "collection" : "all", compact: true }),
        panel("Spending, revenue and profit", opts({ icon: "dollar-sign", sub: "by month" }), moneyChart)),
      h("div", { class: "grid cols-2" },
        panel("Recent purchases", opts({ icon: "shopping-cart", flush: true, actions: h("a", { class: "btn sm ghost", href: "#/inventory" }, "Inventory") }), buys),
        panel("Recent sales", opts({ icon: "dollar-sign", flush: true, actions: h("a", { class: "btn sm ghost", href: "#/sales" }, "Sales") }), sales)));
  }
  await load();
  const t = setInterval(() => { if (!document.hidden) load(); }, 45000);
  return () => clearInterval(t);
}
