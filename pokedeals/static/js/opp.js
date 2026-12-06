// An opportunity on screen: grid card, list row, table row, the detail drawer and the actions on it.
import {
  $, COND_NAMES, TIERS, ago, api, cardImage, condBadge, drawer, ebayBig, ebayThumb, extLink, h, icon, img, modal,
  money, pct, profitClass, safeUrl, soldUrl, tierBadge, toast, field, select,
} from "./core.js";
import { go, isLive } from "./state.js";

const tierOf = (r) => (r.opportunity ? r.opportunity.tier : null);
const cardLine = (c) => (c ? `${c.set} · #${c.number}${c.official_count ? "/" + c.official_count : ""}` : "Unmatched card");
const confPct = (r) => (r.valuation ? Math.round(r.valuation.confidence * 100) : null);

function confBar(r) {
  const p = confPct(r);
  if (p == null) return null;
  return h("span", { title: `Card match confidence ${p}%` }, h("span", { class: "conf-bar" }, h("i", { style: { width: p + "%", background: p >= 90 ? "var(--pos)" : p >= 80 ? "var(--info)" : "var(--gold)" } })), " ", p + "%");
}
function riskBadges(o, max = 2) {
  if (!o || !o.risks.length) return null;
  const shown_ = o.risks.filter((r) => !["unverified", "no-details", "specifics-conflict", "specifics-differ"].includes(r.code));   // the verify line says these
  if (!shown_.length) return null;
  const serious = shown_.filter((r) => r.severity !== "low");
  const shown = (serious.length ? serious : shown_).slice(0, max);
  return shown.map((r) => h("span", { class: "badge risk" + (r.severity === "high" ? " high" : ""), title: r.detail }, icon("shield-alert"), r.label));
}
function listingType(r) {
  const o = r.buying_options || [];
  return o.includes("AUCTION") && !o.includes("FIXED_PRICE") ? "Auction" : "Buy It Now" + (o.includes("BEST_OFFER") ? " · offers" : "");
}

// ---- grid card ----
const VERIFY = {
  verified: ["circle-check", "Verified with eBay's item details"],
  partial: ["triangle-alert", "Item details partly differ: check the photos"],
  conflict: ["circle-x", "Item details contradict this match"],
  unchecked: ["triangle-alert", "Verify card variant before purchasing"],
  "no-details": ["triangle-alert", "Seller gave no card details: compare the photos"],
};
export function verifyLine(o) {
  if (!o || !o.verification) return null;
  const [ic, text] = VERIFY[o.verification.status] || VERIFY.unchecked;
  const detail = o.verification.checks.map((c) => `${c.field}: ${c.listing} ${c.ok ? "✓" : "≠ " + c.ours}`).join("\n");
  return h("div", { class: "verify " + o.verification.status, title: detail || "The match comes from the title alone so far" }, icon(ic), text);
}

