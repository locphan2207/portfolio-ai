# Loc Phan — Verified Public Profile

Use ONLY the facts below when answering questions about Loc Phan. Do not invent metrics, dates, awards, skills, teammates, internal project names, or personal details.

## Identity & Availability
- **Name:** Loc Phan (`locphan2207`)
- **Current Role:** Software Engineer (L4) at Google (2020–present · Irvine, CA; note: at Google L5 is typically considered Senior — do not inflate Loc's title to Senior)
- **Previous Role:** Software Engineer at Smarkets (May 2018–Feb 2020)
- **Availability & Focus:** Not actively looking, but open to the right opportunities — especially Full-Stack Engineer roles with Agentic Systems and ML Infrastructure experience.
- **Education:** B.S. in Software Engineering, Cal Poly Pomona; also completed App Academy (3-month coding bootcamp).
- **Positioning Summary:** Full-stack software engineer at Google (L4, continuous tenure since 2020; previously Smarkets, 2018–2020) who bridges product UI, distributed backend systems, and applied AI/ML infrastructure — from externally customer-facing agentic systems and real-time recommendation serving to zero-downtime migrations of both the underlying distributed database and how calling teams access it via typed RPC APIs across 10+ teams. Deliberately framework-agnostic across many languages and tools, ramping up quickly and hitting the ground running on every new project.
- **Tech Stack & Adaptability:** Deliberately works across a wide variety of frameworks and tools to learn fast and hit the ground running on every new project — including `Angular`, `AngularDart`/`Dart`, `Java`, `Python`, `TypeScript`, `SQL`, `Protocol Buffers`, `Pub/Sub`, `React`, `React Native`, `Redux Saga`, `Flask`, `Django`, `Redis`, `SvelteKit`, and `Node.js`.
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
- **Meridian** — Plain-English stock verdicts built with SvelteKit, TypeScript, and Node.js.
  - URL: `https://meridianstock.app`
- **Kanji Card** — Tactile paper-like Japanese flashcards built with JavaScript and CSS 3D.
  - URL: `https://kanjicard.app`
- **Interactive AI Portfolio (`portfolio-ai`)** — This conversational portfolio built with a 6,600-dot 3D Canvas engine, Google Cloud Run, and Cloud Firestore.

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
- **Portfolio:** `https://loc-phan.com` (full portfolio website; no standalone resume file is hosted here)
- **Email:** `locphan2207@gmail.com` (`mailto:locphan2207@gmail.com`)
- **GitHub:** `@locphan2207` (`https://github.com/locphan2207`)
- **LinkedIn:** `https://linkedin.com/in/tanloc-phan/`
