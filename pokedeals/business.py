"""Inventory and sales: what you bought, what it cost, what it is estimated to be worth, and what you made.

Cost basis for a purchase line = unit price x copies bought + shipping + tax + grading + other costs, spread evenly
over the copies. A sale fixes the cost basis of the copies it sold at that moment, so later edits to the item never
rewrite past profit. Estimated values are estimates (TCGplayer market price, scaled for condition) and are kept
apart from realized profit, which comes only from recorded sales. This is a record-keeping aid, not accounting or
tax software.
"""
from __future__ import annotations

import csv
import io
import math
import sqlite3
from datetime import date, datetime, timezone

from .config import Settings
from .profit import InputError
from . import watchlist as wl

STATUSES = ("purchased", "in_transit", "received", "awaiting_grading", "submitted_grading", "ready", "listed",
            "sold", "returned", "collection")
STATUS_LABELS = {"purchased": "Purchased", "in_transit": "In transit", "received": "Received",
                 "awaiting_grading": "Awaiting grading", "submitted_grading": "Submitted for grading",
                 "ready": "Ready to list", "listed": "Listed", "sold": "Sold", "returned": "Returned",
                 "collection": "Personal collection"}
CONDITIONS = ("NM", "LP", "MP", "HP", "DMG")
TEXT_FIELDS = ("card_id", "name", "set_name", "number", "variant", "language", "condition", "grader", "grade",
               "cert_number", "purchase_date", "source", "listing_id", "status", "location", "notes")
MONEY_FIELDS = ("unit_price", "shipping", "tax", "grading_cost", "other_cost", "market_override", "target_price")
INT_FIELDS = ("quantity", "quantity_bought")
SALE_MONEY = ("sale_price", "shipping_charged", "marketplace_fees", "payment_fees", "shipping_cost", "packaging",
              "refunds", "other_costs")


def _money(name: str, v, optional: bool = False) -> float | None:
    if v in (None, ""):
        if optional:
            return None
        return 0.0
    try:
        f = float(str(v).replace("$", "").replace(",", "").strip())
    except (TypeError, ValueError):
        raise InputError(f"{name.replace('_', ' ')} must be a number") from None
    if not math.isfinite(f) or f < 0 or f > 10_000_000:
        raise InputError(f"{name.replace('_', ' ')} must be between 0 and 10,000,000")
    return round(f, 2)


def _date(name: str, v) -> str | None:
    if v in (None, ""):
        return None
    try:
        return date.fromisoformat(str(v)[:10]).isoformat()
    except ValueError:
        raise InputError(f"{name.replace('_', ' ')} must be a date like 2026-11-30") from None


def _clean_item(conn: sqlite3.Connection, data: dict, partial: bool) -> dict:
    out: dict = {}
    for k in TEXT_FIELDS:
        if k in data:
            v = data[k]
            out[k] = None if v in (None, "") else str(v).strip()[:500 if k == "notes" else 120]
    for k in MONEY_FIELDS:
        if k in data:
            out[k] = _money(k, data[k], optional=k in ("market_override", "target_price"))
    for k in INT_FIELDS:
        if k in data:
            try:
                n = int(float(data[k]))
            except (TypeError, ValueError):
                raise InputError(f"{k.replace('_', ' ')} must be a whole number") from None
            if not 0 <= n <= 100_000:
                raise InputError(f"{k.replace('_', ' ')} must be between 0 and 100,000")
            out[k] = n
    if "purchase_date" in out:
        out["purchase_date"] = _date("purchase_date", out["purchase_date"])
    if out.get("condition") is not None:
        out["condition"] = out["condition"].upper()
        if out["condition"] not in CONDITIONS:
            raise InputError("condition must be NM, LP, MP, HP or DMG")
    if "status" in out:
        out["status"] = out["status"] or "purchased"
        if out["status"] not in STATUSES:
            raise InputError("unknown inventory status")
    if out.get("card_id"):
        card = wl.get_card(conn, out["card_id"])
        if card is None:
            raise InputError("that card is not in the catalogue")
        out.setdefault("name", card["name"])
        out.setdefault("set_name", card["set_name"])
        out.setdefault("number", card["local_id"] + (f"/{card['official_count']}" if card["official_count"] else ""))
        for k in ("name", "set_name", "number"):
            out[k] = out[k] or {"name": card["name"], "set_name": card["set_name"], "number": card["local_id"]}[k]
    if not partial:
        if not out.get("name"):
            raise InputError("an inventory item needs a card or a name")
        out.setdefault("quantity_bought", out.get("quantity", 1))
        out.setdefault("quantity", out["quantity_bought"])
        if out["quantity_bought"] < 1:
            raise InputError("quantity must be at least 1")
        out.setdefault("status", "purchased")
        out.setdefault("purchase_date", date.today().isoformat())
    return out


