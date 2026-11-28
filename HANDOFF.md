# Handoff — Spank The Monkey Website

Updated: 2026-11-28 | Branch: `main` | Commit: `c3f9105` (2026-09-15)

## Last Known State
- Working tree is clean on `main` (`c3f9105` refreshed handoff after `07ea0ec` added booking inquiry form & fall shows).
- `src/` and `hostinger-public_html/` mirror verified matched for `index.html`, `styles.css`, `gigs-data.js`, `booking/index.html`; live homepage and `/booking/` returned HTTP 200.
- Previous `NEXT_TIME.md` archived to `docs/history/NEXT_TIME-archive-2026-08-31.md`.

## Last Verified
- Nov 28: Standardized agent files (`ai-workflow-core` v1.0.0); no deploy or gig export run.

## Immediate Next Step
1. Refresh upcoming winter/spring shows via `tools/gig_export.py` when ready to update `gigs-data.js` and deploy.

## Gotchas / Do Not Touch Without Approval
- Never deploy over FTP or touch Hostinger DNS/Titan settings without explicit approval.
