# Security Policy

## Reporting a vulnerability

Please report security issues privately to **info@golferx.io** with `SECURITY`
in the subject line. Do **not** open a public issue for a vulnerability.

Include a description, steps to reproduce, and the impact. We'll acknowledge
within a few business days and keep you updated on the fix.

## Scope

- Do **not** test against the live site (fit.golf) in ways that affect
  other users or their data. Run a local instance for testing.
- Never include real personal data in a report or a reproduction.

## Secrets

All secrets live in environment variables, never in the repository. If you
believe a secret was committed, report it privately rather than filing a public
issue.
