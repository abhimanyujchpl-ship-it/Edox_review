import io
import json
import unittest
import zipfile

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

    def test_books_template_preview_saved_edit_export_and_delete_are_native(self):
        state = empty_state()
        state["clientYears"] = [{"id": "Y1", "clientId": "C1", "financialYear": "2025-26"}]
        state["booksDataEntries"] = [
            {
                "id": "B1",
                "clientId": "C1",
                "clientYearId": "Y1",
                "entity_id": "E1",
                "financial_year": "2025-26",
                "createdAt": "2026-01-01T00:00:00Z",
                "updatedAt": "2026-01-01T00:00:00Z",
                "accounting_date": "2026-04-01",
                "voucher_type": "Journal",
                "voucher_no": "JV-001",
                "invoice_date": "2026-04-01",
                "invoice_no": "INV-001",
                "party_name": "ABC Traders",
                "party_pan": "ABCDE1234F",
                "party_tan": "ABCD12345E",
                "taxable_value": 10000,
                "gst_amount": 1800,
                "other": 200,
                "total_invoice_amount": 12000,
                "tds_payable_amount": 1000,
                "tds_receivable_amount": 0,
                "narration": "Sample narration",
                "data_source": "edox_books",
            }
        ]
        db = FakeDb(state)
        client = self.make_client(db)

        template = client.get("/api/compliance_26as/data-dock/books/template?format=csv")
        self.assertEqual(template.status_code, 200)
        self.assertIn("text/csv", template.headers["content-type"])
        self.assertIn("Accounting date,Vch type,vch no", template.text)

        preview = client.get(
            "/api/compliance_26as/data-dock/books/preview?client_id=C1&client_year_id=Y1&entity_id=E1&financial_year=2025-26"
        )
        self.assertEqual(preview.status_code, 200)
        self.assertEqual(preview.json()["preview_source"], "saved_db")
        self.assertEqual(preview.json()["rows"][0]["_source"], "saved_db")

        listed = client.get("/api/compliance_26as/data-dock/books/saved?client_id=C1&financial_year=2025-26")
        self.assertEqual(listed.status_code, 200)
        self.assertEqual(listed.json()["total_rows"], 1)
        self.assertEqual(listed.json()["totals"]["total_invoice_amount"], 12000)

        patched = client.patch("/api/compliance_26as/data-dock/books/saved/B1", json={"party_name": "ABC Updated"})
        self.assertEqual(patched.status_code, 200)
        self.assertEqual(patched.json()["party_name"], "ABC Updated")

        exported = client.get("/api/compliance_26as/data-dock/books/export/csv?client_id=C1&financial_year=2025-26")
        self.assertEqual(exported.status_code, 200)
        self.assertIn("text/csv", exported.headers["content-type"])
        self.assertIn('"ABC Updated"', exported.text)

        deleted = client.delete("/api/compliance_26as/data-dock/books/saved/B1")
        self.assertEqual(deleted.status_code, 200)
        self.assertEqual(deleted.json(), {"deleted": 1})
        self.assertEqual(db.state["booksDataEntries"], [])

    def test_books_save_summary_commit_and_draft_save_are_native(self):
        state = empty_state()
        state["clientYears"] = [{"id": "Y1", "clientId": "C1", "financialYear": "2025-26"}]
        state["booksDataEntries"] = [
            {
                "id": "B1",
                "clientId": "C1",
                "clientYearId": "Y1",
                "entity_id": "E1",
                "financial_year": "2025-26",
                "accounting_date": "2026-04-01",
                "voucher_type": "Journal",
                "voucher_no": "JV-001",
                "invoice_date": "2026-04-01",
                "invoice_no": "INV-001",
                "party_name": "ABC Traders",
                "party_pan": "ABCDE1234F",
                "party_tan": "ABCD12345E",
                "taxable_value": 100,
                "gst_amount": 18,
                "other": 0,
                "total_invoice_amount": 118,
                "tds_payable_amount": 10,
                "tds_receivable_amount": 0,
                "narration": "Old",
                "data_source": "edox_books",
            },
            {
                "id": "B2",
                "clientId": "C1",
                "clientYearId": "Y1",
                "entity_id": "E1",
                "financial_year": "2025-26",
                "accounting_date": "2026-04-03",
                "voucher_type": "Journal",
                "voucher_no": "JV-003",
                "invoice_date": "2026-04-03",
                "invoice_no": "INV-003",
                "party_name": "Delete Me",
                "party_pan": "ABCDE1234F",
                "party_tan": "ABCD12345E",
                "taxable_value": 50,
                "gst_amount": 9,
                "other": 0,
                "total_invoice_amount": 59,
                "tds_payable_amount": 5,
                "tds_receivable_amount": 0,
                "narration": "Delete",
                "data_source": "edox_books",
            },
        ]
        state["booksUploadDrafts"] = [
            {
                "id": "D1",
                "clientId": "C1",
                "clientYearId": "Y1",
                "rows": [
                    {
                        "accounting_date": "2026-04-04",
                        "voucher_type": "Journal",
                        "voucher_no": "JV-004",
                        "invoice_date": "2026-04-04",
                        "invoice_no": "INV-004",
                        "party_name": "Draft Party",
                        "party_pan": "ABCDE1234F",
                        "party_tan": "ABCD12345E",
                        "taxable_value": 200,
                        "gst_amount": 36,
                        "other": 0,
                        "total_invoice_amount": 236,
                        "tds_payable_amount": 20,
                        "tds_receivable_amount": 0,
                        "narration": "Draft",
                        "data_source": "edox_books",
                        "_is_valid": True,
                    }
                ],
            }
        ]
        db = FakeDb(state)
        client = self.make_client(db)

        rows = [
            {
                "_local_id": "modified",
                "accounting_date": "2026-04-01",
                "voucher_type": "Journal",
                "voucher_no": "JV-001",
                "invoice_date": "2026-04-01",
                "invoice_no": "INV-001",
                "party_name": "ABC Traders",
                "party_pan": "ABCDE1234F",
                "party_tan": "ABCD12345E",
                "taxable_value": 100,
                "gst_amount": 20,
                "other": 0,
                "total_invoice_amount": 120,
                "tds_payable_amount": 12,
                "tds_receivable_amount": 0,
                "narration": "Updated",
            },
            {
                "_local_id": "new",
                "accounting_date": "2026-04-02",
                "voucher_type": "Journal",
                "voucher_no": "JV-002",
                "invoice_date": "2026-04-02",
                "invoice_no": "INV-002",
                "party_name": "New Party",
                "party_pan": "ABCDE1234F",
                "party_tan": "ABCD12345E",
                "taxable_value": 300,
                "gst_amount": 54,
                "other": 0,
                "total_invoice_amount": 354,
                "tds_payable_amount": 30,
                "tds_receivable_amount": 0,
                "narration": "New",
            },
            {
                "_local_id": "deleted",
                "_row_deleted": True,
                "accounting_date": "2026-04-03",
                "voucher_type": "Journal",
                "voucher_no": "JV-003",
                "invoice_date": "2026-04-03",
                "invoice_no": "INV-003",
                "party_name": "Delete Me",
                "party_pan": "ABCDE1234F",
                "party_tan": "ABCD12345E",
                "taxable_value": 50,
                "gst_amount": 9,
                "other": 0,
                "total_invoice_amount": 59,
                "tds_payable_amount": 5,
                "tds_receivable_amount": 0,
                "narration": "Delete",
            },
            {
                "_local_id": "invalid",
                "accounting_date": "bad-date",
                "voucher_type": "Journal",
                "voucher_no": "JV-005",
                "invoice_date": "2026-04-05",
                "invoice_no": "INV-005",
                "party_name": "Invalid Party",
                "party_pan": "BADPAN",
                "taxable_value": 1,
                "gst_amount": 1,
                "other": 0,
                "total_invoice_amount": 2,
            },
        ]
        summary = client.post(
            "/api/compliance_26as/data-dock/books/save-summary",
            json={"clientId": "C1", "clientYearId": "Y1", "entity_id": "E1", "financial_year": "2025-26", "rows": rows},
        )

        self.assertEqual(summary.status_code, 200)
        summary_body = summary.json()
        self.assertEqual(summary_body["counts"]["modified"], 1)
        self.assertEqual(summary_body["counts"]["new"], 1)
        self.assertEqual(summary_body["counts"]["deleted"], 1)
        self.assertEqual(summary_body["counts"]["invalid"], 1)

        commit = client.post(
            "/api/compliance_26as/data-dock/books/commit-summary",
            json={
                "clientId": "C1",
                "clientYearId": "Y1",
                "entity_id": "E1",
                "entity_name": "Acme Ltd",
                "financial_year": "2025-26",
                "assessment_year": "2026-27",
                "selected_local_ids": ["modified", "new", "deleted"],
                "items": summary_body["summary_rows"],
            },
            headers={"x-user-id": "sai"},
        )

        self.assertEqual(commit.status_code, 201)
        commit_body = commit.json()
        self.assertEqual(commit_body["updated"], 1)
        self.assertEqual(commit_body["inserted"], 1)
        self.assertEqual(commit_body["deleted"], 1)
        self.assertEqual(db.state["auditLogs"][-1]["action"], "BOOKS_DATA_COMMIT_SUMMARY")
        self.assertEqual(len(db.state["booksDataEntries"]), 2)

        saved = client.post(
            "/api/compliance_26as/data-dock/books/save",
            json={
                "draft_id": "D1",
                "clientId": "C1",
                "clientYearId": "Y1",
                "entity_id": "E1",
                "entity_name": "Acme Ltd",
                "financial_year": "2025-26",
                "assessment_year": "2026-27",
            },
        )

        self.assertEqual(saved.status_code, 201)
        self.assertEqual(saved.json()["saved_count"], 1)
        self.assertEqual(db.state["auditLogs"][-1]["action"], "BOOKS_DATA_SAVE")
        self.assertEqual(len(db.state["booksDataEntries"]), 3)

    def test_multipart_parser_routes_are_native(self):
        state = empty_state()
        state["clientYears"] = [{"id": "Y1", "clientId": "C1", "financialYear": "2025-26", "assessmentYear": "2026-27"}]
        db = FakeDb(state)
        client = self.make_client(db)

        books_csv = (
            "Accounting date,Vch type,vch no,Invoice date,Invoice no,Party name,Party PAN,Party TAN,"
            "Party A/cs Classification,Party - Head Classification,Books Ledger Name,Expense A/cs Classification,"
            "Expense - Head Classification,taxable value,gst amount,other,Total invoice amount,TDS Payable amount,TDS Receivable amount,narration\n"
            "2025-04-01,Journal,JV-001,2025-04-01,INV-001,ABC Deductor,ABCDE1234F,ABCD12345E,"
            "Trade,Operations,ABC Ledger,Direct Expense,194J,1000,100,0,1100,100,100,Parsed upload\n"
        )
        books_preview = client.post(
            "/api/compliance_26as/data-dock/books/upload-preview",
            data={
                "clientId": "C1",
                "clientYearId": "Y1",
                "entity_id": "E1",
                "entity_name": "Acme Ltd",
                "financial_year": "2025-26",
                "assessment_year": "2026-27",
                "preview_session_id": "SESSION1",
                "data_source": "edox_books",
            },
            files={"file": ("books.csv", books_csv.encode("utf-8"), "text/csv")},
            headers={"x-user-id": "sai"},
        )
        self.assertEqual(books_preview.status_code, 201)
        self.assertEqual(books_preview.json()["preview_session_id"], "SESSION1")
        self.assertEqual(books_preview.json()["total_rows"], 1)
        self.assertEqual(books_preview.json()["error_count"], 0)
        self.assertEqual(db.state["booksUploadDrafts"][0]["rows"][0]["party_tan"], "ABCD12345E")

        zip_buffer = io.BytesIO()
        with zipfile.ZipFile(zip_buffer, "w") as archive:
            archive.writestr(
                "form26as.txt",
                "TAN|DEDUCTOR|SECTION|TRANSACTION_DATE|BOOKING_DATE|AMOUNT|TDS|DEPOSITED|QUARTER|REMARKS\n"
                "ABCD12345E|ABC Deductor|194J|2025-04-10|2025-04-11|1000|100|100|Q1|Booked\n",
            )
        zip_upload = client.post(
            "/api/compliance_26as/data-dock/26as/upload-zip",
            data={
                "import_batch_id": "ZIPBATCH1",
                "client_id": "C1",
                "client_year_id": "Y1",
                "entity_id": "E1",
                "entity_name": "Acme Ltd",
                "pan": "ABCDE1234F",
                "financial_year": "2025-26",
                "assessment_year": "2026-27",
            },
            files={"file": ("26as.zip", zip_buffer.getvalue(), "application/zip")},
            headers={"x-user-id": "sai"},
        )
        self.assertEqual(zip_upload.status_code, 201)
        self.assertEqual(zip_upload.json()["import_batch_id"], "ZIPBATCH1")
        self.assertEqual(zip_upload.json()["summary"][0]["record_count"], 1)
        self.assertEqual(db.state["form26ASImportBatch"][0]["parse_status"], "Parsed")
        self.assertEqual(db.state["form26ASDocument"][0]["extracted_file_name"], "form26as.txt")

        zip_preview = client.get("/api/compliance_26as/data-dock/26as/preview/ZIPBATCH1")
        self.assertEqual(zip_preview.status_code, 200)
        self.assertEqual(zip_preview.json()["normalized"]["tds"][0]["deductor_name"], "ABC Deductor")

        zip_saved = client.post(
            "/api/compliance_26as/data-dock/26as/save",
            json={
                "import_batch_id": "ZIPBATCH1",
                "duplicate_action": "append",
                "entity_id": "E1",
                "entity_name": "Acme Ltd",
                "client_id": "C1",
                "client_year_id": "Y1",
                "financial_year": "2025-26",
                "assessment_year": "2026-27",
            },
            headers={"x-user-id": "sai"},
        )
        self.assertEqual(zip_saved.status_code, 201)
        self.assertTrue(zip_saved.json()["saved"])
        self.assertEqual(db.state["form26ASData"][0]["source_type"], "ZIP Upload")

        traces_text = (
            "FH^1^01042025\n"
            "BH^ABCD12345E^ABC Deductor^Address\n"
            "CD^CH1^BSR1^02042025^1000^100\n"
            "DD^1^Customer One^ABCDE1234F^194J^03042025^1000^100^100\n"
        )
        traces = client.post(
            "/api/compliance_26as/data-dock/traces/parse",
            files={"file": ("traces.txt", traces_text.encode("utf-8"), "text/plain")},
        )
        self.assertEqual(traces.status_code, 201)
        self.assertEqual(traces.json()["summary"]["deducteeCount"], 1)
        self.assertEqual(traces.json()["exportRows"][0]["deductee_name"], "Customer One")

        traces_export = client.post(
            "/api/compliance_26as/data-dock/traces/export/xlsx",
            files={"file": ("traces.txt", traces_text.encode("utf-8"), "text/plain")},
        )
        self.assertEqual(traces_export.status_code, 200)
        self.assertIn("spreadsheetml", traces_export.headers["content-type"])
        self.assertIn("Customer One", traces_export.text)

    def test_26as_data_dock_preview_save_batches_and_export_are_native(self):
        parsed = {
            "header": {
                "pan": "ABCDE1234F",
                "financial_year": "2025-26",
                "assessment_year": "2026-27",
                "name_of_assessee": "Acme Ltd",
            },
            "parts": [
                {
                    "part_name": "PART-I",
                    "part_title": "TDS Details",
                    "status": "HAS_DATA",
                    "order_no": 1,
                    "tables": [
                        {
                            "table_name": "Data",
                            "columns": ["deductor_name", "tan", "section_code"],
                            "rows": [
                                {
                                    "deductor_name": "ABC Deductor",
                                    "tan": "ABCD12345E",
                                    "section_code": "194J",
                                    "raw_row": "tds-raw",
                                }
                            ],
                        }
                    ],
                },
                {
                    "part_name": "PART-VI",
                    "part_title": "TCS Details",
                    "status": "HAS_DATA",
                    "order_no": 2,
                    "tables": [
                        {
                            "table_name": "Data",
                            "columns": ["collector_name", "tan", "section_code"],
                            "rows": [
                                {
                                    "collector_name": "XYZ Collector",
                                    "tan": "BCDE12345F",
                                    "section_code": "206C",
                                    "raw_row": "tcs-raw",
                                }
                            ],
                        }
                    ],
                },
            ],
            "summary": [
                {"part_name": "PART-I", "part_title": "TDS Details", "status": "HAS_DATA", "table_count": 1, "record_count": 1},
                {"part_name": "PART-VI", "part_title": "TCS Details", "status": "HAS_DATA", "table_count": 1, "record_count": 1},
            ],
            "normalized": {
                "tds": [
                    {
                        "deductor_name": "ABC Deductor",
                        "tan": "ABCD12345E",
                        "section_code": "194J",
                        "transaction_date": "2026-04-01",
                        "booking_status": "Booked",
                        "booking_date": "2026-04-02",
                        "remarks": "",
                        "amount_paid_or_credited": 1000,
                        "tds_deducted": 100,
                        "tds_deposited": 100,
                        "raw_row": "tds-raw",
                    }
                ],
                "tcs": [
                    {
                        "collector_name": "XYZ Collector",
                        "tan": "BCDE12345F",
                        "section_code": "206C",
                        "transaction_date": "2026-04-03",
                        "booking_status": "Booked",
                        "booking_date": "2026-04-04",
                        "remarks": "",
                        "amount_paid_or_debited": 500,
                        "tax_collected": 50,
                        "tcs_deposited": 50,
                        "raw_row": "tcs-raw",
                    }
                ],
                "defaults": [
                    {
                        "financial_year": "2025-26",
                        "tan": "ABCD12345E",
                        "short_payment": 1,
                        "short_deduction_or_collection": 2,
                        "interest_payment_default": 3,
                        "interest_deduction_collection_default": 4,
                        "late_filing_fee_234e": 5,
                        "interest_220_2": 6,
                        "total_default": 21,
                        "raw_row": "default-raw",
                    }
                ],
            },
        }
        state = empty_state()
        state["clientYears"] = [{"id": "Y1", "clientId": "C1", "financialYear": "2025-26"}]
        state["form26ASImportBatch"] = [
            {
                "id": "IB1",
                "import_batch_id": "BATCH1",
                "entity_id": "E1",
                "entity_name": "Acme Ltd",
                "client_id": "C1",
                "client_year_id": "Y1",
                "pan": "ABCDE1234F",
                "financial_year": "2025-26",
                "assessment_year": "2026-27",
                "uploaded_file_name": "26as.zip",
                "createdAt": "2026-01-01T00:00:00Z",
                "updatedAt": "2026-01-01T00:00:00Z",
            }
        ]
        state["form26ASDocument"] = [{"id": "DOC1", "import_batch_id": "BATCH1", "parsed_json": parsed}]
        state["form26ASData"] = [
            {
                "id": "OLD1",
                "entity_id": "E1",
                "entity_name": "Acme Ltd",
                "client_id": "C1",
                "client_year_id": "Y1",
                "pan": "ABCDE1234F",
                "financial_year": "2025-26",
                "assessment_year": "2026-27",
                "import_batch_id": "OLD_BATCH",
                "deductor_name": "ABC Deductor",
                "tan": "ABCD12345E",
                "section_code": "194J",
                "transaction_date": "2026-04-01",
                "booking_status": "Booked",
                "booking_date": "2026-04-02",
                "remarks": "",
                "amount_paid_or_credited": 1000,
                "tds_deducted": 100,
                "tds_deposited": 100,
                "status": "Saved",
            }
        ]
        db = FakeDb(state)
        client = self.make_client(db)

        batches = client.get("/api/compliance_26as/data-dock/26as/import-batches")
        self.assertEqual(batches.status_code, 200)
        self.assertEqual(batches.json()[0]["import_batch_id"], "BATCH1")

        by_batch = client.get("/api/compliance_26as/data-dock/26as/preview/BATCH1")
        self.assertEqual(by_batch.status_code, 200)
        self.assertEqual(by_batch.json()["header"]["pan"], "ABCDE1234F")

        scoped_preview = client.get(
            "/api/compliance_26as/data-dock/26as/preview?client_id=C1&client_year_id=Y1&entity_id=E1&financial_year=2025-26"
        )
        self.assertEqual(scoped_preview.status_code, 200)
        self.assertEqual(scoped_preview.json()["preview_source"], "parsed_batch")

        duplicate_warning = client.post(
            "/api/compliance_26as/data-dock/26as/save",
            json={
                "import_batch_id": "BATCH1",
                "entity_id": "E1",
                "entity_name": "Acme Ltd",
                "client_id": "C1",
                "client_year_id": "Y1",
                "financial_year": "2025-26",
                "assessment_year": "2026-27",
            },
        )
        self.assertEqual(duplicate_warning.status_code, 201)
        self.assertTrue(duplicate_warning.json()["duplicate_warning"])
        self.assertEqual(duplicate_warning.json()["duplicate_count"], 1)

        saved = client.post(
            "/api/compliance_26as/data-dock/26as/save",
            json={
                "import_batch_id": "BATCH1",
                "duplicate_action": "overwrite_all",
                "entity_id": "E1",
                "entity_name": "Acme Ltd",
                "client_id": "C1",
                "client_year_id": "Y1",
                "financial_year": "2025-26",
                "assessment_year": "2026-27",
            },
            headers={"x-user-id": "sai"},
        )
        self.assertEqual(saved.status_code, 201)
        self.assertTrue(saved.json()["saved"])
        self.assertEqual(saved.json()["duplicate_count"], 1)
        self.assertEqual(db.state["form26ASImportBatch"][0]["save_status"], "Saved")
        self.assertEqual(len(db.state["form26ASData"]), 1)
        self.assertEqual(len(db.state["form26ASTCSData"]), 1)
        self.assertEqual(len(db.state["form26ASDefaultData"]), 1)
        self.assertEqual(db.state["auditLogs"][-1]["action"], "FORM26AS_RECORDS_SAVED")

        saved_preview = client.get(
            "/api/compliance_26as/data-dock/26as/preview?client_id=C1&client_year_id=Y1&entity_id=E1&financial_year=2025-26"
        )
        self.assertEqual(saved_preview.status_code, 200)
        self.assertEqual(saved_preview.json()["preview_source"], "parsed_batch")

        exported = client.get("/api/compliance_26as/data-dock/26as/download/BATCH1/excel")
        self.assertEqual(exported.status_code, 200)
        self.assertIn("spreadsheetml", exported.headers["content-type"])
        self.assertIn('"ABC Deductor"', exported.text)
        self.assertEqual(db.state["auditLogs"][-1]["action"], "FORM26AS_DOWNLOAD_EXCEL")

    def test_26as_saved_db_preview_fallback_is_native(self):
        state = empty_state()
        state["clientYears"] = [{"id": "Y1", "clientId": "C1", "financialYear": "2025-26"}]
        state["form26ASData"] = [
            {
                "id": "TDS1",
                "entity_id": "E1",
                "entity_name": "Acme Ltd",
                "client_id": "C1",
                "client_year_id": "Y1",
                "pan": "ABCDE1234F",
                "financial_year": "2025-26",
                "assessment_year": "2026-27",
                "import_batch_id": "SAVED1",
                "deductor_name": "ABC Deductor",
                "tan": "ABCD12345E",
                "section_code": "194J",
                "transaction_date": "2026-04-01",
                "booking_status": "Booked",
                "booking_date": "2026-04-02",
                "amount_paid_or_credited": 1000,
                "tds_deducted": 100,
                "tds_deposited": 100,
                "status": "Saved",
                "updatedAt": "2026-01-01T00:00:00Z",
            }
        ]
        client = self.make_client(FakeDb(state))

        preview = client.get(
            "/api/compliance_26as/data-dock/26as/preview?client_id=C1&client_year_id=Y1&entity_id=E1&financial_year=2025-26&pan=ABCDE1234F"
        )

        self.assertEqual(preview.status_code, 200)
        body = preview.json()
        self.assertEqual(body["preview_source"], "saved_db")
        self.assertEqual(body["normalized"]["tds"][0]["deductor_name"], "ABC Deductor")
        self.assertEqual(body["summary"][0]["record_count"], 1)

    def test_reconhub_and_credilink_workflows_are_native(self):
        state = empty_state()
        state["clients"] = [{"id": "C1", "externalEntityId": "E1", "pan": "ABCDE1234F"}]
        state["clientYears"] = [{"id": "Y1", "clientId": "C1", "financialYear": "2025-26"}]
        state["booksDataEntries"] = [
            {
                "id": "B1",
                "clientId": "C1",
                "clientYearId": "Y1",
                "entity_id": "E1",
                "financial_year": "2025-26",
                "accounting_date": "2026-04-01",
                "party_name": "ABC Deductor",
                "party_tan": "ABCD12345E",
                "section": "194J",
                "taxable_value": 1000,
                "tds_receivable_amount": 100,
                "data_source": "edox_connector",
            }
        ]
        state["form26ASData"] = [
            {
                "id": "D1",
                "client_id": "C1",
                "client_year_id": "Y1",
                "entity_id": "E1",
                "financial_year": "2025-26",
                "deductor_name": "ABC Deductor",
                "tan": "ABCD12345E",
                "section_code": "194J",
                "transaction_date": "2026-04-01",
                "amount_paid_or_credited": 1000,
                "tds_deducted": 100,
            }
        ]
        db = FakeDb(state)
        client = self.make_client(db)

        saved = client.post(
            "/api/compliance_26as/recon-hub/saved-table",
            json={
                "entity_id": "E1",
                "client_year_id": "Y1",
                "financial_year": "2025-26",
                "table": {"rows": [{"id": "row-1"}]},
            },
            headers={"x-user-id": "sai"},
        )
        self.assertEqual(saved.status_code, 201)
        self.assertTrue(saved.json()["saved"])
        fetched = client.get("/api/compliance_26as/recon-hub/saved-table?entity_id=E1&client_year_id=Y1")
        self.assertTrue(fetched.json()["found"])

        workspace = client.get(
            "/api/compliance_26as/credilink/workspace?entity_id=E1&client_year_id=Y1&financial_year=2025-26"
        )
        self.assertEqual(workspace.status_code, 200)
        self.assertEqual(workspace.json()["books"]["total"], 1)
        self.assertEqual(workspace.json()["dataDock"]["total"], 1)
        self.assertEqual(len(workspace.json()["suggestions"]), 1)

        mapped = client.post(
            "/api/compliance_26as/credilink/mappings",
            json={
                "entity_id": "E1",
                "client_year_id": "Y1",
                "financial_year": "2025-26",
                "books_ids": ["B1"],
                "data_dock_ids": ["D1"],
                "action": "connect",
            },
            headers={"x-user-id": "sai"},
        )
        self.assertEqual(mapped.status_code, 201)
        mapping_id = mapped.json()["mapping"]["id"]
        self.assertEqual(mapped.json()["mapping"]["status"], "Connected")

        report = client.get("/api/compliance_26as/credilink/report?entity_id=E1&client_year_id=Y1&financial_year=2025-26")
        self.assertEqual(report.json()["summary"]["booksMapped"], 1)
        audit = client.get("/api/compliance_26as/credilink/audit?entity_id=E1&client_year_id=Y1")
        self.assertEqual(audit.json()["audit"][0]["action"], "TAXBRIDGE_MAPPING_SAVE")
        exported = client.get("/api/compliance_26as/credilink/export?entity_id=E1&client_year_id=Y1")
        self.assertIn("ABC Deductor", exported.text)

        deleted = client.delete(f"/api/compliance_26as/credilink/mappings/{mapping_id}", headers={"x-user-id": "sai"})
        self.assertEqual(deleted.status_code, 200)
        self.assertTrue(deleted.json()["deleted"])

    def test_reconciliation_run_results_and_manual_actions_are_native(self):
        state = empty_state()
        state["clients"] = [{"id": "C1", "externalEntityId": "E1"}]
        state["clientYears"] = [{"id": "Y1", "clientId": "C1", "financialYear": "2025-26"}]
        state["booksDataEntries"] = [
            {
                "id": "B1",
                "clientId": "C1",
                "clientYearId": "Y1",
                "entity_id": "E1",
                "financial_year": "2025-26",
                "accounting_date": "2026-04-01",
                "party_name": "ABC Deductor",
                "party_tan": "ABCD12345E",
                "section": "194J",
                "tds_receivable_amount": 100,
                "data_source": "edox_connector",
            }
        ]
        state["form26ASData"] = [
            {
                "id": "D1",
                "client_id": "C1",
                "client_year_id": "Y1",
                "entity_id": "E1",
                "financial_year": "2025-26",
                "deductor_name": "ABC Deductor",
                "tan": "ABCD12345E",
                "section_code": "194J",
                "transaction_date": "2026-04-01",
                "tds_deducted": 100,
            }
        ]
        db = FakeDb(state)
        client = self.make_client(db)

        run = client.post(
            "/api/compliance_26as/reconciliation/run",
            json={"clientId": "C1", "clientYearId": "Y1", "entity_id": "E1", "financialYear": "2025-26"},
            headers={"x-user-id": "sai"},
        )
        self.assertEqual(run.status_code, 201)
        run_id = run.json()["id"]
        self.assertEqual(run.json()["matchedCount"], 1)
        self.assertEqual(client.get("/api/compliance_26as/reconciliation/runs?clientId=C1").json()[0]["id"], run_id)
        self.assertEqual(client.get(f"/api/compliance_26as/reconciliation/metrics/{run_id}").json()["matchedCount"], 1)
        self.assertEqual(client.get("/api/compliance_26as/reconciliation/dashboard?clientId=C1").json()["matchedCount"], 1)

        results = client.get(f"/api/compliance_26as/reconciliation/results/{run_id}").json()
        match_id = results["matches"][0]["id"]
        self.assertEqual(client.get(f"/api/compliance_26as/reconciliation/match/{match_id}").json()["id"], match_id)
        self.assertEqual(
            client.patch(f"/api/compliance_26as/reconciliation/match/{match_id}/confirm", json={}, headers={"x-user-id": "sai"}).json()["status"],
            "Matched",
        )
        self.assertEqual(
            client.patch(
                f"/api/compliance_26as/reconciliation/match/{match_id}/reject",
                json={"reason": "Check later"},
                headers={"x-user-id": "sai"},
            ).json()["status"],
            "Needs Review",
        )
        manual = client.post(
            "/api/compliance_26as/reconciliation/manual-match",
            json={"runId": run_id, "rowBooksId": "B1", "row26ASId": "D1"},
            headers={"x-user-id": "sai"},
        )
        self.assertEqual(manual.status_code, 201)
        unmatched = client.post(
            "/api/compliance_26as/reconciliation/manual-unmatch",
            json={"matchResultId": manual.json()["id"]},
            headers={"x-user-id": "sai"},
        )
        self.assertEqual(unmatched.json()["matchingType"], "Manual unmatch")

    def test_gap_workflow_filters_bulk_and_export_are_native(self):
        state = empty_state()
        state["mismatches"] = [
            {
                "id": "G1",
                "runId": "R1",
                "riskLevel": "High",
                "type": "Missing Books",
                "workflowStatus": "Needs Review",
                "status": "Needs Review",
                "assignedTo": "Sai",
                "priority": "P1",
                "sectionGroup": "194J",
                "deductorGroup": "ABC Deductor",
                "financialImpact": 100,
                "tdsImpact": 100,
                "description": "Gap",
                "suggestedAction": "Review",
            }
        ]
        db = FakeDb(state)
        client = self.make_client(db)

        rows = client.get("/api/compliance_26as/gaps?runId=R1&risk=High&section=194J&minImpact=50").json()
        self.assertEqual(len(rows), 1)
        self.assertEqual(
            client.patch("/api/compliance_26as/gaps/G1/review", json={"comment": "Checking"}, headers={"x-user-id": "sai"}).json()["status"],
            "In Review",
        )
        self.assertEqual(
            client.post("/api/compliance_26as/gaps/G1/comment", json={"comment": "Need document"}, headers={"x-user-id": "sai"}).json()[
                "reviewerComments"
            ][-1],
            "Need document",
        )
        self.assertEqual(
            client.patch("/api/compliance_26as/gaps/G1/assign", json={"assignedTo": "Reviewer"}, headers={"x-user-id": "sai"}).json()[
                "assignedTo"
            ],
            "Reviewer",
        )
        bulk = client.patch(
            "/api/compliance_26as/gaps/bulk",
            json={"ids": ["G1"], "action": "resolve", "reason": "Closed"},
            headers={"x-user-id": "sai"},
        )
        self.assertEqual(bulk.json()["updatedCount"], 1)
        self.assertEqual(bulk.json()["rows"][0]["status"], "Resolved")
        exported = client.post("/api/compliance_26as/gaps/export", json={"ids": ["G1"]})
        self.assertEqual(exported.status_code, 200)
        self.assertIn("Gap ID,Type,Risk", exported.text)
        self.assertIn("Missing Books", exported.text)

    def test_tds_receivables_final_rows_section_maps_and_export_are_native(self):
        state = empty_state()
        db = FakeDb(state)
        client = self.make_client(db)

        final_save = client.post(
            "/api/compliance_26as/tds-receivables/accounted/final-rows/save",
            json={
                "company_id": "1001",
                "financial_year": "2025-26",
                "books_source": "edox_connector",
                "rows": [
                    {
                        "record_key": "RCV|1",
                        "accounting_date": "2025-04-01",
                        "branch": "BLR",
                        "party_name": "ABC Customer",
                        "party_pan": "ABCDE1234F",
                        "party_tan": "ABCD12345E",
                        "tds_ledger_name": "TDS Receivable",
                        "nature_of_transaction_ledger_name": "Professional Income",
                        "section_map": "194J",
                        "taxable_value": 1000,
                        "tds_accounted": 100,
                    },
                    {
                        "record_key": "RCV|skip",
                        "party_name": "No Taxable",
                        "tds_accounted": 50,
                    },
                ],
            },
            headers={"x-user-id": "sai"},
        )
        self.assertEqual(final_save.status_code, 200)
        self.assertEqual(final_save.json()["received"], 2)
        self.assertEqual(final_save.json()["saved"], 1)
        self.assertEqual(db.state["auditLogs"][-1]["action"], "TDS_RECEIVABLES_FINAL_ROWS_SAVE")

        transactions = client.get(
            "/api/compliance_26as/tds-receivables/accounted/transactions"
            "?company_id=1001&financial_year=2025-26&books_source=edox_connector&table=deducted&deducted_subview=final"
        )
        self.assertEqual(transactions.status_code, 200)
        body = transactions.json()
        self.assertEqual(body["summary"]["deducted_count"], 1)
        self.assertEqual(body["summary"]["total_tds_deducted"], 100)
        self.assertEqual(body["rows"][0]["party_name"], "ABC Customer")
        self.assertEqual(body["meta"]["source"], "platform_26as_state")

        section_save = client.post(
            "/api/compliance_26as/tds-receivables/accounted/section-maps/save?company_id=1001",
            json={
                "rows": [
                    {
                        "record_key": "RCV|1",
                        "party_name": "ABC Customer",
                        "party_tan": "ABCD12345E",
                        "tds_ledger_name": "TDS Receivable",
                        "section_map": "194J",
                        "section_map_status": "Manual",
                        "remarks": "Checked",
                    }
                ]
            },
            headers={"x-user-id": "sai"},
        )
        self.assertEqual(section_save.status_code, 200)
        self.assertEqual(section_save.json()["inserted"], 1)
        self.assertEqual(section_save.json()["rows"][0]["section_map"], "194J")

        section_rows = client.get("/api/compliance_26as/tds-receivables/accounted/section-maps/saved?company_id=1001")
        self.assertEqual(len(section_rows.json()["rows"]), 1)

        tag_save = client.post(
            "/api/compliance_26as/tds-receivables/accounted/without-expense-tags/save?company_id=1001",
            json={
                "rows": [
                    {
                        "record_key": "RCV|1",
                        "expense_tag": "Professional Fees",
                        "without_expense_action": "mapped",
                    }
                ]
            },
            headers={"x-user-id": "sai"},
        )
        self.assertEqual(tag_save.status_code, 200)
        self.assertEqual(tag_save.json()["updated"], 1)

        coa = client.get("/api/compliance_26as/tds-receivables/chart-of-accounts/saved?company_id=1001&view=all")
        self.assertTrue(coa.json()["found"])
        self.assertEqual(coa.json()["rows"][0]["PAN"], "ABCDE1234F")
        self.assertEqual(coa.json()["mappings"][0]["section"], "194J")

        exported = client.get(
            "/api/compliance_26as/tds-receivables/accounted/export"
            "?company_id=1001&financial_year=2025-26&view=deducted&format=csv"
        )
        self.assertEqual(exported.status_code, 200)
        self.assertIn("TDS Receivable", exported.text)
        self.assertIn("ABC Customer", exported.text)

    def test_generic_data_upload_import_preview_and_demo_books_are_native(self):
        state = empty_state()
        state["clients"] = [{"id": "C1", "name": "Acme Ltd", "pan": "ABCDE1234F", "externalEntityId": "E1"}]
        state["clientYears"] = [{"id": "Y1", "clientId": "C1", "financialYear": "2025-26", "assessmentYear": "2026-27"}]
        state["form26ASData"] = [
            {
                "id": "F1",
                "client_id": "C1",
                "client_year_id": "Y1",
                "entity_id": "E1",
                "entity_name": "Acme Ltd",
                "pan": "ABCDE1234F",
                "financial_year": "2025-26",
                "assessment_year": "2026-27",
                "deductor_name": "ABC Deductor",
                "tan": "ABCD12345E",
                "section_code": "194J",
                "transaction_date": "2025-04-10",
                "amount_paid_or_credited": 1000,
                "tds_deducted": 100,
                "tds_deposited": 100,
            }
        ]
        state["booksDataEntries"] = [
            {
                "id": "B1",
                "clientId": "C1",
                "clientYearId": "Y1",
                "entity_id": "E1",
                "financial_year": "2025-26",
                "assessment_year": "2026-27",
                "accounting_date": "2025-04-10",
                "party_name": "ABC Deductor",
                "party_pan": "ABCDE1234F",
                "party_tan": "ABCD12345E",
                "section": "194J",
                "total_invoice_amount": 1000,
                "tds_receivable_amount": 100,
                "data_source": "edox_connector",
            }
        ]
        db = FakeDb(state)
        client = self.make_client(db)

        uploaded = client.post(
            "/api/compliance_26as/data/upload",
            data={"clientId": "C1", "clientYearId": "Y1", "type": "Books", "sourceTag": "Client Upload"},
            files=[
                ("files", ("books.csv", b"a,b\n1,2\n", "text/csv")),
                ("files", ("support.txt", b"support", "text/plain")),
            ],
            headers={"x-user-id": "sai"},
        )
        self.assertEqual(uploaded.status_code, 201)
        self.assertEqual(len(uploaded.json()), 2)
        self.assertEqual(uploaded.json()[0]["ordinal"], 1)
        self.assertEqual(db.state["auditLogs"][-1]["action"], "UPLOAD_DOC")

        imported = client.post(
            "/api/compliance_26as/data/import",
            json={
                "form26asRecords": [
                    {
                        "clientId": "C1",
                        "clientYearId": "Y1",
                        "pan": "ABCDE1234F",
                        "tan": "ABCD12345E",
                        "section_code": "194J",
                        "amount_paid_or_credited": "1000",
                        "tds_deducted": "100",
                        "financial_year": "2025-26",
                        "assessment_year": "2026-27",
                    }
                ],
                "booksRecords": [
                    {
                        "clientId": "C1",
                        "clientYearId": "Y1",
                        "party_pan": "ABCDE1234F",
                        "party_tan": "ABCD12345E",
                        "section": "194J",
                        "total_invoice_amount": "1000",
                        "tds_payable_amount": "100",
                        "financial_year": "2025-26",
                        "assessment_year": "2026-27",
                    }
                ],
            },
            headers={"x-user-id": "sai"},
        )
        self.assertEqual(imported.status_code, 201)
        self.assertEqual(imported.json()["batch"]["status"], "Validated")
        self.assertEqual(len(db.state["form26asRecords"]), 1)
        self.assertEqual(len(db.state["booksRecords"]), 1)

        history = client.get("/api/compliance_26as/data/import-history")
        self.assertEqual(history.status_code, 200)
        self.assertEqual(len(history.json()["batches"]), 1)
        self.assertEqual(len(history.json()["documents"]), 2)

        preview = client.get(
            "/api/compliance_26as/data/preview?client_id=C1&client_year_id=Y1&entity_id=E1&financial_year=2025-26&books_source=edox_connector"
        )
        self.assertEqual(preview.status_code, 200)
        self.assertEqual(preview.json()["form26as"][0]["deductorName"], "ABC Deductor")
        self.assertEqual(preview.json()["books"][0]["deductorName"], "ABC Deductor")
        self.assertEqual(preview.json()["books_meta"]["books_count"], 1)

        demo = client.post(
            "/api/compliance_26as/demo/books/generate",
            json={
                "clientId": "C1",
                "clientYearId": "Y1",
                "entity_id": "E1",
                "financial_year": "2025-26",
                "maxRows": 1,
                "overwrite": True,
                "auto_run_reconciliation": False,
            },
            headers={"x-user-id": "sai"},
        )
        self.assertEqual(demo.status_code, 201)
        self.assertEqual(demo.json()["createdBooksRows"], 1)
        self.assertEqual(demo.json()["reconciliationRun"], None)
        self.assertEqual(db.state["booksDataEntries"][0]["source_tag"], "AUTO_DEMO_GENERATOR")

    def test_portal_form26as_sync_preview_save_and_automation_routes_are_native(self):
        state = empty_state()
        state["clients"] = [{"id": "C1", "name": "Acme Ltd", "pan": "ABCDE1234F", "externalEntityId": "E1"}]
        state["clientYears"] = [{"id": "Y1", "clientId": "C1", "financialYear": "2025-26"}]
        db = FakeDb(state)
        client = self.make_client(db)

        started = client.post(
            "/api/compliance_26as/portal/form26as/sync/start",
            json={
                "entity_id": "E1",
                "entity_name": "Acme Ltd",
                "client_id": "C1",
                "pan": "ABCDE1234F",
                "financial_year": "2025-26",
                "portal_type": "TRACES",
                "password": "secret",
                "save_credentials": True,
            },
            headers={"x-user-id": "sai"},
        )
        self.assertEqual(started.status_code, 201)
        session = started.json()
        self.assertEqual(session["status"], "Login Required")
        self.assertEqual(session["assessment_year"], "2026-27")
        self.assertEqual(session["client_year_id"], "Y1")
        self.assertEqual(len(db.state["form26ASSyncSessions"]), 1)
        self.assertEqual(len(db.state["form26ASSyncHistory"]), 1)
        self.assertEqual(len(db.state["portalCredentialVault"]), 1)
        self.assertEqual(db.state["auditLogs"][-1]["action"], "PORTAL_SYNC_TRIGGER")

        automation = client.post(
            "/api/compliance_26as/portal/form26as/automation/start",
            json={"session_id": session["id"], "portal_type": "TRACES", "pan": "ABCDE1234F", "financial_year": "2025-26"},
            headers={"x-user-id": "sai"},
        )
        self.assertEqual(automation.status_code, 201)
        run = automation.json()
        self.assertEqual(run["status"], "Manual Upload Required")
        self.assertEqual(
            client.post(
                f"/api/compliance_26as/portal/form26as/automation/{run['id']}/otp",
                json={"otp": "123456"},
                headers={"x-user-id": "sai"},
            ).json()["status"],
            "CAPTCHA Required",
        )
        self.assertEqual(
            client.post(
                f"/api/compliance_26as/portal/form26as/automation/{run['id']}/captcha",
                json={"captcha": "ABCD"},
                headers={"x-user-id": "sai"},
            ).json()["status"],
            "Manual Upload Required",
        )
        self.assertEqual(
            client.get(f"/api/compliance_26as/portal/form26as/automation/{run['id']}/status").json()["id"],
            run["id"],
        )

        progressed = client.post(
            f"/api/compliance_26as/portal/form26as/sync/{session['id']}/step",
            json={"step": "download"},
            headers={"x-user-id": "sai"},
        )
        self.assertEqual(progressed.status_code, 200)
        self.assertEqual(progressed.json()["status"], "Parsing")

        uploaded = client.post(
            f"/api/compliance_26as/portal/form26as/upload/{session['id']}",
            data={"source_type": "Manual Upload"},
            files={
                "file": (
                    "form26as.txt",
                    b"TAN|DEDUCTOR|SECTION|TRANSACTION_DATE|BOOKING_DATE|AMOUNT|TDS|DEPOSITED|QUARTER|REMARKS\n"
                    b"ABCD12345E|ABC Deductor|194J|2025-04-10|2025-04-11|1000|100|100|Q1|Matched\n"
                    b"BCDE12345F|BCD Deductor|194C|2025-05-10|2025-05-11|2000|200|200|Q1|Review\n",
                    "text/plain",
                )
            },
            headers={"x-user-id": "sai"},
        )
        self.assertEqual(uploaded.status_code, 200)
        parsed = uploaded.json()
        self.assertEqual(parsed["session"]["status"], "Preview Ready")
        self.assertEqual(len(parsed["parsedRows"]), 2)
        self.assertEqual(db.state["form26ASData"][0]["save_state"], "Preview")
        self.assertEqual(db.state["uploadedDocuments"][0]["clientYearId"], "Y1")

        preview = client.get(
            "/api/compliance_26as/portal/form26as/preview"
            "?financial_year=2025-26&entity_id=E1&tan=ABCD12345E&section_code=194J&page=1&pageSize=10"
        )
        self.assertEqual(preview.status_code, 200)
        self.assertEqual(preview.json()["total"], 1)
        self.assertEqual(preview.json()["rows"][0]["deductor_name"], "ABC Deductor")

        saved = client.post(
            "/api/compliance_26as/portal/form26as/save",
            json={"sync_batch_id": session["sync_batch_id"]},
            headers={"x-user-id": "sai"},
        )
        self.assertEqual(saved.status_code, 200)
        self.assertEqual(saved.json()["recordsSaved"], 2)
        self.assertTrue(all(row["save_state"] == "Saved" for row in db.state["form26ASData"]))

        xlsx = client.get(f"/api/compliance_26as/portal/form26as/download/{session['sync_batch_id']}/xlsx")
        self.assertEqual(xlsx.status_code, 200)
        self.assertIn("ABC Deductor", xlsx.text)
        self.assertIn("spreadsheetml", xlsx.headers["content-type"])
        pdf = client.get(f"/api/compliance_26as/portal/form26as/download/{session['sync_batch_id']}/pdf")
        self.assertEqual(pdf.status_code, 200)
        self.assertIn("Form 26AS Export", pdf.text)
        source_file = client.get(f"/api/compliance_26as/portal/form26as/source-file/{session['sync_batch_id']}")
        self.assertEqual(source_file.status_code, 200)
        self.assertEqual(source_file.json()["source_file_name"], "form26as.txt")

        retried = client.post(
            f"/api/compliance_26as/portal/form26as/retry/{session['id']}",
            json={"error_message": "Retry requested by user"},
            headers={"x-user-id": "sai"},
        )
        self.assertEqual(retried.status_code, 200)
        self.assertEqual(retried.json()["status"], "Retry Required")
        deleted = client.delete(f"/api/compliance_26as/portal/form26as/credentials/{session['id']}", headers={"x-user-id": "sai"})
        self.assertEqual(deleted.status_code, 200)
        self.assertEqual(deleted.json()["deleted"], 1)
        self.assertEqual(db.state["portalCredentialVault"], [])

        history = client.get("/api/compliance_26as/portal/form26as/history")
        self.assertEqual(history.status_code, 200)
        self.assertEqual(history.json()["sessions"][0]["id"], session["id"])
        self.assertGreaterEqual(len(history.json()["history"]), 5)

    def test_tds_receivables_empty_company_response_is_native(self):
        client = self.make_client(FakeDb(empty_state()))

        response = client.get("/api/compliance_26as/tds-receivables/accounted/transactions?company_id=404&table=deducted")

        self.assertEqual(response.status_code, 200)
        self.assertEqual(response.json()["rows"], [])
        self.assertEqual(response.json()["summary"]["deducted_count"], 0)


if __name__ == "__main__":
    unittest.main()
