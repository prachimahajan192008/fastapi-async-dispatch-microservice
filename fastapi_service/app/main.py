from __future__ import annotations

import logging
import uuid
from contextlib import asynccontextmanager
from typing import AsyncIterator

from fastapi import BackgroundTasks, FastAPI, HTTPException, Request, Response, status
from fastapi.responses import JSONResponse

from app.config import settings
from app.models import (
    EmailNotificationRequest,
    HealthResponse,
    JobAcceptedResponse,
    JobAttemptLog,
    JobRecord,
    JobStatus,
    JobType,
    RateLimitConfigUpdate,
    RateLimitStatus,
    WebhookDispatchRequest,
)
from app.rate_limiter import SlidingWindowRateLimiter
from app.tasks import (
    job_store,
    process_email_notification,
    process_webhook_dispatch,
    save_job,
    utc_now,
)

logging.basicConfig(
    level=getattr(logging, settings.log_level.upper(), logging.INFO),
    format="%(asctime)s %(levelname)s [%(name)s] %(message)s",
)

rate_limiter = SlidingWindowRateLimiter(
    limit=settings.rate_limit_requests,
    window_seconds=settings.rate_limit_window_seconds,
)

EXEMPT_RATE_LIMIT_PATHS = {"/health", "/ready", "/docs", "/openapi.json", "/redoc"}


def get_client_key(request: Request) -> str:
    forwarded_for = request.headers.get("x-forwarded-for")
    if forwarded_for:
        return forwarded_for.split(",")[0].strip()
    if request.client and request.client.host:
        return request.client.host
    return "unknown-client"


@asynccontextmanager
async def lifespan(_: FastAPI) -> AsyncIterator[None]:
    logging.getLogger("dispatch.app").info(
        "Starting %s v%s (%s)",
        settings.app_name,
        settings.app_version,
        settings.environment,
    )
    yield
    logging.getLogger("dispatch.app").info("Shutting down %s", settings.app_name)


app = FastAPI(
    title=settings.app_name,
    version=settings.app_version,
    description="Asynchronous email notification and webhook dispatch microservice with sliding-window rate limiting.",
    lifespan=lifespan,
)


@app.middleware("http")
async def sliding_window_rate_limit_middleware(request: Request, call_next) -> Response:
    if request.url.path in EXEMPT_RATE_LIMIT_PATHS or request.method == "OPTIONS":
        return await call_next(request)

    client_key = get_client_key(request)
    # Only count write/dispatch requests or API queries against the rate budget
    consume = request.url.path.startswith("/api/v1/notifications") or request.url.path.startswith("/api/v1/webhooks")
    decision = await rate_limiter.check(client_key, consume=consume)

    rate_headers = {
        "X-RateLimit-Limit": str(decision.limit),
        "X-RateLimit-Remaining": str(decision.remaining),
        "X-RateLimit-Reset": str(decision.reset_at),
    }

    if not decision.allowed:
        rate_headers["Retry-After"] = str(decision.retry_after)
        return JSONResponse(
            status_code=status.HTTP_429_TOO_MANY_REQUESTS,
            content={
                "error": "rate_limit_exceeded",
                "message": f"Rate limit of {decision.limit} requests per {rate_limiter.window_seconds}s exceeded.",
                "retry_after_seconds": decision.retry_after,
            },
            headers=rate_headers,
        )

    response = await call_next(request)
    for key, value in rate_headers.items():
        response.headers[key] = value
    return response


@app.get("/health", response_model=HealthResponse, tags=["Operations"])
async def health_check() -> HealthResponse:
    return HealthResponse(
        status="healthy",
        service=settings.app_name,
        version=settings.app_version,
        environment=settings.environment,
        timestamp=utc_now(),
    )


@app.get("/ready", response_model=HealthResponse, tags=["Operations"])
async def readiness_check() -> HealthResponse:
    return HealthResponse(
        status="ready",
        service=settings.app_name,
        version=settings.app_version,
        environment=settings.environment,
        timestamp=utc_now(),
    )


