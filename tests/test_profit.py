"""Resale profit, ROI, margin, break-even and maximum purchase price."""
import pytest

from pokedeals.profit import (EBAY_US, NO_FEES, FeeProfile, InputError, ShippingTier, break_even_resale, calculate,
                              max_purchase_price, scenarios)


def test_a_full_breakdown_with_ebay_fees():
    r = calculate(100, 150, EBAY_US, acquisition_shipping=5)
    assert r["acquisition"]["total"] == 105.0
    # 13.25% of $150 + $0.40 order fee + $5.00 tracked postage + $0.50 packaging
    assert r["selling"]["items"]["selling_fee"] == pytest.approx(19.88, abs=0.01)
    assert r["selling"]["total"] == pytest.approx(25.775, abs=0.006)
    assert r["net_profit"] == pytest.approx(19.22, abs=0.01)
    assert r["roi"] == pytest.approx(18.31, abs=0.01) and r["margin"] == pytest.approx(12.82, abs=0.01)


def test_break_even_recovers_every_cost_to_the_cent():
    be = break_even_resale(105.0, EBAY_US)
    assert be == 127.84
    assert calculate(105, be, EBAY_US)["net_profit"] >= 0 > calculate(105, be - 0.01, EBAY_US)["net_profit"]


def test_break_even_crosses_the_cheap_envelope_tier_correctly():
    be = break_even_resale(10.0, EBAY_US)            # under $20: the $0.84 envelope applies
    assert be == 13.54
    assert calculate(10, be, EBAY_US)["net_profit"] >= 0


def test_fixed_fees_apply_to_small_orders_at_their_own_rate():
    small = calculate(5, 9, EBAY_US)["selling"]["items"]["fixed_fee"]
    large = calculate(5, 12, EBAY_US)["selling"]["items"]["fixed_fee"]
    assert (small, large) == (0.30, 0.40)


def test_a_percentage_cap_switches_to_the_lower_rate_above_it():
    r = calculate(5000, 10_000, EBAY_US)
    assert r["selling"]["items"]["selling_fee"] == pytest.approx(7500 * 0.1325 + 2500 * 0.0235, abs=0.01)


def test_no_fee_profile_is_plain_savings():
    r = calculate(80, 100, NO_FEES, acquisition_shipping=4)
    assert r["net_profit"] == 16.0 and r["roi"] == pytest.approx(19.05, abs=0.01)
    assert break_even_resale(84, NO_FEES) == 84.0


def test_negative_profit_and_zero_values_are_handled():
    loss = calculate(100, 50, EBAY_US)
    assert loss["net_profit"] < 0 and loss["roi"] < 0
    free = calculate(0, 50, NO_FEES)
    assert free["roi"] is None and free["net_profit"] == 50.0          # nothing paid: ROI is undefined, not infinite
    nothing = calculate(10, 0, EBAY_US)
    assert nothing["margin"] is None and nothing["selling"]["total"] == 0.0


@pytest.mark.parametrize("args", [(-1, 10), (10, -5), ("abc", 10), (None, 10), (float("nan"), 10), (10, float("inf"))])
def test_invalid_prices_are_refused(args):
    with pytest.raises(InputError):
        calculate(*args, EBAY_US)


def test_fees_of_100_percent_or_more_never_break_even():
    greedy = FeeProfile(id="x", name="x", selling_fee_pct=100.0, fixed_fee=50)
    assert break_even_resale(1000, greedy) is None


def test_the_most_you_can_pay_for_a_target_profit_or_roi():
    assert max_purchase_price(150, EBAY_US, target_profit=20, acquisition_shipping=5) == 99.22
    assert max_purchase_price(150, EBAY_US, target_roi=25, acquisition_shipping=5) == 94.38
    both = max_purchase_price(150, EBAY_US, target_profit=20, target_roi=25, acquisition_shipping=5)
    assert both == 94.38                                                # the stricter one
    assert max_purchase_price(5, EBAY_US, target_profit=100) is None
    # buying at the answer really makes the target
    assert calculate(99.22, 150, EBAY_US, acquisition_shipping=5)["net_profit"] >= 20


def test_tax_and_import_duty_count_toward_cost_and_the_purchase_limit():
    taxed = FeeProfile(id="t", name="t", purchase_tax_pct=8.0, import_duty_pct=5.0)
    home = calculate(100, 200, taxed)
    abroad = calculate(100, 200, taxed, international=True)
    assert home["acquisition"]["total"] == 108.0 and abroad["acquisition"]["total"] == 113.0
    limit = max_purchase_price(200, taxed, target_profit=0)
    assert calculate(limit, 200, taxed)["net_profit"] >= 0


def test_scenarios_spread_around_the_expected_price():
    s = scenarios(200, 10)
    assert (s.conservative, s.expected, s.optimistic) == (180.0, 200.0, 220.0)


def test_profiles_from_user_input_are_validated():
    p = FeeProfile.from_dict({"name": "TCGplayer guess", "id": "tcg", "selling_fee_pct": "10.25", "fixed_fee": 0.3,
                              "shipping_tiers": [{"upto": 20, "cost": 1}, {"upto": None, "cost": 4.5}]})
    assert p.selling_fee_pct == 10.25 and p.shipping_tiers[-1].upto is None and not p.builtin
    for bad in ({"id": "a", "name": "a", "selling_fee_pct": -1}, {"id": "a", "name": "a", "promo_fee_pct": 150},
                {"id": "", "name": "a"}, {"id": "a", "name": "a", "fixed_fee": "free"},
                {"id": "a", "name": "a", "shipping_tiers": [{"upto": -3, "cost": 1}]}):
        with pytest.raises(InputError):
            FeeProfile.from_dict(bad)
    open_ended = FeeProfile.from_dict({"id": "b", "name": "b", "shipping_tiers": [{"upto": 20, "cost": 1}]})
    assert open_ended.shipping_tiers[-1] == ShippingTier(None, 1.0, "")      # always a tier for any price
