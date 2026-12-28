"""Pluggable per-key rate limiters for DarkLens (`InMemoryRateLimiter` and `RedisRateLimiter`)."""

from __future__ import annotations

import logging
import math
import os
import time
from collections import defaultdict, deque
from typing import Any, Protocol, runtime_checkable

_log = logging.getLogger(__name__)

_PRUNE_THRESHOLD = 256


@runtime_checkable
class RateLimiter(Protocol):
    """Minimal contract for per-client rate limiting."""

    def allow(self, key: str, limit: int) -> bool:
        """Return True if the request under `key` is within `limit` for the current window."""
        ...

    def clear(self) -> None:
        """Clear stored rate-limit counters (primarily for tests and maintenance)."""
        ...


class InMemoryRateLimiter:
    """Sliding-window in-process rate limiter with periodic stale-bucket pruning."""

    def __init__(self, window_seconds: float = 60.0) -> None:
        self.window_seconds = window_seconds
        self._hits: dict[str, deque[float]] = defaultdict(deque)

    def allow(self, key: str, limit: int) -> bool:
        if limit <= 0:
            return True
        now = time.monotonic()
        # Periodically prune stale IP buckets so memory stays bounded on long-lived instances.
        if len(self._hits) > _PRUNE_THRESHOLD:
            stale_keys = [
                k for k, bucket in self._hits.items() if not bucket or now - bucket[-1] > self.window_seconds
            ]
            for stale_key in stale_keys:
                self._hits.pop(stale_key, None)

        bucket = self._hits[key]
        while bucket and now - bucket[0] > self.window_seconds:
            bucket.popleft()
        if len(bucket) >= limit:
            return False
        bucket.append(now)
        return True

    def clear(self) -> None:
        self._hits.clear()


class RedisRateLimiter:
    """Fixed-window Redis-backed rate limiter with lazy `redis` import and fail-open resilience."""

    def __init__(
        self,
        redis_url: str,
        window_seconds: float = 60.0,
        key_prefix: str = "darklens:rl:",
        *,
        client: Any = None,
    ) -> None:
        self.redis_url = redis_url
        self.window_seconds = window_seconds
        self.key_prefix = key_prefix
        self._client: Any = client

    def _get_client(self) -> Any:
        if self._client is None:
            import redis

            self._client = redis.Redis.from_url(
                self.redis_url,
                socket_connect_timeout=1.0,
                socket_timeout=1.0,
            )
        return self._client

    def allow(self, key: str, limit: int) -> bool:
        if limit <= 0:
            return True
        window_id = int(time.time() // self.window_seconds)
        bucket_key = f"{self.key_prefix}{key}:{window_id}"
        ttl = max(1, int(math.ceil(self.window_seconds)) + 1)
        try:
            client = self._get_client()
            pipe = client.pipeline(transaction=True)
            pipe.incr(bucket_key)
            pipe.expire(bucket_key, ttl)
            result = pipe.execute()
            count = int(result[0])
            return count <= limit
        except Exception as exc:  # noqa: BLE001 - fail open when Redis is unreachable
            _log.warning("Redis rate limiter unavailable (%s); failing open", exc)
            return True

    def clear(self) -> None:
        try:
            client = self._get_client()
            pattern = f"{self.key_prefix}*"
            keys = list(client.scan_iter(match=pattern))
            if keys:
                client.delete(*keys)
        except Exception as exc:  # noqa: BLE001 - best-effort cleanup
            _log.warning("Redis rate limiter clear failed (%s)", exc)


def build_rate_limiter(window_seconds: float = 60.0) -> RateLimiter:
    """Build a rate limiter from `RATE_LIMIT_REDIS_URL`, falling back to `InMemoryRateLimiter`."""
    redis_url = os.environ.get("RATE_LIMIT_REDIS_URL", "").strip()
    if not redis_url:
        return InMemoryRateLimiter(window_seconds=window_seconds)
    try:
        import redis  # noqa: F401
    except ImportError:
        _log.warning(
            "RATE_LIMIT_REDIS_URL is set but the 'redis' package is not installed; "
            "falling back to InMemoryRateLimiter."
        )
        return InMemoryRateLimiter(window_seconds=window_seconds)
    return RedisRateLimiter(redis_url=redis_url, window_seconds=window_seconds)
