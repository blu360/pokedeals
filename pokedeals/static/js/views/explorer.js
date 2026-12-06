// Market Explorer: browse the card catalogue, and each card's own page.
import {
  COLORS, COND_NAMES, ago, api, cardImage, chart, dateStr, debounce, emptyState, extLink, h, icon, img, money, opts, panel,
  plural, profitClass, segmented, select, soldUrl, store, toast, tierBadge,
} from "../core.js";
import { oppTable, watchCard } from "../opp.js";
import { go, isLive } from "../state.js";

export async function render(root, ctx) {
  if (ctx.parts[0] === "card" && ctx.parts[1]) return cardPage(root, decodeURIComponent(ctx.parts[1]));
  return explorer(root, ctx);
}

async function explorer(root, { params }) {
  let q = params.get("q") || store.get("exQ", "");
  let sort = store.get("exSort", "relevance");
  let view = store.get("exView", "grid");
  let cards = [], total = 0, seq = 0, counts = {};
  const PAGE = 48;
  const grid = h("div", {});
  const more = h("div", { style: { textAlign: "center", marginTop: "16px" } });
  const summary = h("span", { class: "sub" });
  const input = h("input", { type: "search", value: q, placeholder: "Pokémon, card name, set, or number (e.g. charizard base, pikachu 58/102)", "aria-label": "Search cards" });
  const sortSel = select("sort", [["relevance", "Best match"], ["price_desc", "Highest price"], ["price_asc", "Lowest price"]], sort);
  api("/api/opportunities-by-card").then((r) => { counts = r.counts; draw(); }).catch(() => {});

  function tile(c) {
    const watch = h("button", { class: "icon-btn watchbtn", type: "button", title: c.watched ? "On a watchlist" : "Add to a watchlist",
      "aria-label": c.watched ? "On a watchlist" : "Add to a watchlist", style: { background: "rgba(11,13,20,.7)", color: c.watched ? "var(--gold)" : "#fff" } }, icon("star"));
    watch.addEventListener("click", (e) => { e.stopPropagation(); watchCard({ ...c, set: c.set_name, number: c.local_id }); });
    const n = counts[c.id];
    return h("div", { class: "ctile", tabindex: "0", role: "button", "aria-label": `${c.name}, ${c.set_name}`,
      on: { click: () => go("card/" + c.id), keydown: (e) => { if (e.key === "Enter") go("card/" + c.id); } } },
      h("div", { class: "art" }, img(c.thumb, c.name)), watch,
      n ? h("span", { class: "tier strong oppcount", title: "Current opportunities for this card" }, icon("radar"), n) : null,
      h("div", { class: "info" }, h("div", { class: "nm" }, c.name), h("div", { class: "st" }, `${c.set_name} · #${c.local_id}`),
        h("div", { class: "pr" }, h("span", {}, money(c.market_price)), c.rarity ? h("span", { class: "badge" }, c.rarity) : null)));
  }
  function draw() {
    if (!cards.length) return;
    grid.replaceChildren(view === "grid" ? h("div", { class: "card-grid" }, cards.map(tile))
      : h("div", { class: "table-wrap panel" }, h("table", { class: "t" },
          h("thead", {}, h("tr", {}, ["", "Card", "Set", "#", "Rarity", "Market", "Reverse", "1st Ed.", "Opps"].map((t, i) => h("th", { class: i >= 5 ? "num" : "" }, t)))),
          h("tbody", {}, cards.map((c) => h("tr", { class: "clickable", on: { click: () => go("card/" + c.id) } },
            h("td", {}, img(c.thumb, "", "thumb-sm")), h("td", {}, c.watched ? h("span", { class: "gold" }, icon("star"), " ") : null, c.name),
            h("td", { class: "sub" }, c.set_name), h("td", {}, c.local_id), h("td", { class: "sub" }, c.rarity || "—"),
            h("td", { class: "num" }, money(c.market_price)), h("td", { class: "num" }, money(c.reverse_price)),
            h("td", { class: "num" }, money(c.stamped_price)), h("td", { class: "num" }, counts[c.id] || "")))))));
    more.replaceChildren(cards.length < total ? h("button", { class: "btn", type: "button", on: { click: () => load(false) } }, `Load more (${(total - cards.length).toLocaleString()} left)`) : "");
  }
  async function load(reset) {
    const mine = ++seq;
    if (reset) { grid.replaceChildren(h("div", { class: "card-grid" }, Array.from({ length: 12 }, () => h("div", { class: "skel", style: { height: "300px" } })))); }
    try {
      const r = await api(`/api/cards?limit=${PAGE}&offset=${reset ? 0 : cards.length}&sort=${sort}&q=` + encodeURIComponent(q));
      if (mine !== seq) return;
      cards = reset ? r.cards : cards.concat(r.cards);
      total = r.total;
      summary.textContent = q ? `${total.toLocaleString()} cards match “${q}”` : `${total.toLocaleString()} cards in the catalogue`;
      if (!cards.length) { grid.replaceChildren(emptyState("search", "No cards match", "Try fewer words, or a number like 4/102.")); more.replaceChildren(); }
      else draw();
    } catch (e) { grid.replaceChildren(h("div", { class: "notice bad" }, icon("circle-x"), e.message)); }
  }
  input.addEventListener("input", debounce(() => { q = input.value.trim(); store.set("exQ", q); load(true); }, 220));
  sortSel.addEventListener("change", () => { sort = sortSel.value; store.set("exSort", sort); load(true); });
  root.append(
    h("div", { class: "page-head" }, h("div", { class: "titles" }, h("h1", {}, "Market Explorer"),
      h("p", {}, "Every English Pokémon card with its TCGplayer market price. Open a card for prices by condition, history and live listings.")),
      h("div", { class: "actions" }, h("a", { class: "btn", href: "#/sets" }, icon("layers"), "Browse sets"))),
    h("div", { class: "filters" }, h("div", { class: "field grow" }, h("label", {}, "Search"), input),
      h("div", { class: "field", style: { width: "170px" } }, h("label", {}, "Sort"), sortSel)),
    h("div", { class: "row", style: { margin: "12px 0" } }, summary, h("span", { class: "spacer" }),
      segmented([["grid", "Image grid", "layout-grid"], ["table", "Compact list", "table"]], view, (v) => { view = v; store.set("exView", v); draw(); }, "View")),
    grid, more);
  load(true);
}

