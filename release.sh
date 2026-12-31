#!/bin/bash
set -euo pipefail
umask 077

P="${PROJECT_ID:-$(gcloud config get-value project 2>/dev/null || true)}"
if [[ -z "$P" || "$P" == "(unset)" ]]; then
  echo "请先运行：gcloud config set project 你的项目ID"
  exit 1
fi

export CLOUDSDK_CORE_PROJECT="$P"
N="torawatch-cloud"
SA="$N@$P.iam.gserviceaccount.com"
R="asia-northeast1"
B="$P-torawatch-cloud"
S="$N-config"

chmod 644 monitor/*
gcloud run deploy "$N" \
  --source=monitor \
  --region="$R" \
  --service-account="$SA" \
  --no-allow-unauthenticated \
  --execution-environment=gen2 \
  --min-instances=0 \
  --max-instances=1 \
  --concurrency=1 \
  --timeout=260 \
  --memory=2Gi \
  --set-env-vars="BUCKET=$B,SECRET=projects/$P/secrets/$S" \
  --quiet
