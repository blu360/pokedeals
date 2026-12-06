// Set explorer: every set, and one set's cards, most valuable cards, opportunities and what you own.
import { api, dateStr, debounce, emptyState, h, icon, img, money, opts, panel, select, store } from "../core.js";
import { oppTable } from "../opp.js";
import { go } from "../state.js";

export async function render(root, { parts }) {
  if (parts[1]) return setPage(root, decodeURIComponent(parts[1]));
  let q = "", sort = store.get("setSort", "newest"), sets = [], total = 0, seq = 0;
  const grid = h("div", {});
  const more = h("div", { style: { textAlign: "center", marginTop: "16px" } });
  const input = h("input", { type: "search", placeholder: "Filter sets, e.g. base, scarlet", "aria-label": "Filter sets" });
  const sortSel = select("sort", [["newest", "Newest"], ["oldest", "Oldest"], ["alpha", "A–Z"], ["size", "Most cards"], ["value", "Highest set value"]], sort);
  const badge = (s) => h("div", { class: "set-badge" }, s.name.split(/\s+/).map((w) => w[0]).join("").slice(0, 3).toUpperCase());
  const tile = (s) => {
    const logo = s.logo ? h("img", { src: s.logo, alt: s.name + " logo", loading: "lazy", referrerpolicy: "no-referrer" }) : badge(s);
    if (s.logo) logo.addEventListener("error", () => logo.replaceWith(badge(s)), { once: true });
    const cover = s.cards_in_db ? Math.round((s.priced_cards / s.cards_in_db) * 100) : 0;
    return h("div", { class: "stile", tabindex: "0", role: "button", on: { click: () => go("sets/" + s.id), keydown: (e) => { if (e.key === "Enter") go("sets/" + s.id); } } },
      h("div", { class: "logo" }, logo),
      h("div", {}, h("b", {}, s.name), h("div", { class: "sub" }, `${s.serie_name || ""} · ${(s.release_date || "").slice(0, 4) || "—"}`)),
      h("div", { class: "row sub" }, `${s.cards_in_db} cards`, h("span", { class: "spacer" }), money(s.set_value, { whole: true })),
      h("div", { title: `${cover}% of cards have a market price` }, h("div", { class: "cover" }, h("i", { style: { width: cover + "%" } })),
        h("div", { class: "sub", style: { fontSize: "11px", marginTop: "3px" } }, `${cover}% priced`)));
  };
  async function load(reset) {
    const mine = ++seq;
    try {
      const r = await api(`/api/sets?limit=60&offset=${reset ? 0 : sets.length}&sort=${sort}&q=` + encodeURIComponent(q));
      if (mine !== seq) return;
      sets = reset ? r.sets : sets.concat(r.sets);
      total = r.total;
      grid.replaceChildren(sets.length ? h("div", { class: "set-grid" }, sets.map(tile)) : emptyState("layers", "No sets match", null));
      more.replaceChildren(sets.length < total ? h("button", { class: "btn", type: "button", on: { click: () => load(false) } }, "Load more sets") : "");
    } catch (e) { grid.replaceChildren(h("div", { class: "notice bad" }, e.message)); }
  }
  input.addEventListener("input", debounce(() => { q = input.value.trim(); load(true); }, 220));
  sortSel.addEventListener("change", () => { sort = sortSel.value; store.set("setSort", sort); load(true); });
  root.append(h("div", { class: "page-head" }, h("div", { class: "titles" }, h("h1", {}, "Sets"),
      h("p", {}, "Every set with its release year, card count, pricing coverage and the value of one copy of each card.")),
      h("div", { class: "actions" }, h("a", { class: "btn", href: "#/explorer" }, icon("compass"), "Card explorer"))),
    h("div", { class: "filters" }, h("div", { class: "field grow" }, h("label", {}, "Filter"), input), h("div", { class: "field", style: { width: "180px" } }, h("label", {}, "Sort"), sortSel)),
    h("div", { style: { marginTop: "16px" } }, grid), more);
  load(true);
}

