# PokeDeals redesign: implementation report

Everything below is uncommitted in the working tree. It was tested on 2026-12-05 in `.venv`: **579 passed, 1 skipped** (`pytest -q`, 102 s).

## 1. Weaknesses found and what changed

| Weakness | Change |
|---|---|
| A deal was "price below market": no selling fees, postage or tax | Profit engine (`profit.py`) with fee profiles; every opportunity shows net profit, ROI, margin, break-even and max buy price |
| The match came from the title alone; reprints and promos could match the wrong card | Reprint rule (the title's number must belong to an original print) and year-conflict rule in `matcher.py`; listings checked against eBay's item details (`verify.py`); a contradiction sends the listing to "Review" |
| Valuation was optimistic | Resale = the lower of TCGplayer's condition price and eBay's median asking price; tiers are rated on the conservative scenario by default |
| One flat list; one watchlist | Tiers, score 0–100 with a breakdown, risk flags, presets, saved and dismissed listings, several named watchlists with rules |
| No history | Deal log, TCGplayer price history, eBay asking-price history, scan log, alert log, inventory snapshots |
| No business tracking | Inventory, sales, analytics, Robinhood-style portfolio chart (business, collection, all) |
| An open local API | Host allowlist, origin check, optional access token, CSP and security headers, secret redaction |
| A single-file UI | Modular, no-build frontend: sidebar app with 17 page modules (three calculators share one), dark/light themes, onboarding |

## 2. New pages

Dashboard, Live Opportunities, Market Explorer (cards and sets), Trending, Watchlists, Saved, Deal History, Alerts, Inventory, Sales & Analytics, Profit / Grading / Lot calculators, Integrations, Scanner Status, Settings, Docs, Welcome (onboarding).

## 3. Files

The backend modules below are all new:

| Module | What it does |
|---|---|
| `profit.py` | fees, costs, break-even, max buy price, scenarios |
| `prefs.py` | settings, tier thresholds, fee profiles |
| `opportunity.py` | tier, score, risks, valuation, "why" |
| `verify.py` | checking a match against eBay's item details |
| `watchlists.py` | named lists and their rules |
| `business.py` | inventory, sales, analytics, portfolio, CSV |
| `calculators.py` | grading and lot calculators |
| `history.py` | deal, price, asking-price, scan and alert history |
| `sourcing.py` | presets, saved and dismissed listings, match reports |
| `runtime.py` | live eBay connection with key hot-swap |
| `routes.py` | every new API endpoint |

Backend files that changed: `db.py`, `matcher.py`, `models.py`, `ebay.py`, `listing_store.py`, `feed.py`, `notify.py`, `web.py`, `backup.py`, `watchlist.py`.

Frontend (`static/`):

- `index.html`
- `css/app.css`
- `js/`: `core.js`, `icons.js`, `state.js`, `app.js`, `opp.js`, `portfolio.js`, and `views/*.js` (one per page)
- `fonts/` (Inter, under the OFL)

Tests:

- new: `test_profit`, `test_opportunity`, `test_business`, `test_terminal_api`, `test_match_accuracy`
- updated: `test_notify`, `test_web` and others

Plans: `plans/graded-cards.md`, `plans/packaging.md` and this report.

## 4. Schema and migrations

- **New tables:**
  - watchlists, watchlist_items, presets
  - dismissed, saved_opportunities, match_reports
  - inventory, sales, inventory_snapshots
  - deal_log, price_history, ask_history
  - scan_log, alert_log
- **Changed:**
  - `notified.card_id`
  - listing item specifics are stored with each listing
- **Migration** runs automatically on start: the old single `watchlist` table is copied into a list called "My watchlist", and nothing is deleted. The schema is checked once per process.
- **Backups (snapshot version 2)** include the new user tables. Restoring adds rows (insert-or-ignore) and never overwrites them.

## 5. Dependencies

None added. The Lucide icons (ISC licence) and the Inter font (OFL) are vendored files. There is still no frontend build step.

## 6. Install and run

Unchanged from the README:

```powershell
python -m venv .venv
```

```powershell
.venv\Scripts\pip install -r requirements.txt
```

```powershell
.venv\Scripts\python start.py
```

Open http://localhost:8765. The onboarding wizard connects eBay and sets the fee profile and tiers.

## 7. Configuration

- **eBay keys:** set in the app (Integrations) and stored in the OS keychain, or through `EBAY_*` environment variables. `EBAY_ENV` selects the environment.
- **Optional environment variables:**
  - `POKEDEALS_ACCESS_TOKEN`: requires a token for the API
  - `POKEDEALS_ALLOWED_HOSTS`: other hostnames; accepted only when a token is set
  - `POKEDEALS_DB`: database path
  - `POKEDEALS_CREDENTIALS`
  - `POKEDEALS_NO_KEYRING`
  - `POKEDEALS_FEED`
  - `POKEDEALS_TCG_CONDITIONS`
  - `*_FILE` variants for secrets
- **Alert channels** (desktop, email, Discord, Telegram, ntfy): configured in Settings → Alerts. Their secrets go to the keychain or `data/secrets.json`, which git ignores.

## 8. Known limits (honest)

- **No completed-sales data from eBay.** eBay prices are *asking* prices; TCGplayer supplies sold-based market prices. Profit is an estimate and is labelled as one everywhere.
- **Artwork is not compared automatically.** The drawer tells the user to compare photos, and item-specifics verification covers number, set, name, language and graded.
- **Graded cards are skipped**; a plan exists (`plans/graded-cards.md`).
- **Charts need history.** The discovery, price and portfolio charts fill in as the app runs; nothing is back-filled or invented.
- **Only the US marketplace** has a built-in fee profile (eBay US). Others need a custom profile.
- **Not yet visually checked** at mobile widths beyond the responsive CSS rules, and not yet tested by beta users.

## 9. Data needs

Most valuable next: a graded price source, sold-price data (eBay Marketplace Insights needs eBay's approval), and a reviewed corpus of real titles with their correct cards, to measure match accuracy.

## 10. Security and performance

- **Security:**
  - The server binds to loopback; other hosts need a token.
  - Unsafe methods require a matching origin.
  - The CSP blocks inline scripts.
  - The UI builds no HTML strings from data.
  - CSV export defuses spreadsheet formulas.
  - Secrets are redacted from logs and alert history.
  - Deleting data requires typing a confirmation phrase.
- **Performance:**
  - Opportunities are cached per settings hash: 3,280 listings score in 0.24 s.
  - API responses take 12–120 ms; responses are gzipped; modules are preloaded.
  - The server uses about 240 MB of memory and the database is about 55 MB (see `plans/packaging.md`).

## 11. Next priorities

Matching → valuation → profit → risk → scanner → UX → beta testing, as the feedback ordered:

1. Build a hand-checked match-accuracy corpus (200+ titles) and track precision in CI.
2. Add a sold-price source to replace asking prices where possible.
3. Run beta testing with a few resellers; collect "Wrong card?" reports.
4. Add the graded lane (plan written).
5. Package with Tauri + a Nuitka sidecar (plan written).
