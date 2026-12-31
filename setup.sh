#!/bin/bash
set -euo pipefail
umask 077

# 自动读取当前 gcloud 项目 ID，也可运行 PROJECT_ID=你的项目ID bash setup.sh
P="${PROJECT_ID:-$(gcloud config get-value project 2>/dev/null || true)}"
if [[ -z "$P" || "$P" == "(unset)" ]]; then
  echo "请先设置你的 Google Cloud 项目 ID，例如：gcloud config set project 你的项目ID"
  exit 1
fi

export CLOUDSDK_CORE_PROJECT="$P"
N="torawatch-cloud"
R="asia-northeast1"
B="$P-torawatch-cloud"
S="$N-config"
SA_NAME="$N"
SA="$SA_NAME@$P.iam.gserviceaccount.com"

echo "==> 1. 启用所需 Google Cloud API..."
gcloud services enable run.googleapis.com cloudbuild.googleapis.com artifactregistry.googleapis.com \
  cloudscheduler.googleapis.com secretmanager.googleapis.com storage.googleapis.com --quiet

echo "==> 2. 创建专属服务账号..."
gcloud iam service-accounts describe "$SA" >/dev/null 2>&1 || \
  gcloud iam service-accounts create "$SA_NAME" --display-name="ToraWatch Service Account"

echo "==> 3. 创建状态存储桶 ($B)..."
gcloud storage buckets describe "gs://$B" >/dev/null 2>&1 || \
  gcloud storage buckets create "gs://$B" --location="$R" --uniform-bucket-level-access
gcloud storage buckets add-iam-policy-binding "gs://$B" \
  --member="serviceAccount:$SA" --role="roles/storage.objectAdmin" --quiet >/dev/null

echo "==> 4. 创建加密密钥库 ($S)..."
if ! gcloud secrets describe "$S" >/dev/null 2>&1; then
  gcloud secrets create "$S" --replication-policy="automatic" --quiet
  printf '{}' | gcloud secrets versions add "$S" --data-file=- --quiet
fi
gcloud secrets add-iam-policy-binding "$S" \
  --member="serviceAccount:$SA" --role="roles/secretmanager.secretAccessor" --quiet >/dev/null
gcloud secrets add-iam-policy-binding "$S" \
  --member="serviceAccount:$SA" --role="roles/secretmanager.secretVersionAdder" --quiet >/dev/null

echo "==> 5. 部署 ToraWatch 到东京 Cloud Run..."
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

URL="$(gcloud run services describe "$N" --region="$R" --format='value(status.url)')"

echo "==> 6. 配置每 1 分钟自动巡检定时任务..."
gcloud run services add-iam-policy-binding "$N" --region="$R" \
  --member="serviceAccount:$SA" --role="roles/run.invoker" --quiet >/dev/null

if gcloud scheduler jobs describe "$N-tick" --location="$R" >/dev/null 2>&1; then
  gcloud scheduler jobs update http "$N-tick" --location="$R" \
    --schedule="* * * * *" --uri="$URL/tick" --http-method=POST \
    --headers="X-Watch-Task=true" --oidc-service-account-email="$SA" --oidc-token-audience="$URL" --quiet
else
  gcloud scheduler jobs create http "$N-tick" --location="$R" \
    --schedule="* * * * *" --uri="$URL/tick" --http-method=POST \
    --headers="X-Watch-Task=true" --oidc-service-account-email="$SA" --oidc-token-audience="$URL" --quiet
fi

echo ""
echo "✅ 全部部署完成！"
echo "现在运行下面这行启动本地预览代理，然后点 Cloud Shell 右上角「网页预览 → 在端口 8080 上预览」打开管理面板："
echo "gcloud run services proxy $N --region=$R --project=$P"
