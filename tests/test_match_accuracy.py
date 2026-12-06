"""Match accuracy: reprint sets, years that contradict a set, and checking a match against eBay's item specifics."""
import pytest

from pokedeals.config import Settings
from pokedeals.db import connect
from pokedeals.matcher import Matcher
from pokedeals.models import Listing
from pokedeals.opportunity import evaluate
from pokedeals import prefs as prefs_mod
from pokedeals.parser import parse_title
from pokedeals.pipeline import evaluate_listing
from pokedeals.profit import EBAY_US
from pokedeals.textnorm import local_key, name_key
from pokedeals.verify import check


@pytest.fixture()
def conn(db_path):
    c = connect(db_path)
    # a Classic Collection reprint set with Pikachu and Charizard, plus release years
    c.execute("INSERT INTO sets (id,name,name_key,official_count,release_date) VALUES ('30th-c','30th Classic Collection',?,0,'2026-09-16')",
              (name_key("30th Classic Collection"),))
    for cid, lid, name in (("30th-c-014", "014", "Pikachu"), ("30th-c-004", "004", "Charizard")):
        c.execute("INSERT INTO cards (id,set_id,local_id,local_key,name,name_key) VALUES (?,?,?,?,?,?)",
                  (cid, "30th-c", lid, local_key(lid), name, name_key(name)))
        c.execute("INSERT INTO card_prices (card_id,variant,market) VALUES (?, 'holofoil', 50)", (cid,))
    c.execute("UPDATE sets SET release_date = '1999-01-09' WHERE id = 'base1'")
    c.commit()
    yield c
    c.close()


def m(conn, title):
    return Matcher(conn).match(parse_title(title))


def test_a_reprint_needs_the_printed_number_of_an_original_print(conn):
    # the real Classic Collection reprint keeps Base Set's number 4/102: matched as the reprint
    reprint = m(conn, "Charizard 4/102 30th Anniversary Classic Collection Holo")
    assert reprint.card is not None and reprint.card.id == "30th-c-004" and "reprint-set" in reprint.flags
    # "30th Anniversary" in a McDonald's promo title is not the Classic Collection: 4/15 is no Pikachu original
    promo = m(conn, "Pikachu 004/015 Holo- Pokemon TCG 2026 McDonald's 30th Anniversary Promos NM")
    assert promo.card is None and "not an original print" in promo.reason


def test_a_year_that_contradicts_the_set_lowers_confidence(conn):
    ok = m(conn, "Charizard 4/102 Base Set Holo 1999")
    assert ok.confidence >= 0.9 and "year-conflict" not in ok.flags
    odd = m(conn, "Charizard 4/102 Base Set Holo 2016 Reprint")
    assert "year-conflict" in odd.flags and odd.confidence <= 0.5


def test_a_listing_with_a_contradicting_year_is_not_a_deal(conn):
    row = evaluate_listing(Listing(id="Y", title="Charizard 4/102 Base Set Holo NM 2021", price=200, shipping=0,
                                   seller_feedback_pct=100, seller_feedback_score=900), Matcher(conn), Settings())
    assert not row.verdict.is_deal


class Card:
    local_id, official_count, set_name, name = "4", 102, "Base Set", "Charizard"


def test_item_specifics_confirm_or_contradict_the_match():
    good = check((("Card Number", "4/102"), ("Set", "Base Set"), ("Card Name", "Charizard"), ("Language", "English")), Card())
    assert good["status"] == "verified"
    worded = check((("Card Number", "004/102"), ("Set", "Pokemon Base Set Unlimited 1999"), ("Language", "English")), Card())
    assert worded["status"] in ("verified", "partial")
    wrong_no = check((("Card Number", "6/102"), ("Set", "Base Set")), Card())
    assert wrong_no["status"] == "conflict"
    wrong_size = check((("Card Number", "4/15"),), Card())
    assert wrong_size["status"] == "conflict"
    graded = check((("Card Number", "4/102"), ("Graded", "Yes")), Card())
    assert graded["status"] == "conflict"
    japanese = check((("Card Number", "4/102"), ("Language", "Japanese")), Card())
    assert japanese["status"] == "conflict"
    assert check((), Card())["status"] == "unchecked"


def test_a_contradiction_sends_the_opportunity_to_review_and_agreement_raises_the_score(matcher):
    def opp(specifics):
        listing = Listing(id="S", title="Charizard 4/102 Base Set Holo NM", price=200.0, shipping=0.0,
                          seller_feedback_pct=99.5, seller_feedback_score=900, specifics=specifics)
        return evaluate(evaluate_listing(listing, matcher, Settings()), Settings(), EBAY_US, dict(prefs_mod.DEFAULTS))
    plain = opp(())
    verified = opp((("Card Number", "4/102"), ("Set", "Base Set"), ("Language", "English")))
    wrong = opp((("Card Number", "4/15"), ("Set", "McDonald's Collection")))
    assert plain["verification"]["status"] == "unchecked" and any(r["code"] == "unverified" for r in plain["risks"])
    assert verified["verification"]["status"] == "verified" and verified["score"] > plain["score"]
    assert wrong["tier"] == "review" and any(r["code"] == "specifics-conflict" for r in wrong["risks"])


def test_a_seller_who_filled_in_nothing_is_recorded_as_such():
    assert check((("_checked", "yes"),), Card())["status"] == "no-details"
