import json
import unittest

from fastapi import FastAPI
from fastapi.testclient import TestClient

from app.core.database import get_db
from app.modules.compliance.api import form26as_native
from app.modules.compliance.services.form26as_state import empty_state


class FakeMappings:
    def __init__(self, rows):
        self._rows = rows

    def all(self):
        return self._rows


class FakeResult:
    def __init__(self, rows=None):
        self._rows = rows or []

    def mappings(self):
        return FakeMappings(self._rows)


class FakeDb:
    def __init__(self, state=None):
        self.state = state if state is not None else empty_state()
        self.commits = 0

    def execute(self, statement, params=None):
        sql = " ".join(str(statement).split()).lower()
        params = params or {}
        if sql.startswith("create table if not exists"):
            return FakeResult()
        if "select data from" in sql:
            return FakeResult([{"data": self.state}])
        if "insert into" in sql and "data" in params:
            self.state = json.loads(params["data"])
            return FakeResult()
        raise AssertionError(f"Unexpected SQL in 26AS native route test: {sql}")

    def commit(self):
        self.commits += 1


class Form26ASNativeRoutesTests(unittest.TestCase):
    def make_client(self, db: FakeDb) -> TestClient:
        app = FastAPI()
        app.include_router(form26as_native.router)

        def _override_get_db():
            yield db

        app.dependency_overrides[get_db] = _override_get_db
        return TestClient(app)

    def test_health_and_dashboard_are_served_natively_from_state(self):
        state = empty_state()
        state["clients"] = [{"id": "C1", "archived": False}, {"id": "C2", "archived": True}]
        state["clientYears"] = [
            {"id": "Y1", "clientId": "C1", "status": "Portal Pending"},
            {"id": "Y2", "clientId": "C1", "status": "Completed"},
        ]
        state["form26ASData"] = [{"clientId": "C1", "tds_deposited": "125.50"}]
        state["booksDataEntries"] = [{"clientId": "C1", "tds_receivable_amount": "75.25"}]
        state["mismatches"] = [{"clientId": "C1", "riskLevel": "High"}]
        state["clientQueries"] = [{"clientId": "C1", "status": "Open"}]
        state["auditLogs"] = [{"id": "A1", "clientId": "C1"}]

        client = self.make_client(FakeDb(state))

        self.assertEqual(
            client.get("/api/compliance_26as/health").json(),
            {"module": "TaxLens 26AS", "ok": True, "backend": "platform"},
        )
        dashboard = client.get("/api/compliance_26as/dashboard?clientId=C1").json()

        self.assertEqual(dashboard["totalClients"], 1)
        self.assertEqual(dashboard["clientsPending26AS"], 1)
        self.assertEqual(dashboard["completed"], 1)
        self.assertEqual(dashboard["highRiskMismatches"], 1)
        self.assertEqual(dashboard["total26AS"], 125.5)
        self.assertEqual(dashboard["totalBooks"], 75.25)
        self.assertEqual(dashboard["pendingClientQueries"], 1)
        self.assertEqual(dashboard["recentActivity"], [{"id": "A1", "clientId": "C1"}])

    def test_client_and_year_mutations_preserve_state_and_audit(self):
        db = FakeDb(empty_state())
        client = self.make_client(db)

        created = client.post(
            "/api/compliance_26as/clients",
            json={"name": "Acme", "pan": "ABCDE1234F"},
            headers={"x-user-id": "sai"},
        )
        self.assertEqual(created.status_code, 201)
        client_id = created.json()["id"]
        self.assertEqual(db.state["clients"][0]["name"], "Acme")
        self.assertFalse(db.state["clients"][0]["archived"])
        self.assertEqual(db.state["auditLogs"][0]["action"], "ADD_CLIENT")

        updated = client.patch(f"/api/compliance_26as/clients/{client_id}", json={"name": "Acme Updated"})
        self.assertEqual(updated.status_code, 200)
        self.assertEqual(updated.json()["name"], "Acme Updated")
        self.assertEqual(db.state["auditLogs"][-1]["action"], "UPDATE_CLIENT")

        year = client.post(
            "/api/compliance_26as/years",
            json={"clientId": client_id, "financialYear": "2025-26"},
        )
        self.assertEqual(year.status_code, 201)
        self.assertEqual(year.json()["assessmentYear"], "2026-27")

        duplicate_year = client.post(
            "/api/compliance_26as/years",
            json={"clientId": client_id, "financialYear": "2025/26"},
        )
        self.assertEqual(duplicate_year.status_code, 201)
        self.assertEqual(duplicate_year.json()["id"], year.json()["id"])

    def test_client_room_documents_users_and_notifications(self):
        state = empty_state()
        state["clients"] = [{"id": "C1", "name": "Acme"}]
        state["clientYears"] = [{"id": "Y1", "clientId": "C1"}]
        state["uploadedDocuments"] = [{"id": "D1", "clientId": "C1", "archived": False}]
        state["users"] = [{"id": "U1", "name": "Old"}]
        state["notifications"] = [{"id": "N1", "read": False}]
        db = FakeDb(state)
        client = self.make_client(db)

        room = client.get("/api/compliance_26as/client-room/C1")
        self.assertEqual(room.status_code, 200)
        self.assertEqual(room.json()["client"]["id"], "C1")
        self.assertEqual(len(room.json()["pendingDocuments"]), 1)

        query = client.post("/api/compliance_26as/client-room/query", json={"clientId": "C1", "message": "Need docs"})
        self.assertEqual(query.status_code, 201)
        self.assertEqual(query.json()["status"], "Open")
        self.assertEqual(db.state["notifications"][-1]["title"], "New Client Query")

        reply = client.patch(
            f"/api/compliance_26as/client-room/query/{query.json()['id']}/reply",
            json={"reply": {"message": "Sent"}, "status": "Closed"},
        )
        self.assertEqual(reply.json()["status"], "Closed")
        self.assertEqual(reply.json()["replies"], [{"message": "Sent"}])

        archived = client.patch("/api/compliance_26as/documents/D1/archive")
        self.assertTrue(archived.json()["archived"])
        self.assertEqual(db.state["auditLogs"][-1]["action"], "ARCHIVE_DOCUMENT")

        tag = client.post("/api/compliance_26as/documents/D1/tags", json={"tag": "support"})
        self.assertEqual(tag.status_code, 201)
        self.assertEqual(client.get("/api/compliance_26as/documents/D1/tags").json()[0]["tag"], "support")

        user = client.patch("/api/compliance_26as/users/U1", json={"name": "New"})
        self.assertEqual(user.json()["name"], "New")

        notification = client.patch("/api/compliance_26as/notifications/N1/read")
        self.assertTrue(notification.json()["read"])

    def test_not_found_payload_matches_sidecar_shape(self):
        response = self.make_client(FakeDb(empty_state())).get("/api/compliance_26as/client-room/missing")

        self.assertEqual(response.status_code, 404)
        self.assertEqual(response.json(), {"error": "Client not found"})


if __name__ == "__main__":
    unittest.main()
