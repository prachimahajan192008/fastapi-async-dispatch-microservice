import os
from dataclasses import dataclass


@dataclass(frozen=True)
class Settings:
    app_name: str = os.getenv("APP_NAME", "Async Dispatch Microservice")
    app_version: str = os.getenv("APP_VERSION", "1.0.0")
    environment: str = os.getenv("ENVIRONMENT", "production")
    log_level: str = os.getenv("LOG_LEVEL", "INFO")

    # Rate limiting configuration
    rate_limit_requests: int = int(os.getenv("RATE_LIMIT_REQUESTS", "10"))
    rate_limit_window_seconds: int = int(os.getenv("RATE_LIMIT_WINDOW_SECONDS", "60"))

    # Background task / outbound delivery configuration
    webhook_signing_secret: str = os.getenv("WEBHOOK_SIGNING_SECRET", "")
    webhook_timeout_seconds: float = float(os.getenv("WEBHOOK_TIMEOUT_SECONDS", "5.0"))
    webhook_max_retries: int = int(os.getenv("WEBHOOK_MAX_RETRIES", "3"))
    allow_private_webhooks: bool = os.getenv("ALLOW_PRIVATE_WEBHOOKS", "false").lower() == "true"

    # Optional SMTP configuration (falls back to structured async delivery log when unset)
    smtp_host: str = os.getenv("SMTP_HOST", "")
    smtp_port: int = int(os.getenv("SMTP_PORT", "587"))
    smtp_sender: str = os.getenv("SMTP_SENDER", "noreply@dispatch.local")


settings = Settings()
