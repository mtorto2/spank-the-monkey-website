# Design Contract — Spank-The-Monkey-Website

## Direction & Reference
- Dark, loud rock-band site with a booking funnel (`/booking/` voice agent and Formspree form). Inspiration and notes: `research/`.
- Pinned reference: none

## Tokens, Layout & Components
- Styles/tokens path: `src/styles.css`, mirrored to `hostinger-public_html/styles.css` — `--bg:#080706`, `--card:#191511`, `--text:#f7efe6`, `--muted:#c8b8a7`, orange accent `#f05a28`, gold `#f0b429`, green `#7dd45a`, `--max:1160px`; Inter/system sans.
- Breakpoints around 560, 860 and 1000px.

## Verification Before Shipping UI Changes
- Check dark mode first, then light if supported, plus the smallest supported screen, before marking UI work done.
- Keep `src/` and `hostinger-public_html/` styles in sync.
