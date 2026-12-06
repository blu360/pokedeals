// A Robinhood-style value chart for your holdings: one big number, the change over the range, a line you can scrub.
import { api, h, money, segmented, store } from "./core.js";

const SVGNS = "http://www.w3.org/2000/svg";
const el = (tag, attrs = {}) => { const e = document.createElementNS(SVGNS, tag); for (const [k, v] of Object.entries(attrs)) e.setAttribute(k, v); return e; };
const RANGE_TEXT = { "1W": "past week", "1M": "past month", "3M": "past 3 months", "1Y": "past year", ALL: "all time" };

export function portfolioPanel({ scope = "all", compact = false, scopes = true } = {}) {
  let range = store.get("pfRange", "3M");
  scope = store.get("pfScope", scope);
  const big = h("div", { class: "pf-value num" }, "—");
  const change = h("div", { class: "pf-change num" });
  const label = h("div", { class: "pf-label" });
  const plot = h("div", { class: "pf-plot" });
  const foot = h("div", { class: "pf-foot sub" });
  const root = h("section", { class: "panel pf" + (compact ? " compact" : "") },
    h("div", { class: "pf-head" }, h("div", {}, label, big, change),
      scopes ? h("div", { class: "pf-scope" }, segmented([["business", "Business"], ["collection", "Collection"], ["all", "Everything"]], scope,
        (v) => { scope = v; store.set("pfScope", v); load(); }, "What to include")) : null),
    plot,
    h("div", { class: "pf-ranges" }, segmented(Object.keys(RANGE_TEXT).map((r) => [r, r]), range, (v) => { range = v; store.set("pfRange", v); load(); }, "Range"), h("span", { class: "spacer" }), foot));

  function setHeadline(value, delta, pct, when) {
    big.textContent = money(value);
    const up = delta >= 0;
    change.className = "pf-change num " + (delta === 0 ? "" : up ? "pos" : "neg");
    change.textContent = `${up ? "+" : "−"}${money(Math.abs(delta)).replace("−", "")}${pct == null ? "" : ` (${up ? "+" : "−"}${Math.abs(pct).toFixed(2)}%)`} ${when}`;
  }

  async function load() {
    label.textContent = scope === "collection" ? "Collection value (estimated)" : scope === "business" ? "Inventory value (estimated)" : "Portfolio value (estimated)";
    let d;
    try { d = await api(`/api/portfolio?scope=${scope}&range=${range}`); }
    catch (e) { plot.replaceChildren(h("p", { class: "sub" }, e.message)); return; }
    const pts = d.points;
    if (!d.items) {
      big.textContent = money(0); change.textContent = "";
      plot.replaceChildren(h("div", { class: "pf-empty sub" }, scope === "collection"
        ? "Nothing in your personal collection yet. Add cards in Inventory with the status “Personal collection” to follow their value."
        : "No inventory yet. Add cards you buy (or use “Mark purchased”) to follow their value here."));
      foot.textContent = "";
      return;
    }
    const first = pts[0], last = pts[pts.length - 1];
    setHeadline(last.value, d.change, d.change_pct, RANGE_TEXT[range]);
    foot.textContent = (d.unvalued_items ? `${d.unvalued_items} item(s) without a price are left out · ` : "") +
      `cost ${money(last.cost)} · gain ${money(d.gain, { sign: true })}` + (d.history_start ? ` · prices recorded since ${d.history_start}` : "");
    if (pts.length < 2) {
      plot.replaceChildren(h("div", { class: "pf-empty sub" }, "The line appears once prices have been recorded on at least two days. PokeDeals records TCGplayer prices each day it updates them."));
      return;
    }
    const W = 800, H = compact ? 150 : 220, pad = 6;
    const vals = pts.map((p) => p.value);
    const min = Math.min(...vals, ...pts.map((p) => p.cost)), max = Math.max(...vals, ...pts.map((p) => p.cost));
    const x = (i) => pad + (i / (pts.length - 1)) * (W - pad * 2);
    const y = (v) => pad + (1 - (v - min) / ((max - min) || 1)) * (H - pad * 2);
    const up = last.value >= first.value;
    const color = up ? "var(--pos)" : "var(--neg)";
    const svg = el("svg", { viewBox: `0 0 ${W} ${H}`, preserveAspectRatio: "none", class: "pf-svg", role: "img",
      "aria-label": `${label.textContent}: ${money(first.value)} to ${money(last.value)} over the ${RANGE_TEXT[range]}` });
    const line = pts.map((p, i) => `${x(i).toFixed(1)},${y(p.value).toFixed(1)}`).join(" ");
    const gid = "pfg" + Math.random().toString(36).slice(2, 7);
    const defs = el("defs");
    const grad = el("linearGradient", { id: gid, x1: 0, y1: 0, x2: 0, y2: 1 });
    grad.append(el("stop", { offset: "0", "stop-color": up ? "#22C55E" : "#EF4444", "stop-opacity": ".22" }), el("stop", { offset: "1", "stop-color": up ? "#22C55E" : "#EF4444", "stop-opacity": "0" }));
    defs.append(grad);
    svg.append(defs,
      el("polygon", { points: `${x(0)},${H} ${line} ${x(pts.length - 1)},${H}`, fill: `url(#${gid})` }),
      el("polyline", { points: pts.map((p, i) => `${x(i).toFixed(1)},${y(p.cost).toFixed(1)}`).join(" "), fill: "none", stroke: "var(--muted)",
        "stroke-width": 1.2, "stroke-dasharray": "4 4", "vector-effect": "non-scaling-stroke" }),
      el("polyline", { points: line, fill: "none", stroke: color, "stroke-width": 2.2, "vector-effect": "non-scaling-stroke", "stroke-linejoin": "round" }));
    const cross = el("line", { y1: 0, y2: H, stroke: "var(--muted)", "stroke-width": 1, "vector-effect": "non-scaling-stroke", visibility: "hidden" });
    const dot = el("circle", { r: 4, fill: color, stroke: "var(--surface)", "stroke-width": 2, visibility: "hidden" });
    svg.append(cross, dot);
    const tipDay = h("div", { class: "pf-day sub" });
    const wrap = h("div", { class: "pf-wrap" }, svg, tipDay);
    const scrub = (clientX) => {
      const box = svg.getBoundingClientRect();
      const i = Math.max(0, Math.min(pts.length - 1, Math.round(((clientX - box.left) / box.width) * (pts.length - 1))));
      const p = pts[i];
      cross.setAttribute("x1", x(i)); cross.setAttribute("x2", x(i)); cross.setAttribute("visibility", "visible");
      dot.setAttribute("cx", x(i)); dot.setAttribute("cy", y(p.value)); dot.setAttribute("visibility", "visible");
      setHeadline(p.value, p.value - first.value, first.value ? ((p.value - first.value) / first.value) * 100 : null,
        new Date(p.day + "T12:00:00").toLocaleDateString(undefined, { month: "short", day: "numeric", year: "numeric" }));
      tipDay.textContent = `${p.copies} cop${p.copies === 1 ? "y" : "ies"} · cost ${money(p.cost)}`;
    };
    const reset = () => { cross.setAttribute("visibility", "hidden"); dot.setAttribute("visibility", "hidden"); tipDay.textContent = ""; setHeadline(last.value, d.change, d.change_pct, RANGE_TEXT[range]); };
    wrap.addEventListener("mousemove", (e) => scrub(e.clientX));
    wrap.addEventListener("touchmove", (e) => { scrub(e.touches[0].clientX); }, { passive: true });
    wrap.addEventListener("mouseleave", reset);
    wrap.addEventListener("touchend", reset);
    plot.replaceChildren(wrap);
  }
  load();
  return root;
}
