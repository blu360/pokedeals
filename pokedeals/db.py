from __future__ import annotations

import sqlite3
from pathlib import Path

SCHEMA = """
CREATE TABLE IF NOT EXISTS sets (
    id             TEXT PRIMARY KEY,
    name           TEXT NOT NULL,
    name_key       TEXT NOT NULL,
    serie_id       TEXT,
    serie_name     TEXT,
    official_count INTEGER,          -- the "/189" printed on the card
    total_count    INTEGER,
    release_date   TEXT
);

CREATE TABLE IF NOT EXISTS cards (
    id             TEXT PRIMARY KEY, -- e.g. swsh3-136
    set_id         TEXT NOT NULL REFERENCES sets(id),
    local_id       TEXT NOT NULL,    -- as printed: "136", "TG01"
    local_key      TEXT NOT NULL,    -- normalised for matching
    name           TEXT NOT NULL,
    name_key       TEXT NOT NULL,
    category       TEXT,
    rarity         TEXT,
    image          TEXT,
    prices_updated TEXT
);
CREATE INDEX IF NOT EXISTS idx_cards_local ON cards(local_key);
CREATE INDEX IF NOT EXISTS idx_cards_set   ON cards(set_id);

-- TCGplayer prices, one row per printing variant (normal / holofoil / reverse-holofoil / ...).
-- `source` is 'tcgdex' (its TCGplayer snapshot) or 'tcgcsv' (a daily mirror of TCGplayer's feed, which
-- overrides tcgdex per variant when a card matches).
CREATE TABLE IF NOT EXISTS card_prices (
    card_id    TEXT NOT NULL REFERENCES cards(id),
    variant    TEXT NOT NULL,
    market     REAL,
    low        REAL,
    mid        REAL,
    high       REAL,
    direct_low REAL,
    currency   TEXT,
    updated    TEXT,
    source     TEXT NOT NULL DEFAULT 'tcgdex',
    product_id INTEGER,              -- TCGplayer product id, when known
    PRIMARY KEY (card_id, variant)
);

-- User data (not a cache): cards the user wants deals for. Deleting the DB file loses it.
CREATE TABLE IF NOT EXISTS watchlist (
    card_id  TEXT PRIMARY KEY REFERENCES cards(id),
    added_at TEXT NOT NULL DEFAULT (datetime('now'))
);

-- Live eBay listings the feed has seen (see listing_store.py). A cache, not user data: safe to delete.
CREATE TABLE IF NOT EXISTS listings (
    id          TEXT PRIMARY KEY,                  -- eBay item id
    data        TEXT NOT NULL,                     -- the Listing as JSON
    state       TEXT NOT NULL DEFAULT 'active',    -- active | ended (sold or gone) | dropped (pushed out)
    first_seen  TEXT NOT NULL,
    last_seen   TEXT NOT NULL,
    verified_at TEXT                               -- last eBay getItem check (condition, still for sale?)
);
CREATE INDEX IF NOT EXISTS listings_state ON listings(state, first_seen);

-- Listings we already sent a notification about (so a restart never repeats one).
CREATE TABLE IF NOT EXISTS notified (
    id TEXT PRIMARY KEY,
    at TEXT NOT NULL
);

-- User preferences entered in the UI (e.g. the buyer ZIP). Also user data: sync never touches it.
CREATE TABLE IF NOT EXISTS app_settings (
    key   TEXT PRIMARY KEY,
    value TEXT NOT NULL
);

-- ---- user data: named watchlists, presets, inventory, sales (backed up; sync never touches them) ----
-- The older `watchlist` table above is kept as the set of every card on any list, so the scanner can keep
-- reading one table.
CREATE TABLE IF NOT EXISTS watchlists (
    id         INTEGER PRIMARY KEY AUTOINCREMENT,
    name       TEXT NOT NULL,
    notify     INTEGER NOT NULL DEFAULT 1,
    created_at TEXT NOT NULL DEFAULT (datetime('now'))
);
CREATE TABLE IF NOT EXISTS watchlist_items (
    list_id      INTEGER NOT NULL REFERENCES watchlists(id) ON DELETE CASCADE,
    card_id      TEXT NOT NULL,
    max_price    REAL,                 -- most you would pay, shipping included
    min_profit   REAL,
    min_roi      REAL,                 -- percent
    conditions   TEXT,                 -- "NM,LP"; NULL = any
    target_grade TEXT,
    language     TEXT,
    us_only      INTEGER NOT NULL DEFAULT 0,
    notify       INTEGER NOT NULL DEFAULT 1,
    added_at     TEXT NOT NULL DEFAULT (datetime('now')),
    PRIMARY KEY (list_id, card_id)
);

CREATE TABLE IF NOT EXISTS presets (
    id         INTEGER PRIMARY KEY AUTOINCREMENT,
    name       TEXT NOT NULL,
    filters    TEXT NOT NULL,          -- JSON
    created_at TEXT NOT NULL DEFAULT (datetime('now'))
);
CREATE TABLE IF NOT EXISTS dismissed (
    listing_id TEXT PRIMARY KEY,
    at         TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS saved_opportunities (
    listing_id TEXT PRIMARY KEY,
    data       TEXT NOT NULL,          -- the opportunity as shown when saved (JSON)
    note       TEXT,
    at         TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS match_reports (
    listing_id TEXT PRIMARY KEY,
    card_id    TEXT,
    title      TEXT,
    note       TEXT,
    at         TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS inventory (
    id              INTEGER PRIMARY KEY AUTOINCREMENT,
    card_id         TEXT,              -- NULL for a card that is not in the catalogue
    name            TEXT NOT NULL,
    set_name        TEXT,
    number          TEXT,
    variant         TEXT,
    language        TEXT,
    condition       TEXT,              -- NM / LP / MP / HP / DMG
    grader          TEXT,              -- PSA / BGS / CGC / ...; NULL = raw
    grade           TEXT,
    cert_number     TEXT,
    quantity        INTEGER NOT NULL DEFAULT 1,    -- copies still held
    quantity_bought INTEGER NOT NULL DEFAULT 1,
    purchase_date   TEXT,
    source          TEXT,              -- where it was bought
    listing_id      TEXT,              -- the eBay listing, when bought from an opportunity
    unit_price      REAL NOT NULL DEFAULT 0,
    shipping        REAL NOT NULL DEFAULT 0,       -- for the whole purchase line
    tax             REAL NOT NULL DEFAULT 0,
    grading_cost    REAL NOT NULL DEFAULT 0,
    other_cost      REAL NOT NULL DEFAULT 0,
    market_override REAL,              -- your own value per copy, instead of the estimate
    target_price    REAL,              -- intended resale price per copy
    status          TEXT NOT NULL DEFAULT 'purchased',
    location        TEXT,
    notes           TEXT,
    created_at      TEXT NOT NULL DEFAULT (datetime('now')),
    updated_at      TEXT NOT NULL DEFAULT (datetime('now'))
);
CREATE INDEX IF NOT EXISTS inventory_status ON inventory(status);

CREATE TABLE IF NOT EXISTS sales (
    id               INTEGER PRIMARY KEY AUTOINCREMENT,
    inventory_id     INTEGER REFERENCES inventory(id) ON DELETE SET NULL,
    item_name        TEXT,             -- kept so a sale still reads well if the item is deleted
    quantity         INTEGER NOT NULL DEFAULT 1,
    sale_date        TEXT NOT NULL,
    marketplace      TEXT,
    sale_price       REAL NOT NULL,    -- for all copies in this sale
    shipping_charged REAL NOT NULL DEFAULT 0,
    marketplace_fees REAL NOT NULL DEFAULT 0,
    payment_fees     REAL NOT NULL DEFAULT 0,
    shipping_cost    REAL NOT NULL DEFAULT 0,
    packaging        REAL NOT NULL DEFAULT 0,
    refunds          REAL NOT NULL DEFAULT 0,
    other_costs      REAL NOT NULL DEFAULT 0,
    cost_basis       REAL NOT NULL DEFAULT 0,      -- what the sold copies cost, fixed at the time of sale
    notes            TEXT,
    created_at       TEXT NOT NULL DEFAULT (datetime('now'))
);
CREATE INDEX IF NOT EXISTS sales_date ON sales(sale_date);

CREATE TABLE IF NOT EXISTS inventory_snapshots (
    day          TEXT PRIMARY KEY,
    items        INTEGER NOT NULL,
    cost         REAL NOT NULL,
    value        REAL NOT NULL,
    valued_items INTEGER NOT NULL
);

-- ---- history the app records as it runs (caches and logs, not user data) ----
CREATE TABLE IF NOT EXISTS deal_log (
    listing_id TEXT PRIMARY KEY,
    card_id    TEXT,
    card_name  TEXT,
    set_name   TEXT,
    tier       TEXT,
    score      INTEGER,
    cost       REAL,
    resale     REAL,
    profit     REAL,
    roi        REAL,
    first_seen TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS deal_log_time ON deal_log(first_seen);

CREATE TABLE IF NOT EXISTS price_history (
    card_id TEXT NOT NULL,
    variant TEXT NOT NULL,
    day     TEXT NOT NULL,             -- the feed day the price belongs to
    market  REAL NOT NULL,
    PRIMARY KEY (card_id, variant, day)
);

-- eBay asking prices per card per day (median of the scanner's listings, put on a Near Mint footing). Asking
-- prices, not sales: kept so a card's eBay market can be followed over time next to TCGplayer's sales-based price.
CREATE TABLE IF NOT EXISTS ask_history (
    card_id TEXT NOT NULL,
    day     TEXT NOT NULL,
    median  REAL NOT NULL,
    low     REAL NOT NULL,
    n       INTEGER NOT NULL,
    PRIMARY KEY (card_id, day)
);

CREATE TABLE IF NOT EXISTS scan_log (
    id             INTEGER PRIMARY KEY AUTOINCREMENT,
    kind           TEXT NOT NULL,      -- full | fast | prices
    started        TEXT NOT NULL,
    finished       TEXT,
    ok             INTEGER NOT NULL DEFAULT 1,
    calls          INTEGER NOT NULL DEFAULT 0,
    fetched        INTEGER NOT NULL DEFAULT 0,
    new            INTEGER NOT NULL DEFAULT 0,
    duplicates     INTEGER NOT NULL DEFAULT 0,
    opportunities  INTEGER NOT NULL DEFAULT 0,
    low_confidence INTEGER NOT NULL DEFAULT 0,
    error          TEXT
);
CREATE INDEX IF NOT EXISTS scan_log_time ON scan_log(started);

CREATE TABLE IF NOT EXISTS alert_log (
    id          INTEGER PRIMARY KEY AUTOINCREMENT,
    at          TEXT NOT NULL,
    listing_ids TEXT NOT NULL,
    title       TEXT NOT NULL,
    body        TEXT NOT NULL,
    priority    TEXT NOT NULL DEFAULT 'normal',
    results     TEXT,                  -- JSON {channel: null | problem}
    read        INTEGER NOT NULL DEFAULT 0
);
"""