@app.post(
    "/api/v1/notifications/email",
    response_model=JobAcceptedResponse,
    status_code=status.HTTP_202_ACCEPTED,
    tags=["Background Tasks"],
)
async def enqueue_email_notification(
    payload: EmailNotificationRequest,
    background_tasks: BackgroundTasks,
) -> JobAcceptedResponse:
    job_id = f"job_{uuid.uuid4().hex[:12]}"
    now = utc_now()
    record = JobRecord(
        job_id=job_id,
        job_type=JobType.EMAIL,
        status=JobStatus.QUEUED,
        target=payload.recipient,
        summary=payload.subject,
        max_retries=1,
        queued_at=now,
        updated_at=now,
        logs=[
            JobAttemptLog(
                attempt=0,
                timestamp=now,
                status=JobStatus.QUEUED,
                detail=f"Enqueued async email task (priority={payload.priority})",
            )
        ],
    )
    save_job(record)
    background_tasks.add_task(process_email_notification, job_id, payload)

    return JobAcceptedResponse(
        job_id=job_id,
        job_type=JobType.EMAIL,
        status=JobStatus.QUEUED,
        queued_at=now,
        status_url=f"/api/v1/jobs/{job_id}",
    )


@app.post(
    "/api/v1/webhooks/dispatch",
    response_model=JobAcceptedResponse,
    status_code=status.HTTP_202_ACCEPTED,
    tags=["Background Tasks"],
)
async def enqueue_webhook_dispatch(
    payload: WebhookDispatchRequest,
    background_tasks: BackgroundTasks,
) -> JobAcceptedResponse:
    job_id = f"job_{uuid.uuid4().hex[:12]}"
    now = utc_now()
    record = JobRecord(
        job_id=job_id,
        job_type=JobType.WEBHOOK,
        status=JobStatus.QUEUED,
        target=str(payload.target_url),
        summary=payload.event_type,
        max_retries=payload.max_retries,
        queued_at=now,
        updated_at=now,
        logs=[
            JobAttemptLog(
                attempt=0,
                timestamp=now,
                status=JobStatus.QUEUED,
                detail=f"Enqueued async webhook dispatch for event '{payload.event_type}'",
            )
        ],
    )
    save_job(record)
    background_tasks.add_task(process_webhook_dispatch, job_id, payload)

    return JobAcceptedResponse(
        job_id=job_id,
        job_type=JobType.WEBHOOK,
        status=JobStatus.QUEUED,
        queued_at=now,
        status_url=f"/api/v1/jobs/{job_id}",
    )


@app.get("/api/v1/jobs", response_model=list[JobRecord], tags=["Jobs"])
async def list_jobs(limit: int = 50) -> list[JobRecord]:
    bounded = max(1, min(limit, 200))
    items = list(job_store.values())
    items.reverse()
    return items[:bounded]


@app.get("/api/v1/jobs/{job_id}", response_model=JobRecord, tags=["Jobs"])
async def get_job(job_id: str) -> JobRecord:
    record = job_store.get(job_id)
    if record is None:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Job not found")
    return record


@app.get("/api/v1/rate-limit", response_model=RateLimitStatus, tags=["Rate Limiting"])
async def get_rate_limit_status(request: Request) -> RateLimitStatus:
    client_key = get_client_key(request)
    decision = await rate_limiter.check(client_key, consume=False)
    return RateLimitStatus(
        client_key=client_key,
        limit=decision.limit,
        remaining=decision.remaining,
        window_seconds=rate_limiter.window_seconds,
        reset_at=decision.reset_at,
    )


@app.put("/api/v1/rate-limit", response_model=RateLimitStatus, tags=["Rate Limiting"])
async def update_rate_limit_config(request: Request, body: RateLimitConfigUpdate) -> RateLimitStatus:
    await rate_limiter.configure(limit=body.limit, window_seconds=body.window_seconds)
    client_key = get_client_key(request)
    decision = await rate_limiter.check(client_key, consume=False)
    return RateLimitStatus(
        client_key=client_key,
        limit=decision.limit,
        remaining=decision.remaining,
        window_seconds=rate_limiter.window_seconds,
        reset_at=decision.reset_at,
    )
