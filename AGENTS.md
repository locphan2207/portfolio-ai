# portfolio-ai

AI-native personal portfolio for **Loc Phan** (`locphan2207`): a Gemini-style conversational interface set against a unified 6,600-dot 3D canvas (Cute Cat & Reindeer characters + 5 thinking animations), backed by Google Cloud.

## Who it's for, and how to work with them

- Owner: Loc Phan (`locphan2207`, Software Engineer at Google).
- Keep answers short, state assumptions up front, and ask instead of guessing.
- Do the work rather than describe it, and test in a headless browser / test runner before claiming.
- A session running as Team Lead (`/team-lead`) follows `.agents/skills/team-lead/SKILL.md` and re-reads it after any context summary.

## Hard rules

- Only use verified facts from [DESIGN.md](DESIGN.md) / `prompts/profile.md` when authoring copy or prompts; never invent metrics, skills, dates, or testimonials.
- Keep employer boundaries intact (`"Views my own, not my employer's."`; never name internal Google projects, teammates, or proprietary systems).
- Preserve 100% dot conservation on the frontend canvas: one 6,600-dot pool forms the ambient wave, Cute Cat / Reindeer characters, and 5 thinking animations over an empty `#030407` background with no foreground overlay blocking the dots.
- Keep secrets, `.env*` files, system prompts (`prompts/system.md`), and Firestore writes strictly server-side; audit `firestore.rules` before releasing changes.
- No model names in anything published (repo docs, UI, commits, or PR descriptions).
- Commits are authored as `Loc Phan <locphan2207@gmail.com>`, with no `Co-Authored-By` or `Claude-Session` lines in commit messages or PR descriptions.
- **Never deploy to Cloud Run from a feature branch, detached HEAD, dirty working tree, or stale checkout.** Always merge PRs into `main` first, pull `origin/main`, and deploy exclusively via `npm run deploy` (`scripts/deploy.sh`), which enforces clean `main == origin/main`, runs tests/build, ensures `firebase-applet-config.json`, and stamps `git-sha` on the Cloud Run revision.

## Environment notes

- Hosting & backend target: Google Cloud Run, Gemini API / Vertex AI, Cloud Firestore (saving sessions with positive or negative visitor sentiment), and Firebase Auth (Google Sign-In locked to `locphan2207@gmail.com` if `/admin` is enabled).
- Use `gcloud` CLI for Google Cloud / Cloud Run / Firestore operations rather than the legacy `firebase` CLI; deploy production revisions via `npm run deploy` from clean, up-to-date `main`.
- Shared skills live in `.agents/skills/`.
- **Eval-Driven Development (EDD):** Any PR that modifies `prompts/` or `server/chat.ts` must pass `npm run eval` against the 2-tier rubric in [evals/rubric.md](evals/rubric.md) (100% Tier 1 Hard Gates pass, Tier 2 average >= 4.0 / 5 with no case < 3):
  - Local in-memory mode (all 10 cases, zero Firestore writes; requires `GOOGLE_CLOUD_PROJECT` and `GEMINI_MODEL`): `npm run eval`
  - Live deployment mode (skips `savesToFirestore` cases by default to keep production Firestore clean): `npm run eval -- --url=https://loc-phan.cloud.run`

## Reference docs

- [DESIGN.md](DESIGN.md) — locked frontend specification (6,600-dot 3D engine, Cute Cat & Reindeer characters, 5 thinking animations) and Google Cloud backend design.
- [evals/rubric.md](evals/rubric.md) — 2-tier EDD prompt evaluation rubric and release bar (`evals/cases.json`, `npm run eval`).
- [.agents/skills/team-lead/SKILL.md](.agents/skills/team-lead/SKILL.md) — Team Lead workflow for delegating tasks, reviewing PRs, and coordinating parallel sessions.
