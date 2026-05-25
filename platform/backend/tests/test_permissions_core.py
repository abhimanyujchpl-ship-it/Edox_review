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

    def test_tds_upload_config_master_name_does_not_require_import(self):
        self.assertEqual(
            _required_permission_for_request("/api/compliance/tds/masters/upload_config", "GET"),
            "compliance.view",
        )
        self.assertEqual(
            _required_permission_for_request("/api/compliance/tds/masters/upload_config/save", "POST"),
            "compliance.run_workflow",
        )
        self.assertEqual(
            _required_permission_for_request("/api/compliance/tds/masters/upload-config/save", "POST"),
            "compliance.run_workflow",
        )

    def test_tds_master_upload_operations_still_require_import(self):
        self.assertEqual(
            _required_permission_for_request("/api/compliance/tds/masters/upload_config/upload-preview", "POST"),
            "compliance.import",
        )
        self.assertEqual(
            _required_permission_for_request("/api/compliance/tds/masters/deductee/upload-file", "POST"),
            "compliance.import",
        )
        self.assertEqual(
            _required_permission_for_request("/api/compliance/tds/filing/entities/employees/import/preview", "POST"),
            "compliance.import",
        )

    def test_tds_filing_history_routes_do_not_require_import_or_export(self):
        self.assertEqual(
            _required_permission_for_request("/api/compliance/tds/filing/history/imports", "GET"),
            "compliance.view",
        )
        self.assertEqual(
            _required_permission_for_request("/api/compliance/tds/filing/history/exports", "GET"),
            "compliance.view",
        )
        self.assertEqual(
            _required_permission_for_request("/api/compliance/tds/filing/reports/42/export", "GET"),
            "compliance.export",
        )

    def test_tds_section_mapping_routes_do_not_require_configure(self):
        self.assertEqual(
            _required_permission_for_request("/api/compliance/tds/mapping/transactions", "GET"),
            "compliance.view",
        )
        self.assertEqual(
            _required_permission_for_request("/api/compliance/tds/mapping/auto-apply", "POST"),
            "compliance.run_workflow",
        )
        self.assertEqual(
            _required_permission_for_request("/api/compliance/tds/mapping/assign-bulk", "POST"),
            "compliance.run_workflow",
        )

    def test_tds_ingestion_chart_of_accounts_commit_requires_run_workflow(self):
        self.assertEqual(
            _required_permission_for_request("/api/compliance/tds/ingestion/chart_of_accounts/commit", "POST"),
            "compliance.run_workflow",
        )

    def test_tds_ingestion_mapping_routes_stay_in_ingestion_workflow(self):
        self.assertEqual(
            _required_permission_for_request("/api/compliance/tds/ingestion/chart_of_accounts/mappings", "GET"),
            "compliance.view",
        )
        self.assertEqual(
            _required_permission_for_request("/api/compliance/tds/ingestion/chart_of_accounts/mappings/save", "POST"),
            "compliance.run_workflow",
        )
        self.assertEqual(
            _required_permission_for_request("/api/compliance/tds/ingestion/chart_of_accounts/tds-ledger-mappings/save", "POST"),
            "compliance.run_workflow",
        )
        self.assertEqual(
            _required_permission_for_request("/api/compliance/tds/ingestion/ledger/voucher-mappings/save", "POST"),
            "compliance.run_workflow",
        )

    def test_export_route_prefers_export_action_on_get(self):
        self.assertEqual(
            _required_permission_for_request("/api/export/trial-balance", "GET"),
            "finance_reporting.export",
        )

    def test_sync_connection_probe_maps_to_view_permission(self):
        self.assertEqual(
            _required_permission_for_request("/api/sync/test-connection", "POST"),
            "connectors.view",
        )

    def test_sync_trigger_keeps_create_permission(self):
        self.assertEqual(
            _required_permission_for_request("/api/sync/trigger", "POST"),
            "connectors.create",
        )


if __name__ == "__main__":
    unittest.main()
