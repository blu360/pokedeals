// Trending Cards: only what recorded data supports, and an explanation of what it is.
import { api, dateStr, emptyState, h, icon, img, money, opts, panel, pct, plural, segmented, store } from "../core.js";
import { go } from "../state.js";

export async function render(root) {
  let days = store.get("trendDays", 7);
  const body = h("div", { class: "stack" });
  root.append(h("div", { class: "page-head" }, h("div", { class: "titles" }, h("h1", {}, "Trending Cards"),
      h("p", {}, "Cards that keep showing up as opportunities, and the biggest TCGplayer market-price moves PokeDeals has recorded. Nothing here is a prediction.")),
    h("div", { class: "actions" }, segmented([[7, "7 days"], [30, "30 days"], [90, "90 days"]], days, (v) => { days = v; store.set("trendDays", v); load(); }, "Period"))),
    body);
  async function load() {
    const r = await api("/api/market/trending?days=" + days);
    const freq = r.frequent.length ? h("table", { class: "t" }, h("thead", {}, h("tr", {}, h("th", {}, "Card"), h("th", { class: "num" }, "Times found"), h("th", { class: "num" }, "Avg. est. profit"), h("th", {}, "Last"))),
      h("tbody", {}, r.frequent.map((x) => h("tr", { class: "clickable", on: { click: () => go("card/" + x.card_id) } },
        h("td", {}, h("div", { class: "two" }, h("div", {}, x.card_name), h("div", { class: "sub" }, x.set_name))),
        h("td", { class: "num" }, x.times), h("td", { class: "num" }, money(x.avg_profit, { sign: true })), h("td", { class: "sub" }, dateStr(x.last_seen))))))
      : emptyState("radar", "Nothing recorded yet", `Cards are counted each time one is first found as a Moderate-or-better opportunity. Leave PokeDeals running and this fills in.`);
    const m = r.movers;
    const moveTable = (list, up) => list.length ? h("table", { class: "t" }, h("tbody", {}, list.map((x) => h("tr", { class: "clickable", on: { click: () => go("card/" + x.card_id) } },
      h("td", {}, img(x.image ? x.image + "/low.webp" : null, "", "thumb-sm")),
      h("td", {}, h("div", { class: "two" }, h("div", {}, x.name), h("div", { class: "sub" }, `${x.set_name} · ${x.variant.replace(/-/g, " ")}`))),
      h("td", { class: "num sub" }, `${money(x.old)} → ${money(x.new)}`),
      h("td", { class: "num " + (up ? "pos" : "neg") }, (up ? "+" : "") + pct(x.change_pct, 1)))))) : h("p", { class: "sub", style: { padding: "0 16px 16px" } }, "No moves in this period.");
    const movers = !m.available
      ? h("div", { class: "notice" }, icon("info"), h("div", {}, h("b", {}, "Price movements need history. "),
          m.span.first ? `Recording started ${dateStr(m.span.first)}; moves appear once at least two days of prices exist.`
            : "PokeDeals records TCGplayer market prices each day it updates them. Moves appear after two recorded days."))
      : h("div", { class: "grid cols-2" }, panel("Biggest increases", opts({ icon: "arrow-up-right", flush: true, sub: `cards $5+ · since ${dateStr(m.span.first)}` }), moveTable(m.up, true)),
          panel("Biggest decreases", opts({ icon: "arrow-down-right", flush: true }), moveTable(m.down, false)));
    body.replaceChildren(panel(`Most frequently found (${days} days)`, opts({ icon: "trending-up", flush: true }), freq),
      h("h2", { style: { marginTop: "8px" } }, "Market price movements"), movers,
      h("p", { class: "sub" }, `TCGplayer market prices summarise completed sales; eBay asking prices are not sales. Moves are measured between recorded days only (${plural(m.span.days || 0, "day")} recorded).`));
  }
  load().catch((e) => body.replaceChildren(h("div", { class: "notice bad" }, e.message)));
}