def add_item(conn: sqlite3.Connection, data: dict) -> int:
    item = _clean_item(conn, data, partial=False)
    cols = ", ".join(item)
    cur = conn.execute(f"INSERT INTO inventory ({cols}) VALUES ({', '.join('?' * len(item))})", tuple(item.values()))
    conn.commit()
    return cur.lastrowid


def update_item(conn: sqlite3.Connection, item_id: int, data: dict) -> bool:
    item = _clean_item(conn, data, partial=True)
    if not item:
        return get_item_row(conn, item_id) is not None
    if "quantity" in item and "quantity_bought" not in item:
        row = get_item_row(conn, item_id)
        if row and item["quantity"] > row["quantity_bought"]:
            item["quantity_bought"] = item["quantity"]
    sets = ", ".join(f"{k} = ?" for k in item) + ", updated_at = datetime('now')"
    n = conn.execute(f"UPDATE inventory SET {sets} WHERE id = ?", (*item.values(), item_id)).rowcount
    conn.commit()
    return n > 0


def delete_item(conn: sqlite3.Connection, item_id: int) -> bool:
    n = conn.execute("DELETE FROM inventory WHERE id = ?", (item_id,)).rowcount
    conn.commit()
    return n > 0


def get_item_row(conn: sqlite3.Connection, item_id: int):
    return conn.execute("SELECT * FROM inventory WHERE id = ?", (item_id,)).fetchone()


def cost_basis(row) -> float:
    return round(row["unit_price"] * row["quantity_bought"] + row["shipping"] + row["tax"] + row["grading_cost"]
                 + row["other_cost"], 2)


def unit_cost(row) -> float:
    return cost_basis(row) / row["quantity_bought"] if row["quantity_bought"] else 0.0


def estimated_unit_value(conn: sqlite3.Connection, row, settings: Settings) -> tuple[float | None, str]:
    """(value per copy, where it comes from). Graded cards need a graded price source, so only an override works."""
    if row["market_override"] is not None:
        return row["market_override"], "your value"
    if row["grader"]:
        return None, "graded: no graded price source configured"
    if not row["card_id"]:
        return None, "not linked to a catalogue card"
    prices = {r["variant"]: r["market"] for r in conn.execute(
        "SELECT variant, market FROM card_prices WHERE card_id = ? AND market > 0", (row["card_id"],))}
    if not prices:
        return None, "no market price for this card"
    if row["variant"] and row["variant"] in prices:
        nm = prices[row["variant"]]
    else:
        regular = [v for k, v in prices.items() if k != "reverse-holofoil" and not k.startswith(("1st-edition", "shadowless"))]
        nm = sum(regular) / len(regular) if regular else min(prices.values())
    cond = row["condition"] or settings.default_condition
    factor = settings.condition_factor.get(cond, 1.0)
    return round(nm * factor, 2), f"TCGplayer market x {factor:.0%} for {cond}"


def item_view(conn: sqlite3.Connection, row, settings: Settings, today: date | None = None) -> dict:
    today = today or date.today()
    d = dict(row)
    basis = cost_basis(row)
    held_cost = unit_cost(row) * row["quantity"]
    value, value_basis = estimated_unit_value(conn, row, settings)
    est = None if value is None else round(value * row["quantity"], 2)
    age = None
    if row["purchase_date"]:
        age = (today - date.fromisoformat(row["purchase_date"])).days
    card = wl.get_card(conn, row["card_id"]) if row["card_id"] else None
    d.update(cost_basis=basis, unit_cost=round(unit_cost(row), 2), held_cost=round(held_cost, 2),
             est_unit_value=value, est_value=est, value_basis=value_basis,
             unrealized=None if est is None else round(est - held_cost, 2), age_days=age,
             status_label=STATUS_LABELS.get(row["status"], row["status"]), image=card["image"] if card else None)
    return d


