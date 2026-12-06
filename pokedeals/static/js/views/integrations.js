// Integrations: eBay keys (checked, stored privately, never shown again), pricing sources and shipping ZIP.
import { ago, api, field, h, icon, opts, panel, toast } from "../core.js";
import { loadStatus, state } from "../state.js";

export async function render(root) {
  const body = h("div", { class: "stack" });
  root.append(h("div", { class: "page-head" }, h("div", { class: "titles" }, h("h1", {}, "Integrations"),
    h("p", {}, "Connect the services PokeDeals reads from. Keys stay on this computer and are only ever sent to the service they belong to."))), body);
  async function load() {
    const [r] = await Promise.all([api("/api/integrations"), loadStatus()]);
    const e = r.ebay;
    const status = e.configured
      ? h("div", { class: "notice ok" }, icon("circle-check"), h("div", {}, h("b", {}, `Connected to eBay (${e.environment}). `),
          `Keys from: ${e.key_source || "unknown"}. `, e.last_success_at ? `Last successful scan ${ago(e.last_success_at)}. ` : "No successful scan yet. ",
          e.token_expires_at ? `Access token renews automatically (current one valid until ${new Date(e.token_expires_at).toLocaleTimeString()}).` : ""))
      : h("div", { class: "notice warn" }, icon("triangle-alert"), h("div", {}, h("b", {}, "eBay is not connected. "), "Live opportunities and the scanner need your own eBay developer keys."));
    const sandbox = e.environment === "sandbox"
      ? h("div", { class: "notice warn" }, icon("triangle-alert"), "These are SANDBOX keys: eBay's test data, with no real Pokémon cards. Create a Production keyset for real listings.")
      : null;
    const usage = Math.min(100, Math.round((e.calls_today / e.daily_limit) * 100));
    const id = h("input", { name: "client_id", autocomplete: "off", placeholder: "App ID (Client ID)" });
    const secret = h("input", { name: "client_secret", type: "password", autocomplete: "new-password", placeholder: "Cert ID (Client Secret)" });
    const msg = h("div", { class: "sub" });
    const connect = h("button", { class: "btn primary", type: "button" }, icon("plug"), e.configured ? "Replace keys" : "Check and connect");
    connect.addEventListener("click", async () => {
      connect.disabled = true; msg.textContent = "Checking the keys with eBay…";
      try {
        const res = await api("/api/integrations/ebay", { json: { client_id: id.value, client_secret: secret.value } });
        toast(`Connected to eBay (${res.environment}). The scanner is starting.`, { kind: "ok" });
        window.dispatchEvent(new Event("pd:scanner"));
        load();
      } catch (err) { msg.textContent = err.message; } finally { connect.disabled = false; }
    });
    const test = h("button", { class: "btn", type: "button", disabled: !e.configured || null, on: { click: async () => {
      try { const t = await api("/api/integrations/ebay/test", { method: "POST" }); toast(t.ok ? `eBay answered (${t.environment}). The keys work.` : "eBay refused: " + t.error, { kind: t.ok ? "ok" : "err" }); }
      catch (err) { toast(err.message, { kind: "err" }); } } } }, icon("activity"), "Test connection");
    const disconnect = h("button", { class: "btn danger", type: "button", disabled: !e.configured || e.env_locked || null, on: { click: async () => {
      if (!confirm("Remove the saved eBay keys? The scanner stops until you connect again.")) return;
      await api("/api/integrations/ebay", { method: "DELETE" }); toast("eBay keys removed.", { kind: "ok" }); load(); } } }, icon("trash-2"), "Disconnect");
    const zip = h("input", { inputmode: "numeric", maxlength: "5", pattern: "[0-9]{5}", placeholder: "12345", value: state.status?.buyer_zip || "", style: { width: "110px" } });
    const zipSave = h("button", { class: "btn", type: "button", disabled: !e.configured || null, on: { click: async () => {
      try { await api("/api/settings/zip", { method: "PUT", json: { zip: zip.value.trim() } }); toast("ZIP saved. Shipping costs update on the next scan.", { kind: "ok" }); }
      catch (err) { toast(err.message, { kind: "err" }); } } } }, "Save ZIP");
    const p = r.pricing;
    const cond = p.tcgplayer_conditions;
    body.replaceChildren(
      panel("eBay Browse API", opts({ icon: "store", sub: "live listings" }), h("div", { class: "stack" }, status, sandbox,
        e.configured ? h("div", {}, h("div", { class: "row sub", style: { marginBottom: "6px" } }, `${e.calls_today.toLocaleString()} of ${e.daily_limit.toLocaleString()} requests used today (the scanner keeps to ${e.daily_budget.toLocaleString()})`),
          h("div", { class: "bar" }, h("i", { style: { width: usage + "%", background: usage >= 100 ? "var(--neg)" : usage >= 80 ? "var(--gold)" : "var(--accent)" } }))) : null,
        e.env_locked ? h("p", { class: "sub" }, "Keys are set by environment variables (EBAY_CLIENT_ID / EBAY_CLIENT_SECRET); change them there and restart.") : h("div", {},
          h("ol", { class: "sub", style: { margin: "0 0 12px", paddingLeft: "18px" } },
            h("li", {}, "Sign in at ", h("a", { href: "https://developer.ebay.com/my/keys", target: "_blank", rel: "noopener noreferrer" }, "developer.ebay.com/my/keys"), " (creating the account is free)."),
            h("li", {}, "Create a Production keyset. Copy the App ID (Client ID) and the Cert ID (Client Secret)."),
            h("li", {}, "New production keysets may first ask you to handle the “Marketplace Account Deletion” notice; opting out is fine because PokeDeals stores no eBay user data.")),
          h("div", { class: "form-grid" }, field("App ID (Client ID)", id), field("Cert ID (Client Secret)", secret, "Checked with eBay, then stored in your OS keyring (or an owner-only file). Never shown again."))),
        h("div", { class: "row" }, e.env_locked ? null : connect, test, disconnect, h("span", { class: "spacer" }), msg),
        h("p", { class: "sub" }, `Marketplace: ${e.marketplace}. eBay's default allowance is 5,000 requests a day; completed-sales data is not available to ordinary keys, so PokeDeals links to eBay's sold listings instead.`))),
      panel("Shipping destination", opts({ icon: "map-pin" }), h("div", { class: "stack" },
        h("p", { class: "sub" }, "Your US ZIP lets eBay price “calculated” shipping (about a third of listings), so costs are real instead of assumed."),
        h("div", { class: "row" }, zip, zipSave))),
      panel("Pricing sources", opts({ icon: "tag" }), h("table", { class: "t" }, h("tbody", {},
        h("tr", {}, h("td", {}, h("b", {}, "TCGplayer daily prices"), h("div", { class: "sub" }, "via tcgcsv.com · free · no key")),
          h("td", {}, p.tcgcsv.prices_as_of ? `prices as of ${new Date(p.tcgcsv.prices_as_of).toLocaleDateString()}` : "not loaded"),
          h("td", { class: "sub" }, p.tcgcsv.checked_at ? "checked " + ago(p.tcgcsv.checked_at) : "")),
        h("tr", {}, h("td", {}, h("b", {}, "TCGplayer prices by condition"), h("div", { class: "sub" }, "TCGplayer website · unofficial endpoints · no key")),
          h("td", {}, cond == null ? "off" : cond.available ? h("span", { class: "badge live" }, "working") : h("span", { class: "badge risk" }, `paused ${Math.ceil(cond.retry_in_seconds / 60)} min`)),
          h("td", { class: "sub" }, "falls back to estimates when unavailable")),
        h("tr", {}, h("td", {}, h("b", {}, "Graded card prices"), h("div", { class: "sub" }, "optional plug-in (e.g. a service you have a key for)")),
          h("td", {}, h("span", { class: "badge" }, "not configured")), h("td", { class: "sub" }, h("a", { href: "#/docs" }, "How to add one")))))),
      panel("Notifications", opts({ icon: "bell" }), h("div", { class: "row" },
        ...Object.entries(r.notifications).map(([ch, ok]) => h("span", { class: "badge" + (ok ? " live" : "") }, `${ch}: ${ok ? "set up" : "not set up"}`)),
        h("span", { class: "spacer" }), h("a", { class: "btn sm", href: "#/alerts" }, "Configure alerts"))));
  }
  load().catch((e) => body.replaceChildren(h("div", { class: "notice bad" }, e.message)));
}
