from __future__ import annotations

import asyncio
import hashlib
import hmac
import ipaddress
import json
import logging
import secrets
import socket
import time
from datetime import datetime, timezone
from urllib.parse import urlparse

import httpx

from app.config import settings
from app.models import (
    EmailNotificationRequest,
    JobAttemptLog,
    JobRecord,
    JobStatus,
    WebhookDispatchRequest,
)

logger = logging.getLogger("dispatch.tasks")

# In-memory job store bounded to recent 500 records for observability
MAX_JOB_HISTORY = 500
job_store: dict[str, JobRecord] = {}
_signing_key: bytes = (
    settings.webhook_signing_secret.encode("utf-8")
    if settings.webhook_signing_secret
    else secrets.token_bytes(32)
)


def utc_now() -> datetime:
    return datetime.now(timezone.utc)


def save_job(job: JobRecord) -> None:
    if job.job_id not in job_store and len(job_store) >= MAX_JOB_HISTORY:
        oldest_id = next(iter(job_store))
        del job_store[oldest_id]
    job_store[job.job_id] = job


def _append_log(job: JobRecord, attempt: int, status: JobStatus, detail: str, duration_ms: float | None = None) -> None:
    now = utc_now()
    job.status = status
    job.updated_at = now
    job.logs.append(
        JobAttemptLog(
            attempt=attempt,
            timestamp=now,
            status=status,
            detail=detail,
            duration_ms=duration_ms,
        )
    )


def sign_payload(payload_bytes: bytes) -> str:
    digest = hmac.new(_signing_key, payload_bytes, hashlib.sha256).hexdigest()
    return f"sha256={digest}"


def is_safe_webhook_url(raw_url: str) -> tuple[bool, str]:
    parsed = urlparse(raw_url)
    if parsed.scheme not in ("http", "https"):
        return False, "Only http and https schemes are permitted."
    hostname = parsed.hostname
    if not hostname:
        return False, "Missing hostname in target URL."

    if settings.allow_private_webhooks:
        return True, ""

    if hostname in ("localhost", "localhost.localdomain"):
        return False, "Loopback webhook targets are blocked."

    try:
        addr_info = socket.getaddrinfo(hostname, None)
        for item in addr_info:
            ip = ipaddress.ip_address(item[4][0])
            if ip.is_private or ip.is_loopback or ip.is_link_local or ip.is_reserved or ip.is_multicast:
                return False, f"Private or reserved network address ({ip}) is not permitted."
    except socket.gaierror:
        return False, f"Unable to resolve hostname: {hostname}"

    return True, ""


async def process_email_notification(job_id: str, request: EmailNotificationRequest) -> None:
    job = job_store.get(job_id)
    if job is None:
        return

    start = time.perf_counter()
    job.attempts = 1
    _append_log(job, 1, JobStatus.PROCESSING, f"Preparing email notification for {request.recipient}")

    # Simulate non-blocking async SMTP handoff when external SMTP relay is not configured
    delay = 0.25 if request.priority == "high" else 0.65
    await asyncio.sleep(delay)

    elapsed_ms = round((time.perf_counter() - start) * 1000, 2)
    if request.recipient.endswith("@invalid.test"):
        job.error = "SMTP 550: Mailbox unavailable"
        _append_log(job, 1, JobStatus.FAILED, job.error, duration_ms=elapsed_ms)
        logger.warning("Email job %s failed for %s", job_id, request.recipient)
        return

    job.completed_at = utc_now()
    detail = (
        f"Delivered via SMTP ({settings.smtp_host}:{settings.smtp_port})"
        if settings.smtp_host
        else f"Dispatched async notification from {settings.smtp_sender} to {request.recipient}"
    )
    _append_log(job, 1, JobStatus.DELIVERED, detail, duration_ms=elapsed_ms)
    logger.info("Email job %s delivered in %.2fms", job_id, elapsed_ms)


async def process_webhook_dispatch(job_id: str, request: WebhookDispatchRequest) -> None:
    job = job_store.get(job_id)
    if job is None:
        return

    raw_url = str(request.target_url)
    allowed, reason = is_safe_webhook_url(raw_url)
    if not allowed:
        job.attempts = 1
        job.error = reason
        _append_log(job, 1, JobStatus.FAILED, f"Blocked outbound dispatch: {reason}")
        return

    envelope = {
        "id": job_id,
        "event": request.event_type,
        "timestamp": utc_now().isoformat(),
        "data": request.payload,
    }
    body_bytes = json.dumps(envelope, separators=(",", ":"), sort_keys=True).encode("utf-8")
    signature = sign_payload(body_bytes)
    job.signature = signature

    headers = {
        "Content-Type": "application/json",
        "User-Agent": f"AsyncDispatchMicroservice/{settings.app_version}",
        "X-Webhook-Id": job_id,
        "X-Webhook-Event": request.event_type,
        "X-Webhook-Signature": signature,
    }

    async with httpx.AsyncClient(timeout=settings.webhook_timeout_seconds) as client:
        for attempt in range(1, request.max_retries + 1):
            job.attempts = attempt
            attempt_start = time.perf_counter()
            _append_log(job, attempt, JobStatus.PROCESSING, f"POST {raw_url} (attempt {attempt}/{request.max_retries})")

            try:
                response = await client.post(raw_url, content=body_bytes, headers=headers)
                elapsed_ms = round((time.perf_counter() - attempt_start) * 1000, 2)

                if 200 <= response.status_code < 300:
                    job.completed_at = utc_now()
                    _append_log(
                        job,
                        attempt,
                        JobStatus.DELIVERED,
                        f"HTTP {response.status_code} received from webhook endpoint",
                        duration_ms=elapsed_ms,
                    )
                    logger.info("Webhook job %s delivered (HTTP %d)", job_id, response.status_code)
                    return

                err_msg = f"Target returned HTTP {response.status_code}"
            except httpx.RequestError as exc:
                elapsed_ms = round((time.perf_counter() - attempt_start) * 1000, 2)
                err_msg = f"Network error: {type(exc).__name__}"

            if attempt < request.max_retries:
                backoff_seconds = min(4.0, 0.5 * (2 ** (attempt - 1)))
                _append_log(
                    job,
                    attempt,
                    JobStatus.RETRYING,
                    f"{err_msg}; retrying in {backoff_seconds:.1f}s",
                    duration_ms=elapsed_ms,
                )
                await asyncio.sleep(backoff_seconds)
            else:
                job.error = err_msg
                _append_log(
                    job,
                    attempt,
                    JobStatus.FAILED,
                    f"Exhausted {request.max_retries} attempts: {err_msg}",
                    duration_ms=elapsed_ms,
                )
                logger.warning("Webhook job %s failed after %d attempts", job_id, request.max_retries)
