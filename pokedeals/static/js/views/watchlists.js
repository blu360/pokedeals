// Watchlists: named lists of cards with buying rules, matches and import / export.
import { api, debounce, download, emptyState, field, h, icon, img, modal, money, opts, panel, select, store, toast } from "../core.js";
import { oppTable } from "../opp.js";
import { go } from "../state.js";

export async function render(root) {
  let data = { lists: [], items: [] };
  let current = store.get("wlCurrent", null);
  const side = h("div", { class: "stack", style: { gap: "6px" } });
  const main = h("div", { class: "stack" });
  root.append(h("div", { class: "page-head" }, h("div", { class: "titles" }, h("h1", {}, "Watchlists"),
      h("p", {}, "Cards you want, with the most you'd pay and the profit you need. Listings that meet a card's rules are flagged and can send alerts.")),
      h("div", { class: "actions" },
        h("button", { class: "btn", type: "button", on: { click: importDialog } }, icon("upload"), "Import"),
        h("button", { class: "btn", type: "button", on: { click: () => download("/api/watchlists/export") } }, icon("download"), "Export"),
        h("button", { class: "btn primary", type: "button", on: { click: newList } }, icon("plus"), "New watchlist"))),
    h("div", { class: "grid side", style: { gridTemplateColumns: "240px minmax(0, 1fr)" } }, side, main));

  async function load() {
    data = await api("/api/watchlists");
    if (!data.lists.some((l) => l.id === current)) current = data.lists[0]?.id ?? null;
    store.set("wlCurrent", current);
    side.replaceChildren(...data.lists.map((l) => h("button", { class: "nav-item", type: "button", "aria-current": String(l.id === current),
      on: { click: () => { current = l.id; store.set("wlCurrent", current); load(); } } }, icon("star"), h("span", {}, l.name), h("span", { class: "count" }, l.cards))));
    const list = data.lists.find((l) => l.id === current);
    if (!list) { main.replaceChildren(emptyState("star", "No watchlists", "Create one to start tracking cards.")); return; }
    const items = data.items.filter((i) => i.list_id === current);
    const notifyChk = h("input", { type: "checkbox" });
    notifyChk.checked = list.notify;
    notifyChk.addEventListener("change", async () => { await api(`/api/watchlists/${list.id}`, { method: "PUT", json: { notify: notifyChk.checked } }); toast("Saved.", { kind: "ok", ms: 1500 }); });
    const addInput = h("input", { type: "search", placeholder: "Add a card: name or number, e.g. charizard 4/102", "aria-label": "Find a card to add" });
    const results = h("div", { class: "stack", style: { gap: "4px" } });
    addInput.addEventListener("input", debounce(async () => {
      const t = addInput.value.trim();
      if (t.length < 2) { results.replaceChildren(); return; }
      const r = await api("/api/cards?limit=8&q=" + encodeURIComponent(t));
      results.replaceChildren(...r.cards.map((c) => h("div", { class: "row", style: { padding: "4px 0" } }, img(c.thumb, "", "thumb-sm"),
        h("div", {}, h("b", {}, c.name), " ", h("span", { class: "sub" }, `${c.set_name} #${c.local_id} · ${money(c.market_price)}`)),
        h("span", { class: "spacer" }), h("button", { class: "btn xs primary", type: "button", on: { click: async () => {
          await api(`/api/watchlists/${list.id}/items/${encodeURIComponent(c.id)}`, { method: "PUT", json: {} });
          toast(`${c.name} added.`, { kind: "ok" }); addInput.value = ""; results.replaceChildren(); load(); } } }, icon("plus"), "Add"))));
    }, 220));
    const table = items.length ? h("div", { class: "table-wrap" }, h("table", { class: "t" },
      h("thead", {}, h("tr", {}, ["", "Card", "Market", "Max price", "Min profit", "Min ROI", "Conditions", "US only", "Alerts", ""].map((t, i) => h("th", { class: i >= 2 && i <= 5 ? "num" : "" }, t)))),
      h("tbody", {}, items.map((it) => {
        const r = it.rules;
        return h("tr", {}, h("td", {}, img(it.card.thumb, "", "thumb-sm")),
          h("td", {}, h("a", { href: "#/card/" + it.card.id }, it.card.name), h("div", { class: "sub" }, `${it.card.set_name} #${it.card.local_id}`)),
          h("td", { class: "num" }, money(it.card.market_price)), h("td", { class: "num" }, r.max_price == null ? "any" : money(r.max_price)),
          h("td", { class: "num" }, r.min_profit == null ? "any" : money(r.min_profit)), h("td", { class: "num" }, r.min_roi == null ? "any" : r.min_roi + "%"),
          h("td", {}, r.conditions.length ? r.conditions.join(", ") : "any"), h("td", {}, r.us_only ? "yes" : "no"), h("td", {}, r.notify ? "on" : "off"),
          h("td", {}, h("div", { class: "row", style: { flexWrap: "nowrap" } },
            h("button", { class: "btn xs", type: "button", on: { click: () => editRules(list, it) } }, icon("pencil"), "Rules"),
            h("button", { class: "btn xs ghost", type: "button", "aria-label": "Remove", on: { click: async () => {
              await api(`/api/watchlists/${list.id}/items/${encodeURIComponent(it.card.id)}`, { method: "DELETE" }); load(); } } }, icon("trash-2")))));
      })))) : emptyState("star", "This list is empty", "Search for a card above to add it.");
    const matches = h("div", {}, h("p", { class: "sub" }, "Loading matches…"));
    main.replaceChildren(
      panel(list.name, opts({ icon: "star", sub: `${items.length} cards`, actions: h("div", { class: "row" },
        h("label", { class: "check" }, notifyChk, "Send alerts for this list"),
        h("button", { class: "btn sm", type: "button", on: { click: () => renameList(list) } }, icon("pencil"), "Rename"),
        h("button", { class: "btn sm danger", type: "button", on: { click: () => deleteList(list) } }, icon("trash-2"), "Delete")) }),
        h("div", { class: "stack" }, addInput, results, table)),
      panel("Current listings for these cards", opts({ icon: "radar", flush: true, sub: "Moderate or better, and anything needing review" }), matches));
    try {
      const r = await api("/api/opportunities?watchlist=true&tiers=exceptional,strong,moderate,fair,review&limit=60");
      const mine = r.rows.filter((x) => x.watch.some((w) => w.list_id === current));
      matches.replaceChildren(mine.length ? oppTable(mine, load) : h("p", { class: "sub", style: { padding: "0 16px 16px" } }, "No current listings for the cards on this list."));
    } catch (e) { matches.replaceChildren(h("p", { class: "sub" }, e.message)); }
  }

  function editRules(list, it) {
    const r = it.rules;
    const conds = ["NM", "LP", "MP", "HP", "DMG"].map((c) => { const el = h("input", { type: "checkbox", name: "c_" + c }); el.checked = r.conditions.includes(c); return h("label", { class: "check" }, el, c); });
    const us = h("input", { type: "checkbox", name: "us_only" }); us.checked = r.us_only;
    const nt = h("input", { type: "checkbox", name: "notify" }); nt.checked = r.notify;
    modal({ title: `Rules for ${it.card.name}`, body: h("div", { class: "stack" },
      h("div", { class: "form-grid" },
        field("Most you would pay ($, delivered)", h("input", { name: "max_price", type: "number", min: "0", step: "0.01", class: "num", value: r.max_price ?? "" })),
        field("Minimum est. profit ($)", h("input", { name: "min_profit", type: "number", step: "0.01", class: "num", value: r.min_profit ?? "" })),
        field("Minimum ROI (%)", h("input", { name: "min_roi", type: "number", step: "1", class: "num", value: r.min_roi ?? "" })),
        field("Target grade (for your notes)", h("input", { name: "target_grade", value: r.target_grade || "", placeholder: "e.g. PSA 9" }))),
      h("div", {}, h("div", { class: "lbl" }, "Acceptable conditions (none ticked = any)"), h("div", { class: "row" }, conds)),
      h("div", { class: "row" }, h("label", { class: "check" }, us, "US sellers only"), h("label", { class: "check" }, nt, "Alert me about matches"))),
      onConfirm: async (form) => {
        const n = (k) => (form.elements[k].value === "" ? null : Number(form.elements[k].value));
        await api(`/api/watchlists/${list.id}/items/${encodeURIComponent(it.card.id)}`, { method: "PUT", json: {
          max_price: n("max_price"), min_profit: n("min_profit"), min_roi: n("min_roi"), target_grade: form.elements.target_grade.value,
          conditions: ["NM", "LP", "MP", "HP", "DMG"].filter((c) => form.elements["c_" + c].checked), us_only: us.checked, notify: nt.checked } });
        toast("Rules saved.", { kind: "ok" }); load();
      } });
  }
  function newList() {
    modal({ title: "New watchlist", body: h("div", { class: "stack" }, field("Name", h("input", { name: "name", maxlength: "60", placeholder: "e.g. Vintage Inventory" })),
      h("p", { class: "sub" }, "Ideas: Personal Collection, Modern Flips, PSA 10 Targets, Grading Candidates, Card Show Inventory.")),
      confirm: "Create", onConfirm: async (form) => { const r = await api("/api/watchlists", { json: { name: form.elements.name.value } }); current = r.id; store.set("wlCurrent", current); load(); } });
  }
  function renameList(list) {
    modal({ title: "Rename watchlist", body: field("Name", h("input", { name: "name", maxlength: "60", value: list.name })),
      onConfirm: async (form) => { await api(`/api/watchlists/${list.id}`, { method: "PUT", json: { name: form.elements.name.value } }); load(); } });
  }
  function deleteList(list) {
    modal({ title: "Delete watchlist", body: h("p", {}, `Delete “${list.name}” and its ${list.cards} card(s)? This cannot be undone (backups keep a daily copy).`),
      confirm: "Delete", danger: true, onConfirm: async () => { await api(`/api/watchlists/${list.id}`, { method: "DELETE" }); load(); } });
  }
  function importDialog() {
    const file = h("input", { type: "file", accept: ".json,application/json", name: "file" });
    modal({ title: "Import watchlists", body: h("div", { class: "stack" }, h("p", { class: "sub" }, "Choose a file exported from PokeDeals. Lists with the same name are merged; unknown cards are skipped."), file),
      confirm: "Import", onConfirm: async () => {
        if (!file.files[0]) throw new Error("Choose a file first.");
        let json;
        try { json = JSON.parse(await file.files[0].text()); } catch { throw new Error("That file is not valid JSON."); }
        const r = await api("/api/watchlists/import", { json });
        toast(`Imported ${r.added} card(s)${r.skipped ? `, skipped ${r.skipped}` : ""}.`, { kind: "ok" }); load();
      } });
  }
  load().catch((e) => main.replaceChildren(h("div", { class: "notice bad" }, e.message)));
}