// ---- card page ----
async function cardPage(root, id) {
  root.append(h("div", { class: "skel", style: { height: "420px" } }));
  let data, cond, hist;
  try {
    [data, cond, hist] = await Promise.all([api("/api/cards/" + encodeURIComponent(id)),
      api(`/api/cards/${encodeURIComponent(id)}/conditions`).catch(() => ({ available: false, variants: [] })),
      api(`/api/cards/${encodeURIComponent(id)}/history`).catch(() => null)]);
  } catch (e) {
    root.replaceChildren(emptyState("search", "Card not found", e.message, h("a", { class: "btn", href: "#/explorer" }, "Back to the explorer")));
    return;
  }
  const c = data.card, prices = data.prices;
  const tcg = prices.find((p) => p.product_id);
  const tcgUrl = tcg ? `https://www.tcgplayer.com/product/${tcg.product_id}?Language=English` : null;
  const variantName = (v) => v.replace(/-/g, " ").replace(/\b\w/g, (m) => m.toUpperCase());

  const priceRows = prices.length ? h("table", { class: "t" }, h("thead", {}, h("tr", {}, h("th", {}, "Print"), h("th", { class: "num" }, "Market"),
    h("th", { class: "num" }, "Low"), h("th", { class: "num" }, "High"), h("th", {}, "Source"), h("th", {}, "Updated"))),
    h("tbody", {}, prices.map((p) => h("tr", {}, h("td", {}, variantName(p.variant)), h("td", { class: "num" }, money(p.market)),
      h("td", { class: "num sub" }, money(p.low)), h("td", { class: "num sub" }, money(p.high)),
      h("td", { class: "sub" }, p.source === "tcgcsv" ? "TCGplayer daily feed" : "TCGdex snapshot"), h("td", { class: "sub" }, dateStr(p.updated))))))
    : h("p", { class: "sub" }, "No market price is known for this card.");

  const condBox = h("div", {});
  if (!cond.available) condBox.append(h("p", { class: "sub" }, "Prices by condition come from TCGplayer's sales data, which is read when eBay is connected."));
  else if (!cond.variants.length) condBox.append(h("p", { class: "sub" }, "TCGplayer has no condition data for this card."));
  else for (const v of cond.variants) {
    condBox.append(h("h3", { style: { margin: "6px 0" } }, variantName(v.variant)),
      h("table", { class: "t" }, h("thead", {}, h("tr", {}, h("th", {}, "Condition"), h("th", { class: "num" }, "Market (sales)"), h("th", { class: "num" }, "Sold, 3 mo."),
        h("th", { class: "num" }, "Cheapest ask"), h("th", { class: "num" }, "For sale"))),
        h("tbody", {}, v.conditions.map((x) => h("tr", {}, h("td", {}, x.name), h("td", { class: "num" }, x.usable ? money(x.market) : h("span", { class: "sub" }, "no price"),
          x.usable && x.sold < 5 ? h("span", { class: "gold", title: "Fewer than 5 sales: treat with care" }, " ⚠") : null),
          h("td", { class: "num" }, x.sold), h("td", { class: "num" }, money(x.lowest)), h("td", { class: "num" }, x.listings ?? "—"))))));
  }

  const series = hist && hist.prices ? Object.entries(hist.prices) : [];
  const asks = hist && hist.asks ? hist.asks : [];
  if (asks.length) series.push(["ebay-asking (median, NM-equivalent)", asks.map((a) => ({ day: a.day, market: a.median }))]);
  const long = series.filter(([, pts]) => pts.length >= 2);
  const histBox = long.length
    ? chart({ type: "line", labels: [...new Set(long.flatMap(([, pts]) => pts.map((p) => p.day)))].sort(),
        series: long.slice(0, 4).map(([variant, pts], i) => {
          const days = [...new Set(long.flatMap(([, ps]) => ps.map((p) => p.day)))].sort();
          let last = null;
          const map = Object.fromEntries(pts.map((p) => [p.day, p.market]));
          return { name: variantName(variant), color: [COLORS.accent, COLORS.pos, COLORS.gold, COLORS.info][i], values: days.map((d) => (map[d] != null ? (last = map[d]) : last)) };
        }), label: "Market price history" })
    : h("p", { class: "sub" }, hist && hist.span && hist.span.first
      ? `Price history is recorded from ${dateStr(hist.span.first)}: a line appears once this card's price changes.`
      : "Price history starts recording the first time PokeDeals updates prices; it only stores days when a price changed.");

  const opps = hist && hist.listings.length ? oppTable(hist.listings.map((l) => ({ id: l.id, title: l.title, image: l.image, price: l.price, url: l.url,
    opportunity: l.opportunity, card: { name: c.name, set: c.set_name, number: c.local_id } })), null)
    : h("p", { class: "sub" }, isLive() ? "No current opportunities for this card." : "Connect eBay to see live listings.");
  const live = h("div", {});
  const liveBtn = h("button", { class: "btn sm", type: "button", disabled: !isLive() || null, title: "Searches eBay for this card now (1-5 API calls)" }, icon("search"), "Check eBay now");
  liveBtn.addEventListener("click", async () => {
    liveBtn.disabled = true;
    live.replaceChildren(h("div", { class: "skel", style: { height: "120px" } }));
    try {
      const r = await api(`/api/cards/${encodeURIComponent(id)}/listings`);
      const s = r.stats;
      live.replaceChildren(h("div", { class: "row sub", style: { marginBottom: "8px" } },
        `${plural(s.listings, "listing")} found · cheapest ${money(s.cheapest)} · median ${money(s.median)}`, s.suspicious ? ` · ${s.suspicious} suspicious left out` : "",
        r.fetch.truncated ? ` · fetched ${r.fetch.fetched} of ${r.fetch.available}` : ""),
        r.rows.length ? h("div", { class: "table-wrap" }, h("table", { class: "t" }, h("tbody", {}, r.rows.slice(0, 40).map((x) => h("tr", {},
          h("td", {}, img(x.image, "", "thumb-sm")), h("td", {}, h("div", { class: "two" }, h("div", {}, x.title), h("div", { class: "sub" }, x.label || ""))),
          h("td", { class: "num" }, money(x.valuation ? x.valuation.total_cost : x.price)), h("td", {}, extLink(x.url, "eBay", "btn xs"))))))) : h("p", { class: "sub" }, "No listings found."));
    } catch (e) { live.replaceChildren(h("div", { class: "notice bad" }, e.message)); }
    finally { liveBtn.disabled = false; }
  });

  const owned = hist && hist.inventory.length ? h("table", { class: "t" }, h("tbody", {}, hist.inventory.map((i) => h("tr", {},
    h("td", {}, `${i.quantity} × ${i.condition || "?"}`, i.grader ? ` · ${i.grader} ${i.grade || ""}` : ""), h("td", { class: "sub" }, i.status_label),
    h("td", { class: "num" }, money(i.held_cost)), h("td", { class: "num " + profitClass(i.unrealized) }, i.unrealized == null ? "—" : money(i.unrealized, { sign: true }))))))
    : h("p", { class: "sub" }, "You don't own this card yet.");
  const past = hist && hist.opportunities.length ? h("table", { class: "t" }, h("tbody", {}, hist.opportunities.slice(0, 10).map((o) => h("tr", {},
    h("td", {}, h("span", { class: "tier " + o.tier }, o.tier)), h("td", { class: "num" }, money(o.cost)), h("td", { class: "num " + profitClass(o.profit) }, money(o.profit, { sign: true })),
    h("td", { class: "sub" }, ago(o.first_seen))))))
    : h("p", { class: "sub" }, "No past opportunities recorded for this card.");
  const watching = hist && hist.watching.length ? hist.watching.map((w) => h("span", { class: "badge", style: { marginRight: "6px" } }, icon("star"), w.list_name)) : null;

  root.replaceChildren(
    h("div", { class: "row", style: { marginBottom: "12px" } }, h("a", { class: "btn sm ghost", href: "#/explorer" }, icon("chevron-left"), "Explorer"),
      c.set_id ? h("a", { class: "btn sm ghost", href: "#/sets/" + c.set_id }, icon("layers"), c.set_name) : null),
    h("div", { class: "card-hero" },
      h("div", {}, cardImage(c) ? h("img", { class: "big", src: cardImage(c), alt: c.name, referrerpolicy: "no-referrer" }) : h("div", { class: "noimg", style: { height: "420px" } }, "No image")),
      h("div", { class: "stack" },
        h("div", {}, h("h1", {}, c.name), h("div", { class: "sub", style: { marginTop: "4px" } },
          `${c.set_name} · #${c.local_id}${c.official_count ? "/" + c.official_count : ""}${c.rarity ? " · " + c.rarity : ""}${c.release_date ? " · released " + dateStr(c.release_date) : ""}`),
          h("div", { style: { marginTop: "8px" } }, watching)),
        h("div", { class: "kpis" },
          h("div", { class: "kpi accent" }, h("div", { class: "k" }, icon("tag"), "Market (regular prints)"), h("div", { class: "v" }, money(c.market_price)),
            h("div", { class: "s" }, "TCGplayer, Near Mint")),
          c.reverse_price ? h("div", { class: "kpi" }, h("div", { class: "k" }, "Reverse holo"), h("div", { class: "v" }, money(c.reverse_price))) : null,
          c.stamped_price ? h("div", { class: "kpi" }, h("div", { class: "k" }, "1st Edition"), h("div", { class: "v" }, money(c.stamped_price))) : null,
          c.shadowless_price ? h("div", { class: "kpi" }, h("div", { class: "k" }, "Shadowless"), h("div", { class: "v" }, money(c.shadowless_price))) : null),
        h("div", { class: "actions" },
          h("button", { class: "btn primary", type: "button", on: { click: () => watchCard({ ...c, set: c.set_name, number: c.local_id }) } }, icon("star"), "Watch this card"),
          h("a", { class: "btn", href: `#/inventory?add=1&card=${encodeURIComponent(c.id)}` }, icon("plus"), "Add to inventory"),
          extLink(soldUrl(c), "Sold on eBay", "btn"), extLink(tcgUrl, "TCGplayer", "btn")),
        panel("Prices by print", opts({ icon: "tag", flush: true, sub: "TCGplayer market prices" }), priceRows))),
    h("div", { class: "stack", style: { marginTop: "20px" } },
      h("div", { class: "grid cols-2" },
        panel("Price by condition", opts({ icon: "gauge", sub: "from TCGplayer's recorded sales" }), condBox),
        panel("Price history", opts({ icon: "trending-up", sub: "TCGplayer sales-based prices, and eBay asking prices (not sales)" }), histBox)),
      panel("Current opportunities", opts({ icon: "radar", flush: true }), opps),
      panel("Live eBay listings", opts({ icon: "search", sub: "on demand; uses your eBay allowance", actions: liveBtn }), live),
      h("div", { class: "grid cols-2" },
        panel("Your inventory", opts({ icon: "package", flush: true }), owned),
        panel("Past opportunities", opts({ icon: "history", flush: true }), past)),
      h("p", { class: "sub" }, "Data: card details from TCGdex; prices from TCGplayer's daily feed via tcgcsv.com; condition prices from TCGplayer's website. Asking prices on eBay are not completed sales.")));
}
