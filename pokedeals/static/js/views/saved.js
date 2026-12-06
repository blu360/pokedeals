// Saved Searches: filter presets (apply, rename, duplicate, delete), saved opportunities and match reports.
import { TIERS, ago, api, emptyState, field, h, icon, modal, money, opts, panel, profitClass, tierBadge, toast } from "../core.js";
import { go } from "../state.js";

const summary = (f) => Object.entries(f).map(([k, v]) => `${k.replace(/_/g, " ")}: ${Array.isArray(v) ? v.map((x) => TIERS[x]?.label || x).join(", ") : v}`).join(" · ");

export async function render(root) {
  const body = h("div", { class: "stack" });
  root.append(h("div", { class: "page-head" }, h("div", { class: "titles" }, h("h1", {}, "Saved Searches"),
    h("p", {}, "Reusable filter presets for Live Opportunities, the listings you saved for later, and your reports of wrong card matches."))), body);
  async function load() {
    const [ps, saved, reports] = await Promise.all([api("/api/presets"), api("/api/saved"), api("/api/match-reports")]);
    const presets = ps.presets.length ? h("table", { class: "t" }, h("tbody", {}, ps.presets.map((p) => h("tr", {},
      h("td", {}, h("b", {}, p.name), h("div", { class: "sub" }, summary(p.filters) || "no filters")),
      h("td", { style: { width: "1%" } }, h("div", { class: "row", style: { flexWrap: "nowrap" } },
        h("button", { class: "btn xs primary", type: "button", on: { click: () => go("opportunities?preset=" + p.id) } }, icon("play"), "Apply"),
        h("button", { class: "btn xs", type: "button", on: { click: () => rename(p) } }, icon("pencil"), "Rename"),
        h("button", { class: "btn xs", type: "button", on: { click: async () => { await api("/api/presets", { json: { name: p.name + " (copy)", filters: p.filters } }); load(); } } }, icon("copy"), "Duplicate"),
        h("button", { class: "btn xs ghost", type: "button", "aria-label": "Delete preset", on: { click: async () => { await api("/api/presets/" + p.id, { method: "DELETE" }); load(); } } }, icon("trash-2"))))))))
      : emptyState("bookmark", "No presets", "Set filters on Live Opportunities and choose “Save current filters”.");
    const savedTable = saved.saved.length ? h("table", { class: "t" }, h("tbody", {}, saved.saved.map((s) => {
      const d = s.data, o = d.opportunity;
      return h("tr", {}, h("td", {}, o ? tierBadge(o.tier) : null), h("td", {}, h("div", { class: "two" }, h("div", {}, d.card ? d.card.name : d.title), h("div", { class: "sub" }, "saved " + ago(s.at)))),
        h("td", { class: "num" }, o ? money(o.acquisition.total) : "—"), h("td", { class: "num " + profitClass(o?.net_profit) }, o ? money(o.net_profit, { sign: true }) : "—"),
        h("td", {}, d.url ? h("a", { class: "btn xs", href: d.url, target: "_blank", rel: "noopener noreferrer" }, "eBay", icon("external-link")) : null),
        h("td", {}, h("button", { class: "btn xs ghost", type: "button", "aria-label": "Remove", on: { click: async () => { await api(`/api/opportunities/${encodeURIComponent(s.listing_id)}/save`, { method: "DELETE" }); load(); } } }, icon("trash-2"))));
    }))) : h("p", { class: "sub", style: { padding: "0 16px 16px" } }, "Use “Save” on an opportunity to keep it here. Saved copies show the numbers as they were when saved.");
    const rep = reports.reports.length ? h("table", { class: "t" }, h("tbody", {}, reports.reports.map((r) => h("tr", {},
      h("td", {}, r.title), h("td", { class: "sub" }, r.card_id || ""), h("td", { class: "sub" }, r.note || ""), h("td", { class: "sub" }, ago(r.at))))))
      : h("p", { class: "sub", style: { padding: "0 16px 16px" } }, "No reports. “Wrong card?” on an opportunity records one and hides the listing.");
    body.replaceChildren(panel("Filter presets", opts({ icon: "sliders-horizontal", flush: true }), presets),
      panel("Saved opportunities", opts({ icon: "bookmark", flush: true }), savedTable),
      panel("Reported card matches", opts({ icon: "flag", flush: true, sub: "kept locally, to help improve matching" }), rep));
  }
  function rename(p) {
    modal({ title: "Rename preset", body: field("Name", h("input", { name: "name", value: p.name, maxlength: "60" })),
      onConfirm: async (form) => { await api("/api/presets/" + p.id, { method: "PUT", json: { name: form.elements.name.value, filters: p.filters } }); toast("Renamed.", { kind: "ok" }); load(); } });
  }
  load().catch((e) => body.replaceChildren(h("div", { class: "notice bad" }, e.message)));
}
