"""Unit tests for public API-key authentication, origin checks, and quota handling.

These tests use an in-memory fake pool. They verify application control flow only;
they do not validate the deployed PostgreSQL quota RPC or production schema.
"""

import hashlib
import unittest

from fastapi import HTTPException
from fastapi.security import HTTPAuthorizationCredentials
from starlette.requests import Request

from app.main import app, require_api_key


RAW_KEY = "qr_live_test_secret"


class FakePool:
    def __init__(self, key_row=None, quota_row=None):
        self.key_row = key_row
        self.quota_row = quota_row
        self.fetchrow_calls = []
        self.execute_calls = []

    async def fetchrow(self, query, *args):
        self.fetchrow_calls.append((query, args))
        if len(self.fetchrow_calls) == 1:
            return self.key_row
        return self.quota_row

    async def execute(self, query, *args):
        self.execute_calls.append((query, args))
        return "UPDATE 1"


def make_request(origin=None):
    headers = []
    if origin is not None:
        headers.append((b"origin", origin.encode("latin-1")))
    scope = {
        "type": "http",
        "asgi": {"version": "3.0"},
        "http_version": "1.1",
        "method": "POST",
        "scheme": "https",
        "path": "/v1/scan",
        "raw_path": b"/v1/scan",
        "query_string": b"",
        "headers": headers,
        "server": ("testserver", 443),
        "client": ("127.0.0.1", 12345),
    }
    return Request(scope)


def active_key_row(allowed_origins=None):
    return {
        "id": "key-123",
        "key_hash": hashlib.sha256(RAW_KEY.encode("utf-8")).hexdigest(),
        "rate_limit_per_minute": 60,
        "allowed_origins": allowed_origins or [],
        "user_id": "user-123",
        "access_mode": "customer",
    }


def allowed_quota_row():
    return {
        "allowed": True,
        "reason": None,
        "reset_at": None,
        "remaining": 59,
        "rate_limit": 60,
    }


