import unittest
from types import SimpleNamespace
from unittest.mock import patch

import httpx
from fastapi import FastAPI
from fastapi.testclient import TestClient

from app.core.database import get_db
from app.core.security import LocalAuthUser, get_current_user
from app.modules.tracker.api import tracker_proxy


ENTITY_ID = "11111111-1111-4111-8111-111111111111"


def compact_sql(statement) -> str:
    return " ".join(str(statement).split())


class FakeMappings:
    def __init__(self, rows):
        self._rows = rows

    def all(self):
        return self._rows


class FakeResult:
    def __init__(self, rows):
        self._rows = rows

    def mappings(self):
        return FakeMappings(self._rows)


class FakeDb:
    def __init__(self, handler):
        self.handler = handler
        self.calls = []

    def execute(self, statement, params=None):
        text = compact_sql(statement)
        params = params or {}
        self.calls.append((text, params))
        rows = self.handler(text, params)
        if rows is None:
            raise AssertionError(f"Unexpected SQL in tracker native route test: {text}")
        return FakeResult(rows)


class FakeAsyncClient:
    instances = []

    def __init__(self, *, timeout, follow_redirects):
        self.timeout = timeout
        self.follow_redirects = follow_redirects
        self.calls = []
        FakeAsyncClient.instances.append(self)

    async def __aenter__(self):
        return self

    async def __aexit__(self, exc_type, exc, traceback):
        return False

    async def request(self, **kwargs):
        self.calls.append(kwargs)
        return httpx.Response(status_code=202, json={"proxied": True})


class TrackerNativeRoutesTests(unittest.TestCase):
    def make_user(self, *, role: str = "ADMIN", license_id: int | None = 101) -> LocalAuthUser:
        return LocalAuthUser(
            id=7,
            username="sai",
            email="sai@example.com",
            full_name="Sai",
            role=role,
            is_active=True,
            license_id=license_id,
            workspace_id=license_id,
            workspace_role="admin",
            license_is_active=True,
        )

    def make_client(self, db: FakeDb | None = None, user: LocalAuthUser | None = None) -> TestClient:
        app = FastAPI()
        app.include_router(tracker_proxy.router)

        def _override_get_db():
            if db is None:
                raise AssertionError("Tracker native route test did not provide a fake DB")
            yield db

        def _override_current_user():
            return user or self.make_user()

        app.dependency_overrides[get_db] = _override_get_db
        app.dependency_overrides[get_current_user] = _override_current_user
        return TestClient(app)

    def test_health_and_ping_are_served_natively_without_sidecar(self):
        client = self.make_client()
        with patch.object(
            tracker_proxy,
            "get_settings",
            return_value=SimpleNamespace(TRACKER_BASE_URL="http://127.0.0.1:5201/api"),
        ):
            health_response = client.get("/api/tracker/health")
            ping_response = client.get("/api/tracker/ping")

        self.assertEqual(health_response.status_code, 200)
        self.assertEqual(health_response.json(), {"status": "ok", "module": "tracker", "port": 5201})
        self.assertEqual(ping_response.status_code, 200)
        self.assertEqual(ping_response.json(), {"message": "Tracker backend reachable via platform proxy."})

    def test_entities_are_served_from_platform_database_with_status_alias(self):
        def handler(sql, params):
            if "FROM tracker_entities" in sql and "lower(trim" in sql:
                self.assertEqual(params, {"license_id": 101, "status": "active"})
                return [
                    {
                        "id": ENTITY_ID,
                        "license_id": 101,
                        "entity_name": "Example Entity",
                        "entity_code": "EX",
                        "financial_year": "2025-26",
                        "status": "active",
                        "created_by": 7,
                        "created_at": "2026-01-01T00:00:00Z",
                        "updated_at": "2026-01-02T00:00:00Z",
                    }
                ]
            return None

        db = FakeDb(handler)
        response = self.make_client(db).get("/api/tracker/entities?status=active")

        self.assertEqual(response.status_code, 200, response.text)
        self.assertEqual(response.headers["x-entity-can-manage"], "true")
        self.assertEqual(response.json()[0]["id"], ENTITY_ID)
        self.assertEqual(response.json()[0]["license_id"], 101)
        self.assertEqual(len(db.calls), 1)

    def test_dashboard_is_served_natively_and_sorts_activity(self):
        def handler(sql, params):
            if "FROM tracker_entities" in sql and "LIMIT 1" in sql:
                self.assertEqual(params, {"entity_id": ENTITY_ID, "license_id": 101})
                return [{"exists": 1}]
            if "COUNT(*)::int AS records" in sql and "FROM tracker_rents" in sql:
                self.assertEqual(params, {"entity_id": ENTITY_ID})
                return [{"records": 2, "pending": 1, "value": "24000.00"}]
            if "COUNT(*)::int AS records" in sql and "FROM tracker_module_records" in sql:
                module_key = params["module_key"]
                return [
                    {
                        "records": 1 if module_key == "insurance" else 0,
                        "pending": 0,
                        "value": "1200.00" if module_key == "insurance" else "0",
                    }
                ]
            if "AS activity_time" in sql and "FROM tracker_rents" in sql:
                return [
                    {
                        "activity_time": "2026-03-01T10:00:00Z",
                        "module_type": "rent",
                        "action": "Rent record created",
                        "title": "Rent Party",
                    }
                ]
            if "AS activity_time" in sql and "FROM tracker_module_records" in sql:
                return [
                    {
                        "activity_time": "2026-03-02T10:00:00Z",
                        "module_type": "insurance",
                        "action": "Insurance record created",
                        "title": "POL-1",
                    }
                ] if params["module_key"] == "insurance" else []
            return None

        response = self.make_client(FakeDb(handler)).get(f"/api/tracker/dashboard?entity_id={ENTITY_ID}")

        self.assertEqual(response.status_code, 200, response.text)
        payload = response.json()
        self.assertEqual(payload["summary"]["rent"], {"records": 2, "pending": 1, "amount": 24000})
        self.assertEqual(payload["summary"]["insurance"], {"records": 1, "pending": 0, "amount": 1200})
        self.assertEqual(payload["activity"][0]["module_type"], "insurance")
        self.assertEqual(payload["activity"][1]["module_type"], "rent")

    def test_write_routes_still_fall_back_to_sidecar_proxy(self):
        FakeAsyncClient.instances = []
        client = self.make_client()
        settings = SimpleNamespace(
            TRACKER_BASE_URL="http://127.0.0.1:5201/api",
            TRACKER_GATEWAY_TOKEN="server-token",
            TRACKER_TIMEOUT_SECONDS=9.0,
        )

        with (
            patch.object(tracker_proxy, "get_settings", return_value=settings),
            patch.object(tracker_proxy.httpx, "AsyncClient", FakeAsyncClient),
        ):
            response = client.post(
                "/api/tracker/entities",
                headers={"x-platform-gateway-token": "client-token", "authorization": "Bearer user-token"},
                json={"entity_name": "New Entity"},
            )

        self.assertEqual(response.status_code, 202)
        self.assertEqual(response.json(), {"proxied": True})
        self.assertEqual(len(FakeAsyncClient.instances), 1)
        call = FakeAsyncClient.instances[0].calls[0]
        self.assertEqual(call["method"], "POST")
        self.assertEqual(call["url"], "http://127.0.0.1:5201/api/entities")
        self.assertEqual(call["headers"]["x-platform-gateway-token"], "server-token")
        self.assertEqual(call["headers"]["authorization"], "Bearer user-token")


if __name__ == "__main__":
    unittest.main()
