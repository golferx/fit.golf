# Shaft performance and swing profiles

Measured launch-monitor data from real fittings: how each shaft performed for
each golfer, and each golfer's swing profile. It is published so anyone can
check it, use it and add to it.

**Not used for recommendations.** Nothing on fit.golf reads these files. There
isn't enough data yet to change what the engine recommends. The thresholds it
has to reach first are under "When this data may inform recommendations", and
switching anything on will be a separate, documented change.

## Files

| File | What it holds |
|---|---|
| `strokes.csv` | Every shot, kept or removed, with the reason. Shot ID, golfer ID, club type, normalized setup, then every number TrackMan reported for the shot. |
| `trajectories.jsonl` | One line per shot (joined on `shot`): the tee position and the ball's flight path as x, y, z points in metres, in TrackMan's coordinates. Indoors the flight path is TrackMan's model. |
| `setups.json` | One entry per golfer × setup (head + loft + shaft): shots, kept, removal reasons, and the mean and SD of each measurement over kept shots. `enoughShots` is true at 3 or more kept. |
| `golfers.json` | One swing profile per golfer from kept driver shots: club speed and its SD, speed band (the same bands as the engine), attack angle, dynamic loft, spin loft, club path, face angle, face-to-path, swing plane and direction, D-plane tilt, dynamic lie, swing radius, low point, median strike location, and shape tendency. |
| `shafts.json` | One entry per shaft: every golfer × setup that used it, with that golfer's speed, band, attack angle and face-to-path next to the result. |
| `sources.json` | One entry per report: date, conditions (altitude, temperature, ball), counts, removals by reason, and a hash of the report ID for de-duplication. |
| `normalization.json` | How session tags map to names. |

`scripts/shaft-performance/build.py` rebuilds every file from raw TrackMan report
exports.

## Units