export function oppCard(r, onChange) {
  const o = r.opportunity, c = r.card;
  const stop = (fn) => (e) => { e.stopPropagation(); fn(); };
  const inspect = h("button", { class: "btn sm primary", type: "button", on: { click: stop(() => openOpportunity(r, onChange)) } }, icon("search"), "Inspect");
  const ebay = safeUrl(r.url) ? h("a", { class: "btn sm", href: r.url, target: "_blank", rel: "noopener noreferrer", title: "View on eBay",
    on: { click: (e) => e.stopPropagation() } }, "eBay", icon("external-link")) : null;
  const analyze = o ? h("button", { class: "btn sm", type: "button", title: "Analyze profit in the calculator",
    on: { click: stop(() => go(`calc/profit?purchase=${r.price}&shipping=${r.shipping ?? ""}&resale=${o.expected_resale}`)) } }, icon("calculator")) : null;
  const target = o && o.max_buy && o.max_buy.target;
  const el = h("article", { class: "opp" + (r._arrive ? " arrive" : ""), tabindex: "0",
    "aria-label": `${c ? c.name : r.title}: estimated profit ${o ? money(o.net_profit) : "unknown"}` },
    h("div", { class: "imgs" },
      img(ebayThumb(r.image), "Listing photo"),
      c ? h("div", { class: "ref-thumb", title: `Reference: ${c.name} · ${c.set} #${c.number}` }, img(cardImage(c, "low"), c.name + " reference"), h("span", {}, "Ref")) : null,
      o ? tierBadge(o.tier, o.would_be) : null,
      o ? h("span", { class: "score", title: "Opportunity score (0-100)" }, o.score) : null),
    h("div", { class: "body" },
      h("div", {}, h("div", { class: "name" }, r.watched ? h("span", { title: "On a watchlist", class: "gold" }, icon("star"), " ") : null,
        c ? c.name : r.title),
        h("div", { class: "meta" }, h("span", {}, cardLine(c)), condBadge(r), c && c.variant ? h("span", { class: "badge" }, c.variant.replace(/-/g, " ")) : null)),
      verifyLine(o),
      o ? h("div", { class: "profit" },
        h("div", {}, h("div", { class: "k" }, "Est. net profit"), h("div", { class: "v " + profitClass(o.net_profit) }, money(o.net_profit, { sign: true }))),
        h("div", { style: { textAlign: "right" } }, h("div", { class: "k" }, "Est. ROI"), h("div", { class: "roi " + profitClass(o.roi) }, pct(o.roi)))) : null,
      o ? h("div", { class: "nums" },
        h("div", {}, h("div", { class: "k" }, "Acquisition"), h("div", { class: "v" }, money(o.acquisition.total))),
        h("div", {}, h("div", { class: "k" }, "Est. resale"), h("div", { class: "v" }, money(o.expected_resale))),
        h("div", {}, h("div", { class: "k" }, "Est. expenses"), h("div", { class: "v" }, money(o.selling.total)))) : null,
      o ? h("div", { class: "maxbuy", title: `Most you can pay (before shipping) and still make ${o.max_buy.target_label}, rated on the ${o.rated_on} scenario` },
        "Max buy for your target: ", h("b", {}, target == null ? "—" : money(target)), " · break-even ", h("b", {}, money(o.max_buy.break_even))) : null,
      h("div", { class: "row", style: { gap: "6px" } }, riskBadges(o)),
      h("div", { class: "acts" }, inspect, ebay, analyze),
      h("div", { class: "foot" }, h("span", { class: "sub" }, listingType(r)), h("span", { class: "sub" }, "·"),
        h("span", { class: "sub" }, r.first_seen ? ago(r.first_seen) : ""), h("span", { class: "spacer" }), confBar(r))));
  el.addEventListener("click", () => openOpportunity(r, onChange));
  el.addEventListener("keydown", (e) => { if (e.key === "Enter" && e.target === el) openOpportunity(r, onChange); });
  return el;
}

// ---- list row ----
export function oppRow(r, onChange) {
  const o = r.opportunity, c = r.card;
  const m = (k, v, cls = "", extra = "") => h("div", { class: "metric " + extra }, h("div", { class: "k" }, k), h("div", { class: "v " + cls }, v));
  const el = h("div", { class: "opp-row" + (r._arrive ? " arrive" : ""), tabindex: "0", role: "button" },
    img(ebayThumb(r.image, 300), ""),
    h("div", { style: { minWidth: 0 } },
      h("div", { class: "row" }, o ? tierBadge(o.tier, o.would_be) : null, h("b", {}, c ? c.name : r.title), condBadge(r)),
      h("div", { class: "sub", style: { whiteSpace: "nowrap", overflow: "hidden", textOverflow: "ellipsis" } }, r.title),
      h("div", { class: "row", style: { marginTop: "4px", gap: "6px" } }, h("span", { class: "sub" }, cardLine(c)), riskBadges(o, 1))),
    o ? m("Net profit", money(o.net_profit, { sign: true }), profitClass(o.net_profit), "keep") : h("div"),
    o ? m("ROI", pct(o.roi), profitClass(o.roi)) : h("div"),
    o ? m("Cost", money(o.acquisition.total), "", "hide-md") : h("div"),
    o ? m("Score", String(o.score), "", "hide-md") : h("div"),
    h("div", { class: "sub" }, r.first_seen ? ago(r.first_seen) : ""));
  el.addEventListener("click", () => openOpportunity(r, onChange));
  el.addEventListener("keydown", (e) => { if (e.key === "Enter") openOpportunity(r, onChange); });
  return el;
}

