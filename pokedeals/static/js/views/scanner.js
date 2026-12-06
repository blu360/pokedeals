// Scanner Status: what the scanner is doing, its history and logs, eBay usage, data coverage and controls.
import { COLORS, ago, api, debounce, h, icon, kpi, num, opts, panel, plural, toast, until } from "../core.js";

const STATE = {
  scanning: ["busy", "Scanning", "Working through a scan right now."], idle: ["ok", "Idle", "Waiting for the next scan."],
  paused: ["warn", "Paused", "No eBay calls until you resume."], "rate-limited": ["warn", "Slowed by eBay", "eBay asked for fewer requests; resuming automatically."],
  failing: ["bad", "Failing", "Recent scans failed; see the error below."], stopped: ["bad", "Stopped", "The scanner is not running."],
  disconnected: ["warn", "eBay not connected", "Connect eBay under Integrations to start scanning."], "setting-up": ["busy", "Setting up", "Downloading the card catalogue."],
};
const GROUPS = {
  "New listings": ["fast_search"], "Broad scans": ["full_search"], "Checking deals": ["verify_new", "verify_routine", "verify_candidate", "verify_recheck"],
  "Your clicks": ["popup", "card_listings", "search", "other"],
};

export async function render(root) {
  const body = h("div", { class: "stack" });
  const logQ = h("input", { type: "search", placeholder: "Search logs", "aria-label": "Search logs", style: { width: "220px" } });
  const errorsOnly = h("input", { type: "checkbox" });
  const logBox = h("div", {});
  root.append(h("div", { class: "page-head" }, h("div", { class: "titles" }, h("h1", {}, "Scanner Status"),
    h("p", {}, "What the scanner is doing, how much of eBay's daily allowance it has used, and how fresh the data is."))), body);

  const act = (path, done) => async () => {
    try { await api(path, { method: "POST" }); toast(done, { kind: "ok" }); window.dispatchEvent(new Event("pd:scanner")); setTimeout(load, 800); }
    catch (e) { toast(e.message, { kind: "err" }); }
  };
  async function loadLogs() {
    const r = await api(`/api/scanner/log?q=${encodeURIComponent(logQ.value)}&errors=${errorsOnly.checked}`);
    logBox.replaceChildren(
      r.messages.length ? h("div", { class: "table-wrap", style: { maxHeight: "240px", overflow: "auto" } }, h("table", { class: "t" }, h("tbody", {}, r.messages.map((m) =>
        h("tr", {}, h("td", { class: "sub", style: { whiteSpace: "nowrap" } }, ago(m.at)), h("td", {}, h("span", { class: "badge" + (m.level === "error" ? " risk high" : " risk") }, m.level)),
          h("td", { style: { fontFamily: "var(--mono)", fontSize: "12px" } }, m.message))))))
        : h("p", { class: "sub" }, "No warnings or errors since PokeDeals started."),
      h("h3", { style: { margin: "14px 0 6px" } }, "Scan history"),
      h("div", { class: "table-wrap", style: { maxHeight: "360px", overflow: "auto" } }, h("table", { class: "t" },
        h("thead", {}, h("tr", {}, ["Started", "Kind", "Result", "Calls", "Fetched", "New", "Duplicates", "Opportunities", "Low-confidence"].map((t, i) => h("th", { class: i >= 3 ? "num" : "" }, t)))),
        h("tbody", {}, r.scans.map((s) => h("tr", {}, h("td", { class: "sub" }, new Date(s.started).toLocaleString()), h("td", {}, s.kind),
          h("td", {}, s.ok ? h("span", { class: "badge live" }, "ok") : h("span", { class: "badge risk high", title: s.error || "" }, "failed"), s.error ? h("div", { class: "sub" }, s.error.slice(0, 140)) : null),
          h("td", { class: "num" }, s.calls), h("td", { class: "num" }, s.fetched), h("td", { class: "num" }, s.new), h("td", { class: "num" }, s.duplicates),
          h("td", { class: "num" }, s.opportunities), h("td", { class: "num" }, s.low_confidence)))))));
  }
  logQ.addEventListener("input", debounce(loadLogs, 250));
  errorsOnly.addEventListener("change", loadLogs);

  async function load() {
    const [s, health] = await Promise.all([api("/api/scanner"), api("/api/health")]);
    const [cls, label, text] = STATE[s.state] || ["", s.state, ""];
    const u = health.api;
    const groups = Object.entries(GROUPS).map(([name, tasks], i) => ({ name, color: [COLORS.accent, COLORS.info, COLORS.pos, COLORS.gold][i],
      n: tasks.reduce((t, k) => t + (u.by_task[k] || 0), 0) }));
    const known = new Set(Object.values(GROUPS).flat());
    groups[3].n += Object.entries(u.by_task).filter(([k]) => !known.has(k)).reduce((t, [, v]) => t + v, 0);
    const usedPct = Math.round((u.used / u.limit) * 100);
    body.replaceChildren(
      h("div", { class: "kpis" },
        h("div", { class: "kpi accent" }, h("div", { class: "k" }, icon("activity"), "Scanner"), h("div", { class: "v row", style: { gap: "8px" } }, h("span", { class: "dot " + cls }), label),
          h("div", { class: "s" }, s.job ? "Now: " + s.job : text)),
        kpi("circle-check", "Last successful scan", s.last_success_at ? ago(s.last_success_at) : "never", s.last_attempt_at ? "last attempt " + ago(s.last_attempt_at) : null),
        kpi("clock", "Next full scan", s.next_cycle_at ? "in " + until(s.next_cycle_at) : "—", s.fast_interval ? `new listings checked every ~${s.fast_interval}s` : null),
        kpi("radar", "Opportunities", num(s.opportunities ?? 0), `${num(s.tracked ?? 0)} listings tracked`),
        kpi("database", "Pricing coverage", s.coverage.pct == null ? "—" : s.coverage.pct + "%", `${num(s.coverage.priced)} of ${num(s.coverage.cards)} cards priced`),
        kpi("tag", "Prices as of", s.prices_as_of ? new Date(s.prices_as_of).toLocaleDateString() : "—", s.price_history.days ? `${plural(s.price_history.days, "day")} of price history` : "history starts on the next update")),
      s.error ? h("div", { class: "notice bad" }, icon("circle-x"), h("div", {}, h("b", {}, "Last error: "), s.error)) : null,
      s.backoff_until ? h("div", { class: "notice warn" }, icon("clock"), `eBay asked for fewer requests. Scanning resumes in ${until(s.backoff_until)}.`) : null,
      panel("Controls", opts({ icon: "settings" }), h("div", { class: "row" },
        s.state === "paused" ? h("button", { class: "btn primary", type: "button", on: { click: act("/api/scanner/resume", "Scanner resumed.") } }, icon("play"), "Resume scanner")
          : h("button", { class: "btn", type: "button", disabled: s.state === "disconnected" || null, on: { click: act("/api/scanner/pause", "Scanner paused.") } }, icon("pause"), "Pause scanner"),
        h("button", { class: "btn primary", type: "button", disabled: s.state === "disconnected" || null, on: { click: act("/api/scanner/scan", "Scan started.") } }, icon("refresh-cw"), "Run a scan now"),
        h("button", { class: "btn", type: "button", disabled: s.state === "disconnected" || null, on: { click: act("/api/scanner/prices", "Checking for newer TCGplayer prices.") } }, icon("tag"), "Refresh prices"),
        h("button", { class: "btn", type: "button", disabled: s.state === "disconnected" || null, on: { click: async () => {
          try { const t = await api("/api/integrations/ebay/test", { method: "POST" }); toast(t.ok ? "eBay connection works." : "eBay refused: " + t.error, { kind: t.ok ? "ok" : "err" }); }
          catch (e) { toast(e.message, { kind: "err" }); } } } }, icon("plug"), "Test eBay connection"),
        h("span", { class: "spacer" }), h("span", { class: "sub" }, `Full scan every ${s.settings.full_minutes} min · new listings every ${s.settings.fast_min}–${s.settings.fast_max}s · browse window ${s.settings.browse_hours} h · intervals live in config.py`))),
      panel("eBay requests today", opts({ icon: "gauge", sub: `resets ${new Date(u.resets_at).toLocaleTimeString([], { hour: "numeric", minute: "2-digit" })} (midnight UTC)` }),
        h("div", {}, h("div", { class: "row", style: { marginBottom: "8px" } }, h("b", { class: u.level === "full" ? "neg" : u.level === "warn" ? "gold" : "" }, `${num(u.used)} of ${num(u.limit)} used (${usedPct}%)`),
          h("span", { class: "sub" }, u.level === "full" ? "the limit is reached: eBay will refuse requests until it resets" : u.level === "warn" ? "close to the limit" : "")),
          h("div", { class: "meter", role: "img", "aria-label": `${u.used} of ${u.limit} eBay requests used today` },
            groups.map((g) => h("div", { class: "seg-fill", style: { width: Math.min(100, (g.n / u.limit) * 100) + "%", background: g.color }, title: `${g.name}: ${g.n}` })),
            h("div", { class: "mark", style: { left: Math.min(100, (u.budget / u.limit) * 100) + "%" }, title: "The scanner's own daily budget" })),
          h("div", { class: "legend" }, groups.map((g) => h("span", {}, h("i", { style: { background: g.color } }), `${g.name} ${num(g.n)}`)),
            h("span", {}, h("i", { style: { background: "var(--text)", width: "3px" } }), `scanner budget ${num(u.budget)}`)))),
      panel("Recent activity (last 40 scans)", opts({ icon: "chart-column" }), h("div", { class: "row sub" },
        `${num(s.recent_totals.calls)} calls · ${num(s.recent_totals.fetched)} listings processed · ${num(s.recent_totals.new)} new · ${num(s.recent_totals.duplicates)} duplicates skipped · ${num(s.recent_totals.opportunities)} opportunities found · ${num(s.recent_totals.low_confidence)} low-confidence matches`)),
      panel("Data sources", opts({ icon: "database" }), h("div", { class: "stack", style: { gap: "6px" } }, health.sources.map((x) =>
        h("div", { class: "row" }, h("span", { class: "dot " + (x.ok ? "ok" : "warn") }), h("b", {}, x.name), h("span", { class: "sub" }, x.ok ? "working" : x.detail || "having trouble"))))),
      panel("Logs", opts({ icon: "list", actions: h("div", { class: "row" }, logQ, h("label", { class: "check" }, errorsOnly, "Errors only")) }), logBox));
    loadLogs();
  }
  await load().catch((e) => body.replaceChildren(h("div", { class: "notice bad" }, e.message)));
  const t = setInterval(() => { if (!document.hidden) load().catch(() => {}); }, 15000);
  return () => clearInterval(t);
}
