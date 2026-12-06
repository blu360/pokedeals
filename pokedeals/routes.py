"""The API behind the sourcing terminal: opportunities, watchlists, presets, inventory, sales, calculators,
the dashboard, scanner control, integrations, alerts and data management. web.py keeps the original endpoints."""
from __future__ import annotations

import json
import logging
import sqlite3
import threading
from collections import deque
from datetime import datetime, timezone
from typing import Any, Callable, Iterator

import httpx
from fastapi import Body, Depends, FastAPI, HTTPException, Query
from fastapi.responses import PlainTextResponse

from . import backup, business, calculators, credentials, history, notify, opportunity, prefs as prefs_mod, sourcing
from . import watchlist as wl
from . import watchlists
from .config import Settings, load_keyset
from .db import connect
from .matcher import Matcher
from .onboarding import check_keys
from .pipeline import ScanRow
from .profit import InputError, break_even_resale, calculate, max_purchase_price
from .runtime import Runtime

GOOD = ("exceptional", "strong", "moderate")
USER_TABLES = ("inventory", "sales", "watchlist_items", "watchlists", "watchlist", "presets", "saved_opportunities",
               "dismissed", "match_reports", "alert_log", "inventory_snapshots")


class LogBuffer(logging.Handler):
    """The last few hundred warnings and errors, redacted, for the Scanner page's log view."""

    def __init__(self, size: int = 300):
        super().__init__(level=logging.WARNING)
        self.records: deque = deque(maxlen=size)

    def emit(self, record: logging.LogRecord) -> None:
        try:
            msg = record.getMessage()
            if record.exc_info and record.exc_info[1] is not None:
                msg += f": {type(record.exc_info[1]).__name__}: {record.exc_info[1]}"
            self.records.append({"at": datetime.fromtimestamp(record.created, timezone.utc).isoformat(),
                                 "level": record.levelname.lower(), "source": record.name,
                                 "message": history.redact(msg)[:1000]})
        except Exception:                      # noqa: BLE001 - logging must never raise
            pass


LOGS = LogBuffer()
logging.getLogger("pokedeals").addHandler(LOGS)


def _bad(e: Exception) -> HTTPException:
    return HTTPException(422, str(e))