// ---- compact table ----
export function oppTable(rows, onChange) {
  const head = ["", "Card", "Cond.", "Cost", "Resale", "Net profit", "ROI", "Margin", "Score", "Match", "Risk", "Seen"];
  return h("div", { class: "table-wrap" }, h("table", { class: "t" },
    h("thead", {}, h("tr", {}, head.map((t, i) => h("th", { class: i >= 3 && i <= 9 ? "num" : "" }, t)))),
    h("tbody", {}, rows.map((r) => {
      const o = r.opportunity, c = r.card;
      const tr = h("tr", { class: "clickable" + (r._arrive ? " arrive" : ""), tabindex: "0" },
        h("td", {}, o ? tierBadge(o.tier, o.would_be) : null),
        h("td", {}, h("div", { class: "row", style: { flexWrap: "nowrap" } }, img(ebayThumb(r.image, 140), "", "thumb-sm"),
          h("div", { class: "two" }, h("div", {}, c ? c.name : r.title), h("div", { class: "sub" }, cardLine(c))))),
        h("td", {}, condBadge(r)),
        h("td", { class: "num" }, o ? money(o.acquisition.total) : "—"),
        h("td", { class: "num" }, o ? money(o.expected_resale) : "—"),
        h("td", { class: "num " + profitClass(o?.net_profit) }, o ? money(o.net_profit, { sign: true }) : "—"),
        h("td", { class: "num " + profitClass(o?.roi) }, o ? pct(o.roi) : "—"),
        h("td", { class: "num" }, o ? pct(o.margin) : "—"),
        h("td", { class: "num" }, o ? o.score : "—"),
        h("td", { class: "num" }, confPct(r) != null ? confPct(r) + "%" : "—"),
        h("td", {}, o && o.risks.length ? h("span", { class: "badge risk" + (o.risks.some((x) => x.severity === "high") ? " high" : ""), title: o.risks.map((x) => x.label).join("\n") }, o.risks.length) : h("span", { class: "sub" }, "—")),
        h("td", { class: "sub" }, r.first_seen ? ago(r.first_seen) : ""));
      tr.addEventListener("click", () => openOpportunity(r, onChange));
      tr.addEventListener("keydown", (e) => { if (e.key === "Enter") openOpportunity(r, onChange); });
      return tr;
    }))));
}

// ---- actions ----
export async function watchCard(card) {
  const lists = (await api("/api/watchlists")).lists;
  const listSel = select("list", lists.map((l) => [String(l.id), l.name]), String(lists[0]?.id));
  modal({
    title: `Watch ${card.name}`,
    body: h("div", { class: "stack" }, h("p", { class: "sub" }, `${card.set || card.set_name} · #${card.number || card.local_id}`),
      h("div", { class: "form-grid" }, field("Watchlist", listSel),
        field("Most you would pay ($)", h("input", { name: "max_price", type: "number", min: "0", step: "0.01", class: "num" }), "Shipping included"),
        field("Minimum profit ($)", h("input", { name: "min_profit", type: "number", step: "0.01", class: "num" })),
        field("Minimum ROI (%)", h("input", { name: "min_roi", type: "number", step: "1", class: "num" })))),
    confirm: "Add to watchlist",
    onConfirm: async (form) => {
      const body = {};
      for (const k of ["max_price", "min_profit", "min_roi"]) if (form.elements[k].value !== "") body[k] = Number(form.elements[k].value);
      await api(`/api/watchlists/${form.elements.list.value}/items/${encodeURIComponent(card.id)}`, { method: "PUT", json: body });
      toast(`${card.name} is on your watchlist.`, { kind: "ok" });
    },
  });
}

