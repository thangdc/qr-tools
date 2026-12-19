"""Unauthenticated, fixed-target GET/OPTIONS monitoring; no production calls on import."""
from __future__ import annotations

from dataclasses import dataclass
import argparse
import http.client
import json
import re
import ssl
import time
from collections.abc import Callable

ORIGIN = "https://smoke-test.example"
API_HOSTS = ("qr-tools-api.onrender.com", "api.thangdc.com")
FRONTEND_HOSTS = ("qr-tools.onrender.com", "client.thangdc.com")
MAX_BODY = 2 * 1024 * 1024
TIMEOUT = 25
ATTEMPTS = 2
RETRY_STATUSES = {429, 500, 502, 503, 504}


class SmokeError(Exception):
    """A safe diagnostic (never contains a server response or credentials)."""


@dataclass(frozen=True)
class Response:
    status: int
    headers: tuple[tuple[str, str], ...]
    body: bytes = b""

    def values(self, name: str) -> list[str]:
        return [value.strip() for key, value in self.headers
                if key.lower() == name.lower()]


@dataclass(frozen=True)
class Probe:
    host: str
    method: str
    path: str
    validate: Callable[[Response], None]


def require(condition: bool, reason: str) -> None:
    if not condition:
        raise SmokeError(reason)


def single_header(response: Response, name: str) -> str:
    values = response.values(name)
    require(len(values) == 1, f"expected exactly one {name} header")
    return values[0]


def tokens(response: Response, name: str, *, lower: bool = False) -> set[str]:
    parts = {part.strip() for value in response.values(name)
             for part in value.split(",") if part.strip()}
    return {part.lower() for part in parts} if lower else parts


def media_type(response: Response) -> str:
    return single_header(response, "Content-Type").split(";", 1)[0].strip().lower()


def validate_health(response: Response) -> None:
    require(response.status == 200, "health status is not HTTP 200")
    require(media_type(response) == "application/json", "health is not JSON")
    try:
        payload = json.loads(response.body)
    except (ValueError, UnicodeError):
        raise SmokeError("health contains invalid JSON") from None
    require(isinstance(payload, dict), "health payload is not a JSON object")
    require(payload.get("status") == "ok", "health status is not ok")
    require(payload.get("version") == "v1", "health API version is not v1")


def validate_cors(response: Response) -> None:
    require(response.status == 200, "CORS status is not HTTP 200")
    require(single_header(response, "Access-Control-Allow-Origin") == ORIGIN,
            "CORS must reflect exactly the requested origin")
    require("POST" in tokens(response, "Access-Control-Allow-Methods"),
            "CORS does not allow POST")
    require({"authorization", "content-type"} <= tokens(
        response, "Access-Control-Allow-Headers", lower=True),
        "CORS is missing required allowed headers")
    credentials = response.values("Access-Control-Allow-Credentials")
    require(not credentials or credentials == ["false"],
            "CORS credentials must be disabled")
    require("origin" in tokens(response, "Vary", lower=True),
            "reflected origin must vary by Origin for caches")


def validate_frontend(response: Response) -> None:
    require(response.status == 200, "frontend status is not HTTP 200")
    require(media_type(response) == "text/html", "frontend is not HTML")
    # An actual document opening, not an arbitrary occurrence in a JSON body,
    # script or HTTP header.
    prefix = response.body[:8192].decode("utf-8-sig", errors="replace")
    require(bool(re.match(r"\s*(?:<!doctype\s+html(?:\s|>)|<html(?:\s|>))",
                          prefix, flags=re.IGNORECASE)),
            "frontend has no HTML document opening")


def probes() -> tuple[Probe, ...]:
    return tuple(
        probe
        for host in API_HOSTS
        for probe in (
            Probe(host, "GET", "/health", validate_health),
            Probe(host, "OPTIONS", "/v1/scan", validate_cors),
        )
    ) + tuple(Probe(host, "GET", "/", validate_frontend) for host in FRONTEND_HOSTS)


def fetch(probe: Probe) -> Response:
    # Defense in depth: fixed host/path/method tuples only. No redirects,
    # credentials, cookies or secrets; HTTPS certificate checks are enabled.
    require(probe in probes(), "unexpected probe target")
    headers = {"User-Agent": "QRTools-Public-Smoke/1", "Accept-Encoding": "identity"}
    if probe.method == "OPTIONS":
        headers.update({
            "Origin": ORIGIN,
            "Access-Control-Request-Method": "POST",
            "Access-Control-Request-Headers": "authorization,content-type",
        })
    connection = http.client.HTTPSConnection(
        probe.host, timeout=TIMEOUT, context=ssl.create_default_context())
    try:
        connection.request(probe.method, probe.path, headers=headers)
        result = connection.getresponse()
        body = result.read(MAX_BODY + 1)
        require(len(body) <= MAX_BODY, "response exceeds size limit")
        return Response(result.status, tuple(result.getheaders()), body)
    finally:
        connection.close()


def run_probe(probe: Probe, fetcher=fetch, sleeper=time.sleep) -> None:
    for attempt in range(ATTEMPTS):
        try:
            response = fetcher(probe)
        except (OSError, http.client.HTTPException):
            if attempt + 1 < ATTEMPTS:
                sleeper(5)
                continue
            raise SmokeError("HTTPS transport failed") from None
        if response.status in RETRY_STATUSES and attempt + 1 < ATTEMPTS:
            sleeper(5)
            continue
        # Never retry a contract failure after a successful HTTP response.
        probe.validate(response)
        return
    raise SmokeError("probe attempts exhausted")


def main() -> int:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--live", action="store_true",
                        help="explicitly run fixed public GET/OPTIONS checks")
    if not parser.parse_args().live:
        parser.error("--live is required; use unit tests for offline CI")
    failures = 0
    for probe in probes():
        label = f"{probe.method} https://{probe.host}{probe.path}"
        try:
            run_probe(probe)
        except SmokeError as error:
            print(f"FAIL {label}: {error}")
            failures += 1
        else:
            print(f"PASS {label}")
    print(f"{len(probes()) - failures}/{len(probes())} public smoke checks passed")
    return 1 if failures else 0


if __name__ == "__main__":
    raise SystemExit(main())
