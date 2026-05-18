import unittest

from app.core.permissions import _required_permission_for_request, has_permission
from app.core.security import LocalAuthUser


class PermissionCoreTests(unittest.TestCase):
    def test_user_without_permission_is_denied(self):
        user = LocalAuthUser(
            id=1,
            username="u1",
            email="u1@example.com",
            full_name="User One",
            role="USER",
            is_active=True,
            permissions=["books.view"],
        )
        self.assertFalse(has_permission(user, "finance_reporting.open"))

    def test_user_with_permission_is_allowed(self):
        user = LocalAuthUser(
            id=2,
            username="u2",
            email="u2@example.com",
            full_name="User Two",
            role="USER",
            is_active=True,
            permissions=["books.open", "tracker.open"],
        )
        self.assertTrue(has_permission(user, "books.open"))

    def test_master_admin_has_all_permissions(self):
        user = LocalAuthUser(
            id=3,
            username="ma",
            email="ma@example.com",
            full_name="Master Admin",
            role="MASTER_ADMIN",
            is_active=True,
            permissions=[],
        )
        self.assertTrue(has_permission(user, "finance_reporting.open"))

    def test_gst_routes_map_to_gst_portal_module(self):
        self.assertEqual(
            _required_permission_for_request("/api/compliance/gst/returns/list", "GET"),
            "gst_portal.view",
        )

    def test_tds_routes_map_to_compliance_module(self):
        self.assertEqual(
            _required_permission_for_request("/api/compliance/tds/jobs", "POST"),
            "compliance.run_workflow",
        )

    def test_export_route_prefers_export_action_on_get(self):
        self.assertEqual(
            _required_permission_for_request("/api/export/trial-balance", "GET"),
            "finance_reporting.export",
        )


if __name__ == "__main__":
    unittest.main()