def get_setting(conn: sqlite3.Connection, key: str) -> str | None:
    row = conn.execute("SELECT value FROM app_settings WHERE key = ?", (key,)).fetchone()
    return row[0] if row else None


def set_setting(conn: sqlite3.Connection, key: str, value: str | None) -> None:
    """Store a preference; None (or empty) removes it."""
    if value:
        conn.execute("INSERT INTO app_settings(key, value) VALUES(?, ?) "
                     "ON CONFLICT(key) DO UPDATE SET value = excluded.value", (key, value))
    else:
        conn.execute("DELETE FROM app_settings WHERE key = ?", (key,))
    conn.commit()


# Series that exist only in a video game (Pokémon TCG Pocket): no physical card, so nothing to sell.
# They are never synced, and purged if an older sync stored them.
DIGITAL_SERIES = ("tcgp",)


def purge_digital(conn: sqlite3.Connection) -> dict[str, int]:
    """Delete every set/card/price (and watchlist entry) belonging to a digital-only series."""
    marks = ",".join("?" * len(DIGITAL_SERIES))
    set_ids = [r[0] for r in conn.execute(f"SELECT id FROM sets WHERE serie_id IN ({marks})", DIGITAL_SERIES)]
    if not set_ids:
        return {"sets": 0, "cards": 0, "watchlist": 0}
    q = ",".join("?" * len(set_ids))
    cards = f"SELECT id FROM cards WHERE set_id IN ({q})"
    watched = conn.execute(f"DELETE FROM watchlist WHERE card_id IN ({cards})", set_ids).rowcount
    conn.execute(f"DELETE FROM watchlist_items WHERE card_id IN ({cards})", set_ids)
    conn.execute(f"DELETE FROM card_prices WHERE card_id IN ({cards})", set_ids)
    n_cards = conn.execute(f"DELETE FROM cards WHERE set_id IN ({q})", set_ids).rowcount
    n_sets = conn.execute(f"DELETE FROM sets WHERE id IN ({q})", set_ids).rowcount
    conn.commit()
    return {"sets": n_sets, "cards": n_cards, "watchlist": watched}


