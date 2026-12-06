"""User preferences kept in the database: opportunity thresholds, fee profiles, display choices, onboarding.

Everything here is a choice the user makes in Settings; config.py holds the scanner's technical settings.
"""
from __future__ import annotations

import copy
import json
import re

from .db import get_setting, set_setting
from .profit import BUILTIN_PROFILES, FeeProfile, InputError

KEY = "prefs"
TIERS = ("exceptional", "strong", "moderate")
USER_TYPES = ("collector", "casual", "professional", "store", "grading")

DEFAULTS: dict = {
    "fee_profile": "ebay-us",
    "custom_profiles": [],
    # an opportunity reaches a tier when its expected net profit AND its ROI both clear the bar
    "tiers": {"exceptional": {"profit": 30.0, "roi": 40.0},
              "strong": {"profit": 10.0, "roi": 20.0},
              "moderate": {"profit": 2.0, "roi": 5.0}},
    "fair_roi_floor": -10.0,          # down to this ROI a listing is "fair market price"; below it, overpriced
    "scenario_spread": 10.0,          # conservative / optimistic resale = expected -/+ this percent
    "tier_basis": "conservative",     # tiers and scores use the conservative scenario (or "expected")
    "stale_price_days": 3,            # a market price older than this is flagged as stale
    "user_type": None,
    "onboarded": False,
    "onboarding_skipped": [],
    "default_view": "grid",           # grid | table | list
    "density": "comfortable",         # comfortable | compact
    "theme": "dark",                  # dark | light | system
    "default_sort": "score",
    "currency": "USD",
    "notify_cooldown_minutes": 60,    # the same card is not announced again within this time
}
VIEWS = ("grid", "table", "list")
SORTS = ("score", "profit", "roi", "margin", "discount", "newest", "cost", "confidence", "ending")


def load(conn) -> dict:
    out = copy.deepcopy(DEFAULTS)
    try:
        stored = json.loads(get_setting(conn, KEY) or "{}")
    except ValueError:
        stored = {}
    for k, v in stored.items():
        if k in out:
            out[k] = v
    return out


def _number(name: str, v, lo: float, hi: float) -> float:
    try:
        f = float(v)
    except (TypeError, ValueError):
        raise InputError(f"{name} must be a number") from None
    if not lo <= f <= hi:
        raise InputError(f"{name} must be between {lo:g} and {hi:g}")
    return f


def save(conn, patch: dict) -> dict:
    """Merge validated changes and return the new preferences. Raises InputError."""
    cur = load(conn)
    for k, v in patch.items():
        if k == "tiers":
            tiers = copy.deepcopy(cur["tiers"])
            for t in TIERS:
                if t in v:
                    tiers[t] = {"profit": _number(f"{t} profit", v[t].get("profit", tiers[t]["profit"]), -1e6, 1e6),
                                "roi": _number(f"{t} ROI", v[t].get("roi", tiers[t]["roi"]), -100, 10_000)}
            order = [tiers[t] for t in TIERS]
            if not all(a["profit"] >= b["profit"] and a["roi"] >= b["roi"] for a, b in zip(order, order[1:])):
                raise InputError("each tier must ask for at least as much as the one below it")
            cur["tiers"] = tiers
        elif k == "fee_profile":
            if v not in {p.id for p in profiles(conn)}:
                raise InputError("unknown fee profile")
            cur[k] = v
        elif k == "fair_roi_floor":
            cur[k] = _number("fair price floor", v, -100, 0)
        elif k == "scenario_spread":
            cur[k] = _number("scenario spread", v, 0, 90)
        elif k == "tier_basis":
            if v not in ("conservative", "expected"):
                raise InputError("tier basis must be conservative or expected")
            cur[k] = v
        elif k == "stale_price_days":
            cur[k] = int(_number("stale price days", v, 1, 60))
        elif k == "notify_cooldown_minutes":
            cur[k] = int(_number("notification cooldown", v, 0, 10_080))
        elif k == "user_type":
            if v not in USER_TYPES and v is not None:
                raise InputError("unknown user type")
            cur[k] = v
        elif k == "onboarded":
            cur[k] = bool(v)
        elif k == "onboarding_skipped":
            cur[k] = [str(x)[:40] for x in v][:20]
        elif k == "default_view":
            if v not in VIEWS:
                raise InputError("unknown view")
            cur[k] = v
        elif k == "density":
            if v not in ("comfortable", "compact"):
                raise InputError("unknown density")
            cur[k] = v
        elif k == "theme":
            if v not in ("dark", "light", "system"):
                raise InputError("unknown theme")
            cur[k] = v
        elif k == "default_sort":
            if v not in SORTS:
                raise InputError("unknown sort")
            cur[k] = v
        elif k == "currency":
            if v != "USD":
                raise InputError("only USD is supported: every price source is in US dollars")
            cur[k] = v
    set_setting(conn, KEY, json.dumps(cur))
    return cur


# ---- fee profiles ----

def profiles(conn) -> list[FeeProfile]:
    custom = []
    for d in load(conn)["custom_profiles"]:
        try:
            custom.append(FeeProfile.from_dict(d))
        except InputError:
            continue
    return [*BUILTIN_PROFILES, *custom]


def profile(conn, profile_id: str | None = None) -> FeeProfile:
    wanted = profile_id or load(conn)["fee_profile"]
    for p in profiles(conn):
        if p.id == wanted:
            return p
    return BUILTIN_PROFILES[0]


def save_profile(conn, data: dict) -> FeeProfile:
    """Create or replace a custom profile. Built-in profiles cannot be changed (duplicate one instead)."""
    if not data.get("id"):
        base = re.sub(r"[^a-z0-9]+", "-", str(data.get("name", "")).lower()).strip("-") or "profile"
        taken = {p.id for p in profiles(conn)}
        n, pid = 1, base
        while pid in taken:
            n += 1
            pid = f"{base}-{n}"
        data = {**data, "id": pid}
    if data["id"] in {p.id for p in BUILTIN_PROFILES}:
        raise InputError("built-in profiles cannot be edited; duplicate it and edit the copy")
    prof = FeeProfile.from_dict(data)
    cur = load(conn)
    cur["custom_profiles"] = [d for d in cur["custom_profiles"] if d.get("id") != prof.id] + [prof.to_dict()]
    set_setting(conn, KEY, json.dumps(cur))
    return prof


def delete_profile(conn, profile_id: str) -> bool:
    if profile_id in {p.id for p in BUILTIN_PROFILES}:
        raise InputError("built-in profiles cannot be deleted")
    cur = load(conn)
    before = len(cur["custom_profiles"])
    cur["custom_profiles"] = [d for d in cur["custom_profiles"] if d.get("id") != profile_id]
    if cur["fee_profile"] == profile_id:
        cur["fee_profile"] = BUILTIN_PROFILES[0].id
    set_setting(conn, KEY, json.dumps(cur))
    return len(cur["custom_profiles"]) < before
