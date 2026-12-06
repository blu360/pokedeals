"""Check a card match against what the seller filled in on eBay (the item specifics), field by field.

The title match is a best guess from free text. Once the scanner has looked a listing up with eBay, the seller's own
Card Number, Set, Card Name, Language and Graded fields can confirm it or contradict it. A contradiction on the
number, the language or graded status is serious (likely a different card or product); a differently worded set
name is only a warning, because sellers and catalogues name sets differently.
"""
from __future__ import annotations

import re

from .textnorm import local_key, name_key

_NOISE = {"pokemon", "tcg", "the", "card", "cards", "game", "trading", "english", "holo", "promo", "promos", "set",
          "series", "expansion", "sv", "swsh", "sm", "xy", "bw"}


def _words(text: str) -> set[str]:
    return {w for w in name_key(text or "").split() if w not in _NOISE and not re.fullmatch(r"(19|20)\d\d", w)}


def check(specifics, card, card_variant: str | None = None) -> dict:
    """{"status": verified | conflict | partial | unchecked, "checks": [{field, listing, ours, ok, severity}]}"""
    spec = dict(specifics or ())
    if not spec:
        return {"status": "unchecked", "checks": []}
    spec.pop("_checked", None)
    if not spec:                       # eBay was asked, and the seller filled in none of the card details
        return {"status": "no-details", "checks": []}
    checks = []

    def add(field_, listing, ours, ok, severity="high"):
        checks.append({"field": field_, "listing": listing, "ours": ours, "ok": ok, "severity": "none" if ok else severity})

    number = spec.get("Card Number")
    if number:
        first = re.split(r"[\s/]+", number.strip())[0]
        ok = local_key(first) == local_key(card.local_id)
        denom = re.search(r"/\s*([A-Za-z]*\d+)", number)
        if ok and denom and card.official_count and denom.group(1).isdigit():
            ok = int(denom.group(1)) == card.official_count
        add("Card number", number, f"{card.local_id}" + (f"/{card.official_count}" if card.official_count else ""), ok)
    set_name = spec.get("Set")
    if set_name:
        a, b = _words(set_name), _words(card.set_name)
        ok = bool(a and b) and (a <= b or b <= a)
        add("Set", set_name, card.set_name, ok, "medium")
    name = spec.get("Card Name") or spec.get("Character")
    if name:
        a, b = name_key(name), name_key(card.name)
        ok = bool(a) and (a in b or b in a or a.split()[0] == b.split()[0])
        add("Card name", name, card.name, ok, "medium")
    lang = spec.get("Language")
    if lang:
        add("Language", lang, "English", lang.strip().lower() == "english")
    graded = spec.get("Graded") or spec.get("Professional Grader")
    if graded:
        is_graded = graded.strip().lower() not in ("no", "ungraded", "not graded")
        add("Graded", graded, "No (raw card)", not is_graded)
    if not checks:
        return {"status": "unchecked", "checks": []}
    if any(not c["ok"] and c["severity"] == "high" for c in checks):
        status = "conflict"
    elif all(c["ok"] for c in checks) and any(c["field"] == "Card number" for c in checks):
        status = "verified"
    else:
        status = "partial"
    return {"status": status, "checks": checks}