def list_items(conn: sqlite3.Connection, settings: Settings, *, q: str = "", status: str = "", sort: str = "recent",
               limit: int = 100, offset: int = 0) -> dict:
    where, args = ["1=1"], []
    if q.strip():
        for word in q.lower().split()[:6]:
            where.append("(lower(name) LIKE ? OR lower(coalesce(set_name,'')) LIKE ? OR lower(coalesce(notes,'')) LIKE ? "
                         "OR lower(coalesce(location,'')) LIKE ?)")
            args += [f"%{word}%"] * 4
    if status:
        if status == "held":
            where.append("quantity > 0 AND status NOT IN ('sold', 'returned')")
        elif status in STATUSES:
            where.append("status = ?")
            args.append(status)
    order = {"recent": "coalesce(purchase_date, created_at) DESC, id DESC", "name": "name COLLATE NOCASE, id",
             "cost": "(unit_price * quantity_bought + shipping + tax + grading_cost + other_cost) DESC",
             "oldest": "coalesce(purchase_date, created_at), id"}.get(sort, "id DESC")
    w = " AND ".join(where)
    total = conn.execute(f"SELECT count(*) FROM inventory WHERE {w}", args).fetchone()[0]
    rows = conn.execute(f"SELECT * FROM inventory WHERE {w} ORDER BY {order} LIMIT ? OFFSET ?",
                        (*args, limit, offset)).fetchall()
    return {"items": [item_view(conn, r, settings) for r in rows], "total": total}


def from_opportunity(conn: sqlite3.Connection, listing: dict, opp: dict | None, quantity: int = 1) -> int:
    """Record a purchase made from an opportunity (the user bought it on eBay)."""
    card = listing.get("card") or {}
    val = listing.get("valuation") or {}
    return add_item(conn, {
        "card_id": card.get("id"), "name": card.get("name") or listing.get("title", "")[:120],
        "set_name": card.get("set"), "variant": card.get("variant"),
        "condition": listing.get("card_condition") or val.get("condition"),
        "quantity": quantity, "quantity_bought": quantity, "unit_price": listing.get("price") or 0,
        "shipping": listing.get("shipping") or 0,
        "tax": (opp or {}).get("acquisition", {}).get("items", {}).get("tax", 0),
        "source": "eBay", "listing_id": listing.get("id"), "status": "purchased",
        "target_price": (opp or {}).get("expected_resale"), "language": "English",
    })


# ---- sales ----

def _net(s) -> float:
    return round(s["sale_price"] + s["shipping_charged"] - s["marketplace_fees"] - s["payment_fees"]
                 - s["shipping_cost"] - s["packaging"] - s["refunds"] - s["other_costs"], 2)


def sale_view(s) -> dict:
    d = dict(s)
    net = _net(s)
    d.update(net_proceeds=net, realized=round(net - s["cost_basis"], 2),
             roi=round((net - s["cost_basis"]) / s["cost_basis"] * 100, 2) if s["cost_basis"] > 0 else None)
    return d


