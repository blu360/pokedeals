// Deal History: every opportunity the scanner has found, as it was when first found.
import { COLORS, api, chart, emptyState, h, icon, money, opts, panel, pct, profitClass, segmented, store } from "../core.js";
import { go } from "../state.js";

export async function render(root) {
  let days = store.get("histDays", 30);
  const body = h("div", { class: "stack" });
  root.append(h("div", { class: "page-head" }, h("div", { class: "titles" }, h("h1", {}, "Deal History"),
      h("p", {}, "Every listing first found as a Moderate-or-better opportunity, with its numbers at that moment. Useful for spotting which cards come up again and again.")),
    h("div", { class: "actions" }, segmented([[7, "7 days"], [30, "30 days"], [90, "90 days"]], days, (v) => { days = v; store.set("histDays", v); load(); }, "Period"))), body);
  async function load() {
    const r = await api(`/api/history/opportunities?days=${days}&limit=500`);
    const s = r.series;
    const plot = s.length >= 2 ? chart({ labels: s.map((x) => x.day.slice(5)), stacked: true, format: (v) => Math.round(v),
      series: [{ name: "Exceptional", color: COLORS.gold, values: s.map((x) => x.exceptional) }, { name: "Strong", color: COLORS.pos, values: s.map((x) => x.strong) },
        { name: "Moderate", color: COLORS.info, values: s.map((x) => x.moderate) }], label: "Opportunities found per day" })
      : h("p", { class: "sub" }, "The chart appears once opportunities have been found on at least two days.");
    const rows = r.rows.length ? h("div", { class: "table-wrap" }, h("table", { class: "t" },
      h("thead", {}, h("tr", {}, ["Found", "Card", "Tier", "Score", "Cost", "Resale", "Est. profit", "ROI"].map((t, i) => h("th", { class: i >= 3 ? "num" : "" }, t)))),
      h("tbody", {}, r.rows.map((x) => h("tr", { class: x.card_id ? "clickable" : "", on: { click: () => x.card_id && go("card/" + x.card_id) } },
        h("td", { class: "sub" }, new Date(x.first_seen).toLocaleString()), h("td", {}, h("div", { class: "two" }, h("div", {}, x.card_name), h("div", { class: "sub" }, x.set_name || ""))),
        h("td", {}, h("span", { class: "tier " + x.tier }, x.tier)), h("td", { class: "num" }, x.score), h("td", { class: "num" }, money(x.cost)),
        h("td", { class: "num" }, money(x.resale)), h("td", { class: "num " + profitClass(x.profit) }, money(x.profit, { sign: true })), h("td", { class: "num" }, pct(x.roi)))))))
      : emptyState("history", "No history yet", "Opportunities are recorded here as the scanner finds them.");
    body.replaceChildren(panel("Discoveries per day", opts({ icon: "chart-column" }), plot), panel(`Found in the last ${days} days`, opts({ icon: "history", flush: true, sub: `${r.rows.length} shown` }), rows));
  }
  load().catch((e) => body.replaceChildren(h("div", { class: "notice bad" }, e.message)));
}
