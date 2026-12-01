# Project 4: Async Dispatch Microservice (FastAPI + BackgroundTasks + Docker)

This repository contains both the containerized **FastAPI + Uvicorn** microservice (`fastapi_service/`) and an interactive web workbench (`server.ts` + `src/`) for testing asynchronous background tasks, sliding-window rate limiting, and webhook signature verification.

## Project Structure

- `fastapi_service/` — Production Python 3.11 FastAPI microservice:
  - `app/main.py` — FastAPI application, `BackgroundTasks` endpoints (`202 Accepted`), and sliding-window rate-limit middleware (`429 Too Many Requests` + `Retry-After`)
  - `app/tasks.py` — Async email notifications and HMAC-SHA256 signed webhook dispatches with exponential backoff retries
  - `app/rate_limiter.py` — Async-safe sliding-window rate limiter
  - `app/models.py` & `app/config.py` — Pydantic v2 schemas and environment-based settings
  - `Dockerfile` — Multi-stage production build (`python:3.11-slim` builder + non-root runtime with `HEALTHCHECK` and Uvicorn)
  - `docker-compose.yml` — Container orchestration on port `8000`
  - `tests/test_main.py` — `pytest` suite verifying `/health`, `BackgroundTasks` execution, and `429` rate limiting
  - `README.md` — Dedicated FastAPI & Docker instructions
- `server.ts` & `src/` — Interactive full-stack operations console running on port `3000` with live job queue tracing, rate-limit burst testing, sandbox webhook sink, and `.zip` export of `fastapi_service/`.

## Running the Containerized FastAPI Microservice

```bash
cd fastapi_service
docker build -t fastapi-bg-microservice .
docker run -d --name dispatch-api -p 8000:8000 fastapi-bg-microservice
```

Or with Docker Compose:

```bash
cd fastapi_service
docker compose up --build -d
```

## Testing with curl

```bash
# Health check
curl -s http://localhost:8000/health

# Enqueue async email notification (returns 202 Accepted)
curl -i -X POST http://localhost:8000/api/v1/notifications/email \
  -H "Content-Type: application/json" \
  -d '{"recipient":"ops@example.com","subject":"Deploy Passed","body":"Release is live.","priority":"high"}'

# Enqueue async webhook dispatch
curl -i -X POST http://localhost:8000/api/v1/webhooks/dispatch \
  -H "Content-Type: application/json" \
  -d '{"target_url":"https://httpbin.org/post","event_type":"order.completed","payload":{"order_id":"ord_101"}}'
```

## Running the Interactive Web Console

```bash
npm install
npm run dev
```
