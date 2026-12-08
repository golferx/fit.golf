# fit.golf

Free driver, shaft and top-of-bag fitting from your launch-monitor numbers, at [fit.golf](https://fit.golf). This is the code that runs the site. Every rule that ranks a club is here, so you can check how a fit was made, run your own copy, or send a fix.

Ranking is agnostic to brand, price and influence. The site is free, needs no account, and is paid for by affiliate links. A purchase never changes what is recommended or in what order.

## License & data charter

fit.golf is **open**: the code and the equipment data are public; the anonymized learning data is private by design.

| Part | License / status |
|------|------------------|
| **Source code** | [AGPL-3.0-or-later](LICENSE) — run a modified version as a service, publish your changes. |
| **Equipment data** (the catalogs in `src/lib/`: `heads.json`, `shafts.json`, `stockShafts.json`, `clubs.json`, `golfBalls.json`) | [CC BY-SA 4.0](LICENSE-DATA.md) — free to use/adapt/share commercially, with attribution, share-alike. Product photos are not included. |
| **Measured shaft-performance data** (`data/shaft-performance/`) | [CC BY-SA 4.0](LICENSE-DATA.md), same terms. Anonymized; not used for recommendations. |
| **Anonymized learning corpus** (launch-monitor observations) | **Private, proprietary asset of GolferX, Inc.** Not in this repo. Stored with no identifier and never shared in a way that identifies an individual; the anonymization method is in this open code so you can verify it. |

Copyright © 2026 GolferX, Inc. The names "fit.golf" and "GolferX" are trademarks, not covered by the code license — see [TRADEMARKS.md](TRADEMARKS.md). Contributions welcome under [CONTRIBUTING.md](CONTRIBUTING.md) (DCO sign-off for code); report security issues via [SECURITY.md](SECURITY.md).

## How it works

Your numbers set a launch, spin and descent window. Every driver and shaft is scored against it, and ties are shown as ties. **[fit.golf/method](https://fit.golf/method)** walks through each step with the code. The code lives here:

- **`src/lib/fittingEngine.ts`** — how driver heads and lofts are scored
- **`src/lib/shaftFitEngine.ts`** — how shafts are matched to a swing (one engine for the driver fit and the shaft tool)
- **`src/lib/driverFit.ts`** — puts the driver fit together: heads, loft, shafts and balls
- **`src/lib/bagFitter.ts`, `bagGapping.ts`** — top-of-bag selection and gap math
- **`src/lib/clubModels.ts`, `measuredFit.ts`** — per-club-class models + launch-monitor-driven fit
- **`src/lib/fittingObservations.ts`** — the learning loop: how fittings are **anonymized** and pooled to improve future picks
- **`src/lib/rationalePrompt.ts`** — the prompt that turns the engine's output into plain-English rationale

## Project structure

```
src/
├── middleware.ts                           # region notice (HTTP 451) where fit.golf isn't offered
├── app/
│   ├── page.tsx, layout.tsx, globals.css   # fitting tool (driver / bag / shaft flows)
│   ├── method/                             # how a fit is made, with the code for each step
│   ├── about/, shafts/                     # about + shaft tool and comparator
│   ├── privacy/, terms/, trademarks/       # legal
│   ├── guides/, feedback/                  # built but switched off (src/lib/features.ts)
│   ├── fitting-insights/                   # owner-only view of the learning data
│   └── api/                                # server routes: fitting, shaft/bag fit,
│                                           #   launch-monitor import, sharing, crons
├── components/                             # UI (Hero, Nav, intake, results, cards, …)
├── styles/                                 # page and component styles
└── lib/
    ├── fittingEngine.ts, driverFit.ts, shaftFitEngine.ts, bagFitter.ts, clubModels.ts, measuredFit.ts
    ├── fittingObservations.ts              # learning + anonymization
    ├── rationalePrompt.ts, affiliateLinks.ts, types.ts
    └── heads.json, shafts.json, stockShafts.json, clubs.json, golfBalls.json
                                            # equipment catalogs (CC BY-SA 4.0)
data/shaft-performance/                     # measured shaft-performance data (CC BY-SA 4.0)
docs/fitting/                               # flight windows, shaft tool
scripts/                                    # git hooks, demo, learning-backup decrypt,
                                            #   shaft-performance build
```

## Tech stack

- **Next.js 14** (App Router) + **TypeScript**
- **Anthropic Claude** — PDF extraction + AI rationale (server-side only)
- **Vercel** hosting; **Upstash Redis (Vercel KV)** for sessions and the learning log
- **PostHog** + Vercel Analytics (cookieless)

## Getting started

```bash
npm install
cp .env.example .env.local   # then fill in the values you need
npm run dev                  # http://localhost:3000
```

At minimum set `ANTHROPIC_API_KEY` (get one at [console.anthropic.com](https://console.anthropic.com)); `.env.example` lists everything else (KV, analytics, affiliate, email). Features whose env is unset degrade gracefully.

```bash
npm run lint        # ESLint
npm run typecheck   # tsc --noEmit
npm test            # runs every *.test.ts via tsx
npm run build       # production build
```

## Contributing

See **[CONTRIBUTING.md](CONTRIBUTING.md)**:

- **Code** (AGPL-3.0) — pull requests with **DCO sign-off** (`git commit -s`).
- **Equipment data** (CC BY-SA 4.0) — corrections to the catalogs in `src/lib/` are welcome as pull requests; say where each number comes from.

Report security issues privately via **[SECURITY.md](SECURITY.md)**.

## Deployment

```bash
npm run build && npm start   # self-hosted
# or deploy to Vercel; set the environment variables from .env.example
```