def record_sale(conn: sqlite3.Connection, data: dict) -> int:
    """Record a completed sale. When it belongs to an inventory item, that item's copies go down and the sold
    copies' cost basis is fixed on the sale."""
    sale = {k: _money(k, data.get(k)) for k in SALE_MONEY}
    if not data.get("sale_price") and data.get("sale_price") != 0:
        raise InputError("a sale needs a sale price")
    try:
        qty = int(data.get("quantity") or 1)
    except (TypeError, ValueError):
        raise InputError("quantity must be a whole number") from None
    if qty < 1:
        raise InputError("quantity must be at least 1")
    sale_date = _date("sale_date", data.get("sale_date")) or date.today().isoformat()
    item_id = data.get("inventory_id")
    name = str(data.get("item_name") or "").strip()[:120] or None
    basis = _money("cost_basis", data.get("cost_basis"))
    if item_id not in (None, ""):
        row = get_item_row(conn, int(item_id))
        if row is None:
            raise InputError("that inventory item does not exist")
        if qty > row["quantity"]:
            raise InputError(f"only {row['quantity']} cop{'y' if row['quantity'] == 1 else 'ies'} left in inventory")
        basis = round(unit_cost(row) * qty, 2)
        name = name or row["name"]
        left = row["quantity"] - qty
        conn.execute("UPDATE inventory SET quantity = ?, status = ?, updated_at = datetime('now') WHERE id = ?",
                     (left, "sold" if left == 0 else row["status"], row["id"]))
        item_id = row["id"]
    else:
        item_id = None
        if not name:
            raise InputError("a sale needs an inventory item or a name")
    cur = conn.execute(
        "INSERT INTO sales (inventory_id, item_name, quantity, sale_date, marketplace, sale_price, shipping_charged, "
        "marketplace_fees, payment_fees, shipping_cost, packaging, refunds, other_costs, cost_basis, notes) "
        "VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)",
        (item_id, name, qty, sale_date, str(data.get("marketplace") or "")[:60] or None, *sale.values(), basis,
         str(data.get("notes") or "")[:500] or None))
    conn.commit()
    return cur.lastrowid


def delete_sale(conn: sqlite3.Connection, sale_id: int) -> bool:
    """Remove a sale and put its copies back into inventory."""
    s = conn.execute("SELECT * FROM sales WHERE id = ?", (sale_id,)).fetchone()
    if s is None:
        return False
    if s["inventory_id"] is not None:
        conn.execute("UPDATE inventory SET quantity = quantity + ?, status = CASE WHEN status = 'sold' THEN 'listed' "
                     "ELSE status END, updated_at = datetime('now') WHERE id = ?", (s["quantity"], s["inventory_id"]))
    conn.execute("DELETE FROM sales WHERE id = ?", (sale_id,))
    conn.commit()
    return True


def list_sales(conn: sqlite3.Connection, start: str | None = None, end: str | None = None, limit: int = 500) -> list[dict]:
    where, args = _range(start, end)
    rows = conn.execute(f"SELECT * FROM sales WHERE {where} ORDER BY sale_date DESC, id DESC LIMIT ?",
                        (*args, limit)).fetchall()
    return [sale_view(r) for r in rows]


def _range(start: str | None, end: str | None) -> tuple[str, list]:
    where, args = ["1=1"], []
    if start:
        where.append("sale_date >= ?")
        args.append(_date("start", start))
    if end:
        where.append("sale_date <= ?")
        args.append(_date("end", end))
    return " AND ".join(where), args


# ---- summaries ----

def inventory_summary(conn: sqlite3.Connection, settings: Settings, today: date | None = None) -> dict:
    today = today or date.today()
    rows = conn.execute("SELECT * FROM inventory WHERE quantity > 0 AND status NOT IN ('sold', 'returned')").fetchall()
    cost = value = valued_cost = 0.0
    copies = valued = 0
    aging = {"0-30": 0, "31-90": 0, "91-180": 0, "180+": 0}
    by_status: dict[str, int] = {}
    for r in rows:
        held = unit_cost(r) * r["quantity"]
        cost += held
        copies += r["quantity"]
        by_status[r["status"]] = by_status.get(r["status"], 0) + r["quantity"]
        v, _ = estimated_unit_value(conn, r, settings)
        if v is not None:
            value += v * r["quantity"]
            valued_cost += held
            valued += 1
        if r["purchase_date"]:
            days = (today - date.fromisoformat(r["purchase_date"])).days
            bucket = "0-30" if days <= 30 else "31-90" if days <= 90 else "91-180" if days <= 180 else "180+"
            aging[bucket] += r["quantity"]
    sales = [sale_view(s) for s in conn.execute("SELECT * FROM sales").fetchall()]
    realized = sum(s["realized"] for s in sales)
    basis_sold = sum(s["cost_basis"] for s in sales)
    return {
        "items": len(rows), "copies": copies, "cost": round(cost, 2),
        "estimated_value": round(value, 2), "valued_items": valued,
        "unrealized": round(value - valued_cost, 2), "unvalued_items": len(rows) - valued,
        "realized_profit": round(realized, 2), "sales": len(sales),
        "realized_roi": round(realized / basis_sold * 100, 2) if basis_sold > 0 else None,
        "aging": aging, "by_status": by_status,
    }


