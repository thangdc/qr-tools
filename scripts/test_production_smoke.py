"""Offline contract tests: no network or production services."""
import http.client
import unittest
from unittest.mock import Mock, patch

import production_smoke as smoke


def cors(*, status=200, origin=smoke.ORIGIN, methods="GET, POST, OPTIONS",
         headers="Content-Type, Authorization", extra=()):
    return smoke.Response(status, (
        ("Access-Control-Allow-Origin", origin),
        ("Access-Control-Allow-Methods", methods),
        ("Access-Control-Allow-Headers", headers),
        ("Vary", "Origin"), *extra,
    ))


class CorsTests(unittest.TestCase):
    def test_valid(self):
        smoke.validate_cors(cors())

    def test_header_case_whitespace_and_split_lists(self):
        smoke.validate_cors(smoke.Response(200, (
            ("access-control-allow-origin", f" {smoke.ORIGIN} "),
            ("ACCESS-CONTROL-ALLOW-METHODS", "GET, POST"),
            ("Access-Control-Allow-Headers", "AUTHORIZATION"),
            ("access-control-allow-headers", " content-type "),
            ("vary", "Accept-Encoding, ORIGIN"),
        )))

    def test_exact_origin_required(self):
        for origin in ("*", "null", smoke.ORIGIN + ".evil.invalid", smoke.ORIGIN + "/"):
            with self.subTest(origin=origin), self.assertRaises(smoke.SmokeError):
                smoke.validate_cors(cors(origin=origin))

    def test_duplicate_origin_rejected(self):
        with self.assertRaises(smoke.SmokeError):
            smoke.validate_cors(cors(extra=(("Access-Control-Allow-Origin", smoke.ORIGIN),)))

    def test_post_must_be_in_allowed_methods(self):
        for methods in ("GET", "POSTER", "post", "*"):
            with self.subTest(methods=methods), self.assertRaises(smoke.SmokeError):
                smoke.validate_cors(cors(methods=methods, extra=(("X-Debug", "POST"),)))

    def test_required_headers_are_exact_tokens(self):
        for headers in ("Content-Type", "Authorization", "X-Authorization, Content-Type", "*"):
            with self.subTest(headers=headers), self.assertRaises(smoke.SmokeError):
                smoke.validate_cors(cors(headers=headers, extra=(("X-Debug", "Authorization Content-Type"),)))

    def test_missing_allow_headers(self):
        response = cors()
        response = smoke.Response(200, tuple(h for h in response.headers
                                               if h[0] != "Access-Control-Allow-Headers"))
        with self.assertRaises(smoke.SmokeError):
            smoke.validate_cors(response)

    def test_missing_allow_origin(self):
        response = cors()
        response = smoke.Response(200, response.headers[1:])
        with self.assertRaises(smoke.SmokeError):
            smoke.validate_cors(response)

    def test_credentials_true_or_ambiguous_rejected(self):
        for value in ("true", "TRUE", "false, true", "unexpected"):
            with self.subTest(value=value), self.assertRaises(smoke.SmokeError):
                smoke.validate_cors(cors(extra=(("Access-Control-Allow-Credentials", value),)))

    def test_explicit_false_credentials_allowed(self):
        smoke.validate_cors(cors(extra=(("Access-Control-Allow-Credentials", "false"),)))

    def test_duplicate_credentials_rejected(self):
        with self.assertRaises(smoke.SmokeError):
            smoke.validate_cors(cors(extra=(("Access-Control-Allow-Credentials", "false"),
                                             ("access-control-allow-credentials", "true"))))

    def test_vary_origin_required(self):
        response = cors()
        response = smoke.Response(200, tuple(h for h in response.headers if h[0] != "Vary"))
        with self.assertRaises(smoke.SmokeError):
            smoke.validate_cors(response)

    def test_non_200_and_redirect(self):
        for status in (204, 302, 400, 500):
            with self.subTest(status=status), self.assertRaises(smoke.SmokeError):
                smoke.validate_cors(cors(status=status))


class HealthTests(unittest.TestCase):
    def check(self, body, status=200, content_type="application/json"):
        smoke.validate_health(smoke.Response(status, (("Content-Type", content_type),), body))

    def test_valid(self):
        self.check(b'{"status":"ok","version":"v1"}', content_type="application/json; charset=utf-8")

    def test_invalid_payloads(self):
        for body in (b'not json', b'[]', b'{"status":"ok"}',
                     b'{"status":"ok","version":true}', b'{"status":"ok","version":"v2"}',
                     b'{"status":"down","version":"v1"}'):
            with self.subTest(body=body), self.assertRaises(smoke.SmokeError):
                self.check(body)

    def test_wrong_media_or_status(self):
        for status, media in ((302, "application/json"), (200, "text/html")):
            with self.subTest(status=status, media=media), self.assertRaises(smoke.SmokeError):
                self.check(b'{"status":"ok","version":"v1"}', status, media)


