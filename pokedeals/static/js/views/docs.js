// Documentation inside the app: how valuations work, what each label means, data sources and their limits.
import { TIERS, h, icon, opts, panel, tierBadge } from "../core.js";

const section = (title, ic, ...kids) => panel(title, opts({ icon: ic }), h("div", { class: "stack", style: { gap: "10px" } }, kids));
const p = (...t) => h("p", {}, ...t);
const ul = (...items) => h("ul", { style: { margin: 0, paddingLeft: "18px" } }, items.map((i) => h("li", { style: { marginBottom: "4px" } }, i)));

export async function render(root) {
  root.append(h("div", { class: "page-head" }, h("div", { class: "titles" }, h("h1", {}, "Documentation"),
      h("p", {}, "How PokeDeals values listings, what the labels mean, and where its data comes from."))),
    h("div", { class: "stack" },
      section("How an opportunity is valued", "calculator",
        ul("Card: the listing title is parsed (number, set size, print, condition) and matched to one card and print in the catalogue. Lots, proxies, graded slabs and non-English cards are skipped.",
          "Worth: TCGplayer's market price for that card and print, in the listing's condition. When TCGplayer has recorded sales in that condition, their market price is used; otherwise a share of the Near Mint price (an estimate, and flagged).",
          "Expected resale: the worth, or the typical eBay asking price for the same card when eBay trades it lower. Asking prices are not completed sales.",
          "Costs: listing price plus shipping (and tax or duty from your fee profile) to acquire; selling fees, postage and packaging from your fee profile to resell.",
          "Net profit = net resale proceeds − total acquisition cost. ROI = net profit ÷ acquisition cost. Margin = net profit ÷ resale price.",
          "Scenarios: conservative and optimistic are the expected resale minus / plus your scenario spread. They are assumptions, not market data.")),
      section("Opportunity tiers", "layers",
        h("table", { class: "t" }, h("tbody", {}, Object.keys(TIERS).map((t) => h("tr", {}, h("td", { style: { width: "190px" } }, tierBadge(t)), h("td", {}, TIERS[t].tip))))),
        p("Thresholds for Exceptional, Strong and Moderate are yours to set in Settings. “Needs review” is used whenever the price or the card match can't be trusted: too few recent sales, a suspiciously low price, an ambiguous title, or a rule that held the listing back. It always says what it would have been.")),
      section("The score (0–100)", "gauge",
        p("An explainable sum: net profit (30), ROI (20), card-match confidence (15), valuation confidence (15), freshness (10) and whether the condition is stated (10), minus penalties for risk flags. Missing information earns no points; it is never treated as safe. Open any opportunity to see its breakdown.")),
      section("Risk flags", "shield-alert",
        p("Flags say “potential risk” or “manual review recommended”. PokeDeals never declares a card counterfeit: it can't see the card. Flags include an unstated condition, a number-only match, a suspiciously low price, a barely established seller, high or unknown shipping, sellers abroad, auctions (the price will rise), thin sales data and stale prices.")),
      section("Data sources and their limits", "database",
        ul(h("span", {}, h("b", {}, "eBay Browse API"), " (your own keys): live listings. 5,000 requests a day by default. Completed-sales data is not available to ordinary keys, so PokeDeals links to eBay's sold listings instead of claiming sale prices."),
          h("span", {}, h("b", {}, "TCGdex"), ": the card catalogue (names, sets, numbers, images)."),
          h("span", {}, h("b", {}, "tcgcsv.com"), ": TCGplayer's daily market prices, mirrored by a third party. Updated once a day."),
          h("span", {}, h("b", {}, "TCGplayer website"), ": prices by condition. These are unofficial endpoints that can change; when they fail, PokeDeals falls back to estimates and shows the source as having trouble."),
          h("span", {}, h("b", {}, "Graded cards"), ": not priced. Optional graded price sources plug in through pokedeals/pricesources.py with your own key; none is built in.")),
        p("The software is MIT-licensed. The data belongs to its providers, and their terms apply separately: an open-source licence, your own API keys or running it locally do not by themselves allow commercial use of marketplace or pricing data.")),
      section("History and charts", "chart-column",
        p("Charts only show data PokeDeals has actually recorded: opportunities as they are found, TCGplayer prices on the days they change, inventory value once a day, and the purchases and sales you enter. Until enough history exists, a chart says what it is waiting for instead of showing invented values.")),
      section("Keyboard shortcuts", "zap",
        ul(h("span", {}, h("kbd", {}, "/"), " focus the search"), h("span", {}, h("kbd", {}, "Esc"), " close a panel or dialog"), h("span", {}, h("kbd", {}, "↑"), " ", h("kbd", {}, "↓"), " ", h("kbd", {}, "Enter"), " move through search suggestions"))),
      section("Troubleshooting", "info",
        ul("“eBay not connected”: add your keys under Integrations.",
          "“Slowed by eBay”: eBay asked for fewer requests; the scanner waits and resumes by itself.",
          "Prices look old: Scanner Status → Refresh prices. The feed publishes once a day (about 20:05 UTC).",
          "A card looks wrongly matched: open it and use “Wrong card?”. The listing is hidden and the report kept locally.",
          "Something else: Scanner Status → Logs shows recent warnings and errors (secrets are removed)."))));
}