def analytics(conn: sqlite3.Connection, start: str | None = None, end: str | None = None) -> dict:
    """Business figures from recorded sales and purchases in a date range."""
    sales = list_sales(conn, start, end, limit=100_000)
    revenue = sum(s["sale_price"] + s["shipping_charged"] - s["refunds"] for s in sales)
    realized = sum(s["realized"] for s in sales)
    basis = sum(s["cost_basis"] for s in sales)
    copies = sum(s["quantity"] for s in sales)
    holding = []
    groups: dict[str, dict[str, dict]] = {"set": {}, "card": {}, "marketplace": {}}
    for s in sales:
        item = conn.execute("SELECT * FROM inventory WHERE id = ?", (s["inventory_id"],)).fetchone() \
            if s["inventory_id"] else None
        if item and item["purchase_date"]:
            holding.append((date.fromisoformat(s["sale_date"]) - date.fromisoformat(item["purchase_date"])).days)
        keys = {"set": (item["set_name"] if item else None) or "Unknown set",
                "card": (item["name"] if item else s["item_name"]) or "Unknown",
                "marketplace": s["marketplace"] or "Unspecified"}
        for g, key in keys.items():
            e = groups[g].setdefault(key, {"name": key, "profit": 0.0, "revenue": 0.0, "copies": 0})
            e["profit"] += s["realized"]
            e["revenue"] += s["sale_price"]
            e["copies"] += s["quantity"]
    months: dict[str, dict] = {}

    def month(key):
        return months.setdefault(key, {"month": key, "revenue": 0.0, "profit": 0.0, "acquisitions": 0.0,
                                       "expenses": 0.0, "copies_sold": 0})
    for s in sales:
        m = month(s["sale_date"][:7])
        m["revenue"] += s["sale_price"] + s["shipping_charged"] - s["refunds"]
        m["profit"] += s["realized"]
        m["expenses"] += (s["marketplace_fees"] + s["payment_fees"] + s["shipping_cost"] + s["packaging"]
                          + s["other_costs"])
        m["copies_sold"] += s["quantity"]
    where, args = ["purchase_date IS NOT NULL"], []
    if start:
        where.append("purchase_date >= ?")
        args.append(_date("start", start))
    if end:
        where.append("purchase_date <= ?")
        args.append(_date("end", end))
    spent = 0.0
    for r in conn.execute(f"SELECT * FROM inventory WHERE {' AND '.join(where)}", args).fetchall():
        month(r["purchase_date"][:7])["acquisitions"] += cost_basis(r)
        spent += cost_basis(r)
    held_cost = sum(unit_cost(r) * r["quantity"] for r in conn.execute(
        "SELECT * FROM inventory WHERE quantity > 0 AND status NOT IN ('sold', 'returned')").fetchall())

    def top(g):
        items = sorted(groups[g].values(), key=lambda e: -e["profit"])[:8]
        return [{**e, "profit": round(e["profit"], 2), "revenue": round(e["revenue"], 2)} for e in items]
    series = [{k: (round(v, 2) if isinstance(v, float) else v) for k, v in m.items()} for _, m in sorted(months.items())]
    return {
        "revenue": round(revenue, 2), "realized_profit": round(realized, 2), "sales": len(sales), "copies_sold": copies,
        "avg_profit_per_card": round(realized / copies, 2) if copies else None,
        "avg_roi": round(realized / basis * 100, 2) if basis > 0 else None,
        "avg_holding_days": round(sum(holding) / len(holding), 1) if holding else None,
        # cost of goods sold over the cost of what is still held: a simple turnover ratio for the period
        "inventory_turnover": round(basis / held_cost, 2) if held_cost > 0 else None,
        "capital_invested": round(spent, 2), "capital_recovered": round(sum(s["net_proceeds"] for s in sales), 2),
        "top_sets": top("set"), "top_cards": top("card"), "by_marketplace": top("marketplace"),
        "monthly": series,
    }


