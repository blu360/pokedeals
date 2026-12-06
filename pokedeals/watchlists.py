"""Named watchlists with buying rules per card (most you would pay, minimum profit and ROI, conditions).

The `watchlist` table stays the set of every card on any list, so the scanner and older code read one table;
`sync_union` keeps it in step after every change here.
"""
from __future__ import annotations

import json
import sqlite3

from . import watchlist as wl
from .profit import InputError

CONDITIONS = ("NM", "LP", "MP", "HP", "DMG")
CRITERIA = ("max_price", "min_profit", "min_roi", "conditions", "target_grade", "language", "us_only", "notify")


def sync_union(conn: sqlite3.Connection) -> None:
    conn.execute("DELETE FROM watchlist WHERE card_id NOT IN (SELECT card_id FROM watchlist_items)")
    conn.execute("INSERT OR IGNORE INTO watchlist (card_id, added_at) "
                 "SELECT card_id, min(added_at) FROM watchlist_items WHERE card_id IN (SELECT id FROM cards) "
                 "GROUP BY card_id")
    conn.commit()


def default_list_id(conn: sqlite3.Connection) -> int:
    row = conn.execute("SELECT id FROM watchlists ORDER BY id LIMIT 1").fetchone()
    if row:
        return row[0]
    cur = conn.execute("INSERT INTO watchlists (name) VALUES ('My watchlist')")
    conn.commit()
    return cur.lastrowid


def lists(conn: sqlite3.Connection) -> list[dict]:
    rows = conn.execute("SELECT w.id, w.name, w.notify, w.created_at, count(i.card_id) AS cards FROM watchlists w "
                        "LEFT JOIN watchlist_items i ON i.list_id = w.id GROUP BY w.id ORDER BY w.id").fetchall()
    return [{**dict(r), "notify": bool(r["notify"])} for r in rows]


def _name(name) -> str:
    name = str(name or "").strip()
    if not name or len(name) > 60:
        raise InputError("a list needs a name of up to 60 characters")
    return name


def create(conn: sqlite3.Connection, name: str, notify: bool = True) -> int:
    cur = conn.execute("INSERT INTO watchlists (name, notify) VALUES (?, ?)", (_name(name), int(bool(notify))))
    conn.commit()
    return cur.lastrowid


def update(conn: sqlite3.Connection, list_id: int, *, name: str | None = None, notify: bool | None = None) -> bool:
    if name is not None:
        conn.execute("UPDATE watchlists SET name = ? WHERE id = ?", (_name(name), list_id))
    if notify is not None:
        conn.execute("UPDATE watchlists SET notify = ? WHERE id = ?", (int(bool(notify)), list_id))
    conn.commit()
    return conn.execute("SELECT 1 FROM watchlists WHERE id = ?", (list_id,)).fetchone() is not None


def delete(conn: sqlite3.Connection, list_id: int) -> bool:
    conn.execute("DELETE FROM watchlist_items WHERE list_id = ?", (list_id,))
    n = conn.execute("DELETE FROM watchlists WHERE id = ?", (list_id,)).rowcount
    conn.commit()
    sync_union(conn)
    return n > 0


def _criteria(data: dict) -> dict:
    out = {}
    for k in ("max_price", "min_profit", "min_roi"):
        if k in data:
            v = data[k]
            if v in (None, ""):
                out[k] = None
                continue
            try:
                v = float(v)
            except (TypeError, ValueError):
                raise InputError(f"{k.replace('_', ' ')} must be a number") from None
            if k == "max_price" and v <= 0:
                raise InputError("max price must be more than zero")
            out[k] = v
    if "conditions" in data:
        conds = data["conditions"]
        if isinstance(conds, str):
            conds = [c for c in conds.split(",") if c]
        conds = [str(c).upper() for c in conds or []]
        if any(c not in CONDITIONS for c in conds):
            raise InputError("conditions must be NM, LP, MP, HP or DMG")
        out["conditions"] = ",".join(conds) or None
    for k in ("target_grade", "language"):
        if k in data:
            out[k] = (str(data[k]).strip()[:20] or None) if data[k] is not None else None
    for k in ("us_only", "notify"):
        if k in data:
            out[k] = int(bool(data[k]))
    return out


def add_item(conn: sqlite3.Connection, list_id: int, card_id: str, **criteria) -> bool:
    """Add (or update the rules of) a card on a list. False when the list or the card does not exist."""
    if conn.execute("SELECT 1 FROM cards WHERE id = ?", (card_id,)).fetchone() is None:
        return False
    if conn.execute("SELECT 1 FROM watchlists WHERE id = ?", (list_id,)).fetchone() is None:
        return False
    rules = _criteria(criteria)
    conn.execute("INSERT OR IGNORE INTO watchlist_items (list_id, card_id) VALUES (?, ?)", (list_id, card_id))
    if rules:
        sets = ", ".join(f"{k} = ?" for k in rules)
        conn.execute(f"UPDATE watchlist_items SET {sets} WHERE list_id = ? AND card_id = ?",
                     (*rules.values(), list_id, card_id))
    conn.commit()
    sync_union(conn)
    return True


