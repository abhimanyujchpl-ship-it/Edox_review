import json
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
ASSET_ID = "22222222-2222-4222-8222-222222222222"
MODULE_RECORD_ID = "33333333-3333-4333-8333-333333333333"
BATCH_ID = "44444444-4444-4444-8444-444444444444"
RENT_ID = "66666666-6666-4666-8666-666666666666"


def compact_sql(statement) -> str:
    return " ".join(str(statement).split())


class FakeMappings:
    def __init__(self, rows):
        self._rows = rows

    def all(self):
        return self._rows


class FakeResult:
    def __init__(self, rows, rowcount=None):
        self._rows = rows
        self.rowcount = len(rows) if rowcount is None else rowcount

    def mappings(self):
        return FakeMappings(self._rows)


class FakeDb:
    def __init__(self, handler):
        self.handler = handler
        self.calls = []
        self.commits = 0

    def execute(self, statement, params=None):
        text = compact_sql(statement)
        params = params or {}
        self.calls.append((text, params))
        rows = self.handler(text, params)
        if rows is None:
            raise AssertionError(f"Unexpected SQL in tracker native route test: {text}")
        if isinstance(rows, FakeResult):
            return rows
        if isinstance(rows, tuple):
            return FakeResult(rows[0], rowcount=rows[1])
        return FakeResult(rows)

    def commit(self):
        self.commits += 1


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


def fixed_asset_row():
    return {
        "id": ASSET_ID,
        "entity_id": ENTITY_ID,
        "asset_no": "A-1",
        "asset_code": "FA-001",
        "vendor_code": "vendor 1",
        "vendor_name": "Vendor One",
        "vendor_code_mode": "AUTO",
        "category": "Plant",
        "asset_category_id": "",
        "sub_category": "Machinery",
        "schedule_iii_name": "Schedule PPE",
        "description": "Cutting machine",
        "account_date": "2026-01-01",
        "capitalised_date": "2026-01-01",
        "uploaded_by": "sai",
        "upload_mode": "MANUAL",
        "location_id": "loc-1",
        "location": "Bengaluru",
        "cost_centre_id": "cc-1",
        "cost_centre_name": "Factory",
        "person_in_charge": "Sai",
        "supplier_name": "Vendor One",
        "invoice_number": "INV-1",
        "invoice_date": "2026-01-01",
        "taxable_amount": "1000.00",
        "gst_amount": "180.00",
        "invoice_value": "1180.00",
        "depreciable_base": "WITH_GST",
        "cost": "1000.00",
        "gst": "180.00",
        "total_value": "1180.00",
        "capitalisation_date": "2026-01-01",
        "purchase_date": "2026-01-01",
        "useful_life_months": 60,
        "useful_life": "5",
        "residual_value": "50.00",
        "residual_rate_percent": "5",
        "depreciation_rate": "19",
        "accumulated_depreciation": "0",
        "net_value": "1000",
        "status": "Active",
        "gst_claimed": True,
        "depreciation_method": "SLM",
        "disposal_date": None,
        "sale_date": None,
        "sale_value": "0",
        "is_asset_sold": False,
        "depreciation_end_date": "2030-12-31",
        "asset_condition": "Good",
        "asset_ledger_name": "Plant Ledger",
        "remarks": "Ready",
        "assigned_to": "Sai",
        "notes": "Checked",
        "attachments": [{"id": "att-1", "file_url": "https://example.test/file.pdf"}],
        "created_at": "2026-01-01T00:00:00Z",
        "updated_at": "2026-01-02T00:00:00Z",
    }


def rent_row():
    return {
        "id": RENT_ID,
        "entity_id": ENTITY_ID,
        "party_name": "Rent Party",
        "address": "MG Road",
        "location": "Bengaluru",
        "agreement_date": "2026-01-01",
        "start_date": "2026-01-01",
        "end_date": "2026-12-31",
        "deposit": "5000.00",
        "rent_per_month": "1000.00",
        "increment_percent": "5.00",
        "attachments": [{"id": "rent-att-1", "filename": "agreement.pdf", "file_url": "https://example.test/agreement.pdf"}],
        "created_at": "2026-01-01T00:00:00Z",
        "updated_at": "2026-01-02T00:00:00Z",
    }


def insurance_record_data(*, policy_number: str = "POL-1", premium: float = 1200) -> dict:
    return {
        "policyNumber": policy_number,
        "partyName": "Acme Insurance",
        "premium": premium,
        "startDate": "2026-01-01",
        "endDate": "2026-12-31",
    }


def module_record_row(
    *,
    record_id: str = MODULE_RECORD_ID,
    data: dict | None = None,
    attachments: list[dict] | None = None,
) -> dict:
    row_data = data or insurance_record_data()
    row_attachments = attachments if attachments is not None else []
    return {
        "id": record_id,
        "entity_id": ENTITY_ID,
        "module_key": "insurance",
        "import_key": str(row_data.get("policyNumber", "")).lower(),
        "start_date": row_data.get("startDate"),
        "end_date": row_data.get("endDate"),
        "amount": row_data.get("premium", 0),
        "data": row_data,
        "row_data": row_data,
        "attachments": row_attachments,
        "created_at": "2026-01-01T00:00:00Z",
        "updated_at": "2026-01-02T00:00:00Z",
    }