def snapshot_inventory(conn: sqlite3.Connection, settings: Settings) -> None:
    """Record today's inventory cost and estimated value, so value-over-time charts have real history."""
    s = inventory_summary(conn, settings)
    conn.execute("INSERT OR REPLACE INTO inventory_snapshots (day, items, cost, value, valued_items) VALUES (?,?,?,?,?)",
                 (date.today().isoformat(), s["copies"], s["cost"], s["estimated_value"], s["valued_items"]))
    conn.commit()


def inventory_history(conn: sqlite3.Connection, days: int = 365) -> list[dict]:
    return [dict(r) for r in conn.execute("SELECT * FROM inventory_snapshots ORDER BY day DESC LIMIT ?", (days,))][::-1]


# ---- CSV ----

CSV_COLUMNS = ("id", "card_id", "name", "set_name", "number", "variant", "language", "condition", "grader", "grade",
               "cert_number", "quantity", "quantity_bought", "purchase_date", "source", "unit_price", "shipping", "tax",
               "grading_cost", "other_cost", "market_override", "target_price", "status", "location", "notes")
SALE_COLUMNS = ("id", "inventory_id", "item_name", "quantity", "sale_date", "marketplace", *SALE_MONEY, "cost_basis",
                "net_proceeds", "realized", "notes")


def _cell(v) -> str:
    """CSV cell, defused against spreadsheet formula injection (a listing title could start with '=')."""
    s = "" if v is None else str(v)
    return "'" + s if s[:1] in ("=", "+", "-", "@", "\t", "\r") and not _is_number(s) else s


def _is_number(s: str) -> bool:
    try:
        float(s)
        return True
    except ValueError:
        return False


def export_inventory_csv(conn: sqlite3.Connection) -> str:
    buf = io.StringIO()
    w = csv.writer(buf)
    w.writerow(CSV_COLUMNS)
    for r in conn.execute("SELECT * FROM inventory ORDER BY id"):
        w.writerow([_cell(r[c]) for c in CSV_COLUMNS])
    return buf.getvalue()


def export_sales_csv(conn: sqlite3.Connection) -> str:
    buf = io.StringIO()
    w = csv.writer(buf)
    w.writerow(SALE_COLUMNS)
    for s in list_sales(conn, limit=1_000_000):
        w.writerow([_cell(s.get(c)) for c in SALE_COLUMNS])
    return buf.getvalue()


def import_inventory_csv(conn: sqlite3.Connection, text: str, max_rows: int = 5000) -> dict:
    """Add the rows of a CSV (same columns as the export; `id` is ignored). Bad rows are reported, not fatal."""
    reader = csv.DictReader(io.StringIO(text))
    if not reader.fieldnames or "name" not in reader.fieldnames and "card_id" not in reader.fieldnames:
        raise InputError("the CSV needs a header row with at least a 'name' or 'card_id' column")
    added, errors = 0, []
    for n, raw in enumerate(reader, start=2):
        if n - 1 > max_rows:
            errors.append({"row": n, "error": f"stopped after {max_rows} rows"})
            break
        data = {k: (v[1:] if isinstance(v, str) and v.startswith("'") else v)
                for k, v in raw.items() if k in CSV_COLUMNS and k != "id"}
        try:
            add_item(conn, data)
            added += 1
        except InputError as e:
            errors.append({"row": n, "error": str(e)})
    return {"added": added, "errors": errors[:100]}


def now_iso() -> str:
    return datetime.now(timezone.utc).isoformat()


# ---- portfolio value over time ----

RANGES = {"1W": 7, "1M": 30, "3M": 91, "1Y": 365, "ALL": None}