async function setPage(root, id) {
  let info;
  try { info = (await api("/api/sets/" + encodeURIComponent(id))).set; }
  catch (e) { root.append(emptyState("layers", "Set not found", e.message, h("a", { class: "btn", href: "#/sets" }, "All sets"))); return; }
  let sort = "number", cards = [], total = 0;
  const grid = h("div", { class: "card-grid" });
  const more = h("div", { style: { textAlign: "center", marginTop: "16px" } });
  const sortSel = select("sort", [["number", "Card number"], ["price_desc", "Highest price"], ["price_asc", "Lowest price"], ["alpha", "Name"]], sort);
  const tile = (c) => h("div", { class: "ctile", tabindex: "0", role: "button", on: { click: () => go("card/" + c.id) } },
    h("div", { class: "art" }, img(c.thumb, c.name)),
    h("div", { class: "info" }, h("div", { class: "nm" }, c.name), h("div", { class: "st" }, `#${c.local_id}${c.rarity ? " · " + c.rarity : ""}`),
      h("div", { class: "pr" }, money(c.market_price), c.watched ? h("span", { class: "gold" }, icon("star")) : null)));
  async function load(reset) {
    const r = await api(`/api/sets/${encodeURIComponent(id)}/cards?limit=60&offset=${reset ? 0 : cards.length}&sort=${sort}`);
    cards = reset ? r.cards : cards.concat(r.cards);
    total = r.total;
    grid.replaceChildren(...cards.map(tile));
    more.replaceChildren(cards.length < total ? h("button", { class: "btn", type: "button", on: { click: () => load(false) } }, "Load more cards") : "");
  }
  sortSel.addEventListener("change", () => { sort = sortSel.value; load(true); });
  const top = (await api(`/api/sets/${encodeURIComponent(id)}/cards?limit=8&sort=price_desc`)).cards;
  const opps = await api("/api/opportunities?tiers=exceptional,strong,moderate,review&limit=20&set=" + encodeURIComponent(info.name)).catch(() => ({ rows: [] }));
  const owned = await api("/api/inventory?limit=50&q=" + encodeURIComponent(info.name)).catch(() => ({ items: [] }));
  const logo = info.logo ? h("img", { src: info.logo, alt: "", style: { maxHeight: "64px", maxWidth: "220px" }, referrerpolicy: "no-referrer" }) : null;
  if (logo) logo.addEventListener("error", () => logo.remove(), { once: true });
  root.append(
    h("div", { class: "row", style: { marginBottom: "12px" } }, h("a", { class: "btn sm ghost", href: "#/sets" }, icon("chevron-left"), "All sets")),
    h("div", { class: "page-head" }, logo, h("div", { class: "titles" }, h("h1", {}, info.name),
      h("p", {}, `${info.serie_name || ""} · released ${dateStr(info.release_date)} · ${info.cards_in_db} cards · ${info.priced_cards} priced · set value ${money(info.set_value, { whole: true })}`))),
    h("div", { class: "stack" },
      panel("Most valuable cards", opts({ icon: "sparkles" }), h("div", { class: "card-grid" }, top.map(tile))),
      panel("Current opportunities", opts({ icon: "radar", flush: true }), opps.rows.length ? oppTable(opps.rows) : h("p", { class: "sub", style: { padding: "0 16px 16px" } }, "No current opportunities in this set.")),
      owned.items.length ? panel("Your cards from this set", opts({ icon: "package", flush: true }), h("table", { class: "t" }, h("tbody", {}, owned.items.map((i) =>
        h("tr", {}, h("td", {}, i.name), h("td", {}, `${i.quantity} × ${i.condition || "?"}`), h("td", { class: "num" }, money(i.est_value))))))) : null,
      panel("All cards", opts({ icon: "layers", actions: sortSel }), grid, more)));
  load(true);
}
