"""What the app records as it runs, so it can show real history instead of made-up charts:

* deal_log: every listing the first time it showed up as a Moderate-or-better opportunity;
* price_history: TCGplayer market prices per card and print, one row per day the price changed;
* scan_log: each scan, how many calls it made, what it found and whether it failed;
* alert_log: every notification sent and how each channel answered.
"""
from __future__ import annotations

import json
import sqlite3
from datetime import datetime, timedelta, timezone

GOOD_TIERS = ("exceptional", "strong", "moderate")


def now_iso() -> str:
    return datetime.now(timezone.utc).isoformat()


# ---- opportunities ----

def record_opportunities(conn: sqlite3.Connection, found: list[tuple], first_seen: dict[str, str | None]) -> int:
    """`found`: (row, opportunity) pairs. Logs the good ones not seen before. Returns how many were new."""
    new = 0
    for row, opp in found:
        if opp is None or opp["tier"] not in GOOD_TIERS:
            continue
        card = row.match.card
        cur = conn.execute(
            "INSERT OR IGNORE INTO deal_log (listing_id, card_id, card_name, set_name, tier, score, cost, resale, profit, "
            "roi, first_seen) VALUES (?,?,?,?,?,?,?,?,?,?,?)",
            (row.listing.id, card.id if card else None, card.name if card else row.listing.title[:80],
             card.set_name if card else None, opp["tier"], opp["score"], opp["acquisition"]["total"],
             opp["expected_resale"], opp["net_profit"], opp["roi"], first_seen.get(row.listing.id) or now_iso()))
        new += cur.rowcount
    conn.commit()
    return new


def recent_opportunities(conn: sqlite3.Connection, limit: int = 50, days: int | None = None) -> list[dict]:
    where, args = "", []
    if days:
        where, args = "WHERE first_seen >= ?", [(datetime.now(timezone.utc) - timedelta(days=days)).isoformat()]
    return [dict(r) for r in conn.execute(f"SELECT * FROM deal_log {where} ORDER BY first_seen DESC LIMIT ?",
                                          (*args, limit))]


def discovery_series(conn: sqlite3.Connection, days: int = 30) -> list[dict]:
    since = (datetime.now(timezone.utc) - timedelta(days=days)).isoformat()
    rows = conn.execute("SELECT substr(first_seen, 1, 10) AS day, tier, count(*) AS n FROM deal_log "
                        "WHERE first_seen >= ? GROUP BY day, tier ORDER BY day", (since,)).fetchall()
    out: dict[str, dict] = {}
    for r in rows:
        out.setdefault(r["day"], {"day": r["day"], **{t: 0 for t in GOOD_TIERS}})[r["tier"]] = r["n"]
    return list(out.values())


def frequent_cards(conn: sqlite3.Connection, days: int = 7, limit: int = 12) -> list[dict]:
    since = (datetime.now(timezone.utc) - timedelta(days=days)).isoformat()
    return [dict(r) for r in conn.execute(
        "SELECT card_id, card_name, set_name, count(*) AS times, round(avg(profit), 2) AS avg_profit, "
        "max(first_seen) AS last_seen FROM deal_log WHERE first_seen >= ? AND card_id IS NOT NULL "
        "GROUP BY card_id ORDER BY times DESC, avg_profit DESC LIMIT ?", (since, limit))]


# ---- prices ----

def snapshot_prices(conn: sqlite3.Connection, day: str | None = None) -> int:
    """Record every market price that differs from the last one recorded for that card and print."""
    day = (day or datetime.now(timezone.utc).date().isoformat())[:10]
    latest = {(r[0], r[1]): r[2] for r in conn.execute(
        "SELECT p.card_id, p.variant, p.market FROM price_history p JOIN (SELECT card_id, variant, max(day) AS day "
        "FROM price_history GROUP BY card_id, variant) m ON m.card_id = p.card_id AND m.variant = p.variant "
        "AND m.day = p.day")}
    changed = [(r[0], r[1], day, r[2]) for r in conn.execute(
        "SELECT card_id, variant, market FROM card_prices WHERE market > 0")
        if latest.get((r[0], r[1])) is None or abs(latest[(r[0], r[1])] - r[2]) > 0.004]
    conn.executemany("INSERT OR REPLACE INTO price_history (card_id, variant, day, market) VALUES (?,?,?,?)", changed)
    conn.commit()
    return len(changed)


