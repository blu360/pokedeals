"""The sourcing-terminal API: opportunities, watchlists, presets, inventory, dashboard, scanner, integrations, security."""
import json
from dataclasses import replace
from datetime import datetime, timedelta, timezone

import pytest
from fastapi.testclient import TestClient

from pokedeals import history, web
from pokedeals.config import Settings
from pokedeals.db import connect
from pokedeals.ebay import SearchResult
from pokedeals.models import Listing


class Source:
    calls = 0
    env = "production"
    buyer_zip = ""

    def __init__(self, listings):
        self.listings = listings

    def search(self, query="", *, max_results=None, label=None):
        self.calls += 1
        return SearchResult(self.listings, len(self.listings))


def mk(i, price, **kw):
    return Listing(id=f"L{i}", title="Charizard 4/102 Base Set Holo NM", price=price, shipping=0.0,
                   seller_feedback_pct=99.5, seller_feedback_score=900, url=f"https://www.ebay.com/itm/{i}", **kw)


def live(db_path, monkeypatch, listings, basis="expected"):
    src = Source(listings)
    monkeypatch.setattr(web, "make_source", lambda settings, fixture=None: (src, "live"))
    s = replace(Settings(), db_path=db_path, feed_enabled=True, feed_queries=("pokemon charizard",),
                feed_set_queries_per_cycle=0, max_watchlist_queries=0, min_savings=0.0)
    from pokedeals import prefs as prefs_mod
    conn = connect(db_path)
    prefs_mod.save(conn, {"tier_basis": basis})            # the tests below reason with the expected resale price
    conn.close()
    app = web.create_app(s, conditions=None)
    app.state.feed.poll_once()
    return TestClient(app), app.state.feed


# ---- opportunities ----

def test_opportunities_are_ranked_by_score_and_counted_by_tier(db_path, monkeypatch):
    # market $400 NM: $200 is exceptional, $250 strong, $320 moderate, $340 fair, $390 overpriced
    client, _ = live(db_path, monkeypatch, [mk(1, 250), mk(2, 200), mk(3, 320), mk(4, 340), mk(5, 390)])
    data = client.get("/api/opportunities").json()
    assert [r["id"] for r in data["rows"]] == ["L2", "L1", "L3"]
    assert data["counts"] == {"exceptional": 1, "strong": 1, "moderate": 1, "fair": 1, "overpriced": 1, "review": 0}
    top = data["rows"][0]["opportunity"]
    assert top["tier"] == "exceptional" and top["net_profit"] == pytest.approx(141.10, abs=0.01)
    every = client.get("/api/opportunities", params={"tiers": "exceptional,strong,moderate,fair,overpriced",
                                                     "sort": "cost"}).json()
    assert [r["id"] for r in every["rows"]] == ["L2", "L1", "L3", "L4", "L5"]


def test_filters_narrow_the_list(db_path, monkeypatch):
    client, _ = live(db_path, monkeypatch, [mk(1, 250), mk(2, 200), mk(3, 320, item_country="GB")])
    ids = lambda **p: [r["id"] for r in client.get("/api/opportunities", params=p).json()["rows"]]   # noqa: E731
    assert ids(min_profit=100) == ["L2"]
    assert ids(max_cost=220) == ["L2"]
    assert ids(min_roi=50) == ["L2"]
    assert "L3" not in ids() and "L3" in ids(intl=True)                     # US sellers only, unless asked
    assert ids(q="pikachu") == []


def test_dismissing_saving_and_buying_an_opportunity(db_path, monkeypatch):
    client, _ = live(db_path, monkeypatch, [mk(1, 250), mk(2, 200)])
    assert client.post("/api/opportunities/L2/dismiss").json() == {"dismissed": True}
    assert [r["id"] for r in client.get("/api/opportunities").json()["rows"]] == ["L1"]
    assert "L2" in [r["id"] for r in client.get("/api/opportunities", params={"dismissed": True}).json()["rows"]]
    client.post("/api/opportunities/L2/dismiss", json={"undo": True})
    assert client.post("/api/opportunities/L1/save").json() == {"saved": True}
    assert client.get("/api/saved").json()["saved"][0]["listing_id"] == "L1"
    item = client.post("/api/opportunities/L1/purchase").json()
    inv = client.get("/api/inventory").json()["items"]
    assert inv[0]["id"] == item["inventory_id"] and inv[0]["unit_price"] == 250 and inv[0]["listing_id"] == "L1"
    detail = client.get("/api/opportunities/L1").json()
    assert detail["opportunity"]["break_even"] > 250 and detail["methodology"]
    assert client.get("/api/opportunities/NOPE").status_code == 404


