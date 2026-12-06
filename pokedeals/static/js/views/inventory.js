// Inventory: what you hold, what it cost, what it is estimated to be worth; add, edit, sell, import, export.
import {
  api, debounce, download, emptyState, field, h, icon, img, kpi, modal, money, moneyInput, num, opts, panel, plural,
  profitClass, select, toast, today,
} from "../core.js";
import { portfolioPanel } from "../portfolio.js";
import { state } from "../state.js";

export const STATUS = [["purchased", "Purchased"], ["in_transit", "In transit"], ["received", "Received"], ["awaiting_grading", "Awaiting grading"],
  ["submitted_grading", "Submitted for grading"], ["ready", "Ready to list"], ["listed", "Listed"], ["sold", "Sold"], ["returned", "Returned"],
  ["collection", "Personal collection"]];
const COND = [["", "—"], ["NM", "Near Mint"], ["LP", "Lightly Played"], ["MP", "Moderately Played"], ["HP", "Heavily Played"], ["DMG", "Damaged"]];

export async function render(root, { params }) {
  let q = "", status = "held", sort = "recent", items = [], total = 0;
  const selected = new Set();
  const kpis = h("div", { class: "kpis" });
  const tableBox = h("div", {});
  const bulk = h("div", { class: "row" });
  const search = h("input", { type: "search", placeholder: "Search name, set, location, notes", "aria-label": "Search inventory" });
  const statusSel = select("status", [["held", "Held (not sold)"], ["", "All items"], ...STATUS], status);
  const sortSel = select("sort", [["recent", "Newest purchases"], ["oldest", "Oldest purchases"], ["cost", "Highest cost"], ["name", "Name"]], sort);
  root.append(h("div", { class: "page-head" }, h("div", { class: "titles" }, h("h1", {}, "Inventory"),
      h("p", {}, "Track what you bought and what it's estimated to be worth. Estimates use TCGplayer prices; realized profit comes only from recorded sales.")),
      h("div", { class: "actions" },
        h("button", { class: "btn", type: "button", on: { click: importDialog } }, icon("upload"), "Import CSV"),
        h("button", { class: "btn", type: "button", on: { click: () => download("/api/inventory/export.csv") } }, icon("download"), "Export CSV"),
        h("button", { class: "btn primary", type: "button", on: { click: () => itemDialog() } }, icon("plus"), "Add item"))),
    h("div", { class: "stack" }, portfolioPanel({ scope: state.prefs?.user_type === "collector" ? "collection" : "business" }), kpis,
      h("div", { class: "filters" }, h("div", { class: "field grow" }, h("label", {}, "Search"), search),
        h("div", { class: "field", style: { width: "200px" } }, h("label", {}, "Status"), statusSel),
        h("div", { class: "field", style: { width: "180px" } }, h("label", {}, "Sort"), sortSel)),
      bulk, tableBox));
  search.addEventListener("input", debounce(() => { q = search.value; load(); }, 220));
  statusSel.addEventListener("change", () => { status = statusSel.value; load(); });
  sortSel.addEventListener("change", () => { sort = sortSel.value; load(); });

  async function loadSummary() {
    const s = await api("/api/inventory/summary");
    const aging = Object.entries(s.aging).map(([k, v]) => `${k} d: ${v}`).join(" · ");
    kpis.replaceChildren(
      kpi("package", "Held", plural(s.copies, "copy", "copies"), `${s.items} line(s)`),
      kpi("wallet", "Cost basis (held)", money(s.cost), "capital tied up"),
      kpi("tag", "Estimated value", money(s.estimated_value), s.unvalued_items ? `${s.unvalued_items} item(s) have no estimate` : "TCGplayer market, condition-adjusted", { estimate: true }),
      kpi("trending-up", "Unrealized gain", money(s.unrealized, { sign: true }), "valued items only", { estimate: true, cls: profitClass(s.unrealized) }),
      kpi("dollar-sign", "Realized profit", money(s.realized_profit, { sign: true }), `${plural(s.sales, "sale")}${s.realized_roi != null ? " · ROI " + s.realized_roi.toFixed(0) + "%" : ""}`, { cls: profitClass(s.realized_profit) }),
      kpi("clock", "Inventory age", aging || "—", "copies by days held"));
  }
  async function load() {
    const r = await api(`/api/inventory?limit=500&q=${encodeURIComponent(q)}&status=${status}&sort=${sort}`);
    items = r.items; total = r.total;
    selected.clear();
    drawBulk();
    if (!items.length) {
      tableBox.replaceChildren(emptyState("package", q || status !== "held" ? "Nothing matches" : "Your inventory is empty",
        "Add cards you buy, or use “Mark purchased” on an opportunity to record it automatically.",
        h("button", { class: "btn primary", type: "button", on: { click: () => itemDialog() } }, icon("plus"), "Add item")));
      return;
    }
    const all = h("input", { type: "checkbox", "aria-label": "Select all" });
    all.addEventListener("change", () => { for (const i of items) all.checked ? selected.add(i.id) : selected.delete(i.id); load2(); });
    const load2 = () => { for (const cb of tableBox.querySelectorAll("input[data-id]")) cb.checked = selected.has(Number(cb.dataset.id)); drawBulk(); };
    tableBox.replaceChildren(h("div", { class: "panel table-wrap" }, h("table", { class: "t" },
      h("thead", {}, h("tr", {}, h("th", {}, all), ...["", "Card", "Cond./grade", "Qty", "Status", "Cost basis", "Est. value", "Unrealized", "Age", ""].map((t, i) => h("th", { class: i >= 5 && i <= 8 ? "num" : "" }, t)))),
      h("tbody", {}, items.map((i) => {
        const cb = h("input", { type: "checkbox", "data-id": String(i.id), "aria-label": "Select " + i.name });
        cb.addEventListener("change", () => { cb.checked ? selected.add(i.id) : selected.delete(i.id); drawBulk(); });
        return h("tr", {}, h("td", {}, cb), h("td", {}, img(i.image ? i.image + "/low.webp" : null, "", "thumb-sm")),
          h("td", {}, h("div", { class: "two" }, h("div", {}, i.card_id ? h("a", { href: "#/card/" + i.card_id }, i.name) : i.name),
            h("div", { class: "sub" }, [i.set_name, i.number ? "#" + i.number : null, i.location ? "📍 " + i.location : null].filter(Boolean).join(" · ")))),
          h("td", {}, i.grader ? `${i.grader} ${i.grade || ""}` : i.condition || "—"),
          h("td", { class: "num" }, i.quantity, i.quantity_bought !== i.quantity ? h("span", { class: "sub" }, ` / ${i.quantity_bought}`) : null),
          h("td", {}, h("span", { class: "badge" }, i.status_label)),
          h("td", { class: "num" }, money(i.held_cost), h("div", { class: "sub" }, money(i.unit_cost) + " each")),
          h("td", { class: "num", title: i.value_basis }, i.est_value == null ? h("span", { class: "sub", title: i.value_basis }, "n/a") : money(i.est_value)),
          h("td", { class: "num " + profitClass(i.unrealized) }, i.unrealized == null ? "—" : money(i.unrealized, { sign: true })),
          h("td", { class: "num sub" }, i.age_days == null ? "—" : i.age_days + " d"),
          h("td", {}, h("div", { class: "row", style: { flexWrap: "nowrap" } },
            i.quantity > 0 ? h("button", { class: "btn xs primary", type: "button", on: { click: () => saleDialog(i) } }, "Sell") : null,
            h("button", { class: "btn xs", type: "button", "aria-label": "Edit", on: { click: () => itemDialog(i) } }, icon("pencil")),
            h("button", { class: "btn xs ghost", type: "button", "aria-label": "Delete", on: { click: () => del([i.id]) } }, icon("trash-2")))));
      })))), h("p", { class: "sub", style: { marginTop: "8px" } }, `${num(total)} item(s). Estimated values are TCGplayer market prices scaled for condition; graded cards need a graded price source or your own value.`));
  }
  function drawBulk() {
    if (!selected.size) { bulk.replaceChildren(); return; }
    const st = select("bulkstatus", [["", "Set status…"], ...STATUS], "");
    st.addEventListener("change", async () => {
      if (!st.value) return;
      await api("/api/inventory/bulk", { json: { ids: [...selected], set: { status: st.value } } });
      toast("Updated.", { kind: "ok" }); refresh();
    });
    const loc = h("input", { placeholder: "Set location…", style: { width: "160px" } });
    loc.addEventListener("change", async () => { await api("/api/inventory/bulk", { json: { ids: [...selected], set: { location: loc.value } } }); toast("Updated.", { kind: "ok" }); refresh(); });
    bulk.replaceChildren(h("b", {}, `${selected.size} selected`), st, loc,
      h("button", { class: "btn sm danger", type: "button", on: { click: () => del([...selected]) } }, icon("trash-2"), "Delete"));
  }
  async function del(ids) {
    modal({ title: "Delete inventory items", body: h("p", {}, `Delete ${plural(ids.length, "item")}? Recorded sales stay. This cannot be undone (daily backups keep a copy).`),
      confirm: "Delete", danger: true, onConfirm: async () => { await api("/api/inventory/bulk", { json: { ids, delete: true } }); refresh(); } });
  }
  function refresh() { loadSummary(); load(); }

  function cardPicker(initial) {
    const hidden = h("input", { type: "hidden", name: "card_id", value: initial?.card_id || "" });
    const label = h("div", { class: "sub" }, initial?.card_id ? `Linked to ${initial.name}` : "Not linked to a catalogue card");
    const input = h("input", { type: "search", placeholder: "Find the card: name or number", "aria-label": "Find card" });
    const list = h("div", { class: "stack", style: { gap: "2px" } });
    input.addEventListener("input", debounce(async () => {
      const t = input.value.trim();
      if (t.length < 2) { list.replaceChildren(); return; }
      const r = await api("/api/cards?limit=6&q=" + encodeURIComponent(t));
      list.replaceChildren(...r.cards.map((c) => h("button", { class: "btn sm ghost", type: "button", style: { justifyContent: "flex-start" }, on: { click: () => {
        hidden.value = c.id; label.textContent = `Linked to ${c.name} · ${c.set_name} #${c.local_id}`; list.replaceChildren(); input.value = "";
        const f = hidden.form; if (f) { f.elements.name.value = c.name; f.elements.set_name.value = c.set_name; f.elements.number.value = c.local_id + (c.official_count ? "/" + c.official_count : ""); }
      } } }, `${c.name} · ${c.set_name} #${c.local_id} · ${money(c.market_price)}`)));
    }, 200));
    return h("div", { class: "field", style: { gridColumn: "1 / -1" } }, h("label", {}, "Catalogue card"), input, list, label, hidden);
  }
  async function itemDialog(item = null, preset = {}) {
    const v = { purchase_date: today(), quantity: 1, status: "purchased", language: "English", ...preset, ...(item || {}) };
    const t = (name, label, extra = {}) => field(label, h("input", { name, value: v[name] ?? "", ...extra }));
    modal({ title: item ? "Edit inventory item" : "Add to inventory", wide: true, confirm: item ? "Save changes" : "Add item",
      body: h("div", { class: "form-grid" }, cardPicker(item || preset),
        t("name", "Name", { required: true, maxlength: "120" }), t("set_name", "Set"), t("number", "Card number"), t("variant", "Variant / print"),
        t("language", "Language"), field("Condition", select("condition", COND, v.condition || "")),
        t("grader", "Grading company", { placeholder: "PSA, BGS, CGC… (blank = raw)" }), t("grade", "Grade"), t("cert_number", "Cert number"),
        t("quantity", "Copies held", { type: "number", min: "0", class: "num" }), t("purchase_date", "Purchase date", { type: "date" }), t("source", "Bought from"),
        field("Price per copy", moneyInput("unit_price", v.unit_price)), field("Shipping (total)", moneyInput("shipping", v.shipping)),
        field("Tax (total)", moneyInput("tax", v.tax)), field("Grading costs", moneyInput("grading_cost", v.grading_cost)), field("Other costs", moneyInput("other_cost", v.other_cost)),
        field("Your value per copy (optional)", moneyInput("market_override", v.market_override), "Overrides the estimate, e.g. for graded cards"),
        field("Target sale price", moneyInput("target_price", v.target_price)), field("Status", select("status", STATUS, v.status)), t("location", "Storage location"),
        h("div", { class: "field", style: { gridColumn: "1 / -1" } }, h("label", {}, "Notes"), h("textarea", { name: "notes", rows: "2", maxlength: "500" }, v.notes || ""))),
      onConfirm: async (form) => {
        const data = {};
        for (const el of form.elements) if (el.name) data[el.name] = el.value === "" ? null : el.value;
        if (!item && !data.quantity_bought) data.quantity_bought = data.quantity;
        if (item) await api("/api/inventory/" + item.id, { method: "PUT", json: data });
        else await api("/api/inventory", { json: data });
        toast(item ? "Saved." : "Added to inventory.", { kind: "ok" });
        refresh();
      } });
  }
  function saleDialog(i) {
    modal({ title: `Record a sale: ${i.name}`, wide: true, confirm: "Record sale",
      body: h("div", { class: "stack" }, h("p", { class: "sub" }, `${i.quantity} cop${i.quantity === 1 ? "y" : "ies"} held at ${money(i.unit_cost)} each. The sold copies' cost basis is fixed at that price.`),
        h("div", { class: "form-grid" },
          field("Copies sold", h("input", { name: "quantity", type: "number", min: "1", max: String(i.quantity), value: "1", class: "num" })),
          field("Sale date", h("input", { name: "sale_date", type: "date", value: today() })), field("Marketplace", h("input", { name: "marketplace", value: "eBay" })),
          field("Sale price (total)", moneyInput("sale_price", "", { required: true })), field("Shipping charged to buyer", moneyInput("shipping_charged", "")),
          field("Marketplace fees", moneyInput("marketplace_fees", "")), field("Payment fees", moneyInput("payment_fees", "")),
          field("Your shipping cost", moneyInput("shipping_cost", "")), field("Packaging", moneyInput("packaging", "")),
          field("Refunds", moneyInput("refunds", "")), field("Other costs", moneyInput("other_costs", "")))),
      onConfirm: async (form) => {
        const data = { inventory_id: i.id };
        for (const el of form.elements) if (el.name) data[el.name] = el.value === "" ? null : el.value;
        const r = await api("/api/sales", { json: data });
        toast(`Sale recorded: ${money(r.sale.realized, { sign: true })} realized.`, { kind: "ok" });
        refresh();
      } });
  }
  function importDialog() {
    const file = h("input", { type: "file", accept: ".csv,text/csv" });
    modal({ title: "Import inventory from CSV", body: h("div", { class: "stack" },
      h("p", { class: "sub" }, "Use the same columns as the export (download one to see the format). Each row is added as a new item; rows with problems are listed and skipped."), file),
      confirm: "Import", onConfirm: async () => {
        if (!file.files[0]) throw new Error("Choose a CSV file first.");
        const r = await api("/api/inventory/import", { json: { csv: await file.files[0].text() } });
        toast(`Imported ${r.added} item(s)${r.errors.length ? `; ${r.errors.length} row(s) skipped (first: row ${r.errors[0].row}: ${r.errors[0].error})` : ""}.`, { kind: r.errors.length ? "gold" : "ok", ms: 9000 });
        refresh();
      } });
  }
  refresh();
  if (params.get("add")) {
    const cardId = params.get("card");
    let preset = {};
    if (cardId) { try { const c = (await api("/api/cards/" + encodeURIComponent(cardId))).card; preset = { card_id: c.id, name: c.name, set_name: c.set_name, number: c.local_id }; } catch {} }
    itemDialog(null, preset);
  }
}
