# Contributing to fit.golf

Thanks for helping improve fit.golf. There are two contribution paths, each under
its own license.

## 1. Code contributions (AGPL-3.0)

All source code is licensed under **AGPL-3.0-or-later**. By submitting a pull
request you agree that your contribution is licensed under the same terms
(inbound = outbound).

We use the **Developer Certificate of Origin (DCO)** — sign off every commit:

```bash
git commit -s -m "your message"
```

The `-s` adds a `Signed-off-by: Your Name <you@example.com>` line certifying you
wrote the code, or otherwise have the right to submit it under AGPL-3.0. See
[`DCO.txt`](DCO.txt).

Before opening a PR:

- `npm run lint` and `npm test` pass.

## 2. Equipment data contributions (CC BY-SA 4.0)

Corrections and additions to the equipment catalogs (`heads.json`, `shafts.json`,
`stockShafts.json`, `clubs.json`, `golfBalls.json` in `src/lib/`) are welcome as
pull requests, with the same DCO sign-off. Say where each number comes from
(for example the manufacturer's spec page). By contributing data you agree it is
published under **CC BY-SA 4.0**. See [`LICENSE-DATA.md`](LICENSE-DATA.md).

## What is NOT accepted

Do **not** submit real people's names, emails, or any personal data — including
in example fittings or test fixtures. Any launch-monitor data used as an example
must be anonymized: equipment and numbers only, never an identity.

## Security

Please report vulnerabilities privately — see [`SECURITY.md`](SECURITY.md) — not
through public issues.
