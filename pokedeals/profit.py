"""Resale profitability: what buying a card and selling it again would leave you with.

    total acquisition cost = purchase price + acquisition shipping + tax + duty + grading + other
    net resale proceeds    = resale price - selling fees - outbound shipping - packaging - insurance - other
    net profit             = net resale proceeds - total acquisition cost
    ROI                    = net profit / total acquisition cost
    margin                 = net profit / resale price

Fees come from a *fee profile* the user can edit. The built-in eBay profile uses eBay's published US rates for
trading cards as of late 2026 (13.25% final value fee up to $7,500 and 2.35% above, $0.30 / $0.40 per order) and
estimated postage; marketplaces change their fees, so every number is editable and shown as an estimate.
"""
from __future__ import annotations

import math
from dataclasses import asdict, dataclass, replace


class InputError(ValueError):
    """A bad calculator input, worded for the user."""


@dataclass(frozen=True)
class ShippingTier:
    upto: float | None          # highest resale price this tier covers; None = no limit
    cost: float
    label: str = ""


@dataclass(frozen=True)
class FeeProfile:
    id: str
    name: str
    selling_fee_pct: float = 0.0          # percent of the sale
    selling_fee_cap: float | None = None  # the percent above applies up to this amount...
    selling_fee_pct_above_cap: float = 0.0  # ...and this one above it
    fixed_fee: float = 0.0                # per order
    fixed_fee_small: float | None = None  # per order at or under small_order_threshold, if different
    small_order_threshold: float = 0.0
    payment_fee_pct: float = 0.0          # when payment processing is charged separately
    payment_fee_fixed: float = 0.0
    promo_fee_pct: float = 0.0            # promoted listings
    shipping_tiers: tuple[ShippingTier, ...] = (ShippingTier(None, 0.0, "No shipping"),)
    packaging: float = 0.0
    insurance_pct: float = 0.0            # percent of the sale
    purchase_tax_pct: float = 0.0         # sales tax you pay when buying
    import_duty_pct: float = 0.0          # applied to purchases from outside your country
    note: str = ""
    builtin: bool = False

    def to_dict(self) -> dict:
        d = asdict(self)
        d["shipping_tiers"] = [asdict(t) for t in self.shipping_tiers]
        return d

    @classmethod
    def from_dict(cls, d: dict) -> "FeeProfile":
        """Build and validate a profile from user input. Raises InputError."""
        known = {f for f in cls.__dataclass_fields__}
        data = {k: v for k, v in d.items() if k in known}
        tiers = data.pop("shipping_tiers", None)
        try:
            prof = cls(**{**data, "id": str(data.get("id", "")).strip(), "name": str(data.get("name", "")).strip()})
            numbers = {k: getattr(prof, k) for k in ("selling_fee_pct", "selling_fee_pct_above_cap", "fixed_fee",
                                                    "small_order_threshold", "payment_fee_pct", "payment_fee_fixed",
                                                    "promo_fee_pct", "packaging", "insurance_pct", "purchase_tax_pct",
                                                    "import_duty_pct")}
            numbers = {k: float(v) for k, v in numbers.items()}
            cap = None if prof.selling_fee_cap in (None, "") else float(prof.selling_fee_cap)
            small = None if prof.fixed_fee_small in (None, "") else float(prof.fixed_fee_small)
        except (TypeError, ValueError):
            raise InputError("every fee must be a number") from None
        if not prof.id or not prof.name:
            raise InputError("a fee profile needs an id and a name")
        for k, v in numbers.items():
            if not math.isfinite(v) or v < 0:
                raise InputError(f"{k.replace('_', ' ')} cannot be negative")
            if k.endswith("_pct") and v >= 100:
                raise InputError(f"{k.replace('_', ' ')} must be under 100%")
        parsed_tiers: list[ShippingTier] = []
        for t in tiers or [{"upto": None, "cost": 0}]:
            try:
                upto = None if t.get("upto") in (None, "") else float(t["upto"])
                cost = float(t.get("cost", 0))
            except (TypeError, ValueError, AttributeError):
                raise InputError("shipping tiers need numbers") from None
            if cost < 0 or (upto is not None and upto <= 0):
                raise InputError("shipping costs and limits must be positive")
            parsed_tiers.append(ShippingTier(upto, cost, str(t.get("label", ""))[:80]))
        parsed_tiers.sort(key=lambda t: math.inf if t.upto is None else t.upto)
        if parsed_tiers[-1].upto is not None:
            parsed_tiers.append(ShippingTier(None, parsed_tiers[-1].cost, parsed_tiers[-1].label))
        return replace(prof, **numbers, selling_fee_cap=cap, fixed_fee_small=small,
                       shipping_tiers=tuple(parsed_tiers), name=prof.name[:60], id=prof.id[:40], builtin=False)


