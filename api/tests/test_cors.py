"""Regression tests for customer-domain CORS preflight handling."""

import unittest

from starlette.datastructures import Headers
from starlette.middleware.cors import CORSMiddleware

from app.main import CORS_ORIGIN_REGEX


class CustomerCorsTests(unittest.TestCase):
    def setUp(self):
        self.middleware = CORSMiddleware(
            app=lambda scope, receive, send: None,
            allow_origins=[],
            allow_origin_regex=CORS_ORIGIN_REGEX,
            allow_credentials=False,
            allow_methods=["POST", "GET", "OPTIONS"],
            allow_headers=["Authorization", "Content-Type"],
        )

    def test_arbitrary_customer_https_origin_is_allowed(self):
        self.assertTrue(self.middleware.is_allowed_origin("https://customer.example"))

    def test_local_http_development_origin_is_allowed(self):
        self.assertTrue(self.middleware.is_allowed_origin("http://localhost:5173"))

    def test_null_origin_is_not_allowed(self):
        self.assertFalse(self.middleware.is_allowed_origin("null"))

    def test_origin_with_path_is_not_allowed(self):
        self.assertFalse(self.middleware.is_allowed_origin("https://customer.example/path"))

    def test_preflight_reflects_origin_without_credentials(self):
        origin = "https://customer.example"
        response = self.middleware.preflight_response(
            Headers(
                {
                    "Origin": origin,
                    "Access-Control-Request-Method": "POST",
                    "Access-Control-Request-Headers": "authorization,content-type",
                }
            )
        )
        self.assertEqual(response.status_code, 200)
        self.assertEqual(response.headers["access-control-allow-origin"], origin)
        self.assertNotIn("access-control-allow-credentials", response.headers)
        self.assertIn("Origin", response.headers.get("vary", ""))

    def test_null_origin_preflight_is_rejected(self):
        response = self.middleware.preflight_response(
            Headers(
                {
                    "Origin": "null",
                    "Access-Control-Request-Method": "POST",
                }
            )
        )
        self.assertEqual(response.status_code, 400)


if __name__ == "__main__":
    unittest.main()
