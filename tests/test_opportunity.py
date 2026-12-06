"""Opportunities: expected resale profit, tiers, the explainable score, risks and preferences."""
from datetime import datetime, timedelta, timezone

import pytest

from pokedeals import prefs as prefs_mod
from pokedeals.config import Settings
from pokedeals.db import connect
from pokedeals.models import Listing
from pokedeals.opportunity import evaluate, profit_tier
from pokedeals.pipeline import evaluate_listing
from pokedeals.profit import EBAY_US, NO_FEES, InputError

NOW = datetime(2026, 12, 1, 12, tzinfo=timezone.utc)


def row(matcher, price, title="Charizard 4/102 Base Set Holo NM", **kw):
    listing = Listing(id=kw.pop("id", "L1"), title=title, price=price, shipping=kw.pop("shipping", 0.0),
                      seller_feedback_pct=99.5, seller_feedback_score=kw.pop("score", 900), **kw)
    return evaluate_listing(listing, matcher, Settings())


def opp(matcher, price, profile=EBAY_US, prefs=None, **kw):
    first_seen = kw.pop("first_seen", (NOW - timedelta(minutes=20)).isoformat())
    return evaluate(row(matcher, price, **kw), Settings(), profile, prefs or dict(prefs_mod.DEFAULTS),
                    first_seen=first_seen, now=NOW)


def test_profit_after_ebay_fees_decides_the_tier(matcher):
    # market $400 Near Mint: resale costs 13.25% + $0.40 + $5 postage + $0.50 packaging = $58.90
    strong = opp(matcher, 250.0)
    assert strong["net_profit"] == pytest.approx(91.10, abs=0.01)
    assert strong["roi"] == pytest.approx(36.44, abs=0.01) and strong["tier"] == "strong"
    assert opp(matcher, 200.0)["tier"] == "exceptional"
    assert opp(matcher, 340.0)["tier"] == "fair"                            # $1.10 profit: not worth calling a deal
    assert opp(matcher, 390.0)["tier"] == "overpriced"


def test_a_collector_without_selling_costs_sees_plain_savings(matcher):
    o = opp(matcher, 340.0, profile=NO_FEES)
    assert o["net_profit"] == 60.0 and o["tier"] == "moderate"


def test_an_implausible_price_needs_review_and_says_what_it_would_be(matcher):
    o = opp(matcher, 100.0)                                                   # 75% under: too good to be true
    assert o["tier"] == "review" and o["would_be"] == "exceptional"
    assert any(r["code"] == "suspicious" and r["severity"] == "high" for r in o["risks"])
    assert "counterfeit" not in o["why"].lower()                             # never a verdict, only a warning


def test_missing_condition_costs_points_and_is_flagged(matcher):
    stated = opp(matcher, 250.0)
    unstated = opp(matcher, 250.0, title="Charizard 4/102 Base Set Holo")
    assert any(r["code"] == "condition-unknown" for r in unstated["risks"])
    assert unstated["score"] < stated["score"]


def test_the_score_is_bounded_and_explained(matcher):
    for price in (100.0, 200.0, 250.0, 390.0):
        o = opp(matcher, price)
        assert 0 <= o["score"] <= 100
        assert sum(p["points"] for p in o["score_parts"]) == pytest.approx(o["score"], abs=1) or o["score"] in (0, 100)
    assert opp(matcher, 200.0)["score"] > opp(matcher, 390.0)["score"]


def test_older_listings_score_lower(matcher):
    fresh = opp(matcher, 250.0, first_seen=(NOW - timedelta(minutes=5)).isoformat())
    old = opp(matcher, 250.0, first_seen=(NOW - timedelta(hours=30)).isoformat())
    unknown = opp(matcher, 250.0, first_seen=None)
    assert fresh["score"] > old["score"] and unknown["age_hours"] is None


def test_scenarios_and_the_explanation(matcher):
    o = opp(matcher, 250.0)
    s = o["scenarios"]
    assert s["conservative"]["resale"] == 360.0 and s["optimistic"]["resale"] == 440.0
    assert s["conservative"]["profit"] < s["expected"]["profit"] < s["optimistic"]["profit"]
    assert "$250.00 delivered" in o["why"] and "eBay US" in o["why"]


def test_risk_flags_for_shipping_and_sellers(matcher):
    o = opp(matcher, 250.0, shipping=90.0, score=3, item_country="HK")
    codes = {r["code"] for r in o["risks"]}
    assert {"high-shipping", "new-seller", "international"} <= codes


def test_stale_prices_are_flagged(matcher):
    r = row(matcher, 250.0)
    old = (NOW - timedelta(days=9)).isoformat()
    o = evaluate(r, Settings(), EBAY_US, dict(prefs_mod.DEFAULTS), prices_updated=old, now=NOW)
    assert any(x["code"] == "stale-price" for x in o["risks"])


def test_unvalued_listings_are_not_opportunities(matcher):
    assert evaluate(row(matcher, 500.0, title="Charizard 4/102 Base Set PSA 9"), Settings(), EBAY_US,
                    dict(prefs_mod.DEFAULTS)) is None


def test_tiers_follow_the_thresholds():
    p = dict(prefs_mod.DEFAULTS)
    assert profit_tier(31, 41, p) == "exceptional" and profit_tier(31, 39, p) == "strong"
    assert profit_tier(1, 1, p) == "fair" and profit_tier(-50, -20, p) == "overpriced"
    assert profit_tier(5, None, p) == "overpriced"                            # unknown ROI is never treated as good


# ---- preferences ----

def test_preferences_are_validated_and_kept(db_path):
    conn = connect(db_path)
    p = prefs_mod.save(conn, {"scenario_spread": 15, "default_view": "table",
                              "tiers": {"strong": {"profit": 12, "roi": 25}}})
    assert prefs_mod.load(conn)["scenario_spread"] == 15.0 and p["tiers"]["strong"]["profit"] == 12.0
    for bad in ({"default_view": "cards"}, {"scenario_spread": 200}, {"fee_profile": "nope"},
                {"tiers": {"moderate": {"profit": 50, "roi": 5}}}, {"currency": "EUR"}):
        with pytest.raises(InputError):
            prefs_mod.save(conn, bad)


def test_custom_fee_profiles_can_be_added_used_and_removed(db_path):
    conn = connect(db_path)
    prof = prefs_mod.save_profile(conn, {"name": "My shop", "selling_fee_pct": 5})
    assert prof.id == "my-shop" and prefs_mod.profile(conn, "my-shop").selling_fee_pct == 5
    prefs_mod.save(conn, {"fee_profile": "my-shop"})
    assert prefs_mod.profile(conn).id == "my-shop"
    with pytest.raises(InputError):
        prefs_mod.save_profile(conn, {"id": "ebay-us", "name": "hacked"})
    assert prefs_mod.delete_profile(conn, "my-shop") and prefs_mod.profile(conn).id == "ebay-us"
