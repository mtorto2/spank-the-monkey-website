# Project Context — Spank The Monkey Website

## What This Project Is
- Repo-controlled static website & booking funnel for `https://spankthemonkeyrocks.com` (Matt plays bass; booking CTA `Booking@SpankTheMonkeyRocks.com` + `/booking/` voice-agent & Formspree inquiry form).

## Architecture & Key Paths
- `src/` — canonical source (`index.html`, `styles.css`, `gigs-data.js`, `booking/index.html`).
- `hostinger-public_html/` — Hostinger FTP upload mirror (must stay in sync with `src/`).
- `tools/gig_export.py` — exports upcoming public shows from Apple Calendar `Gigs`.
- `archive/current-site/`, `research/`, `tests/`, `Makefile`.
- Previous `NEXT_TIME.md` archived to `docs/history/NEXT_TIME-archive-2026-08-31.md`.

## Constraints & Out of Scope
- Keep private Apple Calendar details (pay, contacts, private notes) strictly out of `gigs-data.js`.
- Formspree endpoint in `/booking/index.html` is intentionally public HTML, not a secret.
