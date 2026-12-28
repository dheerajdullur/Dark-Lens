# Deploying DarkLens Backend to Google Cloud Run

This guide deploys the stateless DarkLens FastAPI backend (`Dockerfile`) to **Google Cloud Run** with Secret Manager credentials, proxy-aware per-IP rate limiting, `/readyz` + `/healthz` probes, and Chrome Extension Options pairing.

> **Security defaults & verification scope:** The production container runs as a non-root `runner` user, ships zero dev/test packages, enforces a 5 MiB streaming body cap, sets `store=False` on Gemini requests, and never logs request bodies or page text. Automated CI builds the Docker image and verifies the runtime imports, while live Cloud Run deployment and Redis connectivity are verified manually in your own GCP project.

---

## 1. Prerequisites

Set your Google Cloud project ID and region (example uses `asia-south1` / Mumbai for low latency to Indian shoppers):

```bash
export PROJECT_ID="your-gcp-project-id"
export REGION="asia-south1"
export SERVICE="darklens-backend"
export RUNTIME_SA="darklens-runtime@${PROJECT_ID}.iam.gserviceaccount.com"

gcloud auth login
gcloud config set project "${PROJECT_ID}"
```

Enable the required APIs:

```bash
gcloud services enable \
  run.googleapis.com \
  cloudbuild.googleapis.com \
  artifactregistry.googleapis.com \
  secretmanager.googleapis.com \
  --project="${PROJECT_ID}" \
  --quiet
```

Create a dedicated least-privilege runtime service account:

```bash
gcloud iam service-accounts create darklens-runtime \
  --display-name="DarkLens Cloud Run Runtime" \
  --project="${PROJECT_ID}" \
  --quiet
```

---

## 2. Store Secrets in Secret Manager

Generate a strong shared API token (`DARKLENS_API_TOKEN`) and store both secrets in Secret Manager (never commit secrets or pass them in plain-text `--set-env-vars`):

```bash
# 1. Gemini API key from https://aistudio.google.com/apikey
printf '%s' "PASTE_YOUR_GEMINI_API_KEY" | \
  gcloud secrets create darklens-gemini-api-key \
    --data-file=- \
    --replication-policy=automatic \
    --project="${PROJECT_ID}" \
    --quiet

# 2. Shared API token required on POST /analyze (save a copy for extension/options.html)
export DARKLENS_TOKEN="$(python3 -c 'import secrets; print(secrets.token_urlsafe(32))')"
echo "Save this token for Chrome Extension Options: ${DARKLENS_TOKEN}"

printf '%s' "${DARKLENS_TOKEN}" | \
  gcloud secrets create darklens-api-token \
    --data-file=- \
    --replication-policy=automatic \
    --project="${PROJECT_ID}" \
    --quiet

# 3. Grant the runtime service account read-only access to both secrets
for SECRET in darklens-gemini-api-key darklens-api-token; do
  gcloud secrets add-iam-policy-binding "${SECRET}" \
    --member="serviceAccount:${RUNTIME_SA}" \
    --role="roles/secretmanager.secretAccessor" \
    --project="${PROJECT_ID}" \
    --quiet
done
```

---

## 3. Deploy to Cloud Run

### Option A — One-Command Source Deploy (`gcloud run deploy --source .`)

Cloud Build builds the repository `Dockerfile` (automatically honoring `.gcloudignore` and `requirements.lock` when present) and deploys directly to Cloud Run:

```bash
gcloud run deploy "${SERVICE}" \
  --source . \
  --project="${PROJECT_ID}" \
  --region="${REGION}" \
  --service-account="${RUNTIME_SA}" \
  --port=8000 \
  --cpu=1 \
  --memory=512Mi \
  --concurrency=40 \
  --timeout=30s \
  --min-instances=0 \
  --max-instances=10 \
  --cpu-boost \
  --no-invoker-iam-check \
  --set-env-vars="TRUST_PROXY_HEADERS=1,TRUST_PROXY_HOPS=1,RATE_LIMIT_PER_MIN=60,GEMINI_MODEL=gemini-helium,GEMINI_DISABLE_THINKING=1,UVICORN_WORKERS=1" \
  --set-secrets="GEMINI_API_KEY=darklens-gemini-api-key:latest,DARKLENS_API_TOKEN=darklens-api-token:latest" \
  --startup-probe="httpGet.port=8000,httpGet.path=/readyz,initialDelaySeconds=2,periodSeconds=5,timeoutSeconds=3,failureThreshold=6" \
  --liveness-probe="httpGet.port=8000,httpGet.path=/healthz,initialDelaySeconds=10,periodSeconds=30,timeoutSeconds=3,failureThreshold=3" \
  --quiet
```

> **Public access note:** `--no-invoker-iam-check` exposes the HTTPS endpoint publicly so browsers running the Chrome extension can reach it, while `DARKLENS_API_TOKEN` + `ALLOWED_EXTENSION_ID` enforce application-level authentication and CORS locking.

### Option B — Declarative Manifest Deploy (`deploy/service.yaml`)

If you prefer GitOps / declarative deployments via Artifact Registry:

```bash
# 1. Create an Artifact Registry Docker repository once
gcloud artifacts repositories create darklens \
  --repository-format=docker \
  --location="${REGION}" \
  --project="${PROJECT_ID}" \
  --quiet

# 2. Build and push the production image
export IMAGE="${REGION}-docker.pkg.dev/${PROJECT_ID}/darklens/backend:latest"
gcloud builds submit --tag "${IMAGE}" --project="${PROJECT_ID}" .

# 3. Replace PROJECT_ID (and ALLOWED_EXTENSION_ID) in deploy/service.yaml, then apply:
gcloud run services replace deploy/service.yaml \
  --region="${REGION}" \
  --project="${PROJECT_ID}" \
  --quiet
```

Verify the live probes once deployed:

```bash
export SERVICE_URL="$(gcloud run services describe "${SERVICE}" --region="${REGION}" --project="${PROJECT_ID}" --format='value(status.url)')"
curl -sS "${SERVICE_URL}/healthz"
curl -sS "${SERVICE_URL}/readyz"
```

Expected `/readyz` response:

```json
{"status":"ready","gemini":true,"model":"gemini-helium","auth_required":true}
```

---

## 4. Multi-Instance Rate Limiting (Redis & Cloud Armor)

By default, DarkLens applies an in-memory per-IP sliding window (`RATE_LIMIT_PER_MIN=60`) inside each Cloud Run instance. When scaling across multiple instances (`--max-instances > 1`), pair DarkLens with either or both of the following:

### A. Shared Async Redis Rate Limiter (`RATE_LIMIT_REDIS_URL`)

DarkLens includes an async Redis-backed fixed-window rate limiter (`backend/ratelimit.py` → `RedisRateLimiter`, built on `redis.asyncio` so Redis calls never block FastAPI's event loop) across Cloud Run instances when `RATE_LIMIT_REDIS_URL` is configured (for example, **Google Cloud Memorystore for Redis** over Direct VPC egress, or a TLS-secured managed Redis instance `rediss://...`):

- **Optional dependency (`pip install ".[redis]"`):** `redis` is imported lazily and is declared as an optional extra in `pyproject.toml`. Note that `requirements.lock` intentionally excludes `redis` to keep default single-instance container builds lean; if you enable `RATE_LIMIT_REDIS_URL`, install the extra (`pip install ".[redis]"`) or add `redis` to your container build before deploying.
- **Failure policy (`RATE_LIMIT_FAIL_CLOSED`):** By default (`RATE_LIMIT_FAIL_CLOSED=0`), the limiter fails open if Redis is briefly unreachable so shopper scans are not blocked by a transient cache outage. Set `RATE_LIMIT_FAIL_CLOSED=1` to fail closed and return HTTP `503 Service Unavailable` whenever Redis cannot be reached.

```bash
printf '%s' "rediss://default:PASSWORD@HOST:6379/0" | \
  gcloud secrets create darklens-redis-url \
    --data-file=- \
    --replication-policy=automatic \
    --project="${PROJECT_ID}" \
    --quiet

gcloud secrets add-iam-policy-binding darklens-redis-url \
  --member="serviceAccount:${RUNTIME_SA}" \
  --role="roles/secretmanager.secretAccessor" \
  --project="${PROJECT_ID}" \
  --quiet

gcloud run services update "${SERVICE}" \
  --region="${REGION}" \
  --project="${PROJECT_ID}" \
  --update-secrets="RATE_LIMIT_REDIS_URL=darklens-redis-url:latest" \
  --update-env-vars="RATE_LIMIT_FAIL_CLOSED=0" \
  --quiet
```

*(Change `RATE_LIMIT_FAIL_CLOSED=1` above if your deployment requires strict HTTP `503` rejection during Redis outages.)*

### B. Edge Protection with Google Cloud Armor

For DDoS and edge-level IP throttling before traffic hits Cloud Run:

1. Front the Cloud Run service with an **External Application Load Balancer** + serverless NEG and attach a **Cloud Armor** rate-based ban / throttle security policy.
2. Restrict Cloud Run ingress to `--ingress=internal-and-cloud-load-balancing` so callers cannot bypass Cloud Armor.
3. Update `TRUST_PROXY_HOPS=2` (External ALB + Cloud Run GFE) so DarkLens extracts the real client IP from the right-hand side of `X-Forwarded-For` without allowing leftmost header spoofing.

---

## 5. Pair with Chrome Extension Options & Lock CORS

1. Right-click the **DarkLens** toolbar icon in Chrome → **Options** (opens `extension/options.html`).
2. Paste your Cloud Run URL (`https://darklens-backend-xxxx.a.run.app`) into **Backend URL**.
3. Paste the `DARKLENS_API_TOKEN` you generated in Step 2 into **API Token**.
4. Click **Test connection** — Chrome prompts once to grant host permission for your Cloud Run origin via `optional_host_permissions`, and the Options page verifies `/readyz` (falling back to `/healthz`). Then click **Save settings**.
5. **(Strongly recommended)** Copy your 32-character Chrome Extension ID from `chrome://extensions` and lock backend CORS to your extension only:

```bash
gcloud run services update "${SERVICE}" \
  --region="${REGION}" \
  --project="${PROJECT_ID}" \
  --update-env-vars="ALLOWED_EXTENSION_ID=your32characterextensionidaabbcc" \
  --quiet
```