EBAY_US = FeeProfile(
    id="ebay-us", name="eBay US (estimate)",
    selling_fee_pct=13.25, selling_fee_cap=7500.0, selling_fee_pct_above_cap=2.35,
    fixed_fee=0.40, fixed_fee_small=0.30, small_order_threshold=10.0,
    shipping_tiers=(
        ShippingTier(19.99, 0.84, "eBay Standard Envelope (cards under $20)"),
        ShippingTier(250.0, 5.00, "Tracked mailer (estimate)"),
        ShippingTier(750.0, 5.00, "Tracked mailer (estimate; insurance not included)"),
        ShippingTier(None, 8.50, "Tracked with signature confirmation (estimate)"),
    ),
    packaging=0.50,
    note="eBay's published US trading-card fees as of late 2026; postage and packaging are estimates. "
         "Check eBay's current fee page before relying on it.",
    builtin=True,
)
NO_FEES = FeeProfile(
    id="no-fees", name="No selling costs (collector / in person)",
    note="For collectors: profit is simply what the card is worth minus what you pay.", builtin=True,
)
BUILTIN_PROFILES = (EBAY_US, NO_FEES)


def _num(name: str, value, allow_none: bool = False) -> float:
    if value is None or value == "":
        if allow_none:
            return 0.0
        raise InputError(f"{name} is required")
    try:
        v = float(value)
    except (TypeError, ValueError):
        raise InputError(f"{name} must be a number") from None
    if not math.isfinite(v) or v < 0:
        raise InputError(f"{name} cannot be negative")
    return v


def outbound_shipping(resale: float, profile: FeeProfile) -> ShippingTier:
    for tier in profile.shipping_tiers:
        if tier.upto is None or resale <= tier.upto + 1e-9:
            return tier
    return profile.shipping_tiers[-1]


def selling_costs(resale: float, profile: FeeProfile, other: float = 0.0) -> dict:
    """Every cost of selling at `resale`, itemised."""
    capped = resale if profile.selling_fee_cap is None else min(resale, profile.selling_fee_cap)
    above = 0.0 if profile.selling_fee_cap is None else max(resale - profile.selling_fee_cap, 0.0)
    selling = capped * profile.selling_fee_pct / 100 + above * profile.selling_fee_pct_above_cap / 100
    small = profile.fixed_fee_small is not None and resale <= profile.small_order_threshold
    fixed = profile.fixed_fee_small if small else profile.fixed_fee
    payment = resale * profile.payment_fee_pct / 100 + (profile.payment_fee_fixed if resale > 0 else 0.0)
    promo = resale * profile.promo_fee_pct / 100
    tier = outbound_shipping(resale, profile)
    insurance = resale * profile.insurance_pct / 100
    items = {"selling_fee": selling, "fixed_fee": fixed if resale > 0 else 0.0, "payment_fee": payment,
             "promo_fee": promo, "shipping": tier.cost if resale > 0 else 0.0,
             "packaging": profile.packaging if resale > 0 else 0.0, "insurance": insurance, "other": other}
    return {"items": items, "total": sum(items.values()), "shipping_label": tier.label}


def acquisition_costs(price: float, shipping: float, profile: FeeProfile, *, international: bool = False,
                      grading: float = 0.0, other: float = 0.0) -> dict:
    base = price + shipping
    items = {"price": price, "shipping": shipping, "tax": base * profile.purchase_tax_pct / 100,
             "duty": base * profile.import_duty_pct / 100 if international else 0.0,
             "grading": grading, "other": other}
    return {"items": items, "total": sum(items.values())}


