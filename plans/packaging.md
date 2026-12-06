# Shipping PokeDeals as a desktop app: recommendation

Status: recommendation only. Nothing here is implemented yet, as requested.

## What we are packaging

- A Python 3.14 backend (FastAPI + uvicorn, SQLite, httpx, keyring) that also runs the background scanner.
- A frontend of plain ES modules, CSS and one font: no build step. It already runs in any browser.
- Measured on this machine:
  - the running server uses about **240 MB** of memory (working set);
  - the database is about **55 MB**;
  - API responses take **12–120 ms**;
  - scoring 3,280 listings takes **0.24 s**.

The memory is mostly the Python interpreter plus libraries, and the in-memory feed snapshot. The work itself is light: the scanner waits on eBay's network and rate limits, not on the CPU. So switching languages won't make deals appear faster. eBay's quota and polling interval decide that.

## Options compared

| Option | Installer size | Memory at idle | Effort | Notes |
|---|---|---|---|---|
| **A. Tauri v2 shell + Python sidecar (Nuitka or PyInstaller)** | ~30–45 MB | ~150–250 MB (Python) + ~30–60 MB (OS WebView) | Low: the backend is unchanged | System WebView (WebView2 on Windows, WKWebView on macOS); Rust shell starts and stops the sidecar; signed auto-updates |
| B. Tauri v2 + backend rewritten in Rust (axum, rusqlite, reqwest, keyring-rs) | ~10–15 MB | ~30–60 MB total | High: about 8.7k lines of Python, 580 tests to port | Fastest and smallest; one binary; but a rewrite risks the matching accuracy we just hardened |
| C. Electron + Python sidecar | ~120–180 MB | ~300–450 MB | Low | Bundles Chromium: biggest and heaviest; no real benefit over A |
| D. pywebview + PyInstaller, Python only | ~40–60 MB | ~200–280 MB | Lowest | Quick to do; weaker updater, signing and tray support; fine for a beta |
| E. Python compiled by Nuitka, opening the user's browser | ~30–50 MB | ~200 MB | Lowest | Not really an "app" window; useful as a headless or server build |

## Recommendation

**Ship option A first, then move the hot spots to Rust only if measurements call for it.**

1. **Tauri v2 shell.** Tauri doesn't bundle a browser, so it is small, and it gives the things a desktop app needs:
   - installers (MSI/NSIS, DMG, AppImage/deb);
   - code signing and a signed auto-updater;
   - a tray icon ("Scanner running · 3 new opportunities");
   - native notifications, which replace the current desktop-notification path;
   - single-instance locking;
   - launch at login.
2. **The Python backend as a sidecar, compiled with Nuitka** (standalone mode). Nuitka compiles to C:
   - it starts faster than PyInstaller's unpack-to-temp;
   - it is usually 10–30% smaller;
   - antivirus tools flag it less often.

   Keep PyInstaller as the fallback if a dependency won't compile.
3. **The window loads `http://127.0.0.1:<random port>`.** The shell starts the sidecar on a free port and passes it a fresh `POKEDEALS_ACCESS_TOKEN`, so no other local program can use the API. The host, origin and token checks we already have cover this.
4. **Data lives in the OS app-data folder** (`%APPDATA%\PokeDeals`, `~/Library/Application Support/PokeDeals`), set with `POKEDEALS_DB`. Credentials stay in the OS keychain through `keyring`, which already works.

Why not a full Rust rewrite now? It would cut memory by about 150–200 MB and the installer by about 30 MB. But it means re-porting the matcher, parser, valuation, profit and risk engines, and every edge case the 580 tests protect. Matching accuracy is the product's top priority, so a rewrite is the riskiest change available, for a gain users mostly won't notice.

## Making the Python build lean (do these before packaging)

- **Start fast.** Open the window immediately and show the cached snapshot from SQLite; run the first scan after that.
- **Cut memory.** Keep only the fields the UI needs in the feed snapshot. Load the TCGdex catalogue on demand instead of all at once. Set `PRAGMA cache_size` to a modest value. Run one uvicorn worker and no reload.
- **Trim dependencies.** Remove anything unused from `requirements.txt` and exclude test and dev packages from the build.
- **Strip the binary.** Turn off Nuitka's `--include-package-data` for unused data, and don't ship `tests/`.
- **Target:** under 150 MB of memory at idle and the window showing deals in under 1.5 s, from a cached snapshot.

## When to bring in Rust

Measure first, then port in this order, each behind the same tests:

1. **Title parsing and matching** (`parser.py`, `matcher.py`) as a Rust extension through PyO3 and maturin, only if profiling shows matching dominates a scan. It doesn't today: 0.24 s for 3,280 listings.
2. **The whole backend in Rust (option B)** if memory becomes a real complaint, for example people running it all day on low-memory laptops. By then the Python version is the reference, and the tests become a shared fixture suite that both implementations must pass.

## Release checklist (for later)

- A Windows code-signing certificate (EV avoids SmartScreen warnings) and an Apple Developer ID with notarisation.
- Tauri updater keys; release builds from CI (GitHub Actions matrix: windows-latest, macos-14, ubuntu-22.04).
- A first-run wizard that already exists in the web UI (onboarding), so no extra installer pages are needed.
- Uninstall keeps the user's data unless they choose to remove it.
- Crash logs stay local and are redacted (`history.redact`); no telemetry.
