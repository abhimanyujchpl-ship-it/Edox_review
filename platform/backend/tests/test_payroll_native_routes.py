import unittest

from fastapi import FastAPI
from fastapi.testclient import TestClient

from app.api import payroll
from app.core.security import LocalAuthUser, get_current_user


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

    def make_client(self, user: LocalAuthUser | None = None) -> TestClient:
        app = FastAPI()
        app.include_router(payroll.router)

        def _override_current_user():
            return user or self.make_user()

        app.dependency_overrides[get_current_user] = _override_current_user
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


if __name__ == "__main__":
    unittest.main()
