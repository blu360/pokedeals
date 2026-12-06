"""Inventory, sales, analytics, CSV, and the grading and bulk-lot calculators."""
from datetime import date, timedelta

import pytest

from pokedeals import business, calculators
from pokedeals.config import Settings
from pokedeals.db import connect
from pokedeals.profit import EBAY_US, NO_FEES, InputError


@pytest.fixture()
def conn(db_path):
    c = connect(db_path)
    yield c
    c.close()


def add(conn, **kw):
    data = {"card_id": "base1-4", "condition": "NM", "quantity": 2, "unit_price": 100, "shipping": 10, "tax": 6,
            "purchase_date": "2026-10-01", **kw}
    return business.add_item(conn, data)


# ---- inventory ----

def test_cost_basis_counts_every_cost_and_spreads_it_over_the_copies(conn):
    item = business.get_item_row(conn, add(conn, grading_cost=20, other_cost=4))
    assert business.cost_basis(item) == 240.0 and business.unit_cost(item) == 120.0
    view = business.item_view(conn, item, Settings(), today=date(2026, 10, 31))
    assert view["name"] == "Charizard" and view["set_name"] == "Base Set"         # filled in from the catalogue
    assert view["est_unit_value"] == 400.0 and view["est_value"] == 800.0          # NM holofoil market
    assert view["unrealized"] == 560.0 and view["age_days"] == 30


def test_condition_lowers_the_estimate_and_an_override_wins(conn):
    lp = business.item_view(conn, business.get_item_row(conn, add(conn, condition="LP")), Settings())
    assert lp["est_unit_value"] == pytest.approx(400 * 0.85)
    own = business.item_view(conn, business.get_item_row(conn, add(conn, market_override=999)), Settings())
    assert own["est_unit_value"] == 999 and own["value_basis"] == "your value"


def test_graded_cards_are_not_given_a_made_up_value(conn):
    graded = business.item_view(conn, business.get_item_row(conn, add(conn, grader="PSA", grade="9")), Settings())
    assert graded["est_value"] is None and "graded" in graded["value_basis"]


@pytest.mark.parametrize("bad", [{"unit_price": -1}, {"quantity": 0}, {"condition": "MINT"}, {"status": "lost"},
                                 {"card_id": "nope-1"}, {"purchase_date": "yesterday"}, {"unit_price": "free"}])
def test_bad_inventory_input_is_refused(conn, bad):
    with pytest.raises(InputError):
        add(conn, **bad)


def test_a_card_outside_the_catalogue_can_be_entered_by_name(conn):
    item = business.get_item_row(conn, business.add_item(conn, {"name": "Japanese promo", "unit_price": 12}))
    assert item["card_id"] is None and item["quantity"] == 1


# ---- sales ----

def test_a_sale_fixes_its_cost_basis_and_reduces_the_copies_held(conn):
    item_id = add(conn)                                                        # 2 copies, $108 each
    sale_id = business.record_sale(conn, {"inventory_id": item_id, "quantity": 1, "sale_price": 300,
                                          "marketplace_fees": 40, "shipping_cost": 5, "sale_date": "2026-11-01"})
    sale = business.sale_view(conn.execute("SELECT * FROM sales WHERE id = ?", (sale_id,)).fetchone())
    assert sale["cost_basis"] == 108.0 and sale["net_proceeds"] == 255.0 and sale["realized"] == 147.0
    row = business.get_item_row(conn, item_id)
    assert row["quantity"] == 1 and row["status"] == "purchased"
    business.update_item(conn, item_id, {"unit_price": 1})                    # later edits never rewrite past profit
    assert business.sale_view(conn.execute("SELECT * FROM sales WHERE id = ?", (sale_id,)).fetchone())["realized"] == 147.0


def test_selling_the_last_copy_marks_the_item_sold_and_undoing_restores_it(conn):
    item_id = add(conn, quantity=1)
    sale_id = business.record_sale(conn, {"inventory_id": item_id, "sale_price": 200})
    assert business.get_item_row(conn, item_id)["status"] == "sold"
    with pytest.raises(InputError):
        business.record_sale(conn, {"inventory_id": item_id, "sale_price": 200})     # nothing left to sell
    assert business.delete_sale(conn, sale_id)
    row = business.get_item_row(conn, item_id)
    assert row["quantity"] == 1 and row["status"] == "listed"


def test_summary_keeps_estimates_apart_from_realized_profit(conn):
    a = add(conn)
    business.record_sale(conn, {"inventory_id": a, "quantity": 1, "sale_price": 250, "sale_date": "2026-11-02"})
    s = business.inventory_summary(conn, Settings(), today=date(2026, 11, 10))
    assert s["copies"] == 1 and s["cost"] == 108.0 and s["estimated_value"] == 400.0
    assert s["unrealized"] == 292.0 and s["realized_profit"] == 142.0 and s["aging"]["31-90"] == 1


