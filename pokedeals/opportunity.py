"""Turn a valued listing into an *opportunity*: estimated resale profit, a tier, a 0-100 score and its risks.

The scorer (scorer.py) answers "how far under its worth is this listing?". This module answers "what would buying
it and reselling it leave me with, and how much should I trust that?":

* Expected resale price: the card's worth in the listing's condition (TCGplayer), capped at the typical eBay asking
  price for the same card when enough eBay listings were seen. Conservative and optimistic scenarios are the
  expected price minus / plus the user's spread (an assumption, not market data).
* Net profit, ROI and margin come from profit.py with the user's fee profile.
* Tier: Exceptional / Strong / Moderate when profit and ROI clear the user's thresholds, Fair market price down to
  a small loss, Overpriced below that. A would-be opportunity whose price or card match cannot be trusted (thin
  sales, suspicious price, held back by a seller or match rule) is Needs review instead.
* Score: an explainable sum of profit, ROI, match confidence, valuation confidence, freshness and known condition,
  minus risk penalties. Missing data earns no points; it is never treated as safe.
"""
from __future__ import annotations

import math
from datetime import datetime, timezone

from .config import Settings
from .pipeline import ScanRow
from .profit import FeeProfile, calculate, max_purchase_price, scenarios
from .verify import check as check_specifics

TIER_ORDER = ("exceptional", "strong", "moderate", "fair", "overpriced", "review")
TIER_LABELS = {"exceptional": "Exceptional opportunity", "strong": "Strong opportunity",
               "moderate": "Moderate opportunity", "fair": "Fair market price", "overpriced": "Overpriced",
               "review": "Needs review"}
PENALTY = {"high": 15, "medium": 6, "low": 2}


def _age_hours(first_seen: str | None, now: datetime) -> float | None:
    if not first_seen:
        return None
    try:
        t = datetime.fromisoformat(first_seen)
    except ValueError:
        return None
    if t.tzinfo is None:
        t = t.replace(tzinfo=timezone.utc)
    return max(0.0, (now - t).total_seconds() / 3600)


def profit_tier(profit: float, roi: float | None, prefs: dict) -> str:
    t = prefs["tiers"]
    r = roi if roi is not None else -math.inf
    for name in ("exceptional", "strong", "moderate"):
        if profit >= t[name]["profit"] and r >= t[name]["roi"]:
            return name
    return "fair" if r >= prefs["fair_roi_floor"] else "overpriced"


def risks(row: ScanRow, settings: Settings, *, shipping: float, international: bool,
          prices_age_days: float | None, stale_days: int, verification: dict | None = None) -> list[dict]:
    """Potential problems worth a look before buying. Worded as risks, never as verdicts."""
    v, d, l = row.verdict, row.verdict.deal, row.listing
    flags = set(d.flags) | set(row.match.flags)
    out: list[dict] = []

    def add(code, severity, label, detail):
        out.append({"code": code, "severity": severity, "label": label, "detail": detail})

    ver = verification or {"status": "unchecked", "checks": []}
    if ver["status"] == "conflict":
        bad = [c for c in ver["checks"] if not c["ok"] and c["severity"] == "high"]
        add("specifics-conflict", "high", "Listing details contradict the match",
            "; ".join(f"{c['field']}: listing says {c['listing']}, matched card is {c['ours']}" for c in bad)
            + ". This is probably a different card or product.")
    elif ver["status"] == "partial":
        odd = [c for c in ver["checks"] if not c["ok"]]
        if odd:
            add("specifics-differ", "medium", "Listing details partly differ",
                "; ".join(f"{c['field']}: listing says {c['listing']}, matched card is {c['ours']}" for c in odd)
                + ". Often just different wording; check the photos.")
    elif ver["status"] == "no-details":
        add("no-details", "medium", "Seller gave no card details",
            "The listing has no card number, set or language filled in, so only the title identifies the card. Compare the photos.")
    elif ver["status"] == "unchecked":
        add("unverified", "low", "Not yet checked against eBay's item details",
            "The match comes from the title alone. Open the listing to compare card number, set and language.")
    if "year-conflict" in flags:
        add("year-conflict", "high", "Year doesn't fit the matched set",
            "The title mentions a year that doesn't match when this set was released: it may be a newer reprint or promo.")
    if v.suspicious:
        add("suspicious", "high", "Potential risk detected",
            "; ".join(v.reasons) or "The price is far below what this card sells for. Manual review recommended.")
    if "name-not-in-title" in flags:
        add("ambiguous-title", "high", "Ambiguous listing title",
            "Matched by card number only: the card's name is not in the title, so it may be a different card.")
    if d.confidence < 0.85:
        add("low-match", "medium", "Uncertain card match",
            f"Match confidence {d.confidence:.0%}. Compare the listing photo with the card before buying.")
    if any(f.startswith("condition-assumed") for f in flags):
        add("condition-unknown", "medium", "Unclear card condition",
            f"The seller does not state a condition, so it is valued as {d.condition} as a placeholder.")
    if d.condition == "DMG":
        add("damaged", "low", "Damaged condition", "The card is described as damaged; resale demand is limited.")
    if d.thin_reason:
        add("thin-market", "medium", "Few recent sales", d.thin_reason + ". The worth may not be what it sells for.")
    elif "condition-price-tcgplayer" not in flags:
        add("estimated-value", "low", "Estimated condition price",
            f"TCGplayer had no sales data for this condition here; the worth is {d.factor:.0%} of the Near Mint price.")
    if "shipping-assumed" in flags:
        add("shipping-assumed", "low", "Shipping cost unknown",
            f"eBay gave no shipping cost; ${settings.assumed_shipping:.2f} is assumed. Add your ZIP under Settings.")
    if shipping > max(10.0, 0.3 * l.price):
        add("high-shipping", "medium", "High shipping cost", f"${shipping:.2f} shipping on a ${l.price:.2f} card.")
    if international:
        add("international", "low", "Ships from outside the US",
            f"Ships from {l.item_country}: slower delivery and possible import costs.")
    if l.seller_feedback_score is not None and l.seller_feedback_score < settings.new_seller_feedback:
        add("new-seller", "medium", "Barely established seller", f"{l.seller_feedback_score} feedback ratings.")
    if "auction-current-bid" in flags:
        add("auction", "medium", "Auction: price will likely rise", "This is the current bid, not the final price.")
    if v.blocked and not v.suspicious:
        add("held-back", "medium", "Held back by a rule", v.why)
    if prices_age_days is not None and prices_age_days > stale_days:
        add("stale-price", "medium", "Stale market price",
            f"The market price is {prices_age_days:.0f} days old; prices refresh daily while the app runs.")
    return out