def test_watchlist_rules_show_why_a_listing_matched(db_path, monkeypatch):
    client, _ = live(db_path, monkeypatch, [mk(1, 250), mk(2, 200)])
    list_id = client.post("/api/watchlists", json={"name": "Vintage"}).json()["id"]
    assert client.put(f"/api/watchlists/{list_id}/items/base1-4", json={"max_price": 220}).json() == {"saved": True}
    rows = {r["id"]: r for r in client.get("/api/opportunities", params={"watchlist": True}).json()["rows"]}
    assert rows["L2"]["watch"][0]["meets_rules"] and not rows["L1"]["watch"][0]["meets_rules"]
    assert client.put(f"/api/watchlists/{list_id}/items/base1-4", json={"max_price": -5}).status_code == 422
    exported = client.get("/api/watchlists/export").json()
    assert any(l["name"] == "Vintage" for l in exported["lists"])
    assert client.delete(f"/api/watchlists/{list_id}").json() == {"removed": True}


def test_presets_start_with_examples_and_can_be_edited(db_path, monkeypatch):
    client, _ = live(db_path, monkeypatch, [mk(1, 250)])
    presets = client.get("/api/presets").json()["presets"]
    assert any(p["name"] == "Under $100" for p in presets)
    pid = client.post("/api/presets", json={"name": "Mine", "filters": {"min_roi": 30, "evil": 1}}).json()["id"]
    mine = [p for p in client.get("/api/presets").json()["presets"] if p["id"] == pid][0]
    assert mine["filters"] == {"min_roi": 30}                                # unknown keys are dropped
    client.put(f"/api/presets/{pid}", json={"name": "Renamed", "filters": {}})
    assert client.delete(f"/api/presets/{pid}").json() == {"removed": True}
    assert client.post("/api/presets", json={"name": ""}).status_code == 422


def test_dashboard_separates_estimates_from_real_results(db_path, monkeypatch):
    client, _ = live(db_path, monkeypatch, [mk(1, 250), mk(2, 200)])
    d = client.get("/api/dashboard").json()
    assert d["kpis"]["active_opportunities"] == 2 and d["kpis"]["exceptional"] == 1
    assert d["kpis"]["realized_profit"] == 0 and d["featured"][0]["id"] == "L2"
    assert d["scanner"]["state"] in ("idle", "stopped")
    assert len(d["recent"]) == 2                                             # logged as found


def test_scanner_controls_and_log(db_path, monkeypatch):
    client, feed = live(db_path, monkeypatch, [mk(1, 250)])
    assert client.post("/api/scanner/pause").json() == {"paused": True}
    assert client.get("/api/scanner").json()["state"] == "paused"
    client.post("/api/scanner/resume")
    s = client.get("/api/scanner").json()
    assert s["recent_scans"][0]["kind"] == "full" and s["recent_scans"][0]["new"] == 1
    assert s["coverage"]["cards"] == 4 and "messages" in client.get("/api/scanner/log").json()


def test_profit_calculator_endpoint(db_path, monkeypatch):
    client, _ = live(db_path, monkeypatch, [])
    r = client.post("/api/calc/profit", json={"purchase_price": 100, "resale_price": 150, "shipping": 5,
                                              "target_profit": 20}).json()
    assert r["net_profit"] == pytest.approx(19.22, abs=0.01) and r["max_purchase_price"] == 99.22
    assert client.post("/api/calc/profit", json={"purchase_price": -1, "resale_price": 5}).status_code == 422


def test_preferences_change_the_tiers_live(db_path, monkeypatch):
    client, _ = live(db_path, monkeypatch, [mk(1, 250)])
    assert client.get("/api/opportunities").json()["rows"][0]["opportunity"]["tier"] == "strong"
    client.put("/api/prefs", json={"fee_profile": "no-fees"})
    assert client.get("/api/opportunities").json()["rows"][0]["opportunity"]["tier"] == "exceptional"
    assert client.put("/api/prefs", json={"default_view": "nope"}).status_code == 422