def upload_batch_row(
    *,
    batch_id: str = BATCH_ID,
    module_key: str = "insurance",
    source_rows: list[dict] | None = None,
    result_summary: dict | None = None,
) -> dict:
    return {
        "id": batch_id,
        "entity_id": ENTITY_ID,
        "module_key": module_key,
        "file_name": f"{module_key}.xlsx",
        "file_type": "xlsx",
        "file_size": 1024,
        "module_name": "Rent" if module_key == "rent" else "Insurance",
        "uploaded_by": "sai",
        "total_rows": 2,
        "success_rows": 2,
        "failed_rows": 0,
        "duplicate_rows": 0,
        "skipped_rows": 0,
        "status": "Completed",
        "error_summary": "",
        "validation_status": "Validated",
        "created_at": "2026-01-03T00:00:00Z",
        "completed_at": "2026-01-03T00:00:01Z",
        "source_rows": source_rows or [],
        "failed_row_details": [],
        "result_summary": result_summary or {"inserted": 1, "updated": 1, "skipped": 0},
    }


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

    def test_entity_write_routes_are_served_natively(self):
        current = {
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

        def handler(sql, params):
            if "INSERT INTO tracker_entities" in sql:
                self.assertEqual(params["license_id"], 101)
                self.assertEqual(params["entity_name"], "New Entity")
                self.assertEqual(params["created_by"], 7)
                return [
                    {
                        **current,
                        "id": params["id"],
                        "entity_name": params["entity_name"],
                        "entity_code": params["entity_code"],
                        "financial_year": params["financial_year"],
                        "status": params["status"],
                    }
                ]
            if "SELECT * FROM tracker_entities" in sql and "id = :entity_id" in sql:
                self.assertEqual(params, {"entity_id": ENTITY_ID, "license_id": 101})
                return [current]
            if "UPDATE tracker_entities" in sql and "SET entity_name" in sql:
                self.assertEqual(params["entity_id"], ENTITY_ID)
                self.assertEqual(params["license_id"], 101)
                self.assertEqual(params["entity_name"], "Updated Entity")
                return [{**current, "entity_name": params["entity_name"], "entity_code": params["entity_code"]}]
            if "UPDATE tracker_entities" in sql and "SET status = 'inactive'" in sql:
                self.assertEqual(params, {"entity_id": ENTITY_ID, "license_id": 101})
                return [{**current, "status": "inactive"}]
            return None

        db = FakeDb(handler)
        client = self.make_client(db)

        create_response = client.post(
            "/api/tracker/entities",
            json={"entity_name": "New Entity", "entity_code": "NEW", "financial_year": "2026-27"},
        )
        update_response = client.put(
            f"/api/tracker/entities/{ENTITY_ID}",
            json={"entity_name": "Updated Entity", "entity_code": "UPD"},
        )
        delete_response = client.delete(f"/api/tracker/entities/{ENTITY_ID}")

        self.assertEqual(create_response.status_code, 201, create_response.text)
        self.assertEqual(create_response.json()["entity_name"], "New Entity")
        self.assertEqual(update_response.status_code, 200, update_response.text)
        self.assertEqual(update_response.json()["entity_name"], "Updated Entity")
        self.assertEqual(delete_response.status_code, 200, delete_response.text)
        self.assertEqual(delete_response.json()["status"], "inactive")
        self.assertEqual(db.commits, 3)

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

    def test_validation_tb_mock_is_served_natively(self):
        def handler(sql, params):
            if "FROM tracker_entities" in sql and "LIMIT 1" in sql:
                self.assertEqual(params, {"entity_id": ENTITY_ID, "license_id": 101})
                return [{"exists": 1}]
            if "SUM(rent_per_month)" in sql:
                self.assertEqual(params, {"entity_id": ENTITY_ID})
                return [{"total": "24000.00"}, {"total": "1200.00"}]
            if "SUM(deposit)" in sql:
                self.assertEqual(params, {"entity_id": ENTITY_ID})
                return [{"total": "5000.00"}, {"total": "1200.00"}]
            return None

        response = self.make_client(FakeDb(handler)).get(f"/api/tracker/validation/tb-mock?entity_id={ENTITY_ID}")

        self.assertEqual(response.status_code, 200, response.text)
        self.assertEqual(response.json()["status"], "unbalanced")
        self.assertEqual(response.json()["totals"], {"debit": 25200, "credit": 6200, "difference": 19000})
        self.assertEqual(response.json()["note"], "Phase 3 structure for trial-balance validation.")

    def test_rent_core_routes_are_served_natively(self):
        base_row = rent_row()

        def row_from_params(params, *, row_id=RENT_ID, attachments=None):
            return {
                **base_row,
                "id": row_id,
                "entity_id": params["entity_id"],
                "party_name": params["party_name"],
                "address": params["address"],
                "location": params["location"],
                "agreement_date": params["agreement_date"],
                "start_date": params["start_date"],
                "end_date": params["end_date"],
                "deposit": params["deposit"],
                "rent_per_month": params["rent_per_month"],
                "increment_percent": params["increment_percent"],
                "attachments": attachments if attachments is not None else json.loads(params["attachments"]),
            }

        def handler(sql, params):
            if "FROM tracker_entities" in sql and "LIMIT 1" in sql:
                self.assertEqual(params, {"entity_id": ENTITY_ID, "license_id": 101})
                return [{"exists": 1}]
            if "SELECT * FROM tracker_rents" in sql and "ORDER BY updated_at DESC" in sql:
                self.assertEqual(params, {"entity_id": ENTITY_ID})
                return [base_row]
            if "SELECT * FROM tracker_rents" in sql and "id = :id" in sql:
                self.assertEqual(params, {"id": RENT_ID, "entity_id": ENTITY_ID})
                return [base_row]
            if "INSERT INTO tracker_rents" in sql:
                self.assertEqual(params["entity_id"], ENTITY_ID)
                self.assertEqual(params["party_name"], "Rent Party")
                self.assertEqual(params["agreement_date"], "2026-01-01")
                self.assertEqual(params["rent_per_month"], 1000.0)
                return [row_from_params(params, row_id=params["id"])]
            if "UPDATE tracker_rents" in sql:
                self.assertEqual(params["id"], RENT_ID)
                self.assertEqual(params["entity_id"], ENTITY_ID)
                if params["location"] == "Mysuru":
                    self.assertEqual(params["rent_per_month"], 1200.0)
                return [row_from_params(params)]
            if "DELETE FROM tracker_rents" in sql:
                self.assertEqual(params, {"id": RENT_ID, "entity_id": ENTITY_ID})
                return ([], 1)
            return None

        db = FakeDb(handler)
        client = self.make_client(db)
        payload = {
            "partyName": "Rent Party",
            "address": "MG Road",
            "location": "Bengaluru",
            "agreementDate": "01-01-2026",
            "startDate": "01-01-2026",
            "endDate": "31-12-2026",
            "deposit": 5000,
            "rentPerMonth": 1000,
            "incrementPercent": 5,
        }

        list_response = client.get(f"/api/tracker/rent?entity_id={ENTITY_ID}")
        get_response = client.get(f"/api/tracker/rent/{RENT_ID}?entity_id={ENTITY_ID}")
        create_response = client.post(f"/api/tracker/rent?entity_id={ENTITY_ID}", json=payload)
        update_response = client.put(
            f"/api/tracker/rent/{RENT_ID}?entity_id={ENTITY_ID}",
            json={"location": "Mysuru", "rentPerMonth": 1200},
        )
        attachment_response = client.post(
            f"/api/tracker/rent/{RENT_ID}/attachments?entity_id={ENTITY_ID}",
            json={"filename": "renewal.pdf", "fileUrl": "data:application/pdf;base64,abc"},
        )
        delete_response = client.delete(f"/api/tracker/rent/{RENT_ID}?entity_id={ENTITY_ID}")

        self.assertEqual(list_response.status_code, 200, list_response.text)
        self.assertEqual(list_response.json()[0]["partyName"], "Rent Party")
        self.assertEqual(list_response.json()[0]["totalRentAmount"], 12000)
        self.assertEqual(get_response.status_code, 200, get_response.text)
        self.assertEqual(get_response.json()["id"], RENT_ID)
        self.assertEqual(create_response.status_code, 201, create_response.text)
        self.assertEqual(create_response.json()["agreementDate"], "2026-01-01")
        self.assertEqual(update_response.status_code, 200, update_response.text)
        self.assertEqual(update_response.json()["location"], "Mysuru")
        self.assertEqual(update_response.json()["rentPerMonth"], 1200)
        self.assertEqual(attachment_response.status_code, 200, attachment_response.text)
        self.assertEqual(attachment_response.json()["attachments"][-1]["filename"], "renewal.pdf")
        self.assertEqual(delete_response.status_code, 200, delete_response.text)
        self.assertEqual(delete_response.json(), {"message": "Rent record deleted"})
        self.assertGreaterEqual(db.commits, 4)

    def test_rent_import_and_upload_batches_are_served_natively(self):
        base_row = rent_row()
        import_rows = [
            {
                "partyName": "Rent Party",
                "address": "MG Road",
                "location": "Bengaluru",
                "agreementDate": "2026-01-01",
                "startDate": "2026-01-01",
                "endDate": "2026-12-31",
                "deposit": 5000,
                "rentPerMonth": 1000,
                "incrementPercent": 5,
            },
            {
                "partyName": "New Tenant",
                "address": "Church Street",
                "location": "Bengaluru",
                "agreementDate": "01-02-2026",
                "startDate": "01-02-2026",
                "endDate": "31-01-2027",
                "deposit": 3000,
                "rentPerMonth": 700,
                "incrementPercent": 4,
            },
        ]

        def row_from_params(params, *, row_id=None):
            return {
                **base_row,
                "id": row_id or params["id"],
                "entity_id": params["entity_id"],
                "party_name": params["party_name"],
                "address": params["address"],
                "location": params["location"],
                "agreement_date": params["agreement_date"],
                "start_date": params["start_date"],
                "end_date": params["end_date"],
                "deposit": params["deposit"],
                "rent_per_month": params["rent_per_month"],
                "increment_percent": params["increment_percent"],
                "attachments": json.loads(params["attachments"]),
            }

        def batch_from_params(params):
            return {
                **upload_batch_row(
                    batch_id=params["id"],
                    module_key="rent",
                    source_rows=json.loads(params["source_rows"]),
                    result_summary=json.loads(params["result_summary"]),
                ),
                "file_name": params["file_name"],
                "file_type": params["file_type"],
                "file_size": params["file_size"],
                "uploaded_by": params["uploaded_by"],
                "total_rows": params["total_rows"],
                "success_rows": params["success_rows"],
                "failed_rows": params["failed_rows"],
                "duplicate_rows": params["duplicate_rows"],
                "skipped_rows": params["skipped_rows"],
            }

        stored_batch = upload_batch_row(batch_id=BATCH_ID, module_key="rent", source_rows=import_rows)

        def handler(sql, params):
            if "FROM tracker_entities" in sql and "LIMIT 1" in sql:
                self.assertEqual(params, {"entity_id": ENTITY_ID, "license_id": 101})
                return [{"exists": 1}]
            if "SELECT * FROM tracker_rents" in sql and "ORDER BY updated_at DESC" in sql:
                self.assertEqual(params, {"entity_id": ENTITY_ID})
                return [base_row]
            if "SELECT * FROM tracker_rents" in sql and "id = :id" in sql:
                self.assertEqual(params["entity_id"], ENTITY_ID)
                return [base_row] if params["id"] == RENT_ID else []
            if "UPDATE tracker_rents" in sql:
                self.assertEqual(params["id"], RENT_ID)
                self.assertEqual(params["party_name"], "Rent Party")
                return [row_from_params(params, row_id=RENT_ID)]
            if "INSERT INTO tracker_rents" in sql:
                self.assertEqual(params["entity_id"], ENTITY_ID)
                self.assertEqual(params["party_name"], "New Tenant")
                self.assertEqual(params["start_date"], "2026-02-01")
                return [row_from_params(params)]
            if "INSERT INTO tracker_upload_batches" in sql:
                self.assertEqual(params["module_key"], "rent")
                self.assertEqual(params["success_rows"], 2)
                return [batch_from_params(params)]
            if "SELECT * FROM tracker_upload_batches" in sql and "ORDER BY created_at DESC" in sql:
                self.assertEqual(params, {"module_key": "rent", "entity_id": ENTITY_ID})
                return [stored_batch]
            if "SELECT * FROM tracker_upload_batches" in sql and "id = :id" in sql:
                self.assertEqual(params, {"module_key": "rent", "id": BATCH_ID, "entity_id": ENTITY_ID})
                return [stored_batch]
            if "DELETE FROM tracker_upload_batches" in sql:
                self.assertEqual(params, {"module_key": "rent", "id": BATCH_ID, "entity_id": ENTITY_ID})
                return ([], 1)
            return None

        db = FakeDb(handler)
        client = self.make_client(db)

        preview_response = client.post(f"/api/tracker/rent/import/preview?entity_id={ENTITY_ID}", json={"rows": import_rows})
        import_response = client.post(
            f"/api/tracker/rent/import?entity_id={ENTITY_ID}",
            json={
                "mode": "overwrite_insert",
                "meta": {"fileName": "rent.xlsx", "fileType": "xlsx", "fileSize": 1024, "uploadedBy": "sai"},
                "rows": import_rows,
            },
        )
        batches_response = client.get(f"/api/tracker/rent/upload-batches?entity_id={ENTITY_ID}")
        batch_response = client.get(f"/api/tracker/rent/upload-batches/{BATCH_ID}?entity_id={ENTITY_ID}")
        batch_delete_response = client.delete(f"/api/tracker/rent/upload-batches/{BATCH_ID}?entity_id={ENTITY_ID}")

        self.assertEqual(preview_response.status_code, 200, preview_response.text)
        self.assertEqual([row["status"] for row in preview_response.json()["rows"]], ["existing", "new"])
        self.assertEqual(import_response.status_code, 200, import_response.text)
        self.assertEqual(import_response.json()["updated"], 1)
        self.assertEqual(import_response.json()["inserted"], 1)
        self.assertTrue(import_response.json()["batchId"])
        self.assertEqual(batches_response.status_code, 200, batches_response.text)
        self.assertEqual(batches_response.json()[0]["fileName"], "rent.xlsx")
        self.assertEqual(batch_response.status_code, 200, batch_response.text)
        self.assertEqual(batch_response.json()["id"], BATCH_ID)
        self.assertEqual(batch_delete_response.status_code, 200, batch_delete_response.text)
        self.assertEqual(batch_delete_response.json(), {"message": "Upload batch deleted"})
        self.assertGreaterEqual(db.commits, 4)

    def test_generic_tracker_module_routes_are_served_natively(self):
        existing_data = insurance_record_data()
        new_data = insurance_record_data(policy_number="POL-2", premium=900)
        attachment_payload = {"filename": "policy.pdf", "fileUrl": "data:application/pdf;base64,abc"}
        import_rows = [existing_data, new_data]
        stored_batch = upload_batch_row(batch_id=BATCH_ID, module_key="insurance", source_rows=import_rows)

        def record_from_params(params, *, record_id=None):
            data = json.loads(params["data"])
            return module_record_row(
                record_id=record_id or params["id"],
                data=data,
                attachments=json.loads(params["attachments"]),
            )

        def batch_from_params(params):
            return {
                **upload_batch_row(
                    batch_id=params["id"],
                    module_key=params["module_key"],
                    source_rows=json.loads(params["source_rows"]),
                    result_summary=json.loads(params["result_summary"]),
                ),
                "file_name": params["file_name"],
                "file_type": params["file_type"],
                "file_size": params["file_size"],
                "uploaded_by": params["uploaded_by"],
                "total_rows": params["total_rows"],
                "success_rows": params["success_rows"],
                "failed_rows": params["failed_rows"],
                "duplicate_rows": params["duplicate_rows"],
                "skipped_rows": params["skipped_rows"],
            }

        def handler(sql, params):
            if "FROM tracker_entities" in sql and "LIMIT 1" in sql:
                self.assertEqual(params, {"entity_id": ENTITY_ID, "license_id": 101})
                return [{"exists": 1}]
            if "SELECT * FROM tracker_module_records" in sql and "import_key = :import_key" in sql:
                self.assertEqual(params["module_key"], "insurance")
                self.assertEqual(params["entity_id"], ENTITY_ID)
                if params["import_key"] == "pol-1":
                    return [module_record_row(data=existing_data)]
                if params["import_key"] == "pol-2":
                    return []
                return None
            if "SELECT * FROM tracker_module_records" in sql and "id = :id" in sql:
                self.assertEqual(params, {"module_key": "insurance", "id": MODULE_RECORD_ID, "entity_id": ENTITY_ID})
                return [module_record_row(data=existing_data)]
            if "SELECT * FROM tracker_module_records" in sql and "entity_id = :entity_id" in sql:
                self.assertEqual(params, {"module_key": "insurance", "entity_id": ENTITY_ID})
                return [module_record_row(data=existing_data)]
            if "INSERT INTO tracker_module_records" in sql:
                self.assertEqual(params["module_key"], "insurance")
                self.assertEqual(params["entity_id"], ENTITY_ID)
                self.assertIn(params["import_key"], {"pol-1", "pol-2"})
                return [record_from_params(params)]
            if "UPDATE tracker_module_records" in sql:
                self.assertEqual(params["module_key"], "insurance")
                self.assertEqual(params["id"], MODULE_RECORD_ID)
                return [record_from_params(params, record_id=MODULE_RECORD_ID)]
            if "DELETE FROM tracker_module_records" in sql:
                self.assertEqual(params, {"module_key": "insurance", "id": MODULE_RECORD_ID, "entity_id": ENTITY_ID})
                return ([], 1)
            if "INSERT INTO tracker_upload_batches" in sql:
                self.assertEqual(params["module_key"], "insurance")
                self.assertEqual(params["success_rows"], 2)
                return [batch_from_params(params)]
            if "SELECT * FROM tracker_upload_batches" in sql and "ORDER BY created_at DESC" in sql:
                self.assertEqual(params, {"module_key": "insurance", "entity_id": ENTITY_ID})
                return [stored_batch]
            if "SELECT * FROM tracker_upload_batches" in sql and "id = :id" in sql:
                self.assertEqual(params, {"module_key": "insurance", "id": BATCH_ID, "entity_id": ENTITY_ID})
                return [stored_batch]
            if "DELETE FROM tracker_upload_batches" in sql:
                self.assertEqual(params, {"module_key": "insurance", "id": BATCH_ID, "entity_id": ENTITY_ID})
                return ([], 1)
            return None

        db = FakeDb(handler)
        client = self.make_client(db)

        list_response = client.get(f"/api/tracker/insurance?entity_id={ENTITY_ID}")
        get_response = client.get(f"/api/tracker/insurance/{MODULE_RECORD_ID}?entity_id={ENTITY_ID}")
        create_response = client.post(f"/api/tracker/insurance?entity_id={ENTITY_ID}", json=existing_data)
        update_response = client.put(
            f"/api/tracker/insurance/{MODULE_RECORD_ID}?entity_id={ENTITY_ID}",
            json={"premium": 1500},
        )
        attachment_response = client.post(
            f"/api/tracker/insurance/{MODULE_RECORD_ID}/attachments?entity_id={ENTITY_ID}",
            json=attachment_payload,
        )
        preview_response = client.post(
            f"/api/tracker/insurance/import/preview?entity_id={ENTITY_ID}",
            json={"rows": import_rows},
        )
        import_response = client.post(
            f"/api/tracker/insurance/import?entity_id={ENTITY_ID}",
            json={
                "mode": "overwrite_insert",
                "meta": {"fileName": "insurance.xlsx", "fileType": "xlsx", "fileSize": 1024, "uploadedBy": "sai"},
                "rows": import_rows,
            },
        )
        batches_response = client.get(f"/api/tracker/insurance/upload-batches?entity_id={ENTITY_ID}")
        batch_response = client.get(f"/api/tracker/insurance/upload-batches/{BATCH_ID}?entity_id={ENTITY_ID}")
        batch_delete_response = client.delete(f"/api/tracker/insurance/upload-batches/{BATCH_ID}?entity_id={ENTITY_ID}")
        delete_response = client.delete(f"/api/tracker/insurance/{MODULE_RECORD_ID}?entity_id={ENTITY_ID}")

        self.assertEqual(list_response.status_code, 200, list_response.text)
        self.assertEqual(list_response.json()[0]["policyNumber"], "POL-1")
        self.assertEqual(get_response.status_code, 200, get_response.text)
        self.assertEqual(get_response.json()["id"], MODULE_RECORD_ID)
        self.assertEqual(create_response.status_code, 201, create_response.text)
        self.assertEqual(create_response.json()["policyNumber"], "POL-1")
        self.assertEqual(update_response.status_code, 200, update_response.text)
        self.assertEqual(update_response.json()["premium"], 1500)
        self.assertEqual(attachment_response.status_code, 200, attachment_response.text)
        self.assertEqual(attachment_response.json()["attachments"][-1]["filename"], "policy.pdf")
        self.assertEqual(preview_response.status_code, 200, preview_response.text)
        self.assertEqual([row["status"] for row in preview_response.json()["rows"]], ["existing", "new"])
        self.assertEqual(import_response.status_code, 200, import_response.text)
        self.assertEqual(import_response.json()["updated"], 1)
        self.assertEqual(import_response.json()["inserted"], 1)
        self.assertTrue(import_response.json()["batchId"])
        self.assertEqual(batches_response.status_code, 200, batches_response.text)
        self.assertEqual(batches_response.json()[0]["moduleKey"], "insurance")
        self.assertEqual(batch_response.status_code, 200, batch_response.text)
        self.assertEqual(batch_response.json()["id"], BATCH_ID)
        self.assertEqual(batch_delete_response.status_code, 200, batch_delete_response.text)
        self.assertEqual(batch_delete_response.json(), {"message": "Upload batch deleted"})
        self.assertEqual(delete_response.status_code, 200, delete_response.text)
        self.assertEqual(delete_response.json(), {"message": "Insurance record deleted"})
        self.assertGreaterEqual(db.commits, 6)

    def test_fixed_asset_read_routes_are_served_natively(self):
        asset = fixed_asset_row()

        def handler(sql, params):
            if "FROM tracker_entities" in sql and "LIMIT 1" in sql:
                self.assertEqual(params, {"entity_id": ENTITY_ID, "license_id": 101})
                return [{"exists": 1}]
            if "FROM fixed_assets" in sql and "LOWER(asset_code)" in sql:
                self.assertEqual(params, {"entity_id": ENTITY_ID, "asset_code": "fa-001"})
                return [asset]
            if "FROM fixed_assets" in sql and "ORDER BY updated_at DESC" in sql:
                self.assertEqual(params, {"entity_id": ENTITY_ID})
                return [asset]
            return None

        client = self.make_client(FakeDb(handler))

        test_response = client.get("/api/tracker/fixed-assets/test")
        template_response = client.get("/api/tracker/fixed-assets/template")
        assets_response = client.get(f"/api/tracker/fixed-assets/assets?entity_id={ENTITY_ID}&method=SLM")
        export_response = client.get(f"/api/tracker/fixed-assets/export?entity_id={ENTITY_ID}&search=FA-001")
        depreciation_response = client.get(f"/api/tracker/fixed-assets/assets/FA-001/depreciation?entity_id={ENTITY_ID}")
        schedule_response = client.get(f"/api/tracker/fixed-assets/depreciation-schedule?entity_id={ENTITY_ID}")
        monthly_response = client.get(f"/api/tracker/fixed-assets/reports/monthly-far?entity_id={ENTITY_ID}&month=1&year=2026")
        schedule_iii_response = client.get(f"/api/tracker/fixed-assets/reports/schedule-iii?entity_id={ENTITY_ID}")
        status_response = client.get(f"/api/tracker/fixed-assets/tracker-status?entity_id={ENTITY_ID}&status=Active")

        self.assertEqual(test_response.status_code, 200)
        self.assertEqual(test_response.json(), {"message": "Fixed Assets module working"})
        self.assertEqual(template_response.status_code, 200)
        self.assertIn("Asset Code", template_response.json()["columns"])

        self.assertEqual(assets_response.status_code, 200, assets_response.text)
        self.assertEqual(assets_response.json()[0]["assetCode"], "FA-001")
        self.assertEqual(assets_response.json()[0]["depreciableValue"], 1000)
        self.assertEqual(assets_response.json()[0]["residualValueAmount"], 50)
        self.assertEqual(assets_response.json()[0]["depreciationEndDate"], "2030-12-31")

        self.assertEqual(export_response.status_code, 200, export_response.text)
        self.assertTrue(export_response.json()["success"])
        self.assertEqual(export_response.json()["data"][0]["assetNo"], "A-1")

        self.assertEqual(depreciation_response.status_code, 200, depreciation_response.text)
        self.assertTrue(depreciation_response.json()["success"])
        self.assertEqual(depreciation_response.json()["data"][0]["financialYear"], "2025-26")

        self.assertEqual(schedule_response.status_code, 200, schedule_response.text)
        self.assertTrue(schedule_response.json()["success"])
        self.assertEqual(schedule_response.json()["data"][0]["assetCode"], "FA-001")

        self.assertEqual(monthly_response.status_code, 200, monthly_response.text)
        self.assertEqual(monthly_response.json()["data"][0]["additionsDuringMonth"], 1000)

        self.assertEqual(schedule_iii_response.status_code, 200, schedule_iii_response.text)
        self.assertEqual(schedule_iii_response.json()["data"][0]["scheduleIIIName"], "Schedule PPE")
        self.assertEqual(schedule_iii_response.json()["data"][0]["openingGrossBlock"], 1000)

        self.assertEqual(status_response.status_code, 200, status_response.text)
        self.assertEqual(status_response.json()["data"][0]["assetCondition"], "Good")

    def test_fixed_asset_history_and_master_reads_are_served_natively(self):
        def handler(sql, params):
            if "FROM tracker_entities" in sql and "LIMIT 1" in sql:
                self.assertEqual(params, {"entity_id": ENTITY_ID, "license_id": 101})
                return [{"exists": 1}]
            if "FROM fixed_asset_status_history" in sql:
                self.assertEqual(params, {"entity_id": ENTITY_ID, "asset_id": ASSET_ID})
                return [
                    {
                        "id": "hist-1",
                        "asset_id": ASSET_ID,
                        "entity_id": ENTITY_ID,
                        "old_status": "Active",
                        "new_status": "Repair",
                        "old_condition": "Good",
                        "new_condition": "Needs service",
                        "notes": "Service scheduled",
                        "updated_by": "sai",
                        "updated_at": "2026-02-01T00:00:00Z",
                    }
                ]
            if "FROM fixed_asset_useful_life_master" in sql:
                return [{"id": "life-1", "name": "Plant - Machinery", "useful_life_years": "5", "depreciation_rate": "19"}]
            if "FROM fixed_asset_class_master" in sql and "INNER JOIN" not in sql:
                return [{"id": "class-1", "class_name": "Plant"}]
            if "FROM fixed_asset_group_master" in sql and "INNER JOIN fixed_asset_class_master" in sql:
                return [{"id": "item-1", "class_id": "class-1", "group_name": "Machinery", "status": "Active", "class_name": "Plant"}]
            if "FROM fixed_asset_vendor_master" in sql:
                return [{"id": "vendor-1", "vendor_code": "vendor 1", "vendor_name": "Vendor One"}]
            if "FROM fixed_asset_location_master" in sql:
                return [{"id": "loc-1", "location_name": "Bengaluru"}]
            if "FROM fixed_asset_cost_centre_master" in sql:
                return [{"id": "cc-1", "cost_centre_name": "Factory"}]
            return None

        client = self.make_client(FakeDb(handler))

        history = client.get(f"/api/tracker/fixed-assets/tracker-status/{ASSET_ID}/history?entity_id={ENTITY_ID}")
        useful_life = client.get(f"/api/tracker/fixed-assets/masters/useful-life?entity_id={ENTITY_ID}")
        groups = client.get(f"/api/tracker/fixed-assets/masters/groups?entity_id={ENTITY_ID}")
        items = client.get(f"/api/tracker/fixed-assets/masters/items?entity_id={ENTITY_ID}")
        vendors = client.get(f"/api/tracker/fixed-assets/masters/vendors?entity_id={ENTITY_ID}")
        locations = client.get(f"/api/tracker/fixed-assets/masters/locations?entity_id={ENTITY_ID}")
        cost_centres = client.get(f"/api/tracker/fixed-assets/masters/cost-centres?entity_id={ENTITY_ID}")

        self.assertEqual(history.status_code, 200, history.text)
        self.assertEqual(history.json()["data"][0]["newStatus"], "Repair")
        self.assertEqual(useful_life.json()[0]["usefulLife"], 5)
        self.assertEqual(groups.json()[0]["groupName"], "Plant")
        self.assertEqual(items.json()[0]["itemName"], "Machinery")
        self.assertEqual(vendors.json()[0]["vendorCode"], "VENDOR-1")
        self.assertEqual(locations.json()[0]["locationName"], "Bengaluru")
        self.assertEqual(cost_centres.json()[0]["costCentreName"], "Factory")

    def test_fixed_asset_master_mutations_are_served_natively(self):
        def handler(sql, params):
            if "FROM tracker_entities" in sql and "LIMIT 1" in sql:
                self.assertEqual(params, {"entity_id": ENTITY_ID, "license_id": 101})
                return [{"exists": 1}]
            if "INSERT INTO fixed_asset_useful_life_master" in sql:
                self.assertEqual(params["entity_id"], ENTITY_ID)
                self.assertEqual(params["name"], "Plant - Machinery")
                self.assertEqual(params["useful_life"], 5)
                return [{"id": "life-1", "name": "Plant - Machinery", "useful_life_years": "5", "depreciation_rate": "19"}]
            if "UPDATE fixed_asset_useful_life_master" in sql:
                self.assertEqual(params["id"], "life-1")
                return [{"id": "life-1", "name": "Plant - Machinery Updated", "useful_life_years": "6", "depreciation_rate": "16"}]
            if "DELETE FROM fixed_asset_useful_life_master" in sql:
                self.assertEqual(params["id"], "life-1")
                return ([], 1)
            if "INSERT INTO fixed_asset_class_master" in sql:
                self.assertEqual(params["class_name"], "Plant")
                return [{"id": "class-1", "class_name": "Plant"}]
            if "UPDATE fixed_asset_class_master" in sql:
                self.assertEqual(params["id"], "class-1")
                return [{"id": "class-1", "class_name": "Plant Updated"}]
            if "DELETE FROM fixed_asset_class_master" in sql:
                self.assertEqual(params["id"], "class-1")
                return ([], 1)
            if "INSERT INTO fixed_asset_group_master" in sql:
                self.assertEqual(params["class_id"], "class-1")
                self.assertEqual(params["group_name"], "Machinery")
                return [{"id": "item-1", "class_id": "class-1", "group_name": "Machinery", "status": "Active"}]
            if "SELECT class_name FROM fixed_asset_class_master" in sql:
                return [{"class_name": "Plant"}]
            if "UPDATE fixed_asset_group_master" in sql:
                self.assertEqual(params["id"], "item-1")
                return [{"id": "item-1", "class_id": "class-1", "group_name": "Machinery", "status": "Inactive"}]
            if "DELETE FROM fixed_asset_group_master" in sql:
                self.assertEqual(params["id"], "item-1")
                return ([], 1)
            if "FROM fixed_asset_vendor_master" in sql and "LOWER(vendor_code)" in sql:
                return []
            if "FROM fixed_asset_vendor_master" in sql and "LOWER(vendor_name)" in sql:
                return []
            if "INSERT INTO fixed_asset_vendor_master" in sql:
                self.assertEqual(params["vendor_code"], "VEND-001")
                return [{"id": "vendor-1", "vendor_code": "VEND-001", "vendor_name": "Vendor One"}]
            if "FROM fixed_asset_location_master" in sql and "LOWER(location_name)" in sql:
                return []
            if "INSERT INTO fixed_asset_location_master" in sql:
                return [{"id": "loc-1", "location_name": "Bengaluru"}]
            if "FROM fixed_asset_cost_centre_master" in sql and "LOWER(cost_centre_name)" in sql:
                return []
            if "INSERT INTO fixed_asset_cost_centre_master" in sql:
                return [{"id": "cc-1", "cost_centre_name": "Factory"}]
            return None

        db = FakeDb(handler)
        client = self.make_client(db)

        useful_create = client.post(
            f"/api/tracker/fixed-assets/masters/useful-life?entity_id={ENTITY_ID}",
            json={"name": "Plant - Machinery", "usefulLife": 5, "depreciationRate": 19},
        )
        useful_update = client.put(
            f"/api/tracker/fixed-assets/masters/useful-life/life-1?entity_id={ENTITY_ID}",
            json={"name": "Plant - Machinery Updated", "usefulLife": 6, "depreciationRate": 16},
        )
        useful_delete = client.delete(f"/api/tracker/fixed-assets/masters/useful-life/life-1?entity_id={ENTITY_ID}")

        group_create = client.post(
            f"/api/tracker/fixed-assets/masters/groups?entity_id={ENTITY_ID}",
            json={"groupName": "Plant"},
        )
        group_update = client.put(
            f"/api/tracker/fixed-assets/masters/groups/class-1?entity_id={ENTITY_ID}",
            json={"groupName": "Plant Updated"},
        )
        group_delete = client.delete(f"/api/tracker/fixed-assets/masters/groups/class-1?entity_id={ENTITY_ID}")

        item_create = client.post(
            f"/api/tracker/fixed-assets/masters/items?entity_id={ENTITY_ID}",
            json={"groupId": "class-1", "itemName": "Machinery", "status": "Active"},
        )
        item_update = client.put(
            f"/api/tracker/fixed-assets/masters/items/item-1?entity_id={ENTITY_ID}",
            json={"status": "Inactive"},
        )
        item_delete = client.delete(f"/api/tracker/fixed-assets/masters/items/item-1?entity_id={ENTITY_ID}")

        vendor_create = client.post(
            f"/api/tracker/fixed-assets/masters/vendors?entity_id={ENTITY_ID}",
            json={"vendorCode": "VEND-001", "vendorName": "Vendor One", "vendorCodeMode": "MANUAL"},
        )
        location_create = client.post(
            f"/api/tracker/fixed-assets/masters/locations?entity_id={ENTITY_ID}",
            json={"locationName": "Bengaluru"},
        )
        cost_centre_create = client.post(
            f"/api/tracker/fixed-assets/masters/cost-centres?entity_id={ENTITY_ID}",
            json={"costCentreName": "Factory"},
        )

        self.assertEqual(useful_create.status_code, 201, useful_create.text)
        self.assertEqual(useful_create.json()["message"], "Useful life added successfully")
        self.assertEqual(useful_create.json()["data"]["usefulLife"], 5)
        self.assertEqual(useful_update.status_code, 200, useful_update.text)
        self.assertEqual(useful_update.json()["data"]["usefulLife"], 6)
        self.assertEqual(useful_delete.status_code, 200, useful_delete.text)
        self.assertTrue(useful_delete.json()["success"])

        self.assertEqual(group_create.status_code, 201, group_create.text)
        self.assertEqual(group_create.json()["data"]["groupName"], "Plant")
        self.assertEqual(group_update.status_code, 200, group_update.text)
        self.assertEqual(group_update.json()["data"]["groupName"], "Plant Updated")
        self.assertEqual(group_delete.status_code, 200, group_delete.text)

        self.assertEqual(item_create.status_code, 201, item_create.text)
        self.assertEqual(item_create.json()["data"]["groupName"], "Plant")
        self.assertEqual(item_update.status_code, 200, item_update.text)
        self.assertEqual(item_update.json()["data"]["status"], "Inactive")
        self.assertEqual(item_delete.status_code, 200, item_delete.text)

        self.assertEqual(vendor_create.status_code, 201, vendor_create.text)
        self.assertEqual(vendor_create.json()["data"]["vendorCode"], "VEND-001")
        self.assertEqual(location_create.status_code, 201, location_create.text)
        self.assertEqual(location_create.json()["data"]["locationName"], "Bengaluru")
        self.assertEqual(cost_centre_create.status_code, 201, cost_centre_create.text)
        self.assertEqual(cost_centre_create.json()["data"]["costCentreName"], "Factory")
        self.assertGreaterEqual(db.commits, 12)

    def test_fixed_asset_low_risk_writes_are_served_natively(self):
        asset = fixed_asset_row()
        attached_asset = {
            **asset,
            "attachments": [
                *asset["attachments"],
                {"id": "att-2", "filename": "status.pdf", "file_url": "data:application/pdf;base64,abc"},
            ],
        }
        status_asset = {
            **asset,
            "status": "Under Repair",
            "asset_condition": "Average",
            "location": "Mysuru",
            "assigned_to": "Ravi",
            "notes": "Service scheduled",
        }

        def handler(sql, params):
            if "FROM tracker_entities" in sql and "LIMIT 1" in sql:
                self.assertEqual(params, {"entity_id": ENTITY_ID, "license_id": 101})
                return [{"exists": 1}]
            if "DELETE FROM fixed_assets" in sql:
                self.assertEqual(params, {"entity_id": ENTITY_ID, "asset_id": ASSET_ID})
                return ([], 1)
            if "SELECT * FROM fixed_assets" in sql and "id = :asset_id" in sql:
                self.assertEqual(params, {"entity_id": ENTITY_ID, "asset_id": ASSET_ID})
                return [asset]
            if "SET attachments = CAST" in sql:
                self.assertEqual(params["entity_id"], ENTITY_ID)
                self.assertEqual(params["asset_id"], ASSET_ID)
                attachments = json.loads(params["attachments"])
                self.assertEqual(attachments[-1]["filename"], "status.pdf")
                self.assertEqual(attachments[-1]["file_url"], "data:application/pdf;base64,abc")
                return [attached_asset]
            if "SET status = :status" in sql:
                self.assertEqual(params["status"], "Under Repair")
                self.assertEqual(params["asset_condition"], "Average")
                self.assertEqual(params["location"], "Mysuru")
                self.assertEqual(params["assigned_to"], "Ravi")
                self.assertEqual(params["notes"], "Service scheduled")
                return [status_asset]
            if "INSERT INTO fixed_asset_status_history" in sql:
                self.assertEqual(params["old_status"], "Active")
                self.assertEqual(params["new_status"], "Under Repair")
                self.assertEqual(params["old_condition"], "Good")
                self.assertEqual(params["new_condition"], "Average")
                self.assertEqual(params["notes"], "Service scheduled")
                self.assertEqual(params["updated_by"], "sai")
                return []
            return None

        db = FakeDb(handler)
        client = self.make_client(db)

        delete_response = client.delete(f"/api/tracker/fixed-assets/assets/{ASSET_ID}?entity_id={ENTITY_ID}")
        attachment_response = client.post(
            f"/api/tracker/fixed-assets/assets/{ASSET_ID}/attachments?entity_id={ENTITY_ID}",
            json={"filename": "status.pdf", "fileUrl": "data:application/pdf;base64,abc"},
        )
        status_response = client.put(
            f"/api/tracker/fixed-assets/tracker-status/{ASSET_ID}?entity_id={ENTITY_ID}",
            json={
                "status": "Under Repair",
                "assetCondition": "Average",
                "location": "Mysuru",
                "assignedTo": "Ravi",
                "notes": "Service scheduled",
            },
        )

        self.assertEqual(delete_response.status_code, 200, delete_response.text)
        self.assertEqual(delete_response.json(), {"success": True, "message": "Asset deleted"})
        self.assertEqual(attachment_response.status_code, 200, attachment_response.text)
        self.assertTrue(attachment_response.json()["success"])
        self.assertEqual(attachment_response.json()["data"]["attachments"][-1]["filename"], "status.pdf")
        self.assertEqual(status_response.status_code, 200, status_response.text)
        self.assertEqual(status_response.json()["data"]["status"], "Under Repair")
        self.assertEqual(status_response.json()["data"]["assetCondition"], "Average")
        self.assertEqual(status_response.json()["data"]["assignedTo"], "Ravi")
        self.assertGreaterEqual(db.commits, 3)

    def test_fixed_asset_asset_create_and_update_are_served_natively(self):
        asset = fixed_asset_row()
        payload = {
            "assetNo": "A-1",
            "assetCode": "FA-001",
            "category": "Plant",
            "subCategory": "Machinery",
            "description": "Cutting machine",
            "location": "Bengaluru",
            "costCentreName": "Factory",
            "person": "Sai",
            "supplier": "Vendor One",
            "invoiceNo": "INV-1",
            "invoiceDate": "01-01-2026",
            "cost": 1000,
            "gst": 180,
            "totalValue": 1180,
            "capitalisationDate": "01-01-2026",
            "usefulLife": 5,
            "depreciationRate": "19%",
            "residualValue": 50,
            "residual_rate_percent": 5,
            "gst_claimed": True,
            "depreciation_method": "SLM",
            "status": "Active",
        }

        def row_from_params(params):
            return {
                **asset,
                "id": params["id"],
                "entity_id": params["entity_id"],
                "asset_no": params["asset_no"],
                "asset_code": params["asset_code"],
                "category": params["category"],
                "sub_category": params["sub_category"],
                "description": params["description"],
                "location": params["location"],
                "cost_centre_name": params["cost_centre_name"],
                "person_in_charge": params["person_in_charge"],
                "supplier_name": params["supplier_name"],
                "invoice_number": params["invoice_number"],
                "invoice_date": params["invoice_date"],
                "cost": params["cost"],
                "gst": params["gst"],
                "total_value": params["total_value"],
                "capitalisation_date": params["capitalisation_date"],
                "purchase_date": params["purchase_date"],
                "useful_life": params["useful_life"],
                "useful_life_months": params["useful_life_months"],
                "residual_value": params["residual_value"],
                "depreciation_rate": params["depreciation_rate"],
                "status": params["status"],
                "gst_claimed": params["gst_claimed"],
                "depreciation_method": params["depreciation_method"],
                "attachments": [],
            }

        def handler(sql, params):
            if "FROM tracker_entities" in sql and "LIMIT 1" in sql:
                self.assertEqual(params, {"entity_id": ENTITY_ID, "license_id": 101})
                return [{"exists": 1}]
            if "SELECT 1 FROM fixed_assets" in sql and "LOWER(asset_no)" in sql:
                self.assertEqual(params["entity_id"], ENTITY_ID)
                self.assertEqual(params["asset_no"], "A-1")
                return []
            if "FROM fixed_asset_vendor_master" in sql and "LOWER(vendor_name)" in sql:
                self.assertEqual(params, {"entity_id": ENTITY_ID, "vendor_name": "Vendor One"})
                return [{"id": "vendor-1", "vendor_code": "VEND-0001", "vendor_name": "Vendor One"}]
            if "FROM fixed_asset_location_master" in sql and "LOWER(location_name)" in sql:
                self.assertEqual(params, {"entity_id": ENTITY_ID, "location_name": "Bengaluru"})
                return [{"id": "33333333-3333-4333-8333-333333333333", "location_name": "Bengaluru"}]
            if "FROM fixed_asset_cost_centre_master" in sql and "LOWER(cost_centre_name)" in sql:
                self.assertEqual(params, {"entity_id": ENTITY_ID, "cost_centre_name": "Factory"})
                return [{"id": "44444444-4444-4444-8444-444444444444", "cost_centre_name": "Factory"}]
            if "INSERT INTO fixed_assets" in sql:
                self.assertEqual(params["entity_id"], ENTITY_ID)
                self.assertEqual(params["asset_no"], "A-1")
                self.assertEqual(params["asset_code"], "FA-001")
                self.assertEqual(params["vendor_code"], "VEND-0001")
                self.assertEqual(params["location_id"], "33333333-3333-4333-8333-333333333333")
                self.assertEqual(params["cost_centre_id"], "44444444-4444-4444-8444-444444444444")
                self.assertEqual(params["invoice_date"], "2026-01-01")
                self.assertEqual(params["cost"], 1180)
                self.assertEqual(params["total_value"], 1180)
                return [row_from_params(params)]
            if "UPDATE fixed_assets SET asset_no" in sql:
                self.assertEqual(params["entity_id"], ENTITY_ID)
                self.assertEqual(params["id"], ASSET_ID)
                self.assertEqual(params["asset_no"], "A-1")
                self.assertEqual(params["asset_code"], "FA-001")
                self.assertEqual(params["invoice_date"], "2026-01-01")
                self.assertEqual(params["cost"], 1000)
                self.assertEqual(params["total_value"], 1180)
                return [row_from_params(params)]
            return None

        db = FakeDb(handler)
        client = self.make_client(db)

        create_response = client.post(f"/api/tracker/fixed-assets/assets?entity_id={ENTITY_ID}", json=payload)
        update_response = client.put(f"/api/tracker/fixed-assets/assets/{ASSET_ID}?entity_id={ENTITY_ID}", json=payload)

        self.assertEqual(create_response.status_code, 201, create_response.text)
        self.assertEqual(create_response.json()["data"]["assetNo"], "A-1")
        self.assertEqual(create_response.json()["data"]["assetCode"], "FA-001")
        self.assertEqual(create_response.json()["data"]["supplier"], "Vendor One")
        self.assertEqual(update_response.status_code, 200, update_response.text)
        self.assertTrue(update_response.json()["success"])
        self.assertEqual(update_response.json()["data"]["cost"], 1000)
        self.assertGreaterEqual(db.commits, 2)

    def test_fixed_asset_import_is_served_natively(self):
        asset = fixed_asset_row()

        def row_from_params(params):
            return {
                **asset,
                "id": params["id"],
                "entity_id": params["entity_id"],
                "asset_no": params["asset_no"],
                "asset_code": params["asset_code"],
                "category": params["category"],
                "sub_category": params["sub_category"],
                "description": params["description"],
                "location": params["location"],
                "person_in_charge": params["person_in_charge"],
                "supplier_name": params["supplier_name"],
                "invoice_number": params["invoice_number"],
                "invoice_date": params["invoice_date"],
                "cost": params["cost"],
                "gst": params["gst"],
                "total_value": params["total_value"],
                "capitalisation_date": params["capitalisation_date"],
                "purchase_date": params["purchase_date"],
                "useful_life": params["useful_life"],
                "useful_life_months": params["useful_life_months"],
                "residual_value": params["residual_value"],
                "depreciation_rate": params["depreciation_rate"],
                "status": params["status"],
                "gst_claimed": params["gst_claimed"],
                "depreciation_method": params["depreciation_method"],
                "uploaded_by": params.get("uploaded_by", "sai"),
                "upload_mode": params.get("upload_mode", "UPLOAD"),
                "attachments": [],
            }

        def handler(sql, params):
            if "FROM tracker_entities" in sql and "LIMIT 1" in sql:
                self.assertEqual(params, {"entity_id": ENTITY_ID, "license_id": 101})
                return [{"exists": 1}]
            if "INSERT INTO fixed_asset_class_master" in sql:
                self.assertEqual(params["entity_id"], ENTITY_ID)
                return [{"id": "55555555-5555-4555-8555-555555555555", "class_name": params["class_name"]}]
            if "INSERT INTO fixed_asset_group_master" in sql:
                self.assertEqual(params["entity_id"], ENTITY_ID)
                self.assertEqual(params["class_id"], "55555555-5555-4555-8555-555555555555")
                return [{"id": "group-1", "class_id": params["class_id"], "group_name": params["group_name"], "status": params["status"]}]
            if "INSERT INTO fixed_asset_useful_life_master" in sql:
                self.assertEqual(params["entity_id"], ENTITY_ID)
                self.assertGreater(params["useful_life"], 0)
                return [{"id": "life-1", "name": params["name"], "useful_life_years": params["useful_life"], "depreciation_rate": params["depreciation_rate"]}]
            if "SELECT * FROM fixed_assets" in sql and "LOWER(asset_code)" in sql:
                self.assertEqual(params["entity_id"], ENTITY_ID)
                if params["asset_code"] == "fa-001":
                    return [asset]
                if params["asset_code"] == "fa-002":
                    return []
                return None
            if "SELECT 1 FROM fixed_assets" in sql and "LOWER(asset_no)" in sql:
                self.assertEqual(params["entity_id"], ENTITY_ID)
                return []
            if "FROM fixed_asset_vendor_master" in sql and "LOWER(vendor_name)" in sql:
                return []
            if "SELECT vendor_code FROM fixed_asset_vendor_master" in sql:
                return []
            if "INSERT INTO fixed_asset_vendor_master" in sql:
                return [{"vendor_code": params["vendor_code"], "vendor_name": params["vendor_name"]}]
            if "UPDATE fixed_assets SET asset_no" in sql:
                self.assertEqual(params["id"], ASSET_ID)
                self.assertEqual(params["asset_code"], "FA-001")
                self.assertEqual(params["cost"], 2000)
                self.assertEqual(params["total_value"], 2360)
                return [row_from_params(params)]
            if "INSERT INTO fixed_assets" in sql:
                self.assertEqual(params["asset_code"], "FA-002")
                self.assertEqual(params["uploaded_by"], "sai")
                self.assertEqual(params["upload_mode"], "UPLOAD")
                self.assertEqual(params["cost"], 1180)
                self.assertEqual(params["total_value"], 1180)
                return [row_from_params(params)]
            return None

        db = FakeDb(handler)
        client = self.make_client(db)
        response = client.post(
            f"/api/tracker/fixed-assets/import?entity_id={ENTITY_ID}",
            json={
                "mode": "overwrite_insert",
                "rows": [
                    {
                        "assetNo": "A-1",
                        "assetCode": "FA-001",
                        "category": "Plant",
                        "subCategory": "Machinery",
                        "description": "Updated cutting machine",
                        "cost": 2000,
                        "gst": 360,
                        "totalValue": 2360,
                        "usefulLife": 5,
                        "depreciationRate": 19,
                    },
                    {
                        "assetNo": "A-2",
                        "assetCode": "FA-002",
                        "category": "Building",
                        "subCategory": "Office",
                        "description": "Office building",
                        "supplier": "Vendor Two",
                        "cost": 1000,
                        "gst": 180,
                        "totalValue": 1180,
                        "usefulLife": 10,
                        "depreciationRate": 9.5,
                    },
                    {"description": "Missing code"},
                ],
            },
        )

        self.assertEqual(response.status_code, 200, response.text)
        self.assertEqual(response.json(), {"success": True, "inserted": 1, "updated": 1, "skipped": 1})
        self.assertGreaterEqual(db.commits, 4)

    def test_unknown_deep_routes_still_fall_back_to_sidecar_proxy(self):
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
                "/api/tracker/legacy-unknown/path/extra?mode=test",
                headers={"x-platform-gateway-token": "client-token", "authorization": "Bearer user-token"},
                json={"payload": True},
            )

        self.assertEqual(response.status_code, 202)
        self.assertEqual(response.json(), {"proxied": True})
        self.assertEqual(len(FakeAsyncClient.instances), 1)
        call = FakeAsyncClient.instances[0].calls[0]
        self.assertEqual(call["method"], "POST")
        self.assertEqual(call["url"], "http://127.0.0.1:5201/api/legacy-unknown/path/extra")
        self.assertEqual(call["params"], [("mode", "test")])
        self.assertEqual(call["headers"]["x-platform-gateway-token"], "server-token")
        self.assertEqual(call["headers"]["authorization"], "Bearer user-token")


if __name__ == "__main__":
    unittest.main()
