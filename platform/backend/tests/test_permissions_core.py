import unittest

from fastapi import HTTPException

from app.core.permissions import _required_permission_for_request, evaluate_access, has_permission
from app.core.security import LocalAuthUser
from app.core.user_access import normalize_license_allowed_access, normalize_strict_allowed_access


class PermissionCoreTests(unittest.TestCase):
    def test_strict_allowed_access_does_not_expand_from_feature_fallback(self):
        access = normalize_strict_allowed_access(None)
        self.assertEqual(access, {"modules": [], "entities": {}})

    def test_strict_allowed_access_preserves_modules_and_entities_only_from_payload(self):
        access = normalize_strict_allowed_access(
            {
                "modules": ["admin", "connectors"],
                "entities": {"admin": ["users"], "tracker": ["task_tracker"]},
            }
        )
        self.assertEqual(access["modules"], ["admin", "connectors", "tracker"])
        self.assertEqual(
            access["entities"],
            {"admin": ["users"], "tracker": ["task_tracker"]},
        )

    def test_license_allowed_access_is_clamped_to_feature_list(self):
        access = normalize_license_allowed_access(
            {
                "modules": ["admin", "external_connectors", "connectors", "tracker", "books"],
                "entities": {
                    "admin": ["users", "roles", "permissions"],
                    "external_connectors": ["gst", "traces"],
                    "connectors": ["tally", "excel_import", "zoho"],
                    "tracker": ["task_tracker", "compliance_tracker", "notice_tracker"],
                    "books": ["ledgers"],
                },
            },
            ["admin", "connectors", "tracker"],
        )
        self.assertEqual(access["modules"], ["admin", "connectors", "tracker"])
        self.assertEqual(
            access["entities"],
            {
                "admin": ["users", "roles", "permissions"],
                "connectors": ["tally", "excel_import", "zoho"],
                "tracker": ["task_tracker", "compliance_tracker", "notice_tracker"],
            },
        )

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

    def test_entity_scope_denial_returns_precise_message(self):
        user = LocalAuthUser(
            id=4,
            username="scoped",
            email="scoped@example.com",
            full_name="Scoped User",
            role="USER",
            is_active=True,
            license_id=101,
            license_is_active=True,
            workspace_role="viewer",
            effective_access={
                "modules": ["external_connectors"],
                "entities": {"external_connectors": ["gst"]},
            },
        )
        with self.assertRaises(HTTPException) as context:
            evaluate_access(user, "external_connectors", "view", entity="traces")
        self.assertEqual(context.exception.status_code, 403)
        self.assertEqual(context.exception.detail, "Access denied for external_connectors > traces")


if __name__ == "__main__":
    unittest.main()