function purchaseDialog(r, onChange) {
  modal({
    title: "Mark as purchased",
    body: h("div", { class: "stack" }, h("p", {}, "Adds this card to your inventory at the listing's price and shipping. You can edit the details afterwards."),
      field("Copies bought", h("input", { name: "quantity", type: "number", min: "1", value: "1", class: "num" }))),
    confirm: "Add to inventory",
    onConfirm: async (form) => {
      await api(`/api/opportunities/${encodeURIComponent(r.id)}/purchase`, { json: { quantity: Number(form.elements.quantity.value) || 1 } });
      toast("Added to your inventory.", { kind: "ok", onClick: () => go("inventory") });
      onChange?.();
    },
  });
}
function reportDialog(r, onChange) {
  modal({
    title: "Report an incorrect card match",
    body: h("div", { class: "stack" }, h("p", { class: "sub" }, `Listing: ${r.title}`),
      field("What is wrong? (optional)", h("textarea", { name: "note", rows: "3", maxlength: "500" }))),
    confirm: "Report and hide",
    onConfirm: async (form) => {
      await api(`/api/opportunities/${encodeURIComponent(r.id)}/report`, { json: { note: form.elements.note.value } });
      toast("Thanks. The listing is hidden and the report is kept under Saved Searches.", { kind: "ok" });
      onChange?.();
    },
  });
}
export function actionBar(r, onChange, close) {
  const o = r.opportunity, c = r.card;
  const btn = (ic, text, fn, cls = "btn sm") => h("button", { class: cls, type: "button", on: { click: fn } }, icon(ic), text);
  return h("div", { class: "actions" },
    extLink(r.url, "View on eBay", "btn sm primary"),
    c ? btn("star", "Watch", () => watchCard(c)) : null,
    btn(r.saved ? "bookmark" : "bookmark", r.saved ? "Saved" : "Save", async () => {
      try {
        if (r.saved) await api(`/api/opportunities/${encodeURIComponent(r.id)}/save`, { method: "DELETE" });
        else await api(`/api/opportunities/${encodeURIComponent(r.id)}/save`, { method: "POST" });
        r.saved = !r.saved;
        toast(r.saved ? "Saved to Saved Searches." : "Removed from saved.", { kind: "ok" });
        onChange?.();
      } catch (e) { toast(e.message, { kind: "err" }); }
    }),
    o ? btn("calculator", "Profit calculator", () => {
      close?.();
      go(`calc/profit?purchase=${r.price}&shipping=${r.shipping ?? ""}&resale=${o.expected_resale}`);
    }) : null,
    btn("shopping-cart", "Mark purchased", () => purchaseDialog(r, onChange)),
    btn("eye-off", r.dismissed ? "Restore" : "Dismiss", async () => {
      await api(`/api/opportunities/${encodeURIComponent(r.id)}/dismiss`, { json: { undo: !!r.dismissed } });
      toast(r.dismissed ? "Restored." : "Dismissed. Turn on “Show dismissed” to see it again.", { kind: "ok" });
      close?.();
      onChange?.();
    }),
    btn("flag", "Wrong card?", () => reportDialog(r, onChange), "btn sm ghost"));
}

// ---- the detail drawer ----
function breakdown(rows) {
  return h("table", { class: "breakdown" }, h("tbody", {}, rows.filter(Boolean).map(([k, v, cls = ""]) =>
    h("tr", { class: cls }, h("td", {}, k), h("td", {}, v)))));
}
const FLAG_TEXT = {
  "condition-seller-stated": "Condition is what the seller states.",
  "condition-price-tcgplayer": "Worth comes from TCGplayer's recorded sales in this condition.",
  "shipping-assumed": "eBay gave no shipping cost; an assumed amount is used. Set your ZIP under Integrations.",
  "variant-assumed": "The title doesn't say which print; the cheapest print is used to be safe.",
  "finish-unavailable": "The print named in the title has no price; the closest one is used.",
  "first-edition-price-missing": "Title says 1st Edition but there is no 1st Edition price; the regular price is used.",
  "shadowless-price-missing": "Title says Shadowless but there is no Shadowless price; the regular price is used.",
  "reprint-set": "Matched to a reprint set (e.g. a Classic Collection), not the original card.",
  "name-fuzzy": "The card's name is spelled slightly differently in the title.",
  "name-not-in-title": "The title has the card's number but not its name: it may be a different card.",
  "ambiguous-set": "The number fits more than one set.",
  "ambiguous-card": "More than one card fits this title.",
  "auction-current-bid": "Auction: this is the current bid, not the final price.",
};
function specRows(aspects, c) {
  const sp = (k) => (aspects && aspects[k]) || null;
  const norm = (t) => String(t || "").toLowerCase().replace(/[^a-z0-9]+/g, " ").trim();
  const rows = [];
  if (sp("Card Number")) rows.push(["Card number", sp("Card Number"), "#" + c.number, norm(sp("Card Number")).split(" ")[0].replace(/^0+/, "") === String(c.number).toLowerCase().replace(/^0+/, "")]);
  if (sp("Set")) { const a = norm(sp("Set")), b = norm(c.set); rows.push(["Set", sp("Set"), c.set, a.includes(b) || b.includes(a)]); }
  const nm = sp("Card Name") || sp("Character");
  if (nm) rows.push(["Name", nm, c.name, norm(nm).includes(norm(c.name)) || norm(c.name).includes(norm(nm))]);
  if (sp("Rarity") && c.rarity) rows.push(["Rarity", sp("Rarity"), c.rarity, norm(sp("Rarity")).includes(norm(c.rarity)) || norm(c.rarity).includes(norm(sp("Rarity")))]);
  if (sp("Language")) rows.push(["Language", sp("Language"), "English", norm(sp("Language")) === "english"]);
  if (sp("Graded")) rows.push(["Graded", sp("Graded"), "No (raw)", norm(sp("Graded")) === "no"]);
  return rows;
}