def calculate(purchase_price, resale_price, profile: FeeProfile = EBAY_US, *, acquisition_shipping=0.0,
              grading=0.0, other_acquisition=0.0, other_selling=0.0, international: bool = False,
              with_break_even: bool = True) -> dict:
    """The full breakdown for buying at `purchase_price` and reselling at `resale_price`. Raises InputError.
    `with_break_even=False` skips the break-even search (the slow part) when scoring many listings."""
    price = _num("purchase price", purchase_price)
    resale = _num("resale price", resale_price)
    ship = _num("acquisition shipping", acquisition_shipping, True)
    grade = _num("grading cost", grading, True)
    other_a = _num("other acquisition costs", other_acquisition, True)
    other_s = _num("other selling costs", other_selling, True)
    acq = acquisition_costs(price, ship, profile, international=international, grading=grade, other=other_a)
    sell = selling_costs(resale, profile, other_s)
    net = resale - sell["total"]
    profit = net - acq["total"]
    return {
        "acquisition": _round(acq),
        "selling": _round(sell),
        "resale_price": round(resale, 2),
        "net_proceeds": round(net, 2),
        "net_profit": round(profit, 2),
        "roi": round(profit / acq["total"] * 100, 2) if acq["total"] > 0 else None,
        "margin": round(profit / resale * 100, 2) if resale > 0 else None,
        "break_even": break_even_resale(acq["total"], profile, other_s) if with_break_even else None,
        "profile": profile.id,
    }


def _round(d: dict) -> dict:
    out = {k: (round(v, 2) if isinstance(v, float) else v) for k, v in d.items() if k != "items"}
    out["items"] = {k: round(v, 2) for k, v in d["items"].items()}
    return out


def _net(resale: float, profile: FeeProfile, other: float) -> float:
    return resale - selling_costs(resale, profile, other)["total"]


def break_even_resale(acquisition_total: float, profile: FeeProfile = EBAY_US, other_selling: float = 0.0) -> float | None:
    """The lowest resale price (to the cent) that recovers the acquisition cost and every selling cost.

    Postage steps up with price, so net proceeds are not monotonic overall; within a shipping tier they are, so
    each tier is searched on its own, cheapest first. None when no price up to $10M breaks even (fees >= 100%)."""
    if acquisition_total <= 0 and other_selling <= 0:
        return 0.0
    lower = 0.0
    for tier in profile.shipping_tiers:
        upper = tier.upto if tier.upto is not None else 10_000_000.0
        if _net(upper, profile, other_selling) < acquisition_total:
            lower = upper
            continue
        a, b = lower, upper
        for _ in range(80):
            mid = (a + b) / 2
            if _net(mid, profile, other_selling) >= acquisition_total:
                b = mid
            else:
                a = mid
        cents = math.ceil(b * 100 - 1e-7) / 100
        while _net(cents, profile, other_selling) < acquisition_total - 1e-9:
            cents = round(cents + 0.01, 2)
        return round(cents, 2)
    return None


def max_purchase_price(resale_price, profile: FeeProfile = EBAY_US, *, target_profit=None, target_roi=None,
                       acquisition_shipping=0.0, grading=0.0, other_acquisition=0.0, other_selling=0.0,
                       international: bool = False) -> float | None:
    """The most you can pay (before shipping) and still make `target_profit` dollars or `target_roi` percent
    (the stricter of the two when both are given). None when no price works."""
    resale = _num("resale price", resale_price)
    ship = _num("acquisition shipping", acquisition_shipping, True)
    fixed_extra = _num("grading cost", grading, True) + _num("other acquisition costs", other_acquisition, True)
    net = _net(resale, profile, _num("other selling costs", other_selling, True))
    limits = []
    if target_profit not in (None, ""):
        limits.append(net - _num("target profit", target_profit))
    if target_roi not in (None, ""):
        limits.append(net / (1 + _num("target ROI", target_roi) / 100))
    if not limits:
        limits.append(net)                    # break even
    allowed_total = min(limits)
    rate = 1 + profile.purchase_tax_pct / 100 + (profile.import_duty_pct / 100 if international else 0.0)
    price = (allowed_total - fixed_extra) / rate - ship
    return round(math.floor(price * 100) / 100, 2) if price > 0 else None


@dataclass(frozen=True)
class Scenarios:
    conservative: float
    expected: float
    optimistic: float


def scenarios(expected: float, spread_pct: float) -> Scenarios:
    """Resale estimates around an expected price. The spread is an assumption the user sets, not market data."""
    s = max(0.0, min(spread_pct, 90.0)) / 100
    return Scenarios(round(expected * (1 - s), 2), round(expected, 2), round(expected * (1 + s), 2))
