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

    def test_profile_upload_config_commit_and_list_are_native(self):
        db = FakeDb(empty_state())
        client = self.make_client(db)

        committed = client.post(
            "/api/compliance_26as/profile/upload-config/commit",
            json={
                "entity_id": "E1",
                "entity_name": "Acme Ltd",
                "entity_pan": "abcde1234f",
                "rows": [
                    {
                        "source": "tally",
                        "upload_mode": "books_template",
                        "has_multiple_branches": "yes",
                        "branch_name": "Bengaluru",
                    }
                ],
            },
            headers={"x-user-id": "sai"},
        )

        self.assertEqual(committed.status_code, 200)
        body = committed.json()
        self.assertEqual(body["created"], 1)
        self.assertEqual(body["database_rows"], 1)
        self.assertTrue(body["persisted"])
        self.assertEqual(body["rows"][0]["entity_pan"], "ABCDE1234F")
        self.assertEqual(body["rows"][0]["payload"]["branch_name"], "Bengaluru")
        self.assertEqual(db.state["auditLogs"][-1]["action"], "PROFILE_UPLOAD_CONFIG_CREATE")

        listed = client.get("/api/compliance_26as/profile/upload-config?entity_id=E1")

        self.assertEqual(listed.status_code, 200)
        self.assertEqual(listed.json()["entity_id"], "E1")
        self.assertEqual(listed.json()["rows"][0]["record_key"], body["rows"][0]["record_key"])

    def test_profile_customer_template_preview_commit_and_delete_are_native(self):
        db = FakeDb(empty_state())
        client = self.make_client(db)

        template = client.get("/api/compliance_26as/profile/customers/template?format=csv")
        self.assertEqual(template.status_code, 200)
        self.assertIn("text/csv", template.headers["content-type"])
        self.assertIn('"Customer Name","PAN","TAN","Ledgers"', template.text)

        preview = client.post(
            "/api/compliance_26as/profile/customers/upload-preview",
            data={"entity_id": "E1"},
            files={
                "file": (
                    "customers.csv",
                    b"Customer Name,PAN,TAN,Ledgers\n"
                    b"Acme Customer,ABCDE1234F,ABCD12345E,Sales\n"
                    b"Duplicate PAN,ABCDE1234F,BCDE12345F,Sales\n",
                    "text/csv",
                )
            },
        )

        self.assertEqual(preview.status_code, 200)
        preview_body = preview.json()
        self.assertEqual(preview_body["total_rows"], 2)
        self.assertEqual(preview_body["valid_rows"], 1)
        self.assertEqual(preview_body["invalid_rows"], 1)
        self.assertEqual(preview_body["preview_rows"][0]["status"], "valid")
        self.assertIn("Duplicate PAN ABCDE1234F", preview_body["errors"][0]["message"])

        committed = client.post(
            "/api/compliance_26as/profile/customers/commit-summary",
            json={
                "entity_id": "E1",
                "entity_name": "Acme Ltd",
                "items": [
                    {
                        "row": {
                            "Customer Name": "Acme Customer",
                            "PAN": "ABCDE1234F",
                            "TAN": "ABCD12345E",
                            "Ledgers": "Sales",
                        }
                    }
                ],
            },
            headers={"x-user-id": "sai"},
        )

        self.assertEqual(committed.status_code, 200)
        committed_body = committed.json()
        self.assertEqual(committed_body["created"], 1)
        self.assertEqual(committed_body["database_rows"], 1)
        customer_id = committed_body["rows"][0]["id"]
        self.assertEqual(db.state["auditLogs"][-1]["action"], "CUSTOMER_PROFILE_CREATE")

        listed = client.get("/api/compliance_26as/profile/customers?entity_id=E1")
        self.assertEqual(listed.json()["rows"][0]["customer_name"], "Acme Customer")

        deleted = client.post(
            "/api/compliance_26as/profile/customers/commit-summary",
            json={"entity_id": "E1", "items": [{"id": customer_id, "category": "deleted"}]},
        )

        self.assertEqual(deleted.status_code, 200)
        self.assertEqual(deleted.json()["deleted"], 1)
        self.assertEqual(deleted.json()["database_rows"], 0)
        self.assertEqual(db.state["auditLogs"][-1]["action"], "CUSTOMER_PROFILE_DELETE")


if __name__ == "__main__":
    unittest.main()
