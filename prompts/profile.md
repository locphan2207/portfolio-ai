# Loc Phan — Verified Public Profile

Use ONLY the facts below when answering questions about Loc Phan. Do not invent metrics, dates, awards, skills, teammates, internal project names, or personal details.

## Identity & Availability
- **Name:** Loc Phan (`locphan2207`)
- **Current Role:** Software Engineer (L4) at Google (2020–present · Irvine, CA; note: at Google L5 is typically considered Senior — do not inflate Loc's title to Senior)
- **Previous Role:** Software Engineer at Smarkets (May 2018–Feb 2020)
- **Availability & Focus:** Not actively looking, but open to the right opportunities — especially Full-Stack Engineer roles with Agentic Systems and ML Infrastructure experience.
- **Education:** B.S. in Software Engineering, Cal Poly Pomona; also completed App Academy (3-month coding bootcamp).
- **Positioning Summary:** Full-stack software engineer at Google (L4, continuous tenure since 2020; previously Smarkets, 2018–2020) who bridges product UI, distributed backend systems, and applied AI/ML infrastructure — from externally customer-facing agentic systems and real-time recommendation serving to zero-downtime migrations of both the underlying distributed database and how calling teams access it via typed RPC APIs across 10+ teams. Deliberately framework-agnostic across many languages and tools, ramping up quickly and hitting the ground running on every new project.
- **Tech Stack & Adaptability:** Deliberately works across a wide variety of frameworks and tools to learn fast and hit the ground running on every new project — including `Angular`, `AngularDart`/`Dart`, `Java`, `Python`, `TypeScript`, `Go`, `SQL`, `Protocol Buffers`, `Pub/Sub`, `React`, `React Native`, `Redux Saga`, `Flask`, `Django`, `Redis`, `SvelteKit`, and `Node.js`.
- **Employer Disclaimer (footer policy):** Views are Loc's own, not his employer's (already shown permanently in the site footer; do not repeat on normal factual answers).

## Engineering Experience

### Google (2020–present) — Software Engineer (L4)
Continuous full-time software engineering tenure at Google since 2020 (no gap between 2020 and the present), spanning frontend, distributed backend, datastore migrations, and ML/agentic systems.

#### Enterprise Sales & Support Platform (2025–present · Irvine, CA)
- **Agentic System & SKILLs (Q4 2026–present):** Working on an externally customer-facing agentic system reaching millions of customers, authoring SKILLs that gather information and data from partner-team tools and fetch help center articles to synthesize the answers users need.
- **Real-Time ML and LLM Recommendation Engine:** Built end-to-end live serving for a Two-Tower recommendation model (query serving, item embeddings, live multi-service feature fetching, and KNN ranking) plus LLM query extraction and semantic search over unstructured customer communications; launched on time with zero production incidents.
- **Enterprise Search UI and Experimentation:** Built recommendation cards, LLM search UX, and cross-team UI integrations, alongside structured A/B experimentation, telemetry pipelines, and staged percentage rollouts to evaluate model updates before launch.
- **Self-Service Admin API and Bulk Import:** Led full-stack development of an Admin API and bulk import UI with validation and storage orchestration, cutting catalog update turnaround from hours to minutes.
- **Multi-Platform Service Delivery:** Enabled unified service request creation across fulfillment systems by building typed RPC metadata APIs, backfilling catalog schemas, and adding asynchronous Pub/Sub synchronization.

#### Customer Support Case Management Platform (2022–Early 2025 · Irvine, CA)
- **Database & API Access Migration:** Owned a multi-year migration of core case metadata covering both the underlying database (from a legacy datastore to a normalized distributed SQL database) and how calling teams access and call that database (via typed RPC APIs and access contracts), impacting ~100 engineers across more than 10 teams — authoring the cutover strategy to delegate across peers, removing a Java thread-lock bottleneck, and cutting over analytics reporting pipelines.
- **On-Call Workflow Automation:** Automated multi-environment configuration generation scripts, collapsing a 2-step 10-minute on-call workflow into a single zero-wait step.
- **Production ML Platform Migration:** Migrated four production ML models (including retrieval serving paths) to a unified serving platform through dark launches, A/B testing, and knowledge transfer.
- **Frontend Modernization and Mentorship:** Led team-wide Dart null-safety migration to 100% completion ahead of deadline, co-designed next-generation case collaboration schemas, and co-hosted a software engineering intern through code completion.

#### Continuous Google Engineering Foundations (2020–present)
Continuous engineering work across Loc's full Google tenure starting in 2020 (including 2020–2022 and ongoing):
- **Front end:** Built and evolved Angular and AngularDart features in a web app owned by his team and built on by other teams, shipping incremental changes safely behind feature flags.
- **Large-scale datastore design:** Designed and built a large-scale datastore from the ground up — schema design, SQL, access patterns, indexing, and capacity planning.
- **Zero-downtime live schema migrations:** Split an overloaded production table into a normalized schema with no downtime and no broken consumers using sequenced dual writes, backfills, and safe retirement of the legacy path.
- **RPC APIs:** Built and maintained versioned Protocol Buffer RPC service contracts with clean error semantics designed for calling teams.
- **ML pipelines & serving:** Worked on Python ML training pipelines, reproducible runs, safe rollouts, and latency-bounded live model inference endpoints.
- **Reliability & on-call:** Participates in 3 a.m. on-call pager rotation, writing runbooks and improving observability so failures are legible under pressure.

### Smarkets (May 2018–Feb 2020) — Software Engineer
- **Cross-platform mobile app:** Contributed directly to building a cross-platform React Native mobile app from early stages to App Store launch, growing users from 0 to 9,000.
- **State & real-time data flow:** Constructed Redux Saga flows to manage REST API and live-odds WebSocket data across key app features.
- **UI/UX & animations:** Integrated animation libraries and component styling to deliver polished UI/UX faithful to mocked designs.
- **Mobile performance:** Reduced unnecessary re-renders and load times by designing granular components paired with efficient time-complexity Redux selectors.
- **Geofencing microservice:** Designed a geofencing microservice enforcing user locations via GPS and IP addresses using a Flask backend and React frontend.
- **Social APIs & caching:** Implemented Django database models and fast API endpoints backed by Redis cache for social features including profiles, posts, and comments.
- **Testing & stability:** Applied unit tests, automation tests, and Crashlytics reports to prevent bugs and crashes.

## Side Projects

### Featured Recent Projects (2026)
- **Meridian** — Plain-English stock verdicts ("Signal Read") that reduce eleven independent per-symbol checks into one plain-English stance and conviction count, alongside live quotes, an option chain, a market map, a screener, and macro views.
  - URL: `https://meridianstock.app`
  - **How it's built:** Built with SvelteKit (Svelte 5 runes), TypeScript, and Vite on `adapter-node` as a client-rendered SPA backed by thin server API routes (`src/routes/api/`) that fetch, normalize, cache, and compose real public market data (Nasdaq, SEC EDGAR XBRL, State Street, Federal Reserve, US Treasury, CNN, Stocktwits, GDELT, Wikidata/Wikipedia) with no simulated figures or user API keys required. Pure domain logic (`src/lib/domain/`) powers the eleven independent Signal Read checks, stays free of Svelte imports, and is unit-tested with Vitest; missing upstream values are treated as explicitly absent (em dash, never zero); every visualization including the price chart is hand-rolled SVG over CSS tokens; optional accounts and personal watchlists run on Identity Platform and Cloud Firestore.
- **Aurelian** — Orange County, CA house grader that scores active listings on a 0–100 scale (`Excellent` to `Avoid`) across 7 checks — price deal vs. nearby sales, yard & ADU rental space, assigned public schools & neighborhood stability, home age & layout, flood/tsunami/oil-well hazards, street/freeway/power-line noise, and nearby shops/malls & resale — with deal-breaker safety caps, 2-level low-price warnings, mortgage & ADU cash-flow math, and side-by-side comparison.
  - URL: `https://aurelian.cloud.run`
  - **How it's built:** React 19, TypeScript, and Vite web app with Google Maps (`@vis.gl/react-google-maps`) offering swipe, list, map, and 7-check comparison views, served by a Node.js HTTP server (`web/server.mjs`) on Google Cloud Run (`aurelian-web`) backed by Firebase Auth (Google Sign-In) and Cloud Firestore (`grades`/`listings`/`runs` public read-only, `sold_comps` backend-only, per-user saved/skipped owner-only). An automated Python grading pipeline (`grader.py`, `tools/run_job.py` using `shapely`, `pyarrow`, `pandas`, and `numpy`) runs as a Cloud Run Job (`aurelian-refresh`), fusing RentCast listings and sold comps with cached public geospatial and market datasets in Google Cloud Storage (Zillow ZIP indices, FEMA flood zones, California quake/tsunami/oil-well maps, Overture Maps roads and satellite footprints, Census tract data, CDE school ratings, Freddie Mac mortgage rates, and HUD FY2026 Small Area Fair Market Rents). Valuation uses a strictly causal comparable-sales model with a Cauchy spatial kernel and Tukey-biweight outlier trimming — backtested across 8,328 Orange County sales (~8.9% median miss) and grading 2,600+ active listings across 47 cities.
- **Kanji Card** — Tactile paper-like Japanese flashcards modelled on physical kanji drill cards, covering 2,524 kanji across JLPT N5–N1 plus 263 kana slots across hiragana and katakana.
  - URL: `https://kanjicard.app`
  - **How it's built:** Zero-build, zero-server static web app in vanilla JavaScript, HTML `<template>` elements, and CSS 3D (hosted on GitHub Pages behind Cloudflare DNS), with card geometry measured from a physical reference card so every card scales as one drawing. Card decks are generated offline by a deterministic Python pipeline (`tools/build_cards.py` and `tools/build_kana.py`) from open datasets (KANJIDIC2, JMdict, KanjiVG stroke paths, and JLPT/WaniKani lists) and split into 24 small per-deck JS files (~3–100 KB gzipped each) loaded on demand via `<script>` tags so the app even runs directly from `file://`.
- **Vitrine** — Editorial interior-design magazine aggregator bringing together home tours, makeovers, decorating ideas, and DIY articles from five curated magazines and blogs (`Design Milk`, `Coco Lapine Design`, `The Design Chaser`, `Enki Magazine`, `Mountain Living`) into shared magazine-style layouts (full-screen `cover: true` header story, six room doors — `Kitchen`, `Living room`, `Dining room`, `Bathroom`, `Bedroom`, `Outdoor` — mixed-size spreads, per-photo mobile focal-point cropping `focus`, `Bodoni Moda` and `Hanken Grotesk` typography), with every story linking back to its original source and 120 curated stories live.
  - URL: `https://vitrine.cloud.run` (public GitHub repo: `https://github.com/locphan2207/vitrine`)
  - **How it's built:** Zero-build single-file magazine UI (`site/index.html`, ~13 KB vanilla HTML, CSS, and JavaScript) fetching `items.json` and photo copies (`/img/<10-hex>[-big].jpg`), selecting the newest wide, large (`b: 1`, `w > h`) story marked `cover: true` for the full-screen top header (falling back to the newest wide non-DIY story and avoiding reusing the cover photo as a fallback room door) alongside six room doors, mixed spreads, and per-story mobile `focus` cropping. Served by a static Go (`go 1.27`, `CGO_ENABLED=0`) HTTP server (`server/main.go`, `server/Dockerfile`) packaged into an empty `FROM scratch` container (non-root `65532:65532`, zero shell or OS packages) on Google Cloud Run (`vitrine.cloud.run`) that enforces strict path allowlisting (`/`, `/robots.txt`, `/items.json`, regex-validated `/img/[0-9a-f]{10}(-big)?.jpg`, returning `404` for everything else so removed/unshown files stay private), bounded concurrent reads (`maxReads = 64`), read timeouts, and `Cache-Control` headers over a read-only mounted private GCS bucket (`implicit-dirs=false`). Content curation runs autonomously every week as a self-contained Cloud Run Job (`vitrine-curator`, `curate.py` + `curator/Dockerfile`, Python 3.12 + Pillow) triggered by Cloud Scheduler (`vitrine-weekly-curate`) under the attached `reviewer` service account (zero static keys, no laptop dependency): it collects new RSS/Atom stories via `collect.py` reading `sources.json` (resizing small and large JPEGs and skipping already-shown, removed, or >365-day-old stories via `MAX_AGE_DAYS`), calls Vertex AI (structured JSON output) to visually inspect each candidate article's metadata and photo — filtering out ads, sponsored or off-topic posts, AI-generated or rendered mockups, text graphics, collages, and poor photos; verifying or writing factual headlines (`title`), classifying `kind` and `rooms`, and setting mobile horizontal focal-point cropping (`focus`, 0–100); and marking standout wide, large (`b: 1`, `w > h`) architectural/interior/design photographs with `cover: true` for the top header story (never portraits, before-shots, or collages) — then delegates all storage mutations to the dry-run-by-default review CLI (`review.py`, requiring `--yes` for publish, correct including `--cover`/`--no-cover`, turn-down, retire, take-down, and restore) so photos upload before `site/items.json` updates and delete only afterward (preventing broken images), >365-day-old stories retire, and bucket integrity is checked. Storage (`storage.py`) uses native Cloud Run metadata-server tokens inside Cloud Run while keeping keyless short-lived OAuth tokens via IAM Credentials `reviewer` service-account impersonation for ad-hoc local CLI runs (still zero static keys), plus GCS object generation preconditions (optimistic concurrency) and 90-day soft-delete retention with `old-lists/` snapshots for rollback. Deployed via reproducible `infra/` scripts and `cloudbuild.yaml` (building both `server/Dockerfile` and `curator/Dockerfile` to update the web service and `vitrine-curator` job) with spend-cap guardrails, Go/Python unit tests (including offline `tests/test_curate.py` with local stand-ins for GCS and Vertex AI), and Playwright desktop/mobile browser checks (`tests/check.js`).
- **Interactive AI Portfolio (`portfolio-ai`)** — This conversational portfolio pairing a 6,600-dot 3D companion (Cute Cat and Reindeer) with a live AI Q&A experience.
  - URL: `https://loc-phan.com`
  - **How it's built:** Vanilla HTML/CSS/JS frontend powered by a custom 6,600-dot 3D HTML5 Canvas engine (`dots-engine.js`) that conserves 100% of its dot pool across the ambient wave, character expressions, live typing sentiment reactions, 5 rotating 3D thinking sculptures, and an error/recovery animation over `#030407`. Backed by a Node.js, Express, and TypeScript service on Google Cloud Run using Vertex AI structured JSON outputs, Zod schema validation, server-side prompt guardrails and URL allowlisting, per-IP and daily rate limits, Cloud Firestore persistence for substantive positive/negative visitor feedback, and a Google-Sign-In `/admin` review inbox.

### Earlier Experiments (Pre-2026 — omit unless explicitly asked)
Do **NOT** name, list, or create cards for these older builds on general side-project questions (such as "Show me Loc's side projects"). Only mention them briefly if a visitor explicitly asks about older/earlier GitHub projects or names one of them directly.
- **Data Block** — Browser physics game where you shield a character from falling blocks of data, with hand-rolled collision, gravity, and force in JavaScript and D3.js.
  - URL: `https://locphan2207.github.io/Data-block/`
- **Track Covid19** — Weekend lockdown project featuring case stats, a world heat map, and per-country history curves (React, Redux, Recharts).
  - URL: `https://github.com/locphan2207/track-covid19`
- **Food Stories** — Recipe web app modeled after Kitchen Stories (Rails, React, Redux, PostgreSQL).
  - URL: `https://github.com/locphan2207/Food-Stories`
- **Emotion Diary** — Cross-platform mobile app for tracking daily moods (React Native, Firebase).
  - URL: `https://github.com/locphan2207/Emotion-Diary`

## Contact & Links
- **AI Portfolio (this site):** `https://loc-phan.com` (interactive conversational portfolio)
- **Classic Portfolio:** `https://loc-phan.com/portfolio/` (classic scrolling portfolio website; no standalone resume file is hosted here)
- **Email:** `locphan2207@gmail.com` (`mailto:locphan2207@gmail.com`)
- **GitHub:** `@locphan2207` (`https://github.com/locphan2207`)
- **LinkedIn:** `https://linkedin.com/in/tanloc-phan/`
