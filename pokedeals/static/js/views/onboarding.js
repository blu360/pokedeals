// First-time onboarding: welcome, connect eBay, who you are, profitability, first watchlist, first scan.
import { ago, api, debounce, field, h, icon, img, money, moneyInput, store, toast } from "../core.js";
import { go, isLive, loadStatus, savePrefs, state } from "../state.js";

const TYPES = [
  ["collector", "Collector", "Find cards for your collection below what they're worth.", { fee_profile: "no-fees", default_sort: "discount" }],
  ["casual", "Casual reseller", "Flip the occasional card for a profit.", { fee_profile: "ebay-us", default_sort: "score" }],
  ["professional", "Professional reseller", "Source inventory every day and track the business.", { fee_profile: "ebay-us", default_sort: "profit", default_view: "table" }],
  ["store", "Trading card store", "Buy for your shop and manage stock.", { fee_profile: "ebay-us", default_sort: "profit", default_view: "table" }],
  ["grading", "Grading-focused", "Find raw cards worth sending for grading.", { fee_profile: "ebay-us", default_sort: "roi" }],
];

export async function render(root) {
  let step = 0;
  const STEPS = 6;
  const box = h("div", { class: "wizard" });
  root.append(box);
  const finish = async () => { await savePrefs({ onboarded: true }); store.set("onboardingDeferred", false); go("dashboard"); };
  const later = () => { store.set("onboardingDeferred", true); go("dashboard"); };
  const nav = (canNext = true, nextText = "Continue") => h("div", { class: "row", style: { marginTop: "24px" } },
    step > 0 ? h("button", { class: "btn ghost", type: "button", on: { click: () => { step--; draw(); } } }, icon("chevron-left"), "Back") : null,
    h("span", { class: "spacer" }),
    h("button", { class: "btn ghost", type: "button", on: { click: step === STEPS - 1 ? finish : () => { step++; draw(); } } }, step === STEPS - 1 ? "Finish" : "Skip this step"),
    canNext ? h("button", { class: "btn primary", type: "button", on: { click: async () => { if (step === STEPS - 1) return finish(); step++; draw(); } } }, nextText, icon("chevron-right")) : null);

  async function draw() {
    const steps = h("div", { class: "steps", role: "progressbar", "aria-valuemin": "1", "aria-valuemax": String(STEPS), "aria-valuenow": String(step + 1) },
      Array.from({ length: STEPS }, (_, i) => h("div", { class: i <= step ? "done" : "" })));
    const card = h("div", { class: "panel", style: { padding: "28px" } });
    box.replaceChildren(steps, card);
    if (step === 0) {
      card.append(h("div", { class: "brand", style: { padding: 0 } }, h("div", { class: "mark" }, "PD"), h("div", {}, h("div", { class: "name" }, "Welcome to PokeDeals"), h("div", { class: "tag" }, "Source smarter. Resell for more."))),
        h("p", { style: { margin: "18px 0 10px", fontSize: "15px" } }, "PokeDeals watches new eBay listings for Pokémon cards, identifies each card, values it against TCGplayer prices in its condition, and works out what you'd make after every fee."),
        h("ul", { class: "sub", style: { paddingLeft: "18px" } }, h("li", {}, "Live opportunities ranked by estimated profit, with the reasoning behind each one."),
          h("li", {}, "Watchlists, alerts, inventory, sales tracking and calculators for grading and bulk lots."),
          h("li", {}, "Open source and runs on your computer with your own free eBay keys. No account, no subscription.")),
        h("p", { class: "sub" }, "This takes about five minutes. You can skip any step and come back later."),
        h("div", { class: "row", style: { marginTop: "24px" } }, h("button", { class: "btn ghost", type: "button", on: { click: later } }, "Set up later"), h("span", { class: "spacer" }),
          h("button", { class: "btn primary", type: "button", on: { click: () => { step++; draw(); } } }, "Get started", icon("chevron-right"))));
      return;
    }
    if (step === 1) {
      await loadStatus();
      const id = h("input", { autocomplete: "off", placeholder: "App ID (Client ID)" });
      const secret = h("input", { type: "password", autocomplete: "new-password", placeholder: "Cert ID (Client Secret)" });
      const msg = h("div", { class: "sub" });
      const connect = h("button", { class: "btn primary", type: "button" }, icon("plug"), "Check and connect");
      connect.addEventListener("click", async () => {
        connect.disabled = true; msg.textContent = "Checking with eBay…";
        try { const r = await api("/api/integrations/ebay", { json: { client_id: id.value, client_secret: secret.value } }); await loadStatus(); toast(`Connected (${r.environment}).`, { kind: "ok" }); step++; draw(); }
        catch (e) { msg.textContent = e.message; } finally { connect.disabled = false; }
      });
      card.append(h("h2", {}, "Connect eBay"), isLive()
        ? h("div", { class: "notice ok", style: { marginTop: "14px" } }, icon("circle-check"), "eBay is already connected. You can continue.")
        : h("div", { class: "stack", style: { marginTop: "14px" } },
            h("p", { class: "sub" }, "PokeDeals reads listings with your own eBay developer keys (free). Sign in at ",
              h("a", { href: "https://developer.ebay.com/my/keys", target: "_blank", rel: "noopener noreferrer" }, "developer.ebay.com/my/keys"),
              ", create a Production keyset, and paste its App ID and Cert ID. They are checked with eBay and stored privately on this computer."),
            h("div", { class: "form-grid" }, field("App ID (Client ID)", id), field("Cert ID (Client Secret)", secret)), h("div", { class: "row" }, connect, msg)),
        nav(isLive()));
      return;
    }
    if (step === 2) {
      let pick = state.prefs.user_type;
      const grid = h("div", { class: "choice-grid" }, TYPES.map(([key, title, text]) => h("button", { class: "choice", type: "button", "aria-pressed": String(pick === key),
        on: { click: async (e) => { pick = key; for (const b of grid.children) b.setAttribute("aria-pressed", "false"); e.currentTarget.setAttribute("aria-pressed", "true");
          const extra = TYPES.find((t) => t[0] === key)[3]; await savePrefs({ user_type: key, ...extra }); if (extra.default_view) store.set("oppView", extra.default_view); } } },
        h("b", {}, title), h("span", { class: "sub" }, text))));
      card.append(h("h2", {}, "How will you use PokeDeals?"), h("p", { class: "sub", style: { margin: "6px 0 16px" } }, "This only sets sensible defaults (fee profile, sorting, layout). Every feature stays available."), grid, nav());
      return;
    }
    if (step === 3) {
      const p = state.prefs;
      const prof = h("select", {}, state.profiles.map((x) => h("option", { value: x.id }, x.name)));
      prof.value = p.fee_profile;
      const minProfit = h("input", { type: "number", class: "num", value: p.tiers.moderate.profit });
      const minRoi = h("input", { type: "number", class: "num", value: p.tiers.moderate.roi });
      const maxCost = moneyInput("max_cost", store.get("oppFilters", {}).max_cost ?? "");
      const zip = h("input", { inputmode: "numeric", maxlength: "5", placeholder: "12345", value: state.status?.buyer_zip || "" });
      const save = async () => {
        try {
          const tiers = { ...p.tiers, moderate: { profit: Math.min(Number(minProfit.value), p.tiers.strong.profit), roi: Math.min(Number(minRoi.value), p.tiers.strong.roi) } };
          await savePrefs({ fee_profile: prof.value, tiers });
          const f = store.get("oppFilters", {}); const mc = maxCost.querySelector("input").value; f.max_cost = mc === "" ? null : Number(mc); store.set("oppFilters", f);
          if (zip.value.trim() && isLive()) await api("/api/settings/zip", { method: "PUT", json: { zip: zip.value.trim() } });
          step++; draw();
        } catch (e) { toast(e.message, { kind: "err" }); }
      };
      card.append(h("h2", {}, "Profitability"), h("p", { class: "sub", style: { margin: "6px 0 16px" } }, "What counts as worth your time. You can change all of this in Settings."),
        h("div", { class: "form-grid" }, field("Selling fee profile", prof, "eBay US uses eBay's published card fees; postage is estimated"),
          field("Smallest profit worth showing ($)", minProfit), field("Smallest ROI worth showing (%)", minRoi),
          field("Most you'd spend on one card", maxCost), field("Your US ZIP (real shipping costs)", zip)),
        h("div", { class: "row", style: { marginTop: "24px" } }, h("button", { class: "btn ghost", type: "button", on: { click: () => { step--; draw(); } } }, icon("chevron-left"), "Back"),
          h("span", { class: "spacer" }), h("button", { class: "btn ghost", type: "button", on: { click: () => { step++; draw(); } } }, "Skip this step"),
          h("button", { class: "btn primary", type: "button", on: { click: save } }, "Save and continue", icon("chevron-right"))));
      return;
    }
    if (step === 4) {
      const lists = (await api("/api/watchlists")).lists;
      const listId = lists[0]?.id;
      const added = h("div", { class: "row" });
      const input = h("input", { type: "search", placeholder: "e.g. charizard base set, umbreon vmax, pikachu 58/102", style: { width: "100%" } });
      const results = h("div", { class: "stack", style: { gap: "4px", marginTop: "8px" } });
      input.addEventListener("input", debounce(async () => {
        const t = input.value.trim();
        if (t.length < 2) { results.replaceChildren(); return; }
        const r = await api("/api/cards?limit=6&q=" + encodeURIComponent(t));
        results.replaceChildren(...r.cards.map((c) => h("div", { class: "row" }, img(c.thumb, "", "thumb-sm"), h("div", {}, h("b", {}, c.name), " ", h("span", { class: "sub" }, `${c.set_name} #${c.local_id} · ${money(c.market_price)}`)),
          h("span", { class: "spacer" }), h("button", { class: "btn xs primary", type: "button", on: { click: async () => {
            await api(`/api/watchlists/${listId}/items/${encodeURIComponent(c.id)}`, { method: "PUT", json: {} });
            added.append(h("span", { class: "badge live" }, icon("star"), c.name)); input.value = ""; results.replaceChildren(); } } }, icon("plus"), "Watch"))));
      }, 220));
      card.append(h("h2", {}, "Your first watchlist"), h("p", { class: "sub", style: { margin: "6px 0 16px" } }, "Add a few cards you'd buy at the right price. Listings for them are flagged, and can alert you."), input, results,
        h("div", { style: { marginTop: "12px" } }, added), nav());
      return;
    }
    if (step === 5) {
      const status = h("div", { class: "sub" });
      const run = h("button", { class: "btn primary", type: "button", disabled: !isLive() || null }, icon("refresh-cw"), "Run the first scan");
      run.addEventListener("click", async () => {
        try { await api("/api/scanner/scan", { method: "POST" }); run.disabled = true; poll(); } catch (e) { status.textContent = e.message; }
      });
      let t = null;
      const poll = async () => {
        try {
          const s = await api("/api/scanner");
          status.textContent = s.job ? "Now: " + s.job : s.last_success_at ? `Done: last scan ${ago(s.last_success_at)}, ${s.opportunities ?? 0} opportunities so far.` : "Starting…";
        } catch {}
        t = setTimeout(poll, 2500);
      };
      card.append(h("h2", {}, "Run your first scan"),
        h("p", { class: "sub", style: { margin: "6px 0 12px" } }, isLive() ? "PokeDeals scans eBay in the background from now on: new listings about every minute, a broad scan every hour. Opportunities appear in Live Opportunities ranked by score; open one to see exactly why it was rated as it was."
          : "eBay isn't connected, so there is nothing to scan yet. You can still explore the card database, track inventory and use the calculators. Connect eBay any time under Integrations."),
        h("div", { class: "row" }, run, status),
        h("div", { class: "notice", style: { marginTop: "16px" } }, icon("info"), "Profits are estimates from market prices and your fee profile, not guarantees. “Needs review” means the price or match couldn't be trusted without a look."),
        nav(true, "Go to the dashboard"));
      return () => clearTimeout(t);
    }
  }
  draw();
}