def price_series(conn: sqlite3.Connection, card_id: str) -> dict[str, list[dict]]:
    out: dict[str, list[dict]] = {}
    for r in conn.execute("SELECT variant, day, market FROM price_history WHERE card_id = ? ORDER BY day", (card_id,)):
        out.setdefault(r["variant"], []).append({"day": r["day"], "market": r["market"]})
    return out


def history_span(conn: sqlite3.Connection) -> dict:
    r = conn.execute("SELECT min(day), max(day), count(DISTINCT day) FROM price_history").fetchone()
    return {"first": r[0], "last": r[1], "days": r[2]}


def movers(conn: sqlite3.Connection, days: int = 7, limit: int = 20, min_price: float = 5.0) -> dict:
    """Largest market-price changes over `days`, from recorded history only. Empty until two days are recorded."""
    span = history_span(conn)
    if span["days"] < 2:
        return {"available": False, "span": span, "up": [], "down": []}
    cutoff = (datetime.fromisoformat(span["last"]) - timedelta(days=days)).date().isoformat()
    rows = conn.execute(
        "WITH latest AS (SELECT card_id, variant, market, day FROM price_history p WHERE day = "
        "(SELECT max(day) FROM price_history q WHERE q.card_id = p.card_id AND q.variant = p.variant)), "
        "before AS (SELECT card_id, variant, market, day FROM price_history p WHERE day = "
        "(SELECT max(day) FROM price_history q WHERE q.card_id = p.card_id AND q.variant = p.variant AND q.day <= ?)) "
        "SELECT l.card_id, l.variant, b.market AS old, l.market AS new, b.day AS since, c.name, s.name AS set_name, "
        "c.image FROM latest l JOIN before b ON b.card_id = l.card_id AND b.variant = l.variant AND b.day < l.day "
        "JOIN cards c ON c.id = l.card_id JOIN sets s ON s.id = c.set_id WHERE l.market >= ? AND b.market > 0",
        (cutoff, min_price)).fetchall()
    moves = [{**dict(r), "change_pct": round((r["new"] - r["old"]) / r["old"] * 100, 2)} for r in rows]
    moves = [m for m in moves if abs(m["change_pct"]) >= 0.5]
    return {"available": True, "span": span,
            "up": sorted([m for m in moves if m["change_pct"] > 0], key=lambda m: -m["change_pct"])[:limit],
            "down": sorted([m for m in moves if m["change_pct"] < 0], key=lambda m: m["change_pct"])[:limit]}


# ---- scans ----

def scan_started(conn: sqlite3.Connection, kind: str) -> int:
    cur = conn.execute("INSERT INTO scan_log (kind, started) VALUES (?, ?)", (kind, now_iso()))
    conn.commit()
    return cur.lastrowid


def scan_finished(conn: sqlite3.Connection, scan_id: int, *, ok: bool = True, error: str | None = None, **stats) -> None:
    cols = {k: int(v) for k, v in stats.items() if k in ("calls", "fetched", "new", "duplicates", "opportunities",
                                                        "low_confidence")}
    sets = ", ".join(f"{k} = ?" for k in cols)
    conn.execute(f"UPDATE scan_log SET finished = ?, ok = ?, error = ?{', ' + sets if sets else ''} WHERE id = ?",
                 (now_iso(), int(ok), (error or None) and redact(error)[:500], *cols.values(), scan_id))
    conn.execute("DELETE FROM scan_log WHERE started < ?", ((datetime.now(timezone.utc) - timedelta(days=30)).isoformat(),))
    conn.commit()


def scans(conn: sqlite3.Connection, limit: int = 50, q: str = "", only_errors: bool = False) -> list[dict]:
    where, args = ["1=1"], []
    if only_errors:
        where.append("ok = 0")
    if q.strip():
        where.append("(lower(coalesce(error,'')) LIKE ? OR kind LIKE ?)")
        args += [f"%{q.strip().lower()}%"] * 2
    return [dict(r) for r in conn.execute(f"SELECT * FROM scan_log WHERE {' AND '.join(where)} "
                                          f"ORDER BY id DESC LIMIT ?", (*args, limit))]