class FrontendTests(unittest.TestCase):
    def test_valid(self):
        smoke.validate_frontend(smoke.Response(200, (("content-type", "text/html; charset=UTF-8"),),
                                             b"<!DOCTYPE html><html></html>"))

    def test_invalid_or_redirect(self):
        for status, media, body in ((200, "application/json", b'{"html":"<html>"}'),
                                    (200, "text/html", b""),
                                    (200, "text/html", b"error <html>"),
                                    (302, "text/html", b"<html>")):
            with self.subTest(status=status, media=media, body=body), self.assertRaises(smoke.SmokeError):
                smoke.validate_frontend(smoke.Response(status, (("Content-Type", media),), body))


class TransportTests(unittest.TestCase):
    def test_fixed_readonly_probes(self):
        probes = smoke.probes()
        self.assertEqual(len(probes), 6)
        self.assertEqual({p.host for p in probes}, set(smoke.API_HOSTS + smoke.FRONTEND_HOSTS))
        self.assertTrue(all((p.method, p.path) in {("GET", "/health"), ("OPTIONS", "/v1/scan"),
                                                  ("GET", "/")} for p in probes))

    def test_arbitrary_host_or_method_rejected_before_connecting(self):
        with patch.object(http.client, "HTTPSConnection") as connect:
            for p in (smoke.Probe("unknown.invalid", "GET", "/", smoke.validate_frontend),
                      smoke.Probe(smoke.API_HOSTS[0], "POST", "/v1/scan", smoke.validate_cors)):
                with self.assertRaises(smoke.SmokeError):
                    smoke.fetch(p)
            connect.assert_not_called()

    def test_options_sends_no_secret_or_business_post(self):
        probe = smoke.probes()[1]
        with patch.object(http.client, "HTTPSConnection") as connect:
            c = connect.return_value
            r = c.getresponse.return_value
            r.status = 200
            r.read.return_value = b""
            r.getheaders.return_value = list(cors().headers)
            smoke.fetch(probe)
            args, kwargs = c.request.call_args
            self.assertEqual(args, ("OPTIONS", "/v1/scan"))
            headers = kwargs["headers"]
            self.assertNotIn("Authorization", headers)
            self.assertNotIn("Cookie", headers)
            self.assertEqual(headers["Access-Control-Request-Method"], "POST")
            self.assertEqual(headers["Origin"], smoke.ORIGIN)
            self.assertEqual(headers["Access-Control-Request-Headers"], "authorization,content-type")
            c.close.assert_called_once()

    def test_response_size_limit(self):
        with patch.object(http.client, "HTTPSConnection") as connect:
            c = connect.return_value
            c.getresponse.return_value.read.return_value = b"x" * (smoke.MAX_BODY + 1)
            with self.assertRaises(smoke.SmokeError):
                smoke.fetch(smoke.probes()[0])
            c.close.assert_called_once()

    def test_retries_transient_status_once(self):
        f = Mock(side_effect=[smoke.Response(503, ()), cors()])
        sleep = Mock()
        smoke.run_probe(smoke.probes()[1], f, sleep)
        self.assertEqual(f.call_count, 2)
        sleep.assert_called_once_with(5)

    def test_retries_transport_once(self):
        f = Mock(side_effect=[TimeoutError(), cors()])
        smoke.run_probe(smoke.probes()[1], f, Mock())
        self.assertEqual(f.call_count, 2)

    def test_no_retry_on_invalid_contract(self):
        f = Mock(return_value=cors(origin="*"))
        with self.assertRaises(smoke.SmokeError):
            smoke.run_probe(smoke.probes()[1], f, Mock())
        f.assert_called_once()

    def test_transport_failure_redacted(self):
        f = Mock(side_effect=OSError("sensitive response"))
        with self.assertRaisesRegex(smoke.SmokeError, "^HTTPS transport failed$"):
            smoke.run_probe(smoke.probes()[1], f, Mock())
        self.assertEqual(f.call_count, 2)


if __name__ == "__main__":
    unittest.main()
