// Profit calculator, grading calculator and bulk lot analyzer. All results come from the server's profit engine.
import { api, debounce, field, h, icon, kpi, money, moneyInput, opts, panel, pct, profitClass, select } from "../core.js";
import { state } from "../state.js";

export async function render(root, { parts, params }) {
  const which = parts[1] || "profit";
  if (which === "grading") return grading(root);
  if (which === "lot") return lot(root);
  return profit(root, params);
}
const profileSel = () => select("profile", state.profiles.map((p) => [p.id, p.name]), state.prefs.fee_profile);
const n = (el) => (el.value === "" ? null : Number(el.value));
const breakdownTable = (rows) => h("table", { class: "breakdown" }, h("tbody", {}, rows.filter(Boolean).map(([k, v, cls = ""]) => h("tr", { class: cls }, h("td", {}, k), h("td", {}, v)))));

// ---- profit ----
function profit(root, params) {
  const f = {};
  const inp = (k, v) => (f[k] = moneyInput(k, v)).querySelector("input");
  const purchase = inp("purchase_price", params.get("purchase") ?? ""), ship = inp("shipping", params.get("shipping") ?? ""),
    resale = inp("resale_price", params.get("resale") ?? ""), grading = inp("grading", ""), otherA = inp("other_acquisition", ""), otherS = inp("other_selling", "");
  const targetP = h("input", { type: "number", class: "num", step: "1", placeholder: "e.g. 20" });
  const targetR = h("input", { type: "number", class: "num", step: "1", placeholder: "e.g. 30" });
  const prof = profileSel();
  const intl = h("input", { type: "checkbox" });
  const out = h("div", { class: "stack" }, h("p", { class: "sub" }, "Enter a purchase price and a resale price."));
  const calc = debounce(async () => {
    if (purchase.value === "" || resale.value === "") return;
    try {
      const r = await api("/api/calc/profit", { json: { purchase_price: n(purchase), resale_price: n(resale), shipping: n(ship), grading: n(grading),
        other_acquisition: n(otherA), other_selling: n(otherS), profile: prof.value, international: intl.checked, target_profit: n(targetP), target_roi: n(targetR) } });
      const s = r.selling.items, a = r.acquisition.items;
      out.replaceChildren(
        h("div", { class: "kpis" }, kpi("wallet", "Net profit", money(r.net_profit, { sign: true }), null, { accent: true, cls: profitClass(r.net_profit) }),
          kpi("percent", "ROI", pct(r.roi, 1), null, { cls: profitClass(r.roi) }), kpi("gauge", "Margin", pct(r.margin, 1)),
          kpi("tag", "Break-even resale", money(r.break_even), "recovers every cost"),
          kpi("shopping-cart", "Max purchase price", r.max_purchase_price == null ? "—" : money(r.max_purchase_price),
            targetP.value || targetR.value ? "to reach your target" : "to break even (set a target)")),
        h("div", { class: "grid cols-2" },
          panel("Acquisition", opts({ icon: "shopping-cart" }), breakdownTable([["Purchase price", money(a.price)], ["Shipping", money(a.shipping)],
            a.tax ? ["Tax", money(a.tax)] : null, a.duty ? ["Import duty", money(a.duty)] : null, a.grading ? ["Grading", money(a.grading)] : null,
            a.other ? ["Other", money(a.other)] : null, ["Total acquisition cost", money(r.acquisition.total), "total"]])),
          panel("Resale", opts({ icon: "store", sub: r.profile_name }), breakdownTable([["Resale price", money(r.resale_price)],
            ["− Selling fee", money(-s.selling_fee), "minus"], ["− Order fee", money(-s.fixed_fee), "minus"], s.payment_fee ? ["− Payment fee", money(-s.payment_fee), "minus"] : null,
            s.promo_fee ? ["− Promoted listing", money(-s.promo_fee), "minus"] : null, ["− Shipping" + (r.selling.shipping_label ? ` (${r.selling.shipping_label})` : ""), money(-s.shipping), "minus"],
            ["− Packaging", money(-s.packaging), "minus"], s.insurance ? ["− Insurance", money(-s.insurance), "minus"] : null, s.other ? ["− Other", money(-s.other), "minus"] : null,
            ["Net resale proceeds", money(r.net_proceeds), "total"], ["− Acquisition cost", money(-r.acquisition.total), "minus"],
            ["Net profit", money(r.net_profit, { sign: true }), "total"]]))),
        h("p", { class: "sub" }, "Fees come from the selected fee profile (edit profiles in Settings). Marketplaces change their fees: check before relying on these numbers."));
    } catch (e) { out.replaceChildren(h("div", { class: "notice bad" }, e.message)); }
  }, 200);
  for (const el of [purchase, ship, resale, grading, otherA, otherS, targetP, targetR]) el.addEventListener("input", calc);
  prof.addEventListener("change", calc); intl.addEventListener("change", calc);
  root.append(h("div", { class: "page-head" }, h("div", { class: "titles" }, h("h1", {}, "Profit Calculator"),
      h("p", {}, "What a flip leaves you with after every fee, and the most you can pay to hit your target."))),
    h("div", { class: "grid side" },
      panel("Inputs", opts({ icon: "calculator" }), h("div", { class: "form-grid" },
        field("Purchase price", f.purchase_price), field("Shipping to you", f.shipping), field("Estimated resale price", f.resale_price),
        field("Grading costs", f.grading), field("Other acquisition costs", f.other_acquisition), field("Other selling costs", f.other_selling),
        field("Fee profile", prof), field("Target profit ($)", targetP), field("Target ROI (%)", targetR),
        h("label", { class: "check" }, intl, "Bought from abroad (import duty)"))),
      out));
  calc();
}

