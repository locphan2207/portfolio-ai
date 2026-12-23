# portfolio-ai

AI-native interactive 3D dot-matrix portfolio for **Loc Phan**.

## Features

- **6,600-dot 3D canvas** over `#030407` with 100% dot conservation across the ambient wave, two randomly selected dot-matrix companions (**Cute Cat** and **Reindeer**), and 5 rotating 3D thinking sculptures.
- **Google Cloud backend** running on Cloud Run with Vertex AI (`@google/genai` via Cloud Run IAM), server-side prompt guardrails (`prompts/system.md` + `prompts/profile.md`), Cloud Firestore session persistence for positive/negative visitor feedback, and a Google-Sign-In `/admin` inbox.

## Local Development

```bash
bun install
npm run typecheck
npm test
npm run dev
```

Copy `.env.example` to `.env` for local configuration (`GOOGLE_CLOUD_PROJECT`, `GOOGLE_CLOUD_LOCATION`, `GEMINI_MODEL`, `FIRESTORE_DATABASE_ID`, `ADMIN_EMAIL`). Never commit `.env*` files, secrets, or `firebase-applet-config.json`.

To regenerate `firebase-applet-config.json` locally on a fresh clone (for `/admin` Google Sign-In):

```bash
APP_ID=$(gcloud alpha firebase apps list --project="<PROJECT_ID>" --platform=web --limit=1 --format="value(appId)" --quiet)
gcloud alpha firebase apps sdk-config "${APP_ID}" --project="<PROJECT_ID>" --quiet > firebase-applet-config.json
```

## Docs & Agent Setup

- [DESIGN.md](DESIGN.md) — Locked frontend specification (6,600-dot 3D engine, Cute Cat & Reindeer characters, 5 thinking animations) and Google Cloud backend design.
- [AGENTS.md](AGENTS.md) — Shared agent instructions (referenced by [CLAUDE.md](CLAUDE.md) and [GEMINI.md](GEMINI.md)).
- [.claude/skills/team-lead/SKILL.md](.claude/skills/team-lead/SKILL.md) — Team Lead orchestration skill (also symlinked into `.agents/skills/team-lead` for Antigravity / Gemini).