def last_success(conn: sqlite3.Connection, kinds: tuple[str, ...] = ("full", "fast")) -> str | None:
    marks = ",".join("?" * len(kinds))
    r = conn.execute(f"SELECT max(finished) FROM scan_log WHERE ok = 1 AND kind IN ({marks})", kinds).fetchone()
    return r[0]


# ---- alerts ----

def alert_sent(conn: sqlite3.Connection, listing_ids: list[str], title: str, body: str, priority: str,
               results: dict | None) -> int:
    cur = conn.execute("INSERT INTO alert_log (at, listing_ids, title, body, priority, results) VALUES (?,?,?,?,?,?)",
                       (now_iso(), json.dumps(listing_ids), title, body, priority,
                        None if results is None else json.dumps(results)))
    conn.execute("DELETE FROM alert_log WHERE at < ?", ((datetime.now(timezone.utc) - timedelta(days=90)).isoformat(),))
    conn.commit()
    return cur.lastrowid


def alert_results(conn: sqlite3.Connection, alert_id: int, results: dict) -> None:
    conn.execute("UPDATE alert_log SET results = ? WHERE id = ?", (json.dumps(results), alert_id))
    conn.commit()


def alerts(conn: sqlite3.Connection, limit: int = 50) -> list[dict]:
    out = []
    for r in conn.execute("SELECT * FROM alert_log ORDER BY id DESC LIMIT ?", (limit,)):
        d = dict(r)
        d["listing_ids"] = json.loads(d["listing_ids"])
        d["results"] = json.loads(d["results"]) if d["results"] else None
        d["read"] = bool(d["read"])
        out.append(d)
    return out


def unread_alerts(conn: sqlite3.Connection) -> int:
    return conn.execute("SELECT count(*) FROM alert_log WHERE read = 0").fetchone()[0]


def mark_alerts_read(conn: sqlite3.Connection) -> None:
    conn.execute("UPDATE alert_log SET read = 1 WHERE read = 0")
    conn.commit()


# ---- redaction ----

def redact(text: str) -> str:
    """Remove anything that looks like a secret before it is stored or shown (tokens, keys, webhook paths)."""
    import re
    text = re.sub(r"(?i)(bearer|basic)\s+[A-Za-z0-9._~+/=-]{8,}", r"\1 [redacted]", text)
    text = re.sub(r"(?i)(client_secret|client_id|token|password|secret|key)=([^&\s]+)", r"\1=[redacted]", text)
    text = re.sub(r"(https?://[^\s]*?/api/webhooks/)[^\s]+", r"\1[redacted]", text)
    text = re.sub(r"/bot\d+:[A-Za-z0-9_-]+", "/bot[redacted]", text)
    text = re.sub(r"\b(PRD|SBX)-[A-Za-z0-9-]{8,}", r"\1-[redacted]", text)
    return text


# ---- eBay asking prices ----

def snapshot_asks(conn: sqlite3.Connection, rows: list, factors: dict[str, float], day: str | None = None) -> int:
    """Record today's median eBay asking price per card from the scanner's current listings (likely fakes and
    unvalued listings left out), each put on a Near Mint footing by its condition factor."""
    import statistics
    day = (day or datetime.now(timezone.utc).date().isoformat())[:10]
    by_card: dict[str, list[float]] = {}
    for r in rows:
        d = r.verdict.deal
        if d is None or r.verdict.suspicious or r.match.card is None or d.confidence < 0.85:
            continue
        f = factors.get(d.condition) or 1.0
        by_card.setdefault(r.match.card.id, []).append(d.total_cost / f)
    data = [(cid, day, round(statistics.median(v), 2), round(min(v), 2), len(v)) for cid, v in by_card.items()]
    conn.executemany("INSERT OR REPLACE INTO ask_history (card_id, day, median, low, n) VALUES (?,?,?,?,?)", data)
    conn.commit()
    return len(data)


def ask_series(conn: sqlite3.Connection, card_id: str) -> list[dict]:
    return [dict(r) for r in conn.execute("SELECT day, median, low, n FROM ask_history WHERE card_id = ? ORDER BY day",
                                          (card_id,))]