Club and ball speed in mph; carry, total, side and curve in yards; apex and
swing radius in feet; angles in degrees; spin in rpm; low point distance, height
and side in inches (distance negative is before the ball); strike location in
mm from face centre (TrackMan's sign convention, height positive above centre);
hang time in seconds.

These columns are TrackMan's own values, as reported:

- `totalNormYd`: TrackMan's normalized total.
- `smashIndex`, `spinIndex`: TrackMan's indexes, unitless.
- `ballSpeedDiffMph`, `spinRateDiffRpm`: TrackMan's optimizer differences.
- `lastDataS`: seconds after impact of TrackMan's last data update for the shot.

TrackMan sets two flags on some shots: `flagOutsideTeeArea` (the ball sat
outside the area TrackMan uses for club data, so club numbers are less
reliable) and `flagVideoIssues`. Flagged shots are kept. Golfer swing profiles
leave out the club numbers (speed, delivery, strike, smash) of shots outside the
tee area; their ball numbers still count.

Every number in the report is included. The only things left out are listed
under Anonymization.

## Anonymization

- Golfers are numbered within each report: `R1-G1`, `R1-G2`, `R1-G3`… in an
  order unrelated to their names. No list of names is kept, so nobody, fit.golf
  included, can trace an ID back to a person. The same golfer in two reports
  gets two unrelated IDs.
- Not included: names, the launch-monitor account holder's details, location,
  device and TrackMan IDs, shot times (only the date is kept), and report links.

## Naming

- Heads: brand, model and loft, e.g. `TaylorMade Qi10 LS 10.5°`. An adjustable
  head shows its stamped loft and setting, e.g. `Kirkland Signature Adjustable
  Driver 10.5° set to 9.5°`.
- Shafts: brand, model, weight class and flex, e.g. `Project X HZRDUS Black Gen 5
  70g 6.5 (X)`. Project X numeric flexes are kept and translated (5.5 R, 6.0 S,
  6.5 X, 7.0 TX). `(stock)` marks a head's stock shaft where the session didn't
  name the shaft. Where fit.golf's catalog has the exact weight, `catalogId`
  links it.

## Outlier rules

Applied in order. Every removed shot stays in `strokes.csv` with `reason` and
`reasonDetail`.

1. `no-golfer-tag`: the session names no golfer.
2. `excluded-no-specs`: the club's specs aren't known well enough to use.
3. `incomplete-tags`: a session tagged with the template (below) is missing
   `g:`, `h:`, `l:` or `s:`, or names equipment that isn't in
   `normalization.json` yet. It is set aside for review, never guessed.
4. `no-club-data`: no club speed or ball speed (a partial read).
5. `topped`: a driver or wood launched under 3°.
6. `off-golfer-speed`: club speed more than 8% from that golfer's median for that
   club. This catches someone else hitting in a tagged session, or a swing that
   wasn't full.
7. `mishit`: smash factor more than 0.07 below that golfer's median for that
   club.
8. `stat-outlier`: within a golfer × setup of 4+ shots, ball speed, launch or spin
   more than 3.5 robust SDs from the median, with minimum spreads of 2.5 mph,
   1.5° and 400 rpm so a normal spread isn't flagged.

`carryExcluded` keeps a shot but leaves its carry and total out of the averages
when carry is under 80% of the setup's median while ball speed (within 3%) and
launch (within 2.5°) are normal. That pattern points to a flight-tracking problem,
not the swing. Shape and dispersion never remove a shot: they are results.

## What's here so far

**R1, 2026-11-05.** One TrackMan report from an indoor session: 25 sessions, 3
golfers, 129 shots, 95 kept. Removed: 10 mishits, 9 with unknown specs, 8 with
no golfer tag, 4 partial reads and 3 topped. 2 shots were kept with carry
excluded.

Corrections from the person who ran the session:

- R1-G3 and R1-G2 both hit the Kirkland Signature session. Each shot goes to whichever
  of them has the nearer driver club speed.
- The HZRDUS Smoke Black sessions without a weight tag are the 60 g.
- The TaylorMade SIM and M2 sessions are left out because their specs aren't
  known.

| Golfer | Driver club speed | Band | Attack | Face-to-path | Kept driver shots |
|---|---|---|---|---|---|
| R1-G1 | 95.5 mph | 90–99 | +4.2° | +2.0° | 28 |
| R1-G2 | 100.7 mph | 100–109 | +4.8° | −0.8° | 31 |
| R1-G3 | 116.9 mph | 110+ | +3.2° | +0.6° | 33 |

All three hit the same TaylorMade Qi10 LS heads (9° and 10.5°) with HZRDUS Black
Gen 5 70, HZRDUS Black Gen 4 60 and HZRDUS Smoke Black, all 6.5 (X). That is one
shaft comparison across three speed bands.

## Caveats

- Small samples: 1 to 7 kept shots per setup. Read the means as a direction,
  not a result.
- Head and loft change between some setups. Compare shafts within the same head
  and loft.
- Indoor session: carry, total, apex, descent and the flight path are TrackMan's
  model of the flight from the launch data. Very low spin (around 1,500–1,700
  rpm) produces short modelled carries.
- One Qi10 LS session is tagged `9-10.5`. It is kept as tagged, with the loft
  field blank.

## Tagging sessions

Whoever runs a launch-monitor session tags each session so it can be read
without questions. Every tag starts with a letter and a colon, so a number is
never mistaken for a flex or a loft:

| Tag | Meaning | Example |
|---|---|---|
| `g:` | Golfer: the same handle for every session in a report. It becomes a number (R1-G1, R1-G2…) and is never published or kept. | `g:nickb` |
| `h:` | Head: brand and model | `h:taylormade qi10 ls` |
| `l:` | Loft stamped on the head | `l:9` |
| `a:` | Loft the hosel is set to, only if adjusted | `a:10.5` |
| `s:` | Shaft: brand and model, or `s:stock` | `s:hzrdus smoke black` |
| `w:` | Shaft weight class in grams | `w:60` |
| `f:` | Flex as printed on the shaft | `f:6.5` |
| `x:` | Optional head setting | `x:rear-weight` |

One session, fully tagged:
`g:nickb` `h:taylormade qi10 ls` `l:9` `a:10.5` `s:hzrdus smoke black` `w:60` `f:6.5`

- **One session per setup.** A new golfer, head, loft setting or shaft starts
  a new session.
- **One golfer per session.** Two people sharing a club use two sessions.
- **`g:`, `h:`, `l:` and `s:` every time.** A session missing one, or naming
  equipment the build doesn't know, is set aside (`incomplete-tags`) and listed
  when the build runs. Add the equipment to `normalization.json` and rebuild.

`h:` and `s:` accept a `normalization.json` key, its brand and model, or a
shaft line from fit.golf's catalog. Plain tags from earlier sessions still
work through the vocabulary in `normalization.json`.

## When this data may inform recommendations

The unit of evidence is one golfer hitting the same head at the same loft
with different shafts. Nothing below is on; each step switches on only when
its threshold is met, through a visible change with the thresholds in code and
tests, and with the Terms and the method page updated.

| Use | Threshold | Status |
|---|---|---|
| Show measured results next to a pick, without changing the ranking | Owner decision, not a count | Waiting |
| Correct a shaft's catalog launch and spin character, through the same rules every shaft follows | At least 5 golfers' comparisons agree in direction (about 4 in 5), across at least 2 speed bands | Not met |
| A per-shaft nudge within a speed band, capped like the driver crowd nudge (±6 points) | At least 5 golfers per shaft in that band, and every competing shaft in the band measured to the same level | Not met |

R1 holds 3 golfers' comparisons of three shafts on one head, one golfer per
speed band.

Golfers are counted per report, since IDs don't carry across reports. Someone
who appears in two reports counts twice, so a count near a threshold is read
with that in mind before anything is switched on.

## Adding data

Pass every raw report each time; the build runs from scratch, and `R1`, `R2`…
follow the order given:

    python3 scripts/shaft-performance/build.py report1.json report2.json

Raw reports contain names and locations: never commit them. New equipment tags
go in `normalization.json`.

## License

CC BY-SA 4.0, like fit.golf's equipment catalogs. See `LICENSE-DATA.md` in the
repository root.