def score(*, profit: float, roi: float | None, confidence: float, cond_sold: int, thin: bool,
          tcg_condition_price: bool, cohort: int, age_hours: float | None, condition_known: bool,
          risk_list: list[dict], verified: str = "unchecked") -> tuple[int, list[dict]]:
    """0-100 and the parts it is made of (each with its points and the most it could have been)."""
    parts = []

    def part(name, got, most, why):
        parts.append({"factor": name, "points": round(got, 1), "max": most, "detail": why})

    part("Net profit", min(1.0, max(0.0, profit) / 50) * 30, 30, f"${profit:.2f} expected (full marks at $50+)")
    part("ROI", min(1.0, max(0.0, roi or 0) / 60) * 20, 20,
         "unknown" if roi is None else f"{roi:.0f}% (full marks at 60%+)")
    if verified == "verified":
        part("Card match", 15, 15, f"title match {confidence:.0%}, confirmed by eBay's item details")
    elif verified == "conflict":
        part("Card match", 0, 15, "eBay's item details contradict the title match")
    else:
        part("Card match", max(0.0, min(1.0, (confidence - 0.7) / 0.3)) * 12, 15,
             f"title match {confidence:.0%}; not yet confirmed by eBay's item details")
    if tcg_condition_price and not thin:
        val, why = 15, f"TCGplayer sales in this condition ({cond_sold} in 3 months)"
    elif tcg_condition_price:
        val, why = 7, f"only {cond_sold} recent sale(s) in this condition"
    else:
        val, why = 4, "condition price estimated from the Near Mint price"
    if cohort:
        val = min(15, val + 2)
        why += f"; checked against {cohort} other eBay listings"
    part("Valuation", val, 15, why)
    if age_hours is None:
        fresh, why = 0, "listing age unknown"
    else:
        fresh = 10 if age_hours < 1 else 7 if age_hours < 6 else 4 if age_hours < 24 else 1
        why = f"first seen {age_hours:.1f} h ago"
    part("Freshness", fresh, 10, why)
    part("Condition stated", 10 if condition_known else 0, 10,
         "stated by the seller or title" if condition_known else "not stated")
    penalty = sum(PENALTY[r["severity"]] for r in risk_list)
    if penalty:
        part("Risk flags", -penalty, 0, f"{len(risk_list)} flag(s)")
    total = sum(p["points"] for p in parts)
    return int(round(max(0.0, min(100.0, total)))), parts