// ---- grading ----
function grading(root) {
  const f = {};
  const inp = (k, v = "") => (f[k] = moneyInput(k, v)).querySelector("input");
  const rawCost = inp("raw_cost"), rawValue = inp("raw_value"), fee = inp("grading_fee", "25"), shipTo = inp("ship_to_grader"), ret = inp("return_shipping"),
    ins = inp("insurance"), other = inp("other_costs");
  const target = h("input", { type: "number", class: "num", step: "1", placeholder: "0" });
  const prof = profileSel();
  const rows = h("tbody", {});
  const sumNote = h("span", { class: "sub" });
  const addGrade = (label = "", value = "", p = "") => {
    const tr = h("tr", {}, h("td", {}, h("input", { value: label, placeholder: "PSA 10", "aria-label": "Grade", style: { width: "100%" } })),
      h("td", {}, h("input", { type: "number", class: "num", value, step: "0.01", min: "0", "aria-label": "Graded value", style: { width: "100%" } })),
      h("td", {}, h("input", { type: "number", class: "num", value: p, step: "1", min: "0", max: "100", "aria-label": "Probability %", style: { width: "100%" } })),
      h("td", {}, h("button", { class: "btn xs ghost", type: "button", "aria-label": "Remove grade", on: { click: () => { tr.remove(); calc(); } } }, icon("x"))));
    for (const el of tr.querySelectorAll("input")) el.addEventListener("input", () => calc());
    rows.append(tr);
  };
  [["PSA 10", "", "15"], ["PSA 9", "", "45"], ["PSA 8", "", "30"], ["PSA 7 or lower", "", "10"]].forEach((g) => addGrade(...g));
  const out = h("div", { class: "stack" }, h("p", { class: "sub" }, "Fill in the raw price and what each grade sells for."));
  const calc = debounce(async () => {
    const grades = [...rows.children].map((tr) => { const i = tr.querySelectorAll("input"); return { label: i[0].value, value: i[1].value, probability: i[2].value }; });
    const sum = grades.reduce((s, g) => s + (Number(g.probability) || 0), 0);
    sumNote.textContent = `Probabilities add up to ${sum}%` + (Math.abs(sum - 100) > 0.5 ? " (must be 100%)" : "");
    sumNote.className = Math.abs(sum - 100) > 0.5 ? "neg" : "sub";
    if (rawCost.value === "" || grades.some((g) => g.value === "")) return;
    try {
      const r = await api("/api/calc/grading", { json: { raw_cost: n(rawCost), raw_value: n(rawValue), grading_fee: n(fee), ship_to_grader: n(shipTo),
        return_shipping: n(ret), insurance: n(ins), other_costs: n(other), target_profit: n(target), profile: prof.value, grades } });
      out.replaceChildren(
        h("div", { class: "kpis" }, kpi("wallet", "Expected profit", money(r.expected_profit, { sign: true }), "probability-weighted", { accent: true, cls: profitClass(r.expected_profit) }),
          kpi("percent", "Expected ROI", pct(r.expected_roi, 1)), kpi("package", "Total investment", money(r.investment), `${money(r.grading_costs)} of it grading`),
          kpi("tag", "Break-even graded value", money(r.break_even_graded_value)),
          kpi("arrow-down-right", "Downside", money(r.worst_case.profit, { sign: true }), "if it grades " + r.worst_case.label, { cls: profitClass(r.worst_case.profit) }),
          kpi("shopping-cart", "Max raw price", money(r.max_raw_price), target.value ? "for your target profit" : "to break even on average")),
        r.raw_sale_profit != null ? h("div", { class: "notice" + (r.grading_advantage > 0 ? " ok" : " warn") }, icon("info"),
          `Selling raw instead: ${money(r.raw_sale_profit, { sign: true })}. Grading ${r.grading_advantage >= 0 ? "adds" : "costs"} ${money(Math.abs(r.grading_advantage))} on average.`) : null,
        panel("By grade", opts({ icon: "award", flush: true }), h("table", { class: "t" }, h("thead", {}, h("tr", {}, ["Grade", "Value", "Chance", "Net proceeds", "Profit", "ROI"].map((t, i) => h("th", { class: i ? "num" : "" }, t)))),
          h("tbody", {}, r.grades.map((g) => h("tr", {}, h("td", {}, g.label), h("td", { class: "num" }, money(g.value)), h("td", { class: "num" }, pct(g.probability)),
            h("td", { class: "num" }, money(g.net_proceeds)), h("td", { class: "num " + profitClass(g.profit) }, money(g.profit, { sign: true })), h("td", { class: "num" }, pct(g.roi))))))),
        h("p", { class: "sub" }, "Grade chances are your own estimates: PokeDeals does not predict grades. Graded values should come from recent sales you trust."));
    } catch (e) { out.replaceChildren(h("div", { class: "notice bad" }, e.message)); }
  }, 250);
  for (const el of [rawCost, rawValue, fee, shipTo, ret, ins, other, target]) el.addEventListener("input", calc);
  prof.addEventListener("change", calc);
  root.append(h("div", { class: "page-head" }, h("div", { class: "titles" }, h("h1", {}, "Grading Calculator"),
      h("p", {}, "Is sending a raw card to PSA, CGC or BGS worth it? Expected profit across your own grade estimates, next to simply selling it raw."))),
    h("div", { class: "grid side" },
      h("div", { class: "stack" },
        panel("The card", opts({ icon: "package" }), h("div", { class: "form-grid" }, field("Raw acquisition price", f.raw_cost), field("Raw market value", f.raw_value, "to compare with selling raw"),
          field("Grading fee", f.grading_fee), field("Shipping to grader", f.ship_to_grader), field("Return shipping", f.return_shipping), field("Insurance", f.insurance),
          field("Other costs", f.other_costs), field("Selling fee profile", prof), field("Target profit ($)", target))),
        panel("Grades", opts({ icon: "award", actions: h("button", { class: "btn sm", type: "button", on: { click: () => { addGrade(); } } }, icon("plus"), "Add grade") }),
          h("table", { class: "t" }, h("thead", {}, h("tr", {}, h("th", {}, "Grade"), h("th", {}, "Graded value ($)"), h("th", {}, "Chance (%)"), h("th", {}))), rows), sumNote)),
      out));
  calc();
}

