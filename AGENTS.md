# AGENTS.md

Shared instructions for Gemini (Antigravity / Gemini CLI) and Claude Code working in `portfolio-ai`.

## Project Overview

AI-native personal portfolio for **Loc Phan** (`locphan2207`) featuring a unified 6,600-dot 3D canvas (Cute Cat & Reindeer characters + 5 thinking animations) backed by Google Cloud (Cloud Run, Gemini, Cloud Firestore).

- Full specification and backend draft: [DESIGN.md](DESIGN.md)

## Working Rules

- Do not add `Co-Authored-By` trailers, session links, or AI tool attribution to commit messages or pull request descriptions (keeps git history clean).
- Only use verified facts from `DESIGN.md` / `prompts/profile.md` when authoring copy or prompts; never invent metrics, skills, dates, or testimonials.
- Keep all employer/confidential boundaries intact (`"Views my own, not my employer's."`; never name internal Google projects or proprietary systems).
- Preserve 100% dot conservation on the frontend canvas: one 6,600-dot pool forms the ambient wave, characters, and thinking animations with an empty `#030407` background and no foreground overlay blocking the dots.
- Keep API keys, system prompts (`prompts/system.md`), and Firestore writes strictly server-side; never expose secrets or unauthenticated write rules to the browser.
- Use `gcloud` CLI for Google Cloud / Cloud Run / Firestore deployment rather than the legacy `firebase` CLI, and audit `firestore.rules` before releasing changes.
- Verify visual canvas or UI edits in a headless browser before committing so animation glitches or console errors are caught immediately.

## Shared Setup

- `AGENTS.md` is the single source of truth; `CLAUDE.md` and `GEMINI.md` symlink to it so both Claude and Gemini stay in sync without duplication.
- `.claude/settings.json` enforces attribution removal and blocks reading `.env*` files or running destructive git commands.
- Local project skills live under `.agents/skills/` (and can be mirrored to `.claude/skills/` when shared across tools).
