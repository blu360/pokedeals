// Alerts: what gets announced, where it goes (desktop, email, Discord, Telegram, ntfy) and the history.
import { ago, api, field, h, icon, opts, panel, select, store, toast } from "../core.js";
import { savePrefs, state } from "../state.js";

const SPECS = {
  email: { title: "Email", hint: "Any SMTP service (Gmail needs an app password).",
    fields: [["host", "Mail server", "text"], ["port", "Port", "number"], ["security", "Security", ["starttls", "ssl", "none"]],
      ["username", "Username (blank if none)", "text"], ["sender", "From address", "text"], ["to", "Send to", "text"]], secret: "Password" },
  discord: { title: "Discord", hint: "Server settings → Integrations → Webhooks → New Webhook → Copy Webhook URL.", fields: [], secret: "Webhook address" },
  telegram: { title: "Telegram", hint: "Create a bot with @BotFather for the token, message it once, then find your chat ID (e.g. @userinfobot).",
    fields: [["chat_id", "Chat ID", "text"]], secret: "Bot token" },
  ntfy: { title: "ntfy", hint: "Install the ntfy app and subscribe to your topic. Use a long random topic: anyone who knows it can read your alerts.",
    fields: [["server", "Server", "text"]], secret: "Topic" },
};

export async function render(root) {
  const body = h("div", { class: "stack" });
  root.append(h("div", { class: "page-head" }, h("div", { class: "titles" }, h("h1", {}, "Alerts"),
    h("p", {}, "Get told about new opportunities and watchlist matches. Alerts are sent by PokeDeals itself, so it has to be running (on this computer or a server you control)."))), body);

  async function load() {
    const [cfg, hist] = await Promise.all([api("/api/notifications"), api("/api/alerts")]);
    const putCfg = (json) => api("/api/notifications", { method: "PUT", json });
    const minSel = select("min", [["exceptional", "Exceptional only"], ["strong", "Strong and better"], ["moderate", "Moderate and better"]], cfg.min);
    minSel.addEventListener("change", () => putCfg({ config: { min: minSel.value } }).then(() => toast("Saved.", { kind: "ok", ms: 1500 })));
    const review = h("input", { type: "checkbox" }); review.checked = cfg.include_uncertain;
    review.addEventListener("change", () => putCfg({ config: { include_uncertain: review.checked } }));
    const cool = h("input", { type: "number", min: "0", max: "10080", class: "num", value: state.prefs.notify_cooldown_minutes, style: { width: "100px" } });
    cool.addEventListener("change", () => savePrefs({ notify_cooldown_minutes: Number(cool.value) || 0 }).then(() => toast("Saved.", { kind: "ok", ms: 1500 })).catch((e) => toast(e.message, { kind: "err" })));

    const desktop = h("div", {});
    const drawDesktop = () => {
      const ok = "Notification" in window;
      const on = store.get("desktopNotify", false) && ok && Notification.permission === "granted";
      desktop.replaceChildren(h("div", { class: "row" }, h("b", {}, "Desktop"), h("span", { class: "sub" }, "pop-ups while PokeDeals is open in a browser tab"),
        h("span", { class: "spacer" }), !ok ? h("span", { class: "sub" }, "This browser can't show notifications.")
          : Notification.permission === "denied" ? h("span", { class: "sub" }, "Blocked in this browser's site settings.")
          : h("button", { class: "btn sm" + (on ? "" : " primary"), type: "button", on: { click: async () => {
              if (on) store.set("desktopNotify", false);
              else if ((await Notification.requestPermission()) === "granted") store.set("desktopNotify", true);
              drawDesktop(); } } }, on ? "Turn off" : "Turn on")));
    };
    drawDesktop();

    const channel = (ch) => {
      const spec = SPECS[ch], el = {};
      const enabled = h("input", { type: "checkbox" }); enabled.checked = cfg[ch].enabled;
      const secret = h("input", { type: "password", autocomplete: "new-password", placeholder: cfg.has_secret[ch] ? "saved (type to replace)" : "" });
      const status = h("span", { class: "sub" });
      const inputs = spec.fields.map(([k, label, kind]) => {
        const input = Array.isArray(kind) ? select(k, kind.map((x) => [x, x]), cfg[ch][k]) : h("input", { type: kind, value: cfg[ch][k] ?? "", autocomplete: "off" });
        el[k] = input;
        return field(label, input);
      });
      const save = async () => {
        status.textContent = "Saving…";
        try {
          const v = await putCfg({ config: { [ch]: { ...Object.fromEntries(spec.fields.map(([k]) => [k, el[k].value])), enabled: enabled.checked } }, secrets: { [ch]: secret.value } });
          secret.value = ""; secret.placeholder = v.has_secret[ch] ? "saved (type to replace)" : "";
          status.textContent = v.configured[ch] ? "Saved." : `Saved, but it still needs the ${spec.secret.toLowerCase()}${spec.fields.length ? " and the fields above" : ""}.`;
        } catch (e) { status.textContent = "Not saved: " + e.message; }
      };
      const test = async () => {
        await save();
        status.textContent = "Sending…";
        try {
          const r = await api("/api/notifications/test", { json: { channel: ch } });
          status.textContent = r.ok ? `Sent. Check your ${spec.title}.` : "Failed: " + r.error;
        } catch (e) { status.textContent = "Not sent: " + e.message; }
      };
      return h("details", { class: "panel", open: cfg[ch].enabled || null, style: { padding: "12px 16px" } },
        h("summary", { style: { cursor: "pointer" } }, h("b", {}, spec.title), " ", h("span", { class: cfg.configured[ch] && cfg[ch].enabled ? "badge live" : "badge" }, cfg.configured[ch] && cfg[ch].enabled ? "on" : "off")),
        h("div", { class: "stack", style: { marginTop: "10px" } }, h("p", { class: "sub" }, spec.hint),
          h("div", { class: "form-grid" }, inputs, field(spec.secret, secret, "Stored privately; never shown again.")),
          h("div", { class: "row" }, h("label", { class: "check" }, enabled, `Send ${spec.title} alerts`), h("span", { class: "spacer" }), status,
            h("button", { class: "btn sm", type: "button", on: { click: test } }, "Send a test"), h("button", { class: "btn sm primary", type: "button", on: { click: save } }, "Save"))));
    };

    const history = hist.alerts.length ? h("table", { class: "t" }, h("tbody", {}, hist.alerts.map((a) => h("tr", {},
      h("td", { class: "sub", style: { whiteSpace: "nowrap" } }, ago(a.at)),
      h("td", {}, a.priority === "high" ? h("span", { class: "badge risk" }, "High") : null, " ", h("span", {}, a.title),
        a.body !== a.title ? h("div", { class: "sub", style: { whiteSpace: "pre-line" } }, a.body) : null),
      h("td", { class: "sub" }, a.results == null ? "in-app" : Object.entries(a.results).map(([ch, err]) => `${ch}: ${err ? "failed (" + err + ")" : "sent"}`).join(" · "))))))
      : h("p", { class: "sub", style: { padding: "0 16px 16px" } }, "No alerts yet.");

    body.replaceChildren(
      panel("What to alert about", opts({ icon: "bell" }), h("div", { class: "form-grid" },
        field("Opportunity level", minSel, "Watchlist matches that meet their rules always alert."),
        field("Repeat for the same card after (minutes)", cool, "Stops a burst of listings of one card from alerting again and again."),
        h("div", { class: "field" }, h("label", {}, "Also alert about"), h("label", { class: "check" }, review, "“Needs review” listings that would reach that level")))),
      panel("Channels", opts({ icon: "zap", sub: "webhook addresses, tokens and passwords are stored privately on this computer" }),
        h("div", { class: "stack" }, desktop, ...Object.keys(SPECS).map(channel))),
      panel("Alert history", opts({ icon: "history", flush: true, sub: "last 90 days" }), history));
    if (hist.unread) api("/api/alerts/read", { method: "POST" }).catch(() => {});
  }
  load().catch((e) => body.replaceChildren(h("div", { class: "notice bad" }, e.message)));
}