// ---- lot ----
function lot(root) {
  const f = {};
  const asking = (f.asking = moneyInput("asking_price", "")).querySelector("input");
  const ship = (f.ship = moneyInput("shipping", "")).querySelector("input");
  const pctIn = (v) => h("input", { type: "number", class: "num", value: v, min: "0", max: "90", step: "1" });
  const haircut = pctIn("10"), lowConf = pctIn("15"), unsell = pctIn("5");
  const targetP = h("input", { type: "number", class: "num", step: "1", placeholder: "e.g. 50" });
  const targetR = h("input", { type: "number", class: "num", step: "1", placeholder: "e.g. 30" });
  const prof = profileSel();
  const rows = h("tbody", {});
  const out = h("div", { class: "stack" }, h("p", { class: "sub" }, "Add the cards in the lot and its asking price."));
  const addRow = (it = {}) => {
    const name = h("input", { value: it.name || "", placeholder: "Card", "aria-label": "Card name", style: { width: "100%" } });
    const qty = h("input", { type: "number", class: "num", value: it.quantity || 1, min: "1", "aria-label": "Quantity", style: { width: "64px" } });
    const cond = select("cond", [["", "—"], ["NM", "NM"], ["LP", "LP"], ["MP", "MP"], ["HP", "HP"], ["DMG", "DMG"]], it.condition || "");
    const value = h("input", { type: "number", class: "num", value: it.value ?? "", step: "0.01", min: "0", "aria-label": "Value each", style: { width: "96px" } });
    const conf = select("conf", [["high", "High"], ["medium", "Medium"], ["low", "Low"]], it.confidence || "medium");
    const tr = h("tr", { "data-card": it.card_id || "" }, h("td", {}, name), h("td", {}, qty), h("td", {}, cond), h("td", {}, value), h("td", {}, conf),
      h("td", {}, h("button", { class: "btn xs ghost", type: "button", "aria-label": "Remove", on: { click: () => { tr.remove(); calc(); } } }, icon("x"))));
    for (const el of [name, qty, value]) el.addEventListener("input", calc);
    for (const el of [cond, conf]) el.addEventListener("change", calc);
    rows.append(tr);
  };
  const finder = h("input", { type: "search", placeholder: "Add from the catalogue: name or number", "aria-label": "Find a card" });
  const found = h("div", { class: "stack", style: { gap: "2px" } });
  finder.addEventListener("input", debounce(async () => {
    const t = finder.value.trim();
    if (t.length < 2) { found.replaceChildren(); return; }
    const r = await api("/api/cards?limit=6&q=" + encodeURIComponent(t));
    found.replaceChildren(...r.cards.map((c) => h("button", { class: "btn sm ghost", type: "button", style: { justifyContent: "flex-start" }, on: { click: () => {
      addRow({ name: `${c.name} · ${c.set_name} #${c.local_id}`, value: c.market_price, card_id: c.id, confidence: c.market_price ? "high" : "low" });
      found.replaceChildren(); finder.value = ""; calc(); } } }, `${c.name} · ${c.set_name} #${c.local_id} · ${money(c.market_price)}`)));
  }, 200));
  const csv = h("input", { type: "file", accept: ".csv,text/csv", "aria-label": "Import lines from CSV" });
  csv.addEventListener("change", async () => {
    const text = await csv.files[0].text();
    const lines = text.split(/\r?\n/).filter(Boolean);
    const head = lines.shift().toLowerCase().split(",").map((s) => s.trim());
    for (const line of lines.slice(0, 1000)) {
      const cells = line.split(",");
      const rec = Object.fromEntries(head.map((k, i) => [k, (cells[i] || "").trim()]));
      addRow({ name: rec.name, quantity: rec.quantity || 1, value: rec.value, condition: (rec.condition || "").toUpperCase(), confidence: (rec.confidence || "medium").toLowerCase() });
    }
    calc();
  });
  const calc = debounce(async () => {
    const items = [...rows.children].map((tr) => { const i = tr.querySelectorAll("input, select");
      return { name: i[0].value, quantity: i[1].value, condition: i[2].value, value: i[3].value, confidence: i[4].value, card_id: tr.dataset.card || null }; })
      .filter((x) => x.value !== "");
    if (asking.value === "" || !items.length) return;
    try {
      const r = await api("/api/calc/lot", { json: { asking_price: n(asking), shipping: n(ship), haircut_pct: n(haircut), low_confidence_pct: n(lowConf),
        unsellable_pct: n(unsell), target_profit: n(targetP), target_roi: n(targetR), profile: prof.value, items } });
      out.replaceChildren(
        h("div", { class: "kpis" }, kpi("wallet", "Estimated profit", money(r.profit, { sign: true }), null, { accent: true, cls: profitClass(r.profit) }),
          kpi("percent", "ROI", pct(r.roi, 1)), kpi("tag", "Market value (raw)", money(r.aggregate_value), `${r.copies} cards`),
          kpi("gauge", "Conservative value", money(r.adjusted_value), "after your adjustments"), kpi("store", "Net proceeds", money(r.net_proceeds), "after selling costs and unsellables"),
          kpi("shopping-cart", "Max price to offer", money(r.max_price), targetP.value || targetR.value ? "for your target" : "to break even")),
        panel("Lines", opts({ icon: "layers", flush: true }), h("table", { class: "t" }, h("thead", {}, h("tr", {}, ["Card", "Qty", "Value", "Adjusted", "Net each", "Net total"].map((t, i) => h("th", { class: i ? "num" : "" }, t)))),
          h("tbody", {}, r.items.map((x) => h("tr", {}, h("td", {}, x.name, x.confidence === "low" ? h("span", { class: "badge risk", style: { marginLeft: "6px" } }, "low confidence") : null),
            h("td", { class: "num" }, x.quantity), h("td", { class: "num" }, money(x.value)), h("td", { class: "num" }, money(x.adjusted_value)),
            h("td", { class: "num" + (x.net_each === 0 ? " neg" : "") }, money(x.net_each)), h("td", { class: "num" }, money(x.net_total))))))),
        h("p", { class: "sub" }, `Assumptions: values cut ${r.assumptions.haircut_pct}%, low-confidence lines a further ${r.assumptions.low_confidence_pct}%, ${r.assumptions.unsellable_pct}% of copies assumed unsellable, selling costs from “${r.assumptions.profile}”. A card worth less than its selling costs counts as $0.`));
    } catch (e) { out.replaceChildren(h("div", { class: "notice bad" }, e.message)); }
  }, 250);
  for (const el of [asking, ship, haircut, lowConf, unsell, targetP, targetR]) el.addEventListener("input", calc);
  prof.addEventListener("change", calc);
  addRow();
  root.append(h("div", { class: "page-head" }, h("div", { class: "titles" }, h("h1", {}, "Bulk Lot Analyzer"),
      h("p", {}, "Value a collection or multi-card lot conservatively, and find the most you should offer."))),
    h("div", { class: "grid side" },
      h("div", { class: "stack" },
        panel("The lot", opts({ icon: "layers" }), h("div", { class: "form-grid" }, field("Asking price", f.asking), field("Shipping", f.ship),
          field("Conservative cut (%)", haircut), field("Extra cut, low confidence (%)", lowConf), field("Unsellable share (%)", unsell),
          field("Selling fee profile", prof), field("Target profit ($)", targetP), field("Target ROI (%)", targetR))),
        panel("Cards", opts({ icon: "package", actions: h("div", { class: "row" }, h("label", { class: "btn sm", title: "CSV with columns name, quantity, value, condition, confidence" }, icon("upload"), "CSV", h("span", { class: "sr-only" }, "Import CSV"), csv),
          h("button", { class: "btn sm", type: "button", on: { click: () => addRow() } }, icon("plus"), "Add line")) }),
          h("div", { class: "stack" }, finder, found, h("div", { class: "table-wrap" }, h("table", { class: "t" },
            h("thead", {}, h("tr", {}, ["Card", "Qty", "Cond.", "Value each ($)", "Confidence", ""].map((t) => h("th", {}, t)))), rows))))),
      out));
  csv.style.display = "none";
}
