// Sales & Analytics: recorded sales, realized profit and business figures over a date range.
import { COLORS, api, chart, download, field, h, icon, kpi, modal, money, moneyInput, num, opts, panel, pct, profitClass, today, toast } from "../core.js";

export async function render(root) {
  const start = h("input", { type: "date", "aria-label": "From" });
  const end = h("input", { type: "date", "aria-label": "To" });
  const body = h("div", { class: "stack" });
  const preset = (days) => { if (days == null) { start.value = ""; end.value = ""; } else { const d = new Date(); d.setDate(d.getDate() - days); start.value = d.toISOString().slice(0, 10); end.value = today(); } load(); };
  root.append(h("div", { class: "page-head" }, h("div", { class: "titles" }, h("h1", {}, "Sales & Analytics"),
      h("p", {}, "Realized profit from the sales you record. A record-keeping aid, not accounting or tax software.")),
      h("div", { class: "actions" },
        h("button", { class: "btn", type: "button", on: { click: () => download("/api/sales/export.csv") } }, icon("download"), "Export CSV"),
        h("button", { class: "btn primary", type: "button", on: { click: manualSale } }, icon("plus"), "Record sale"))),
    h("div", { class: "filters" }, h("div", { class: "field" }, h("label", {}, "From"), start), h("div", { class: "field" }, h("label", {}, "To"), end),
      h("div", { class: "row" }, ...[["30 days", 30], ["90 days", 90], ["This year", Math.floor((Date.now() - new Date(new Date().getFullYear(), 0, 1)) / 864e5)], ["All time", null]].map(([t, d]) =>
        h("button", { class: "btn sm", type: "button", on: { click: () => preset(d) } }, t)))),
    body);
  start.addEventListener("change", load);
  end.addEventListener("change", load);

  async function load() {
    const qs = `start=${start.value}&end=${end.value}`;
    let a, s;
    try { [a, s] = await Promise.all([api("/api/analytics?" + qs), api("/api/sales?" + qs)]); }
    catch (e) { body.replaceChildren(h("div", { class: "notice bad" }, e.message)); return; }
    const m = a.monthly;
    const plot = m.length ? chart({ labels: m.map((x) => x.month), series: [{ name: "Revenue", color: COLORS.accent, values: m.map((x) => x.revenue) },
      { name: "Realized profit", color: COLORS.pos, values: m.map((x) => x.profit) }, { name: "Acquisition spending", color: COLORS.info, values: m.map((x) => x.acquisitions) },
      { name: "Selling expenses", color: COLORS.gold, values: m.map((x) => x.expenses) }], label: "By month" })
      : h("p", { class: "sub" }, "Charts appear once you record purchases or sales.");
    const top = (list, label) => list.length ? h("table", { class: "t" }, h("tbody", {}, list.map((x) => h("tr", {}, h("td", {}, x.name),
      h("td", { class: "num sub" }, `${x.copies} sold`), h("td", { class: "num " + profitClass(x.profit) }, money(x.profit, { sign: true }))))))
      : h("p", { class: "sub", style: { padding: "0 16px 16px" } }, `No ${label} yet.`);
    const table = s.sales.length ? h("div", { class: "table-wrap" }, h("table", { class: "t" },
      h("thead", {}, h("tr", {}, ["Date", "Item", "Qty", "Marketplace", "Sale", "Fees & costs", "Net", "Cost basis", "Realized", ""].map((t, i) => h("th", { class: i >= 4 && i <= 8 ? "num" : "" }, t)))),
      h("tbody", {}, s.sales.map((x) => h("tr", {}, h("td", { class: "sub" }, x.sale_date), h("td", {}, x.item_name || "—"), h("td", {}, x.quantity),
        h("td", { class: "sub" }, x.marketplace || "—"), h("td", { class: "num" }, money(x.sale_price + x.shipping_charged)),
        h("td", { class: "num sub" }, money(-(x.marketplace_fees + x.payment_fees + x.shipping_cost + x.packaging + x.refunds + x.other_costs))),
        h("td", { class: "num" }, money(x.net_proceeds)), h("td", { class: "num sub" }, money(x.cost_basis)),
        h("td", { class: "num " + profitClass(x.realized) }, money(x.realized, { sign: true })),
        h("td", {}, h("button", { class: "btn xs ghost", type: "button", title: "Delete this sale and return its copies to inventory", "aria-label": "Delete sale",
          on: { click: () => modal({ title: "Delete sale", body: h("p", {}, "Delete this sale? Its copies go back into inventory."), confirm: "Delete", danger: true,
            onConfirm: async () => { await api("/api/sales/" + x.id, { method: "DELETE" }); load(); } }) } }, icon("trash-2"))))))))
      : h("p", { class: "sub", style: { padding: "0 16px 16px" } }, "No sales in this period. Sell from Inventory (“Sell”), or record one here.");
    body.replaceChildren(
      h("div", { class: "kpis" },
        kpi("dollar-sign", "Revenue", money(a.revenue), `${num(a.sales)} sales · ${num(a.copies_sold)} copies`),
        kpi("trending-up", "Realized profit", money(a.realized_profit, { sign: true }), null, { accent: true, cls: profitClass(a.realized_profit) }),
        kpi("tag", "Avg. profit per card", money(a.avg_profit_per_card, { sign: true })),
        kpi("percent", "Average ROI", pct(a.avg_roi)),
        kpi("clock", "Avg. holding period", a.avg_holding_days == null ? "—" : `${a.avg_holding_days} days`),
        kpi("refresh-cw", "Inventory turnover", a.inventory_turnover == null ? "—" : a.inventory_turnover + "×", "cost sold ÷ cost still held"),
        kpi("wallet", "Capital invested", money(a.capital_invested), "purchases in this period"),
        kpi("rotate-ccw", "Capital recovered", money(a.capital_recovered), "net sale proceeds")),
      panel("By month", opts({ icon: "chart-column" }), plot),
      h("div", { class: "grid cols-3" }, panel("Most profitable sets", opts({ icon: "layers", flush: true }), top(a.top_sets, "sales")),
        panel("Most profitable cards", opts({ icon: "sparkles", flush: true }), top(a.top_cards, "sales")),
        panel("By marketplace", opts({ icon: "store", flush: true }), top(a.by_marketplace, "sales"))),
      panel("Sales", opts({ icon: "history", flush: true }), table));
  }
  function manualSale() {
    modal({ title: "Record a sale (not from inventory)", wide: true, confirm: "Record sale",
      body: h("div", { class: "stack" }, h("p", { class: "sub" }, "For a card you never added to inventory. To sell an inventory item, use “Sell” on the Inventory page so its copies and cost basis update."),
        h("div", { class: "form-grid" }, field("Item", h("input", { name: "item_name", required: true, maxlength: "120" })),
          field("Copies", h("input", { name: "quantity", type: "number", min: "1", value: "1", class: "num" })), field("Sale date", h("input", { name: "sale_date", type: "date", value: today() })),
          field("Marketplace", h("input", { name: "marketplace", value: "eBay" })), field("Sale price (total)", moneyInput("sale_price", "", { required: true })),
          field("What you paid (cost basis)", moneyInput("cost_basis", "")), field("Marketplace fees", moneyInput("marketplace_fees", "")),
          field("Shipping cost", moneyInput("shipping_cost", "")), field("Other costs", moneyInput("other_costs", "")))),
      onConfirm: async (form) => {
        const data = {};
        for (const el of form.elements) if (el.name) data[el.name] = el.value === "" ? null : el.value;
        await api("/api/sales", { json: data });
        toast("Sale recorded.", { kind: "ok" }); load();
      } });
  }
  load();
}
