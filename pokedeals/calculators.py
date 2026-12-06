"""The grading and bulk-lot calculators. Pure functions over the user's own numbers and fee profile.

Neither predicts anything: grade probabilities, graded values and lot card values are the user's inputs (or catalogue
prices the user chose), and every result is an estimate that follows from them.
"""
from __future__ import annotations

import math

from .profit import FeeProfile, InputError, break_even_resale, selling_costs


def _n(name: str, v, *, optional: bool = False, upper: float = 10_000_000) -> float:
    if v in (None, ""):
        if optional:
            return 0.0
        raise InputError(f"{name} is required")
    try:
        f = float(v)
    except (TypeError, ValueError):
        raise InputError(f"{name} must be a number") from None
    if not math.isfinite(f) or f < 0 or f > upper:
        raise InputError(f"{name} must be between 0 and {upper:,.0f}")
    return f


def _net(value: float, profile: FeeProfile) -> float:
    return value - selling_costs(value, profile)["total"]


def grading(data: dict, profile: FeeProfile) -> dict:
    """Is grading this raw card worth it? Expected profit over the user's grade probabilities, next to selling raw."""
    raw_cost = _n("raw acquisition price", data.get("raw_cost"))
    raw_value = _n("raw market value", data.get("raw_value"), optional=True)
    costs = {k: _n(k.replace("_", " "), data.get(k), optional=True)
             for k in ("grading_fee", "ship_to_grader", "return_shipping", "insurance", "other_costs")}
    grades = data.get("grades") or []
    if not grades:
        raise InputError("add at least one grade with its value and probability")
    if len(grades) > 20:
        raise InputError("at most 20 grades")
    total_p = sum(_n("probability", g.get("probability"), upper=100) for g in grades)
    if abs(total_p - 100) > 0.5:
        raise InputError(f"grade probabilities must add up to 100% (they add up to {total_p:g}%)")
    investment = raw_cost + sum(costs.values())
    rows, expected = [], 0.0
    for g in grades:
        value = _n(f"value for {g.get('label') or 'a grade'}", g.get("value"))
        p = _n("probability", g.get("probability"), upper=100) / 100
        net = _net(value, profile)
        profit = net - investment
        expected += p * profit
        rows.append({"label": str(g.get("label") or "")[:30], "value": round(value, 2), "probability": round(p * 100, 2),
                     "net_proceeds": round(net, 2), "profit": round(profit, 2),
                     "roi": round(profit / investment * 100, 2) if investment > 0 else None})
    expected_net = sum(r["probability"] / 100 * r["net_proceeds"] for r in rows)
    raw_profit = _net(raw_value, profile) - raw_cost if raw_value else None
    grading_only = sum(costs.values())
    max_raw = expected_net - grading_only - _n("target profit", data.get("target_profit"), optional=True)
    return {
        "investment": round(investment, 2),
        "grading_costs": round(grading_only, 2),
        "grades": rows,
        "expected_profit": round(expected, 2),
        "expected_roi": round(expected / investment * 100, 2) if investment > 0 else None,
        "worst_case": min(rows, key=lambda r: r["profit"]),
        "best_case": max(rows, key=lambda r: r["profit"]),
        "break_even_graded_value": break_even_resale(investment, profile),
        "raw_sale_profit": None if raw_profit is None else round(raw_profit, 2),
        "grading_advantage": None if raw_profit is None else round(expected - raw_profit, 2),
        "max_raw_price": round(max_raw, 2) if max_raw > 0 else None,
        "profile": profile.id,
    }


def lot(data: dict, profile: FeeProfile) -> dict:
    """Is a multi-card lot worth its asking price? Conservative: values are cut by the user's haircut, low-confidence
    values a little more, and a share of the copies is assumed unsellable."""
    asking = _n("asking price", data.get("asking_price"))
    shipping = _n("shipping", data.get("shipping"), optional=True)
    haircut = _n("conservative adjustment", data.get("haircut_pct", 10), optional=True, upper=90) / 100
    low_conf = _n("low-confidence adjustment", data.get("low_confidence_pct", 15), optional=True, upper=90) / 100
    unsellable = _n("unsellable share", data.get("unsellable_pct", 0), optional=True, upper=100) / 100
    items = data.get("items") or []
    if not items:
        raise InputError("add at least one card to the lot")
    if len(items) > 1000:
        raise InputError("at most 1,000 lines in a lot")
    rows = []
    gross = net_total = 0.0
    copies = 0
    for it in items:
        qty = int(_n("quantity", it.get("quantity", 1), upper=10_000))
        value = _n(f"value of {it.get('name') or 'a card'}", it.get("value"))
        conf = str(it.get("confidence") or "medium").lower()
        if conf not in ("high", "medium", "low"):
            raise InputError("confidence must be high, medium or low")
        adjusted = value * (1 - haircut) * (1 - low_conf if conf == "low" else 1)
        net_each = max(0.0, _net(adjusted, profile))      # a card worth less than its selling costs is not sold
        gross += adjusted * qty
        net_total += net_each * qty
        copies += qty
        rows.append({"name": str(it.get("name") or "")[:80], "card_id": it.get("card_id"), "quantity": qty,
                     "condition": it.get("condition"), "confidence": conf, "value": round(value, 2),
                     "adjusted_value": round(adjusted, 2), "net_each": round(net_each, 2),
                     "net_total": round(net_each * qty, 2)})
    net_total *= (1 - unsellable)
    rate = 1 + profile.purchase_tax_pct / 100
    acquisition = (asking + shipping) * rate
    profit = net_total - acquisition
    target_profit = data.get("target_profit")
    target_roi = data.get("target_roi")
    limits = [net_total - _n("target profit", target_profit)] if target_profit not in (None, "") else []
    if target_roi not in (None, ""):
        limits.append(net_total / (1 + _n("target ROI", target_roi, upper=10_000) / 100))
    allowed = min(limits) if limits else net_total
    max_price = allowed / rate - shipping
    return {
        "items": rows, "copies": copies,
        "asking_price": round(asking, 2), "acquisition": round(acquisition, 2),
        "aggregate_value": round(sum(r["value"] * r["quantity"] for r in rows), 2),
        "adjusted_value": round(gross, 2),
        "net_proceeds": round(net_total, 2),
        "profit": round(profit, 2),
        "roi": round(profit / acquisition * 100, 2) if acquisition > 0 else None,
        "max_price": round(max_price, 2) if max_price > 0 else None,
        "assumptions": {"haircut_pct": haircut * 100, "low_confidence_pct": low_conf * 100,
                        "unsellable_pct": unsellable * 100, "profile": profile.name},
    }
