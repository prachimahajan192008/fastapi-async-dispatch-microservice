from __future__ import annotations

from datetime import datetime
from enum import Enum
from typing import Any, Literal
from pydantic import BaseModel, Field, HttpUrl


class JobType(str, Enum):
    EMAIL = "email"
    WEBHOOK = "webhook"


class JobStatus(str, Enum):
    QUEUED = "queued"
    PROCESSING = "processing"
    DELIVERED = "delivered"
    RETRYING = "retrying"
    FAILED = "failed"


class EmailNotificationRequest(BaseModel):
    recipient: str = Field(..., min_length=3, max_length=254, examples=["ops@example.com"])
    subject: str = Field(..., min_length=1, max_length=200, examples=["Deployment Succeeded"])
    body: str = Field(..., min_length=1, max_length=10000, examples=["Build #412 is live in production."])
    priority: Literal["normal", "high"] = "normal"


class WebhookDispatchRequest(BaseModel):
    target_url: HttpUrl = Field(..., examples=["https://httpbin.org/post"])
    event_type: str = Field(..., min_length=1, max_length=100, examples=["order.completed"])
    payload: dict[str, Any] = Field(default_factory=dict)
    max_retries: int = Field(default=3, ge=1, le=5)


class JobAcceptedResponse(BaseModel):
    job_id: str
    job_type: JobType
    status: JobStatus
    queued_at: datetime
    status_url: str


class JobAttemptLog(BaseModel):
    attempt: int
    timestamp: datetime
    status: JobStatus
    detail: str
    duration_ms: float | None = None


class JobRecord(BaseModel):
    job_id: str
    job_type: JobType
    status: JobStatus
    target: str
    summary: str
    attempts: int = 0
    max_retries: int = 3
    queued_at: datetime
    updated_at: datetime
    completed_at: datetime | None = None
    signature: str | None = None
    error: str | None = None
    logs: list[JobAttemptLog] = Field(default_factory=list)


class RateLimitConfigUpdate(BaseModel):
    limit: int = Field(..., ge=1, le=1000)
    window_seconds: int = Field(..., ge=5, le=3600)


class RateLimitStatus(BaseModel):
    client_key: str
    limit: int
    remaining: int
    window_seconds: int
    reset_at: int


class HealthResponse(BaseModel):
    status: str
    service: str
    version: str
    environment: str
    timestamp: datetime