def portfolio(conn: sqlite3.Connection, settings: Settings, scope: str = "all", rng: str = "3M",
              today: date | None = None) -> dict:
    """Estimated value of what you held on each day, from the TCGplayer prices recorded on that day.

    Holdings on a day = today's copies plus any sold after that day, from the purchase date on. A copy is valued at
    your own value when you set one, otherwise at the recorded market price for its card and print, scaled for
    condition. Days before price recording began have no price data, so the line starts where the data does.
    scope: "business" (everything except your personal collection), "collection" (only it), or "all"."""
    from datetime import timedelta
    today = today or date.today()
    where = {"business": "status NOT IN ('collection', 'returned')", "collection": "status = 'collection'"}.get(
        scope, "status != 'returned'")
    items = conn.execute(f"SELECT * FROM inventory WHERE {where}").fetchall()
    sales = {}
    for s in conn.execute("SELECT inventory_id, quantity, sale_date FROM sales WHERE inventory_id IS NOT NULL"):
        sales.setdefault(s[0], []).append((s[2], s[1]))
    first_price = conn.execute("SELECT min(day) FROM price_history").fetchone()[0]
    starts = [i["purchase_date"] for i in items if i["purchase_date"]]
    if not items:
        return {"scope": scope, "range": rng, "points": [], "items": 0, "history_start": first_price}
    begin = min(starts) if starts else today.isoformat()
    span = RANGES.get(rng)
    if span is not None:
        begin = max(begin, (today - timedelta(days=span)).isoformat())
    if first_price:
        begin = max(begin, first_price)
    else:
        begin = today.isoformat()
    # recorded prices for every card involved, oldest first
    ids = sorted({i["card_id"] for i in items if i["card_id"]})
    hist: dict[tuple[str, str], list[tuple[str, float]]] = {}
    if ids:
        marks = ",".join("?" * len(ids))
        for r in conn.execute(f"SELECT card_id, variant, day, market FROM price_history WHERE card_id IN ({marks}) "
                              f"ORDER BY day", ids):
            hist.setdefault((r[0], r[1]), []).append((r[2], r[3]))

    def market_on(card_id: str, variant: str | None, day: str) -> float | None:
        keys = [(card_id, variant)] if variant and (card_id, variant) in hist else \
            [k for k in hist if k[0] == card_id and k[1] != "reverse-holofoil" and not k[1].startswith(("1st-edition", "shadowless"))]
        vals = []
        for k in keys:
            last = None
            for d, v in hist.get(k, []):
                if d > day:
                    break
                last = v
            if last is not None:
                vals.append(last)
        return sum(vals) / len(vals) if vals else None

    points = []
    d = date.fromisoformat(begin)
    unvalued = set()
    while d <= today:
        day = d.isoformat()
        value = cost = 0.0
        copies = 0
        for i in items:
            if i["purchase_date"] and i["purchase_date"] > day:
                continue
            held = i["quantity"] + sum(q for sd, q in sales.get(i["id"], []) if sd > day)
            if held <= 0:
                continue
            copies += held
            cost += unit_cost(i) * held
            if i["market_override"] is not None:
                unit = i["market_override"]
            elif i["card_id"] and not i["grader"]:
                m = market_on(i["card_id"], i["variant"], day)
                unit = None if m is None else m * settings.condition_factor.get(i["condition"] or settings.default_condition, 1.0)
            else:
                unit = None
            if unit is None:
                unvalued.add(i["id"])
                continue
            value += unit * held
        points.append({"day": day, "value": round(value, 2), "cost": round(cost, 2), "copies": copies})
        d += timedelta(days=1)
    first, last = (points[0], points[-1]) if points else ({}, {})
    change = round(last.get("value", 0) - first.get("value", 0), 2) if points else 0.0
    return {
        "scope": scope, "range": rng, "points": points, "items": len(items), "unvalued_items": len(unvalued),
        "value": last.get("value", 0.0), "cost": last.get("cost", 0.0),
        "change": change, "change_pct": round(change / first["value"] * 100, 2) if points and first.get("value") else None,
        "gain": round(last.get("value", 0.0) - last.get("cost", 0.0), 2) if points else 0.0,
        "history_start": first_price,
    }
