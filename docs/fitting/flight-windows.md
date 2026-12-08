# Flight windows: launch, spin, descent and apex

The driver fit judges a golfer's numbers against four windows:

- **Launch and spin**: scored first. They set the loft and the head and shaft
  order.
- **Descent (landing) angle**: decides only when launch and spin are inside
  their windows. It decides carry vs roll: a flatter landing rolls more, a
  steeper one stops.
- **Apex (max height)**: shown as a check, never scored. Apex depends on
  launch, spin and speed together, so on its own it doesn't say what to change.

Code: `WINDOW`, `launchTarget`, `spinTarget`, `getDescentTargets` and
`apexCheck` in `src/lib/fittingEngine.ts`. The measured-session analysis
(`optimalSpin` / `optimalLaunch` in `src/lib/measuredFit.ts`) uses the same
targets, so learning measures and moves one model.

## The numbers

All four are fit.golf's own lines:

- **Launch target** = 12.6° − 0.08° × (ball speed − 150 mph) + 0.65° × attack
  angle. Window ± 1.5°.
- **Spin target** = 2,600 rpm − 80 rpm × attack angle, held to 1,700–3,400 rpm.
  Window ± 300 rpm.
- **Descent** = 34° + 0.15° × (club speed − 95 mph). Window ± 2°.
- **Apex** = 105 ft × (club speed ÷ 115 mph)^1.65. Range ± 12%.

Ball speed is the measured one when a report has it, otherwise club speed ×
1.45. Without a measured or described attack angle, the typical delivery for
the speed stands in (`assumedAttackAngle`, about −1° to −2°), and the results
page says it was assumed.

At representative speeds (ball speed from club speed × 1.45):

| Club speed | Launch, −3° attack | Launch, level | Launch, +3° attack | Descent | Apex |
|---|---|---|---|---|---|
| 115 mph | 7.8–10.8° | 9.8–12.8° | 11.7–14.7° | 35–39° | 92–118 ft |
| 105 mph | 9–12° | 10.9–13.9° | 12.9–15.9° | 33.5–37.5° | 80–101 ft |
| 95 mph | 10.1–13.1° | 12.1–15.1° | 14–17° | 32–36° | 67–86 ft |
| 85 mph | 11.3–14.3° | 13.2–16.2° | 15.2–18.2° | 30.5–34.5° | 56–71 ft |
| 75 mph | 12.4–15.4° | 14.4–17.4° | 16.4–19.4° | 29–33° | 46–58 ft |
| 65 mph | 13.6–16.6° | 15.6–18.6° | 17.5–20.5° | 27.5–31.5° | 36–46 ft |

| Attack angle | Spin window |
|---|---|
| −5° | 2,700–3,300 rpm |
| −3° | 2,540–3,140 rpm |
| level | 2,300–2,900 rpm |
| +3° | 2,060–2,660 rpm |
| +5° | 1,900–2,500 rpm |

## Where the lines come from

Each line is fitted to publicly available data from several independent
sources, then checked against the others. No single source sets a number.

- **Launch and spin.** Launch-monitor optimisation charts (best launch and
  spin by ball speed and attack angle) agree on the shape: each degree of
  upward attack angle raises the best launch by about 0.5–0.7° and lowers the
  best spin by about 75–100 rpm; faster ball speeds want a little less launch;
  the best spin changes little with ball speed. Our line sits inside the spread
  of those charts, and the men's tour average (about 115 mph, slightly
  downward) falls inside its window.
- **Descent.** Tour averages land at about 36–39°; fitters commonly aim the
  driver at about 35–40°; a robot test at 95 mph found the longest carries
  landing at about 30–36°. Our line runs through that range and gets steeper
  with speed.
- **Apex.** The line runs through the men's and women's tour average max
  heights at their average club speeds.

## How they are used

- **Loft.** Spin, then launch, move the starting loft. Only when they moved it
  less than 0.5° does a descent outside its window move it, by 0.5°: too steep
  → less loft, too flat → more.
- **Shaft.** Spin comes first. When spin is inside its window, a descent
  outside its window sets the flight need: steep → a lower-flight shaft, flat →
  a higher-flight one. The pick's reason names the descent.
- **Ground.** Firm ground moves the descent window 1° shallower, soft ground
  1° steeper. The driver fit asks "Where you usually play" (firm / average /
  soft); the shaft tool reads its "Windy / links / firm" and "Soft / cold"
  answers the same way. When descent is measured, this replaces the
  ground-firmness loft nudge, so firmness never counts twice.
- **Apex.** Flagged only when more than 10% outside the range for the club
  speed. It never changes a score.
- **Learning.** In imported sessions that compare two or more clubs, the best
  session teaches spin, launch and descent offsets per speed band,
  confidence-weighted (`aggregateLearning`). They start at zero.

## Our own calls

These have a well-established direction but no published size:

- **The window widths** (± 1.5°, ± 300 rpm, ± 2°, ± 12%).
- **The 1° ground shift.** The learning loop can correct the descent window
  over time; the ground shift is fixed until there is data for it.
- **The 0.5° descent loft step and the 10% apex margin**, kept small so the
  descent stays a cross-check and the apex flag means clearly high or low.

## Caveats

- Robot testing found descent above about 30° barely predicted carry; roll was
  not measured. Descent here is a cross-check, not a target to chase.
- Indoor launch monitors don't model turf firmness, so imported descent is
  for a "normal" landing.
- Descent and apex are stored in the learning log from imported sessions (the
  Privacy Policy lists them), so the descent offset starts learning from the
  first session that reports them.