class ApiKeyAuthenticationTests(unittest.IsolatedAsyncioTestCase):
    def setUp(self):
        self.original_pool = getattr(app.state, "pool", None)

    def tearDown(self):
        if self.original_pool is None:
            if hasattr(app.state, "pool"):
                delattr(app.state, "pool")
        else:
            app.state.pool = self.original_pool

    async def test_missing_credentials_returns_401(self):
        app.state.pool = FakePool()
        with self.assertRaises(HTTPException) as raised:
            await require_api_key(make_request(), credentials=None)
        self.assertEqual(raised.exception.status_code, 401)

    async def test_empty_bearer_token_returns_401(self):
        app.state.pool = FakePool()
        credentials = HTTPAuthorizationCredentials(
            scheme="Bearer", credentials="   "
        )
        with self.assertRaises(HTTPException) as raised:
            await require_api_key(make_request(), credentials=credentials)
        self.assertEqual(raised.exception.status_code, 401)

    async def test_unknown_key_returns_401_without_quota_check(self):
        pool = FakePool(key_row=None)
        app.state.pool = pool
        credentials = HTTPAuthorizationCredentials(
            scheme="Bearer", credentials=RAW_KEY
        )
        with self.assertRaises(HTTPException) as raised:
            await require_api_key(make_request(), credentials=credentials)
        self.assertEqual(raised.exception.status_code, 401)
        self.assertEqual(len(pool.fetchrow_calls), 1)

    async def test_origin_allowlist_is_case_and_trailing_slash_normalized(self):
        pool = FakePool(
            key_row=active_key_row(["https://Customer.Example/"]),
            quota_row=allowed_quota_row(),
        )
        app.state.pool = pool
        credentials = HTTPAuthorizationCredentials(
            scheme="Bearer", credentials=RAW_KEY
        )

        result = await require_api_key(
            make_request("https://customer.example/"), credentials=credentials
        )

        self.assertEqual(result.id, "key-123")
        self.assertEqual(result.user_id, "user-123")
        self.assertEqual(len(pool.fetchrow_calls), 2)
        self.assertEqual(len(pool.execute_calls), 1)

    async def test_missing_origin_is_rejected_when_key_has_allowlist(self):
        pool = FakePool(key_row=active_key_row(["https://customer.example"]))
        app.state.pool = pool
        credentials = HTTPAuthorizationCredentials(
            scheme="Bearer", credentials=RAW_KEY
        )

        with self.assertRaises(HTTPException) as raised:
            await require_api_key(make_request(), credentials=credentials)

        self.assertEqual(raised.exception.status_code, 403)
        self.assertEqual(len(pool.fetchrow_calls), 1)
        self.assertEqual(pool.execute_calls, [])

    async def test_unlisted_origin_is_rejected_before_quota_check(self):
        pool = FakePool(key_row=active_key_row(["https://customer.example"]))
        app.state.pool = pool
        credentials = HTTPAuthorizationCredentials(
            scheme="Bearer", credentials=RAW_KEY
        )

        with self.assertRaises(HTTPException) as raised:
            await require_api_key(
                make_request("https://attacker.example"), credentials=credentials
            )

        self.assertEqual(raised.exception.status_code, 403)
        self.assertEqual(len(pool.fetchrow_calls), 1)
        self.assertEqual(pool.execute_calls, [])

    async def test_allowed_key_without_origin_allowlist_can_be_used_without_origin(self):
        pool = FakePool(
            key_row=active_key_row([]),
            quota_row=allowed_quota_row(),
        )
        app.state.pool = pool
        credentials = HTTPAuthorizationCredentials(
            scheme="Bearer", credentials=RAW_KEY
        )

        result = await require_api_key(make_request(), credentials=credentials)

        self.assertEqual(result.id, "key-123")
        self.assertEqual(len(pool.fetchrow_calls), 2)

    async def test_quota_denial_returns_429_and_does_not_update_last_used(self):
        pool = FakePool(
            key_row=active_key_row(),
            quota_row={
                "allowed": False,
                "reason": "daily",
                "reset_at": None,
                "remaining": 0,
                "rate_limit": 60,
            },
        )
        app.state.pool = pool
        credentials = HTTPAuthorizationCredentials(
            scheme="Bearer", credentials=RAW_KEY
        )

        with self.assertRaises(HTTPException) as raised:
            await require_api_key(make_request(), credentials=credentials)

        self.assertEqual(raised.exception.status_code, 429)
        self.assertEqual(raised.exception.detail["limit_type"], "daily")
        self.assertIn("purchase_url", raised.exception.detail)
        self.assertEqual(pool.execute_calls, [])

    async def test_allowed_request_updates_last_used_and_returns_quota_values(self):
        pool = FakePool(
            key_row=active_key_row(),
            quota_row=allowed_quota_row(),
        )
        app.state.pool = pool
        credentials = HTTPAuthorizationCredentials(
            scheme="Bearer", credentials=RAW_KEY
        )

        result = await require_api_key(make_request(), credentials=credentials)

        self.assertEqual(result.rate_limit_per_minute, 60)
        self.assertEqual(result.access_mode, "customer")
        self.assertEqual(len(pool.execute_calls), 1)
        self.assertEqual(pool.execute_calls[0][1], ("key-123",))

    async def test_missing_database_pool_returns_503(self):
        if hasattr(app.state, "pool"):
            delattr(app.state, "pool")
        credentials = HTTPAuthorizationCredentials(
            scheme="Bearer", credentials=RAW_KEY
        )

        with self.assertRaises(HTTPException) as raised:
            await require_api_key(make_request(), credentials=credentials)

        self.assertEqual(raised.exception.status_code, 503)


    async def test_monthly_quota_denial_returns_retry_and_purchase_headers(self):
        from datetime import datetime, timedelta, timezone

        reset_at = datetime.now(timezone.utc) + timedelta(seconds=90)
        pool = FakePool(
            key_row=active_key_row(),
            quota_row={
                "allowed": False,
                "reason": "monthly",
                "reset_at": reset_at,
                "remaining": 0,
                "rate_limit": 45,
            },
        )
        app.state.pool = pool
        credentials = HTTPAuthorizationCredentials(
            scheme="Bearer", credentials=RAW_KEY
        )

        with self.assertRaises(HTTPException) as raised:
            await require_api_key(make_request(), credentials=credentials)

        error = raised.exception
        self.assertEqual(error.status_code, 429)
        self.assertEqual(error.detail["limit_type"], "monthly")
        self.assertEqual(error.detail["purchase_url"], "https://client.thangdc.com")
        self.assertEqual(error.headers["X-RateLimit-Remaining"], "0")
        self.assertEqual(error.headers["X-RateLimit-Limit"], "45")
        retry_after = int(error.headers["Retry-After"])
        self.assertGreaterEqual(retry_after, 1)
        self.assertLessEqual(retry_after, 90)
        self.assertEqual(pool.execute_calls, [])

    async def test_minute_quota_denial_does_not_offer_purchase_url(self):
        from datetime import datetime, timedelta, timezone

        reset_at = datetime.now(timezone.utc) + timedelta(seconds=60)
        pool = FakePool(
            key_row=active_key_row(),
            quota_row={
                "allowed": False,
                "reason": "minute",
                "reset_at": reset_at,
                "remaining": 0,
                "rate_limit": 30,
            },
        )
        app.state.pool = pool
        credentials = HTTPAuthorizationCredentials(
            scheme="Bearer", credentials=RAW_KEY
        )

        with self.assertRaises(HTTPException) as raised:
            await require_api_key(make_request(), credentials=credentials)

        error = raised.exception
        self.assertEqual(error.status_code, 429)
        self.assertEqual(error.detail["limit_type"], "minute")
        self.assertNotIn("purchase_url", error.detail)
        self.assertEqual(error.headers["X-RateLimit-Limit"], "30")
        self.assertGreaterEqual(int(error.headers["Retry-After"]), 1)
        self.assertEqual(pool.execute_calls, [])

    async def test_missing_quota_rpc_row_returns_safe_429_without_purchase_url(self):
        pool = FakePool(key_row=active_key_row(), quota_row=None)
        app.state.pool = pool
        credentials = HTTPAuthorizationCredentials(
            scheme="Bearer", credentials=RAW_KEY
        )

        with self.assertRaises(HTTPException) as raised:
            await require_api_key(make_request(), credentials=credentials)

        error = raised.exception
        self.assertEqual(error.status_code, 429)
        self.assertEqual(error.detail["limit_type"], "quota_unavailable")
        self.assertNotIn("purchase_url", error.detail)
        self.assertNotIn("Retry-After", error.headers)
        self.assertEqual(pool.execute_calls, [])


if __name__ == "__main__":
    unittest.main()