def evaluate(row: ScanRow, settings: Settings, profile: FeeProfile, prefs: dict, *, first_seen: str | None = None,
             prices_updated: str | None = None, now: datetime | None = None) -> dict | None:
    """The opportunity view of a listing, or None when the listing could not be valued."""
    v, d, l = row.verdict, row.verdict.deal, row.listing
    if d is None:
        return None
    now = now or datetime.now(timezone.utc)
    shipping = l.shipping if l.shipping is not None else settings.assumed_shipping
    international = (l.item_country or "US").upper() != "US"
    capped = d.ebay_typical is not None and d.ebay_typical < d.fair_value
    expected = d.ebay_typical if capped else d.fair_value
    sc = scenarios(expected, prefs["scenario_spread"])
    kw = {"acquisition_shipping": shipping, "international": international, "with_break_even": False}
    calc = calculate(l.price, expected, profile, **kw)
    low = calculate(l.price, sc.conservative, profile, **kw)
    high = calculate(l.price, sc.optimistic, profile, **kw)

    prices_age = None
    if prices_updated:
        try:
            t = datetime.fromisoformat(prices_updated.replace("Z", "+00:00"))
            prices_age = (now - (t if t.tzinfo else t.replace(tzinfo=timezone.utc))).total_seconds() / 86400
        except ValueError:
            pass
    verification = check_specifics(l.specifics, d.match.card)
    risk_list = risks(row, settings, shipping=shipping, international=international,
                      prices_age_days=prices_age, stale_days=prefs["stale_price_days"], verification=verification)
    flags = set(d.flags)
    tcg_cond = "condition-price-tcgplayer" in flags
    age = _age_hours(first_seen, now)
    basis = prefs.get("tier_basis", "conservative")
    rated = low if basis == "conservative" else calc          # what tiers and the score are judged on
    pts, parts = score(profit=rated["net_profit"], roi=rated["roi"], confidence=d.confidence, cond_sold=d.cond_sold,
                       thin=bool(d.thin_reason), tcg_condition_price=tcg_cond, cohort=d.cohort_size, age_hours=age,
                       condition_known=not any(f.startswith("condition-assumed") for f in flags), risk_list=risk_list,
                       verified=verification["status"])

    by_profit = profit_tier(rated["net_profit"], rated["roi"], prefs)
    # only something that would be an opportunity needs a second look; an overpriced listing is just overpriced
    doubtful = v.suspicious or v.category == "uncertain" or v.blocked or any(r["severity"] == "high" for r in risk_list)
    tier = "review" if doubtful and by_profit in ("exceptional", "strong", "moderate") else by_profit

    mod = prefs["tiers"]["moderate"]
    max_buy = {
        "break_even": max_purchase_price(rated["resale_price"], profile, acquisition_shipping=shipping, international=international),
        "target": max_purchase_price(rated["resale_price"], profile, target_profit=mod["profit"], target_roi=mod["roi"],
                                     acquisition_shipping=shipping, international=international),
        "target_label": f"${mod['profit']:g} profit and {mod['roi']:g}% ROI",
    }
    basis_text = (f"TCGplayer's {d.condition} market price from {d.cond_sold} recent sale(s)" if tcg_cond
             else f"{d.factor:.0%} of TCGplayer's Near Mint market price (${d.match.market:.2f}) for {d.condition}")
    why = (f"Costs ${calc['acquisition']['total']:.2f} delivered. Expected resale ${expected:.2f} "
           + (f"(the typical eBay asking price, below TCGplayer's ${d.fair_value:.2f}) " if capped
              else f"({basis_text}) ")
           + f"minus ${calc['selling']['total']:.2f} selling costs ({profile.name}) leaves "
           + f"${calc['net_profit']:+.2f}" + (f", {calc['roi']:.0f}% ROI." if calc["roi"] is not None else "."))
    if basis == "conservative":
        why += (f" Rated on the conservative scenario (resale ${rated['resale_price']:.2f}, profit "
                f"${rated['net_profit']:+.2f}).")
    if tier == "review":
        why += " Needs review: " + "; ".join(r["label"].lower() for r in risk_list if r["severity"] != "low") + "."
    return {
        "tier": tier,
        "tier_label": TIER_LABELS[tier],
        "would_be": by_profit if tier == "review" else None,
        "score": pts,
        "score_parts": parts,
        "expected_resale": round(expected, 2),
        "resale_basis": "ebay-median" if capped else ("tcgplayer-condition" if tcg_cond else "tcgplayer-estimate"),
        "scenarios": {"conservative": {"resale": sc.conservative, "profit": low["net_profit"], "roi": low["roi"]},
                      "expected": {"resale": sc.expected, "profit": calc["net_profit"], "roi": calc["roi"]},
                      "optimistic": {"resale": sc.optimistic, "profit": high["net_profit"], "roi": high["roi"]}},
        "acquisition": calc["acquisition"],
        "selling": calc["selling"],
        "net_proceeds": calc["net_proceeds"],
        "net_profit": calc["net_profit"],
        "roi": calc["roi"],
        "margin": calc["margin"],
        "break_even": calc["break_even"],
        "discount": d.discount,
        "fee_profile": {"id": profile.id, "name": profile.name},
        "rated_on": basis,
        "rated_profit": rated["net_profit"],
        "rated_roi": rated["roi"],
        "max_buy": max_buy,
        "verification": verification,
        "valuation": {"tcgplayer_value": d.fair_value, "near_mint_market": d.match.market, "condition": d.condition,
                      "condition_basis": basis_text, "cond_sold": d.cond_sold, "ebay_typical": d.ebay_typical,
                      "ebay_cohort": d.cohort_size, "prices_updated": prices_updated},
        "match_confidence": d.confidence,
        "risks": risk_list,
        "age_hours": None if age is None else round(age, 2),
        "listing_type": "auction" if "AUCTION" in l.buying_options and "FIXED_PRICE" not in l.buying_options
        else "buy-it-now",
        "marketplace": "eBay",
        "why": why,
    }