def _migrate(conn: sqlite3.Connection) -> None:
    """Bring a database created by an older version up to the current schema (additive only)."""
    cols = {r[1] for r in conn.execute("PRAGMA table_info(card_prices)")}
    if "source" not in cols:
        conn.execute("ALTER TABLE card_prices ADD COLUMN source TEXT NOT NULL DEFAULT 'tcgdex'")
    if "product_id" not in cols:
        conn.execute("ALTER TABLE card_prices ADD COLUMN product_id INTEGER")
    if "card_id" not in {r[1] for r in conn.execute("PRAGMA table_info(notified)")}:
        conn.execute("ALTER TABLE notified ADD COLUMN card_id TEXT")      # for the per-card alert cooldown
    # one named list replaces the single watchlist; its cards move over, nothing is lost
    if conn.execute("SELECT count(*) FROM watchlists").fetchone()[0] == 0:
        cur = conn.execute("INSERT INTO watchlists (name) VALUES ('My watchlist')")
        conn.execute("INSERT OR IGNORE INTO watchlist_items (list_id, card_id, added_at) "
                     "SELECT ?, card_id, added_at FROM watchlist", (cur.lastrowid,))
    conn.commit()


_READY: set[str] = set()      # databases whose schema this process has already checked


def connect(path: Path) -> sqlite3.Connection:
    path.parent.mkdir(parents=True, exist_ok=True)
    key = str(path.resolve())
    fresh = key not in _READY or not path.exists()
    # FastAPI may open a request's connection in one worker thread and use it in another; each connection is still
    # used by one request at a time, so the handover is safe
    conn = sqlite3.connect(path, check_same_thread=False, timeout=15)
    conn.row_factory = sqlite3.Row
    conn.execute("PRAGMA foreign_keys = ON")
    if fresh:                    # the schema check is the slow part of opening; once per process is enough
        conn.executescript(SCHEMA)
        _migrate(conn)
        _READY.add(key)
    return conn