def test_integrations_never_return_keys(db_path, monkeypatch):
    client, _ = live(db_path, monkeypatch, [])
    data = client.get("/api/integrations").json()
    assert data["ebay"]["configured"] is True and "client_secret" not in json.dumps(data)
    from pokedeals import routes
    monkeypatch.setattr(routes, "check_keys", lambda i, s: (False, "eBay returned 401: invalid_client PRD-abcdef123456"))
    r = client.post("/api/integrations/ebay", json={"client_id": "PRD-abcdef123456", "client_secret": "x"})
    assert r.status_code == 400 and "abcdef123456" not in r.text


def test_deleting_my_data_needs_the_phrase(db_path, monkeypatch):
    client, _ = live(db_path, monkeypatch, [])
    client.post("/api/inventory", json={"name": "Something", "unit_price": 3})
    assert client.post("/api/data/delete", json={"confirm": "yes"}).status_code == 422
    assert client.post("/api/data/delete", json={"confirm": "DELETE MY DATA"}).json() == {"deleted": True}
    assert client.get("/api/inventory").json()["total"] == 0


# ---- history ----

def test_price_history_records_only_changes_and_finds_movers(db_path):
    conn = connect(db_path)
    assert history.snapshot_prices(conn, "2026-11-01") == 7
    assert history.snapshot_prices(conn, "2026-11-02") == 0                  # nothing moved
    assert history.movers(conn)["available"] is False
    conn.execute("UPDATE card_prices SET market = 500 WHERE card_id = 'base1-4' AND variant = 'holofoil'")
    assert history.snapshot_prices(conn, "2026-11-08") == 1
    m = history.movers(conn, days=7)
    assert m["available"] and m["up"][0]["card_id"] == "base1-4" and m["up"][0]["change_pct"] == 25.0
    assert [p["market"] for p in history.price_series(conn, "base1-4")["holofoil"]] == [400.0, 500.0]


def test_secrets_are_redacted_from_logs():
    text = ("Authorization: Bearer abc.def.ghi1234 client_secret=SBX-1234567890 "
            "https://discord.com/api/webhooks/1/xyz https://api.telegram.org/bot123:ABCDEF/sendMessage")
    out = history.redact(text)
    assert "abc.def" not in out and "1234567890" not in out and "xyz" not in out and "ABCDEF" not in out


# ---- security ----

def test_other_hosts_and_other_sites_are_refused(db_path, monkeypatch):
    client, _ = live(db_path, monkeypatch, [])
    assert client.get("/api/scanner", headers={"host": "evil.example"}).status_code == 403
    assert client.post("/api/scanner/pause", headers={"origin": "https://evil.example"}).status_code == 403
    ok = client.get("/api/scanner")
    assert ok.status_code == 200 and "script-src 'self'" in ok.headers["content-security-policy"]


def test_an_access_token_guards_the_api(db_path, monkeypatch):
    monkeypatch.setenv("POKEDEALS_ACCESS_TOKEN", "s3cret-token")
    monkeypatch.setenv("POKEDEALS_ALLOWED_HOSTS", "192.168.1.20")
    client, _ = live(db_path, monkeypatch, [])
    assert client.get("/api/scanner").status_code == 401
    assert client.get("/api/scanner", headers={"authorization": "Bearer s3cret-token"}).status_code == 200
    lan = {"host": "192.168.1.20:8765", "authorization": "Bearer s3cret-token"}
    assert client.get("/api/scanner", headers=lan).status_code == 200
    assert client.get("/", headers={"host": "192.168.1.20"}).status_code == 200      # the page itself loads


def test_a_lan_host_without_a_token_is_refused(db_path, monkeypatch):
    monkeypatch.setenv("POKEDEALS_ALLOWED_HOSTS", "192.168.1.20")
    client, _ = live(db_path, monkeypatch, [])
    assert client.get("/api/scanner", headers={"host": "192.168.1.20"}).status_code == 403


def test_tiers_are_rated_on_the_conservative_scenario_by_default(db_path, monkeypatch):
    # $320: ~$21 profit at the expected $400 resale, but a loss at the conservative $360
    client, _ = live(db_path, monkeypatch, [mk(1, 320), mk(2, 200)], basis="conservative")
    rows = {r["id"]: r["opportunity"] for r in client.get("/api/opportunities", params={"tiers": "exceptional,strong,moderate,fair"}).json()["rows"]}
    assert rows["L1"]["tier"] == "fair" and rows["L1"]["net_profit"] > 0 > rows["L1"]["rated_profit"]
    assert rows["L2"]["rated_on"] == "conservative" and rows["L2"]["max_buy"]["break_even"] > 200
