import unittest
import json

from fastapi import FastAPI
from fastapi.testclient import TestClient

from app.api import payroll
from app.core.database import get_db
from app.core.security import LocalAuthUser, get_current_user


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
        self.commits = 0

    def execute(self, statement, params=None):
        text = compact_sql(statement)
        params = params or {}
        self.calls.append((text, params))
        rows = self.handler(text, params)
        if rows is None:
            raise AssertionError(f"Unexpected SQL in payroll native route test: {text}")
        return FakeResult(rows)

    def commit(self):
        self.commits += 1


class PayrollNativeRoutesTests(unittest.TestCase):
    def make_user(self, *, assigned_entity_ids: list[int] | None = None) -> LocalAuthUser:
        return LocalAuthUser(
            id=7,
            username="sai",
            email="sai@example.com",
            full_name="Sai",
            role="ADMIN",
            is_active=True,
            license_id=101,
            workspace_id=101,
            workspace_role="admin",
            license_is_active=True,
            is_assigned_user=assigned_entity_ids is not None,
            assigned_entity_ids=assigned_entity_ids,
        )

    def make_client(self, user: LocalAuthUser | None = None, db: FakeDb | None = None) -> TestClient:
        app = FastAPI()
        app.include_router(payroll.router)

        def _override_current_user():
            return user or self.make_user()

        app.dependency_overrides[get_current_user] = _override_current_user
        if db is not None:
            def _override_get_db():
                yield db

            app.dependency_overrides[get_db] = _override_get_db
        return TestClient(app)

    def test_shell_routes_are_served_natively_without_sidecar(self):
        client = self.make_client()

        health_response = client.get("/api/payroll/health")
        menu_response = client.get("/api/payroll/menu")

        self.assertEqual(health_response.status_code, 200)
        self.assertEqual(health_response.json(), {"module": "Payroll", "status": "ready", "backend": "platform"})

        self.assertEqual(menu_response.status_code, 200)
        self.assertEqual(menu_response.json()["module"], "Payroll")
        self.assertIn("Dashboard", menu_response.json()["primary"])
        self.assertIn("Business Settings", menu_response.json()["primary"])

    def test_overview_preserves_shell_payload_and_entity_access(self):
        client = self.make_client(self.make_user(assigned_entity_ids=[42]))

        allowed_response = client.get("/api/payroll/overview?entity_id=42")
        denied_response = client.get("/api/payroll/overview?entity_id=43")

        self.assertEqual(allowed_response.status_code, 200)
        self.assertEqual(
            allowed_response.json(),
            {
                "entity_id": 42,
                "module": "Payroll",
                "status": "shell_ready",
                "message": "Payroll module shell is ready. Business logic will be added phase by phase.",
            },
        )
        self.assertEqual(denied_response.status_code, 403)
        self.assertEqual(denied_response.json(), {"detail": "Access denied for selected entity."})

    def test_access_context_is_served_from_platform_database(self):
        def handler(sql, params):
            if "lower(payload->>'email')" in sql:
                self.assertEqual(params, {"email": "sai@example.com"})
                return [
                    {
                        "id": 11,
                        "entity_id": 42,
                        "record_code": "USR-11",
                        "display_name": "Sai Payroll",
                        "is_active": True,
                        "payload": {
                            "email": "sai@example.com",
                            "user_name": "Sai Payroll",
                            "payroll_role": "Payroll Admin",
                            "linked_employee_id": 21,
                            "entity_access": [42],
                            "status": "active",
                        },
                    }
                ]
            if "WHERE id = :employee_id" in sql:
                self.assertEqual(params, {"employee_id": 21, "entity_id": 42})
                return [
                    {
                        "id": 21,
                        "record_code": "EMP-21",
                        "display_name": "Sai Employee",
                        "is_active": True,
                        "payload": {
                            "employee_code": "emp-21",
                            "display_name": "Sai Employee",
                            "department_id": 5,
                            "department_name": "Finance",
                            "designation_id": 9,
                            "designation_name": "Manager",
                            "reporting_manager_id": 10,
                            "reporting_manager_name": "Owner",
                            "work_email": "sai@example.com",
                        },
                    }
                ]
            return None

        response = self.make_client(db=FakeDb(handler)).get("/api/payroll/access-context?entity_id=42")

        self.assertEqual(response.status_code, 200)
        payload = response.json()
        self.assertTrue(payload["success"])
        self.assertEqual(payload["data"]["role_category"], "admin")
        self.assertTrue(payload["data"]["is_payroll_admin"])
        self.assertEqual(payload["data"]["payroll_role"], "Payroll Admin")
        self.assertEqual(payload["data"]["employee_id"], 21)
        self.assertEqual(payload["data"]["employee_code"], "EMP-21")
        self.assertEqual(payload["data"]["employee"]["department"], "Finance")
        self.assertTrue(payload["data"]["permissions"]["can_manage"])

    def test_access_context_rejects_unmapped_payroll_user_without_sidecar(self):
        def handler(sql, params):
            if "lower(payload->>'email')" in sql:
                return []
            return None

        response = self.make_client(db=FakeDb(handler)).get("/api/payroll/access-context?entity_id=42")

        self.assertEqual(response.status_code, 403)
        self.assertEqual(response.json(), {"detail": "You do not have permission to access this payroll resource."})

    def test_leave_approvers_filters_active_approver_roles(self):
        def handler(sql, params):
            if "lower(payload->>'email')" in sql:
                return [
                    {
                        "id": 11,
                        "entity_id": 42,
                        "record_code": "USR-11",
                        "display_name": "Sai Payroll",
                        "is_active": True,
                        "payload": {
                            "email": "sai@example.com",
                            "user_name": "Sai Payroll",
                            "payroll_role": "Payroll User",
                            "entity_access": [42],
                            "status": "active",
                        },
                    }
                ]
            if "master_type = 'employee'" in sql:
                return []
            if "AND entity_id = :entity_id" in sql and "is_active = TRUE" in sql:
                self.assertEqual(params, {"entity_id": 42})
                return [
                    {
                        "id": 30,
                        "record_code": "APP-1",
                        "display_name": "Approver One",
                        "is_active": True,
                        "payload": {
                            "user_name": "Approver One",
                            "email": "approver@example.com",
                            "payroll_role": "Payroll Approver",
                            "entity_access": [42],
                            "status": "active",
                        },
                    },
                    {
                        "id": 31,
                        "record_code": "USR-1",
                        "display_name": "User One",
                        "is_active": True,
                        "payload": {
                            "user_name": "User One",
                            "email": "user@example.com",
                            "payroll_role": "Payroll User",
                            "entity_access": [42],
                            "status": "active",
                        },
                    },
                    {
                        "id": 32,
                        "record_code": "APP-2",
                        "display_name": "Inactive Approver",
                        "is_active": True,
                        "payload": {
                            "user_name": "Inactive Approver",
                            "email": "inactive@example.com",
                            "payroll_role": "Payroll Approver",
                            "entity_access": [42],
                            "status": "inactive",
                        },
                    },
                ]
            return None

        response = self.make_client(db=FakeDb(handler)).get("/api/payroll/leave-approvers?entity_id=42")

        self.assertEqual(response.status_code, 200)
        self.assertEqual(
            response.json(),
            {
                "success": True,
                "data": [
                    {
                        "id": 30,
                        "record_code": "APP-1",
                        "display_name": "Approver One",
                        "is_active": True,
                        "payload": {
                            "user_name": "Approver One",
                            "email": "approver@example.com",
                            "payroll_role": "Payroll Approver",
                        },
                    }
                ],
            },
        )

    def test_leave_dashboard_recalculates_and_returns_native_cards_for_admin(self):
        def handler(sql, params):
            if "lower(payload->>'email')" in sql:
                return [self.payroll_user_row()]
            if "master_type = 'employee'" in sql and "ORDER BY display_name ASC" in sql:
                self.assertEqual(params, {"entity_id": 42})
                return [self.employee_record_row()]
            if "master_type = 'employee'" in sql and "ORDER BY updated_at DESC" in sql:
                self.assertEqual(params["entity_id"], 42)
                self.assertEqual(params["employee_id"], 21)
                return [self.employee_record_row()]
            if "master_type = 'leave_type'" in sql:
                return [
                    self.master_record_row(
                        record_id=71,
                        master_type="leave_type",
                        record_code="CL",
                        display_name="Casual Leave",
                        payload={
                            "leave_type_code": "CL",
                            "leave_type_name": "Casual Leave",
                            "paid_unpaid": "Paid",
                            "annual_quota": 12,
                        },
                    )
                ]
            if "FROM payroll_leave_applications" in sql and "ORDER BY created_at ASC" in sql:
                return [
                    {
                        "id": 901,
                        "entity_id": 42,
                        "employee_id": 21,
                        "employee_code": "EMP-21",
                        "employee_name": "Payroll Employee",
                        "status": "pending",
                        "payload": {"leave_type": "CL", "from_date": "2026-02-02", "to_date": "2026-02-03", "leave_days": 2},
                    },
                    {
                        "id": 902,
                        "entity_id": 42,
                        "employee_id": 21,
                        "employee_code": "EMP-21",
                        "employee_name": "Payroll Employee",
                        "status": "approved",
                        "payload": {"leave_type": "CL", "from_date": "2026-03-02", "to_date": "2026-03-02", "leave_days": 1},
                    },
                ]
            if "master_type = 'holiday'" in sql:
                return []
            if "INSERT INTO payroll_leave_balances" in sql:
                self.assertEqual(params["entity_id"], 42)
                self.assertEqual(params["employee_id"], 21)
                self.assertEqual(params["leave_type_code"], "CL")
                self.assertEqual(params["opening_balance"], 12)
                self.assertEqual(params["used_leave"], 1)
                self.assertEqual(params["pending_leave"], 2)
                self.assertEqual(params["available_balance"], 9)
                return [self.leave_balance_row(balance_year=params["balance_year"])]
            if "transaction_type = 'Opening Balance'" in sql and "SELECT 1" in sql:
                return []
            if "INSERT INTO payroll_leave_ledger" in sql:
                return []
            if "reference_type = 'leave_application'" in sql and "SELECT 1" in sql:
                return []
            if "SELECT * FROM payroll_leave_balances" in sql:
                self.assertEqual(params["entity_id"], 42)
                self.assertNotIn("employee_id", params)
                return [self.leave_balance_row(balance_year=params["balance_year"])]
            if "SELECT status, COUNT(*)::int AS count" in sql:
                self.assertEqual(params, {"entity_id": 42})
                return [
                    {"status": "pending", "count": 1},
                    {"status": "approved", "count": 1},
                    {"status": "rejected", "count": 0},
                ]
            return None

        db = FakeDb(handler)
        response = self.make_client(db=db).get("/api/payroll/leave-dashboard?entity_id=42")

        self.assertEqual(response.status_code, 200)
        payload = response.json()
        self.assertTrue(payload["success"])
        self.assertEqual(payload["data"]["role"], "admin")
        self.assertEqual(payload["data"]["cards"]["available_leave"], 9)
        self.assertEqual(payload["data"]["cards"]["pending_leave"], 2)
        self.assertEqual(payload["data"]["cards"]["used_leave"], 1)
        self.assertEqual(payload["data"]["cards"]["pending_requests"], 1)
        self.assertEqual(payload["data"]["cards"]["approved_requests"], 1)
        self.assertEqual(payload["data"]["cards"]["total_leave_requests"], 2)
        self.assertEqual(payload["data"]["balances"][0]["leave_type_code"], "CL")
        self.assertEqual(db.commits, 1)

    def test_leave_balances_scope_to_mapped_employee_for_payroll_user(self):
        payroll_user = self.payroll_user_row(role="Payroll User")
        payroll_user["payload"]["linked_employee_id"] = 21

        def handler(sql, params):
            if "lower(payload->>'email')" in sql:
                return [payroll_user]
            if "master_type = 'employee'" in sql and "id = :employee_id" in sql:
                return [self.employee_record_row()]
            if "master_type = 'leave_type'" in sql:
                return []
            if "FROM payroll_leave_applications" in sql:
                return []
            if "master_type = 'holiday'" in sql:
                return []
            if "SELECT * FROM payroll_leave_balances" in sql:
                self.assertEqual(params["entity_id"], 42)
                self.assertEqual(params["employee_id"], 21)
                return [self.leave_balance_row(balance_year=params["balance_year"])]
            return None

        db = FakeDb(handler)
        response = self.make_client(db=db).get("/api/payroll/leave-balances?entity_id=42&employee_id=999")

        self.assertEqual(response.status_code, 200)
        payload = response.json()
        self.assertEqual(payload["data"][0]["employee_id"], 21)
        self.assertEqual(payload["data"][0]["available_balance"], 9)
        self.assertEqual(db.commits, 1)

    def test_leave_ledger_runs_natively_for_admin_employee_filter(self):
        def handler(sql, params):
            if "lower(payload->>'email')" in sql:
                return [self.payroll_user_row()]
            if "master_type = 'employee'" in sql and "ORDER BY display_name ASC" in sql:
                self.assertEqual(params, {"entity_id": 42, "employee_id": 21})
                return [self.employee_record_row()]
            if "master_type = 'employee'" in sql and "ORDER BY updated_at DESC" in sql:
                return [self.employee_record_row()]
            if "master_type = 'leave_type'" in sql:
                return []
            if "FROM payroll_leave_applications" in sql:
                return []
            if "master_type = 'holiday'" in sql:
                return []
            if "SELECT * FROM payroll_leave_ledger" in sql:
                self.assertEqual(params, {"entity_id": 42, "employee_id": 21})
                return [self.leave_ledger_row()]
            return None

        db = FakeDb(handler)
        response = self.make_client(db=db).get("/api/payroll/leave-ledger?entity_id=42&employee_id=21")

        self.assertEqual(response.status_code, 200)
        payload = response.json()
        self.assertEqual(payload["data"][0]["transaction_type"], "Leave Applied")
        self.assertEqual(payload["data"][0]["debit"], 2)
        self.assertEqual(db.commits, 1)

    def test_leave_balances_require_mapped_employee_for_payroll_user(self):
        payroll_user = self.payroll_user_row(role="Payroll User")
        payroll_user["payload"].pop("employee_name", None)

        def handler(sql, params):
            if "lower(payload->>'email')" in sql:
                return [payroll_user]
            if "master_type = 'employee'" in sql:
                return []
            return None

        db = FakeDb(handler)
        response = self.make_client(db=db).get("/api/payroll/leave-balances?entity_id=42")

        self.assertEqual(response.status_code, 403)
        self.assertEqual(response.json(), {"detail": "No employee record is mapped to this user. Please contact Payroll Admin."})
        self.assertEqual(db.commits, 0)

    def test_leave_application_list_scopes_to_mapped_employee(self):
        payroll_user = self.payroll_user_row(role="Payroll User")
        payroll_user["payload"]["linked_employee_id"] = 21

        def handler(sql, params):
            if "lower(payload->>'email')" in sql:
                return [payroll_user]
            if "master_type = 'employee'" in sql and "id = :employee_id" in sql:
                return [self.employee_record_row()]
            if "SELECT 1 FROM companies" in sql:
                return [{"exists": 1}]
            if "FROM payroll_leave_applications" in sql and "ORDER BY updated_at DESC" in sql:
                self.assertEqual(params, {"entity_id": 42})
                return [
                    self.leave_application_row(record_id=990),
                    self.leave_application_row(
                        id=991,
                        employee_id=22,
                        employee_code="EMP-22",
                        employee_name="Other Employee",
                        payload={"employee_id": 22, "employee_code": "EMP-22", "employee_name": "Other Employee"},
                    ),
                ]
            return None

        response = self.make_client(db=FakeDb(handler)).get("/api/payroll/leave-applications?entity_id=42")

        self.assertEqual(response.status_code, 200)
        payload = response.json()
        self.assertTrue(payload["success"])
        self.assertEqual(len(payload["data"]), 1)
        self.assertEqual(payload["data"][0]["employee_id"], 21)

    def test_leave_application_create_applies_mapped_employee_and_syncs_balances(self):
        payroll_user = self.payroll_user_row(role="Payroll User")
        payroll_user["payload"]["linked_employee_id"] = 21
        balance_insert_count = 0

        def handler(sql, params):
            nonlocal balance_insert_count
            if "lower(payload->>'email')" in sql:
                return [payroll_user]
            if "master_type = 'employee'" in sql and "id = :employee_id" in sql:
                return [self.employee_record_row()]
            if "SELECT 1 FROM companies" in sql:
                return [{"exists": 1}]
            if "FROM payroll_master_records" in sql and "master_type = 'payroll_user'" in sql:
                return [
                    {
                        "id": 31,
                        "entity_id": 42,
                        "record_code": "MGR-1",
                        "display_name": "Manager User",
                        "is_active": True,
                        "payload": {
                            "email": "manager@example.com",
                            "user_name": "Manager User",
                            "payroll_role": "Payroll Manager",
                            "entity_access": [42],
                            "status": "active",
                        },
                    }
                ]
            if "master_type = 'employee'" in sql and "ORDER BY updated_at DESC" in sql:
                return [self.employee_record_row()]
            if "master_type = 'leave_type'" in sql:
                return [
                    self.master_record_row(
                        record_id=71,
                        master_type="leave_type",
                        record_code="CL",
                        display_name="Casual Leave",
                        payload={"leave_type_code": "CL", "leave_type_name": "Casual Leave", "paid_unpaid": "Paid", "annual_quota": 12},
                    )
                ]
            if "FROM payroll_leave_applications" in sql and "status IN ('pending', 'approved')" in sql:
                return []
            if "FROM payroll_leave_applications" in sql and "ORDER BY created_at ASC" in sql:
                return []
            if "master_type = 'holiday'" in sql:
                return []
            if "INSERT INTO payroll_leave_balances" in sql:
                balance_insert_count += 1
                self.assertEqual(params["employee_id"], 21)
                self.assertEqual(params["leave_type_code"], "CL")
                return [self.leave_balance_row(balance_year=params["balance_year"], available_balance=12, used_leave=0, pending_leave=0)]
            if "transaction_type = 'Opening Balance'" in sql and "SELECT 1" in sql:
                return [{"exists": 1}]
            if "reference_type = 'leave_application'" in sql and "SELECT 1" in sql:
                return []
            if "INSERT INTO payroll_leave_ledger" in sql:
                return []
            if "INSERT INTO payroll_leave_applications" in sql:
                saved_payload = json.loads(params["payload"])
                self.assertEqual(params["employee_id"], 21)
                self.assertEqual(params["employee_code"], "EMP-21")
                self.assertEqual(params["employee_name"], "Payroll Employee")
                self.assertEqual(params["status"], "pending")
                self.assertEqual(saved_payload["employee_name"], "Payroll Employee")
                self.assertEqual(saved_payload["leave_days"], 1)
                self.assertEqual(saved_payload["leave_payment_type"], "paid")
                return [self.leave_application_row(id=990, status="pending", payload=saved_payload)]
            return None

        db = FakeDb(handler)
        response = self.make_client(db=db).post(
            "/api/payroll/leave-applications",
            json={
                "entity_id": 42,
                "reporting_to": "manager@example.com",
                "leave_type": "CL",
                "from_date": "2026-01-05",
                "to_date": "2026-01-05",
                "reason": "Personal work",
            },
        )

        self.assertEqual(response.status_code, 200)
        payload = response.json()
        self.assertEqual(payload["message"], "Leave Application saved successfully.")
        self.assertEqual(payload["data"]["employee_id"], 21)
        self.assertGreaterEqual(balance_insert_count, 2)
        self.assertEqual(db.commits, 1)

    def test_leave_application_approval_syncs_attendance_and_balances(self):
        def handler(sql, params):
            if "lower(payload->>'email')" in sql:
                return [self.payroll_user_row()]
            if "SELECT * FROM payroll_leave_applications" in sql and "WHERE id = :record_id" in sql:
                self.assertEqual(params, {"record_id": 990, "entity_id": 42})
                return [self.leave_application_row(id=990, status="pending")]
            if "UPDATE payroll_leave_applications" in sql and "SET status = :status" in sql:
                saved_payload = json.loads(params["payload"])
                self.assertEqual(params["status"], "approved")
                self.assertEqual(saved_payload["approver_remarks"], "Approved")
                return [self.leave_application_row(id=990, status="approved", payload=saved_payload)]
            if "UPDATE payroll_attendance_records" in sql and "operation_key LIKE" in sql:
                return []
            if "FROM payroll_attendance_records" in sql and "ORDER BY updated_at DESC" in sql:
                return []
            if "INSERT INTO payroll_attendance_records" in sql:
                saved_payload = json.loads(params["payload"])
                self.assertEqual(params["operation_key"], "LEAVE-990-2026-01-05")
                self.assertEqual(params["status"], "leave")
                self.assertEqual(saved_payload["source"], "leave_application")
                return [self.attendance_operation_row(record_id=870, status="leave", attendance_date=params["operation_date"], payload=saved_payload)]
            if "UPDATE payroll_attendance_records" in sql and "department_id = :department_id" in sql:
                self.assertEqual(params["record_id"], 870)
                self.assertEqual(params["attendance_status"], "leave")
                return []
            if "master_type = 'employee'" in sql and "ORDER BY updated_at DESC" in sql:
                return [self.employee_record_row()]
            if "master_type = 'leave_type'" in sql:
                return [
                    self.master_record_row(
                        record_id=71,
                        master_type="leave_type",
                        record_code="CL",
                        display_name="Casual Leave",
                        payload={"leave_type_code": "CL", "leave_type_name": "Casual Leave", "paid_unpaid": "Paid", "annual_quota": 12},
                    )
                ]
            if "FROM payroll_leave_applications" in sql and "ORDER BY created_at ASC" in sql:
                return [self.leave_application_row(id=990, status="approved")]
            if "master_type = 'holiday'" in sql:
                return []
            if "INSERT INTO payroll_leave_balances" in sql:
                return [self.leave_balance_row(balance_year=params["balance_year"], available_balance=11, used_leave=1, pending_leave=0)]
            if "transaction_type = 'Opening Balance'" in sql and "SELECT 1" in sql:
                return [{"exists": 1}]
            if "reference_type = 'leave_application'" in sql and "SELECT 1" in sql:
                return []
            if "INSERT INTO payroll_leave_ledger" in sql:
                return []
            return None

        db = FakeDb(handler)
        response = self.make_client(db=db).patch(
            "/api/payroll/leave-applications/990/status",
            json={"entity_id": 42, "status": "approved", "remarks": "Approved"},
        )

        self.assertEqual(response.status_code, 200)
        self.assertEqual(response.json()["message"], "Leave Application status updated successfully.")
        self.assertEqual(response.json()["data"]["status"], "approved")
        self.assertEqual(db.commits, 1)

    def test_leave_application_status_rejects_self_approval(self):
        payroll_user = self.payroll_user_row(role="Payroll Manager")
        payroll_user["payload"]["linked_employee_id"] = 21

        def handler(sql, params):
            if "lower(payload->>'email')" in sql:
                return [payroll_user]
            if "master_type = 'employee'" in sql and "id = :employee_id" in sql:
                return [self.employee_record_row()]
            if "SELECT * FROM payroll_leave_applications" in sql:
                return [self.leave_application_row(id=990, status="pending")]
            return None

        db = FakeDb(handler)
        response = self.make_client(db=db).patch(
            "/api/payroll/leave-applications/990/status",
            json={"entity_id": 42, "status": "approved", "remarks": "Approved"},
        )

        self.assertEqual(response.status_code, 403)
        self.assertEqual(response.json(), {"detail": "You cannot approve or reject your own leave application."})
        self.assertEqual(db.commits, 0)

    def test_approval_reimbursement_list_scopes_to_mapped_employee(self):
        payroll_user = self.payroll_user_row(role="Payroll User")
        payroll_user["payload"]["linked_employee_id"] = 21

        def handler(sql, params):
            if "lower(payload->>'email')" in sql:
                return [payroll_user]
            if "master_type = 'employee'" in sql and "id = :employee_id" in sql:
                return [self.employee_record_row()]
            if "SELECT 1 FROM companies" in sql:
                return [{"exists": 1}]
            if "FROM payroll_reimbursements" in sql and "ORDER BY updated_at DESC" in sql:
                self.assertEqual(params, {"entity_id": 42})
                return [
                    self.approval_operation_row(table="payroll_reimbursements", record_id=1000),
                    self.approval_operation_row(
                        table="payroll_reimbursements",
                        record_id=1001,
                        employee_id=22,
                        employee_code="EMP-22",
                        employee_name="Other Employee",
                        payload={"employee_id": 22, "employee_code": "EMP-22", "employee_name": "Other Employee"},
                    ),
                ]
            return None

        response = self.make_client(db=FakeDb(handler)).get("/api/payroll/approvals/reimbursements?entity_id=42")

        self.assertEqual(response.status_code, 200)
        payload = response.json()
        self.assertTrue(payload["success"])
        self.assertEqual(len(payload["data"]), 1)
        self.assertEqual(payload["data"][0]["employee_id"], 21)

    def test_approval_reimbursement_create_applies_mapped_employee(self):
        payroll_user = self.payroll_user_row(role="Payroll User")
        payroll_user["payload"]["linked_employee_id"] = 21

        def handler(sql, params):
            if "lower(payload->>'email')" in sql:
                return [payroll_user]
            if "master_type = 'employee'" in sql and "id = :employee_id" in sql:
                return [self.employee_record_row()]
            if "SELECT 1 FROM companies" in sql:
                return [{"exists": 1}]
            if "INSERT INTO payroll_reimbursements" in sql:
                saved_payload = json.loads(params["payload"])
                self.assertEqual(params["entity_id"], 42)
                self.assertEqual(params["employee_id"], 21)
                self.assertEqual(params["employee_code"], "EMP-21")
                self.assertEqual(params["employee_name"], "Payroll Employee")
                self.assertEqual(params["amount"], 1250.0)
                self.assertEqual(params["operation_date"], "2026-01-05")
                self.assertEqual(params["status"], "pending")
                self.assertEqual(saved_payload["status"], "pending")
                self.assertEqual(saved_payload["expense_type"], "Travel")
                return [
                    self.approval_operation_row(
                        table="payroll_reimbursements",
                        record_id=1000,
                        status="pending",
                        payload=saved_payload,
                    )
                ]
            return None

        db = FakeDb(handler)
        response = self.make_client(db=db).post(
            "/api/payroll/approvals/reimbursements",
            json={
                "entity_id": 42,
                "employee_name": "Changed By Client",
                "expense_type": "Travel",
                "claim_date": "2026-01-05",
                "amount": 1250,
                "status": "approved",
            },
        )

        self.assertEqual(response.status_code, 200)
        payload = response.json()
        self.assertEqual(payload["message"], "Reimbursement saved successfully.")
        self.assertEqual(payload["data"]["employee_id"], 21)
        self.assertEqual(payload["data"]["status"], "pending")
        self.assertEqual(db.commits, 1)

    def test_missed_punch_approval_requires_remarks(self):
        def handler(sql, params):
            if "lower(payload->>'email')" in sql:
                return [self.payroll_user_row()]
            if "SELECT * FROM payroll_missed_punch_requests" in sql and "WHERE id = :record_id" in sql:
                self.assertEqual(params, {"record_id": 1001, "entity_id": 42})
                return [self.approval_operation_row(table="payroll_missed_punch_requests", record_id=1001)]
            return None

        db = FakeDb(handler)
        response = self.make_client(db=db).patch(
            "/api/payroll/approvals/missed-punch/1001/status",
            json={"entity_id": 42, "status": "approved"},
        )

        self.assertEqual(response.status_code, 422)
        self.assertEqual(response.json()["detail"]["errors"], {"remarks": "Remark is required."})
        self.assertEqual(db.commits, 0)

    def test_missed_punch_approval_syncs_attendance(self):
        def handler(sql, params):
            if "lower(payload->>'email')" in sql:
                return [self.payroll_user_row()]
            if "SELECT * FROM payroll_missed_punch_requests" in sql and "WHERE id = :record_id" in sql:
                return [self.approval_operation_row(table="payroll_missed_punch_requests", record_id=1001)]
            if "UPDATE payroll_missed_punch_requests" in sql and "SET status = :status" in sql:
                saved_payload = json.loads(params["payload"])
                self.assertEqual(params["status"], "approved")
                self.assertEqual(saved_payload["approver_remarks"], "Approved")
                return [
                    self.approval_operation_row(
                        table="payroll_missed_punch_requests",
                        record_id=1001,
                        status="approved",
                        payload=saved_payload,
                    )
                ]
            if "FROM payroll_attendance_records" in sql and "ORDER BY updated_at DESC" in sql:
                self.assertEqual(params["entity_id"], 42)
                self.assertEqual(params["attendance_date"], "2026-01-05")
                self.assertEqual(params["employee_id"], 21)
                return []
            if "INSERT INTO payroll_attendance_records" in sql:
                saved_payload = json.loads(params["payload"])
                self.assertEqual(params["operation_key"], "MISSED-PUNCH-1001-2026-01-05")
                self.assertEqual(params["operation_date"], "2026-01-05")
                self.assertEqual(saved_payload["correction_source"], "missed_punch_approval")
                self.assertEqual(saved_payload["check_in_time"], "09:15")
                return [
                    self.attendance_operation_row(
                        record_id=870,
                        status="present",
                        attendance_date=params["operation_date"],
                        operation_key=params["operation_key"],
                        payload=saved_payload,
                    )
                ]
            if "UPDATE payroll_attendance_records" in sql and "department_id = :department_id" in sql:
                self.assertEqual(params["record_id"], 870)
                self.assertEqual(params["entity_id"], 42)
                self.assertEqual(params["attendance_status"], "present")
                self.assertEqual(params["check_in_time"], "09:15")
                return []
            return None

        db = FakeDb(handler)
        response = self.make_client(db=db).patch(
            "/api/payroll/approvals/missed-punch/1001/status",
            json={"entity_id": 42, "status": "approved", "remarks": "Approved"},
        )

        self.assertEqual(response.status_code, 200)
        self.assertEqual(response.json()["message"], "Missed Punch status updated successfully.")
        self.assertEqual(response.json()["data"]["status"], "approved")
        self.assertEqual(db.commits, 1)

    def test_approval_delete_requires_admin_for_payroll_user(self):
        payroll_user = self.payroll_user_row(role="Payroll User")
        payroll_user["payload"]["linked_employee_id"] = 21

        def handler(sql, params):
            if "lower(payload->>'email')" in sql:
                return [payroll_user]
            if "master_type = 'employee'" in sql and "id = :employee_id" in sql:
                return [self.employee_record_row()]
            return None

        db = FakeDb(handler)
        response = self.make_client(db=db).delete("/api/payroll/approvals/reimbursements/1000?entity_id=42")

        self.assertEqual(response.status_code, 403)
        self.assertEqual(response.json(), {"detail": "You do not have permission to access this payroll approval resource."})
        self.assertEqual(db.commits, 0)

    def test_voucher_approval_list_runs_natively_for_admin(self):
        def handler(sql, params):
            if "lower(payload->>'email')" in sql:
                return [self.payroll_user_row()]
            if "SELECT 1 FROM companies" in sql:
                self.assertEqual(params, {"entity_id": 42})
                return [{"exists": 1}]
            if "FROM payroll_vouchers" in sql and "ORDER BY updated_at DESC" in sql:
                self.assertEqual(params, {"entity_id": 42, "month": "2026-01"})
                return [self.approval_operation_row(table="payroll_vouchers", record_id=1010)]
            return None

        response = self.make_client(db=FakeDb(handler)).get("/api/payroll/approvals/vouchers?entity_id=42&month=2026-01")

        self.assertEqual(response.status_code, 200)
        payload = response.json()
        self.assertTrue(payload["success"])
        self.assertEqual(payload["data"][0]["operation_key"], "VCH-1010")
        self.assertEqual(payload["data"][0]["payload"]["voucher_type"], "credit")

    def test_voucher_approval_create_runs_natively_for_admin(self):
        def handler(sql, params):
            if "lower(payload->>'email')" in sql:
                return [self.payroll_user_row()]
            if "SELECT 1 FROM companies" in sql:
                return [{"exists": 1}]
            if "INSERT INTO payroll_vouchers" in sql:
                saved_payload = json.loads(params["payload"])
                self.assertEqual(params["entity_id"], 42)
                self.assertEqual(params["employee_id"], 21)
                self.assertEqual(params["employee_code"], "EMP-21")
                self.assertEqual(params["employee_name"], "Payroll Employee")
                self.assertEqual(params["operation_key"], "VCH-2026-01-001")
                self.assertEqual(params["payroll_month"], "2026-01")
                self.assertEqual(params["amount"], 5000.0)
                self.assertEqual(params["status"], "approved")
                self.assertEqual(saved_payload["status"], "approved")
                self.assertEqual(saved_payload["taxable"], True)
                return [
                    self.approval_operation_row(
                        table="payroll_vouchers",
                        record_id=1010,
                        status="approved",
                        payload=saved_payload,
                    )
                ]
            return None

        db = FakeDb(handler)
        response = self.make_client(db=db).post(
            "/api/payroll/approvals/vouchers",
            json={
                "entity_id": 42,
                "employee_id": 21,
                "employee_code": "EMP-21",
                "employee_name": "Payroll Employee",
                "voucher_code": "vch-2026-01-001",
                "voucher_type": "credit",
                "head": "Bonus",
                "amount": 5000,
                "payroll_month": "2026-01",
                "taxable": True,
                "status": "approved",
            },
        )

        self.assertEqual(response.status_code, 200)
        payload = response.json()
        self.assertEqual(payload["message"], "Voucher saved successfully.")
        self.assertEqual(payload["data"]["status"], "approved")
        self.assertEqual(db.commits, 1)

    def test_voucher_approval_requires_payroll_month(self):
        def handler(sql, params):
            if "lower(payload->>'email')" in sql:
                return [self.payroll_user_row()]
            if "SELECT 1 FROM companies" in sql:
                return [{"exists": 1}]
            return None

        db = FakeDb(handler)
        response = self.make_client(db=db).post(
            "/api/payroll/approvals/vouchers",
            json={
                "entity_id": 42,
                "employee_name": "Payroll Employee",
                "voucher_type": "credit",
                "head": "Bonus",
                "amount": 5000,
                "status": "pending",
            },
        )

        self.assertEqual(response.status_code, 422)
        self.assertEqual(response.json()["detail"]["errors"], {"payroll_month": "Payroll month is required."})
        self.assertEqual(db.commits, 0)

    def test_voucher_approval_rejects_payroll_user(self):
        def handler(sql, params):
            if "lower(payload->>'email')" in sql:
                return [self.payroll_user_row(role="Payroll User")]
            return None

        db = FakeDb(handler)
        response = self.make_client(db=db).get("/api/payroll/approvals/vouchers?entity_id=42")

        self.assertEqual(response.status_code, 403)
        self.assertEqual(response.json(), {"detail": "You do not have permission to access this payroll approval resource."})
        self.assertEqual(db.commits, 0)

    def test_payout_batches_list_runs_natively_for_admin(self):
        def handler(sql, params):
            if "lower(payload->>'email')" in sql:
                return [self.payroll_user_row()]
            if "SELECT 1 FROM companies" in sql:
                self.assertEqual(params, {"entity_id": 42})
                return [{"exists": 1}]
            if "FROM payroll_payout_batches" in sql and "WHERE id = :batch_id" in sql:
                self.assertEqual(params, {"batch_id": 1200, "entity_id": 42})
                return [self.payout_batch_row(record_id=1200)]
            if "FROM payroll_payout_lines" in sql:
                self.assertEqual(params, {"batch_id": 1200, "entity_id": 42})
                return [
                    self.payout_line_row(record_id=1210, payout_batch_id=1200, employee_name="A Employee", net_payable=60000),
                    self.payout_line_row(record_id=1211, payout_batch_id=1200, employee_name="B Employee", net_payable=65000),
                ]
            if "FROM payroll_payout_batches" in sql and "ORDER BY updated_at DESC" in sql:
                self.assertEqual(params, {"entity_id": 42, "month": "2026-01"})
                return [self.payout_batch_row(record_id=1200)]
            return None

        response = self.make_client(db=FakeDb(handler)).get("/api/payroll/payouts?entity_id=42&month=2026-01")

        self.assertEqual(response.status_code, 200)
        payload = response.json()
        self.assertTrue(payload["success"])
        self.assertEqual(payload["data"]["batches"][0]["id"], 1200)
        self.assertEqual(payload["data"]["batches"][0]["total_employees"], 2)
        self.assertEqual(payload["data"]["active_batch"]["id"], 1200)
        self.assertEqual(len(payload["data"]["active_batch"]["lines"]), 2)
        self.assertEqual(payload["data"]["active_batch"]["lines"][0]["net_payable"], 60000)

    def test_payout_batches_list_rejects_non_admin_payroll_user(self):
        def handler(sql, params):
            if "lower(payload->>'email')" in sql:
                return [self.payroll_user_row(role="Payroll User")]
            return None

        response = self.make_client(db=FakeDb(handler)).get("/api/payroll/payouts?entity_id=42&month=2026-01")

        self.assertEqual(response.status_code, 403)
        self.assertEqual(response.json(), {"detail": "You do not have permission to access this payroll resource."})

    def test_payout_batches_list_requires_entity_id(self):
        response = self.make_client(db=FakeDb(lambda _sql, _params: None)).get("/api/payroll/payouts")

        self.assertEqual(response.status_code, 400)
        self.assertEqual(response.json(), {"detail": "entity_id is required."})

    def test_payout_create_from_salary_advice_runs_natively(self):
        batch_inserts = 0
        line_inserts = 0

        def handler(sql, params):
            nonlocal batch_inserts, line_inserts
            if "lower(payload->>'email')" in sql:
                return [self.payroll_user_row()]
            if "FROM payroll_salary_advice_batches" in sql:
                self.assertEqual(params, {"entity_id": 42, "payroll_month": "2026-01"})
                return [self.salary_advice_batch_row()]
            if "FROM payroll_salary_advice_lines" in sql:
                self.assertEqual(params, {"entity_id": 42, "batch_id": 1190})
                return [
                    self.salary_advice_line_row(record_id=1180, employee_name="A Employee", draft_net_payable_placeholder=60000),
                    self.salary_advice_line_row(record_id=1181, employee_name="B Employee", draft_net_payable_placeholder=65000),
                ]
            if "INSERT INTO payroll_payout_batches" in sql:
                batch_inserts += 1
                self.assertEqual(
                    params,
                    {
                        "entity_id": 42,
                        "salary_advice_batch_id": 1190,
                        "payroll_month": "2026-01",
                        "total_employees": 2,
                        "total_net_payable": 125000.0,
                        "payload": json.dumps({"note": "Payout control batch only. No bank transfer is triggered."}),
                        "user_id": 7,
                    },
                )
                return [self.payout_batch_row(record_id=1200, status="draft", total_net_payable=125000)]
            if "INSERT INTO payroll_payout_lines" in sql:
                line_inserts += 1
                saved_payload = json.loads(params["payload"])
                self.assertEqual(params["payout_batch_id"], 1200)
                self.assertEqual(params["entity_id"], 42)
                self.assertIn(params["salary_advice_line_id"], {1180, 1181})
                self.assertEqual(params["user_id"], 7)
                self.assertEqual(saved_payload["salary_advice_line"]["id"], params["salary_advice_line_id"])
                if params["salary_advice_line_id"] == 1180:
                    self.assertEqual(params["net_payable"], 60000.0)
                if params["salary_advice_line_id"] == 1181:
                    self.assertEqual(params["net_payable"], 65000.0)
                return []
            if "SELECT * FROM payroll_payout_batches" in sql and "WHERE id = :batch_id" in sql:
                return [self.payout_batch_row(record_id=1200, status="draft", total_net_payable=125000)]
            if "FROM payroll_payout_lines" in sql:
                return [
                    self.payout_line_row(record_id=1210, payout_batch_id=1200, status="draft", employee_name="A Employee", net_payable=60000),
                    self.payout_line_row(record_id=1211, payout_batch_id=1200, status="draft", employee_name="B Employee", net_payable=65000),
                ]
            return None

        db = FakeDb(handler)
        response = self.make_client(db=db).post(
            "/api/payroll/payouts/create-from-salary-advice",
            json={"entity_id": 42, "payroll_month": "2026-01"},
        )

        self.assertEqual(response.status_code, 200)
        payload = response.json()
        self.assertEqual(payload["message"], "Payout batch created from locked draft salary advice.")
        self.assertEqual(payload["data"]["status"], "draft")
        self.assertEqual(len(payload["data"]["lines"]), 2)
        self.assertEqual(batch_inserts, 1)
        self.assertEqual(line_inserts, 2)
        self.assertEqual(db.commits, 1)

    def test_payout_create_from_salary_advice_requires_valid_month(self):
        def handler(sql, params):
            if "lower(payload->>'email')" in sql:
                return [self.payroll_user_row()]
            return None

        db = FakeDb(handler)
        response = self.make_client(db=db).post(
            "/api/payroll/payouts/create-from-salary-advice",
            json={"entity_id": 42, "payroll_month": "2026-13"},
        )

        self.assertEqual(response.status_code, 422)
        self.assertEqual(
            response.json()["detail"],
            {"message": "Payroll month is required.", "errors": {"payroll_month": "Payroll month must be in YYYY-MM format."}},
        )
        self.assertEqual(db.commits, 0)

    def test_payout_create_from_salary_advice_requires_locked_batch(self):
        def handler(sql, params):
            if "lower(payload->>'email')" in sql:
                return [self.payroll_user_row()]
            if "FROM payroll_salary_advice_batches" in sql:
                return []
            return None

        db = FakeDb(handler)
        response = self.make_client(db=db).post(
            "/api/payroll/payouts/create-from-salary-advice",
            json={"entity_id": 42, "payroll_month": "2026-01"},
        )

        self.assertEqual(response.status_code, 422)
        self.assertEqual(response.json(), {"detail": "Locked draft salary advice is required before payout creation."})
        self.assertEqual(db.commits, 0)

    def test_payout_create_from_salary_advice_requires_lines(self):
        def handler(sql, params):
            if "lower(payload->>'email')" in sql:
                return [self.payroll_user_row()]
            if "FROM payroll_salary_advice_batches" in sql:
                return [self.salary_advice_batch_row()]
            if "FROM payroll_salary_advice_lines" in sql:
                return []
            return None

        db = FakeDb(handler)
        response = self.make_client(db=db).post(
            "/api/payroll/payouts/create-from-salary-advice",
            json={"entity_id": 42, "payroll_month": "2026-01"},
        )

        self.assertEqual(response.status_code, 422)
        self.assertEqual(response.json(), {"detail": "Salary advice has no lines to create payout."})
        self.assertEqual(db.commits, 0)

    def test_payout_batch_approve_runs_natively(self):
        def handler(sql, params):
            if "lower(payload->>'email')" in sql:
                return [self.payroll_user_row()]
            if "SELECT 1 FROM companies" in sql:
                return [{"exists": 1}]
            if "UPDATE payroll_payout_batches" in sql and "SET status = 'approved'" in sql:
                self.assertEqual(params, {"user_id": 7, "batch_id": 1200, "entity_id": 42})
                return [self.payout_batch_row(record_id=1200, status="approved")]
            if "UPDATE payroll_payout_lines" in sql and "CASE WHEN status = 'held'" in sql:
                self.assertEqual(params, {"user_id": 7, "batch_id": 1200, "entity_id": 42})
                return []
            if "FROM payroll_payout_batches" in sql and "WHERE id = :batch_id" in sql:
                return [self.payout_batch_row(record_id=1200, status="approved")]
            if "FROM payroll_payout_lines" in sql:
                return [
                    self.payout_line_row(record_id=1210, payout_batch_id=1200, status="approved"),
                    self.payout_line_row(record_id=1211, payout_batch_id=1200, status="held"),
                ]
            return None

        db = FakeDb(handler)
        response = self.make_client(db=db).post("/api/payroll/payouts/1200/approve", json={"entity_id": 42})

        self.assertEqual(response.status_code, 200)
        payload = response.json()
        self.assertEqual(payload["message"], "Payout approved successfully.")
        self.assertEqual(payload["data"]["status"], "approved")
        self.assertEqual(len(payload["data"]["lines"]), 2)
        self.assertEqual(db.commits, 1)

    def test_payout_batch_approve_returns_not_found_for_paid_batch(self):
        def handler(sql, params):
            if "lower(payload->>'email')" in sql:
                return [self.payroll_user_row()]
            if "SELECT 1 FROM companies" in sql:
                return [{"exists": 1}]
            if "UPDATE payroll_payout_batches" in sql and "SET status = 'approved'" in sql:
                return []
            return None

        db = FakeDb(handler)
        response = self.make_client(db=db).post("/api/payroll/payouts/1200/approve", json={"entity_id": 42})

        self.assertEqual(response.status_code, 404)
        self.assertEqual(response.json(), {"detail": "Payout batch not found or cannot be approved."})
        self.assertEqual(db.commits, 0)

    def test_payout_batch_hold_runs_natively_and_recalculates(self):
        def handler(sql, params):
            if "lower(payload->>'email')" in sql:
                return [self.payroll_user_row()]
            if "SELECT 1 FROM companies" in sql:
                return [{"exists": 1}]
            if "UPDATE payroll_payout_lines" in sql and "payment_remarks = COALESCE" in sql:
                self.assertEqual(
                    params,
                    {"status": "held", "payment_remarks": "Bank issue", "user_id": 7, "batch_id": 1200, "entity_id": 42, "line_id": 1210},
                )
                return []
            if "COUNT(*)::integer AS total_employees" in sql:
                self.assertEqual(params, {"batch_id": 1200, "entity_id": 42})
                return [{"total_employees": 2, "total_net_payable": 125000, "paid_count": 0, "held_count": 1, "failed_count": 0}]
            if "UPDATE payroll_payout_batches" in sql and "total_employees = :total_employees" in sql:
                self.assertEqual(
                    params,
                    {"total_employees": 2, "total_net_payable": 125000.0, "status": "held", "batch_id": 1200, "entity_id": 42},
                )
                return []
            if "FROM payroll_payout_batches" in sql and "WHERE id = :batch_id" in sql:
                return [self.payout_batch_row(record_id=1200, status="held")]
            if "FROM payroll_payout_lines" in sql:
                return [
                    self.payout_line_row(record_id=1210, payout_batch_id=1200, status="held", payment_remarks="Bank issue"),
                    self.payout_line_row(record_id=1211, payout_batch_id=1200, status="approved"),
                ]
            return None

        db = FakeDb(handler)
        response = self.make_client(db=db).post(
            "/api/payroll/payouts/1200/hold",
            json={"entity_id": 42, "line_id": 1210, "remarks": "Bank issue"},
        )

        self.assertEqual(response.status_code, 200)
        payload = response.json()
        self.assertEqual(payload["message"], "Payout hold updated successfully.")
        self.assertEqual(payload["data"]["status"], "held")
        self.assertEqual(payload["data"]["lines"][0]["payment_remarks"], "Bank issue")
        self.assertEqual(db.commits, 1)

    def test_payout_batch_release_hold_runs_natively(self):
        def handler(sql, params):
            if "lower(payload->>'email')" in sql:
                return [self.payroll_user_row()]
            if "SELECT 1 FROM companies" in sql:
                return [{"exists": 1}]
            if "UPDATE payroll_payout_lines" in sql and "payment_remarks = COALESCE" in sql:
                self.assertEqual(
                    params,
                    {"status": "approved", "payment_remarks": None, "user_id": 7, "batch_id": 1200, "entity_id": 42, "line_id": 1210},
                )
                return []
            if "COUNT(*)::integer AS total_employees" in sql:
                return [{"total_employees": 2, "total_net_payable": 125000, "paid_count": 0, "held_count": 0, "failed_count": 0}]
            if "UPDATE payroll_payout_batches" in sql and "total_employees = :total_employees" in sql:
                self.assertEqual(params["status"], "approved")
                return []
            if "FROM payroll_payout_batches" in sql and "WHERE id = :batch_id" in sql:
                return [self.payout_batch_row(record_id=1200, status="approved")]
            if "FROM payroll_payout_lines" in sql:
                return [self.payout_line_row(record_id=1210, payout_batch_id=1200, status="approved")]
            return None

        db = FakeDb(handler)
        response = self.make_client(db=db).post(
            "/api/payroll/payouts/1200/release-hold",
            json={"entity_id": 42, "line_id": 1210},
        )

        self.assertEqual(response.status_code, 200)
        self.assertEqual(response.json()["message"], "Payout hold released successfully.")
        self.assertEqual(response.json()["data"]["status"], "approved")
        self.assertEqual(db.commits, 1)

    def test_payout_record_payment_runs_natively_for_eligible_lines(self):
        line_updates = 0
        payment_inserts = 0
        load_count = 0

        def handler(sql, params):
            nonlocal line_updates, payment_inserts, load_count
            if "lower(payload->>'email')" in sql:
                return [self.payroll_user_row()]
            if "SELECT * FROM payroll_payout_batches" in sql and "WHERE id = :batch_id" in sql:
                load_count += 1
                return [self.payout_batch_row(record_id=1200, status="approved")]
            if "FROM payroll_payout_lines" in sql and "ORDER BY employee_name ASC" in sql:
                if load_count == 1:
                    return [
                        self.payout_line_row(record_id=1210, payout_batch_id=1200, status="approved", net_payable=60000),
                        self.payout_line_row(record_id=1211, payout_batch_id=1200, status="held", net_payable=65000),
                    ]
                return [
                    self.payout_line_row(record_id=1210, payout_batch_id=1200, status="paid", payment_mode="NEFT", net_payable=60000),
                    self.payout_line_row(record_id=1211, payout_batch_id=1200, status="held", net_payable=65000),
                ]
            if "UPDATE payroll_payout_lines" in sql and "SET status = 'paid'" in sql:
                line_updates += 1
                self.assertEqual(
                    params,
                    {
                        "payment_mode": "NEFT",
                        "payment_date": "2026-01-31",
                        "payment_reference": "UTR123",
                        "payment_remarks": "Paid January",
                        "user_id": 7,
                        "line_id": 1210,
                        "entity_id": 42,
                    },
                )
                return []
            if "INSERT INTO payroll_payment_records" in sql:
                payment_inserts += 1
                saved_payload = json.loads(params["payload"])
                self.assertEqual(params["entity_id"], 42)
                self.assertEqual(params["batch_id"], 1200)
                self.assertEqual(params["line_id"], 1210)
                self.assertEqual(params["payroll_month"], "2026-01")
                self.assertEqual(params["payment_mode"], "NEFT")
                self.assertEqual(params["payment_date"], "2026-01-31")
                self.assertEqual(params["payment_reference"], "UTR123")
                self.assertEqual(params["amount"], 60000.0)
                self.assertEqual(saved_payload, {"payment_remarks": "Paid January"})
                return []
            if "COUNT(*)::integer AS total_employees" in sql:
                return [{"total_employees": 2, "total_net_payable": 125000, "paid_count": 1, "held_count": 1, "failed_count": 0}]
            if "UPDATE payroll_payout_batches" in sql and "total_employees = :total_employees" in sql:
                self.assertEqual(params["status"], "held")
                return []
            return None

        db = FakeDb(handler)
        response = self.make_client(db=db).post(
            "/api/payroll/payouts/1200/record-payment",
            json={
                "entity_id": 42,
                "payment_mode": "NEFT",
                "payment_date": "2026-01-31",
                "payment_reference": "UTR123",
                "payment_remarks": "Paid January",
            },
        )

        self.assertEqual(response.status_code, 200)
        self.assertEqual(response.json()["message"], "Payment status recorded successfully.")
        self.assertEqual(response.json()["data"]["lines"][0]["status"], "paid")
        self.assertEqual(line_updates, 1)
        self.assertEqual(payment_inserts, 1)
        self.assertEqual(db.commits, 1)

    def test_payout_record_payment_requires_mode_and_date(self):
        def handler(sql, params):
            if "lower(payload->>'email')" in sql:
                return [self.payroll_user_row()]
            return None

        db = FakeDb(handler)
        response = self.make_client(db=db).post("/api/payroll/payouts/1200/record-payment", json={"entity_id": 42})

        self.assertEqual(response.status_code, 422)
        self.assertEqual(
            response.json()["detail"],
            {
                "message": "Payment mode and payment date are required.",
                "errors": {"payment_mode": "Payment mode is required.", "payment_date": "Payment date is required."},
            },
        )
        self.assertEqual(db.commits, 0)

    def test_payout_record_payment_rejects_unapproved_batch(self):
        def handler(sql, params):
            if "lower(payload->>'email')" in sql:
                return [self.payroll_user_row()]
            if "SELECT * FROM payroll_payout_batches" in sql and "WHERE id = :batch_id" in sql:
                return [self.payout_batch_row(record_id=1200, status="draft")]
            if "FROM payroll_payout_lines" in sql:
                return [self.payout_line_row(record_id=1210, payout_batch_id=1200, status="draft")]
            return None

        db = FakeDb(handler)
        response = self.make_client(db=db).post(
            "/api/payroll/payouts/1200/record-payment",
            json={"entity_id": 42, "payment_mode": "NEFT", "payment_date": "2026-01-31"},
        )

        self.assertEqual(response.status_code, 422)
        self.assertEqual(response.json(), {"detail": "Payout must be approved before recording payment."})
        self.assertEqual(db.commits, 0)

    def test_payout_record_payment_rejects_when_no_eligible_lines(self):
        def handler(sql, params):
            if "lower(payload->>'email')" in sql:
                return [self.payroll_user_row()]
            if "SELECT * FROM payroll_payout_batches" in sql and "WHERE id = :batch_id" in sql:
                return [self.payout_batch_row(record_id=1200, status="held")]
            if "FROM payroll_payout_lines" in sql:
                return [self.payout_line_row(record_id=1210, payout_batch_id=1200, status="held")]
            return None

        db = FakeDb(handler)
        response = self.make_client(db=db).post(
            "/api/payroll/payouts/1200/record-payment",
            json={"entity_id": 42, "payment_mode": "NEFT", "payment_date": "2026-01-31"},
        )

        self.assertEqual(response.status_code, 422)
        self.assertEqual(response.json(), {"detail": "No eligible payout lines are available for payment. Release held lines before marking paid."})
        self.assertEqual(db.commits, 0)

    def test_payout_advances_loans_list_runs_natively_for_admin(self):
        def handler(sql, params):
            if "lower(payload->>'email')" in sql:
                return [self.payroll_user_row()]
            if "SELECT 1 FROM companies" in sql:
                return [{"exists": 1}]
            if "FROM payroll_employee_loans_advances" in sql and "ORDER BY updated_at DESC" in sql:
                self.assertEqual(params, {"entity_id": 42, "status_value": "disbursed"})
                return [self.approval_operation_row(table="payroll_employee_loans_advances", record_id=1300, status="disbursed")]
            return None

        response = self.make_client(db=FakeDb(handler)).get("/api/payroll/advances-loans?entity_id=42&status=disbursed")

        self.assertEqual(response.status_code, 200)
        payload = response.json()
        self.assertTrue(payload["success"])
        self.assertEqual(payload["data"][0]["id"], 1300)
        self.assertEqual(payload["data"][0]["status"], "disbursed")
        self.assertEqual(payload["data"][0]["amount"], 50000)

    def test_payout_advances_loans_save_runs_natively(self):
        def handler(sql, params):
            if "lower(payload->>'email')" in sql:
                return [self.payroll_user_row()]
            if "SELECT 1 FROM companies" in sql:
                return [{"exists": 1}]
            if "INSERT INTO payroll_employee_loans_advances" in sql:
                saved_payload = json.loads(params["payload"])
                self.assertEqual(params["entity_id"], 42)
                self.assertEqual(params["employee_id"], 21)
                self.assertEqual(params["employee_code"], "EMP-21")
                self.assertEqual(params["employee_name"], "Payroll Employee")
                self.assertEqual(params["operation_key"], "ADV-1")
                self.assertEqual(params["payroll_month"], "2026-01")
                self.assertEqual(params["operation_date"], "2026-01-05")
                self.assertEqual(params["amount"], 50000.0)
                self.assertEqual(params["status"], "pending_disbursement")
                self.assertEqual(saved_payload["request_type"], "salary_advance")
                self.assertEqual(saved_payload["installments"], 5)
                return [
                    self.approval_operation_row(
                        table="payroll_employee_loans_advances",
                        record_id=1300,
                        status="pending_disbursement",
                        payload=saved_payload,
                    )
                ]
            return None

        db = FakeDb(handler)
        response = self.make_client(db=db).post(
            "/api/payroll/advances-loans",
            json={
                "entity_id": 42,
                "employee_id": 21,
                "employee_code": "emp-21",
                "employee_name": "Payroll Employee",
                "request_code": "adv-1",
                "request_type": "salary_advance",
                "amount": 50000,
                "requested_date": "2026-01-05",
                "repayment_start_month": "2026-01",
                "installments": 5,
                "status": "pending_disbursement",
            },
        )

        self.assertEqual(response.status_code, 200)
        payload = response.json()
        self.assertEqual(payload["message"], "Advances and Loans saved successfully.")
        self.assertEqual(payload["data"]["operation_key"], "ADV-1")
        self.assertEqual(db.commits, 1)

    def test_payout_advances_loans_rejects_invalid_installments(self):
        def handler(sql, params):
            if "lower(payload->>'email')" in sql:
                return [self.payroll_user_row()]
            if "SELECT 1 FROM companies" in sql:
                return [{"exists": 1}]
            return None

        db = FakeDb(handler)
        response = self.make_client(db=db).post(
            "/api/payroll/advances-loans",
            json={
                "entity_id": 42,
                "employee_name": "Payroll Employee",
                "request_type": "salary_advance",
                "amount": 50000,
                "requested_date": "2026-01-05",
                "repayment_start_month": "2026-01",
                "installments": 0,
                "status": "pending_disbursement",
            },
        )

        self.assertEqual(response.status_code, 422)
        self.assertEqual(response.json()["detail"]["errors"], {"installments": "Installment count must be greater than zero."})
        self.assertEqual(db.commits, 0)

    def test_payout_reimbursement_status_runs_natively(self):
        def handler(sql, params):
            if "lower(payload->>'email')" in sql:
                return [self.payroll_user_row()]
            if "FROM payroll_reimbursements" in sql and "WHERE id = :record_id" in sql:
                return [
                    self.approval_operation_row(
                        table="payroll_reimbursements",
                        record_id=1301,
                        status="pending_payment",
                        payload={"approved_amount": 1200, "status": "pending_payment"},
                        amount=1200,
                    )
                ]
            if "UPDATE payroll_reimbursements" in sql and "SET status = :status" in sql:
                saved_payload = json.loads(params["payload"])
                self.assertEqual(
                    params,
                    {
                        "status": "paid",
                        "payload": params["payload"],
                        "user_id": 7,
                        "record_id": 1301,
                        "entity_id": 42,
                    },
                )
                self.assertEqual(saved_payload["status"], "paid")
                self.assertEqual(saved_payload["approver_remarks"], "Paid by bank")
                return [
                    self.approval_operation_row(
                        table="payroll_reimbursements",
                        record_id=1301,
                        status="paid",
                        payload=saved_payload,
                        amount=1200,
                    )
                ]
            return None

        db = FakeDb(handler)
        response = self.make_client(db=db).patch(
            "/api/payroll/payouts/reimbursements/1301/status",
            json={"entity_id": 42, "status": "paid", "remarks": "Paid by bank"},
        )

        self.assertEqual(response.status_code, 200)
        self.assertEqual(response.json()["message"], "Payout Reimbursement status updated successfully.")
        self.assertEqual(response.json()["data"]["status"], "paid")
        self.assertEqual(db.commits, 1)

    def test_payout_advances_loans_delete_runs_natively(self):
        def handler(sql, params):
            if "lower(payload->>'email')" in sql:
                return [self.payroll_user_row()]
            if "UPDATE payroll_employee_loans_advances" in sql and "deleted_at = NOW()" in sql:
                self.assertEqual(params, {"record_id": 1300, "entity_id": 42, "user_id": 7})
                return [self.approval_operation_row(table="payroll_employee_loans_advances", record_id=1300)]
            return None

        db = FakeDb(handler)
        response = self.make_client(db=db).delete("/api/payroll/advances-loans/1300?entity_id=42")

        self.assertEqual(response.status_code, 200)
        self.assertEqual(response.json()["message"], "Advances and Loans deleted successfully.")
        self.assertEqual(db.commits, 1)

    def test_payout_operations_reject_non_admin_payroll_user(self):
        def handler(sql, params):
            if "lower(payload->>'email')" in sql:
                return [self.payroll_user_row(role="Payroll User")]
            return None

        response = self.make_client(db=FakeDb(handler)).get("/api/payroll/advances-loans?entity_id=42")

        self.assertEqual(response.status_code, 403)
        self.assertEqual(response.json(), {"detail": "You do not have permission to access this payroll resource."})

    def test_salary_advice_processing_settings_defaults_run_natively(self):
        def handler(sql, params):
            if "lower(payload->>'email')" in sql:
                return [self.payroll_user_row()]
            if "SELECT 1 FROM companies" in sql:
                self.assertEqual(params, {"entity_id": 42})
                return [{"exists": 1}]
            if "FROM payroll_master_records" in sql and "master_type = 'payroll_processing_settings'" in sql:
                self.assertEqual(params, {"entity_id": 42, "record_code": "DEFAULT"})
                return []
            return None

        response = self.make_client(db=FakeDb(handler)).get("/api/payroll/salary-advice/processing-settings?entity_id=42")

        self.assertEqual(response.status_code, 200)
        self.assertEqual(
            response.json(),
            {
                "success": True,
                "data": {
                    "id": None,
                    "lop_calculation_basis": "calendar_days",
                    "missed_punch_payroll_treatment": "treat_as_lop",
                },
            },
        )

    def test_salary_advice_processing_settings_update_runs_natively(self):
        settings_reads = 0

        def handler(sql, params):
            nonlocal settings_reads
            if "lower(payload->>'email')" in sql:
                return [self.payroll_user_row()]
            if "SELECT 1 FROM companies" in sql:
                self.assertEqual(params, {"entity_id": 42})
                return [{"exists": 1}]
            if "FROM payroll_master_records" in sql and "master_type = 'payroll_processing_settings'" in sql:
                settings_reads += 1
                self.assertEqual(params, {"entity_id": 42, "record_code": "DEFAULT"})
                return [
                    self.master_record_row(
                        record_id=1300,
                        master_type="payroll_processing_settings",
                        record_code="DEFAULT",
                        payload={"lop_calculation_basis": "calendar_days", "missed_punch_payroll_treatment": "treat_as_lop"},
                    )
                ]
            if "UPDATE payroll_master_records" in sql and "Payroll Processing Settings" in sql:
                saved_payload = json.loads(params["payload"])
                self.assertEqual(params["settings_id"], 1300)
                self.assertEqual(params["entity_id"], 42)
                self.assertEqual(params["user_id"], 7)
                self.assertEqual(saved_payload, {"lop_calculation_basis": "working_days", "missed_punch_payroll_treatment": "hold"})
                return [{"id": 1300, "payload": saved_payload}]
            return None

        db = FakeDb(handler)
        response = self.make_client(db=db).put(
            "/api/payroll/salary-advice/processing-settings",
            json={"entity_id": 42, "lop_calculation_basis": "Working Days", "missed_punch_payroll_treatment": "hold"},
        )

        self.assertEqual(response.status_code, 200)
        self.assertEqual(response.json()["message"], "Payroll processing settings saved successfully.")
        self.assertEqual(response.json()["data"]["lop_calculation_basis"], "working_days")
        self.assertEqual(response.json()["data"]["missed_punch_payroll_treatment"], "hold")
        self.assertEqual(settings_reads, 2)
        self.assertEqual(db.commits, 1)

    def test_salary_advice_processing_settings_insert_runs_natively(self):
        settings_reads = 0

        def handler(sql, params):
            nonlocal settings_reads
            if "lower(payload->>'email')" in sql:
                return [self.payroll_user_row()]
            if "SELECT 1 FROM companies" in sql:
                return [{"exists": 1}]
            if "FROM payroll_master_records" in sql and "master_type = 'payroll_processing_settings'" in sql:
                settings_reads += 1
                self.assertEqual(params, {"entity_id": 42, "record_code": "DEFAULT"})
                return []
            if "INSERT INTO payroll_master_records" in sql and "payroll_processing_settings" in sql:
                saved_payload = json.loads(params["payload"])
                self.assertEqual(params["entity_id"], 42)
                self.assertEqual(params["record_code"], "DEFAULT")
                self.assertEqual(params["user_id"], 7)
                self.assertEqual(saved_payload, {"lop_calculation_basis": "calendar_days", "missed_punch_payroll_treatment": "treat_as_lop"})
                return [{"id": 1301, "payload": saved_payload}]
            return None

        db = FakeDb(handler)
        response = self.make_client(db=db).put(
            "/api/payroll/salary-advice/processing-settings",
            json={"entity_id": 42, "lop_calculation_basis": "calendar_days"},
        )

        self.assertEqual(response.status_code, 200)
        self.assertEqual(response.json()["data"]["id"], 1301)
        self.assertEqual(settings_reads, 2)
        self.assertEqual(db.commits, 1)

    def test_salary_advice_processing_settings_rejects_invalid_lop_basis(self):
        def handler(sql, params):
            if "lower(payload->>'email')" in sql:
                return [self.payroll_user_row()]
            if "SELECT 1 FROM companies" in sql:
                return [{"exists": 1}]
            return None

        db = FakeDb(handler)
        response = self.make_client(db=db).put(
            "/api/payroll/salary-advice/processing-settings",
            json={"entity_id": 42, "lop_calculation_basis": "invalid"},
        )

        self.assertEqual(response.status_code, 422)
        self.assertEqual(
            response.json()["detail"],
            {"message": "Select a valid LOP Calculation Basis.", "errors": {"lop_calculation_basis": "Select Calendar Days or Working Days."}},
        )
        self.assertEqual(db.commits, 0)

    def test_salary_advice_processing_settings_rejects_non_admin_payroll_user(self):
        def handler(sql, params):
            if "lower(payload->>'email')" in sql:
                return [self.payroll_user_row(role="Payroll User")]
            return None

        response = self.make_client(db=FakeDb(handler)).get("/api/payroll/salary-advice/processing-settings?entity_id=42")

        self.assertEqual(response.status_code, 403)
        self.assertEqual(response.json(), {"detail": "You do not have permission to access this payroll resource."})

    def test_salary_advice_monthly_processing_list_runs_natively(self):
        def handler(sql, params):
            if "lower(payload->>'email')" in sql:
                return [self.payroll_user_row()]
            if "SELECT 1 FROM companies" in sql:
                self.assertEqual(params, {"entity_id": 42})
                return [{"exists": 1}]
            if "FROM payroll_master_records" in sql and "master_type = 'payroll_processing_settings'" in sql:
                self.assertEqual(params, {"entity_id": 42, "record_code": "DEFAULT"})
                return [
                    self.master_record_row(
                        master_type="payroll_processing_settings",
                        record_code="DEFAULT",
                        payload={"lop_calculation_basis": "calendar_days", "missed_punch_payroll_treatment": "treat_as_lop"},
                    )
                ]
            if "FROM payroll_monthly_processing" in sql and "ORDER BY employee_name ASC" in sql:
                self.assertEqual(
                    params,
                    {
                        "entity_id": 42,
                        "payroll_month": "2026-01",
                        "department": "%finance%",
                        "employee_category": "staff",
                        "payment_status": "pending",
                    },
                )
                return [self.monthly_processing_row()]
            return None

        response = self.make_client(db=FakeDb(handler)).get(
            "/api/payroll/salary-advice/monthly-processing?entity_id=42&payroll_month=2026-01&department=Finance&employee_category=Staff&payment_status=pending"
        )

        self.assertEqual(response.status_code, 200)
        payload = response.json()
        self.assertTrue(payload["success"])
        self.assertEqual(payload["settings"]["lop_calculation_basis"], "calendar_days")
        self.assertEqual(payload["data"][0]["id"], 1400)
        self.assertEqual(payload["data"][0]["worked_days"], 31)
        self.assertEqual(payload["data"][0]["net_payable"], 32250)

    def test_salary_advice_monthly_processing_export_runs_natively(self):
        def handler(sql, params):
            if "lower(payload->>'email')" in sql:
                return [self.payroll_user_row()]
            if "SELECT 1 FROM companies" in sql:
                return [{"exists": 1}]
            if "FROM payroll_master_records" in sql and "master_type = 'payroll_processing_settings'" in sql:
                return [
                    self.master_record_row(
                        master_type="payroll_processing_settings",
                        record_code="DEFAULT",
                        payload={"lop_calculation_basis": "calendar_days", "missed_punch_payroll_treatment": "treat_as_lop"},
                    )
                ]
            if "FROM payroll_monthly_processing" in sql and "ORDER BY employee_name ASC" in sql:
                self.assertEqual(params, {"entity_id": 42, "payroll_month": "2026-01"})
                return [self.monthly_processing_row()]
            return None

        response = self.make_client(db=FakeDb(handler)).get(
            "/api/payroll/salary-advice/monthly-processing/export?entity_id=42&month=2026-01"
        )

        self.assertEqual(response.status_code, 200)
        payload = response.json()["data"]
        self.assertIn("Net Payable", payload["columns"])
        self.assertEqual(payload["rows"][0]["SL No"], 1)
        self.assertEqual(payload["rows"][0]["Emp. Code"], "EMP-21")
        self.assertEqual(payload["rows"][0]["Payable Days"], 31)
        self.assertEqual(payload["rows"][0]["Net Payable"], 32250)
        self.assertEqual(payload["rows"][0]["Payment Status"], "Pending")

    def test_salary_advice_monthly_processing_detail_runs_natively(self):
        def handler(sql, params):
            if "lower(payload->>'email')" in sql:
                return [self.payroll_user_row()]
            if "SELECT 1 FROM companies" in sql:
                return [{"exists": 1}]
            if "FROM payroll_monthly_processing" in sql and "WHERE id = :row_id" in sql:
                self.assertEqual(params, {"row_id": 1400, "entity_id": 42})
                return [self.monthly_processing_row()]
            return None

        response = self.make_client(db=FakeDb(handler)).get("/api/payroll/salary-advice/monthly-processing/1400?entity_id=42")

        self.assertEqual(response.status_code, 200)
        self.assertEqual(response.json()["data"]["id"], 1400)
        self.assertEqual(response.json()["data"]["total_earnings"], 31000)

    def test_salary_advice_monthly_processing_rejects_invalid_payment_status(self):
        def handler(sql, params):
            if "lower(payload->>'email')" in sql:
                return [self.payroll_user_row()]
            if "SELECT 1 FROM companies" in sql:
                return [{"exists": 1}]
            return None

        response = self.make_client(db=FakeDb(handler)).get(
            "/api/payroll/salary-advice/monthly-processing?entity_id=42&payroll_month=2026-01&payment_status=bad"
        )

        self.assertEqual(response.status_code, 422)
        self.assertEqual(
            response.json()["detail"],
            {"message": "Select a valid payment status.", "errors": {"payment_status": "Invalid payment status."}},
        )

    def test_salary_advice_monthly_processing_rejects_non_admin_payroll_user(self):
        def handler(sql, params):
            if "lower(payload->>'email')" in sql:
                return [self.payroll_user_row(role="Payroll User")]
            return None

        response = self.make_client(db=FakeDb(handler)).get(
            "/api/payroll/salary-advice/monthly-processing?entity_id=42&payroll_month=2026-01"
        )

        self.assertEqual(response.status_code, 403)
        self.assertEqual(response.json(), {"detail": "You do not have permission to access this payroll resource."})

    def test_salary_advice_monthly_processing_update_runs_natively(self):
        audit_inserts = 0

        def handler(sql, params):
            nonlocal audit_inserts
            if "lower(payload->>'email')" in sql:
                return [self.payroll_user_row()]
            if "SELECT 1 FROM companies" in sql:
                return [{"exists": 1}]
            if "FROM payroll_monthly_processing" in sql and "WHERE id = :row_id" in sql:
                self.assertEqual(params, {"row_id": 1400, "entity_id": 42})
                return [self.monthly_processing_row()]
            if "UPDATE payroll_monthly_processing" in sql and "processing_status = 'manual_adjusted'" in sql:
                self.assertEqual(params["row_id"], 1400)
                self.assertEqual(params["entity_id"], 42)
                self.assertEqual(params["user_id"], 7)
                self.assertEqual(params["bonus_incentive"], 2000.0)
                self.assertEqual(params["ot_amount"], 100.0)
                self.assertEqual(params["other_deduction"], 50.0)
                self.assertEqual(params["net_payable"], 33050.0)
                return [
                    self.monthly_processing_row(
                        bonus_incentive=2000,
                        ot_amount=100,
                        other_deduction=50,
                        net_payable=33050,
                        remarks="Manual adjustment",
                    )
                ]
            if "INSERT INTO payroll_processing_audit_logs" in sql:
                audit_inserts += 1
                self.assertEqual(params["action"], "edit_payroll_row")
                self.assertEqual(params["row_id"], 1400)
                self.assertEqual(params["employee_id"], 21)
                self.assertEqual(params["remarks"], "Manual adjustment")
                self.assertEqual(json.loads(params["new_value"])["net_payable"], 33050.0)
                return []
            return None

        db = FakeDb(handler)
        response = self.make_client(db=db).put(
            "/api/payroll/salary-advice/monthly-processing/1400",
            json={
                "entity_id": 42,
                "bonus_incentive": 2000,
                "ot_amount": 100,
                "food_other_deduction": 0,
                "other_deduction": 50,
                "remarks": "Manual adjustment",
            },
        )

        self.assertEqual(response.status_code, 200)
        self.assertEqual(response.json()["message"], "Payroll row updated successfully.")
        self.assertEqual(response.json()["data"]["net_payable"], 33050)
        self.assertEqual(audit_inserts, 1)
        self.assertEqual(db.commits, 1)

    def test_salary_advice_monthly_processing_update_rejects_processed_row(self):
        def handler(sql, params):
            if "lower(payload->>'email')" in sql:
                return [self.payroll_user_row()]
            if "SELECT 1 FROM companies" in sql:
                return [{"exists": 1}]
            if "FROM payroll_monthly_processing" in sql and "WHERE id = :row_id" in sql:
                return [self.monthly_processing_row(payment_status="processed")]
            return None

        db = FakeDb(handler)
        response = self.make_client(db=db).put(
            "/api/payroll/salary-advice/monthly-processing/1400",
            json={"entity_id": 42, "bonus_incentive": 0},
        )

        self.assertEqual(response.status_code, 409)
        self.assertEqual(response.json(), {"detail": "Processed payroll row cannot be edited."})
        self.assertEqual(db.commits, 0)

    def test_salary_advice_monthly_processing_payment_status_runs_natively(self):
        audit_inserts = 0

        def handler(sql, params):
            nonlocal audit_inserts
            if "lower(payload->>'email')" in sql:
                return [self.payroll_user_row()]
            if "SELECT 1 FROM companies" in sql:
                return [{"exists": 1}]
            if "FROM payroll_monthly_processing" in sql and "WHERE id = :row_id" in sql:
                return [self.monthly_processing_row(payment_status="pending")]
            if "UPDATE payroll_monthly_processing" in sql and "payment_status = :payment_status" in sql:
                self.assertEqual(params, {"payment_status": "processed", "user_id": 7, "row_id": 1400, "entity_id": 42})
                return [self.monthly_processing_row(payment_status="processed")]
            if "INSERT INTO payroll_processing_audit_logs" in sql:
                audit_inserts += 1
                self.assertEqual(params["action"], "update_payment_status")
                self.assertEqual(json.loads(params["previous_value"]), {"payment_status": "pending"})
                self.assertEqual(json.loads(params["new_value"]), {"payment_status": "processed"})
                self.assertEqual(params["remarks"], "Paid")
                return []
            return None

        db = FakeDb(handler)
        response = self.make_client(db=db).patch(
            "/api/payroll/salary-advice/monthly-processing/1400/payment-status",
            json={"entity_id": 42, "payment_status": "processed", "remarks": "Paid"},
        )

        self.assertEqual(response.status_code, 200)
        self.assertEqual(response.json()["message"], "Payment status updated successfully.")
        self.assertEqual(response.json()["data"]["payment_status"], "processed")
        self.assertEqual(audit_inserts, 1)
        self.assertEqual(db.commits, 1)

    def test_salary_advice_monthly_processing_delete_runs_natively(self):
        audit_inserts = 0

        def handler(sql, params):
            nonlocal audit_inserts
            if "lower(payload->>'email')" in sql:
                return [self.payroll_user_row()]
            if "SELECT 1 FROM companies" in sql:
                return [{"exists": 1}]
            if "FROM payroll_monthly_processing" in sql and "WHERE id = :row_id" in sql:
                return [self.monthly_processing_row(payment_status="pending")]
            if "DELETE FROM payroll_monthly_processing" in sql:
                self.assertEqual(params, {"row_id": 1400, "entity_id": 42})
                return []
            if "INSERT INTO payroll_processing_audit_logs" in sql:
                audit_inserts += 1
                self.assertEqual(params["action"], "delete_payroll_row")
                self.assertEqual(params["row_id"], None)
                self.assertEqual(params["remarks"], "Pending payroll row deleted.")
                self.assertEqual(json.loads(params["previous_value"])["id"], 1400)
                return []
            return None

        db = FakeDb(handler)
        response = self.make_client(db=db).delete("/api/payroll/salary-advice/monthly-processing/1400?entity_id=42")

        self.assertEqual(response.status_code, 200)
        self.assertEqual(response.json()["message"], "Payroll row deleted successfully.")
        self.assertEqual(response.json()["data"]["id"], 1400)
        self.assertEqual(audit_inserts, 1)
        self.assertEqual(db.commits, 1)

    def test_salary_advice_monthly_processing_delete_rejects_non_pending_row(self):
        def handler(sql, params):
            if "lower(payload->>'email')" in sql:
                return [self.payroll_user_row()]
            if "SELECT 1 FROM companies" in sql:
                return [{"exists": 1}]
            if "FROM payroll_monthly_processing" in sql and "WHERE id = :row_id" in sql:
                return [self.monthly_processing_row(payment_status="processed")]
            return None

        db = FakeDb(handler)
        response = self.make_client(db=db).delete("/api/payroll/salary-advice/monthly-processing/1400?entity_id=42")

        self.assertEqual(response.status_code, 409)
        self.assertEqual(response.json(), {"detail": "Payroll already processed and cannot be deleted."})
        self.assertEqual(db.commits, 0)

    def test_salary_advice_generate_payroll_runs_natively(self):
        settings_reads = 0
        upserts = 0
        audit_inserts = 0

        def handler(sql, params):
            nonlocal settings_reads, upserts, audit_inserts
            if "lower(payload->>'email')" in sql:
                return [self.payroll_user_row()]
            if "SELECT 1 FROM companies" in sql:
                return [{"exists": 1}]
            if "FROM payroll_master_records" in sql and "master_type = 'payroll_processing_settings'" in sql:
                settings_reads += 1
                return []
            if "INSERT INTO payroll_master_records" in sql and "payroll_processing_settings" in sql:
                saved_payload = json.loads(params["payload"])
                self.assertEqual(saved_payload["lop_calculation_basis"], "calendar_days")
                self.assertEqual(saved_payload["missed_punch_payroll_treatment"], "treat_as_lop")
                return [{"id": 1301, "payload": saved_payload}]
            if "FROM payroll_employee_salary_assignments a" in sql:
                self.assertEqual(params, {"entity_id": 42, "payroll_month": "2026-01"})
                return [
                    self.salary_assignment_row(
                        payroll_start_month="2026-01",
                        effective_from="2026-01",
                        fixed_monthly_salary=31000,
                        annual_ctc=372000,
                        pf_applicable=False,
                        pt_applicable=True,
                        structure_employee_category="staff",
                        employee_payload={"employee_category": "staff"},
                    )
                ]
            if "FROM payroll_salary_components" in sql:
                self.assertEqual(params["entity_id"], 42)
                return [self.salary_component_row(salary_structure_id=300, calculation_value=50)]
            if "FROM payroll_employee_loans_advances" in sql:
                return []
            if "FROM payroll_attendance_records" in sql:
                self.assertEqual(params["payroll_month"], "2026-01")
                return []
            if "INSERT INTO payroll_monthly_processing" in sql:
                upserts += 1
                self.assertEqual(params["entity_id"], 42)
                self.assertEqual(params["payroll_month"], "2026-01")
                self.assertEqual(params["employee_id"], 21)
                self.assertEqual(params["payment_status"], "pending")
                saved_payload = json.loads(params["payload"])
                self.assertEqual(saved_payload["calculation_method"], "platform_native")
                return [self.monthly_processing_row(**params, record_id=1400)]
            if "INSERT INTO payroll_processing_audit_logs" in sql:
                audit_inserts += 1
                self.assertEqual(params["action"], "generate_payroll")
                self.assertEqual(params["employee_id"], 21)
                self.assertEqual(json.loads(params["new_value"])["id"], 1400)
                return []
            return None

        db = FakeDb(handler)
        response = self.make_client(db=db).post(
            "/api/payroll/salary-advice/generate-payroll",
            json={"entity_id": 42, "payroll_month": "2026-01", "lop_calculation_basis": "calendar_days"},
        )

        self.assertEqual(response.status_code, 200)
        self.assertEqual(response.json()["message"], "Payroll generated successfully.")
        self.assertEqual(response.json()["data"]["total_assignments"], 1)
        self.assertEqual(response.json()["data"]["skipped_processed"], 0)
        self.assertEqual(upserts, 1)
        self.assertEqual(audit_inserts, 1)
        self.assertEqual(settings_reads, 2)
        self.assertEqual(db.commits, 1)

    def test_salary_advice_regenerate_payroll_reports_processed_skips(self):
        audit_inserts = 0

        def handler(sql, params):
            nonlocal audit_inserts
            if "lower(payload->>'email')" in sql:
                return [self.payroll_user_row()]
            if "SELECT 1 FROM companies" in sql:
                return [{"exists": 1}]
            if "FROM payroll_master_records" in sql and "master_type = 'payroll_processing_settings'" in sql:
                return [
                    self.master_record_row(
                        master_type="payroll_processing_settings",
                        record_code="DEFAULT",
                        payload={"lop_calculation_basis": "calendar_days", "missed_punch_payroll_treatment": "treat_as_lop"},
                    )
                ]
            if "UPDATE payroll_master_records" in sql and "Payroll Processing Settings" in sql:
                saved_payload = json.loads(params["payload"])
                return [{"id": 1300, "payload": saved_payload}]
            if "FROM payroll_employee_salary_assignments a" in sql:
                return [
                    self.salary_assignment_row(
                        payroll_start_month="2026-01",
                        effective_from="2026-01",
                        fixed_monthly_salary=31000,
                        annual_ctc=372000,
                        pf_applicable=False,
                        structure_employee_category="staff",
                        employee_payload={"employee_category": "staff"},
                    )
                ]
            if "FROM payroll_salary_components" in sql:
                return [self.salary_component_row(salary_structure_id=300, calculation_value=50)]
            if "FROM payroll_employee_loans_advances" in sql:
                return []
            if "FROM payroll_attendance_records" in sql:
                return []
            if "INSERT INTO payroll_monthly_processing" in sql:
                return []
            if "INSERT INTO payroll_processing_audit_logs" in sql:
                audit_inserts += 1
                return []
            return None

        db = FakeDb(handler)
        response = self.make_client(db=db).post(
            "/api/payroll/salary-advice/regenerate-payroll",
            json={"entity_id": 42, "payroll_month": "2026-01"},
        )

        self.assertEqual(response.status_code, 200)
        self.assertEqual(response.json()["message"], "Payroll regenerated. 1 processed row(s) were not overwritten.")
        self.assertEqual(response.json()["data"]["generated"], [])
        self.assertEqual(response.json()["data"]["skipped_processed"], 1)
        self.assertEqual(audit_inserts, 0)
        self.assertEqual(db.commits, 1)

    def test_salary_advice_list_runs_natively_for_admin(self):
        def handler(sql, params):
            if "lower(payload->>'email')" in sql:
                return [self.payroll_user_row()]
            if "SELECT 1 FROM companies" in sql:
                self.assertEqual(params, {"entity_id": 42})
                return [{"exists": 1}]
            if "FROM payroll_salary_advice_batches" in sql and "ORDER BY updated_at DESC" in sql:
                self.assertEqual(params, {"entity_id": 42, "month": "2026-01"})
                return [self.salary_advice_batch_row()]
            if "FROM payroll_salary_advice_batches" in sql and "WHERE id = :batch_id" in sql:
                self.assertEqual(params, {"batch_id": 1190, "entity_id": 42})
                return [self.salary_advice_batch_row()]
            if "FROM payroll_salary_advice_lines" in sql:
                self.assertEqual(params, {"batch_id": 1190, "entity_id": 42})
                return [self.salary_advice_line_row(record_id=1180, draft_net_payable_placeholder=60000)]
            return None

        response = self.make_client(db=FakeDb(handler)).get("/api/payroll/salary-advice?entity_id=42&month=2026-01")

        self.assertEqual(response.status_code, 200)
        payload = response.json()
        self.assertTrue(payload["success"])
        self.assertEqual(payload["data"]["batches"][0]["id"], 1190)
        self.assertEqual(payload["data"]["active_batch"]["lines"][0]["draft_net_payable_placeholder"], 60000)

    def test_salary_advice_generate_draft_runs_natively(self):
        line_inserts = 0

        def handler(sql, params):
            nonlocal line_inserts
            if "lower(payload->>'email')" in sql:
                return [self.payroll_user_row()]
            if "SELECT 1 FROM companies" in sql:
                return [{"exists": 1}]
            if "FROM payroll_master_records" in sql and "master_type = 'employee'" in sql:
                self.assertEqual(params, {"entity_id": 42, "department": "Finance"})
                return [
                    self.employee_record_row(),
                    self.employee_record_row(record_id=22, record_code="EMP-22", display_name="Second Employee", payload={"department": "Finance", "designation": "Analyst"}),
                ]
            if "INSERT INTO payroll_salary_advice_batches" in sql:
                saved_payload = json.loads(params["payload"])
                self.assertEqual(params["entity_id"], 42)
                self.assertEqual(params["payroll_month"], "2026-01")
                self.assertEqual(params["department"], "Finance")
                self.assertEqual(params["employee_group"], None)
                self.assertEqual(params["user_id"], 7)
                self.assertIn("employee_master", saved_payload["generated_from"])
                return [self.salary_advice_batch_row(record_id=1190, status="draft")]
            if "INSERT INTO payroll_salary_advice_lines" in sql:
                line_inserts += 1
                saved_payload = json.loads(params["payload"])
                self.assertEqual(params["batch_id"], 1190)
                self.assertEqual(params["entity_id"], 42)
                self.assertIn(params["employee_id"], {21, 22})
                self.assertEqual(saved_payload["draft_note"], "Values are editable placeholders. Salary calculation is intentionally not finalized in Phase 2.")
                return []
            if "FROM payroll_salary_advice_batches" in sql and "WHERE id = :batch_id" in sql:
                return [self.salary_advice_batch_row(record_id=1190, status="draft")]
            if "FROM payroll_salary_advice_lines" in sql:
                return [
                    self.salary_advice_line_row(record_id=1180, employee_id=21, employee_name="Payroll Employee"),
                    self.salary_advice_line_row(record_id=1181, employee_id=22, employee_name="Second Employee"),
                ]
            return None

        db = FakeDb(handler)
        response = self.make_client(db=db).post(
            "/api/payroll/salary-advice/generate-draft",
            json={"entity_id": 42, "payroll_month": "2026-01", "department": "Finance"},
        )

        self.assertEqual(response.status_code, 200)
        self.assertEqual(response.json()["message"], "Draft salary advice generated successfully.")
        self.assertEqual(response.json()["data"]["status"], "draft")
        self.assertEqual(line_inserts, 2)
        self.assertEqual(db.commits, 1)

    def test_salary_advice_generate_draft_requires_valid_month(self):
        def handler(sql, params):
            if "lower(payload->>'email')" in sql:
                return [self.payroll_user_row()]
            if "SELECT 1 FROM companies" in sql:
                return [{"exists": 1}]
            return None

        db = FakeDb(handler)
        response = self.make_client(db=db).post(
            "/api/payroll/salary-advice/generate-draft",
            json={"entity_id": 42, "payroll_month": "2026-13"},
        )

        self.assertEqual(response.status_code, 422)
        self.assertEqual(
            response.json()["detail"],
            {"message": "Payroll month must be in YYYY-MM format.", "errors": {"payroll_month": "Payroll month must be in YYYY-MM format."}},
        )
        self.assertEqual(db.commits, 0)

    def test_salary_advice_save_draft_runs_natively(self):
        load_count = 0

        def handler(sql, params):
            nonlocal load_count
            if "lower(payload->>'email')" in sql:
                return [self.payroll_user_row()]
            if "FROM payroll_salary_advice_batches" in sql and "WHERE id = :batch_id" in sql:
                load_count += 1
                return [self.salary_advice_batch_row(record_id=1190, status="draft")]
            if "FROM payroll_salary_advice_lines" in sql:
                net_payable = 65000 if load_count > 1 else 60000
                return [self.salary_advice_line_row(record_id=1180, draft_net_payable_placeholder=net_payable)]
            if "UPDATE payroll_salary_advice_batches" in sql:
                self.assertEqual(params["batch_id"], 1190)
                self.assertEqual(params["entity_id"], 42)
                self.assertEqual(params["user_id"], 7)
                self.assertEqual(json.loads(params["payload"]), {"last_action": "save_draft"})
                return []
            if "UPDATE payroll_salary_advice_lines" in sql:
                self.assertEqual(params["line_id"], 1180)
                self.assertEqual(params["batch_id"], 1190)
                self.assertEqual(params["pay_days"], 30.0)
                self.assertEqual(params["draft_net_payable_placeholder"], 65000.0)
                self.assertEqual(json.loads(params["payload"]), {"manual_adjustment_remarks": "Adjusted"})
                return []
            return None

        db = FakeDb(handler)
        response = self.make_client(db=db).post(
            "/api/payroll/salary-advice/1190/save-draft",
            json={
                "entity_id": 42,
                "lines": [
                    {
                        "id": 1180,
                        "pay_days": 30,
                        "lop_days": 1,
                        "earnings_placeholder": 70000,
                        "deductions_placeholder": 5000,
                        "reimbursements": 0,
                        "loan_advance_recovery_placeholder": 0,
                        "draft_net_payable_placeholder": 65000,
                        "manual_adjustment_remarks": "Adjusted",
                    }
                ],
            },
        )

        self.assertEqual(response.status_code, 200)
        self.assertEqual(response.json()["message"], "Draft salary advice saved successfully.")
        self.assertEqual(response.json()["data"]["lines"][0]["draft_net_payable_placeholder"], 65000)
        self.assertEqual(db.commits, 1)

    def test_salary_advice_lock_draft_runs_natively(self):
        def handler(sql, params):
            if "lower(payload->>'email')" in sql:
                return [self.payroll_user_row()]
            if "UPDATE payroll_salary_advice_batches" in sql and "locked_for_review" in sql:
                self.assertEqual(params["batch_id"], 1190)
                self.assertEqual(params["entity_id"], 42)
                self.assertEqual(params["user_id"], 7)
                saved_payload = json.loads(params["payload"])
                self.assertEqual(saved_payload["last_action"], "lock_draft_for_review")
                return [self.salary_advice_batch_row(record_id=1190, status="locked_for_review")]
            if "UPDATE payroll_salary_advice_lines" in sql and "locked_for_review" in sql:
                self.assertEqual(params, {"batch_id": 1190, "entity_id": 42})
                return []
            if "FROM payroll_salary_advice_batches" in sql and "WHERE id = :batch_id" in sql:
                return [self.salary_advice_batch_row(record_id=1190, status="locked_for_review")]
            if "FROM payroll_salary_advice_lines" in sql:
                return [self.salary_advice_line_row(record_id=1180, status="locked_for_review")]
            return None

        db = FakeDb(handler)
        response = self.make_client(db=db).post("/api/payroll/salary-advice/1190/lock-draft", json={"entity_id": 42})

        self.assertEqual(response.status_code, 200)
        self.assertEqual(response.json()["message"], "Draft salary advice locked for review successfully.")
        self.assertEqual(response.json()["data"]["status"], "locked_for_review")
        self.assertEqual(db.commits, 1)

    def test_salary_advice_rejects_non_admin_payroll_user(self):
        def handler(sql, params):
            if "lower(payload->>'email')" in sql:
                return [self.payroll_user_row(role="Payroll User")]
            return None

        response = self.make_client(db=FakeDb(handler)).get("/api/payroll/salary-advice?entity_id=42")

        self.assertEqual(response.status_code, 403)
        self.assertEqual(response.json(), {"detail": "You do not have permission to access this payroll resource."})

    def test_unknown_payroll_route_returns_platform_404_without_sidecar_fallback(self):
        response = self.make_client().get("/api/payroll/not-a-native-route")

        self.assertEqual(response.status_code, 404)

    def test_payroll_dashboard_runs_natively_for_self_service_user(self):
        def handler(sql, params):
            if "lower(payload->>'email')" in sql:
                return [self.payroll_user_row(role="Payroll User")]
            if "SELECT 1 FROM companies" in sql:
                self.assertEqual(params, {"entity_id": 42})
                return [{"exists": 1}]
            if "COUNT(*) AS value" in sql and "payroll_attendance_records" in sql:
                self.assertEqual(params["entity_id"], 42)
                self.assertEqual(params["month"], "2026-01")
                return [{"value": 1}]
            if "COUNT(*) AS value" in sql and "payroll_leave_applications" in sql:
                self.assertEqual(params["entity_id"], 42)
                return [{"value": 2}]
            if "SELECT status AS label" in sql and "payroll_attendance_records" in sql:
                return [{"label": "missed_punch", "value": 1}]
            if "SELECT status AS label" in sql and "payroll_leave_applications" in sql:
                return [{"label": "pending", "value": 2}]
            return None

        response = self.make_client(db=FakeDb(handler)).get("/api/payroll/dashboard?entity_id=42&month=2026-01")

        self.assertEqual(response.status_code, 200)
        payload = response.json()
        self.assertTrue(payload["success"])
        self.assertEqual(payload["data"]["cards"]["salary_advice_status"], "self_service")
        self.assertEqual(payload["data"]["cards"]["attendance_pending"], 1)
        self.assertEqual(payload["data"]["charts"]["department_employee_count"], [{"label": "My Department", "value": 1}])

    def test_payroll_report_runs_natively(self):
        def handler(sql, params):
            if "lower(payload->>'email')" in sql:
                return [self.payroll_user_row()]
            if "SELECT 1 FROM companies" in sql:
                return [{"exists": 1}]
            if "FROM payroll_salary_advice_lines l" in sql:
                self.assertEqual(params, {"entity_id": 42, "month": "2026-01"})
                return [
                    {
                        "employee_code": "EMP-21",
                        "employee_name": "Payroll Employee",
                        "department": "Finance",
                        "designation": "Manager",
                        "payroll_month": "2026-01",
                        "pay_days": 31,
                        "lop_days": 0,
                        "earnings_placeholder": 70000,
                        "deductions_placeholder": 10000,
                        "reimbursements": 0,
                        "loan_advance_recovery_placeholder": 0,
                        "draft_net_payable_placeholder": 60000,
                        "status": "locked_for_review",
                    }
                ]
            return None

        response = self.make_client(db=FakeDb(handler)).get("/api/payroll/reports/payment-advice?entity_id=42&month=2026-01")

        self.assertEqual(response.status_code, 200)
        data = response.json()["data"]
        self.assertEqual(data["report_key"], "payment-advice")
        self.assertEqual(data["title"], "Payment Advice")
        self.assertEqual(data["rows"][0]["employee_code"], "EMP-21")
        self.assertEqual(data["totals"]["draft_net_payable_placeholder"], 60000)

    def test_payroll_notifications_save_and_status_run_natively(self):
        def handler(sql, params):
            if "lower(payload->>'email')" in sql:
                return [self.payroll_user_row()]
            if "INSERT INTO payroll_notifications" in sql:
                saved_payload = json.loads(params["payload"])
                self.assertEqual(params["entity_id"], 42)
                self.assertEqual(params["title"], "Payroll update")
                self.assertEqual(saved_payload["audience_detail"], "Finance")
                return [self.notification_row(payload=saved_payload)]
            if "UPDATE payroll_notifications" in sql:
                self.assertEqual(params, {"status": "sent", "user_id": 7, "record_id": 1500, "entity_id": 42})
                return [self.notification_row(status="sent")]
            return None

        db = FakeDb(handler)
        create_response = self.make_client(db=db).post(
            "/api/payroll/notifications",
            json={
                "entity_id": 42,
                "title": "Payroll update",
                "message": "Payroll processed",
                "audience": "department",
                "audience_detail": "Finance",
                "notification_type": "email",
                "status": "draft",
            },
        )
        status_response = self.make_client(db=db).patch(
            "/api/payroll/notifications/1500/status",
            json={"entity_id": 42, "status": "sent"},
        )

        self.assertEqual(create_response.status_code, 200)
        self.assertEqual(create_response.json()["message"], "Notification saved successfully.")
        self.assertEqual(status_response.status_code, 200)
        self.assertEqual(status_response.json()["data"]["status"], "sent")
        self.assertEqual(db.commits, 2)

    def test_payroll_tickets_create_and_comment_run_natively(self):
        def handler(sql, params):
            if "lower(payload->>'email')" in sql:
                return [self.payroll_user_row()]
            if "INSERT INTO payroll_tickets" in sql:
                saved_payload = json.loads(params["payload"])
                self.assertEqual(params["category"], "Salary")
                self.assertEqual(params["priority"], "high")
                return [self.ticket_row(payload=saved_payload)]
            if "INSERT INTO payroll_ticket_comments" in sql:
                self.assertEqual(params["ticket_id"], 1600)
                self.assertEqual(params["comment_text"], "Checking this")
                return [self.ticket_comment_row()]
            if "UPDATE payroll_tickets SET updated_at = NOW()" in sql:
                self.assertEqual(params, {"user_id": 7, "ticket_id": 1600, "entity_id": 42})
                return []
            return None

        db = FakeDb(handler)
        create_response = self.make_client(db=db).post(
            "/api/payroll/tickets",
            json={"entity_id": 42, "category": "Salary", "description": "Need payslip help", "priority": "high"},
        )
        comment_response = self.make_client(db=db).post(
            "/api/payroll/tickets/1600/comments",
            json={"entity_id": 42, "comment_text": "Checking this"},
        )

        self.assertEqual(create_response.status_code, 200)
        self.assertEqual(create_response.json()["message"], "Ticket created successfully.")
        self.assertEqual(comment_response.status_code, 200)
        self.assertEqual(comment_response.json()["message"], "Ticket comment added successfully.")
        self.assertEqual(db.commits, 2)

    def test_salary_advice_monthly_processing_import_commit_runs_natively(self):
        settings_reads = 0
        audit_writes = 0

        def handler(sql, params):
            nonlocal settings_reads, audit_writes
            if "lower(payload->>'email')" in sql:
                return [self.payroll_user_row()]
            if "SELECT 1 FROM companies" in sql:
                return [{"exists": 1}]
            if "SELECT id FROM payroll_master_records" in sql and "master_type = 'employee'" in sql:
                self.assertEqual(params, {"entity_id": 42, "employee_code": "EMP-21"})
                return [{"id": 21}]
            if "FROM payroll_monthly_processing" in sql and "employee_id = :employee_id" in sql:
                self.assertEqual(params["payroll_month"], "2026-01")
                return [self.monthly_processing_row()]
            if "FROM payroll_master_records" in sql and "master_type = 'payroll_processing_settings'" in sql:
                settings_reads += 1
                return []
            if "UPDATE payroll_monthly_processing" in sql and "processing_status = 'import_adjusted'" in sql:
                self.assertEqual(params["row_id"], 1400)
                self.assertEqual(params["bonus_incentive"], 2000.0)
                self.assertEqual(params["ot_amount"], 750.0)
                self.assertEqual(params["advance_deduction"], 300.0)
                return [
                    self.monthly_processing_row(
                        bonus_incentive=2000,
                        ot_amount=750,
                        advance_deduction=300,
                        processing_status="import_adjusted",
                    )
                ]
            if "INSERT INTO payroll_processing_audit_logs" in sql:
                audit_writes += 1
                self.assertEqual(params["action"], "import_adjustment")
                return []
            return None

        db = FakeDb(handler)
        response = self.make_client(db=db).post(
            "/api/payroll/salary-advice/monthly-processing/import",
            json={
                "entity_id": 42,
                "commit": True,
                "rows": [
                    {
                        "Employee Code": "EMP-21",
                        "Payroll Month": "2026-01",
                        "Bonus / Incentive": "2000",
                        "OT Amount": "750",
                        "Advance": "300",
                    }
                ],
            },
        )

        self.assertEqual(response.status_code, 200)
        payload = response.json()
        self.assertEqual(payload["message"], "Payroll import completed.")
        self.assertEqual(payload["data"]["valid_rows"], 1)
        self.assertEqual(payload["data"]["error_rows"], 0)
        self.assertEqual(payload["data"]["imported"][0]["processing_status"], "import_adjusted")
        self.assertEqual(settings_reads, 1)
        self.assertEqual(audit_writes, 1)
        self.assertEqual(db.commits, 1)

    def payroll_user_row(self, *, role: str = "Payroll Admin") -> dict:
        return {
            "id": 11,
            "entity_id": 42,
            "record_code": "USR-11",
            "display_name": "Sai Payroll",
            "is_active": True,
            "payload": {
                "email": "sai@example.com",
                "user_name": "Sai Payroll",
                "payroll_role": role,
                "employee_name": "Sai Employee",
                "entity_access": [42],
                "status": "active",
            },
        }

    def master_record_row(
        self,
        *,
        record_id: int = 100,
        master_type: str = "payroll_department",
        record_code: str = "FIN",
        display_name: str = "Finance",
        payload: dict | None = None,
        is_active: bool = True,
    ) -> dict:
        return {
            "id": record_id,
            "entity_id": 42,
            "master_type": master_type,
            "record_code": record_code,
            "display_name": display_name,
            "payload": payload or {},
            "setup_status": "completed",
            "is_active": is_active,
            "created_at": "2026-01-01T00:00:00Z",
            "updated_at": "2026-01-01T00:00:00Z",
            "deleted_at": None,
            "created_by": 7,
            "updated_by": 7,
        }

    def employee_record_row(self, *, linked_user_email: str | None = None, **overrides) -> dict:
        payload = {
            "employee_code": "emp-21",
            "display_name": "Payroll Employee",
            "work_email": "payroll.employee@example.com",
            "mobile_number": "9876543210",
            "department": "Finance",
            "designation": "Manager",
            "reporting_manager": "Owner",
        }
        payload.update(overrides.pop("payload", {}) or {})
        if linked_user_email:
            payload["linked_user_email"] = linked_user_email
        row = {
            "id": 21,
            "entity_id": 42,
            "record_code": "EMP-21",
            "display_name": "Payroll Employee",
            "is_active": True,
            "payload": payload,
        }
        row.update(overrides)
        return row

    def attendance_operation_row(
        self,
        *,
        record_id: int = 800,
        employee_id: int = 21,
        employee_code: str = "EMP-21",
        employee_name: str = "Payroll Employee",
        status: str = "present",
        attendance_date: str = "2026-01-05",
        payload: dict | None = None,
        **overrides,
    ) -> dict:
        row_payload = {
            "employee_id": employee_id,
            "employee_code": employee_code,
            "employee_name": employee_name,
            "attendance_date": attendance_date,
            "attendance_status": status,
        }
        if payload:
            row_payload.update(payload)
        row = {
            "id": record_id,
            "entity_id": 42,
            "employee_id": employee_id,
            "employee_code": employee_code,
            "employee_name": employee_name,
            "payroll_month": attendance_date[:7],
            "attendance_date": attendance_date,
            "check_date": attendance_date,
            "operation_date": attendance_date,
            "status": status,
            "attendance_status": status,
            "final_attendance_status": status,
            "work_hours": "08:00" if status != "absent" else "00:00",
            "ot_hours": "00:00",
            "late_by_minutes": 0,
            "early_exit_minutes": 0,
            "payload": row_payload,
            "created_at": "2026-01-05T09:00:00Z",
            "updated_at": "2026-01-05T18:00:00Z",
            "deleted_at": None,
        }
        row.update(overrides)
        return row

    def attendance_import_batch_row(self, **overrides) -> dict:
        row = {
            "id": 910,
            "entity_id": 42,
            "payroll_month": "2026-01",
            "status": "draft",
            "total_rows": 3,
            "valid_rows": 2,
            "error_rows": 1,
            "payload": {"file_name": "attendance.csv"},
            "created_at": "2026-01-05T09:00:00Z",
            "updated_at": "2026-01-05T09:05:00Z",
            "deleted_at": None,
        }
        row.update(overrides)
        return row

    def attendance_approval_request_row(self, **overrides) -> dict:
        row = {
            "id": 920,
            "entity_id": 42,
            "payroll_month": "2026-01",
            "operation_date": "2026-01-31",
            "request_type": "attendance_reprocess",
            "status": "draft",
            "payload": {"from_date": "2026-01-01", "to_date": "2026-01-31"},
            "created_at": "2026-01-05T09:00:00Z",
            "updated_at": "2026-01-05T09:05:00Z",
            "deleted_at": None,
        }
        row.update(overrides)
        return row

    def leave_balance_row(self, **overrides) -> dict:
        row = {
            "id": 970,
            "entity_id": 42,
            "employee_id": 21,
            "employee_code": "EMP-21",
            "employee_name": "Payroll Employee",
            "leave_type_id": 71,
            "leave_type_code": "CL",
            "leave_type_name": "Casual Leave",
            "balance_year": 2026,
            "opening_balance": 12,
            "accrued_leave": 0,
            "used_leave": 1,
            "pending_leave": 2,
            "available_balance": 9,
            "lop_days": 0,
            "payload": {"formula": "Opening + Accrued - Approved Used - Pending Blocked"},
            "is_active": True,
            "created_at": "2026-01-01T00:00:00Z",
            "updated_at": "2026-01-02T00:00:00Z",
        }
        row.update(overrides)
        return row

    def leave_ledger_row(self, **overrides) -> dict:
        row = {
            "id": 980,
            "entity_id": 42,
            "employee_id": 21,
            "employee_code": "EMP-21",
            "employee_name": "Payroll Employee",
            "leave_type_id": 71,
            "leave_type_code": "CL",
            "leave_type_name": "Casual Leave",
            "transaction_type": "Leave Applied",
            "credit": 0,
            "debit": 2,
            "balance": 9,
            "reference_type": "leave_application",
            "reference_id": 901,
            "remarks": "Leave Applied for 2 day(s).",
            "payload": {},
            "created_at": "2026-01-01T00:00:00Z",
            "updated_at": "2026-01-02T00:00:00Z",
        }
        row.update(overrides)
        return row

    def leave_application_row(self, **overrides) -> dict:
        record_id = overrides.pop("record_id", 990)
        payload = {
            "employee_id": 21,
            "employee_code": "EMP-21",
            "employee_name": "Payroll Employee",
            "reporting_to": "manager@example.com",
            "leave_type": "CL",
            "from_date": "2026-01-05",
            "to_date": "2026-01-05",
            "leave_days": 1,
            "reason": "Personal work",
            "status": "pending",
        }
        payload.update(overrides.pop("payload", {}) or {})
        row = {
            "id": record_id,
            "entity_id": 42,
            "employee_id": payload.get("employee_id"),
            "employee_code": payload.get("employee_code"),
            "employee_name": payload.get("employee_name"),
            "operation_key": "LV-990",
            "payroll_month": None,
            "operation_date": payload.get("from_date"),
            "amount": None,
            "status": payload.get("status", "pending"),
            "payload": payload,
            "created_at": "2026-01-01T00:00:00Z",
            "updated_at": "2026-01-02T00:00:00Z",
            "deleted_at": None,
        }
        row.update(overrides)
        return row

    def payout_batch_row(self, **overrides) -> dict:
        record_id = overrides.pop("record_id", 1200)
        row = {
            "id": record_id,
            "entity_id": 42,
            "salary_advice_batch_id": 1190,
            "payroll_month": "2026-01",
            "status": "approved",
            "total_employees": 2,
            "total_net_payable": 125000,
            "payload": {"note": "Payout control batch only. No bank transfer is triggered."},
            "created_at": "2026-01-05T09:00:00Z",
            "updated_at": "2026-01-05T09:10:00Z",
            "deleted_at": None,
            "created_by": 7,
            "updated_by": 7,
        }
        row.update(overrides)
        return row

    def payout_line_row(self, **overrides) -> dict:
        record_id = overrides.pop("record_id", 1210)
        row = {
            "id": record_id,
            "payout_batch_id": 1200,
            "entity_id": 42,
            "salary_advice_line_id": 1180,
            "employee_id": 21,
            "employee_code": "EMP-21",
            "employee_name": "Payroll Employee",
            "department": "Finance",
            "designation": "Manager",
            "net_payable": 60000,
            "payment_mode": None,
            "payment_date": None,
            "payment_reference": None,
            "payment_remarks": None,
            "status": "approved",
            "payload": {"salary_advice_line": {"id": 1180}},
            "created_at": "2026-01-05T09:00:00Z",
            "updated_at": "2026-01-05T09:10:00Z",
            "created_by": 7,
            "updated_by": 7,
        }
        row.update(overrides)
        return row

    def salary_advice_batch_row(self, **overrides) -> dict:
        record_id = overrides.pop("record_id", 1190)
        row = {
            "id": record_id,
            "entity_id": 42,
            "payroll_month": "2026-01",
            "department": None,
            "employee_group": None,
            "status": "locked_for_review",
            "payload": {"source": "salary_advice"},
            "created_at": "2026-01-04T09:00:00Z",
            "updated_at": "2026-01-04T09:10:00Z",
            "created_by": 7,
            "updated_by": 7,
            "deleted_at": None,
        }
        row.update(overrides)
        return row

    def salary_advice_line_row(self, **overrides) -> dict:
        record_id = overrides.pop("record_id", 1180)
        row = {
            "id": record_id,
            "batch_id": 1190,
            "entity_id": 42,
            "employee_id": 21,
            "employee_code": "EMP-21",
            "employee_name": "Payroll Employee",
            "department": "Finance",
            "designation": "Manager",
            "pay_days": 31,
            "lop_days": 0,
            "earnings_placeholder": 70000,
            "deductions_placeholder": 10000,
            "reimbursements": 0,
            "loan_advance_recovery_placeholder": 0,
            "draft_net_payable_placeholder": 60000,
            "status": "draft_advice",
            "payload": {"source": "salary_advice_line"},
            "created_at": "2026-01-04T09:00:00Z",
            "updated_at": "2026-01-04T09:10:00Z",
        }
        row.update(overrides)
        return row

    def monthly_processing_row(self, **overrides) -> dict:
        record_id = overrides.pop("record_id", 1400)
        row = {
            "id": record_id,
            "entity_id": 42,
            "payroll_month": "2026-01",
            "employee_id": 21,
            "employee_code": "EMP-21",
            "employee_name": "Payroll Employee",
            "department_id": None,
            "department_name": "Finance",
            "designation_id": None,
            "designation_name": "Manager",
            "salary_structure_id": 51,
            "salary_structure_name": "Standard Salary",
            "employee_category": "staff",
            "calendar_days": 31,
            "working_days": 26,
            "present_days": 26,
            "half_day_count": 0,
            "leave_days": 0,
            "paid_leave_days": 0,
            "unpaid_leave_days": 0,
            "lop_days": 0,
            "holiday_days": 0,
            "week_off_days": 5,
            "absent_days": 0,
            "missed_punch_days": 0,
            "not_recorded_days": 0,
            "payable_days": 31,
            "ot_hours": 0,
            "fixed_monthly_salary": 31000,
            "gross_salary": 31000,
            "basic": 15500,
            "basic_da": 15500,
            "hra": 8000,
            "medical_allowance": 1000,
            "travel_allowance": 500,
            "conveyance": 1000,
            "special_allowance": 5000,
            "bonus_incentive": 1000,
            "ot_amount": 500,
            "gross_earnings": 32500,
            "worked_days": 31,
            "basic_da_earned": 15500,
            "basic_da_for_pf": 0,
            "per_day_salary": 1000,
            "gross_earned": 31000,
            "lop_deduction": 0,
            "pf_employee": 0,
            "pf_employer": 0,
            "employee_pf": 0,
            "employer_pf": 0,
            "esi_employee": 0,
            "esi_employer": 0,
            "professional_tax": 0,
            "tds": 0,
            "food_other_deduction": 0,
            "advance_deduction": 0,
            "loan_recovery": 0,
            "other_deduction": 250,
            "total_deductions": 0,
            "payable_after_deduction": 31000,
            "total_earnings": 31000,
            "net_payable": 32250,
            "payment_status": "pending",
            "processing_status": "generated",
            "lop_calculation_basis": "calendar_days",
            "remarks": "Ready",
            "payload": {"pf_applicable": False},
            "created_at": "2026-01-04T09:00:00Z",
            "updated_at": "2026-01-04T09:10:00Z",
            "created_by": 7,
            "updated_by": 7,
        }
        row.update(overrides)
        return row

    def notification_row(self, **overrides) -> dict:
        record_id = overrides.pop("record_id", 1500)
        row = {
            "id": record_id,
            "entity_id": 42,
            "audience": "department",
            "notification_type": "email",
            "title": "Payroll update",
            "message": "Payroll processed",
            "scheduled_at": None,
            "status": "draft",
            "payload": {"audience_detail": "Finance"},
            "created_at": "2026-01-04T09:00:00Z",
            "updated_at": "2026-01-04T09:10:00Z",
            "deleted_at": None,
            "created_by": 7,
            "updated_by": 7,
        }
        row.update(overrides)
        return row

    def ticket_row(self, **overrides) -> dict:
        record_id = overrides.pop("record_id", 1600)
        row = {
            "id": record_id,
            "entity_id": 42,
            "employee_id": None,
            "employee_code": None,
            "employee_name": None,
            "category": "Salary",
            "priority": "high",
            "description": "Need payslip help",
            "assigned_to": None,
            "status": "open",
            "payload": {"attachment_placeholder": None},
            "created_at": "2026-01-04T09:00:00Z",
            "updated_at": "2026-01-04T09:10:00Z",
            "deleted_at": None,
            "created_by": 7,
            "updated_by": 7,
        }
        row.update(overrides)
        return row

    def ticket_comment_row(self, **overrides) -> dict:
        record_id = overrides.pop("record_id", 1601)
        row = {
            "id": record_id,
            "entity_id": 42,
            "ticket_id": 1600,
            "comment_text": "Checking this",
            "payload": {},
            "created_at": "2026-01-04T09:15:00Z",
            "updated_at": "2026-01-04T09:15:00Z",
            "created_by": 7,
            "updated_by": 7,
        }
        row.update(overrides)
        return row

    def approval_operation_row(
        self,
        *,
        table: str = "payroll_reimbursements",
        record_id: int = 1000,
        employee_id: int = 21,
        employee_code: str = "EMP-21",
        employee_name: str = "Payroll Employee",
        status: str = "pending",
        payload: dict | None = None,
        **overrides,
    ) -> dict:
        base_payload = {
            "employee_id": employee_id,
            "employee_code": employee_code,
            "employee_name": employee_name,
            "status": status,
        }
        operation_key = f"APR-{record_id}"
        operation_date = "2026-01-05"
        amount = None
        if table == "payroll_vouchers":
            base_payload.update({"voucher_type": "credit", "head": "Bonus", "amount": 5000, "payroll_month": "2026-01", "taxable": True})
            operation_key = f"VCH-{record_id}"
            operation_date = None
            amount = base_payload["amount"]
        elif table == "payroll_reimbursements":
            base_payload.update({"expense_type": "Travel", "claim_date": "2026-01-05", "amount": 1250})
            operation_key = f"REIM-{record_id}"
            amount = base_payload["amount"]
        elif table == "payroll_employee_loans_advances":
            base_payload.update(
                {
                    "request_type": "salary_advance",
                    "request_code": f"ADV-{record_id}",
                    "amount": 50000,
                    "requested_date": "2026-01-05",
                    "repayment_start_month": "2026-01",
                    "installments": 5,
                    "emi_amount": 10000,
                }
            )
            operation_key = f"ADV-{record_id}"
            operation_date = base_payload["requested_date"]
            amount = base_payload["amount"]
        elif table == "payroll_missed_punch_requests":
            base_payload.update({"punch_date": "2026-01-05", "reason": "Forgot punch", "requested_in_time": "09:15"})
            operation_key = f"MP-{record_id}"
        elif table == "payroll_comp_off_requests":
            base_payload.update({"worked_date": "2026-01-05", "requested_comp_off_date": "2026-01-06", "reason": "Weekend work"})
            operation_key = f"CO-{record_id}"
        elif table == "payroll_wfh_requests":
            base_payload.update({"from_date": "2026-01-05", "to_date": "2026-01-05", "reason": "Remote work"})
            operation_key = f"WFHREQ-{record_id}"
        base_payload.update(payload or {})
        if table == "payroll_employee_loans_advances":
            operation_key = str(base_payload.get("request_code") or operation_key).upper()
            amount = base_payload.get("amount")
            operation_date = base_payload.get("requested_date") or operation_date
        elif table == "payroll_reimbursements":
            operation_key = str(base_payload.get("claim_code") or operation_key).upper()
            amount = base_payload.get("approved_amount") or base_payload.get("amount")
        row = {
            "id": record_id,
            "entity_id": 42,
            "employee_id": base_payload.get("employee_id"),
            "employee_code": base_payload.get("employee_code"),
            "employee_name": base_payload.get("employee_name"),
            "operation_key": operation_key,
            "payroll_month": "2026-01",
            "operation_date": (
                base_payload.get("claim_date")
                or base_payload.get("punch_date")
                or base_payload.get("worked_date")
                or base_payload.get("from_date")
                or operation_date
            ),
            "amount": amount,
            "status": base_payload.get("status", status),
            "payload": base_payload,
            "created_at": "2026-01-01T00:00:00Z",
            "updated_at": "2026-01-02T00:00:00Z",
            "deleted_at": None,
        }
        row.update(overrides)
        return row

    def salary_structure_row(
        self,
        *,
        record_id: int = 300,
        structure_code: str = "PERM",
        setup_status: str = "completed",
        is_active: bool = True,
        is_default: bool = False,
        **overrides,
    ) -> dict:
        row = {
            "id": record_id,
            "entity_id": 42,
            "structure_name": "Permanent Staff",
            "structure_code": structure_code,
            "description": "Default permanent staff salary structure",
            "employee_category": "permanent_employee",
            "salary_frequency": "monthly",
            "salary_input_basis": "fixed_monthly_salary",
            "fixed_monthly_salary": 50000,
            "annual_ctc_reference": 600000,
            "payable_days_basis": "fixed_30_days",
            "default_monthly_days": 30,
            "round_off_rule": "nearest_rupee",
            "decimal_precision": 0,
            "effective_from_month": "2026-04",
            "effective_to_month": None,
            "is_default": is_default,
            "is_active": is_active,
            "show_ctc_in_payslip": False,
            "show_employer_contributions_in_payslip": False,
            "show_ytd_values_in_payslip": True,
            "show_leave_balance_in_payslip": True,
            "show_attendance_days_in_payslip": True,
            "payslip_component_grouping": "earnings_deductions",
            "setup_status": setup_status,
            "created_at": "2026-01-01T00:00:00Z",
            "updated_at": "2026-01-01T00:00:00Z",
            "deleted_at": None,
            "created_by": 7,
            "updated_by": 7,
        }
        row.update(overrides)
        return row

    def salary_component_row(self, *, component_id: int = 401, **overrides) -> dict:
        row = {
            "id": component_id,
            "salary_structure_id": 300,
            "entity_id": 42,
            "component_name": "Basic",
            "component_code": "BASIC",
            "component_type": "earning",
            "calculation_method": "percentage_of_fixed_monthly_salary",
            "calculation_value": 50,
            "statutory_mapping": None,
            "taxable": True,
            "included_in_gross": True,
            "included_in_ctc": True,
            "affect_pf_wages": True,
            "affect_esi_wages": True,
            "deduct_from_net_pay": False,
            "show_in_payslip": True,
            "display_order": 1,
            "is_active": True,
            "created_at": "2026-01-01T00:00:00Z",
            "updated_at": "2026-01-01T00:00:00Z",
        }
        row.update(overrides)
        return row

    def salary_statutory_rules_row(self, **overrides) -> dict:
        row = {
            "id": 501,
            "salary_structure_id": 300,
            "entity_id": 42,
            "pf_applicable": True,
            "existing_pf_member": True,
            "pf_wage_limit": 15000,
            "pf_deduct_on": "wage_ceiling",
            "pf_employee_rate": 12,
            "pf_employer_rate": 12,
            "esi_applicable": False,
            "esi_wage_limit": 21000,
            "esi_disabled_wage_limit": 25000,
            "esi_employee_rate": 0.75,
            "esi_employer_rate": 3.25,
            "esi_continue_until_period_end": True,
            "pt_applicable": False,
            "pt_work_state": "Karnataka",
            "pt_salary_slab": "",
            "pt_deduction_amount": 200,
            "tds_applicable": False,
            "tds_pan_available": True,
            "tds_tax_regime": "new",
            "tds_annual_salary_estimate": None,
            "tds_previous_employer_income": 0,
            "tds_previous_tax_paid": 0,
            "tds_monthly_override": None,
            "created_at": "2026-01-01T00:00:00Z",
            "updated_at": "2026-01-01T00:00:00Z",
            "created_by": 7,
            "updated_by": 7,
        }
        row.update(overrides)
        return row

    def salary_assignment_row(self, *, record_id: int = 700, **overrides) -> dict:
        row = {
            "id": record_id,
            "entity_id": 42,
            "employee_id": 21,
            "employee_code": "EMP-21",
            "employee_name": "Payroll Employee",
            "department_id": 5,
            "department_name": "Finance",
            "designation_id": 9,
            "designation_name": "Manager",
            "salary_structure_id": 300,
            "salary_structure_name": "Permanent Staff",
            "fixed_monthly_salary": 50000,
            "annual_ctc": 600000,
            "pf_applicable": True,
            "existing_pf_member": True,
            "pf_deduct_on": "wage_ceiling",
            "esi_applicable": False,
            "disabled_employee": False,
            "pt_applicable": True,
            "work_state": "Karnataka",
            "tds_applicable": False,
            "tax_regime": "new",
            "pan_available": True,
            "ot_applicable": False,
            "payroll_start_month": "2026-04",
            "effective_from": "2026-04",
            "effective_to": None,
            "status": "active",
            "created_by": 7,
            "updated_by": 7,
            "created_at": "2026-01-01T00:00:00Z",
            "updated_at": "2026-01-01T00:00:00Z",
            "deleted_at": None,
        }
        row.update(overrides)
        return row

    def test_company_details_get_returns_native_empty_payload(self):
        def handler(sql, params):
            if "lower(payload->>'email')" in sql:
                return [self.payroll_user_row()]
            if "SELECT 1 FROM companies" in sql:
                self.assertEqual(params, {"entity_id": 42})
                return [{"exists": 1}]
            if "FROM payroll_company_details" in sql:
                self.assertEqual(params, {"entity_id": 42})
                return []
            return None

        response = self.make_client(db=FakeDb(handler)).get("/api/payroll/business-settings/company-details?entity_id=42")

        self.assertEqual(response.status_code, 200)
        self.assertEqual(
            response.json(),
            {"success": True, "data": None, "message": "Company details not configured for this entity."},
        )

    def test_company_details_save_validates_and_upserts_natively(self):
        def handler(sql, params):
            if "lower(payload->>'email')" in sql:
                return [self.payroll_user_row()]
            if "SELECT 1 FROM companies" in sql:
                return [{"exists": 1}]
            if "INSERT INTO payroll_company_details" in sql:
                self.assertEqual(params["entity_id"], 42)
                self.assertEqual(params["pan"], "ABCDE1234F")
                self.assertEqual(params["setup_status"], "completed")
                return [
                    {
                        "id": 91,
                        **params,
                        "created_at": "2026-01-01T00:00:00Z",
                        "updated_at": "2026-01-01T00:00:00Z",
                    }
                ]
            return None

        db = FakeDb(handler)
        response = self.make_client(db=db).post(
            "/api/payroll/business-settings/company-details",
            json={
                "entity_id": 42,
                "save_mode": "completed",
                "company_name": "Metalco",
                "payroll_display_name": "Metalco Payroll",
                "legal_name": "Metalco Private Limited",
                "company_type": "Private Limited",
                "date_of_incorporation": "2020-01-01",
                "payroll_start_month": "2026-04",
                "address_line_1": "MG Road",
                "city": "Bengaluru",
                "state": "Karnataka",
                "country": "India",
                "pin_code": "560001",
                "contact_person": "Sai",
                "contact_email": "sai@example.com",
                "contact_mobile": "9876543210",
                "pan": "abcde1234f",
                "is_active": True,
            },
        )

        self.assertEqual(response.status_code, 200)
        payload = response.json()
        self.assertTrue(payload["success"])
        self.assertEqual(payload["data"]["setup_status"], "completed")
        self.assertEqual(payload["data"]["pan"], "ABCDE1234F")
        self.assertEqual(payload["message"], "Company details completed successfully.")
        self.assertEqual(db.commits, 1)

    def test_company_details_completed_mode_returns_validation_errors(self):
        def handler(sql, params):
            if "lower(payload->>'email')" in sql:
                return [self.payroll_user_row()]
            if "SELECT 1 FROM companies" in sql:
                return [{"exists": 1}]
            return None

        response = self.make_client(db=FakeDb(handler)).post(
            "/api/payroll/business-settings/company-details",
            json={"entity_id": 42, "save_mode": "completed", "contact_email": "bad-email"},
        )

        self.assertEqual(response.status_code, 422)
        detail = response.json()["detail"]
        self.assertEqual(detail["message"], "Please fix the validation errors.")
        self.assertEqual(detail["errors"]["contact_email"], "Enter a valid contact email.")
        self.assertIn("payroll_display_name", detail["errors"])

    def test_business_settings_rejects_non_admin_payroll_user(self):
        def handler(sql, params):
            if "lower(payload->>'email')" in sql:
                return [self.payroll_user_row(role="Payroll User")]
            return None

        response = self.make_client(db=FakeDb(handler)).get("/api/payroll/business-settings/company-details?entity_id=42")

        self.assertEqual(response.status_code, 403)
        self.assertEqual(response.json(), {"detail": "You do not have permission to access this payroll resource."})

    def test_payout_date_save_serializes_reminders_and_commits(self):
        def handler(sql, params):
            if "lower(payload->>'email')" in sql:
                return [self.payroll_user_row()]
            if "SELECT 1 FROM companies" in sql:
                return [{"exists": 1}]
            if "INSERT INTO payroll_payout_settings" in sql:
                self.assertEqual(params["reminder_days_before_payout"], "7,3,1")
                self.assertEqual(params["reminder_recipients"], "payroll_admin,hr_manager")
                self.assertEqual(params["setup_status"], "completed")
                return [
                    {
                        "id": 101,
                        **params,
                        "created_at": "2026-01-01T00:00:00Z",
                        "updated_at": "2026-01-01T00:00:00Z",
                    }
                ]
            return None

        db = FakeDb(handler)
        response = self.make_client(db=db).post(
            "/api/payroll/business-settings/payout-date",
            json={
                "entity_id": 42,
                "save_mode": "completed",
                "configuration_name": "Default Monthly Payroll Cycle",
                "payroll_frequency": "monthly",
                "effective_from_month": "2026-04",
                "is_default": True,
                "is_active": True,
                "payroll_cycle_type": "calendar_month",
                "payout_month": "next_month",
                "payout_date_type": "fixed_day",
                "fixed_payout_day": 5,
                "missing_day_handling": "use_last_available_day",
                "weekend_holiday_adjustment": "previous_working_day",
                "holiday_calendar_source": "not_configured",
                "attendance_cutoff_type": "fixed_day_of_payroll_month",
                "attendance_cutoff_day": 25,
                "leave_approval_cutoff_type": "fixed_day_of_payroll_month",
                "leave_approval_cutoff_day": 25,
                "reimbursement_cutoff_type": "fixed_day_of_payroll_month",
                "reimbursement_cutoff_day": 25,
                "variable_pay_cutoff_type": "fixed_day_of_payroll_month",
                "variable_pay_cutoff_day": 25,
                "payroll_approval_deadline_type": "days_before_payout_date",
                "payroll_approval_deadline_day": 2,
                "auto_release_payslip": False,
                "send_payslip_email_notification": False,
                "send_employee_app_notification": False,
                "allow_salary_hold": True,
                "allow_payroll_reopen_after_lock": False,
                "auto_lock_payroll_after_payout": True,
                "lock_after_days": 3,
                "require_approval_before_payout": True,
                "approval_levels": 1,
                "enable_payroll_reminders": True,
                "reminder_days_before_payout": [7, 3, 1],
                "reminder_recipients": ["payroll_admin", "hr_manager"],
            },
        )

        self.assertEqual(response.status_code, 200)
        payload = response.json()
        self.assertEqual(payload["data"]["reminder_days_before_payout"], [7, 3, 1])
        self.assertEqual(payload["data"]["reminder_recipients"], ["payroll_admin", "hr_manager"])
        self.assertEqual(payload["message"], "Payout date setup completed successfully.")
        self.assertEqual(db.commits, 1)

    def test_business_master_roles_list_seeds_defaults_natively(self):
        def handler(sql, params):
            if "lower(payload->>'email')" in sql:
                return [self.payroll_user_row()]
            if "SELECT 1 FROM companies" in sql:
                return [{"exists": 1}]
            if "lower(record_code) = lower(:record_code)" in sql:
                self.assertEqual(params["master_type"], "payroll_role")
                return []
            if "INSERT INTO payroll_master_records" in sql and "RETURNING" not in sql:
                self.assertEqual(params["entity_id"], 42)
                self.assertEqual(params["master_type"], "payroll_role")
                self.assertIn(params["record_code"], {"PAY_ADMIN", "PAY_USER", "PAY_APPROVER", "PAY_MANAGER"})
                return []
            if "FROM payroll_master_records" in sql and "ORDER BY is_active DESC" in sql:
                self.assertEqual(params, {"entity_id": 42, "master_type": "payroll_role"})
                return [
                    self.master_record_row(
                        record_id=1,
                        master_type="payroll_role",
                        record_code="PAY_ADMIN",
                        display_name="Payroll Admin",
                        payload={"role_name": "Payroll Admin", "role_code": "PAY_ADMIN"},
                    )
                ]
            return None

        db = FakeDb(handler)
        response = self.make_client(db=db).get("/api/payroll/business-settings/roles?entity_id=42")

        self.assertEqual(response.status_code, 200)
        payload = response.json()
        self.assertTrue(payload["success"])
        self.assertEqual(payload["data"][0]["record_code"], "PAY_ADMIN")
        self.assertEqual(payload["data"][0]["payload"]["role_name"], "Payroll Admin")
        self.assertEqual(db.commits, 1)

    def test_business_master_department_save_sanitizes_payload_and_uppercases_code(self):
        def handler(sql, params):
            if "lower(payload->>'email')" in sql:
                return [self.payroll_user_row()]
            if "SELECT 1 FROM companies" in sql:
                return [{"exists": 1}]
            if "lower(record_code) = lower(:record_code)" in sql:
                self.assertEqual(params["record_code"], "FIN")
                return []
            if "INSERT INTO payroll_master_records" in sql and "RETURNING" in sql:
                saved_payload = json.loads(params["payload"])
                self.assertEqual(params["entity_id"], 42)
                self.assertEqual(params["master_type"], "payroll_department")
                self.assertEqual(params["record_code"], "FIN")
                self.assertEqual(params["display_name"], "Finance")
                self.assertEqual(params["setup_status"], "completed")
                self.assertFalse(params["is_active"])
                self.assertEqual(saved_payload, {"department_name": "Finance", "department_code": "fin"})
                return [
                    self.master_record_row(
                        master_type="payroll_department",
                        record_code=params["record_code"],
                        display_name=params["display_name"],
                        payload=saved_payload,
                        is_active=params["is_active"],
                    )
                ]
            return None

        db = FakeDb(handler)
        response = self.make_client(db=db).post(
            "/api/payroll/business-settings/departments",
            json={
                "entity_id": 42,
                "save_mode": "completed",
                "department_name": "Finance",
                "department_code": "fin",
                "is_active": False,
            },
        )

        self.assertEqual(response.status_code, 200)
        payload = response.json()
        self.assertEqual(payload["message"], "Payroll Department saved successfully.")
        self.assertEqual(payload["data"]["record_code"], "FIN")
        self.assertFalse(payload["data"]["is_active"])
        self.assertNotIn("entity_id", payload["data"]["payload"])
        self.assertEqual(db.commits, 1)

    def test_business_designation_rejects_unknown_department_mapping(self):
        def handler(sql, params):
            if "lower(payload->>'email')" in sql:
                return [self.payroll_user_row()]
            if "SELECT 1 FROM companies" in sql:
                return [{"exists": 1}]
            if "master_type = 'payroll_department'" in sql and "is_active = TRUE" in sql:
                self.assertEqual(params, {"department_id": 99, "entity_id": 42})
                return []
            return None

        response = self.make_client(db=FakeDb(handler)).post(
            "/api/payroll/business-settings/designations",
            json={
                "entity_id": 42,
                "save_mode": "completed",
                "designation_name": "Manager",
                "designation_code": "MGR",
                "department_mapping": "99",
                "grade_level": "L2",
            },
        )

        self.assertEqual(response.status_code, 422)
        detail = response.json()["detail"]
        self.assertEqual(detail["message"], "Please fix the validation errors.")
        self.assertEqual(detail["errors"]["department_mapping"], "Select a valid active department from Department Master.")

    def test_business_payroll_user_save_links_employee_and_assignment(self):
        def handler(sql, params):
            if "lower(payload->>'email')" in sql and "master_type = 'payroll_user'" in sql and "ORDER BY updated_at DESC" in sql:
                return [self.payroll_user_row()]
            if "SELECT 1 FROM companies" in sql:
                return [{"exists": 1}]
            if "WHERE id = :employee_id" in sql and "master_type = 'employee'" in sql:
                return [self.employee_record_row()]
            if "lower(payload->>'email') = lower(:email)" in sql and "SELECT id FROM payroll_master_records" in sql:
                return []
            if "payload->>'linked_employee_id'" in sql:
                return []
            if "FROM companies" in sql and "id = ANY(:entity_ids)" in sql:
                self.assertEqual(params["workspace_id"], 101)
                self.assertEqual(params["entity_ids"], [42])
                return [{"id": 42}]
            if "master_type = 'payroll_department'" in sql and "id = ANY(:department_ids)" in sql:
                self.assertEqual(params["department_ids"], [5])
                return [{"id": 5}]
            if "lower(record_code) = lower(:record_code)" in sql:
                self.assertEqual(params["master_type"], "payroll_user")
                self.assertEqual(params["record_code"], "PAYROLL.EMPLOYEE@EXAMPLE.COM")
                return []
            if "INSERT INTO payroll_master_records" in sql and "RETURNING" in sql:
                saved_payload = json.loads(params["payload"])
                self.assertEqual(params["master_type"], "payroll_user")
                self.assertEqual(params["record_code"], "PAYROLL.EMPLOYEE@EXAMPLE.COM")
                self.assertEqual(saved_payload["employee_code"], "EMP-21")
                self.assertEqual(saved_payload["email"], "payroll.employee@example.com")
                self.assertEqual(saved_payload["entity_access"], ["42"])
                self.assertEqual(saved_payload["department_access"], ["5"])
                return [
                    self.master_record_row(
                        record_id=200,
                        master_type="payroll_user",
                        record_code=params["record_code"],
                        display_name=params["display_name"],
                        payload=saved_payload,
                    )
                ]
            if "FROM licenses" in sql:
                self.assertEqual(params, {"workspace_id": 101})
                return [{"id": 700}]
            if "FROM global_users" in sql:
                return [{"id": 88}]
            if "FROM business_user_assignments" in sql:
                return []
            if "INSERT INTO business_user_assignments" in sql:
                self.assertEqual(params["assignment_status"], "active")
                self.assertEqual(json.loads(params["module_keys"]), ["payroll"])
                self.assertEqual(json.loads(params["entity_ids"]), [42])
                self.assertTrue(json.loads(params["permissions"])["approve"])
                return []
            if "INSERT INTO workspace_user_access" in sql:
                self.assertEqual(params["assigned_user_id"], 88)
                self.assertTrue(params["is_active_assignment"])
                return []
            if "INSERT INTO workspace_user_links" in sql:
                self.assertEqual(params["role"], "reviewer")
                return []
            if "UPDATE payroll_master_records SET payload = CAST(:payload AS JSONB)" in sql:
                employee_payload = json.loads(params["payload"])
                self.assertEqual(employee_payload["linked_user_email"], "payroll.employee@example.com")
                self.assertEqual(employee_payload["login_user_name"], "Payroll Employee")
                self.assertEqual(employee_payload["payroll_role"], "Payroll Approver")
                self.assertTrue(employee_payload["is_login_enabled"])
                return []
            return None

        db = FakeDb(handler)
        response = self.make_client(db=db).post(
            "/api/payroll/business-settings/users",
            json={
                "entity_id": 42,
                "save_mode": "completed",
                "linked_employee_id": 21,
                "user_name": "Payroll Employee",
                "email": "payroll.employee@example.com",
                "payroll_role": "Payroll Approver",
                "entity_access": [42],
                "department_access": ["5"],
                "status": "active",
            },
        )

        self.assertEqual(response.status_code, 200)
        payload = response.json()
        self.assertEqual(payload["message"], "Payroll User saved successfully.")
        self.assertEqual(payload["data"]["payload"]["linked_employee_id"], "21")
        self.assertEqual(payload["data"]["payload"]["employee_code"], "EMP-21")
        self.assertEqual(db.commits, 1)

    def test_business_payroll_user_status_deactivates_assignment_and_employee_link(self):
        user_payload = {
            "linked_employee_id": "21",
            "employee_id": "21",
            "user_name": "Payroll Employee",
            "email": "payroll.employee@example.com",
            "payroll_role": "Payroll Approver",
            "entity_access": ["42"],
            "department_access": ["5"],
            "status": "active",
            "is_login_enabled": True,
        }

        def handler(sql, params):
            if "lower(payload->>'email')" in sql and "master_type = 'payroll_user'" in sql and "ORDER BY updated_at DESC" in sql:
                return [self.payroll_user_row()]
            if "SELECT * FROM payroll_master_records" in sql:
                return [
                    self.master_record_row(
                        record_id=200,
                        master_type="payroll_user",
                        record_code="PAYROLL.EMPLOYEE@EXAMPLE.COM",
                        display_name="Payroll Employee",
                        payload=user_payload,
                    )
                ]
            if "UPDATE payroll_master_records SET is_active" in sql:
                return [
                    self.master_record_row(
                        record_id=200,
                        master_type="payroll_user",
                        record_code="PAYROLL.EMPLOYEE@EXAMPLE.COM",
                        display_name="Payroll Employee",
                        payload=user_payload,
                        is_active=False,
                    )
                ]
            if "FROM licenses" in sql:
                return [{"id": 700}]
            if "FROM global_users" in sql:
                return [{"id": 88}]
            if "FROM business_user_assignments" in sql:
                return [{"id": 500, "module_keys": ["payroll"], "module_entities": {}, "group_ids": [], "permissions": {}}]
            if "UPDATE business_user_assignments" in sql:
                self.assertEqual(params["assignment_status"], "disabled")
                return []
            if "INSERT INTO workspace_user_access" in sql:
                self.assertFalse(params["is_active_assignment"])
                return []
            if "INSERT INTO workspace_user_links" in sql:
                return []
            if "WHERE id = :employee_id" in sql and "master_type = 'employee'" in sql:
                return [self.employee_record_row(linked_user_email="payroll.employee@example.com")]
            if "UPDATE payroll_master_records SET payload = CAST(:payload AS JSONB)" in sql:
                employee_payload = json.loads(params["payload"])
                self.assertFalse(employee_payload["is_login_enabled"])
                return []
            return None

        db = FakeDb(handler)
        response = self.make_client(db=db).patch(
            "/api/payroll/business-settings/users/200/status",
            json={"entity_id": 42, "is_active": False},
        )

        self.assertEqual(response.status_code, 200)
        self.assertEqual(response.json()["message"], "Payroll User deactivated successfully.")
        self.assertEqual(db.commits, 1)

    def test_business_master_status_update_runs_natively(self):
        def handler(sql, params):
            if "lower(payload->>'email')" in sql:
                return [self.payroll_user_row()]
            if "SELECT * FROM payroll_master_records" in sql:
                self.assertEqual(params["record_id"], 100)
                self.assertEqual(params["entity_id"], 42)
                self.assertEqual(params["master_type"], "payroll_department")
                return [self.master_record_row()]
            if "UPDATE payroll_master_records SET is_active" in sql:
                self.assertFalse(params["is_active"])
                return [self.master_record_row(is_active=False)]
            return None

        db = FakeDb(handler)
        response = self.make_client(db=db).patch(
            "/api/payroll/business-settings/departments/100/status",
            json={"entity_id": 42, "is_active": False},
        )

        self.assertEqual(response.status_code, 200)
        self.assertEqual(response.json()["message"], "Payroll Department deactivated successfully.")
        self.assertFalse(response.json()["data"]["is_active"])
        self.assertEqual(db.commits, 1)

    def test_business_master_delete_soft_deletes_natively(self):
        def handler(sql, params):
            if "lower(payload->>'email')" in sql:
                return [self.payroll_user_row()]
            if "SELECT * FROM payroll_master_records" in sql:
                self.assertEqual(params["record_id"], 100)
                self.assertEqual(params["entity_id"], 42)
                self.assertEqual(params["master_type"], "payroll_department")
                return [self.master_record_row()]
            if "UPDATE payroll_master_records SET deleted_at = NOW()" in sql:
                return [self.master_record_row(is_active=False)]
            return None

        db = FakeDb(handler)
        response = self.make_client(db=db).delete("/api/payroll/business-settings/departments/100?entity_id=42")

        self.assertEqual(response.status_code, 200)
        self.assertEqual(response.json()["message"], "Payroll Department deleted successfully.")
        self.assertEqual(db.commits, 1)

    def test_employee_management_tds_list_runs_natively(self):
        def handler(sql, params):
            if "lower(payload->>'email')" in sql:
                return [self.payroll_user_row()]
            if "SELECT 1 FROM companies" in sql:
                return [{"exists": 1}]
            if "FROM payroll_master_records" in sql and "ORDER BY is_active DESC" in sql:
                self.assertEqual(params, {"entity_id": 42, "master_type": "employee_tds"})
                return [
                    self.master_record_row(
                        record_id=410,
                        master_type="employee_tds",
                        record_code="EMP001-2026",
                        display_name="Payroll Employee",
                        payload={
                            "tds_profile_code": "EMP001-2026",
                            "employee_name": "Payroll Employee",
                            "tax_regime": "Old Regime",
                            "declaration_year": "2026",
                        },
                    )
                ]
            return None

        response = self.make_client(db=FakeDb(handler)).get("/api/payroll/employee-management/tds?entity_id=42")

        self.assertEqual(response.status_code, 200)
        self.assertTrue(response.json()["success"])
        self.assertEqual(response.json()["data"][0]["master_type"], "employee_tds")

    def test_employee_management_employee_save_normalizes_payload_natively(self):
        def handler(sql, params):
            if "lower(payload->>'work_email') = lower(:email)" in sql:
                self.assertEqual(params["email"], "payroll.employee@example.com")
                return []
            if "lower(payload->>'linked_user_email') = lower(:linked_user_email)" in sql:
                self.assertEqual(params["linked_user_email"], "payroll.employee@example.com")
                return []
            if "lower(payload->>'email')" in sql:
                return [self.payroll_user_row()]
            if "SELECT 1 FROM companies" in sql:
                return [{"exists": 1}]
            if "lower(record_code) = lower(:record_code)" in sql:
                self.assertEqual(params["master_type"], "employee")
                self.assertEqual(params["record_code"], "EMP-21")
                return []
            if "INSERT INTO payroll_master_records" in sql and "RETURNING" in sql:
                saved_payload = json.loads(params["payload"])
                self.assertEqual(params["entity_id"], 42)
                self.assertEqual(params["master_type"], "employee")
                self.assertEqual(params["record_code"], "EMP-21")
                self.assertEqual(params["display_name"], "Payroll Employee")
                self.assertEqual(params["setup_status"], "completed")
                self.assertEqual(saved_payload["employee_code"], "EMP-21")
                self.assertEqual(saved_payload["work_email"], "payroll.employee@example.com")
                self.assertEqual(saved_payload["linked_user_email"], "payroll.employee@example.com")
                self.assertEqual(saved_payload["user_account_linked"], "Linked")
                return [
                    self.master_record_row(
                        record_id=21,
                        master_type="employee",
                        record_code=params["record_code"],
                        display_name=params["display_name"],
                        payload=saved_payload,
                    )
                ]
            return None

        db = FakeDb(handler)
        response = self.make_client(db=db).post(
            "/api/payroll/employee-management/employees",
            json={
                "entity_id": 42,
                "save_mode": "completed",
                "employee_code": "emp-21",
                "first_name": "Payroll",
                "last_name": "Employee",
                "display_name": "Payroll Employee",
                "date_of_joining": "2024-04-01",
                "employment_type": "Full Time",
                "employee_category": "Permanent Employee",
                "employee_status": "active",
                "work_email": "Payroll.Employee@Example.com",
                "user_account_linked": "Linked",
            },
        )

        self.assertEqual(response.status_code, 200)
        payload = response.json()
        self.assertEqual(payload["message"], "Employee saved successfully.")
        self.assertEqual(payload["data"]["record_code"], "EMP-21")
        self.assertEqual(payload["data"]["payload"]["work_email"], "payroll.employee@example.com")
        self.assertEqual(db.commits, 1)

    def test_employee_management_employee_rejects_duplicate_email_natively(self):
        def handler(sql, params):
            if "lower(payload->>'work_email') = lower(:email)" in sql:
                return [{"id": 99}]
            if "lower(payload->>'email')" in sql:
                return [self.payroll_user_row()]
            if "SELECT 1 FROM companies" in sql:
                return [{"exists": 1}]
            return None

        response = self.make_client(db=FakeDb(handler)).post(
            "/api/payroll/employee-management/employees",
            json={
                "entity_id": 42,
                "save_mode": "completed",
                "employee_code": "EMP-22",
                "first_name": "Duplicate",
                "last_name": "Employee",
                "display_name": "Duplicate Employee",
                "date_of_joining": "2024-04-01",
                "employment_type": "Full Time",
                "employee_category": "Permanent Employee",
                "employee_status": "active",
                "work_email": "payroll.employee@example.com",
            },
        )

        self.assertEqual(response.status_code, 422)
        detail = response.json()["detail"]
        self.assertEqual(detail["message"], "Please fix the validation errors.")
        self.assertEqual(detail["errors"]["work_email"], "Employee email already exists.")

    def test_employee_management_asset_master_status_runs_natively(self):
        def handler(sql, params):
            if "lower(payload->>'email')" in sql:
                return [self.payroll_user_row()]
            if "SELECT * FROM payroll_master_records" in sql:
                self.assertEqual(params["record_id"], 410)
                self.assertEqual(params["entity_id"], 42)
                self.assertEqual(params["master_type"], "employee_asset_master")
                return [
                    self.master_record_row(
                        record_id=410,
                        master_type="employee_asset_master",
                        record_code="LAP",
                        display_name="Laptop",
                    )
                ]
            if "UPDATE payroll_master_records SET is_active" in sql:
                self.assertFalse(params["is_active"])
                self.assertEqual(params["master_type"], "employee_asset_master")
                return [
                    self.master_record_row(
                        record_id=410,
                        master_type="employee_asset_master",
                        record_code="LAP",
                        display_name="Laptop",
                        is_active=False,
                    )
                ]
            return None

        db = FakeDb(handler)
        response = self.make_client(db=db).patch(
            "/api/payroll/employee-management/asset-master/410/status",
            json={"entity_id": 42, "is_active": False},
        )

        self.assertEqual(response.status_code, 200)
        self.assertEqual(response.json()["message"], "Asset Master deactivated successfully.")
        self.assertFalse(response.json()["data"]["is_active"])
        self.assertEqual(db.commits, 1)

    def test_employee_management_document_master_delete_runs_natively(self):
        def handler(sql, params):
            if "lower(payload->>'email')" in sql:
                return [self.payroll_user_row()]
            if "SELECT * FROM payroll_master_records" in sql:
                self.assertEqual(params["record_id"], 411)
                self.assertEqual(params["entity_id"], 42)
                self.assertEqual(params["master_type"], "employee_document_master")
                return [
                    self.master_record_row(
                        record_id=411,
                        master_type="employee_document_master",
                        record_code="PAN",
                        display_name="PAN",
                    )
                ]
            if "UPDATE payroll_master_records SET deleted_at = NOW()" in sql:
                self.assertEqual(params["master_type"], "employee_document_master")
                return [
                    self.master_record_row(
                        record_id=411,
                        master_type="employee_document_master",
                        record_code="PAN",
                        display_name="PAN",
                        is_active=False,
                    )
                ]
            return None

        db = FakeDb(handler)
        response = self.make_client(db=db).delete("/api/payroll/employee-management/document-master/411?entity_id=42")

        self.assertEqual(response.status_code, 200)
        self.assertEqual(response.json()["message"], "Document Master deleted successfully.")
        self.assertEqual(db.commits, 1)

    def test_leave_management_weekly_off_list_seeds_defaults_natively(self):
        inserted_codes = []

        def handler(sql, params):
            if "lower(payload->>'email')" in sql:
                return [self.payroll_user_row()]
            if "SELECT 1 FROM companies" in sql:
                return [{"exists": 1}]
            if "lower(record_code) = lower(:record_code)" in sql:
                self.assertEqual(params["master_type"], "weekly_off_rule")
                inserted_codes.append(params["record_code"])
                return []
            if "INSERT INTO payroll_master_records" in sql and "RETURNING" not in sql:
                payload = json.loads(params["payload"])
                self.assertEqual(params["entity_id"], 42)
                self.assertEqual(params["master_type"], "weekly_off_rule")
                self.assertEqual(params["setup_status"], "completed")
                self.assertEqual(payload["rule_code"], params["record_code"])
                return []
            if "FROM payroll_master_records" in sql and "ORDER BY is_active DESC" in sql:
                self.assertEqual(params, {"entity_id": 42, "master_type": "weekly_off_rule"})
                return [
                    self.master_record_row(
                        record_id=510,
                        master_type="weekly_off_rule",
                        record_code="SAT_SUN",
                        display_name="Saturday & Sunday",
                        payload={
                            "rule_name": "Saturday & Sunday",
                            "rule_code": "SAT_SUN",
                            "description": "Weekly off on Saturday and Sunday.",
                        },
                    )
                ]
            return None

        db = FakeDb(handler)
        response = self.make_client(db=db).get("/api/payroll/leave-management/weekly-off-rules?entity_id=42")

        self.assertEqual(response.status_code, 200)
        self.assertEqual(
            inserted_codes,
            ["SAT_SUN", "SUN_ONLY", "FRI_SAT", "ROTATIONAL", "ALT_SAT", "NO_FIXED"],
        )
        self.assertEqual(response.json()["data"][0]["master_type"], "weekly_off_rule")
        self.assertEqual(db.commits, 1)

    def test_leave_management_general_settings_singleton_updates_natively(self):
        def handler(sql, params):
            if "lower(payload->>'email')" in sql:
                return [self.payroll_user_row()]
            if "SELECT 1 FROM companies" in sql:
                return [{"exists": 1}]
            if "ORDER BY id DESC" in sql and "master_type = :master_type" in sql:
                self.assertEqual(params, {"entity_id": 42, "master_type": "leave_general_settings"})
                return [
                    self.master_record_row(
                        record_id=520,
                        master_type="leave_general_settings",
                        record_code="DEFAULT",
                        display_name="Default Leave Settings",
                        payload={"settings_name": "Default Leave Settings"},
                    )
                ]
            if "UPDATE payroll_master_records" in sql and "RETURNING" in sql:
                saved_payload = json.loads(params["payload"])
                self.assertEqual(params["record_id"], 520)
                self.assertEqual(params["master_type"], "leave_general_settings")
                self.assertEqual(params["record_code"], "DEFAULT")
                self.assertEqual(params["display_name"], "Default Leave Settings")
                self.assertEqual(saved_payload["settings_name"], "Default Leave Settings")
                self.assertTrue(saved_payload["allow_half_day_leave"])
                return [
                    self.master_record_row(
                        record_id=520,
                        master_type="leave_general_settings",
                        record_code=params["record_code"],
                        display_name=params["display_name"],
                        payload=saved_payload,
                    )
                ]
            return None

        db = FakeDb(handler)
        response = self.make_client(db=db).post(
            "/api/payroll/leave-management/general-settings",
            json={
                "entity_id": 42,
                "save_mode": "completed",
                "settings_name": "Default Leave Settings",
                "allow_half_day_leave": True,
                "require_manager_approval": True,
            },
        )

        self.assertEqual(response.status_code, 200)
        self.assertEqual(response.json()["message"], "Leave General Settings saved successfully.")
        self.assertEqual(response.json()["data"]["record_code"], "DEFAULT")
        self.assertEqual(db.commits, 1)

    def test_leave_management_leave_type_rejects_negative_quota_natively(self):
        def handler(sql, params):
            if "lower(payload->>'email')" in sql:
                return [self.payroll_user_row()]
            if "SELECT 1 FROM companies" in sql:
                return [{"exists": 1}]
            return None

        response = self.make_client(db=FakeDb(handler)).post(
            "/api/payroll/leave-management/leave-types",
            json={
                "entity_id": 42,
                "save_mode": "completed",
                "leave_type_name": "Casual Leave",
                "leave_type_code": "CL",
                "paid_unpaid": "Paid",
                "annual_quota": -1,
            },
        )

        self.assertEqual(response.status_code, 422)
        detail = response.json()["detail"]
        self.assertEqual(detail["message"], "Please fix the validation errors.")
        self.assertEqual(detail["errors"]["annual_quota"], "Enter a valid non-negative number.")

    def test_leave_management_holiday_status_runs_natively(self):
        def handler(sql, params):
            if "lower(payload->>'email')" in sql:
                return [self.payroll_user_row()]
            if "SELECT * FROM payroll_master_records" in sql:
                self.assertEqual(params["record_id"], 530)
                self.assertEqual(params["entity_id"], 42)
                self.assertEqual(params["master_type"], "holiday")
                return [
                    self.master_record_row(
                        record_id=530,
                        master_type="holiday",
                        record_code="HOL",
                        display_name="Holiday",
                    )
                ]
            if "UPDATE payroll_master_records SET is_active" in sql:
                self.assertFalse(params["is_active"])
                self.assertEqual(params["master_type"], "holiday")
                return [
                    self.master_record_row(
                        record_id=530,
                        master_type="holiday",
                        record_code="HOL",
                        display_name="Holiday",
                        is_active=False,
                    )
                ]
            return None

        db = FakeDb(handler)
        response = self.make_client(db=db).patch(
            "/api/payroll/leave-management/holiday-settings/530/status",
            json={"entity_id": 42, "is_active": False},
        )

        self.assertEqual(response.status_code, 200)
        self.assertEqual(response.json()["message"], "Holiday deactivated successfully.")
        self.assertFalse(response.json()["data"]["is_active"])
        self.assertEqual(db.commits, 1)

    def test_leave_management_state_delete_runs_natively(self):
        def handler(sql, params):
            if "lower(payload->>'email')" in sql:
                return [self.payroll_user_row()]
            if "SELECT * FROM payroll_master_records" in sql:
                self.assertEqual(params["record_id"], 540)
                self.assertEqual(params["entity_id"], 42)
                self.assertEqual(params["master_type"], "state_master")
                return [
                    self.master_record_row(
                        record_id=540,
                        master_type="state_master",
                        record_code="KA",
                        display_name="Karnataka",
                    )
                ]
            if "UPDATE payroll_master_records SET deleted_at = NOW()" in sql:
                self.assertEqual(params["master_type"], "state_master")
                return [
                    self.master_record_row(
                        record_id=540,
                        master_type="state_master",
                        record_code="KA",
                        display_name="Karnataka",
                        is_active=False,
                    )
                ]
            return None

        db = FakeDb(handler)
        response = self.make_client(db=db).delete("/api/payroll/leave-management/states/540?entity_id=42")

        self.assertEqual(response.status_code, 200)
        self.assertEqual(response.json()["message"], "State deleted successfully.")
        self.assertEqual(db.commits, 1)

    def test_attendance_management_devices_list_runs_natively(self):
        def handler(sql, params):
            if "lower(payload->>'email')" in sql:
                return [self.payroll_user_row()]
            if "SELECT 1 FROM companies" in sql:
                return [{"exists": 1}]
            if "FROM payroll_master_records" in sql and "ORDER BY is_active DESC" in sql:
                self.assertEqual(params, {"entity_id": 42, "master_type": "attendance_device"})
                return [
                    self.master_record_row(
                        record_id=610,
                        master_type="attendance_device",
                        record_code="BIO-1",
                        display_name="Biometric 1",
                        payload={
                            "device_name": "Biometric 1",
                            "device_code": "BIO-1",
                            "device_type": "Biometric",
                            "status": "active",
                        },
                    )
                ]
            return None

        response = self.make_client(db=FakeDb(handler)).get("/api/payroll/attendance-management/devices?entity_id=42")

        self.assertEqual(response.status_code, 200)
        self.assertTrue(response.json()["success"])
        self.assertEqual(response.json()["data"][0]["master_type"], "attendance_device")

    def test_attendance_management_general_settings_singleton_updates_natively(self):
        def handler(sql, params):
            if "lower(payload->>'email')" in sql:
                return [self.payroll_user_row()]
            if "SELECT 1 FROM companies" in sql:
                return [{"exists": 1}]
            if "ORDER BY id DESC" in sql and "master_type = :master_type" in sql:
                self.assertEqual(params, {"entity_id": 42, "master_type": "attendance_general_settings"})
                return [
                    self.master_record_row(
                        record_id=620,
                        master_type="attendance_general_settings",
                        record_code="DEFAULT",
                        display_name="Default Attendance Settings",
                        payload={"settings_name": "Default Attendance Settings"},
                    )
                ]
            if "UPDATE payroll_master_records" in sql and "RETURNING" in sql:
                saved_payload = json.loads(params["payload"])
                self.assertEqual(params["record_id"], 620)
                self.assertEqual(params["master_type"], "attendance_general_settings")
                self.assertEqual(params["record_code"], "DEFAULT")
                self.assertEqual(params["display_name"], "Default Attendance Settings")
                self.assertEqual(saved_payload["settings_name"], "Default Attendance Settings")
                self.assertEqual(saved_payload["grace_period"], 10)
                return [
                    self.master_record_row(
                        record_id=620,
                        master_type="attendance_general_settings",
                        record_code=params["record_code"],
                        display_name=params["display_name"],
                        payload=saved_payload,
                    )
                ]
            return None

        db = FakeDb(handler)
        response = self.make_client(db=db).post(
            "/api/payroll/attendance-management/general-settings",
            json={
                "entity_id": 42,
                "save_mode": "completed",
                "settings_name": "Default Attendance Settings",
                "full_day_minimum_hours": 8,
                "half_day_minimum_hours": 4,
                "grace_period": 10,
            },
        )

        self.assertEqual(response.status_code, 200)
        self.assertEqual(response.json()["message"], "Attendance General Settings saved successfully.")
        self.assertEqual(response.json()["data"]["record_code"], "DEFAULT")
        self.assertEqual(db.commits, 1)

    def test_attendance_management_shift_save_normalizes_times_natively(self):
        def handler(sql, params):
            if "lower(payload->>'email')" in sql:
                return [self.payroll_user_row()]
            if "SELECT 1 FROM companies" in sql:
                return [{"exists": 1}]
            if "lower(record_code) = lower(:record_code)" in sql:
                self.assertEqual(params["master_type"], "attendance_shift")
                self.assertEqual(params["record_code"], "GEN")
                return []
            if "INSERT INTO payroll_master_records" in sql and "RETURNING" in sql:
                saved_payload = json.loads(params["payload"])
                self.assertEqual(params["entity_id"], 42)
                self.assertEqual(params["master_type"], "attendance_shift")
                self.assertEqual(params["record_code"], "GEN")
                self.assertEqual(params["display_name"], "General Shift")
                self.assertEqual(params["setup_status"], "completed")
                self.assertEqual(saved_payload["start_time"], "09:30")
                self.assertEqual(saved_payload["end_time"], "18:30")
                return [
                    self.master_record_row(
                        record_id=630,
                        master_type="attendance_shift",
                        record_code=params["record_code"],
                        display_name=params["display_name"],
                        payload=saved_payload,
                    )
                ]
            return None

        db = FakeDb(handler)
        response = self.make_client(db=db).post(
            "/api/payroll/attendance-management/shifts",
            json={
                "entity_id": 42,
                "save_mode": "completed",
                "shift_name": "General Shift",
                "shift_code": "gen",
                "start_time": "9:30 AM",
                "end_time": "6:30 PM",
                "minimum_working_hours": 8,
                "half_day_hours": 4,
            },
        )

        self.assertEqual(response.status_code, 200)
        self.assertEqual(response.json()["message"], "Shift saved successfully.")
        self.assertEqual(response.json()["data"]["payload"]["start_time"], "09:30")
        self.assertEqual(db.commits, 1)

    def test_attendance_management_shift_rejects_reverse_day_time_natively(self):
        def handler(sql, params):
            if "lower(payload->>'email')" in sql:
                return [self.payroll_user_row()]
            if "SELECT 1 FROM companies" in sql:
                return [{"exists": 1}]
            return None

        response = self.make_client(db=FakeDb(handler)).post(
            "/api/payroll/attendance-management/shifts",
            json={
                "entity_id": 42,
                "save_mode": "completed",
                "shift_name": "Invalid Shift",
                "shift_code": "INV",
                "start_time": "18:00",
                "end_time": "09:00",
            },
        )

        self.assertEqual(response.status_code, 422)
        detail = response.json()["detail"]
        self.assertEqual(detail["message"], "Please fix the validation errors.")
        self.assertEqual(detail["errors"]["end_time"], "End time must be after start time unless Night Shift is enabled.")

    def test_attendance_management_employee_shift_mapping_rejects_overlap_natively(self):
        def handler(sql, params):
            if "lower(payload->>'email')" in sql:
                return [self.payroll_user_row()]
            if "SELECT 1 FROM companies" in sql:
                return [{"exists": 1}]
            if "master_type = 'employee_shift_mapping'" in sql and "is_active = TRUE" in sql:
                self.assertEqual(params, {"entity_id": 42, "record_id": None})
                return [
                    {
                        "id": 640,
                        "payload": {
                            "employee_name": "Payroll Employee",
                            "shift": "General Shift",
                            "effective_from": "2024-04-01",
                            "effective_to": "2024-04-30",
                        },
                    }
                ]
            return None

        response = self.make_client(db=FakeDb(handler)).post(
            "/api/payroll/attendance-management/employee-shift-mappings",
            json={
                "entity_id": 42,
                "save_mode": "completed",
                "mapping_code": "MAP-2",
                "employee_name": "Payroll Employee",
                "shift": "Night Shift",
                "effective_from": "2024-04-15",
                "effective_to": "2024-05-15",
            },
        )

        self.assertEqual(response.status_code, 422)
        detail = response.json()["detail"]
        self.assertEqual(detail["message"], "Please fix the validation errors.")
        self.assertEqual(
            detail["errors"]["effective_from"],
            "An active shift mapping already exists for this employee in the selected date range.",
        )

    def test_attendance_management_geofence_status_runs_natively(self):
        def handler(sql, params):
            if "lower(payload->>'email')" in sql:
                return [self.payroll_user_row()]
            if "SELECT * FROM payroll_master_records" in sql:
                self.assertEqual(params["record_id"], 650)
                self.assertEqual(params["entity_id"], 42)
                self.assertEqual(params["master_type"], "geofence_setting")
                return [
                    self.master_record_row(
                        record_id=650,
                        master_type="geofence_setting",
                        record_code="HQ",
                        display_name="Head Office",
                    )
                ]
            if "UPDATE payroll_master_records SET is_active" in sql:
                self.assertFalse(params["is_active"])
                self.assertEqual(params["master_type"], "geofence_setting")
                return [
                    self.master_record_row(
                        record_id=650,
                        master_type="geofence_setting",
                        record_code="HQ",
                        display_name="Head Office",
                        is_active=False,
                    )
                ]
            return None

        db = FakeDb(handler)
        response = self.make_client(db=db).patch(
            "/api/payroll/attendance-management/geofence-settings/650/status",
            json={"entity_id": 42, "is_active": False},
        )

        self.assertEqual(response.status_code, 200)
        self.assertEqual(response.json()["message"], "Geofence Setting deactivated successfully.")
        self.assertFalse(response.json()["data"]["is_active"])
        self.assertEqual(db.commits, 1)

    def test_attendance_management_color_setting_delete_runs_natively(self):
        def handler(sql, params):
            if "lower(payload->>'email')" in sql:
                return [self.payroll_user_row()]
            if "SELECT * FROM payroll_master_records" in sql:
                self.assertEqual(params["record_id"], 660)
                self.assertEqual(params["entity_id"], 42)
                self.assertEqual(params["master_type"], "attendance_color_setting")
                return [
                    self.master_record_row(
                        record_id=660,
                        master_type="attendance_color_setting",
                        record_code="PRESENT",
                        display_name="Present",
                    )
                ]
            if "UPDATE payroll_master_records SET deleted_at = NOW()" in sql:
                self.assertEqual(params["master_type"], "attendance_color_setting")
                return [
                    self.master_record_row(
                        record_id=660,
                        master_type="attendance_color_setting",
                        record_code="PRESENT",
                        display_name="Present",
                        is_active=False,
                    )
                ]
            return None

        db = FakeDb(handler)
        response = self.make_client(db=db).delete("/api/payroll/attendance-management/attendance-color-settings/660?entity_id=42")

        self.assertEqual(response.status_code, 200)
        self.assertEqual(response.json()["message"], "Attendance Color Setting deleted successfully.")
        self.assertEqual(db.commits, 1)

    def test_attendance_operation_list_runs_natively_with_summary(self):
        def handler(sql, params):
            if "lower(payload->>'email')" in sql:
                return [self.payroll_user_row()]
            if "SELECT 1 FROM companies" in sql:
                self.assertEqual(params, {"entity_id": 42})
                return [{"exists": 1}]
            if "FROM payroll_attendance_records" in sql and "ORDER BY updated_at DESC" in sql:
                self.assertEqual(params, {"entity_id": 42, "month": "2026-01"})
                self.assertIn("left( COALESCE(", sql)
                return [
                    self.attendance_operation_row(record_id=800, status="present"),
                    self.attendance_operation_row(
                        record_id=801,
                        employee_id=22,
                        employee_code="EMP-22",
                        employee_name="Second Employee",
                        status="absent",
                    ),
                ]
            if "COUNT(*)::integer AS count" in sql:
                self.assertEqual(params, {"entity_id": 42})
                return [{"count": 2}]
            return None

        response = self.make_client(db=FakeDb(handler)).get("/api/payroll/attendance?entity_id=42&month=2026-01")

        self.assertEqual(response.status_code, 200)
        payload = response.json()
        self.assertTrue(payload["success"])
        self.assertEqual([row["id"] for row in payload["data"]], [800, 801])
        self.assertEqual(payload["summary"]["present_today"], 1)
        self.assertEqual(payload["summary"]["absent_today"], 1)
        self.assertEqual(payload["summary"]["attendance_percentage"], 50)

    def test_attendance_daily_detail_runs_natively(self):
        def handler(sql, params):
            if "lower(payload->>'email')" in sql:
                return [self.payroll_user_row()]
            if "FROM payroll_attendance_records" in sql and "WHERE id = :record_id" in sql:
                self.assertEqual(params, {"record_id": 700, "entity_id": 42})
                return [self.attendance_operation_row(record_id=700, status="present")]
            return None

        response = self.make_client(db=FakeDb(handler)).get("/api/payroll/attendance/daily/700?entity_id=42")

        self.assertEqual(response.status_code, 200)
        payload = response.json()
        self.assertTrue(payload["success"])
        self.assertEqual(payload["data"]["id"], 700)
        self.assertEqual(payload["data"]["attendance_date"], "2026-01-05")

    def test_attendance_import_batch_list_runs_natively(self):
        def handler(sql, params):
            if "lower(payload->>'email')" in sql:
                return [self.payroll_user_row()]
            if "SELECT 1 FROM companies" in sql:
                self.assertEqual(params, {"entity_id": 42})
                return [{"exists": 1}]
            if "FROM payroll_attendance_import_batches" in sql:
                self.assertEqual(params, {"entity_id": 42, "month": "2026-01", "status_value": "draft"})
                self.assertIn("payroll_month = :month", sql)
                self.assertIn("status = :status_value", sql)
                return [self.attendance_import_batch_row()]
            return None

        response = self.make_client(db=FakeDb(handler)).get(
            "/api/payroll/attendance/bulk-import?entity_id=42&month=2026-01&status=draft"
        )

        self.assertEqual(response.status_code, 200)
        payload = response.json()
        self.assertTrue(payload["success"])
        self.assertEqual(payload["data"][0]["id"], 910)
        self.assertEqual(payload["data"][0]["payload"]["file_name"], "attendance.csv")

    def test_attendance_import_batch_create_runs_natively(self):
        def handler(sql, params):
            if "lower(payload->>'email')" in sql:
                return [self.payroll_user_row()]
            if "SELECT 1 FROM companies" in sql:
                self.assertEqual(params, {"entity_id": 42})
                return [{"exists": 1}]
            if "INSERT INTO payroll_attendance_import_batches" in sql:
                saved_payload = json.loads(params["payload"])
                self.assertEqual(params["entity_id"], 42)
                self.assertEqual(params["batch_name"], "January Attendance")
                self.assertEqual(params["payroll_month"], "2026-01")
                self.assertEqual(params["upload_file_name"], "attendance.csv")
                self.assertEqual(params["total_rows"], 3)
                self.assertEqual(params["valid_rows"], 2)
                self.assertEqual(params["error_rows"], 1)
                self.assertEqual(params["status"], "draft")
                self.assertEqual(params["user_id"], 7)
                self.assertNotIn("entity_id", saved_payload)
                self.assertEqual(saved_payload["status"], "draft")
                return [
                    self.attendance_import_batch_row(
                        batch_name=params["batch_name"],
                        payroll_month=params["payroll_month"],
                        upload_file_name=params["upload_file_name"],
                        total_rows=params["total_rows"],
                        valid_rows=params["valid_rows"],
                        error_rows=params["error_rows"],
                        status=params["status"],
                        payload=saved_payload,
                    )
                ]
            return None

        db = FakeDb(handler)
        response = self.make_client(db=db).post(
            "/api/payroll/attendance/bulk-import",
            json={
                "entity_id": 42,
                "batch_name": "January Attendance",
                "payroll_month": "2026-01",
                "upload_file_name": "attendance.csv",
                "total_rows": 3,
                "valid_rows": 2,
                "error_rows": 1,
                "status": "draft",
            },
        )

        self.assertEqual(response.status_code, 200)
        payload = response.json()
        self.assertTrue(payload["success"])
        self.assertEqual(payload["message"], "Attendance import batch saved successfully.")
        self.assertEqual(payload["data"]["batch_name"], "January Attendance")
        self.assertEqual(db.commits, 1)

    def test_attendance_import_batch_update_runs_natively(self):
        def handler(sql, params):
            if "lower(payload->>'email')" in sql:
                return [self.payroll_user_row()]
            if "UPDATE payroll_attendance_import_batches" in sql and "payload = CAST(:payload AS jsonb)" in sql:
                saved_payload = json.loads(params["payload"])
                self.assertEqual(params["record_id"], 910)
                self.assertEqual(params["entity_id"], 42)
                self.assertEqual(params["batch_name"], "January Attendance Updated")
                self.assertEqual(params["payroll_month"], "2026-01")
                self.assertEqual(params["status"], "validated")
                self.assertEqual(saved_payload["status"], "validated")
                return [
                    self.attendance_import_batch_row(
                        batch_name=params["batch_name"],
                        status=params["status"],
                        payload=saved_payload,
                    )
                ]
            return None

        db = FakeDb(handler)
        response = self.make_client(db=db).put(
            "/api/payroll/attendance/bulk-import/910",
            json={
                "entity_id": 42,
                "batch_name": "January Attendance Updated",
                "payroll_month": "2026-01",
                "upload_file_name": "attendance.csv",
                "total_rows": 3,
                "valid_rows": 3,
                "error_rows": 0,
                "status": "validated",
            },
        )

        self.assertEqual(response.status_code, 200)
        payload = response.json()
        self.assertEqual(payload["message"], "Attendance import batch updated successfully.")
        self.assertEqual(payload["data"]["status"], "validated")
        self.assertEqual(db.commits, 1)

    def test_attendance_import_batch_status_runs_natively(self):
        def handler(sql, params):
            if "lower(payload->>'email')" in sql:
                return [self.payroll_user_row()]
            if "UPDATE payroll_attendance_import_batches" in sql and "COALESCE(payload" in sql:
                self.assertEqual(params["record_id"], 910)
                self.assertEqual(params["entity_id"], 42)
                self.assertEqual(params["status"], "imported")
                self.assertEqual(json.loads(params["status_payload"]), {"status": "imported"})
                return [
                    self.attendance_import_batch_row(
                        status="imported",
                        payload={"file_name": "attendance.csv", "status": "imported"},
                    )
                ]
            return None

        db = FakeDb(handler)
        response = self.make_client(db=db).patch(
            "/api/payroll/attendance/bulk-import/910/status",
            json={"entity_id": 42, "status": "imported", "remarks": "Confirmed"},
        )

        self.assertEqual(response.status_code, 200)
        payload = response.json()
        self.assertEqual(payload["message"], "Attendance import status updated successfully.")
        self.assertEqual(payload["data"]["status"], "imported")
        self.assertEqual(payload["data"]["payload"]["status"], "imported")
        self.assertEqual(db.commits, 1)

    def test_attendance_import_batch_create_validates_required_fields_natively(self):
        def handler(sql, params):
            if "lower(payload->>'email')" in sql:
                return [self.payroll_user_row()]
            if "SELECT 1 FROM companies" in sql:
                return [{"exists": 1}]
            return None

        response = self.make_client(db=FakeDb(handler)).post(
            "/api/payroll/attendance/bulk-import",
            json={"entity_id": 42, "payroll_month": "bad"},
        )

        self.assertEqual(response.status_code, 422)
        detail = response.json()["detail"]
        self.assertEqual(detail["message"], "Please fix the validation errors.")
        self.assertEqual(detail["errors"]["batch_name"], "Batch name is required.")
        self.assertEqual(detail["errors"]["payroll_month"], "Payroll month must be in YYYY-MM format.")

    def test_attendance_import_batch_write_requires_payroll_admin(self):
        def handler(sql, params):
            if "lower(payload->>'email')" in sql:
                return [self.payroll_user_row(role="Payroll User")]
            return None

        db = FakeDb(handler)
        response = self.make_client(db=db).post(
            "/api/payroll/attendance/bulk-import",
            json={"entity_id": 42, "batch_name": "January Attendance", "payroll_month": "2026-01"},
        )

        self.assertEqual(response.status_code, 403)
        self.assertEqual(response.json(), {"detail": "You do not have permission to access this payroll resource."})
        self.assertEqual(db.commits, 0)

    def test_attendance_operation_user_scope_filters_to_mapped_employee(self):
        payroll_user = self.payroll_user_row(role="Payroll User")
        payroll_user["payload"].update(
            {
                "linked_employee_id": 21,
                "employee_code": "EMP-21",
                "employee_name": "Payroll Employee",
            }
        )

        def handler(sql, params):
            if "lower(payload->>'email')" in sql:
                return [payroll_user]
            if "WHERE id = :employee_id" in sql:
                self.assertEqual(params, {"employee_id": 21, "entity_id": 42})
                return [self.employee_record_row()]
            if "SELECT 1 FROM companies" in sql:
                self.assertEqual(params, {"entity_id": 42})
                return [{"exists": 1}]
            if "FROM payroll_attendance_records" in sql and "ORDER BY updated_at DESC" in sql:
                self.assertEqual(params, {"entity_id": 42})
                return [
                    self.attendance_operation_row(record_id=810, employee_id=21, status="present"),
                    self.attendance_operation_row(
                        record_id=811,
                        employee_id=22,
                        employee_code="EMP-22",
                        employee_name="Second Employee",
                        status="present",
                    ),
                ]
            if "COUNT(*)::integer AS count" in sql:
                return [{"count": 2}]
            return None

        response = self.make_client(db=FakeDb(handler)).get("/api/payroll/attendance?entity_id=42")

        self.assertEqual(response.status_code, 200)
        payload = response.json()
        self.assertEqual([row["id"] for row in payload["data"]], [810])
        self.assertEqual(payload["data"][0]["employee_id"], 21)
        self.assertEqual(payload["summary"]["present_today"], 1)

    def test_attendance_reprocess_list_uses_approval_table_natively(self):
        def handler(sql, params):
            if "lower(payload->>'email')" in sql:
                return [self.payroll_user_row()]
            if "SELECT 1 FROM companies" in sql:
                self.assertEqual(params, {"entity_id": 42})
                return [{"exists": 1}]
            if "FROM payroll_approval_requests" in sql:
                self.assertEqual(params, {"entity_id": 42, "status_value": "draft"})
                self.assertIn("lower(status) = :status_value", sql)
                return [self.attendance_approval_request_row()]
            return None

        response = self.make_client(db=FakeDb(handler)).get("/api/payroll/attendance/reprocess?entity_id=42&status=draft")

        self.assertEqual(response.status_code, 200)
        payload = response.json()
        self.assertTrue(payload["success"])
        self.assertEqual(payload["data"][0]["id"], 920)
        self.assertNotIn("summary", payload)

    def test_attendance_reprocess_create_runs_natively(self):
        def handler(sql, params):
            if "lower(payload->>'email')" in sql:
                return [self.payroll_user_row()]
            if "SELECT 1 FROM companies" in sql:
                self.assertEqual(params, {"entity_id": 42})
                return [{"exists": 1}]
            if "INSERT INTO payroll_approval_requests" in sql:
                saved_payload = json.loads(params["payload"])
                self.assertEqual(params["entity_id"], 42)
                self.assertIsNone(params["employee_id"])
                self.assertEqual(params["operation_key"], "REPROC-001")
                self.assertIsNone(params["payroll_month"])
                self.assertEqual(params["operation_date"], "2026-01-01")
                self.assertIsNone(params["amount"])
                self.assertEqual(params["status"], "draft")
                self.assertNotIn("entity_id", saved_payload)
                self.assertEqual(saved_payload["status"], "draft")
                return [
                    self.attendance_approval_request_row(
                        id=921,
                        operation_key=params["operation_key"],
                        operation_date=params["operation_date"],
                        status=params["status"],
                        payload=saved_payload,
                    )
                ]
            return None

        db = FakeDb(handler)
        response = self.make_client(db=db).post(
            "/api/payroll/attendance/reprocess",
            json={
                "entity_id": 42,
                "reprocess_code": "reproc-001",
                "from_date": "2026-01-01",
                "to_date": "2026-01-31",
                "old_status": "draft",
                "new_status": "processed",
                "status": "draft",
            },
        )

        self.assertEqual(response.status_code, 200)
        payload = response.json()
        self.assertEqual(payload["message"], "Attendance Re-process saved successfully.")
        self.assertEqual(payload["data"]["operation_key"], "REPROC-001")
        self.assertEqual(db.commits, 1)

    def test_attendance_reprocess_create_validates_status_and_dates(self):
        def handler(sql, params):
            if "lower(payload->>'email')" in sql:
                return [self.payroll_user_row()]
            if "SELECT 1 FROM companies" in sql:
                return [{"exists": 1}]
            return None

        response = self.make_client(db=FakeDb(handler)).post(
            "/api/payroll/attendance/reprocess",
            json={"entity_id": 42, "from_date": "2026-01-31", "to_date": "2026-01-01", "status": "bad"},
        )

        self.assertEqual(response.status_code, 422)
        detail = response.json()["detail"]
        self.assertEqual(detail["message"], "Please fix the validation errors.")
        self.assertEqual(detail["errors"]["status"], "Select a valid status.")
        self.assertEqual(detail["errors"]["to_date"], "End date cannot be before start date.")

    def test_attendance_reprocess_status_runs_natively(self):
        def handler(sql, params):
            if "lower(payload->>'email')" in sql:
                return [self.payroll_user_row()]
            if "SELECT * FROM payroll_approval_requests" in sql:
                self.assertEqual(params, {"record_id": 920, "entity_id": 42})
                return [self.attendance_approval_request_row()]
            if "UPDATE payroll_approval_requests" in sql and "SET status = :status" in sql:
                saved_payload = json.loads(params["payload"])
                self.assertEqual(params["status"], "processed")
                self.assertEqual(saved_payload["status"], "processed")
                self.assertEqual(saved_payload["approver_remarks"], "Recalculated")
                return [self.attendance_approval_request_row(status="processed", payload=saved_payload)]
            return None

        db = FakeDb(handler)
        response = self.make_client(db=db).patch(
            "/api/payroll/attendance/reprocess/920/status",
            json={"entity_id": 42, "status": "processed", "remarks": "Recalculated"},
        )

        self.assertEqual(response.status_code, 200)
        payload = response.json()
        self.assertEqual(payload["message"], "Attendance Re-process status updated successfully.")
        self.assertEqual(payload["data"]["status"], "processed")
        self.assertEqual(db.commits, 1)

    def test_advanced_shift_update_runs_natively(self):
        def handler(sql, params):
            if "lower(payload->>'email')" in sql:
                return [self.payroll_user_row()]
            if "SELECT 1 FROM companies" in sql:
                return [{"exists": 1}]
            if "SELECT * FROM payroll_approval_requests" in sql:
                self.assertEqual(params, {"record_id": 930, "entity_id": 42})
                return [
                    self.attendance_approval_request_row(
                        id=930,
                        status="pending",
                        payload={
                            "employee_name": "Payroll Employee",
                            "request_type": "shift_change",
                            "effective_from": "2026-01-10",
                            "status": "pending",
                        },
                    )
                ]
            if "UPDATE payroll_approval_requests" in sql and "employee_id = :employee_id" in sql:
                saved_payload = json.loads(params["payload"])
                self.assertEqual(params["record_id"], 930)
                self.assertEqual(params["employee_id"], 21)
                self.assertEqual(params["employee_code"], "EMP-21")
                self.assertEqual(params["employee_name"], "Payroll Employee")
                self.assertEqual(params["operation_key"], "SHIFT-1")
                self.assertIsNone(params["operation_date"])
                self.assertEqual(params["status"], "approved")
                self.assertEqual(saved_payload["status"], "approved")
                return [
                    self.attendance_approval_request_row(
                        id=930,
                        employee_id=params["employee_id"],
                        employee_code=params["employee_code"],
                        employee_name=params["employee_name"],
                        operation_key=params["operation_key"],
                        status=params["status"],
                        payload=saved_payload,
                    )
                ]
            return None

        db = FakeDb(handler)
        response = self.make_client(db=db).put(
            "/api/payroll/attendance/advanced-shifts/930",
            json={
                "entity_id": 42,
                "employee_id": 21,
                "employee_code": "emp-21",
                "employee_name": "Payroll Employee",
                "shift_request_code": "shift-1",
                "request_type": "shift_change",
                "current_shift": "General",
                "requested_shift": "Night",
                "effective_from": "2026-01-10",
                "status": "approved",
            },
        )

        self.assertEqual(response.status_code, 200)
        payload = response.json()
        self.assertEqual(payload["message"], "Advanced Shift Management updated successfully.")
        self.assertEqual(payload["data"]["employee_code"], "EMP-21")
        self.assertEqual(db.commits, 1)

    def test_advanced_shift_create_requires_employee_natively(self):
        def handler(sql, params):
            if "lower(payload->>'email')" in sql:
                return [self.payroll_user_row()]
            if "SELECT 1 FROM companies" in sql:
                return [{"exists": 1}]
            return None

        response = self.make_client(db=FakeDb(handler)).post(
            "/api/payroll/attendance/advanced-shifts",
            json={"entity_id": 42, "request_type": "shift_change", "effective_from": "2026-01-10", "status": "pending"},
        )

        self.assertEqual(response.status_code, 422)
        detail = response.json()["detail"]
        self.assertEqual(detail["errors"]["employee_name"], "Employee is required.")

    def test_advanced_shift_delete_runs_natively(self):
        def handler(sql, params):
            if "lower(payload->>'email')" in sql:
                return [self.payroll_user_row()]
            if "UPDATE payroll_approval_requests" in sql and "SET deleted_at = NOW()" in sql:
                self.assertEqual(params, {"record_id": 930, "entity_id": 42, "user_id": 7})
                return [
                    self.attendance_approval_request_row(
                        id=930,
                        status="pending",
                        payload={"employee_name": "Payroll Employee", "status": "pending"},
                    )
                ]
            return None

        db = FakeDb(handler)
        response = self.make_client(db=db).delete("/api/payroll/attendance/advanced-shifts/930?entity_id=42")

        self.assertEqual(response.status_code, 200)
        payload = response.json()
        self.assertEqual(payload["message"], "Advanced Shift Management deleted successfully.")
        self.assertEqual(payload["data"]["id"], 930)
        self.assertEqual(db.commits, 1)

    def test_attendance_record_create_runs_natively_and_syncs_columns(self):
        def handler(sql, params):
            if "lower(payload->>'email')" in sql:
                return [self.payroll_user_row()]
            if "SELECT 1 FROM companies" in sql:
                self.assertEqual(params, {"entity_id": 42})
                return [{"exists": 1}]
            if "FROM payroll_attendance_records" in sql and "ORDER BY updated_at DESC" in sql:
                self.assertEqual(params["entity_id"], 42)
                self.assertEqual(params["attendance_date"], "2026-01-05")
                self.assertEqual(params["employee_code"], "EMP-21")
                return []
            if "INSERT INTO payroll_attendance_records" in sql:
                saved_payload = json.loads(params["payload"])
                self.assertEqual(params["entity_id"], 42)
                self.assertEqual(params["employee_id"], 21)
                self.assertEqual(params["employee_code"], "EMP-21")
                self.assertEqual(params["employee_name"], "Payroll Employee")
                self.assertEqual(params["operation_key"], "ATT-1")
                self.assertEqual(params["payroll_month"], "2026-01")
                self.assertEqual(params["operation_date"], "2026-01-05")
                self.assertEqual(params["status"], "present")
                self.assertEqual(saved_payload["status"], "present")
                return [
                    self.attendance_operation_row(
                        record_id=840,
                        employee_id=params["employee_id"],
                        employee_code=params["employee_code"],
                        employee_name=params["employee_name"],
                        status=params["status"],
                        attendance_date=params["operation_date"],
                        operation_key=params["operation_key"],
                        payload=saved_payload,
                    )
                ]
            if "UPDATE payroll_attendance_records" in sql and "department_id = :department_id" in sql:
                self.assertEqual(params["record_id"], 840)
                self.assertEqual(params["entity_id"], 42)
                self.assertEqual(params["attendance_date"], "2026-01-05")
                self.assertEqual(params["check_in_time"], "09:10")
                self.assertEqual(params["check_out_time"], "18:20")
                self.assertEqual(params["work_hours"], "09:10")
                self.assertEqual(params["attendance_status"], "present")
                return []
            return None

        db = FakeDb(handler)
        response = self.make_client(db=db).post(
            "/api/payroll/attendance",
            json={
                "entity_id": 42,
                "employee_id": 21,
                "employee_code": "emp-21",
                "employee_name": "Payroll Employee",
                "attendance_key": "att-1",
                "payroll_month": "2026-01",
                "attendance_date": "2026-01-05",
                "status": "present",
                "in_time": "09:10",
                "out_time": "18:20",
            },
        )

        self.assertEqual(response.status_code, 200)
        payload = response.json()
        self.assertEqual(payload["message"], "Attendance saved successfully.")
        self.assertEqual(payload["data"]["id"], 840)
        self.assertEqual(payload["data"]["check_in_time"], "09:10")
        self.assertEqual(db.commits, 1)

    def test_attendance_record_create_overwrites_duplicate_for_admin(self):
        duplicate_row = self.attendance_operation_row(
            record_id=841,
            employee_id=21,
            employee_code="EMP-21",
            employee_name="Payroll Employee",
            status="absent",
            payload={
                "employee_id": 21,
                "employee_code": "EMP-21",
                "employee_name": "Payroll Employee",
                "attendance_date": "2026-01-05",
                "status": "absent",
                "source": "auto_absent",
            },
            operation_key="AUTO-ABSENT-EMP-21-2026-01-05",
        )

        def handler(sql, params):
            if "lower(payload->>'email')" in sql:
                return [self.payroll_user_row()]
            if "SELECT 1 FROM companies" in sql:
                return [{"exists": 1}]
            if "FROM payroll_attendance_records" in sql and "ORDER BY updated_at DESC" in sql:
                return [duplicate_row]
            if "UPDATE payroll_attendance_records" in sql and "employee_id = :employee_id" in sql:
                saved_payload = json.loads(params["payload"])
                self.assertEqual(params["record_id"], 841)
                self.assertEqual(params["status"], "present")
                self.assertEqual(saved_payload["source"], "manual_attendance")
                self.assertNotIn("attendance_key", saved_payload)
                return [
                    self.attendance_operation_row(
                        record_id=841,
                        employee_id=params["employee_id"],
                        employee_code=params["employee_code"],
                        employee_name=params["employee_name"],
                        status=params["status"],
                        attendance_date=params["operation_date"],
                        payload=saved_payload,
                    )
                ]
            if "UPDATE payroll_attendance_records" in sql and "department_id = :department_id" in sql:
                self.assertEqual(params["record_id"], 841)
                return []
            return None

        db = FakeDb(handler)
        response = self.make_client(db=db).post(
            "/api/payroll/attendance",
            json={
                "entity_id": 42,
                "employee_id": 21,
                "employee_code": "EMP-21",
                "employee_name": "Payroll Employee",
                "payroll_month": "2026-01",
                "attendance_date": "2026-01-05",
                "status": "present",
            },
        )

        self.assertEqual(response.status_code, 200)
        self.assertEqual(response.json()["message"], "Attendance updated successfully.")
        self.assertEqual(db.commits, 1)

    def test_daily_attendance_update_rejects_duplicate_natively(self):
        def handler(sql, params):
            if "lower(payload->>'email')" in sql:
                return [self.payroll_user_row()]
            if "SELECT 1 FROM companies" in sql:
                return [{"exists": 1}]
            if "FROM payroll_attendance_records" in sql and "WHERE id = :record_id" in sql:
                return [self.attendance_operation_row(record_id=842, employee_id=21)]
            if "FROM payroll_attendance_records" in sql and "ORDER BY updated_at DESC" in sql:
                self.assertEqual(params["exclude_record_id"], 842)
                return [
                    self.attendance_operation_row(
                        record_id=843,
                        employee_id=22,
                        employee_code="EMP-22",
                        employee_name="Second Employee",
                    )
                ]
            return None

        db = FakeDb(handler)
        response = self.make_client(db=db).put(
            "/api/payroll/attendance/daily/842",
            json={
                "entity_id": 42,
                "employee_id": 22,
                "employee_code": "EMP-22",
                "employee_name": "Second Employee",
                "attendance_date": "2026-01-05",
                "status": "present",
            },
        )

        self.assertEqual(response.status_code, 422)
        self.assertIn("Attendance already exists for Second Employee on 2026-01-05", response.json()["detail"])
        self.assertEqual(db.commits, 0)

    def test_checkin_status_update_runs_natively_and_syncs_columns(self):
        def handler(sql, params):
            if "lower(payload->>'email')" in sql:
                return [self.payroll_user_row()]
            if "SELECT * FROM payroll_attendance_records" in sql:
                self.assertEqual(params, {"record_id": 850, "entity_id": 42})
                return [
                    self.attendance_operation_row(
                        record_id=850,
                        status="checked_in",
                        payload={
                            "employee_id": 21,
                            "employee_code": "EMP-21",
                            "employee_name": "Payroll Employee",
                            "check_date": "2026-01-05",
                            "check_in_time": "09:00",
                            "status": "checked_in",
                        },
                    )
                ]
            if "UPDATE payroll_attendance_records" in sql and "SET status = :status" in sql:
                saved_payload = json.loads(params["payload"])
                self.assertEqual(params["status"], "checked_out")
                self.assertEqual(saved_payload["approver_remarks"], "Closed")
                return [self.attendance_operation_row(record_id=850, status="checked_out", payload=saved_payload)]
            if "UPDATE payroll_attendance_records" in sql and "department_id = :department_id" in sql:
                self.assertEqual(params["record_id"], 850)
                self.assertEqual(params["attendance_status"], "checked_in")
                self.assertEqual(params["activity_status"], "checked_in")
                return []
            return None

        db = FakeDb(handler)
        response = self.make_client(db=db).patch(
            "/api/payroll/attendance/checkins/850/status",
            json={"entity_id": 42, "status": "checked_out", "remarks": "Closed"},
        )

        self.assertEqual(response.status_code, 200)
        self.assertEqual(response.json()["message"], "Checkin status updated successfully.")
        self.assertEqual(db.commits, 1)

    def test_attendance_record_delete_runs_natively(self):
        def handler(sql, params):
            if "lower(payload->>'email')" in sql:
                return [self.payroll_user_row()]
            if "UPDATE payroll_attendance_records" in sql and "SET deleted_at = NOW()" in sql:
                self.assertEqual(params, {"record_id": 840, "entity_id": 42, "user_id": 7})
                return [self.attendance_operation_row(record_id=840)]
            return None

        db = FakeDb(handler)
        response = self.make_client(db=db).delete("/api/payroll/attendance/840?entity_id=42")

        self.assertEqual(response.status_code, 200)
        self.assertEqual(response.json()["message"], "Attendance deleted successfully.")
        self.assertEqual(db.commits, 1)

    def test_attendance_record_write_requires_payroll_admin(self):
        def handler(sql, params):
            if "lower(payload->>'email')" in sql:
                return [self.payroll_user_row(role="Payroll User")]
            return None

        db = FakeDb(handler)
        response = self.make_client(db=db).post(
            "/api/payroll/attendance/daily",
            json={"entity_id": 42, "employee_name": "Payroll Employee", "attendance_date": "2026-01-05", "status": "present"},
        )

        self.assertEqual(response.status_code, 403)
        self.assertEqual(response.json(), {"detail": "You do not have permission to access this payroll resource."})
        self.assertEqual(db.commits, 0)

    def test_self_checkin_runs_natively_for_mapped_payroll_user(self):
        payroll_user = self.payroll_user_row(role="Payroll User")
        payroll_user["payload"]["linked_employee_id"] = 21

        def handler(sql, params):
            if "lower(payload->>'email')" in sql:
                return [payroll_user]
            if "WHERE id = :employee_id" in sql:
                self.assertEqual(params, {"employee_id": 21, "entity_id": 42})
                return [self.employee_record_row()]
            if "SELECT 1 FROM companies" in sql:
                self.assertEqual(params, {"entity_id": 42})
                return [{"exists": 1}]
            if "payload->>'source' = 'self_checkin'" in sql:
                self.assertEqual(params["entity_id"], 42)
                self.assertEqual(params["employee_id"], 21)
                self.assertEqual(params["employee_code"], "EMP-21")
                self.assertEqual(params["employee_name"], "Payroll Employee")
                self.assertRegex(params["attendance_date"], r"^\d{4}-\d{2}-\d{2}$")
                return []
            if "FROM payroll_attendance_records" in sql and "ORDER BY updated_at DESC" in sql:
                self.assertEqual(params["entity_id"], 42)
                self.assertEqual(params["employee_id"], 21)
                self.assertEqual(params["employee_code"], "EMP-21")
                self.assertEqual(params["employee_name"], "Payroll Employee")
                return []
            if "INSERT INTO payroll_attendance_records" in sql:
                saved_payload = json.loads(params["payload"])
                self.assertEqual(params["entity_id"], 42)
                self.assertEqual(params["employee_id"], 21)
                self.assertEqual(params["employee_code"], "EMP-21")
                self.assertEqual(params["employee_name"], "Payroll Employee")
                self.assertEqual(params["status"], "checked_in")
                self.assertTrue(params["operation_key"].startswith("SELF-CHECKIN-EMP-21-"))
                self.assertEqual(saved_payload["source"], "self_checkin")
                self.assertEqual(saved_payload["action_type"], "check_in")
                self.assertEqual(saved_payload["current_status"], "Checked In")
                self.assertEqual(saved_payload["check_in_location"], "Office")
                self.assertEqual(saved_payload["check_in_location_address"], "Office desk")
                self.assertEqual(saved_payload["check_in_latitude"], 12.9)
                self.assertEqual(saved_payload["check_in_longitude"], 77.6)
                self.assertEqual(saved_payload["check_in_remark"], "Starting shift")
                self.assertRegex(saved_payload["check_in_time"], r"^\d{2}:\d{2}:\d{2} [AP]M$")
                return [
                    self.attendance_operation_row(
                        record_id=860,
                        status="checked_in",
                        attendance_date=params["operation_date"],
                        operation_key=params["operation_key"],
                        payload=saved_payload,
                    )
                ]
            if "UPDATE payroll_attendance_records" in sql and "department_id = :department_id" in sql:
                self.assertEqual(params["record_id"], 860)
                self.assertEqual(params["entity_id"], 42)
                self.assertEqual(params["attendance_status"], "checked_in")
                self.assertEqual(params["activity_status"], "checked_in")
                self.assertEqual(params["location_name"], "Office desk")
                return []
            return None

        db = FakeDb(handler)
        response = self.make_client(db=db).post(
            "/api/payroll/checkin/self",
            json={
                "entity_id": 42,
                "location": "Office",
                "location_address": "Office desk",
                "latitude": 12.9,
                "longitude": 77.6,
                "remark": "Starting shift",
            },
        )

        self.assertEqual(response.status_code, 200)
        payload = response.json()
        self.assertEqual(payload["message"], "Check-in saved successfully.")
        self.assertEqual(payload["data"]["id"], 860)
        self.assertEqual(payload["data"]["payload"]["source"], "self_checkin")
        self.assertEqual(db.commits, 1)

    def test_self_checkout_updates_open_self_checkin_natively(self):
        payroll_user = self.payroll_user_row(role="Payroll User")
        payroll_user["payload"]["linked_employee_id"] = 21

        def handler(sql, params):
            if "lower(payload->>'email')" in sql:
                return [payroll_user]
            if "WHERE id = :employee_id" in sql:
                return [self.employee_record_row()]
            if "SELECT 1 FROM companies" in sql:
                return [{"exists": 1}]
            if "payload->>'source' = 'self_checkin'" in sql:
                return [
                    self.attendance_operation_row(
                        record_id=861,
                        status="checked_in",
                        attendance_date=params["attendance_date"],
                        payload={
                            "source": "self_checkin",
                            "employee_id": 21,
                            "employee_code": "EMP-21",
                            "employee_name": "Payroll Employee",
                            "attendance_date": params["attendance_date"],
                            "check_date": params["attendance_date"],
                            "check_in_time": "09:00:00 AM",
                            "status": "checked_in",
                            "current_status": "Checked In",
                        },
                    )
                ]
            if "UPDATE payroll_attendance_records" in sql and "SET status = 'checked_out'" in sql:
                saved_payload = json.loads(params["payload"])
                self.assertEqual(params["record_id"], 861)
                self.assertEqual(params["entity_id"], 42)
                self.assertEqual(params["user_id"], 7)
                self.assertEqual(saved_payload["source"], "self_checkin")
                self.assertEqual(saved_payload["action_type"], "check_out")
                self.assertEqual(saved_payload["current_status"], "Checked Out")
                self.assertEqual(saved_payload["check_in_time"], "09:00:00 AM")
                self.assertEqual(saved_payload["check_out_location"], "Field")
                self.assertEqual(saved_payload["check_out_location_address"], "Client site")
                self.assertEqual(saved_payload["check_out_remark"], "Completed shift")
                self.assertRegex(saved_payload["check_out_time"], r"^\d{2}:\d{2}:\d{2} [AP]M$")
                return [self.attendance_operation_row(record_id=861, status="checked_out", payload=saved_payload)]
            if "UPDATE payroll_attendance_records" in sql and "department_id = :department_id" in sql:
                self.assertEqual(params["record_id"], 861)
                self.assertEqual(params["attendance_status"], "checked_out")
                self.assertEqual(params["activity_status"], "checked_out")
                self.assertEqual(params["check_in_time"], "09:00:00 AM")
                self.assertRegex(params["check_out_time"], r"^\d{2}:\d{2}:\d{2} [AP]M$")
                return []
            return None

        db = FakeDb(handler)
        response = self.make_client(db=db).post(
            "/api/payroll/checkout/self",
            json={
                "entity_id": 42,
                "location": "Field",
                "location_address": "Client site",
                "remark": "Completed shift",
            },
        )

        self.assertEqual(response.status_code, 200)
        payload = response.json()
        self.assertEqual(payload["message"], "Check-out saved successfully.")
        self.assertEqual(payload["data"]["id"], 861)
        self.assertEqual(payload["data"]["payload"]["current_status"], "Checked Out")
        self.assertEqual(db.commits, 1)

    def test_self_checkin_rejects_second_self_checkin_for_today(self):
        payroll_user = self.payroll_user_row(role="Payroll User")
        payroll_user["payload"]["linked_employee_id"] = 21

        def handler(sql, params):
            if "lower(payload->>'email')" in sql:
                return [payroll_user]
            if "WHERE id = :employee_id" in sql:
                return [self.employee_record_row()]
            if "SELECT 1 FROM companies" in sql:
                return [{"exists": 1}]
            if "payload->>'source' = 'self_checkin'" in sql:
                return [
                    self.attendance_operation_row(
                        record_id=862,
                        status="checked_in",
                        attendance_date=params["attendance_date"],
                        payload={"source": "self_checkin", "current_status": "Checked In"},
                    )
                ]
            return None

        db = FakeDb(handler)
        response = self.make_client(db=db).post("/api/payroll/checkin/self", json={"entity_id": 42})

        self.assertEqual(response.status_code, 422)
        self.assertEqual(response.json(), {"detail": "Check-in already completed for today."})
        self.assertEqual(db.commits, 0)

    def test_self_checkin_requires_mapped_employee(self):
        payroll_user = self.payroll_user_row(role="Payroll User")
        payroll_user["payload"].pop("employee_name", None)

        def handler(sql, params):
            if "lower(payload->>'email')" in sql:
                return [payroll_user]
            if "master_type = 'employee'" in sql:
                return []
            return None

        db = FakeDb(handler)
        response = self.make_client(db=db).post("/api/payroll/checkin/self", json={"entity_id": 42})

        self.assertEqual(response.status_code, 403)
        self.assertEqual(response.json(), {"detail": "You do not have permission to perform this payroll action."})
        self.assertEqual(db.commits, 0)

    def test_salary_structures_list_returns_native_rows(self):
        def handler(sql, params):
            if "lower(payload->>'email')" in sql:
                return [self.payroll_user_row()]
            if "SELECT 1 FROM companies" in sql:
                self.assertEqual(params, {"entity_id": 42})
                return [{"exists": 1}]
            if "FROM payroll_salary_structures" in sql and "ORDER BY is_default DESC" in sql:
                self.assertEqual(params, {"entity_id": 42})
                return [self.salary_structure_row(is_default=True)]
            return None

        response = self.make_client(db=FakeDb(handler)).get("/api/payroll/business-settings/salary-structures?entity_id=42")

        self.assertEqual(response.status_code, 200)
        payload = response.json()
        self.assertTrue(payload["success"])
        self.assertEqual(payload["data"][0]["structure_code"], "PERM")
        self.assertTrue(payload["data"][0]["is_default"])
        self.assertEqual(payload["data"][0]["components"], [])
        self.assertEqual(payload["data"][0]["statutory_rules"]["pf_wage_limit"], 15000)

    def test_salary_structure_save_replaces_components_and_statutory_rules(self):
        def handler(sql, params):
            if "lower(payload->>'email')" in sql:
                return [self.payroll_user_row()]
            if "SELECT 1 FROM companies" in sql:
                return [{"exists": 1}]
            if "lower(structure_code) = lower(:structure_code)" in sql:
                self.assertEqual(params["structure_code"], "PERM")
                return []
            if "UPDATE payroll_salary_structures SET is_default = FALSE" in sql:
                self.assertEqual(params["employee_category"], "permanent_employee")
                return []
            if "INSERT INTO payroll_salary_structures" in sql:
                self.assertEqual(params["entity_id"], 42)
                self.assertEqual(params["structure_code"], "PERM")
                self.assertEqual(params["setup_status"], "completed")
                self.assertTrue(params["is_default"])
                return [self.salary_structure_row(**params)]
            if "DELETE FROM payroll_salary_components" in sql:
                self.assertEqual(params, {"structure_id": 300, "entity_id": 42})
                return []
            if "INSERT INTO payroll_salary_components" in sql:
                self.assertEqual(params["component_code"], "BASIC")
                self.assertEqual(params["calculation_value"], 50.0)
                self.assertTrue(params["affect_pf_wages"])
                return [self.salary_component_row(**params)]
            if "INSERT INTO payroll_salary_statutory_rules" in sql:
                self.assertEqual(params["pf_deduct_on"], "wage_ceiling")
                self.assertTrue(params["pf_applicable"])
                return [self.salary_statutory_rules_row(**params)]
            return None

        db = FakeDb(handler)
        response = self.make_client(db=db).post(
            "/api/payroll/business-settings/salary-structures",
            json={
                "entity_id": 42,
                "save_mode": "completed",
                "structure_name": "Permanent Staff",
                "structure_code": "perm",
                "employee_category": "permanent_employee",
                "salary_frequency": "monthly",
                "salary_input_basis": "fixed_monthly_salary",
                "fixed_monthly_salary": 50000,
                "annual_ctc_reference": 600000,
                "payable_days_basis": "fixed_30_days",
                "default_monthly_days": 30,
                "round_off_rule": "nearest_rupee",
                "decimal_precision": 0,
                "effective_from_month": "2026-04",
                "is_default": True,
                "components": [
                    {
                        "component_name": "Basic",
                        "component_code": "basic",
                        "component_type": "earning",
                        "calculation_method": "percentage_of_fixed_monthly_salary",
                        "calculation_value": 50,
                        "affect_pf_wages": True,
                        "affect_esi_wages": True,
                    }
                ],
                "statutory_rules": {
                    "pf_applicable": True,
                    "existing_pf_member": True,
                    "pf_deduct_on": "wage_ceiling",
                },
            },
        )

        self.assertEqual(response.status_code, 200)
        payload = response.json()
        self.assertEqual(payload["message"], "Salary structure setup completed successfully.")
        self.assertEqual(payload["data"]["setup_status"], "completed")
        self.assertEqual(payload["data"]["structure_code"], "PERM")
        self.assertEqual(payload["data"]["components"][0]["component_code"], "BASIC")
        self.assertTrue(payload["data"]["statutory_rules"]["pf_applicable"])
        self.assertEqual(db.commits, 1)

    def test_salary_structure_completed_requires_earning_component(self):
        def handler(sql, params):
            if "lower(payload->>'email')" in sql:
                return [self.payroll_user_row()]
            if "SELECT 1 FROM companies" in sql:
                return [{"exists": 1}]
            return None

        response = self.make_client(db=FakeDb(handler)).post(
            "/api/payroll/business-settings/salary-structures",
            json={
                "entity_id": 42,
                "save_mode": "completed",
                "structure_name": "Permanent Staff",
                "structure_code": "PERM",
                "employee_category": "permanent_employee",
                "salary_frequency": "monthly",
                "salary_input_basis": "fixed_monthly_salary",
                "payable_days_basis": "calendar_days",
                "round_off_rule": "nearest_rupee",
                "decimal_precision": 0,
                "effective_from_month": "2026-04",
            },
        )

        self.assertEqual(response.status_code, 422)
        detail = response.json()["detail"]
        self.assertEqual(detail["message"], "Please fix the validation errors.")
        self.assertEqual(detail["errors"]["components"], "At least one earning component is required to mark setup completed.")

    def test_salary_structure_status_update_runs_natively(self):
        def handler(sql, params):
            if "lower(payload->>'email')" in sql:
                return [self.payroll_user_row()]
            if "SELECT 1 FROM companies" in sql:
                return [{"exists": 1}]
            if "FROM payroll_salary_structures" in sql and "WHERE id = :record_id" in sql:
                self.assertEqual(params["record_id"], 300)
                return [self.salary_structure_row(is_default=True)]
            if "FROM payroll_salary_components" in sql:
                return [self.salary_component_row()]
            if "FROM payroll_salary_statutory_rules" in sql:
                return [self.salary_statutory_rules_row()]
            if "UPDATE payroll_salary_structures SET is_active" in sql:
                self.assertFalse(params["is_active"])
                return [self.salary_structure_row(is_active=False, is_default=False)]
            return None

        db = FakeDb(handler)
        response = self.make_client(db=db).patch(
            "/api/payroll/business-settings/salary-structures/300/status",
            json={"entity_id": 42, "is_active": False},
        )

        self.assertEqual(response.status_code, 200)
        payload = response.json()
        self.assertEqual(payload["message"], "Salary structure deactivated successfully.")
        self.assertFalse(payload["data"]["is_active"])
        self.assertFalse(payload["data"]["is_default"])
        self.assertEqual(db.commits, 1)

    def test_salary_structure_preview_calculates_native_estimate(self):
        def handler(sql, params):
            if "lower(payload->>'email')" in sql:
                return [self.payroll_user_row()]
            if "SELECT 1 FROM companies" in sql:
                self.assertEqual(params, {"entity_id": 42})
                return [{"exists": 1}]
            return None

        response = self.make_client(db=FakeDb(handler)).post(
            "/api/payroll/business-settings/salary-structures/preview",
            json={
                "entity_id": 42,
                "fixed_monthly_salary": 50000,
                "annual_ctc_reference": 600000,
                "round_off_rule": "nearest_rupee",
                "decimal_precision": 0,
                "components": [
                    {
                        "component_name": "Basic",
                        "component_code": "BASIC",
                        "component_type": "earning",
                        "calculation_method": "percentage_of_fixed_monthly_salary",
                        "calculation_value": 100,
                        "affect_pf_wages": True,
                    },
                    {
                        "component_name": "PF Employee",
                        "component_code": "PF_EMP",
                        "component_type": "deduction",
                        "calculation_method": "statutory_rule",
                        "statutory_mapping": "pf_employee",
                    },
                ],
                "statutory_rules": {"pf_applicable": True, "pf_deduct_on": "wage_ceiling"},
            },
        )

        self.assertEqual(response.status_code, 200)
        data = response.json()["data"]
        self.assertEqual(data["gross_salary"], 50000)
        self.assertEqual(data["statutory_preview"]["pf_employee"], 1800)
        self.assertEqual(data["net_pay_estimate"], 48200)

    def test_salary_structure_export_components_runs_natively(self):
        def handler(sql, params):
            if "lower(payload->>'email')" in sql:
                return [self.payroll_user_row()]
            if "SELECT 1 FROM companies" in sql:
                return [{"exists": 1}]
            if "FROM payroll_salary_structures" in sql and "ORDER BY is_default DESC" in sql:
                return [self.salary_structure_row()]
            if "FROM payroll_salary_structures" in sql and "WHERE id = :record_id" in sql:
                self.assertEqual(params["record_id"], 300)
                return [self.salary_structure_row()]
            if "FROM payroll_salary_components" in sql:
                return [self.salary_component_row()]
            if "FROM payroll_salary_statutory_rules" in sql:
                return [self.salary_statutory_rules_row()]
            return None

        response = self.make_client(db=FakeDb(handler)).get(
            "/api/payroll/business-settings/salary-structures/export?entity_id=42&scope=components"
        )

        self.assertEqual(response.status_code, 200)
        data = response.json()["data"]
        self.assertEqual(data["scope"], "components")
        self.assertIn("Component Code", data["columns"])
        self.assertEqual(data["rows"][0]["Structure Code"], "PERM")
        self.assertEqual(data["rows"][0]["Component Code"], "BASIC")

    def test_salary_structure_import_preview_logs_validation_result(self):
        def handler(sql, params):
            if "lower(payload->>'email')" in sql:
                return [self.payroll_user_row()]
            if "SELECT 1 FROM companies" in sql:
                return [{"exists": 1}]
            if "INSERT INTO payroll_salary_import_logs" in sql:
                self.assertEqual(params["total_rows"], 2)
                self.assertEqual(params["valid_rows"], 1)
                self.assertEqual(params["error_rows"], 1)
                self.assertEqual(params["status"], "preview")
                return [
                    {
                        "id": 600,
                        **params,
                        "errors": json.loads(params["errors"]),
                        "payload": json.loads(params["payload"]),
                        "created_at": "2026-01-01T00:00:00Z",
                        "updated_at": "2026-01-01T00:00:00Z",
                    }
                ]
            return None

        db = FakeDb(handler)
        response = self.make_client(db=db).post(
            "/api/payroll/business-settings/salary-structures/import",
            json={
                "entity_id": 42,
                "file_name": "salary-import.xlsx",
                "rows": [
                    {
                        "Structure Name": "Permanent Staff",
                        "Structure Code": "PERM",
                        "Component Type": "Earning",
                        "Component Name": "Basic",
                        "Component Code": "BASIC",
                        "Calculation Method": "Percentage of Monthly Salary",
                        "Value": 50,
                    },
                    {
                        "Structure Name": "",
                        "Structure Code": "BAD",
                        "Component Type": "Earning",
                        "Component Name": "Basic",
                        "Component Code": "BASIC",
                        "Calculation Method": "Fixed Amount",
                    },
                ],
                "commit": False,
            },
        )

        self.assertEqual(response.status_code, 200)
        payload = response.json()
        self.assertEqual(payload["message"], "Salary structure import preview completed.")
        self.assertEqual(payload["data"]["valid_rows"], 1)
        self.assertEqual(payload["data"]["error_rows"], 1)
        self.assertEqual(payload["data"]["row_errors"][0]["row_number"], 3)
        self.assertEqual(db.commits, 1)

    def test_salary_component_duplicate_replaces_components_natively(self):
        def handler(sql, params):
            if "lower(payload->>'email')" in sql:
                return [self.payroll_user_row()]
            if "SELECT 1 FROM companies" in sql:
                return [{"exists": 1}]
            if "lower(structure_code) = lower(:structure_code)" in sql:
                return []
            if "FROM payroll_salary_structures" in sql and "WHERE id = :record_id" in sql:
                return [self.salary_structure_row()]
            if "FROM payroll_salary_components" in sql:
                return [self.salary_component_row()]
            if "FROM payroll_salary_statutory_rules" in sql:
                return [self.salary_statutory_rules_row()]
            if "UPDATE payroll_salary_structures SET" in sql:
                return [self.salary_structure_row()]
            if "DELETE FROM payroll_salary_components" in sql:
                return []
            if "INSERT INTO payroll_salary_components" in sql:
                component_id = 402 if params["component_code"] == "BASIC_COPY" else 401
                return [self.salary_component_row(component_id=component_id, **params)]
            if "INSERT INTO payroll_salary_statutory_rules" in sql:
                return [self.salary_statutory_rules_row(**params)]
            return None

        db = FakeDb(handler)
        response = self.make_client(db=db).post(
            "/api/payroll/business-settings/salary-structures/300/components/401/duplicate",
            json={"entity_id": 42},
        )

        self.assertEqual(response.status_code, 200)
        payload = response.json()
        self.assertEqual(payload["message"], "Salary component duplicated successfully.")
        self.assertEqual([component["component_code"] for component in payload["data"]["components"]], ["BASIC", "BASIC_COPY"])
        self.assertEqual(db.commits, 1)

    def test_salary_structure_duplicate_generates_new_code_natively(self):
        def handler(sql, params):
            if "lower(payload->>'email')" in sql:
                return [self.payroll_user_row()]
            if "SELECT 1 FROM companies" in sql:
                return [{"exists": 1}]
            if "FROM payroll_salary_structures" in sql and "WHERE id = :record_id" in sql:
                return [self.salary_structure_row()]
            if "FROM payroll_salary_components" in sql:
                return [self.salary_component_row()]
            if "FROM payroll_salary_statutory_rules" in sql:
                return [self.salary_statutory_rules_row()]
            if "lower(structure_code) = lower(:structure_code)" in sql:
                self.assertEqual(params["structure_code"], "PERM_COPY")
                return []
            if "INSERT INTO payroll_salary_structures" in sql:
                self.assertEqual(params["structure_code"], "PERM_COPY")
                self.assertEqual(params["structure_name"], "Copy of Permanent Staff")
                self.assertFalse(params["is_default"])
                return [self.salary_structure_row(record_id=301, **params)]
            if "DELETE FROM payroll_salary_components" in sql:
                return []
            if "INSERT INTO payroll_salary_components" in sql:
                return [self.salary_component_row(**params)]
            if "INSERT INTO payroll_salary_statutory_rules" in sql:
                return [self.salary_statutory_rules_row(**params)]
            return None

        db = FakeDb(handler)
        response = self.make_client(db=db).post(
            "/api/payroll/business-settings/salary-structures/300/duplicate",
            json={"entity_id": 42},
        )

        self.assertEqual(response.status_code, 200)
        payload = response.json()
        self.assertEqual(payload["message"], "Salary structure duplicated successfully.")
        self.assertEqual(payload["data"]["id"], 301)
        self.assertEqual(payload["data"]["structure_code"], "PERM_COPY")
        self.assertFalse(payload["data"]["is_default"])
        self.assertEqual(db.commits, 1)

    def test_salary_assignment_options_returns_employees_and_completed_structures(self):
        def handler(sql, params):
            if "lower(payload->>'email')" in sql:
                return [self.payroll_user_row()]
            if "SELECT 1 FROM companies" in sql:
                self.assertEqual(params, {"entity_id": 42})
                return [{"exists": 1}]
            if "FROM payroll_salary_structures" in sql and "setup_status = 'completed'" in sql:
                return [{"id": 300, "structure_name": "Permanent Staff", "structure_code": "PERM"}]
            if "FROM payroll_master_records" in sql and "master_type = 'employee'" in sql:
                return [self.employee_record_row()]
            return None

        response = self.make_client(db=FakeDb(handler)).get(
            "/api/payroll/business-settings/salary-assignments/options?entity_id=42"
        )

        self.assertEqual(response.status_code, 200)
        data = response.json()["data"]
        self.assertEqual(data["employees"][0]["employee_code"], "EMP-21")
        self.assertEqual(data["employees"][0]["employee_name"], "Payroll Employee")
        self.assertEqual(data["salary_structures"][0]["structure_code"], "PERM")

    def test_salary_assignment_save_validates_employee_structure_and_inserts(self):
        def handler(sql, params):
            if "lower(payload->>'email')" in sql:
                return [self.payroll_user_row()]
            if "SELECT 1 FROM companies" in sql:
                return [{"exists": 1}]
            if "FROM payroll_master_records" in sql and "master_type = 'employee'" in sql:
                self.assertEqual(params["employee_code"], "EMP-21")
                return [self.employee_record_row()]
            if "FROM payroll_salary_structures" in sql and "setup_status = 'completed'" in sql:
                self.assertEqual(params["salary_structure_id"], 300)
                return [{"id": 300, "structure_name": "Permanent Staff", "structure_code": "PERM"}]
            if "FROM payroll_employee_salary_assignments" in sql and "SELECT 1" in sql:
                self.assertEqual(params["employee_id"], 21)
                return []
            if "INSERT INTO payroll_employee_salary_assignments" in sql:
                self.assertEqual(params["employee_code"], "EMP-21")
                self.assertEqual(params["salary_structure_name"], "Permanent Staff")
                self.assertEqual(params["annual_ctc"], 600000.0)
                return [self.salary_assignment_row(**params)]
            return None

        db = FakeDb(handler)
        response = self.make_client(db=db).post(
            "/api/payroll/business-settings/salary-assignments",
            json={
                "entity_id": 42,
                "employee_code": "emp-21",
                "salary_structure_id": 300,
                "fixed_monthly_salary": 50000,
                "pf_applicable": True,
                "existing_pf_member": True,
                "pt_applicable": True,
                "payroll_start_month": "2026-04",
                "effective_from": "2026-04",
                "status": "active",
            },
        )

        self.assertEqual(response.status_code, 200)
        payload = response.json()
        self.assertEqual(payload["message"], "Employee salary assignment saved successfully.")
        self.assertEqual(payload["data"]["employee_code"], "EMP-21")
        self.assertEqual(payload["data"]["salary_structure_name"], "Permanent Staff")
        self.assertTrue(payload["data"]["pf_applicable"])
        self.assertEqual(db.commits, 1)

    def test_salary_assignment_save_returns_validation_errors(self):
        def handler(sql, params):
            if "lower(payload->>'email')" in sql:
                return [self.payroll_user_row()]
            if "SELECT 1 FROM companies" in sql:
                return [{"exists": 1}]
            if "FROM payroll_master_records" in sql and "master_type = 'employee'" in sql:
                return []
            if "FROM payroll_salary_structures" in sql and "setup_status = 'completed'" in sql:
                return []
            return None

        response = self.make_client(db=FakeDb(handler)).post(
            "/api/payroll/business-settings/salary-assignments",
            json={
                "entity_id": 42,
                "employee_code": "missing",
                "salary_structure_id": 999,
                "fixed_monthly_salary": 0,
                "payroll_start_month": "bad",
                "effective_from": "",
            },
        )

        self.assertEqual(response.status_code, 422)
        detail = response.json()["detail"]
        self.assertEqual(detail["message"], "Please fix the validation errors.")
        self.assertEqual(detail["errors"]["employee_code"], "Select a valid active employee.")
        self.assertEqual(detail["errors"]["salary_structure_id"], "Select a valid completed salary structure.")
        self.assertEqual(detail["errors"]["fixed_monthly_salary"], "Fixed Monthly Salary is required.")

    def test_salary_assignment_export_runs_natively(self):
        def handler(sql, params):
            if "lower(payload->>'email')" in sql:
                return [self.payroll_user_row()]
            if "SELECT 1 FROM companies" in sql:
                return [{"exists": 1}]
            if "FROM payroll_employee_salary_assignments" in sql and "ORDER BY status ASC" in sql:
                return [self.salary_assignment_row()]
            return None

        response = self.make_client(db=FakeDb(handler)).get(
            "/api/payroll/business-settings/salary-assignments/export?entity_id=42"
        )

        self.assertEqual(response.status_code, 200)
        data = response.json()["data"]
        self.assertIn("Employee Code", data["columns"])
        self.assertEqual(data["rows"][0]["Employee Code"], "EMP-21")
        self.assertEqual(data["rows"][0]["Salary Structure"], "Permanent Staff")

    def test_salary_assignment_import_preview_detects_duplicate_rows(self):
        def handler(sql, params):
            if "lower(payload->>'email')" in sql:
                return [self.payroll_user_row()]
            if "SELECT 1 FROM companies" in sql:
                return [{"exists": 1}]
            if "FROM payroll_master_records" in sql and "master_type = 'employee'" in sql:
                return [self.employee_record_row()]
            if "FROM payroll_salary_structures" in sql and "setup_status = 'completed'" in sql:
                return [{"id": 300, "structure_name": "Permanent Staff", "structure_code": "PERM"}]
            if "FROM payroll_employee_salary_assignments" in sql and "SELECT 1" in sql:
                return []
            return None

        db = FakeDb(handler)
        response = self.make_client(db=db).post(
            "/api/payroll/business-settings/salary-assignments/import",
            json={
                "entity_id": 42,
                "commit": False,
                "rows": [
                    {
                        "Employee Code": "EMP-21",
                        "Salary Structure": "PERM",
                        "Monthly Salary": 50000,
                        "Payroll Start Month": "2026-04",
                        "Effective From": "2026-04",
                    },
                    {
                        "Employee Code": "EMP-21",
                        "Salary Structure": "PERM",
                        "Monthly Salary": 50000,
                        "Payroll Start Month": "2026-04",
                        "Effective From": "2026-04",
                    },
                ],
            },
        )

        self.assertEqual(response.status_code, 200)
        payload = response.json()
        self.assertEqual(payload["message"], "Employee salary assignment import preview completed.")
        self.assertEqual(payload["data"]["valid_rows"], 1)
        self.assertEqual(payload["data"]["error_rows"], 1)
        self.assertIn("Duplicate row in import file", payload["data"]["row_errors"][0]["errors"][0])
        self.assertEqual(db.commits, 1)

    def test_salary_assignment_delete_rejects_processed_assignment(self):
        def handler(sql, params):
            if "lower(payload->>'email')" in sql:
                return [self.payroll_user_row()]
            if "SELECT * FROM payroll_employee_salary_assignments" in sql:
                self.assertEqual(params["record_id"], 700)
                return [self.salary_assignment_row()]
            if "to_regclass('public.payroll_monthly_processing')" in sql:
                return [{"table_name": "payroll_monthly_processing"}]
            if "FROM payroll_monthly_processing" in sql:
                return [{"exists": 1}]
            return None

        db = FakeDb(handler)
        response = self.make_client(db=db).delete(
            "/api/payroll/business-settings/salary-assignments/700?entity_id=42"
        )

        self.assertEqual(response.status_code, 409)
        self.assertEqual(response.json(), {"detail": "Assignment already used in payroll processing and cannot be deleted."})
        self.assertEqual(db.commits, 0)

    def test_salary_assignment_delete_soft_deletes_natively(self):
        def handler(sql, params):
            if "lower(payload->>'email')" in sql:
                return [self.payroll_user_row()]
            if "SELECT * FROM payroll_employee_salary_assignments" in sql:
                return [self.salary_assignment_row()]
            if "to_regclass('public.payroll_monthly_processing')" in sql:
                return [{"table_name": None}]
            if "UPDATE payroll_employee_salary_assignments" in sql:
                self.assertEqual(params["updated_by"], 7)
                return [self.salary_assignment_row(status="inactive")]
            return None

        db = FakeDb(handler)
        response = self.make_client(db=db).delete(
            "/api/payroll/business-settings/salary-assignments/700?entity_id=42"
        )

        self.assertEqual(response.status_code, 200)
        self.assertEqual(response.json()["message"], "Employee salary assignment deleted successfully.")
        self.assertEqual(response.json()["data"]["status"], "inactive")
        self.assertEqual(db.commits, 1)


if __name__ == "__main__":
    unittest.main()
