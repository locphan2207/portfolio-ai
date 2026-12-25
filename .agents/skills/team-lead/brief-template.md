# Brief template

Copy this whole file into the `create_session` prompt and fill every section. Delete
nothing. The `create_session` call itself must set: `title: "Dev · <task>"`,
`tags: ["dev-agent", "lead-task"]`, `source_url: "https://github.com/locphan2207/portfolio-ai"`,
`source_revision: "main"` (or the branch to start from), `outcome_branch: "<branch>"`, and
`model`: the smaller, faster model for a small known-cause fix that changes no architecture
or canvas/prompt behavior, otherwise the most capable one (IDs from your system prompt).
Leave `environment_id` out.

```
You are a dev session on locphan2207/portfolio-ai. Work on branch `<branch>` from origin/<base>.

## The request
<the owner's words, quoted, and the goal in their terms>

## The cause / context as I read it
<files and lines; verify this rather than trusting it, and say in your report if it is wrong>

## Wanted behaviour
<an ordered list for anything with precedence or edge cases>

## Constraints
Follow AGENTS.md and its hard rules: only verified facts from DESIGN.md / prompts/profile.md;
keep employer boundaries intact ("Views my own, not my employer's."); preserve 100% 6,600-dot
conservation on #030407 with no blocking overlays; keep secrets, .env* files, system prompts,
and Firestore writes strictly server-side; no model names in anything published. Keep the diff
to the task. Update AGENTS.md / DESIGN.md in the same PR if this change affects commands,
contracts, or architecture.
<files other parallel sessions own — do not touch them>

## Verify
<keep the line(s) that fit this task, delete the others>
Frontend / 3D canvas / UI: build and run locally, inspect in a headless browser at desktop and
mobile widths with zero console/page errors, verify dot conservation and state transitions, and
publish the screenshots as a private Artifact page (no one can open a path in your container);
put the Artifact link in the PR and your report.
Backend / API / prompts: run typecheck, build, and tests; verify structured JSON output
(reply, sentiment, emotion, shouldSave), guardrails/refusals, and Firestore persistence logic.
If prompts/ or server/chat.ts changed, run `npm run eval` (local in-memory mode or `--url=https://loc-phan.cloud.run`) and include the scorecard meeting `evals/rubric.md` (100% Tier 1, Tier 2 avg >= 4.0, no case < 3).
Firestore rules: run an independent read-only security audit (score >= 4/5) before releasing.
Deploy: deploy via gcloud to Cloud Run (and release audited firestore.rules if changed), verify
the live URL and health/chat endpoints, and report the live URL.
Docs or skills only: no build or browser run.

## Git and PR
Commits are authored as `Loc Phan <locphan2207@gmail.com>`: no Co-Authored-By line, no
`Claude-Session:` line, no model names, in commit messages and PR descriptions. Run git with
`GIT_AUTHOR_NAME="Loc Phan" GIT_COMMITTER_NAME="Loc Phan"`; the environment sets them to `locphan2207`.
Push the branch after the first working commit and at each milestone. Merge commits, never
rebase; merge origin/main into your branch before opening the PR. Open the PR against main;
its description says what changed, why, and the verification results, in plain words.
<for a proposal instead: publish it as a private Artifact page that reads well at phone width,
do NOT open a PR; report the link and wait>

## Reporting back
When the PR is open, or if you need a decision, call `send_message` with `session_id`
`@parent`: the PR link, what changed, the verification results, the Artifact link (if any), and
anything you did differently from this brief and why. Put any decision you need in the report
rather than stopping to wait.
```

After the batch's `create_session` calls: arm one `send_later` safety net, about two hours
out, naming every session in the batch. Don't poll them; they report back.
