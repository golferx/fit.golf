# Shaft tool

The standalone shaft tool (`/shafts`) ranks driver shafts from a golfer's
delivery and explains every pick. A comparator (`/shafts/compare`) puts any two
shafts side by side, using the same rules.

- Engine: `src/lib/shaftFitEngine.ts` (the driver fit, `src/lib/driverFit.ts`,
  uses it too)
- Catalog: `src/lib/shaftCatalog.ts`, built from `shafts.json` (aftermarket),
  `stockShafts.json` (stock) and `heads.json` (current-driver context)
- Tests: `src/lib/shaftFitEngine.test.ts`, `src/lib/ties.test.ts`

## Catalog

Each catalog entry is one shaft at one weight; entries that share a `line`
(the same shaft at different weights) form one family, and the engine scores
each (family × weight class) candidate. Stock shafts are listed under their
maker (`madeBy`), not the driver brand that ships them, and a shaft that
several brands ship as stock appears once, with those brands in `stockIn`.

## One engine for both pages

The driver fit scores shafts with this engine and catalog, so the same numbers
get the same shaft answer on both pages:

- **Upgrades:** the driver result's aftermarket shafts are this tool's top
  picks for the same answers (`shaftProfileFromSwing` maps them: "accuracy
  first" → accuracy priority, "launch too low" → higher launch goal). Shafts
  sold only as stock in a head are left out of that list.
- **Stock shafts:** each head's stock shafts are scored with the same rules,
  each as the head's maker lists it.
- **Weight window:** one table, `targetWeightWindow` (`fittingEngine.ts`),
  for the driver fit, the shaft tool and the flex finder.

What the catalogs hold (checked against each maker on 2026-10-16; every entry
cites its `source`):

- **Facts from the maker:** weight, flex options, torque, launch and spin,
  tip stiffness, kick point, counterbalancing, bend profile, MSRP. Where weight
  or torque varies by flex, the stiff-flex value is shown. Anything a maker
  does not publish is left out, never estimated. Makers' own flex codes are
  translated to letters (Project X 5.0 / 5.5 / 6.0 / 6.5 = A / R / S / X;
  ACCRA M3 / M4 / M5 = R / S / X; "SR" is stiff-regular to Graphite Design and
  Mitsubishi but soft-regular to Ping). Codes with no letter equivalent (TPT
  S+ and R1, AutoFlex model codes) stay as published.
- **Status:** `discontinued` = no longer made new. Discontinued shafts stay
  recommendable, tagged "No longer made new · search used".
- **Stock shafts** (`stockShafts.json`) are the no-upcharge stock shafts each
  driver brand lists for each head. Paid upgrades are not stock.
- **Left out:** shafts sold only through fitting centers, not at retail.

The fit fields the engines need are derived by the same rules for every shaft,
never set by hand per shaft:

| Field | Rule |
|---|---|
| `family` | A label for the written rationale, not scored. Weight ≤ 50 g → lightweight-speed; else from the maker's launch: high / mid-high → high-launch-soft; low with low or low-mid spin → low-low-aggressive; low with more spin, or low-mid → low-mid-control; otherwise mid-mid-versatile. |
| Speed range | The maker's published range where there is one; otherwise every speed band whose weight window (`targetWeightWindow`, moderate tempo) holds the shaft's weight. |
| `tempoFit` | Torque ≤ 3.2° and weight ≥ 60 g → moderate + aggressive; torque ≥ 4.5° or weight ≤ 50 g → smooth + moderate; otherwise moderate. |
| `trajectory` (stock) | From launch: low / low-mid → penetrating, mid → mid, mid-high → high-boring, high → towering. |
| `idealFor` / `notFor` | Generated from the launch, spin, weight, counterbalancing, speed range and family above. |

## Inputs

`ShaftFitProfile`: club speed, tempo (smooth / moderate / aggressive), attack
angle (degrees or a description, resolved by the same resolver as the driver
and bag flows), spin (a description or measured rpm), launch and spin goals,
feel preference, distance-vs-accuracy priority, typical shot shape, playing
conditions, descent angle and apex, and optionally the current shaft and
current driver head + loft.

Measured numbers beat the questionnaire: a numeric attack angle resolves as
measured, and a measured backspin is classified against the spin window for
that attack angle (`docs/fitting/flight-windows.md`).

## Scoring

Per candidate:

- **Flex** — the effective flex (speed, adjusted for tempo near a band edge)
  matched by exact code: "Senior" is A, "TX" is never X. Bands by club speed:
  Ladies under 70 mph, Senior 70–84, Regular 85–94, Stiff 95–104, X-Stiff 105+
  (`SHAFT_SPEED_EDGES`, our own edges where most published charts change).
  Flex isn't standardised across makers, so one step either side is allowed
  for fewer points and labelled, the side nearer the golfer's speed offered
  first; anything else is a flex miss.
- **Weight** — a target window on the same bands (40–50, 45–58, 55–65, 60–72,
  65–80 g), shifted +5 g for an aggressive tempo and −5 g for a smooth one.
- **Speed range** and **tempo fit** from the shaft's own data.
- **Torque** — one credit at most: low torque for an aggressive transition or
  an accuracy priority, higher torque for a smooth transition. High torque
  with an aggressive transition loses points.
- **Flight vs needs** — the need comes from spin first (high → lower, low →
  higher), then a launch goal, then a descent outside its window (steep →
  lower, flat → higher), then playing conditions. How the shaft flies is its
  maker's spin rating for a spin need, launch rating for a launch need, both
  for a descent or conditions need; with no rating, its tip stiffness stands
  in. The tip tier comes from the stock data's `tipStiffness` or an explicit
  tip reading in the bend-profile description ("tip FIRM", "stiff tip", a
  butt-to-tip gauge); anything else is unknown. Kick point adds a little for
  launch needs only.
- **Attack angle** acts through the spin window, not as a separate tip bonus.
- **Feel** — counterbalanced builds for a stout feel; soft butt sections for a
  smooth feel.
- **Priority** — accuracy favours the heavier half of the weight window;
  distance the lighter half.

Ties are ordered by a neutral, profile-seeded key (`src/lib/ties.ts`), never
by catalog order, and the results say when picks are tied. The top three picks
are brand-diverse.

## Risk flags

A single set of numbers can't prove a wrong shaft; dispersion across a session
is the real test. So the tool returns risk flags that say "suggests" or "may":

- a two-way miss with an aggressive transition is the classic too-soft /
  over-torqued signature;
- a one-way curve is framed as a path or face (head) matter a shaft won't fix;
- spin that is high or low for the golfer's attack angle says which way the
  picks were ranked;
- a descent outside its window says so; an apex well outside the range for
  the speed is flagged as a check, without changing the ranking;
- windy or firm conditions lower the launch and spin target; soft, cold or
  high-altitude conditions raise it.

## Current head and loft

Optional context that sharpens the shaft pick; full head and loft fitting
lives in the driver fitter, which the tool links to.

- The head's own launch and spin character tempers the pick: a higher-flight
  head lets a lower-flight shaft earn a head-side reason for a lower-flight
  need, and the reverse.
- When an adjustable head's loft and the flight point the same way a sleeve
  fixes cheaply (too high at ≥10.5°, too low at ≤9.5°), the tool names the loft
  sleeve as the first, free lever, and notes that a loft change usually moves
  the face a little.

## Output

Ranked picks with per-pick reasons, shared places for ties, the resolved attack
angle and its source, data asks (what would sharpen the fit), risk flags, head
context, and — when a current shaft is given — how that shaft scores on the
same rules and where it ranks in the field.

## Comparator

`compareShafts(a, b)` returns spec deltas (weight, torque, tip tier) and what
the specs tend to mean for switching from A to B, in the fit's terms:
tendencies, not measurements. Makers measure torque differently, so a small
torque gap across brands is called out as meaning little.
