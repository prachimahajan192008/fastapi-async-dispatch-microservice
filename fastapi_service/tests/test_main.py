import time
from fastapi.testclient import TestClient

from app.main import app, rate_limiter
from app.tasks import job_store


def setup_function() -> None:
    job_store.clear()


def test_health_endpoint() -> None:
    with TestClient(app) as client:
        res = client.get("/health")
        assert res.status_code == 200
        body = res.json()
        assert body["status"] == "healthy"


def test_email_background_task_executes() -> None:
    with TestClient(app) as client:
        res = client.post(
            "/api/v1/notifications/email",
            json={
                "recipient": "eng@example.com",
                "subject": "Build #104 Passed",
                "body": "Deployment completed cleanly.",
                "priority": "high",
            },
        )
        assert res.status_code == 202
        data = res.json()
        assert data["status"] == "queued"
        assert "X-RateLimit-Remaining" in res.headers

        # TestClient runs BackgroundTasks synchronously before returning,
        # so the job status transitions to delivered cleanly.
        job_res = client.get(data["status_url"])
        assert job_res.status_code == 200
        job_data = job_res.json()
        assert job_data["status"] == "delivered"
        assert job_data["attempts"] == 1


def test_rate_limit_enforced_with_429() -> None:
    with TestClient(app) as client:
        # Configure strict limit of 2 requests per 60s window
        cfg = client.put("/api/v1/rate-limit", json={"limit": 2, "window_seconds": 60})
        assert cfg.status_code == 200

        payload = {
            "recipient": "alerts@example.com",
            "subject": "Ping",
            "body": "Rate limit verification",
            "priority": "high",
        }
        r1 = client.post("/api/v1/notifications/email", json=payload)
        r2 = client.post("/api/v1/notifications/email", json=payload)
        r3 = client.post("/api/v1/notifications/email", json=payload)

        assert r1.status_code == 202
        assert r2.status_code == 202
        assert r3.status_code == 429
        assert "Retry-After" in r3.headers
        assert r3.headers["X-RateLimit-Remaining"] == "0"
        assert r3.json()["error"] == "rate_limit_exceeded"
