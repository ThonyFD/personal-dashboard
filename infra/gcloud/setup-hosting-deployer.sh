#!/bin/bash
# Identity for .github/workflows/deploy-web.yml: GitHub Actions publishes the web
# dashboard to Firebase Hosting with no long-lived key.
#
# - Service account hosting-deployer, with Firebase Hosting Admin only.
# - Only workflows running on refs/heads/main of this repository can use it,
#   through the existing Workload Identity pool github-actions-pool (the
#   provider maps google.subject to the token's "sub" claim).
#
# Safe to run again: existing resources are kept, bindings are added once.

set -euo pipefail

PROJECT_ID="${GOOGLE_CLOUD_PROJECT:-mail-reader-433802}"
SA_NAME="hosting-deployer"
SA="${SA_NAME}@${PROJECT_ID}.iam.gserviceaccount.com"
POOL="github-actions-pool"
SUBJECT="repo:ThonyFD/personal-dashboard:ref:refs/heads/main"

PROJECT_NUMBER="$(gcloud projects describe "$PROJECT_ID" --format='value(projectNumber)')"
PRINCIPAL="principal://iam.googleapis.com/projects/${PROJECT_NUMBER}/locations/global/workloadIdentityPools/${POOL}/subject/${SUBJECT}"

gcloud iam service-accounts describe "$SA" --project="$PROJECT_ID" >/dev/null 2>&1 ||
  gcloud iam service-accounts create "$SA_NAME" --project="$PROJECT_ID" \
    --display-name="Deploys the web dashboard to Firebase Hosting from GitHub main"

gcloud projects add-iam-policy-binding "$PROJECT_ID" \
  --member="serviceAccount:${SA}" \
  --role="roles/firebasehosting.admin" \
  --condition=None >/dev/null

gcloud iam service-accounts add-iam-policy-binding "$SA" --project="$PROJECT_ID" \
  --role="roles/iam.workloadIdentityUser" \
  --member="$PRINCIPAL" >/dev/null

echo "Ready: $SA (usable only from $SUBJECT)"
