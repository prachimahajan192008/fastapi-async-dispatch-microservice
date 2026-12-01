# Async Dispatch Microservice (FastAPI + BackgroundTasks + Multi-Stage Docker)

Production-ready FastAPI microservice implementing asynchronous background email notifications, HMAC-SHA256 signed webhook dispatches with exponential backoff retries, sliding-window rate limiting (`429 Too Many Requests`), and a multi-stage Uvicorn Docker container.

## Quick Start with Docker

```bash
# Build the multi-stage production image
docker build -t fastapi-bg-microservice .

# Run container on port 8000
docker run -d --name dispatch-api -p 8000:8000 \
  -e RATE_LIMIT_REQUESTS=10 \
  -e RATE_LIMIT_WINDOW_SECONDS=60 \
  fastapi-bg-microservice

# Or via Docker Compose
docker compose up --build -d
```

## Verify with curl

```bash
# 1. Health Check
curl -s http://localhost:8000/health | jq

# 2. Enqueue Async Email Notification (returns 202 Accepted immediately)
curl -i -X POST http://localhost:8000/api/v1/notifications/email \
  -H "Content-Type: application/json" \
  -d '{
    "recipient": "ops@example.com",
    "subject": "Release v1.4 Deployed",
    "body": "Production rollout completed.",
    "priority": "high"
  }'

# 3. Enqueue Async Webhook Dispatch
curl -i -X POST http://localhost:8000/api/v1/webhooks/dispatch \
  -H "Content-Type: application/json" \
  -d '{
    "target_url": "https://httpbin.org/post",
    "event_type": "invoice.paid",
    "payload": {"invoice_id": "inv_8921", "amount_usd": 149.00},
    "max_retries": 3
  }'

# 4. Inspect Background Job Status
curl -s http://localhost:8000/api/v1/jobs | jq

# 5. Test Sliding-Window Rate Limiting (triggers HTTP 429 + Retry-After)
for i in $(seq 1 12); do
  curl -s -o /dev/null -w "Req $i -> HTTP %{http_code}\n" \
    -X POST http://localhost:8000/api/v1/notifications/email \
    -H "Content-Type: application/json" \
    -d '{"recipient":"test@example.com","subject":"Ping","body":"Test"}'
done
```

## Local Development (without Docker)

```bash
python3 -m venv .venv && source .venv/bin/activate
pip install -r requirements.txt
uvicorn app.main:app --reload --port 8000
pytest -v
```