def remove_item(conn: sqlite3.Connection, list_id: int | None, card_id: str) -> bool:
    """Take a card off one list, or off every list when `list_id` is None."""
    if list_id is None:
        n = conn.execute("DELETE FROM watchlist_items WHERE card_id = ?", (card_id,)).rowcount
    else:
        n = conn.execute("DELETE FROM watchlist_items WHERE list_id = ? AND card_id = ?", (list_id, card_id)).rowcount
    conn.commit()
    sync_union(conn)
    return n > 0


def items(conn: sqlite3.Connection, list_id: int | None = None) -> list[dict]:
    """Cards with their rules (every list when `list_id` is None)."""
    where, args = ("WHERE i.list_id = ?", (list_id,)) if list_id is not None else ("", ())
    rows = conn.execute(f"SELECT i.*, w.name AS list_name FROM watchlist_items i JOIN watchlists w ON w.id = i.list_id "
                        f"{where} ORDER BY i.added_at DESC", args).fetchall()
    out = []
    for r in rows:
        card = wl.get_card(conn, r["card_id"])
        if card is None:
            continue
        rules = {k: r[k] for k in CRITERIA}
        rules["conditions"] = r["conditions"].split(",") if r["conditions"] else []
        rules["us_only"], rules["notify"] = bool(r["us_only"]), bool(r["notify"])
        out.append({"list_id": r["list_id"], "list_name": r["list_name"], "added_at": r["added_at"],
                    "card": card, "rules": rules})
    return out


def check(rules: dict, opp: dict | None, listing_condition: str | None, ships_from: str | None) -> tuple[bool, list[str]]:
    """Does a listing meet a watched card's rules? (ok, what passed or failed, in words)."""
    notes, ok = [], True
    if opp is None:
        return False, ["could not be valued"]
    cost = opp["acquisition"]["total"]
    if rules.get("max_price") is not None:
        good = cost <= rules["max_price"]
        ok &= good
        notes.append(f"${cost:.2f} {'within' if good else 'over'} your ${rules['max_price']:.2f} limit")
    if rules.get("min_profit") is not None:
        good = opp["net_profit"] >= rules["min_profit"]
        ok &= good
        notes.append(f"profit ${opp['net_profit']:.2f} {'meets' if good else 'below'} ${rules['min_profit']:.2f}")
    if rules.get("min_roi") is not None:
        roi = opp["roi"]
        good = roi is not None and roi >= rules["min_roi"]
        ok &= good
        roi_text = "n/a" if roi is None else f"{roi:.0f}%"
        notes.append(f"ROI {roi_text} {'meets' if good else 'below'} {rules['min_roi']:.0f}%")
    if rules.get("conditions"):
        good = listing_condition in rules["conditions"]
        ok &= good
        notes.append(f"condition {listing_condition or 'unknown'} {'accepted' if good else 'not in ' + '/'.join(rules['conditions'])}")
    if rules.get("us_only"):
        good = (ships_from or "US").upper() == "US"
        ok &= good
        notes.append("ships from the US" if good else f"ships from {ships_from}")
    if not notes:
        notes.append("on your watchlist (no extra rules)")
    return ok, notes


def export(conn: sqlite3.Connection) -> dict:
    return {"version": 1, "lists": [{"name": l["name"], "notify": l["notify"],
                                     "items": [{"card_id": i["card"]["id"], **{k: v for k, v in i["rules"].items()}}
                                               for i in items(conn, l["id"])]} for l in lists(conn)]}


def import_lists(conn: sqlite3.Connection, data: dict) -> dict:
    """Add lists from an export. Lists with the same name are merged; unknown cards are skipped."""
    if not isinstance(data, dict) or not isinstance(data.get("lists"), list):
        raise InputError("not a watchlist export")
    added = skipped = 0
    existing = {l["name"]: l["id"] for l in lists(conn)}
    for entry in data["lists"][:200]:
        name = _name(entry.get("name"))
        list_id = existing.get(name) or create(conn, name, bool(entry.get("notify", True)))
        existing[name] = list_id
        for item in (entry.get("items") or [])[:5000]:
            rules = {k: item.get(k) for k in CRITERIA if k in item}
            if add_item(conn, list_id, str(item.get("card_id", "")), **rules):
                added += 1
            else:
                skipped += 1
    return {"added": added, "skipped": skipped}


def dumps(conn: sqlite3.Connection) -> str:
    return json.dumps(export(conn), indent=2)
