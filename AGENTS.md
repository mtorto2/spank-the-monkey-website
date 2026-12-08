<!-- ai-workflow-core: v1.0.0 -->
# Spank The Monkey Website — Agent Guide

Single source of truth for all coding agents (Codex, Claude Code, Antigravity/Gemini) working in this repository. `CLAUDE.md` and `GEMINI.md` import this file.

## Read First
- Durable project memory & positioning: `CONTEXT.md` (and `README.md`)
- Current session handoff & last verified state: `HANDOFF.md`
- Active backlog & next steps: `TODO.md`
- Design contract: `DESIGN.md`

## Local Commands (Single Source of Truth)
- Check `Makefile` and `tests/` for build/verification targets
- Export upcoming gigs from Apple Calendar `Gigs`: `python3 tools/gig_export.py`
- Diff hygiene check: `git diff --check`

## Project-Specific Guardrails & Exceptions
- Production: `https://spankthemonkeyrocks.com/` (Hostinger FTP mirror in `hostinger-public_html/`, source in `src/`).
- **Credentials:** Hostinger FTP lives strictly in 1Password item `Spank FTP` (jailed to `/public_html`). Never print or commit credentials.
- **Positioning:** Primary frame is `90s & 2000s rock` for festivals, casinos, venues, and private events (Louisiana/Gulf South is home-base context, not the primary genre label).
- **Approval gates:** Never change Hostinger DNS/email/Titan settings, deploy to production, push to GitHub, send booking tests to real inboxes, or publish private Apple Calendar fields (pay, notes, contacts, times) without explicit approval.

## Enabled Skills
- Default: `code-with-restraint`, `unslop` (core rules)
- On demand: `find-issues`, `council`, `show-me`, `standardize-projects`
