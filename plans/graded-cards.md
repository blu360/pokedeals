# Scanning graded cards (PSA, CGC, Beckett): outline

Status: plan only. Today the scanner skips graded slabs on purpose. eBay's `conditionIds:{4000}` filter keeps only ungraded cards (`config.ebay_ungraded_only`), and anything that still gets through is rejected by `parser._GRADED` or by eBay's `graded` flag (`scorer.py`).

Graded deals need three things the raw-card lane doesn't have:

- the exact grader **and grade** of each slab;
- a price for **that card at that grade**;
- protection against fake or mismatched slabs.

Matching comes first, as it does for raw cards. A PSA 9 valued at PSA 10 prices is a bad buy, not an opportunity.

## 1. A separate graded lane in the scanner

- Run a second search lane with `conditionIds:{2750}` (Graded, CCG singles) next to the raw lane. Don't just drop the filter: the two lanes need separate quotas, cursors and status rows on the Scanner page.
- Start with the cards people actually grade. Seed the lane from watchlist cards, then from cards whose raw NM price is at least about $40. A PSA 10 of a $2 card is rarely a resale deal after fees.
- Budget it. The graded lane gets a share of the daily Browse quota (setting `graded_quota_pct`, default 25%) so it can't starve the raw scanner.
- Store a slab on the same `listings` row as a raw card, with new columns: `grader`, `grade`, `grade_label` (e.g. "GEM MT 10", "Pristine 10", "Black Label"), `cert_number`, `grade_source` ("specifics" or "title").

## 2. Reading the grader and grade

Read them in this order of trust:

1. **eBay item specifics.** For graded CCG listings eBay has the aspects `Professional Grader`, `Grade` and `Certification Number`. Add them to `ebay.SPECIFIC_KEYS`; `getItem` already fetches specifics.
2. **The title.** Use this when the specifics are missing:
   - grader: `PSA|BGS|Beckett|CGC|SGC|TAG|ACE`
   - grade: `\b(10|9\.5|9|8\.5|...|1)\b` next to the grader
   - qualifiers: "Gem Mint", "Pristine", "Black Label", "Perfect 10" (CGC)
   - sub-grades (BGS)
3. **If they disagree, send it to review.** A title of "PSA 10" with a `Grade` aspect of 9 gets the risk flag `grade-conflict` and is never rated as an opportunity.

Normalise each grading company's scale, because the same number doesn't mean the same thing:

| Grader | Top grades worth telling apart |
|---|---|
| PSA | 10 (Gem Mint), 9, 8 … plus qualifiers (OC, ST, PD, MK) that cut value sharply |
| BGS / Beckett | Black Label 10, Pristine 10, 9.5 Gem Mint, 9 |
| CGC | Perfect 10, Pristine 10, Gem Mint 10, 9.5, 9 |
| SGC, TAG | lower priority; support once the big three work |

A PSA qualifier, or a missing grade, means the slab is **not valued**. It is skipped with a reason, not guessed.

## 3. Matching the card inside the slab

- Reuse the raw matcher on the title (card number, set size, name, print), with the year-conflict and reprint rules as they are.
- Slab titles copy the grading label, e.g. "2016 POKEMON XY FATES COLLIDE #119 UMBREON EX". They often leave out the set size and use upper-case set codes. Add those label forms to the parser's test corpus before going live.
- **Cert lookup confirms the card.**
  - PSA has a public cert verification API (free account, rate-limited). It returns year, brand, subject, card number, variety and grade. Compare these to our match and the stated grade; agreement makes the slab *verified*.
  - CGC and Beckett have web cert lookups but no supported public API. Show a "Check cert" link that opens their lookup page, and don't scrape it.
  - Cache cert results for good: a cert number never changes grade.

## 4. Valuing a grade

The free data sources (TCGplayer via tcgcsv, eBay asking prices) have **no graded sold prices**. This is the gap a `pricesources.GradedPriceSource` fills (the interface already exists). Candidates:

| Source | What it gives | Cost and terms |
|---|---|---|
| Pokémon Price Tracker API | PSA, BGS and CGC prices by grade, with sales counts | paid plan, about $10/month; your own key |
| PriceCharting API | graded prices for PSA, BGS and CGC 9–10, by card | paid subscription; personal use per their terms |
| eBay graded asking prices (our own data) | median **asking** price per card, grader and grade, from the graded lane itself | free, but asks are not sales |
| eBay Marketplace Insights (sold data) | real sold prices | restricted API, needs approval from eBay |

The plan:

- Valuation = min(graded source price, our eBay graded asking median), the same conservative rule as raw cards.
- Require at least N sales (default 3) in the last 90 days for that exact grader and grade. Otherwise the slab is "not valued".
- Don't interpolate between grades or between grading companies. A PSA 9 is never valued from a PSA 10 price, and a CGC 10 is never valued at PSA 10.
- Record prices in a new `graded_price_history` table (card_id, grader, grade, day, price, sales, source) so cards and portfolio charts can show graded values over time.
- Inventory: today a graded item needs a manual value (`business.estimated_unit_value`). Once a source is set up, use the graded price, with the source named next to it.

## 5. Profit, score and risk

- Profit: reuse `profit.calculate`. Add a **"Graded cards" fee profile**: slabs ship with insured, tracked postage (about $8–15), and eBay's trading-card fee is the same.
- New risk flags, which lower the score or send the slab to review:
  - `cert-unverified`: no cert number, or the lookup failed. Medium.
  - `cert-mismatch`: the cert is for a different card or grade. High: review.
  - `grade-conflict`: the title and the specifics disagree. High: review.
  - `qualifier`: the slab has a PSA OC/ST/PD/MK qualifier. Not valued.
  - `slab-photo`: no photo shows the label. Medium.
  - `thin-graded-market`: under N graded sales. Not valued.
  - `crossover`: the title is about re-grading or crossing over to another company. Excluded.
  - `fake-slab signals`: an overseas seller with few ratings selling a high-value slab far below market, a stock photo, or "replica / custom label" in the title. High.
- Score: add a "cert verified" component in place of "stated condition", which means nothing for slabs.

## 6. User interface

- An **Opportunities** filter: Raw / Graded / Both, plus grader and minimum grade.
- The slab's grade as a badge on the card ("PSA 10", "BGS 9.5").
- In the drawer, a "Is this the right slab?" table: cert lookup result, grader, grade and label text against our match.
- **Market Explorer** card page: a graded prices table (grader × grade) with its source and age, when a source is set up.
- **Grading calculator** (exists): pre-fill the graded values from the source instead of user input, still editable.

## 7. Order of work

1. Parse grader, grade and cert from specifics and titles, with a test corpus of 200+ real slab titles. No scanning yet.
2. Run the graded lane in **observe-only** mode: store slabs and record asking prices, never alert. Measure how many match correctly by sampling them by hand.
3. Add PSA cert verification.
4. Add one paid graded price source behind `pricesources`, off by default.
5. Turn on graded opportunities, with the review tier for anything unverified.
6. Add CGC and Beckett grade scales and their sub-grades.

## Open questions

- Which paid graded source does the user want to pay for (or none, relying on our own asking-price data)?
- Should graded opportunities share alert channels and cooldowns with raw cards, or be configured separately?
- What minimum raw value makes a card worth scanning as graded?