export async function openOpportunity(row, onChange) {
  drawer(async (panel, close) => {
    const c = row.card;
    const head = h("div", { class: "dh" },
      h("div", { style: { flex: 1, minWidth: 0 } },
        h("div", { class: "row" }, row.opportunity ? tierBadge(row.opportunity.tier, row.opportunity.would_be) : null,
          row.opportunity ? h("span", { class: "badge" }, "Score " + row.opportunity.score) : null, condBadge(row)),
        h("h2", { style: { marginTop: "6px", fontSize: "17px" } }, c ? `${c.name} — ${c.set}` : row.title),
        h("div", { class: "sub", style: { marginTop: "2px" } }, row.title)),
      h("button", { class: "icon-btn", type: "button", "aria-label": "Close", on: { click: close } }, icon("x")));
    const body = h("div", { class: "db" }, h("div", { class: "skel", style: { height: "300px" } }));
    panel.replaceChildren(head, body);
    let r = row;
    try { r = await api("/api/opportunities/" + encodeURIComponent(row.id)); } catch (e) { /* show what we have */ }
    const o = r.opportunity, v = r.valuation;

    const main = h("figure", {}, img(ebayBig(r.image), "Listing photo"), h("figcaption", {}, "eBay listing photo"));
    const thumbs = h("div", { class: "thumbs" });
    const specs = h("div", { class: "sub" }, isLive() ? "Reading the listing's details from eBay…" : "Live listing details need eBay to be connected.");
    const notes = h("div", {});
    const avail = h("div", { class: "sub" });

    const parts = [actionBar(r, onChange, close)];
    if (o) {
      parts.push(h("div", { class: "kpis five" },
        h("div", { class: "kpi accent" }, h("div", { class: "k" }, icon("wallet"), "Est. net profit"), h("div", { class: "v " + profitClass(o.net_profit) }, money(o.net_profit, { sign: true }))),
        h("div", { class: "kpi" }, h("div", { class: "k" }, icon("percent"), "ROI"), h("div", { class: "v " + profitClass(o.roi) }, pct(o.roi, 1))),
        h("div", { class: "kpi" }, h("div", { class: "k" }, icon("gauge"), "Margin"), h("div", { class: "v" }, pct(o.margin, 1))),
        h("div", { class: "kpi" }, h("div", { class: "k" }, icon("tag"), "Break-even resale"), h("div", { class: "v" }, money(o.break_even)),
          h("div", { class: "s" }, "recovers every cost")),
        h("div", { class: "kpi" }, h("div", { class: "k" }, icon("shopping-cart"), "Max buy price"), h("div", { class: "v" }, o.max_buy.target == null ? "—" : money(o.max_buy.target)),
          h("div", { class: "s" }, `for ${o.max_buy.target_label} · break-even ${money(o.max_buy.break_even)}`))));
      parts.push(h("div", { class: "notice" + (o.tier === "review" ? " warn" : "") }, icon("info"), h("div", {}, h("b", {}, "Why this rating: "), o.why)));
      const ver = o.verification;
      parts.push(h("section", { class: "panel" }, h("div", { class: "ph" }, icon("shield-alert"), h("h2", {}, "Is this the right card?"), verifyLine(o)),
        h("div", { class: "pb stack" },
          ver.checks.length ? h("table", { class: "t" }, h("thead", {}, h("tr", {}, h("th", {}), h("th", {}, "eBay item details"), h("th", {}, "Matched card"), h("th", {}))),
            h("tbody", {}, ver.checks.map((x) => h("tr", {}, h("td", { class: "sub" }, x.field), h("td", {}, x.listing), h("td", {}, x.ours),
              h("td", { class: x.ok ? "pos" : x.severity === "high" ? "neg" : "gold" }, icon(x.ok ? "circle-check" : "triangle-alert"))))))
            : h("p", { class: "sub" }, "Not checked against eBay's item details yet: the match comes from the title alone. The scanner checks likely opportunities with eBay; opening the listing below also shows them."),
          h("p", { class: "sub" }, `How the match was made: the title's card number and set size (${c ? `#${c.number}${c.official_count ? "/" + c.official_count : ""}` : "none"}) pick the candidate cards, the card name must appear in the title, and the print (holo, reverse, 1st Edition…) comes from the title's wording. Title match confidence ${v ? Math.round(v.confidence * 100) : "—"}%. Artwork is not compared automatically: always compare the photos.`))));
    }
    parts.push(h("div", { class: "photos" },
      h("div", {}, main, thumbs),
      h("figure", {}, c ? img(cardImage(c), c.name) : h("div", { class: "noimg" }, "No card matched"),
        h("figcaption", {}, c ? `Reference: ${c.name} · ${c.set} #${c.number}${c.rarity ? " · " + c.rarity : ""}` : "We could not match this listing"))));
    if (o) {
      const a = o.acquisition.items, s = o.selling.items;
      parts.push(h("div", { class: "grid cols-2" },
        h("section", { class: "panel" }, h("div", { class: "ph" }, icon("shopping-cart"), h("h2", {}, "Acquisition")),
          h("div", { class: "pb" }, breakdown([["Listing price", money(a.price)], ["Shipping to you", money(a.shipping) + (v.flags.includes("shipping-assumed") ? " (assumed)" : "")],
            a.tax ? ["Purchase tax", money(a.tax)] : null, a.duty ? ["Import duty", money(a.duty)] : null,
            ["Total acquisition cost", money(o.acquisition.total), "total"]]))),
        h("section", { class: "panel" }, h("div", { class: "ph" }, icon("store"), h("h2", {}, "Resale"), h("span", { class: "sub" }, o.fee_profile.name)),
          h("div", { class: "pb" }, breakdown([["Expected resale price", money(o.expected_resale)],
            ["− Selling fee", money(-s.selling_fee), "minus"], ["− Order fee", money(-s.fixed_fee), "minus"],
            s.payment_fee ? ["− Payment fee", money(-s.payment_fee), "minus"] : null, s.promo_fee ? ["− Promoted listing", money(-s.promo_fee), "minus"] : null,
            ["− Shipping out" + (o.selling.shipping_label ? ` (${o.selling.shipping_label})` : ""), money(-s.shipping), "minus"],
            ["− Packaging", money(-s.packaging), "minus"], s.insurance ? ["− Insurance", money(-s.insurance), "minus"] : null,
            ["Net resale proceeds", money(o.net_proceeds), "total"]])))));
      const sc = o.scenarios;
      parts.push(h("section", {}, h("h3", { style: { marginBottom: "8px" } }, "Resale scenarios"),
        h("div", { class: "scenario" }, ["conservative", "expected", "optimistic"].map((k) => h("div", { class: k === "expected" ? "mid" : "" },
          h("div", { class: "k" }, k), h("div", { class: "v " + profitClass(sc[k].profit) }, money(sc[k].profit, { sign: true })),
          h("div", { class: "sub" }, `resale ${money(sc[k].resale)} · ROI ${pct(sc[k].roi)}`)))),
        h("p", { class: "sub", style: { marginTop: "6px" } }, "Conservative and optimistic are the expected resale minus / plus your scenario spread (Settings). They are assumptions, not market data.")));
      parts.push(h("div", { class: "grid cols-2" },
        h("section", { class: "panel" }, h("div", { class: "ph" }, icon("tag"), h("h2", {}, "Valuation")),
          h("div", { class: "pb" }, h("dl", { class: "kv" },
            h("dt", {}, "Condition"), h("dd", {}, COND_NAMES[o.valuation.condition] || o.valuation.condition),
            h("dt", {}, "Worth in this condition"), h("dd", {}, money(o.valuation.tcgplayer_value)),
            h("dt", {}, "Basis"), h("dd", {}, o.valuation.condition_basis),
            h("dt", {}, "Near Mint market"), h("dd", {}, money(o.valuation.near_mint_market)),
            h("dt", {}, "Other eBay listings"), h("dd", {}, o.valuation.ebay_typical != null ? `${money(o.valuation.ebay_typical)} typical (${o.valuation.ebay_cohort} compared, asking prices)` : "not enough to compare"),
            h("dt", {}, "Prices as of"), h("dd", {}, o.valuation.prices_updated ? new Date(o.valuation.prices_updated).toLocaleString() : "unknown")),
            h("div", { class: "actions", style: { marginTop: "10px" } }, c ? extLink(soldUrl(c), "Sold on eBay", "btn xs") : null,
              c && c.tcgplayer_url ? extLink(c.tcgplayer_url, "TCGplayer", "btn xs") : null,
              c ? h("button", { class: "btn xs", type: "button", on: { click: () => { close(); go("card/" + c.id); } } }, icon("compass"), "Card page") : null))),
        h("section", { class: "panel" }, h("div", { class: "ph" }, icon("gauge"), h("h2", {}, "Score " + o.score + " / 100")),
          h("div", { class: "pb score-parts" }, o.score_parts.map((p) => h("div", { class: "sp" }, h("span", {}, p.factor),
            p.max ? h("div", { class: "bar" }, h("i", { style: { width: Math.max(0, p.points / p.max * 100) + "%" } })) : h("div", { class: "bar neg" }, h("i", { style: { width: Math.min(100, -p.points * 3) + "%" } })),
            h("span", { class: "num sub", title: p.detail }, `${p.points}${p.max ? "/" + p.max : ""}`)))))));
      if (o.risks.length)
        parts.push(h("section", { class: "panel" }, h("div", { class: "ph" }, icon("shield-alert"), h("h2", {}, "Potential risks"),
          h("span", { class: "sub" }, "Manual review recommended; nothing here is a verdict")),
          h("div", { class: "pb" }, h("ul", { style: { margin: 0, paddingLeft: "18px" } }, o.risks.map((x) => h("li", { style: { marginBottom: "4px" } },
            h("b", { class: x.severity === "high" ? "neg" : x.severity === "medium" ? "gold" : "" }, x.label), ": ", x.detail))))));
    }
    if (o) {
      const ex = o.selling.items;
      parts.push(h("section", { class: "panel" }, h("div", { class: "ph" }, icon("info"), h("h2", {}, "About these numbers")),
        h("div", { class: "pb" }, h("dl", { class: "kv" },
          h("dt", {}, "Market valuation"), h("dd", {}, o.resale_basis === "ebay-median" ? `typical eBay asking price for this card (${o.valuation.ebay_cohort} listings compared), because it is below TCGplayer's` : o.valuation.condition_basis),
          h("dt", {}, "Sales or asking prices?"), h("dd", {}, o.resale_basis === "ebay-median" ? "eBay asking prices (not completed sales)" : o.resale_basis === "tcgplayer-condition" ? "TCGplayer completed sales in this condition" : "TCGplayer completed sales, scaled for condition (estimate)"),
          h("dt", {}, "Last updated"), h("dd", {}, o.valuation.prices_updated ? new Date(o.valuation.prices_updated).toLocaleString() : "unknown"),
          h("dt", {}, "Selling expenses included"), h("dd", {}, `${o.fee_profile.name}: selling fee ${money(ex.selling_fee)}, order fee ${money(ex.fixed_fee)}, postage ${money(ex.shipping)}, packaging ${money(ex.packaging)}` + (ex.payment_fee ? `, payment ${money(ex.payment_fee)}` : "") + (ex.promo_fee ? `, promotion ${money(ex.promo_fee)}` : "")),
          h("dt", {}, "Acquisition costs included"), h("dd", {}, `listing price and shipping to you` + (o.acquisition.items.tax ? ", purchase tax" : ", no purchase tax (set one in your fee profile)") + (o.acquisition.items.duty ? ", import duty" : "")),
          h("dt", {}, "Rated on"), h("dd", {}, `the ${o.rated_on} scenario: profit ${money(o.rated_profit, { sign: true })}, ROI ${pct(o.rated_roi)} (change in Settings)`),
          h("dt", {}, "Score"), h("dd", {}, "profit, ROI, card match, valuation confidence, freshness and stated condition, minus risk flags (breakdown below)")))));
    }
    if (r.watch && r.watch.length)
      parts.push(h("section", { class: "panel" }, h("div", { class: "ph" }, icon("star"), h("h2", {}, "Watchlists")),
        h("div", { class: "pb" }, r.watch.map((w) => h("div", { style: { marginBottom: "6px" } },
          h("b", {}, w.list_name), " ", h("span", { class: w.meets_rules ? "badge live" : "badge" }, w.meets_rules ? "meets your rules" : "outside your rules"),
          h("div", { class: "sub" }, w.notes.join(" · ")))))));
    const flagsText = (v ? v.flags : []).map((f) => FLAG_TEXT[f] || (f.startsWith("condition-assumed") ? "No condition stated; a placeholder condition is used." : null)).filter(Boolean);
    parts.push(h("section", { class: "panel" }, h("div", { class: "ph" }, icon("search"), h("h2", {}, "Card identification"),
      v ? h("span", { class: "sub" }, `match confidence ${Math.round(v.confidence * 100)}%`) : null),
      h("div", { class: "pb stack" }, flagsText.length ? h("ul", { style: { margin: 0, paddingLeft: "18px" } }, flagsText.map((t) => h("li", {}, t))) : null, specs, notes)));
    parts.push(h("section", { class: "panel" }, h("div", { class: "ph" }, icon("store"), h("h2", {}, "Listing")),
      h("div", { class: "pb" }, h("dl", { class: "kv" },
        h("dt", {}, "Format"), h("dd", {}, listingType(r) + (r.ends ? " · ends " + new Date(r.ends).toLocaleString() : "")),
        h("dt", {}, "Seller"), h("dd", {}, (r.seller_name || "—") + (r.seller_feedback_pct != null ? ` · ${r.seller_feedback_pct}% positive` : "") + (r.seller_feedback_score != null ? ` · ${r.seller_feedback_score.toLocaleString()} ratings` : "")),
        h("dt", {}, "Ships from"), h("dd", {}, r.ships_from || "not stated"),
        h("dt", {}, "First seen"), h("dd", {}, r.first_seen ? `${new Date(r.first_seen).toLocaleString()} (${ago(r.first_seen)})` : "—"),
        h("dt", {}, "Availability"), h("dd", {}, r.verified_at ? `still listed when checked ${ago(r.verified_at)}` : "not checked with eBay yet", " ", avail),
        h("dt", {}, "Marketplace"), h("dd", {}, "eBay (US)")))));
    body.replaceChildren(...parts);

    if (!isLive()) return;
    try {
      const d = await api("/api/listing?id=" + encodeURIComponent(r.id));
      avail.textContent = "· open on eBay now";
      if (d.images && d.images.length) {
        const show = (src) => main.replaceChildren(img(ebayBig(src), "Listing photo"), h("figcaption", {}, "eBay listing photo"));
        show(d.images[0]);
        thumbs.replaceChildren(...d.images.slice(0, 10).map((p) => h("button", { type: "button", "aria-label": "Show this photo", on: { click: () => show(p) } },
          img(p.replace(/s-l\d+/, "s-l140"), ""))));
      }
      const rows = c ? specRows(d.aspects, c) : [];
      specs.replaceChildren(rows.length ? h("table", { class: "t" }, h("thead", {}, h("tr", {}, h("th", {}), h("th", {}, "Listing says"), h("th", {}, "Our card"), h("th", {}))),
        h("tbody", {}, rows.map(([k, a, b, ok]) => h("tr", {}, h("td", { class: "sub" }, k), h("td", {}, a), h("td", {}, b),
          h("td", { class: ok ? "pos" : "neg", title: ok ? "Matches" : "Does not match: check the photos" }, icon(ok ? "circle-check" : "triangle-alert"))))))
        : h("div", { class: "sub" }, "The seller did not fill in the card details, so there is nothing to compare."));
      if (d.condition_notes && d.condition_notes.length)
        notes.replaceChildren(h("h3", {}, "Seller's condition notes"), h("ul", { style: { margin: "6px 0 0", paddingLeft: "18px" } }, d.condition_notes.map((t) => h("li", {}, t))));
    } catch (e) {
      specs.textContent = e.status === 404 ? "eBay no longer has this listing: it has probably sold or ended." : e.message;
      if (e.status === 404) avail.textContent = "· no longer available";
    }
  });
}