def register(app: FastAPI, rt: Runtime, settings: Settings, row_to_dict: Callable[..., dict],
             gather: Callable[..., Any], first_run) -> None:

    def db() -> Iterator[sqlite3.Connection]:
        conn = connect(settings.db_path)
        try:
            yield conn
        finally:
            conn.close()

    # ---- opportunities ----

    def current(conn) -> tuple[list[ScanRow], dict, dict, dict, list[ScanRow]]:
        """(browsable rows, opportunities, first_seen, verified_at, older rows) from the feed, or a one-off look at
        the sample listings when there is no feed."""
        if rt.feed is not None:
            snap, opps = rt.feed.opportunities()
            fresh, older = rt.feed.split_browsable(snap.rows, snap.first_seen.get)
            return fresh, opps, snap.first_seen, snap.verified_at, older
        rows, _, _ = gather([], "all", Matcher(conn))
        p = prefs_mod.load(conn)
        prof = prefs_mod.profile(conn, p["fee_profile"])
        opps = {}
        for r in rows:
            o = opportunity.evaluate(r, settings, prof, p)
            if o is not None:
                opps[r.listing.id] = o
        return rows, opps, {}, {}, []

    def watch_index(conn) -> dict:
        idx: dict = {}
        for item in watchlists.items(conn):
            c = item["card"]
            idx.setdefault(wl.signature(c["name"], c["local_id"], c["official_count"]), []).append(item)
        return idx

    def watch_hits(row: ScanRow, opp: dict | None, idx: dict) -> list[dict]:
        out = []
        for item in idx.get(wl.row_signature(row), []):
            ok, notes = watchlists.check(item["rules"], opp, row.verdict.deal.condition if row.verdict.deal else None,
                                         row.listing.item_country)
            out.append({"list_id": item["list_id"], "list_name": item["list_name"], "meets_rules": ok, "notes": notes})
        return out

    def present(conn, row: ScanRow, opp: dict | None, first_seen: dict, verified_at: dict, idx: dict,
                saved: set, dismissed: set) -> dict:
        d = row_to_dict(row, bool(idx.get(wl.row_signature(row))))
        d.update(first_seen=first_seen.get(row.listing.id), verified_at=verified_at.get(row.listing.id),
                 opportunity=opp, watch=watch_hits(row, opp, idx), saved=row.listing.id in saved,
                 dismissed=row.listing.id in dismissed)
        return d

    def passes(row: ScanRow, o: dict, f: dict, idx: dict, dismissed: set) -> bool:
        l, d = row.listing, row.verdict.deal
        if not f["dismissed"] and l.id in dismissed:
            return False
        if not f["intl"] and (l.item_country or "US").upper() != "US":
            return False
        if f["min_profit"] is not None and o["net_profit"] < f["min_profit"]:
            return False
        if f["min_roi"] is not None and (o["roi"] is None or o["roi"] < f["min_roi"]):
            return False
        if f["max_cost"] is not None and o["acquisition"]["total"] > f["max_cost"]:
            return False
        if f["conditions"] and d.condition not in f["conditions"]:
            return False
        if f["confirmed"] and not l.card_condition:
            return False
        if f["min_confidence"] is not None and d.confidence < f["min_confidence"]:
            return False
        if f["valuation"] == "sales" and o["resale_basis"] == "tcgplayer-estimate":
            return False
        if f["format"] == "auction" and o["listing_type"] != "auction":
            return False
        if f["format"] == "bin" and o["listing_type"] != "buy-it-now":
            return False
        if f["max_age_hours"] is not None and (o["age_hours"] is None or o["age_hours"] > f["max_age_hours"]):
            return False
        if f["max_shipping"] is not None and o["acquisition"]["items"]["shipping"] > f["max_shipping"]:
            return False
        if f["risk"] == "low" and any(r["severity"] != "low" for r in o["risks"]):
            return False
        if f["risk"] == "none" and o["risks"]:
            return False
        card = d.match.card
        if f["set"] and (card is None or f["set"] not in card.set_name.lower()):
            return False
        if f["rarity"] and (card is None or f["rarity"] not in (card.rarity or "").lower()):
            return False
        if f["number"] and (card is None or f["number"] != card.local_id.lower().lstrip("0")):
            return False
        if f["variant"] and f["variant"] not in (d.match.variant or ""):
            return False
        if f["watchlist"] and not idx.get(wl.row_signature(row)):
            return False
        return True

    SORTS = {
        "score": lambda o, r, fs: -o["score"],
        "profit": lambda o, r, fs: -o["net_profit"],
        "roi": lambda o, r, fs: -(o["roi"] if o["roi"] is not None else -1e9),
        "margin": lambda o, r, fs: -(o["margin"] if o["margin"] is not None else -1e9),
        "discount": lambda o, r, fs: -o["discount"],
        "cost": lambda o, r, fs: o["acquisition"]["total"],
        "confidence": lambda o, r, fs: -o["match_confidence"],
        "ending": lambda o, r, fs: r.listing.end_time.timestamp() if r.listing.end_time else 1e18,
    }

    @app.get("/api/opportunities")
    def list_opportunities(
        tiers: str = Query(default="exceptional,strong,moderate", max_length=100),
        q: str = Query(default="", max_length=100),
        sort: str = Query(default="score", max_length=20),
        min_profit: float | None = None, min_roi: float | None = None, max_cost: float | None = None,
        conditions: str = Query(default="", max_length=40),
        intl: bool = False, watchlist: bool = False, confirmed: bool = False, dismissed: bool = False,
        set_name: str = Query(default="", max_length=80, alias="set"), rarity: str = Query(default="", max_length=60),
        number: str = Query(default="", max_length=20), variant: str = Query(default="", max_length=40),
        min_confidence: float | None = Query(default=None, ge=0, le=1),
        valuation: str = Query(default="any", pattern="^(any|sales)$"),
        format: str = Query(default="any", pattern="^(any|auction|bin)$"),
        max_age_hours: float | None = Query(default=None, ge=0),
        max_shipping: float | None = Query(default=None, ge=0),
        risk: str = Query(default="any", pattern="^(any|low|none)$"),
        offset: int = Query(default=0, ge=0, le=100_000), limit: int = Query(default=60, ge=1, le=200),
        conn=Depends(db),
    ) -> dict:
        """Opportunities from the live feed, filtered and sorted. `counts` covers every tier under the other filters,
        so each tier chip can say how many it would show."""
        rows, opps, first_seen, verified_at, older = current(conn)
        needle = q.strip().lower()
        if needle:                                  # a search also reaches listings older than the browse window
            rows = [r for r in rows + older if needle in r.listing.title.lower()
                    or (r.match.card is not None and needle in r.match.card.name.lower())]
        idx = watch_index(conn)
        gone = sourcing.dismissed_ids(conn)
        keep = sourcing.saved_ids(conn)
        f = {"min_profit": min_profit, "min_roi": min_roi, "max_cost": max_cost, "intl": intl, "watchlist": watchlist,
             "conditions": [c for c in conditions.upper().split(",") if c], "confirmed": confirmed,
             "dismissed": dismissed, "set": set_name.strip().lower(), "rarity": rarity.strip().lower(),
             "number": number.strip().lower().lstrip("0"), "variant": variant.strip().lower(),
             "min_confidence": min_confidence, "valuation": valuation, "format": format,
             "max_age_hours": max_age_hours, "max_shipping": max_shipping, "risk": risk}
        wanted = {t for t in tiers.split(",") if t in opportunity.TIER_ORDER}
        counts = {t: 0 for t in opportunity.TIER_ORDER}
        matched = []
        for r in rows:
            o = opps.get(r.listing.id)
            if o is None or not passes(r, o, f, idx, gone):
                continue
            counts[o["tier"]] += 1
            if o["tier"] in wanted:
                matched.append((r, o))
        key = SORTS.get(sort)
        if sort == "newest":
            matched.sort(key=lambda ro: first_seen.get(ro[0].listing.id) or "", reverse=True)
        elif key is not None:
            matched.sort(key=lambda ro: key(ro[1], ro[0], first_seen))
        page = matched[offset:offset + limit]
        info = rt.feed.info() if rt.feed is not None else None
        return {"mode": rt.mode, "total": len(matched), "offset": offset, "limit": limit, "counts": counts,
                "tracked": len(rows), "older": len(older) if not needle else 0, "feed": info,
                "rows": [present(conn, r, o, first_seen, verified_at, idx, keep, gone) for r, o in page]}

    @app.get("/api/opportunities-by-card")
    def opportunities_by_card(conn=Depends(db)) -> dict:
        """How many current Moderate-or-better opportunities each card has (for the explorer's card tiles)."""
        rows, opps, *_ = current(conn)
        counts: dict[str, int] = {}
        for r in rows:
            o = opps.get(r.listing.id)
            if o is not None and o["tier"] in GOOD and r.match.card is not None:
                counts[r.match.card.id] = counts.get(r.match.card.id, 0) + 1
        return {"counts": counts}

    def find(conn, listing_id: str) -> tuple[ScanRow, dict | None, dict, dict]:
        rows, opps, first_seen, verified_at, older = current(conn)
        for r in rows + older:
            if r.listing.id == listing_id:
                return r, opps.get(listing_id), first_seen, verified_at
        raise HTTPException(404, "That listing is no longer tracked (it may have sold or expired).")

    @app.get("/api/opportunities/{listing_id}")
    def opportunity_detail(listing_id: str, conn=Depends(db)) -> dict:
        r, o, first_seen, verified_at = find(conn, listing_id)
        out = present(conn, r, o, first_seen, verified_at, watch_index(conn), sourcing.saved_ids(conn),
                      sourcing.dismissed_ids(conn))
        if o is not None:
            prof = prefs_mod.profile(conn, o["fee_profile"]["id"])
            out["opportunity"] = {**o, "break_even": break_even_resale(o["acquisition"]["total"], prof)}
            out["methodology"] = [
                "Worth: TCGplayer's market price for this card and print, in the listing's condition "
                "(from TCGplayer's recorded sales in that condition when available, otherwise a share of the "
                "Near Mint price).",
                "Expected resale: that worth, or the typical eBay asking price for the same card when eBay trades it "
                "lower (asking prices, not completed sales).",
                f"Selling costs: your fee profile ({prof.name}). Conservative and optimistic scenarios are the "
                "expected resale minus and plus your scenario spread (an assumption, not market data).",
                "Score: profit, ROI, match confidence, valuation confidence, freshness and stated condition, minus "
                "risk flags. Missing information earns no points.",
            ]
        return out

    @app.post("/api/opportunities/{listing_id}/dismiss")
    def dismiss(listing_id: str, body: dict = Body(default={}), conn=Depends(db)) -> dict:
        sourcing.dismiss(conn, listing_id, undo=bool(body.get("undo")))
        return {"dismissed": not body.get("undo")}

    @app.post("/api/opportunities/{listing_id}/save")
    def save(listing_id: str, body: dict = Body(default={}), conn=Depends(db)) -> dict:
        r, o, first_seen, verified_at = find(conn, listing_id)
        data = present(conn, r, o, first_seen, verified_at, {}, set(), set())
        try:
            sourcing.save_opportunity(conn, listing_id, data, str(body.get("note") or ""))
        except InputError as e:
            raise _bad(e) from None
        return {"saved": True}

    @app.delete("/api/opportunities/{listing_id}/save")
    def unsave(listing_id: str, conn=Depends(db)) -> dict:
        return {"removed": sourcing.unsave_opportunity(conn, listing_id)}

    @app.post("/api/opportunities/{listing_id}/report")
    def report(listing_id: str, body: dict = Body(default={}), conn=Depends(db)) -> dict:
        r, *_ = find(conn, listing_id)
        sourcing.report_match(conn, listing_id, r.match.card.id if r.match.card else None, r.listing.title,
                              str(body.get("note") or ""))
        sourcing.dismiss(conn, listing_id)
        return {"reported": True}

    @app.post("/api/opportunities/{listing_id}/purchase")
    def purchased(listing_id: str, body: dict = Body(default={}), conn=Depends(db)) -> dict:
        r, o, first_seen, verified_at = find(conn, listing_id)
        try:
            item_id = business.from_opportunity(conn, row_to_dict(r), o, int(body.get("quantity") or 1))
        except (InputError, ValueError) as e:
            raise _bad(e) from None
        return {"inventory_id": item_id}

    @app.get("/api/saved")
    def saved_list(conn=Depends(db)) -> dict:
        return {"saved": sourcing.saved(conn)}

    @app.get("/api/match-reports")
    def reports(conn=Depends(db)) -> dict:
        return {"reports": sourcing.match_reports(conn)}

    # ---- history and market ----

    @app.get("/api/history/opportunities")
    def opp_history(days: int = Query(default=30, ge=1, le=365), limit: int = Query(default=200, ge=1, le=2000),
                    conn=Depends(db)) -> dict:
        return {"rows": history.recent_opportunities(conn, limit, days), "series": history.discovery_series(conn, days)}

    @app.get("/api/market/trending")
    def trending(days: int = Query(default=7, ge=1, le=90), conn=Depends(db)) -> dict:
        return {"frequent": history.frequent_cards(conn, days, 24), "movers": history.movers(conn, days),
                "days": days}

    @app.get("/api/cards/{card_id}/history")
    def card_history(card_id: str, conn=Depends(db)) -> dict:
        if wl.get_card(conn, card_id) is None:
            raise HTTPException(404, f"unknown card id: {card_id}")
        rows, opps, first_seen, _, _ = current(conn)
        active = [{"id": r.listing.id, "title": r.listing.title, "price": r.listing.price, "url": r.listing.url,
                   "image": r.listing.image, "opportunity": opps.get(r.listing.id)}
                  for r in rows if r.match.card is not None and r.match.card.id == card_id and r.listing.id in opps]
        active.sort(key=lambda a: -a["opportunity"]["score"])
        owned = [business.item_view(conn, i, settings) for i in
                 conn.execute("SELECT * FROM inventory WHERE card_id = ? ORDER BY id DESC", (card_id,)).fetchall()]
        return {"prices": history.price_series(conn, card_id), "span": history.history_span(conn),
                "asks": history.ask_series(conn, card_id),
                "listings": active[:30],
                "opportunities": [dict(r) for r in conn.execute(
                    "SELECT * FROM deal_log WHERE card_id = ? ORDER BY first_seen DESC LIMIT 30", (card_id,))],
                "inventory": owned,
                "watching": [i for i in watchlists.items(conn) if i["card"]["id"] == card_id]}

    @app.get("/api/suggest")
    def suggest(q: str = Query(default="", max_length=60), conn=Depends(db)) -> dict:
        """Autocomplete for the global search: cards and sets."""
        text = q.strip()
        if len(text) < 2:
            return {"cards": [], "sets": []}
        cards = wl.search_cards_page(conn, text, 8, 0, "relevance").cards
        sets = [dict(r) for r in conn.execute(
            "SELECT id, name, release_date FROM sets WHERE lower(name) LIKE ? ORDER BY release_date DESC LIMIT 5",
            (f"%{text.lower()}%",))]
        return {"cards": cards, "sets": sets}

    # ---- presets ----

    @app.get("/api/presets")
    def presets_list(conn=Depends(db)) -> dict:
        return {"presets": sourcing.presets(conn)}

    @app.post("/api/presets")
    def presets_add(body: dict = Body(...), conn=Depends(db)) -> dict:
        try:
            return {"id": sourcing.save_preset(conn, body.get("name"), body.get("filters") or {})}
        except InputError as e:
            raise _bad(e) from None

    @app.put("/api/presets/{preset_id}")
    def presets_edit(preset_id: int, body: dict = Body(...), conn=Depends(db)) -> dict:
        try:
            return {"id": sourcing.save_preset(conn, body.get("name"), body.get("filters") or {}, preset_id)}
        except InputError as e:
            raise _bad(e) from None

    @app.delete("/api/presets/{preset_id}")
    def presets_delete(preset_id: int, conn=Depends(db)) -> dict:
        return {"removed": sourcing.delete_preset(conn, preset_id)}

    # ---- watchlists ----

    @app.get("/api/watchlists")
    def wl_all(conn=Depends(db)) -> dict:
        return {"lists": watchlists.lists(conn), "items": watchlists.items(conn)}

    @app.post("/api/watchlists")
    def wl_create(body: dict = Body(...), conn=Depends(db)) -> dict:
        try:
            return {"id": watchlists.create(conn, body.get("name"), bool(body.get("notify", True)))}
        except InputError as e:
            raise _bad(e) from None

    @app.put("/api/watchlists/{list_id}")
    def wl_update(list_id: int, body: dict = Body(...), conn=Depends(db)) -> dict:
        try:
            ok = watchlists.update(conn, list_id, name=body.get("name"), notify=body.get("notify"))
        except InputError as e:
            raise _bad(e) from None
        if not ok:
            raise HTTPException(404, "no such list")
        return {"updated": True}

    @app.delete("/api/watchlists/{list_id}")
    def wl_delete(list_id: int, conn=Depends(db)) -> dict:
        return {"removed": watchlists.delete(conn, list_id)}

    @app.put("/api/watchlists/{list_id}/items/{card_id}")
    def wl_item(list_id: int, card_id: str, body: dict = Body(default={}), conn=Depends(db)) -> dict:
        try:
            if not watchlists.add_item(conn, list_id, card_id, **body):
                raise HTTPException(404, "unknown list or card")
        except InputError as e:
            raise _bad(e) from None
        return {"saved": True}

    @app.delete("/api/watchlists/{list_id}/items/{card_id}")
    def wl_item_delete(list_id: int, card_id: str, conn=Depends(db)) -> dict:
        return {"removed": watchlists.remove_item(conn, list_id, card_id)}

    @app.get("/api/watchlists/export")
    def wl_export(conn=Depends(db)) -> PlainTextResponse:
        return PlainTextResponse(watchlists.dumps(conn), media_type="application/json",
                                 headers={"Content-Disposition": 'attachment; filename="pokedeals-watchlists.json"'})

    @app.post("/api/watchlists/import")
    def wl_import(body: dict = Body(...), conn=Depends(db)) -> dict:
        try:
            return watchlists.import_lists(conn, body)
        except InputError as e:
            raise _bad(e) from None

    # ---- inventory and sales ----

    @app.get("/api/inventory")
    def inv_list(q: str = Query(default="", max_length=100), status: str = Query(default="", max_length=30),
                 sort: str = Query(default="recent", max_length=20), limit: int = Query(default=100, ge=1, le=500),
                 offset: int = Query(default=0, ge=0), conn=Depends(db)) -> dict:
        return business.list_items(conn, settings, q=q, status=status, sort=sort, limit=limit, offset=offset)

    @app.post("/api/inventory")
    def inv_add(body: dict = Body(...), conn=Depends(db)) -> dict:
        try:
            item_id = business.add_item(conn, body)
        except InputError as e:
            raise _bad(e) from None
        return {"id": item_id, "item": business.item_view(conn, business.get_item_row(conn, item_id), settings)}

    @app.put("/api/inventory/{item_id}")
    def inv_edit(item_id: int, body: dict = Body(...), conn=Depends(db)) -> dict:
        try:
            if not business.update_item(conn, item_id, body):
                raise HTTPException(404, "no such inventory item")
        except InputError as e:
            raise _bad(e) from None
        return {"item": business.item_view(conn, business.get_item_row(conn, item_id), settings)}

    @app.post("/api/inventory/bulk")
    def inv_bulk(body: dict = Body(...), conn=Depends(db)) -> dict:
        """Apply the same change (status, location, ...) to several items, or delete them."""
        ids = [int(i) for i in (body.get("ids") or [])][:1000]
        if body.get("delete"):
            return {"changed": sum(business.delete_item(conn, i) for i in ids)}
        change = {k: v for k, v in (body.get("set") or {}).items() if k in ("status", "location", "target_price")}
        try:
            return {"changed": sum(business.update_item(conn, i, change) for i in ids)}
        except InputError as e:
            raise _bad(e) from None

    @app.delete("/api/inventory/{item_id}")
    def inv_delete(item_id: int, conn=Depends(db)) -> dict:
        return {"removed": business.delete_item(conn, item_id)}

    @app.get("/api/portfolio")
    def portfolio_value(scope: str = Query(default="all", pattern="^(all|business|collection)$"),
                        range: str = Query(default="3M", pattern="^(1W|1M|3M|1Y|ALL)$"), conn=Depends(db)) -> dict:
        """Estimated value of your holdings over time (business inventory, personal collection or both)."""
        return business.portfolio(conn, settings, scope, range)

    @app.get("/api/inventory/summary")
    def inv_summary(conn=Depends(db)) -> dict:
        return {**business.inventory_summary(conn, settings), "history": business.inventory_history(conn),
                "statuses": business.STATUS_LABELS}

    @app.get("/api/inventory/export.csv")
    def inv_export(conn=Depends(db)) -> PlainTextResponse:
        return PlainTextResponse(business.export_inventory_csv(conn), media_type="text/csv",
                                 headers={"Content-Disposition": 'attachment; filename="pokedeals-inventory.csv"'})

    @app.post("/api/inventory/import")
    def inv_import(body: dict = Body(...), conn=Depends(db)) -> dict:
        text = str(body.get("csv") or "")
        if len(text) > 5_000_000:
            raise HTTPException(413, "That file is too large (5 MB at most).")
        try:
            return business.import_inventory_csv(conn, text)
        except InputError as e:
            raise _bad(e) from None

    @app.get("/api/sales")
    def sales_list(start: str | None = None, end: str | None = None, conn=Depends(db)) -> dict:
        try:
            return {"sales": business.list_sales(conn, start, end)}
        except InputError as e:
            raise _bad(e) from None

    @app.post("/api/sales")
    def sales_add(body: dict = Body(...), conn=Depends(db)) -> dict:
        try:
            sale_id = business.record_sale(conn, body)
        except InputError as e:
            raise _bad(e) from None
        return {"id": sale_id, "sale": business.sale_view(conn.execute("SELECT * FROM sales WHERE id = ?",
                                                                        (sale_id,)).fetchone())}

    @app.delete("/api/sales/{sale_id}")
    def sales_delete(sale_id: int, conn=Depends(db)) -> dict:
        return {"removed": business.delete_sale(conn, sale_id)}

    @app.get("/api/sales/export.csv")
    def sales_export(conn=Depends(db)) -> PlainTextResponse:
        return PlainTextResponse(business.export_sales_csv(conn), media_type="text/csv",
                                 headers={"Content-Disposition": 'attachment; filename="pokedeals-sales.csv"'})

    @app.get("/api/analytics")
    def analytics(start: str | None = None, end: str | None = None, conn=Depends(db)) -> dict:
        try:
            return business.analytics(conn, start, end)
        except InputError as e:
            raise _bad(e) from None

    # ---- calculators ----

    @app.post("/api/calc/profit")
    def calc_profit(body: dict = Body(...), conn=Depends(db)) -> dict:
        prof = prefs_mod.profile(conn, body.get("profile"))
        args = dict(acquisition_shipping=body.get("shipping") or 0, grading=body.get("grading") or 0,
                    other_acquisition=body.get("other_acquisition") or 0, other_selling=body.get("other_selling") or 0,
                    international=bool(body.get("international")))
        try:
            out = calculate(body.get("purchase_price"), body.get("resale_price"), prof, **args)
            out["max_purchase_price"] = max_purchase_price(
                body.get("resale_price"), prof, target_profit=body.get("target_profit"),
                target_roi=body.get("target_roi"), **args)
        except InputError as e:
            raise _bad(e) from None
        out["profile_name"] = prof.name
        return out

    @app.post("/api/calc/grading")
    def calc_grading(body: dict = Body(...), conn=Depends(db)) -> dict:
        try:
            return calculators.grading(body, prefs_mod.profile(conn, body.get("profile")))
        except InputError as e:
            raise _bad(e) from None

    @app.post("/api/calc/lot")
    def calc_lot(body: dict = Body(...), conn=Depends(db)) -> dict:
        try:
            return calculators.lot(body, prefs_mod.profile(conn, body.get("profile")))
        except InputError as e:
            raise _bad(e) from None

    # ---- preferences and fee profiles ----

    @app.get("/api/prefs")
    def prefs_get(conn=Depends(db)) -> dict:
        return {"prefs": prefs_mod.load(conn),
                "profiles": [p.to_dict() for p in prefs_mod.profiles(conn)],
                "tier_labels": opportunity.TIER_LABELS}

    @app.put("/api/prefs")
    def prefs_put(body: dict = Body(...), conn=Depends(db)) -> dict:
        try:
            return {"prefs": prefs_mod.save(conn, body)}
        except InputError as e:
            raise _bad(e) from None

    @app.post("/api/fee-profiles")
    def profile_save(body: dict = Body(...), conn=Depends(db)) -> dict:
        try:
            return {"profile": prefs_mod.save_profile(conn, body).to_dict()}
        except InputError as e:
            raise _bad(e) from None

    @app.delete("/api/fee-profiles/{profile_id}")
    def profile_delete(profile_id: str, conn=Depends(db)) -> dict:
        try:
            return {"removed": prefs_mod.delete_profile(conn, profile_id)}
        except InputError as e:
            raise _bad(e) from None

    # ---- dashboard ----

    @app.get("/api/dashboard")
    def dashboard(conn=Depends(db)) -> dict:
        rows, opps, first_seen, _, _ = current(conn)
        gone = sourcing.dismissed_ids(conn)
        idx = watch_index(conn)
        active = [(r, opps[r.listing.id]) for r in rows if r.listing.id in opps and r.listing.id not in gone
                  and opps[r.listing.id]["tier"] in GOOD and (r.listing.item_country or "US").upper() == "US"]
        margins = [o["margin"] for _, o in active if o["margin"] is not None]
        matches = sum(1 for r, o in active if any(h["meets_rules"] for h in watch_hits(r, o, idx)))
        active.sort(key=lambda ro: -ro[1]["score"])
        info = rt.feed.info() if rt.feed is not None else None
        inv = business.inventory_summary(conn, settings)
        recent_buys = [business.item_view(conn, r, settings) for r in conn.execute(
            "SELECT * FROM inventory ORDER BY coalesce(purchase_date, created_at) DESC, id DESC LIMIT 5")]
        return {
            "mode": rt.mode,
            "kpis": {
                "active_opportunities": len(active),
                "exceptional": sum(1 for _, o in active if o["tier"] == "exceptional"),
                "avg_margin": round(sum(margins) / len(margins), 1) if margins else None,
                "estimated_profit_available": round(sum(o["net_profit"] for _, o in active), 2),
                "watchlist_matches": matches,
                "inventory_value": inv["estimated_value"], "inventory_cost": inv["cost"],
                "unrealized": inv["unrealized"], "realized_profit": inv["realized_profit"],
                "inventory_copies": inv["copies"], "unvalued_items": inv["unvalued_items"],
            },
            "scanner": scanner_state(conn),
            "featured": [present(conn, r, o, first_seen, {}, idx, set(), set()) for r, o in active[:8]],
            "recent": history.recent_opportunities(conn, 10),
            "frequent": history.frequent_cards(conn, 7, 8),
            "discoveries": history.discovery_series(conn, 30),
            "recent_purchases": recent_buys,
            "recent_sales": business.list_sales(conn, limit=5),
            "monthly": business.analytics(conn)["monthly"][-12:],
            "inventory_history": business.inventory_history(conn, 180),
            "feed": info,
        }

    # ---- scanner ----

    def scanner_state(conn) -> dict:
        f = rt.feed
        info = f.info() if f is not None else {}
        if f is None:
            state = "disconnected" if rt.mode != "live" else "stopped"
        elif info.get("paused"):
            state = "paused"
        elif first_run.state == "running":
            state = "setting-up"
        elif info.get("backoff_until"):
            state = "rate-limited"
        elif info.get("cycling") or info.get("job"):
            state = "scanning"
        elif info.get("error") and not info.get("last_success_at"):
            state = "failing"
        else:
            state = "idle" if info.get("running") else "stopped"
        return {"state": state, "job": info.get("job"), "last_attempt_at": info.get("last_attempt_at"),
                "last_success_at": info.get("last_success_at") or history.last_success(conn),
                "next_cycle_at": info.get("next_cycle_at"), "error": info.get("error"),
                "fast_interval": info.get("fast_interval"), "backoff_until": info.get("backoff_until"),
                "calls_today": sum((info.get("calls_by_task") or {}).values()), "limit": settings.ebay_daily_limit,
                "tracked": info.get("tracked"), "opportunities": info.get("opportunities")}

    @app.get("/api/scanner")
    def scanner(conn=Depends(db)) -> dict:
        cards = conn.execute("SELECT count(*) FROM cards").fetchone()[0]
        priced = conn.execute("SELECT count(DISTINCT card_id) FROM card_prices WHERE market > 0").fetchone()[0]
        recent = history.scans(conn, 40)
        totals = {k: sum(s[k] for s in recent) for k in ("calls", "fetched", "new", "duplicates", "opportunities",
                                                          "low_confidence")}
        return {**scanner_state(conn), "recent_scans": recent, "recent_totals": totals,
                "coverage": {"cards": cards, "priced": priced,
                             "pct": round(priced / cards * 100, 1) if cards else None},
                "prices_as_of": conn.execute("SELECT max(prices_updated) FROM cards").fetchone()[0],
                "price_history": history.history_span(conn),
                "settings": {"fast_min": settings.feed_fast_min_seconds, "fast_max": settings.feed_fast_max_seconds,
                             "full_minutes": round(settings.feed_interval_seconds / 60),
                             "daily_budget": settings.feed_daily_call_budget,
                             "browse_hours": settings.feed_browse_hours}}

    def _need_feed():
        if rt.feed is None:
            raise HTTPException(409, "The scanner needs eBay keys: connect eBay under Integrations.")
        return rt.feed

    @app.post("/api/scanner/pause")
    def scanner_pause() -> dict:
        _need_feed().pause()
        return {"paused": True}

    @app.post("/api/scanner/resume")
    def scanner_resume() -> dict:
        _need_feed().resume()
        return {"paused": False}

    @app.post("/api/scanner/scan")
    def scanner_scan() -> dict:
        _need_feed().poll_now()
        return {"queued": True}

    @app.post("/api/scanner/prices")
    def scanner_prices() -> dict:
        f = _need_feed()
        threading.Thread(target=f.refresh_prices_if_stale, name="pokedeals-prices", daemon=True).start()
        return {"started": True}

    @app.get("/api/scanner/log")
    def scanner_log(q: str = Query(default="", max_length=80), errors: bool = False, conn=Depends(db)) -> dict:
        needle = q.strip().lower()
        logs = [r for r in reversed(LOGS.records) if not needle or needle in r["message"].lower()]
        return {"scans": history.scans(conn, 200, q, errors), "messages": logs[:200]}

    # ---- integrations ----

    def key_source() -> str | None:
        if credentials.env_value("EBAY_CLIENT_ID"):
            return "environment"
        if credentials.stored():
            return "keyring or private file"
        if load_keyset().get("client_id"):
            return "keyset.txt"
        return None

    @app.get("/api/integrations")
    def integrations(conn=Depends(db)) -> dict:
        src = rt.source
        expiry = getattr(src, "_token_expiry", 0) or None
        info = rt.feed.info() if rt.feed is not None else {}
        return {
            "ebay": {
                "configured": rt.mode == "live", "key_source": key_source(),
                "environment": getattr(src, "env", None), "marketplace": settings.ebay_marketplace,
                "token_expires_at": datetime.fromtimestamp(expiry, timezone.utc).isoformat() if expiry else None,
                "last_success_at": info.get("last_success_at") or history.last_success(conn),
                "error": info.get("error"), "calls_today": sum((info.get("calls_by_task") or {}).values()),
                "daily_limit": settings.ebay_daily_limit, "daily_budget": settings.feed_daily_call_budget,
                "buyer_zip_set": bool(getattr(src, "buyer_zip", "")),
                "env_locked": bool(credentials.env_value("EBAY_CLIENT_ID")),
            },
            "pricing": {
                "tcgcsv": {"prices_as_of": conn.execute("SELECT max(prices_updated) FROM cards").fetchone()[0],
                           "checked_at": info.get("prices_checked_at")},
                "tcgplayer_conditions": rt.conditions.state() if rt.conditions is not None else None,
            },
            "notifications": notify.public_view(conn)["configured"],
        }

    @app.post("/api/integrations/ebay")
    def ebay_connect(body: dict = Body(...)) -> dict:
        """Check the keys with eBay, keep them privately (keyring or owner-only file) and reconnect."""
        cid, secret = str(body.get("client_id") or "").strip(), str(body.get("client_secret") or "").strip()
        if not cid or not secret or len(cid) > 200 or len(secret) > 200:
            raise HTTPException(422, "Enter both the App ID and the Cert ID.")
        if credentials.env_value("EBAY_CLIENT_ID"):
            raise HTTPException(409, "Keys come from environment variables here; change them there and restart.")
        ok, detail = check_keys(cid, secret)
        if not ok:
            raise HTTPException(400, f"eBay did not accept those keys: {history.redact(detail)}")
        credentials.save(cid, secret)
        rt.reconnect()
        app.state.feed = rt.feed
        return {"connected": True, "environment": detail}

    @app.post("/api/integrations/ebay/test")
    def ebay_test() -> dict:
        if rt.mode != "live":
            raise HTTPException(409, "No eBay keys are set up yet.")
        src = rt.source
        src._token = None
        try:
            src._auth()
        except httpx.HTTPError as e:
            return {"ok": False, "error": history.redact(str(e))}
        return {"ok": True, "environment": src.env}

    @app.delete("/api/integrations/ebay")
    def ebay_disconnect() -> dict:
        if credentials.env_value("EBAY_CLIENT_ID"):
            raise HTTPException(409, "Keys come from environment variables here; remove them there and restart.")
        credentials.forget()
        rt.reconnect()
        app.state.feed = rt.feed
        return {"connected": rt.mode == "live"}

    # ---- alerts ----

    @app.get("/api/alerts")
    def alerts_list(conn=Depends(db)) -> dict:
        return {"alerts": history.alerts(conn, 100), "unread": history.unread_alerts(conn)}

    @app.post("/api/alerts/read")
    def alerts_read(conn=Depends(db)) -> dict:
        history.mark_alerts_read(conn)
        return {"unread": 0}

    # ---- data management ----

    @app.get("/api/backups")
    def backups_list() -> dict:
        return {"backups": backup.list_backups(settings.db_path)}

    @app.post("/api/backups/restore")
    def backups_restore(body: dict = Body(...)) -> dict:
        name = str(body.get("name") or "")
        match = [b for b in backup.list_backups(settings.db_path) if b["name"] == name]
        if not match:
            raise HTTPException(404, "no such backup")
        from pathlib import Path
        return {"restored": backup.restore_backup(settings.db_path, Path(match[0]["path"]))}

    @app.get("/api/data/export")
    def data_export(conn=Depends(db)) -> PlainTextResponse:
        data = backup.snapshot(conn)
        return PlainTextResponse(json.dumps(data, indent=2), media_type="application/json",
                                 headers={"Content-Disposition": 'attachment; filename="pokedeals-data.json"'})

    @app.post("/api/data/delete")
    def data_delete(body: dict = Body(...), conn=Depends(db)) -> dict:
        """Delete all of your own data (inventory, sales, watchlists, presets, alerts, preferences). The card
        catalogue and stored listings stay. Needs the confirmation phrase."""
        if body.get("confirm") != "DELETE MY DATA":
            raise HTTPException(422, 'Type DELETE MY DATA to confirm.')
        for t in USER_TABLES:
            conn.execute(f"DELETE FROM {t}")
        conn.execute("DELETE FROM app_settings WHERE key IN ('prefs', 'notify_config', 'buyer_zip', 'presets_seeded')")
        conn.commit()
        return {"deleted": True}