def test_analytics_by_month_set_and_marketplace(conn):
    a = add(conn)
    business.record_sale(conn, {"inventory_id": a, "quantity": 2, "sale_price": 600, "marketplace": "eBay",
                                "marketplace_fees": 80, "sale_date": "2026-11-15"})
    r = business.analytics(conn)
    assert r["revenue"] == 600 and r["realized_profit"] == 304.0 and r["copies_sold"] == 2
    assert r["avg_profit_per_card"] == 152.0 and r["avg_holding_days"] == 45
    assert r["top_sets"][0]["name"] == "Base Set" and r["by_marketplace"][0]["name"] == "eBay"
    months = {m["month"]: m for m in r["monthly"]}
    assert months["2026-10"]["acquisitions"] == 216.0 and months["2026-11"]["profit"] == 304.0
    assert business.analytics(conn, start="2026-12-01")["sales"] == 0


def test_csv_round_trip_and_formula_injection_is_defused(conn):
    add(conn, notes="=HYPERLINK(\"http://evil\")")
    text = business.export_inventory_csv(conn)
    assert "'=HYPERLINK" in text
    result = business.import_inventory_csv(conn, text + "\n,,,,,,,,,,,,,,,abc\n")
    assert result["added"] == 1 and result["errors"]
    assert conn.execute("SELECT count(*) FROM inventory").fetchone()[0] == 2
    with pytest.raises(InputError):
        business.import_inventory_csv(conn, "foo,bar\n1,2\n")


# ---- calculators ----

def test_grading_expected_value_needs_probabilities_that_add_up():
    data = {"raw_cost": 100, "raw_value": 120, "grading_fee": 25, "ship_to_grader": 10, "return_shipping": 10,
            "grades": [{"label": "PSA 10", "value": 600, "probability": 20},
                       {"label": "PSA 9", "value": 250, "probability": 50},
                       {"label": "PSA 8", "value": 120, "probability": 30}]}
    r = calculators.grading(data, NO_FEES)
    assert r["investment"] == 145.0
    assert r["expected_profit"] == pytest.approx(0.2 * 455 + 0.5 * 105 + 0.3 * -25)
    assert r["worst_case"]["label"] == "PSA 8" and r["break_even_graded_value"] == 145.0
    assert r["raw_sale_profit"] == 20.0 and r["max_raw_price"] > 0
    with pytest.raises(InputError):
        calculators.grading({**data, "grades": [{"label": "PSA 10", "value": 600, "probability": 90}]}, NO_FEES)


def test_a_lot_is_valued_conservatively():
    data = {"asking_price": 300, "shipping": 10, "haircut_pct": 10, "low_confidence_pct": 20, "unsellable_pct": 10,
            "items": [{"name": "Charizard", "value": 400, "quantity": 1, "confidence": "high"},
                      {"name": "Bulk rare", "value": 2, "quantity": 50, "confidence": "low"}]}
    r = calculators.lot(data, NO_FEES)
    assert r["aggregate_value"] == 500.0
    assert r["adjusted_value"] == pytest.approx(360 + 50 * 2 * 0.9 * 0.8)
    assert r["net_proceeds"] == pytest.approx((360 + 72) * 0.9)
    assert r["profit"] == pytest.approx(r["net_proceeds"] - 310)
    with_fees = calculators.lot({**data, "target_roi": 20}, EBAY_US)
    assert with_fees["items"][1]["net_each"] == 0.0                             # a $1.44 card costs more to sell
    assert with_fees["max_price"] < with_fees["net_proceeds"]
    with pytest.raises(InputError):
        calculators.lot({**data, "items": []}, NO_FEES)


# ---- portfolio value over time ----

def test_portfolio_follows_recorded_prices_and_holdings(conn):
    from pokedeals import history
    history.snapshot_prices(conn, "2026-11-01")                                     # Charizard holo $400
    conn.execute("UPDATE card_prices SET market = 500 WHERE card_id = 'base1-4' AND variant = 'holofoil'")
    history.snapshot_prices(conn, "2026-11-05")                                     # ...then $500
    item = add(conn, purchase_date="2026-10-20", quantity=2)
    add(conn, purchase_date="2026-10-20", quantity=1, status="collection")
    business.record_sale(conn, {"inventory_id": item, "quantity": 1, "sale_price": 450, "sale_date": "2026-11-03"})
    p = business.portfolio(conn, Settings(), "business", "ALL", today=date(2026, 11, 6))
    days = {x["day"]: x for x in p["points"]}
    assert p["points"][0]["day"] == "2026-11-01"                                   # starts where price data starts
    assert days["2026-11-02"]["value"] == 800.0                                    # 2 copies at $400 before the sale
    assert days["2026-11-04"]["value"] == 400.0                                    # 1 copy left
    assert days["2026-11-05"]["value"] == 500.0 and p["value"] == 500.0            # the price moved
    assert p["cost"] == 108.0 and p["gain"] == 392.0 and p["change"] == -300.0
    col = business.portfolio(conn, Settings(), "collection", "ALL", today=date(2026, 11, 6))
    assert col["value"] == 500.0 and col["items"] == 1
    assert business.portfolio(conn, Settings(), "all", "ALL", today=date(2026, 11, 6))["value"] == 1000.0


def test_portfolio_without_price_history_is_just_today(conn):
    add(conn)
    p = business.portfolio(conn, Settings(), "all", "1M", today=date(2026, 11, 6))
    assert len(p["points"]) == 1 and p["history_start"] is None
