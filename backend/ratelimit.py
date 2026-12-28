"""Pluggable async per-key rate limiters for DarkLens (`InMemoryRateLimiter` and `RedisRateLimiter`)."""

from __future__ import annotations

import logging
import math
import os
import time
from collections import defaultdict, deque
from typing import Any, Protocol, runtime_checkable

_log = logging.getLogger(__name__)

_PRUNE_THRESHOLD = 256


class RateLimiterUnavailableError(RuntimeError):
    """Raised when a fail-closed rate limiter backend (such as Redis) is unavailable."""


@runtime_checkable
class RateLimiter(Protocol):
    """Minimal async contract for per-client rate limiting."""

    async def allow(self, key: str, limit: int) -> bool:
        """Return True if the request under `key` is within `limit` for the current window."""
        ...

    async def clear(self) -> None:
        """Clear stored rate-limit counters (primarily for tests and maintenance)."""
        ...


class InMemoryRateLimiter:
    """Sliding-window in-process rate limiter with periodic stale-bucket pruning."""

    def __init__(self, window_seconds: float = 60.0) -> None:
        self.window_seconds = window_seconds
        self._hits: dict[str, deque[float]] = defaultdict(deque)

    async def allow(self, key: str, limit: int) -> bool:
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

    async def clear(self) -> None:
        self._hits.clear()


class RedisRateLimiter:
    """Async fixed-window Redis-backed rate limiter with lazy `redis.asyncio` import."""

    def __init__(
        self,
        redis_url: str,
        window_seconds: float = 60.0,
        key_prefix: str = "darklens:rl:",
        *,
        fail_closed: bool = False,
        client: Any = None,
    ) -> None:
        self.redis_url = redis_url
        self.window_seconds = window_seconds
        self.key_prefix = key_prefix
        self.fail_closed = fail_closed
        self._client: Any = client

    def _get_client(self) -> Any:
        if self._client is None:
            import redis.asyncio as aioredis

            self._client = aioredis.Redis.from_url(
                self.redis_url,
                socket_connect_timeout=1.0,
                socket_timeout=1.0,
            )
        return self._client

    async def allow(self, key: str, limit: int) -> bool:
        if limit <= 0:
            return True
        window_id = int(time.time() // self.window_seconds)
        bucket_key = f"{self.key_prefix}{key}:{window_id}"
        ttl = max(1, int(math.ceil(self.window_seconds)) + 1)
        try:
            client = self._get_client()
            pipe = client.pipeline(transaction=True)
            if hasattr(pipe, "__aenter__"):
                async with pipe as active_pipe:
                    active_pipe.incr(bucket_key)
                    active_pipe.expire(bucket_key, ttl)
                    result = await active_pipe.execute()
            else:
                pipe.incr(bucket_key)
                pipe.expire(bucket_key, ttl)
                result = await pipe.execute()
            count = int(result[0])
            return count <= limit
        except Exception as exc:  # noqa: BLE001 - fail closed or open depending on configuration
            if self.fail_closed:
                _log.error("Redis rate limiter unavailable (%s); failing closed", exc)
                raise RateLimiterUnavailableError("Redis rate limiter unavailable") from exc
            _log.warning("Redis rate limiter unavailable (%s); failing open", exc)
            return True

    async def clear(self) -> None:
        try:
            client = self._get_client()
            pattern = f"{self.key_prefix}*"
            keys = [key async for key in client.scan_iter(match=pattern)]
            if keys:
                await client.delete(*keys)
        except Exception as exc:  # noqa: BLE001 - best-effort cleanup
            _log.warning("Redis rate limiter clear failed (%s)", exc)

    async def aclose(self) -> None:
        """Close the underlying async Redis client if it has been initialized."""
        client = self._client
        self._client = None
        if client is None:
            return
        aclose = getattr(client, "aclose", None)
        if callable(aclose):
            try:
                await aclose()
            except Exception:  # noqa: BLE001 - best-effort cleanup during shutdown
                _log.debug("Failed to close Redis rate limiter client cleanly", exc_info=True)


def _is_truthy_env(name: str) -> bool:
    return os.environ.get(name, "").strip().lower() in {"1", "true", "yes", "on"}


def build_rate_limiter(window_seconds: float = 60.0) -> RateLimiter:
    """Build a rate limiter from `RATE_LIMIT_REDIS_URL`, falling back to `InMemoryRateLimiter`."""
    redis_url = os.environ.get("RATE_LIMIT_REDIS_URL", "").strip()
    if not redis_url:
        return InMemoryRateLimiter(window_seconds=window_seconds)
    fail_closed = _is_truthy_env("RATE_LIMIT_FAIL_CLOSED")
    try:
        import redis.asyncio  # noqa: F401
    except ImportError:
        if fail_closed:
            _log.error(
                "RATE_LIMIT_REDIS_URL is set with RATE_LIMIT_FAIL_CLOSED=1 but 'redis.asyncio' "
                "is not installed; returning fail-closed RedisRateLimiter."
            )
            return RedisRateLimiter(
                redis_url=redis_url,
                window_seconds=window_seconds,
                fail_closed=True,
            )
        _log.warning(
            "RATE_LIMIT_REDIS_URL is set but the 'redis' package is not installed; "
            "falling back to InMemoryRateLimiter."
        )
        return InMemoryRateLimiter(window_seconds=window_seconds)
    return RedisRateLimiter(
        redis_url=redis_url,
        window_seconds=window_seconds,
        fail_closed=fail_closed,
    )
