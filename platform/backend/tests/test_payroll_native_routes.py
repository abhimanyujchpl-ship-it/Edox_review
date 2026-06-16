import unittest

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

    def execute(self, statement, params=None):
        text = compact_sql(statement)
        params = params or {}
        self.calls.append((text, params))
        rows = self.handler(text, params)
        if rows is None:
            raise AssertionError(f"Unexpected SQL in payroll native route test: {text}")
        return FakeResult(rows)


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


if __name__ == "__main__":
    unittest.main()
