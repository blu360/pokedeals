// Settings: appearance, preferences, profitability thresholds, fee profiles, data management, privacy and tools.
import { api, dateStr, download, field, h, icon, modal, money, moneyInput, opts, panel, segmented, select, store, toast, ago, tierBadge } from "../core.js";
import { go, loadPrefs, savePrefs, state } from "../state.js";

export async function render(root) {
  const body = h("div", { class: "stack" });
  root.append(h("div", { class: "page-head" }, h("div", { class: "titles" }, h("h1", {}, "Settings"),
    h("p", {}, "Everything is stored in this app's local database and kept between sessions."))), body);
  const ok = () => toast("Saved.", { kind: "ok", ms: 1500 });
  const fail = (e) => toast(e.message, { kind: "err" });
  const save = (patch) => savePrefs(patch).then(ok).catch(fail);

  async function draw() {
    await loadPrefs();
    const p = state.prefs;
    const [health, backups] = await Promise.all([api("/api/health"), api("/api/backups")]);

    const appearance = panel("Appearance", opts({ icon: "sun" }), h("div", { class: "form-grid" },
      field("Theme", segmented([["dark", "Dark"], ["light", "Light"], ["system", "System"]], p.theme, (v) => save({ theme: v }), "Theme")),
      field("Density", segmented([["comfortable", "Comfortable"], ["compact", "Compact"]], p.density, (v) => save({ density: v }), "Density")),
      field("Default opportunity view", segmented([["grid", "Grid"], ["table", "Table"], ["list", "List"]], p.default_view, (v) => { store.set("oppView", v); save({ default_view: v }); }, "View")),
      field("Default sort", (() => { const s = select("sort", [["score", "Best score"], ["profit", "Net profit"], ["roi", "ROI"], ["margin", "Margin"], ["discount", "Market discount"], ["newest", "Newest"], ["cost", "Lowest cost"], ["confidence", "Match confidence"], ["ending", "Ending soon"]], p.default_sort);
        s.addEventListener("change", () => { const f = store.get("oppFilters", {}); f.sort = s.value; store.set("oppFilters", f); save({ default_sort: s.value }); }); return s; })()),
      field("Currency", h("select", { disabled: true, title: "Every price source is in US dollars" }, h("option", {}, "USD")))));

    const who = select("user_type", [["", "Not set"], ["collector", "Collector"], ["casual", "Casual reseller"], ["professional", "Professional reseller"], ["store", "Trading card store"], ["grading", "Grading-focused reseller"]], p.user_type || "");
    who.addEventListener("change", () => save({ user_type: who.value || null }));

    const profSel = select("fee_profile", state.profiles.map((x) => [x.id, x.name]), p.fee_profile);
    profSel.addEventListener("change", () => save({ fee_profile: profSel.value }));
    const tierInputs = {};
    const tierRows = ["exceptional", "strong", "moderate"].map((t) => {
      const pr = h("input", { type: "number", class: "num", step: "1", value: p.tiers[t].profit, "aria-label": t + " minimum profit" });
      const ro = h("input", { type: "number", class: "num", step: "1", value: p.tiers[t].roi, "aria-label": t + " minimum ROI" });
      tierInputs[t] = { pr, ro };
      return h("tr", {}, h("td", {}, tierBadge(t)), h("td", {}, h("div", { class: "input-prefix" }, h("span", {}, "$"), pr)), h("td", {}, ro));
    });
    const floor = h("input", { type: "number", class: "num", step: "1", min: "-100", max: "0", value: p.fair_roi_floor });
    const spread = h("input", { type: "number", class: "num", step: "1", min: "0", max: "90", value: p.scenario_spread });
    const stale = h("input", { type: "number", class: "num", step: "1", min: "1", max: "60", value: p.stale_price_days });
    const basis = select("tier_basis", [["conservative", "Conservative scenario (recommended)"], ["expected", "Expected scenario"]], p.tier_basis || "conservative");
    const saveThresholds = h("button", { class: "btn primary", type: "button", on: { click: () => save({
      tiers: Object.fromEntries(Object.entries(tierInputs).map(([t, x]) => [t, { profit: Number(x.pr.value), roi: Number(x.ro.value) }])),
      fair_roi_floor: Number(floor.value), scenario_spread: Number(spread.value), stale_price_days: Number(stale.value), tier_basis: basis.value }) } }, "Save thresholds");
    const profitability = panel("Profitability", opts({ icon: "calculator" }), h("div", { class: "stack" },
      h("div", { class: "form-grid" }, field("Selling fee profile", profSel, "Used for every profit estimate"), field("You are a…", who, "Only used to suggest presets; every feature stays available")),
      h("div", {}, h("div", { class: "lbl", style: { marginBottom: "6px" } }, "Opportunity tiers: a listing reaches a tier when both its estimated net profit and its ROI clear the bar"),
        h("table", { class: "t", style: { maxWidth: "520px" } }, h("thead", {}, h("tr", {}, h("th", {}, "Tier"), h("th", {}, "Min. profit"), h("th", {}, "Min. ROI (%)"))), h("tbody", {}, tierRows))),
      h("div", { class: "form-grid" }, field("Fair price down to ROI (%)", floor, "Below this, a listing is Overpriced"),
        field("Scenario spread (%)", spread, "Conservative / optimistic resale = expected − / + this"),
        field("Flag prices older than (days)", stale),
        field("Rate tiers on", basis, "Conservative rates on resale minus the spread, so fewer but safer opportunities")),
      h("div", {}, saveThresholds)));

    const profiles = panel("Fee profiles", opts({ icon: "percent", actions: h("button", { class: "btn sm", type: "button", on: { click: () => profileDialog({ name: "My profile", selling_fee_pct: 0, shipping_tiers: [{ upto: null, cost: 0 }] }) } }, icon("plus"), "New profile") }),
      h("table", { class: "t" }, h("tbody", {}, state.profiles.map((x) => h("tr", {},
        h("td", {}, h("b", {}, x.name), x.id === p.fee_profile ? h("span", { class: "badge live", style: { marginLeft: "6px" } }, "in use") : null, h("div", { class: "sub" }, x.note || "")),
        h("td", { class: "sub" }, `${x.selling_fee_pct}% + ${money(x.fixed_fee)} per order · shipping from ${money(x.shipping_tiers[0]?.cost)} · packaging ${money(x.packaging)}`),
        h("td", {}, h("div", { class: "row", style: { flexWrap: "nowrap" } },
          h("button", { class: "btn xs", type: "button", on: { click: () => profileDialog({ ...x, id: undefined, name: x.name + " (copy)" }) } }, icon("copy"), "Duplicate"),
          x.builtin ? null : h("button", { class: "btn xs", type: "button", on: { click: () => profileDialog(x) } }, icon("pencil"), "Edit"),
          x.builtin ? null : h("button", { class: "btn xs ghost", type: "button", "aria-label": "Delete profile", on: { click: async () => {
            await api("/api/fee-profiles/" + encodeURIComponent(x.id), { method: "DELETE" }); toast("Deleted.", { kind: "ok" }); draw(); } } }, icon("trash-2")))))))));

    const backupRows = backups.backups.length ? h("table", { class: "t" }, h("tbody", {}, backups.backups.slice(0, 8).map((b) => h("tr", {},
      h("td", {}, new Date(b.made_at).toLocaleString()), h("td", { class: "sub" }, `${(b.bytes / 1024).toFixed(1)} KB`),
      h("td", {}, h("button", { class: "btn xs", type: "button", on: { click: () => modal({ title: "Restore backup", confirm: "Restore",
        body: h("p", {}, `Add back the watchlists, inventory, sales, presets and settings from ${new Date(b.made_at).toLocaleString()}? Nothing is deleted; rows that already exist are left as they are.`),
        onConfirm: async () => { const r = await api("/api/backups/restore", { json: { name: b.name } }); toast("Restored: " + Object.entries(r.restored).map(([k, v]) => `${k} ${v}`).join(", "), { kind: "ok", ms: 8000 }); } }) } }, icon("rotate-ccw"), "Restore"))))))
      : h("p", { class: "sub" }, "No backups yet.");
    const data = panel("Data management", opts({ icon: "database" }), h("div", { class: "stack" },
      h("p", { class: "sub" }, "A backup of your watchlists, inventory, sales, presets and settings is made once a day (data/backups). The card catalogue downloads again when needed, so it isn't included. Secrets (keys, passwords) are never in a backup."),
      h("div", { class: "row" },
        h("button", { class: "btn", type: "button", on: { click: async () => { await api("/api/backup", { method: "POST" }); toast("Backup made.", { kind: "ok" }); draw(); } } }, icon("save"), "Back up now"),
        h("button", { class: "btn", type: "button", on: { click: () => download("/api/data/export") } }, icon("download"), "Export all my data (JSON)"),
        h("button", { class: "btn", type: "button", on: { click: () => download("/api/inventory/export.csv") } }, icon("download"), "Inventory CSV"),
        h("button", { class: "btn", type: "button", on: { click: () => download("/api/sales/export.csv") } }, icon("download"), "Sales CSV"),
        h("span", { class: "spacer" }),
        h("button", { class: "btn danger", type: "button", on: { click: deleteAll } }, icon("trash-2"), "Delete my data")),
      backupRows));

    const up = health.update;
    const privacy = panel("Privacy and security", opts({ icon: "lock" }), h("ul", { class: "sub", style: { margin: 0, paddingLeft: "18px" } },
      h("li", {}, "PokeDeals runs on your computer and answers only requests addressed to it (localhost). To use it from another device, set POKEDEALS_ALLOWED_HOSTS and POKEDEALS_ACCESS_TOKEN; without a token other devices are refused."),
      h("li", {}, "eBay keys, notification passwords, webhook addresses and tokens are kept in your operating system's keyring (or an owner-only file) and are never shown in the page, logs or backups."),
      h("li", {}, "No telemetry. Outside requests go only to eBay, TCGdex, tcgcsv.com, TCGplayer, the notification services you turn on, and once a day GitHub to look for updates."),
      h("li", {}, "Listing titles and images are third-party content: the page never runs them as code, and links only open https addresses.")));

    const tryTitle = h("input", { placeholder: "Charizard 4/102 Base Set Holo NM", style: { width: "100%" } });
    const tryPrice = moneyInput("price", "250").querySelector("input");
    const tryOut = h("div", { class: "sub" });
    const advanced = panel("Advanced", opts({ icon: "sliders-horizontal" }), h("div", { class: "stack" },
      h("div", {}, h("b", {}, "Try a listing"), h("p", { class: "sub" }, "Paste an eBay title and price to see how it is read, matched and valued."),
        h("div", { class: "row", style: { marginTop: "6px" } }, h("div", { style: { flex: 1, minWidth: "260px" } }, tryTitle), h("div", { class: "input-prefix", style: { width: "120px" } }, h("span", {}, "$"), tryPrice),
          h("button", { class: "btn", type: "button", on: { click: async () => {
            try {
              const r = await api("/api/evaluate", { json: { title: tryTitle.value || tryTitle.placeholder, price: Number(tryPrice.value) || 0, shipping: 0 } });
              tryOut.replaceChildren(r.card ? `Matched ${r.card.name} · ${r.card.set} #${r.card.number} (${r.card.variant}) · worth ${money(r.valuation.fair_value)} as ${r.valuation.condition} · ${r.label} — ${r.why}` : `Not valued: ${r.why}`);
            } catch (e) { tryOut.textContent = e.message; } } } }, "Evaluate")), tryOut),
      h("div", { class: "divider" }),
      h("div", { class: "row" }, h("b", {}, "Updates"), h("span", { class: "sub" }, !up ? "not checked yet" : up.behind > 0 ? `${up.behind} update(s) available: run “python start.py update”` : up.behind === 0 ? "you are on the latest version" : `could not check (${up.error})`)),
      h("div", { class: "row" }, h("b", {}, "Onboarding"), h("span", { class: "sub" }, "Walk through the setup steps again."), h("span", { class: "spacer" }),
        h("button", { class: "btn sm", type: "button", on: { click: () => { store.set("onboardingDeferred", false); savePrefs({ onboarded: false }).then(() => go("welcome")); } } }, "Restart onboarding")),
      h("p", { class: "sub" }, "Scanner intervals, the daily eBay budget and other technical settings live in pokedeals/config.py.")));

    body.replaceChildren(appearance, profitability, profiles, data, privacy, advanced);
  }

  function profileDialog(x) {
    const rows = h("tbody", {});
    const addTier = (t = { upto: "", cost: "", label: "" }) => {
      const tr = h("tr", {}, h("td", {}, h("input", { type: "number", class: "num", value: t.upto ?? "", placeholder: "no limit", step: "0.01", "aria-label": "Up to resale price" })),
        h("td", {}, h("input", { type: "number", class: "num", value: t.cost, step: "0.01", min: "0", "aria-label": "Shipping cost" })),
        h("td", {}, h("input", { value: t.label || "", "aria-label": "Label" })),
        h("td", {}, h("button", { class: "btn xs ghost", type: "button", "aria-label": "Remove tier", on: { click: () => tr.remove() } }, icon("x"))));
      rows.append(tr);
    };
    for (const t of x.shipping_tiers || [{ upto: null, cost: 0 }]) addTier(t);
    const num = (name, label, v, hint) => field(label, h("input", { name, type: "number", step: "0.01", min: "0", class: "num", value: v ?? "" }), hint);
    modal({ title: x.id ? "Edit fee profile" : "New fee profile", wide: true, confirm: "Save profile",
      body: h("div", { class: "stack" },
        h("div", { class: "form-grid" }, field("Name", h("input", { name: "name", value: x.name, maxlength: "60", required: true })),
          num("selling_fee_pct", "Selling fee (%)", x.selling_fee_pct), num("selling_fee_cap", "…applies up to ($)", x.selling_fee_cap, "blank = no cap"),
          num("selling_fee_pct_above_cap", "Fee above the cap (%)", x.selling_fee_pct_above_cap), num("fixed_fee", "Fixed fee per order ($)", x.fixed_fee),
          num("fixed_fee_small", "Fixed fee for small orders ($)", x.fixed_fee_small, "blank = same as above"), num("small_order_threshold", "Small order up to ($)", x.small_order_threshold),
          num("payment_fee_pct", "Payment fee (%)", x.payment_fee_pct), num("payment_fee_fixed", "Payment fee fixed ($)", x.payment_fee_fixed),
          num("promo_fee_pct", "Promoted listing (%)", x.promo_fee_pct), num("packaging", "Packaging ($)", x.packaging), num("insurance_pct", "Insurance (% of sale)", x.insurance_pct),
          num("purchase_tax_pct", "Tax when buying (%)", x.purchase_tax_pct), num("import_duty_pct", "Import duty, foreign sellers (%)", x.import_duty_pct)),
        h("div", {}, h("div", { class: "row" }, h("b", {}, "Outbound shipping by resale price"), h("span", { class: "spacer" }), h("button", { class: "btn xs", type: "button", on: { click: () => addTier() } }, icon("plus"), "Add tier")),
          h("table", { class: "t" }, h("thead", {}, h("tr", {}, h("th", {}, "Up to resale ($)"), h("th", {}, "Cost ($)"), h("th", {}, "Label"), h("th", {}))), rows))),
      onConfirm: async (form) => {
        const data = { id: x.id, name: form.elements.name.value, note: x.note && !x.builtin ? x.note : "" };
        for (const el of form.elements) if (el.name && el.name !== "name") data[el.name] = el.value === "" ? null : Number(el.value);
        for (const k of Object.keys(data)) if (data[k] === null && !["selling_fee_cap", "fixed_fee_small", "id"].includes(k)) data[k] = 0;
        data.shipping_tiers = [...rows.children].map((tr) => { const i = tr.querySelectorAll("input"); return { upto: i[0].value === "" ? null : Number(i[0].value), cost: Number(i[1].value) || 0, label: i[2].value }; });
        await api("/api/fee-profiles", { json: data });
        toast("Profile saved.", { kind: "ok" });
        draw();
      } });
  }
  function deleteAll() {
    modal({ title: "Delete my data", danger: true, confirm: "Delete everything",
      body: h("div", { class: "stack" }, h("p", {}, "This deletes your inventory, sales, watchlists, presets, saved opportunities, alerts and preferences from this computer. The card catalogue and the scanner's listings stay. Daily backups are not deleted."),
        field("Type DELETE MY DATA to confirm", h("input", { name: "confirm", autocomplete: "off" }))),
      onConfirm: async (form) => { await api("/api/data/delete", { json: { confirm: form.elements.confirm.value } }); toast("Your data was deleted.", { kind: "ok" }); draw(); } });
  }
  draw().catch((e) => body.replaceChildren(h("div", { class: "notice bad" }, e.message)));
}
