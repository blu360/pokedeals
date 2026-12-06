"""Saved filter presets, dismissed and saved opportunities, and reports of wrong card matches."""
from __future__ import annotations

import json
import sqlite3
from datetime import datetime, timezone

from .profit import InputError

FILTER_KEYS = {
    "q", "tiers", "min_profit", "min_roi", "max_cost", "conditions", "sort", "set", "rarity", "number", "variant",
    "min_confidence", "valuation", "intl", "watchlist", "format", "max_age_hours", "max_shipping", "risk",
    "confirmed", "dismissed", "blocked",
}
STARTER_PRESETS = (
    ("High-margin flips", {"tiers": ["exceptional", "strong"], "min_roi": 40, "sort": "roi"}),
    ("Under $100", {"max_cost": 100, "tiers": ["exceptional", "strong", "moderate"], "sort": "profit"}),
    ("Low-risk opportunities", {"tiers": ["exceptional", "strong", "moderate"], "risk": "low", "min_confidence": 0.9,
                                "valuation": "sales"}),
    ("Watchlist matches", {"watchlist": True, "tiers": ["exceptional", "strong", "moderate", "fair", "review"]}),
)


def _now() -> str:
    return datetime.now(timezone.utc).isoformat()


def _filters(filters: dict) -> str:
    if not isinstance(filters, dict):
        raise InputError("filters must be an object")
    clean = {k: v for k, v in filters.items() if k in FILTER_KEYS}
    text = json.dumps(clean)
    if len(text) > 4000:
        raise InputError("that preset is too large")
    return text


def presets(conn: sqlite3.Connection) -> list[dict]:
    if conn.execute("SELECT count(*) FROM presets").fetchone()[0] == 0 and not conn.execute(
            "SELECT 1 FROM app_settings WHERE key = 'presets_seeded'").fetchone():
        for name, f in STARTER_PRESETS:                  # a few examples to start from; edit or delete freely
            conn.execute("INSERT INTO presets (name, filters) VALUES (?, ?)", (name, json.dumps(f)))
        conn.execute("INSERT OR REPLACE INTO app_settings (key, value) VALUES ('presets_seeded', '1')")
        conn.commit()
    return [{"id": r["id"], "name": r["name"], "filters": json.loads(r["filters"]), "created_at": r["created_at"]}
            for r in conn.execute("SELECT * FROM presets ORDER BY id")]


def save_preset(conn: sqlite3.Connection, name: str, filters: dict, preset_id: int | None = None) -> int:
    name = str(name or "").strip()
    if not name or len(name) > 60:
        raise InputError("a preset needs a name of up to 60 characters")
    text = _filters(filters)
    if preset_id is None:
        cur = conn.execute("INSERT INTO presets (name, filters) VALUES (?, ?)", (name, text))
        conn.commit()
        return cur.lastrowid
    if conn.execute("UPDATE presets SET name = ?, filters = ? WHERE id = ?", (name, text, preset_id)).rowcount == 0:
        raise InputError("that preset does not exist")
    conn.commit()
    return preset_id


def delete_preset(conn: sqlite3.Connection, preset_id: int) -> bool:
    n = conn.execute("DELETE FROM presets WHERE id = ?", (preset_id,)).rowcount
    conn.commit()
    return n > 0


def dismissed_ids(conn: sqlite3.Connection) -> set[str]:
    return {r[0] for r in conn.execute("SELECT listing_id FROM dismissed")}


def dismiss(conn: sqlite3.Connection, listing_id: str, undo: bool = False) -> None:
    if undo:
        conn.execute("DELETE FROM dismissed WHERE listing_id = ?", (listing_id,))
    else:
        conn.execute("INSERT OR REPLACE INTO dismissed (listing_id, at) VALUES (?, ?)", (listing_id[:64], _now()))
    conn.commit()


def save_opportunity(conn: sqlite3.Connection, listing_id: str, data: dict, note: str = "") -> None:
    text = json.dumps(data)
    if len(text) > 100_000:
        raise InputError("that opportunity is too large to save")
    conn.execute("INSERT OR REPLACE INTO saved_opportunities (listing_id, data, note, at) VALUES (?, ?, ?, ?)",
                 (listing_id[:64], text, note[:500], _now()))
    conn.commit()


def unsave_opportunity(conn: sqlite3.Connection, listing_id: str) -> bool:
    n = conn.execute("DELETE FROM saved_opportunities WHERE listing_id = ?", (listing_id,)).rowcount
    conn.commit()
    return n > 0


def saved(conn: sqlite3.Connection) -> list[dict]:
    return [{"listing_id": r["listing_id"], "data": json.loads(r["data"]), "note": r["note"], "at": r["at"]}
            for r in conn.execute("SELECT * FROM saved_opportunities ORDER BY at DESC")]


def saved_ids(conn: sqlite3.Connection) -> set[str]:
    return {r[0] for r in conn.execute("SELECT listing_id FROM saved_opportunities")}


def report_match(conn: sqlite3.Connection, listing_id: str, card_id: str | None, title: str, note: str = "") -> None:
    conn.execute("INSERT OR REPLACE INTO match_reports (listing_id, card_id, title, note, at) VALUES (?, ?, ?, ?, ?)",
                 (listing_id[:64], card_id, title[:300], note[:500], _now()))
    conn.commit()


def match_reports(conn: sqlite3.Connection) -> list[dict]:
    return [dict(r) for r in conn.execute("SELECT * FROM match_reports ORDER BY at DESC")]
