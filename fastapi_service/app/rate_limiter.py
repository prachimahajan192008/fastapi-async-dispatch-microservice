from __future__ import annotations

import asyncio
import math
import time
from collections import deque
from dataclasses import dataclass


@dataclass(frozen=True)
class RateLimitDecision:
    allowed: bool
    limit: int
    remaining: int
    reset_at: int
    retry_after: int


class SlidingWindowRateLimiter:
    """
    Async-safe in-memory sliding-window rate limiter.
    Tracks request timestamps per client key and evicts expired entries on access.
    """

    def __init__(self, limit: int = 10, window_seconds: int = 60, max_keys: int = 10000) -> None:
        self.limit = limit
        self.window_seconds = window_seconds
        self.max_keys = max_keys
        self._buckets: dict[str, deque[float]] = {}
        self._lock = asyncio.Lock()

    async def configure(self, limit: int, window_seconds: int) -> None:
        async with self._lock:
            self.limit = limit
            self.window_seconds = window_seconds

    async def reset(self, client_key: str | None = None) -> None:
        async with self._lock:
            if client_key is None:
                self._buckets.clear()
            else:
                self._buckets.pop(client_key, None)

    async def check(self, client_key: str, consume: bool = True) -> RateLimitDecision:
        async with self._lock:
            now = time.time()
            cutoff = now - self.window_seconds

            # Prevent unbounded memory growth if many distinct clients hit the service
            if client_key not in self._buckets and len(self._buckets) >= self.max_keys:
                stale_keys = [
                    k for k, q in self._buckets.items() if not q or q[-1] <= cutoff
                ]
                for k in stale_keys:
                    del self._buckets[k]
                if len(self._buckets) >= self.max_keys:
                    oldest_key = next(iter(self._buckets))
                    del self._buckets[oldest_key]

            bucket = self._buckets.setdefault(client_key, deque())
            while bucket and bucket[0] <= cutoff:
                bucket.popleft()

            current_count = len(bucket)
            oldest_ts = bucket[0] if bucket else now
            reset_at = math.ceil(oldest_ts + self.window_seconds)

            if current_count >= self.limit:
                retry_after = max(1, math.ceil((oldest_ts + self.window_seconds) - now))
                return RateLimitDecision(
                    allowed=False,
                    limit=self.limit,
                    remaining=0,
                    reset_at=reset_at,
                    retry_after=retry_after,
                )

            if consume:
                bucket.append(now)
                current_count += 1
                reset_at = math.ceil(bucket[0] + self.window_seconds)

            remaining = max(0, self.limit - current_count)
            return RateLimitDecision(
                allowed=True,
                limit=self.limit,
                remaining=remaining,
                reset_at=reset_at,
                retry_after=0,
            )
