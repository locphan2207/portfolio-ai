# portfolio-ai

AI-native interactive 3D dot-matrix portfolio for **Loc Phan**.

## Features

- **6,600-dot 3D canvas** over `#030407` with 100% dot conservation across the ambient wave, two dot-matrix companions (**Cute Cat** and **Reindeer**), 5 rotating 3D thinking sculptures, and an expressive error/recovery animation with one-click retry.
- **Google Cloud backend** running on Cloud Run with Vertex AI (`@google/genai` via Cloud Run IAM), server-side prompt guardrails (`prompts/system.md` + `prompts/profile.md`), Cloud Firestore session persistence for positive/negative visitor feedback, and a Google-Sign-In `/admin` inbox.

## URL Parameters

Share deep links to a specific companion or starter question using URL query parameters:

| Param | Values | Behavior |
| --- | --- | --- |
| `char` | `cat` or `reindeer` (case-insensitive) | Selects the initial 6,600-dot companion. Invalid or omitted values fall back to random selection. |
| `q` | Plain-text prompt (max 500 chars) | Sanitizes and auto-submits an initial question on load using the same plain-text rules and length cap as manual input. |

Example: `https://loc-phan.com/?char=reindeer&q=Show+me+Loc%27s+side+projects.` (also served at `https://loc-phan.cloud.run`)

Clicking **New chat** strips `?q=` via `history.replaceState` (while preserving a valid `?char=` preference) so refreshing the page does not re-submit the previous prompt.

## Local Development

```bash
bun install
npm run typecheck
npm test
npm run dev
```

Copy `.env.example` to `.env` for local configuration (`GOOGLE_CLOUD_PROJECT`, `GOOGLE_CLOUD_LOCATION`, `GEMINI_MODEL`, `FIRESTORE_DATABASE_ID`, `ADMIN_EMAIL`, and `SESSION_HMAC_SECRET` — optional locally, required on Cloud Run). Never commit `.env*` files, secrets, or `firebase-applet-config.json`.

To regenerate `firebase-applet-config.json` locally on a fresh clone (for `/admin` Google Sign-In):

```bash
APP_ID=$(gcloud alpha firebase apps list --project="<PROJECT_ID>" --platform=web --limit=1 --format="value(appId)" --quiet)
gcloud alpha firebase apps sdk-config "${APP_ID}" --project="<PROJECT_ID>" --quiet > firebase-applet-config.json
```

## Deployment

Always merge PRs into `main` first, pull `origin/main`, and deploy via `npm run deploy` (`scripts/deploy.sh`). The script refuses to deploy from feature branches, dirty working trees, or checkouts out of sync with `origin/main`, runs `npm test` and `npm run build`, ensures `firebase-applet-config.json` is valid, and stamps `git-sha=<short-sha>` onto the Cloud Run revision. Pass `--dry-run` (`npm run deploy -- --dry-run`) to validate guards without deploying.

## Docs & Agent Setup

- [DESIGN.md](DESIGN.md) — Locked frontend specification (6,600-dot 3D engine, Cute Cat & Reindeer characters, 5 thinking animations) and Google Cloud backend design.
- [AGENTS.md](AGENTS.md) — Shared agent instructions (referenced by [CLAUDE.md](CLAUDE.md) and [GEMINI.md](GEMINI.md)).
- [.agents/skills/team-lead/SKILL.md](.agents/skills/team-lead/SKILL.md) — Team Lead orchestration skill.
