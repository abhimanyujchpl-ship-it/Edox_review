import asyncio
import unittest
from types import SimpleNamespace
from unittest.mock import patch

import httpx
from starlette.requests import Request

from app.modules.tracker.api import tracker_proxy


def make_request(
    *,
    method: str = "GET",
    path: str = "/api/tracker",
    query_string: bytes = b"",
    headers: dict[str, str] | None = None,
    body: bytes = b"",
) -> Request:
    raw_headers = [
        (key.lower().encode("latin-1"), value.encode("latin-1"))
        for key, value in (headers or {}).items()
    ]
    scope = {
        "type": "http",
        "method": method,
        "path": path,
        "query_string": query_string,
        "headers": raw_headers,
    }

    async def receive() -> dict[str, object]:
        return {"type": "http.request", "body": body, "more_body": False}

    return Request(scope, receive)


class FakeAsyncClient:
    instances: list["FakeAsyncClient"] = []

    def __init__(self, *, timeout: httpx.Timeout, follow_redirects: bool) -> None:
        self.timeout = timeout
        self.follow_redirects = follow_redirects
        self.calls: list[dict[str, object]] = []
        FakeAsyncClient.instances.append(self)

    async def __aenter__(self) -> "FakeAsyncClient":
        return self

    async def __aexit__(self, exc_type, exc, traceback) -> bool:
        return False

    async def request(self, **kwargs) -> httpx.Response:
        self.calls.append(kwargs)
        return httpx.Response(
            status_code=207,
            content=b'{"ok":true}',
            headers={
                "content-type": "application/json",
                "cache-control": "no-store",
                "x-sidecar-internal": "must-not-forward",
            },
        )


class TrackerProxyContractTests(unittest.TestCase):
    def setUp(self) -> None:
        FakeAsyncClient.instances = []

    def settings(self) -> SimpleNamespace:
        return SimpleNamespace(
            TRACKER_BASE_URL="http://127.0.0.1:5201/api",
            TRACKER_GATEWAY_TOKEN="server-tracker-token",
            TRACKER_TIMEOUT_SECONDS=12.0,
        )

    def test_upstream_base_url_candidates_keep_localhost_fallbacks(self) -> None:
        with patch.object(tracker_proxy, "get_settings", return_value=self.settings()):
            self.assertEqual(
                tracker_proxy._get_upstream_base_urls(),
                [
                    "http://127.0.0.1:5201/api",
                    "http://localhost:5201/api",
                    "http://host.docker.internal:5201/api",
                ],
            )

    def test_forward_headers_inject_platform_gateway_token_and_preserve_auth_context(self) -> None:
        request = make_request(
            headers={
                "Authorization": "Bearer user-token",
                "x-license-id": "42",
                "x-platform-gateway-token": "client-supplied-token",
                "Host": "127.0.0.1:8116",
                "Content-Length": "99",
                "Connection": "keep-alive",
            }
        )

        with patch.object(tracker_proxy, "get_settings", return_value=self.settings()):
            headers = tracker_proxy._build_forward_headers(request)

        self.assertEqual(headers["authorization"], "Bearer user-token")
        self.assertEqual(headers["x-license-id"], "42")
        self.assertEqual(headers["x-platform-gateway-token"], "server-tracker-token")
        self.assertNotIn("host", headers)
        self.assertNotIn("content-length", headers)
        self.assertNotIn("connection", headers)

    def test_forward_request_preserves_tracker_contract_while_filtering_response_headers(self) -> None:
        request = make_request(
            method="POST",
            path="/api/tracker/entities",
            query_string=b"status=all&status=active",
            headers={
                "Authorization": "Bearer user-token",
                "x-license-id": "42",
                "x-platform-gateway-token": "client-supplied-token",
                "Content-Type": "application/json",
            },
            body=b'{"entity_name":"Example"}',
        )

        with (
            patch.object(tracker_proxy, "get_settings", return_value=self.settings()),
            patch.object(tracker_proxy.httpx, "AsyncClient", FakeAsyncClient),
        ):
            response = asyncio.run(tracker_proxy._forward_request(request, "entities"))

        self.assertEqual(response.status_code, 207)
        self.assertEqual(response.body, b'{"ok":true}')
        self.assertEqual(response.headers["content-type"], "application/json")
        self.assertEqual(response.headers["cache-control"], "no-store")
        self.assertNotIn("x-sidecar-internal", response.headers)

        self.assertEqual(len(FakeAsyncClient.instances), 1)
        client = FakeAsyncClient.instances[0]
        self.assertTrue(client.follow_redirects)
        self.assertEqual(len(client.calls), 1)

        call = client.calls[0]
        self.assertEqual(call["method"], "POST")
        self.assertEqual(call["url"], "http://127.0.0.1:5201/api/entities")
        self.assertEqual(call["params"], [("status", "all"), ("status", "active")])
        self.assertEqual(call["content"], b'{"entity_name":"Example"}')

        headers = call["headers"]
        self.assertEqual(headers["authorization"], "Bearer user-token")
        self.assertEqual(headers["x-license-id"], "42")
        self.assertEqual(headers["x-platform-gateway-token"], "server-tracker-token")


if __name__ == "__main__":
    unittest.main()
