#!/usr/bin/env bash
set -euo pipefail

# Guarded Cloud Run deployment script for portfolio-ai.
# Prevents stale/out-of-order deploys by enforcing:
#   1. Checked-out branch is `main`
#   2. Working tree has no uncommitted changes
#   3. Local `HEAD` matches `origin/main` exactly (after `git fetch origin main`)
#   4. Tests and production build pass before uploading
#   5. Cloud Run revision is stamped with `git-sha=<short-sha>`

DRY_RUN=0
for arg in "$@"; do
  case "$arg" in
    --dry-run)
      DRY_RUN=1
      ;;
    -h|--help)
      cat <<'USAGE'
Usage: bash scripts/deploy.sh [--dry-run]

Verifies clean main == origin/main, runs tests and production build,
ensures firebase-applet-config.json exists, and deploys to Cloud Run
with the current commit SHA stamped as a revision label.
USAGE
      exit 0
      ;;
    *)
      echo "Error: unknown argument '$arg' (supported: --dry-run, --help)" >&2
      exit 2
      ;;
  esac
done

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
REPO_ROOT="${DEPLOY_REPO_ROOT:-$(cd "${SCRIPT_DIR}/.." && pwd)}"
cd "${REPO_ROOT}"

fail() {
  echo "DEPLOY BLOCKED: $*" >&2
  exit 1
}

# 1. Verify git repository and current branch is `main`.
CURRENT_BRANCH="$(git symbolic-ref --short HEAD 2>/dev/null || echo 'DETACHED')"
if [ "${CURRENT_BRANCH}" != "main" ]; then
  fail "Current branch is '${CURRENT_BRANCH}', not 'main'. Merge your PR into main, check out main, and pull origin/main before deploying."
fi

# 2. Verify working tree is clean (ignores gitignored runtime artifacts like firebase-applet-config.json).
DIRTY_STATUS="$(git status --porcelain --untracked-files=normal)"
if [ -n "${DIRTY_STATUS}" ]; then
  echo "${DIRTY_STATUS}" >&2
  fail "Working tree has uncommitted changes. Commit/PR or clean local changes before deploying."
fi

# 3. Verify local HEAD matches origin/main exactly.
git fetch origin main --quiet || fail "Failed to fetch origin/main."
HEAD_SHA="$(git rev-parse HEAD)"
ORIGIN_SHA="$(git rev-parse origin/main)"
if [ "${HEAD_SHA}" != "${ORIGIN_SHA}" ]; then
  BEHIND="$(git rev-list --count HEAD..origin/main)"
  AHEAD="$(git rev-list --count origin/main..HEAD)"
  fail "Local main (${HEAD_SHA:0:12}) does not match origin/main (${ORIGIN_SHA:0:12}) (behind=${BEHIND}, ahead=${AHEAD}). Run 'git pull --ff-only origin main' or merge/push changes first."
fi

SHORT_SHA="$(git rev-parse --short=12 HEAD)"

# Resolve project, service, region, and base image.
PROJECT_ID="${GOOGLE_CLOUD_PROJECT:-}"
if [ -z "${PROJECT_ID}" ] && [ -f ".firebaserc" ]; then
  PROJECT_ID="$(node -e "const fs=require('fs'); const cfg=JSON.parse(fs.readFileSync('.firebaserc','utf8')); console.log(cfg.projects?.default || cfg.projects?.production || '');")"
fi
PROJECT_ID="${PROJECT_ID:-portfolio-ai-locphan}"
SERVICE_NAME="${CLOUD_RUN_SERVICE:-portfolio-ai}"
REGION="${CLOUD_RUN_REGION:-us-east1}"
BASE_IMAGE="${CLOUD_RUN_BASE_IMAGE:-nodejs22}"

BILLING_ARGS=()
if [ -n "${CLOUDSDK_AUTH_ACCESS_TOKEN:-}${CLOUDSDK_AUTH_ACCESS_TOKEN_FILE:-}" ]; then
  BILLING_ARGS=(--billing-project="${PROJECT_ID}")
fi

LABELS="managed-by=antigravity,git-sha=${SHORT_SHA}"

echo "Deploy guard passed: branch=main commit=${SHORT_SHA} (matches origin/main)"
echo "Target: service=${SERVICE_NAME} project=${PROJECT_ID} region=${REGION} labels=${LABELS}"

if [ "${DRY_RUN}" -eq 1 ]; then
  echo "DRY RUN: CLOUDSDK_CORE_INTERACTIVE_UX_STYLE=OFF gcloud alpha run deploy ${SERVICE_NAME} --project=${PROJECT_ID} ${BILLING_ARGS[*]:-} --source . --no-build --base-image=${BASE_IMAGE} --run-upload --region=${REGION} --allow-unauthenticated --labels=${LABELS} --quiet"
  exit 0
fi

# 4. Ensure firebase-applet-config.json is present and valid for /admin Google Sign-In.
validate_firebase_config() {
  [ -f "firebase-applet-config.json" ] && node -e "
    const fs = require('fs');
    const c = JSON.parse(fs.readFileSync('firebase-applet-config.json', 'utf8'));
    if (!c.projectId || !c.appId || !c.authDomain) process.exit(1);
  " 2>/dev/null
}

if ! validate_firebase_config; then
  echo "Regenerating firebase-applet-config.json from Firebase project ${PROJECT_ID}..."
  APP_ID="$(gcloud alpha firebase apps list --project="${PROJECT_ID}" "${BILLING_ARGS[@]}" --platform=web --limit=1 --format="value(appId)" --quiet)"
  if [ -z "${APP_ID}" ]; then
    fail "Could not resolve Firebase Web App ID in project '${PROJECT_ID}'."
  fi
  gcloud alpha firebase apps sdk-config "${APP_ID}" --project="${PROJECT_ID}" "${BILLING_ARGS[@]}" --quiet > firebase-applet-config.json
  validate_firebase_config || fail "Regenerated firebase-applet-config.json is invalid."
fi

# 5. Run full test suite, build production dist/, and prune devDependencies.
if [ ! -x "./node_modules/.bin/tsc" ]; then
  npm install --no-package-lock
fi
npm test
npm run build
npm prune --omit=dev --no-package-lock
rm -f package-lock.json

# 6. Deploy to Cloud Run with commit SHA label.
CLOUDSDK_CORE_INTERACTIVE_UX_STYLE=OFF gcloud alpha run deploy "${SERVICE_NAME}" \
  --project="${PROJECT_ID}" \
  "${BILLING_ARGS[@]}" \
  --source . --no-build --base-image="${BASE_IMAGE}" --run-upload \
  --region="${REGION}" --allow-unauthenticated \
  --labels="${LABELS}" --quiet

# 7. Verify live readiness.
gcloud run services describe "${SERVICE_NAME}" \
  --project="${PROJECT_ID}" \
  "${BILLING_ARGS[@]}" \
  --region="${REGION}" \
  --format="yaml(status.latestReadyRevisionName,status.url,status.conditions)" \
  --quiet
