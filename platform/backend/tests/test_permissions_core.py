import unittest

from fastapi import HTTPException

from app.core.permissions import _required_permission_for_request, evaluate_access, has_entity_access, has_permission
from app.core.security import LocalAuthUser
from app.core.user_access import _derive_assignment_access, normalize_license_allowed_access, normalize_strict_allowed_access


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

    def test_legacy_compliance_gst_returns_entity_normalizes_to_gst(self):
        access = normalize_license_allowed_access(
            {
                "modules": ["compliance"],
                "entities": {"compliance": ["gst_returns"]},
            },
            ["compliance"],
        )
        self.assertEqual(access, {"modules": ["compliance"], "entities": {"compliance": ["gst"]}})

        user = LocalAuthUser(
            id=6,
            username="gst-user",
            email="gst-user@example.com",
            full_name="GST User",
            role="USER",
            is_active=True,
            license_id=101,
            license_is_active=True,
            workspace_role="viewer",
            effective_access={"modules": ["compliance"], "entities": {"compliance": ["gst_returns"]}},
        )
        self.assertTrue(has_entity_access(user, "compliance", "gst"))
        evaluate_access(user, "compliance", "view", entity="gst")

    def test_assignment_module_without_entity_scope_inherits_license_entities(self):
        access = _derive_assignment_access(
            ["compliance", "external_connectors"],
            {},
            {
                "modules": ["compliance", "external_connectors"],
                "entities": {
                    "compliance": ["tds", "gst"],
                    "external_connectors": ["traces"],
                },
            },
        )

        self.assertEqual(
            access,
            {
                "modules": ["compliance", "external_connectors"],
                "entities": {
                    "compliance": ["tds", "gst"],
                    "external_connectors": ["traces"],
                },
            },
        )

    def test_assignment_entity_scope_still_restricts_selected_entities(self):
        access = _derive_assignment_access(
            ["compliance"],
            {"compliance": ["gst"]},
            {
                "modules": ["compliance"],
                "entities": {"compliance": ["tds", "gst"]},
            },
        )

        self.assertEqual(access, {"modules": ["compliance"], "entities": {"compliance": ["gst"]}})

    def test_license_allowed_access_does_not_expand_from_feature_fallback(self):
        access = normalize_license_allowed_access(
            {"modules": ["admin"], "entities": {"admin": ["users"]}},
            ["admin", "connectors", "tracker"],
        )
        self.assertEqual(access["modules"], ["admin"])
        self.assertEqual(access["entities"], {"admin": ["users"]})

    def test_license_allowed_access_null_is_empty(self):
        access = normalize_license_allowed_access(None, ["admin", "connectors"])
        self.assertEqual(access, {"modules": [], "entities": {}})

    def test_license_allowed_access_invalid_json_is_empty(self):
        access = normalize_license_allowed_access('{"modules": ["admin"', ["admin", "connectors"])
        self.assertEqual(access, {"modules": [], "entities": {}})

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

    def test_payroll_routes_map_to_payroll_module(self):
        self.assertEqual(
            _required_permission_for_request("/api/payroll/health", "GET"),
            "payroll.view",
        )

    def test_payroll_leave_application_self_service_create_uses_view_permission(self):
        self.assertEqual(
            _required_permission_for_request("/api/payroll/leave-applications", "POST"),
            "payroll.view",
        )
        self.assertEqual(
            _required_permission_for_request("/api/payroll/leave-applications/1/status", "PATCH"),
            "payroll.view",
        )

    def test_payroll_user_approval_self_service_routes_use_view_permission(self):
        for path in (
            "/api/payroll/approvals/reimbursements",
            "/api/payroll/approvals/missed-punch",
            "/api/payroll/approvals/comp-off-request",
            "/api/payroll/approvals/wfh-approval",
        ):
            with self.subTest(path=path):
                self.assertEqual(_required_permission_for_request(path, "GET"), "payroll.view")
                self.assertEqual(_required_permission_for_request(path, "POST"), "payroll.view")
                self.assertEqual(_required_permission_for_request(f"{path}/1", "PUT"), "payroll.view")
                self.assertEqual(_required_permission_for_request(f"{path}/1/status", "PATCH"), "payroll.view")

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

    def test_compliance_gst_routes_map_to_compliance_module(self):
        self.assertEqual(
            _required_permission_for_request("/api/compliance/gst/returns/list", "GET"),
            "compliance.view",
        )

    def test_gst_portal_routes_map_to_gst_portal_module(self):
        self.assertEqual(
            _required_permission_for_request("/api/gst-portal/returns/list", "GET"),
            "gst_portal.view",
        )

    def test_team_routes_map_to_team_module(self):
        self.assertEqual(
            _required_permission_for_request("/api/team/tasks", "GET"),
            "team.view",
        )
        self.assertEqual(
            _required_permission_for_request("/api/team/tasks", "POST"),
            "team.create",
        )
        self.assertEqual(
            _required_permission_for_request("/api/team/approvals/42/approve", "PATCH"),
            "team.approve",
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

    def test_financial_mapping_read_routes_use_view_permission(self):
        self.assertEqual(
            _required_permission_for_request("/api/financials/ledger-mapping", "GET"),
            "finance_reporting.view",
        )

    def test_financial_mapping_write_routes_use_configure_permission(self):
        self.assertEqual(
            _required_permission_for_request("/api/financials/ledger-mapping/42", "PUT"),
            "finance_reporting.configure",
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

    def test_explicit_permission_can_authorize_action_beyond_workspace_role(self):
        user = LocalAuthUser(
            id=4,
            username="creator",
            email="creator@example.com",
            full_name="Creator User",
            role="USER",
            is_active=True,
            permissions=["finance_reporting.create"],
            license_id=101,
            license_is_active=True,
            workspace_role="viewer",
            effective_access={"modules": ["finance_reporting"], "entities": {}},
        )

        evaluate_access(user, "finance_reporting", "create")
        self.assertTrue(has_permission(user, "finance_reporting.create"))

    def test_workspace_role_denies_action_without_explicit_permission(self):
        user = LocalAuthUser(
            id=5,
            username="viewer",
            email="viewer@example.com",
            full_name="Viewer User",
            role="USER",
            is_active=True,
            permissions=[],
            license_id=101,
            license_is_active=True,
            workspace_role="viewer",
            effective_access={"modules": ["finance_reporting"], "entities": {}},
        )

        with self.assertRaises(HTTPException) as context:
            evaluate_access(user, "finance_reporting", "create")
        self.assertEqual(context.exception.status_code, 403)
        self.assertEqual(context.exception.detail, "Role does not allow this action.")

    def test_assignment_permissions_deny_role_allowed_action(self):
        user = LocalAuthUser(
            id=7,
            username="assigned-editor",
            email="assigned-editor@example.com",
            full_name="Assigned Editor",
            role="USER",
            is_active=True,
            permissions=[],
            license_id=101,
            license_is_active=True,
            workspace_role="editor",
            is_assigned_user=True,
            assignment_permissions={"create": False, "view": True},
            effective_access={"modules": ["finance_reporting"], "entities": {}},
        )

        with self.assertRaises(HTTPException) as context:
            evaluate_access(user, "finance_reporting", "create")
        self.assertEqual(context.exception.status_code, 403)
        self.assertEqual(context.exception.detail, "Assignment permissions do not allow this action.")
        self.assertFalse(has_permission(user, "finance_reporting.create"))

    def test_assignment_permissions_allow_action_within_assigned_module_scope(self):
        user = LocalAuthUser(
            id=8,
            username="assigned-viewer",
            email="assigned-viewer@example.com",
            full_name="Assigned Viewer",
            role="USER",
            is_active=True,
            permissions=[],
            license_id=101,
            license_is_active=True,
            workspace_role="viewer",
            is_assigned_user=True,
            assignment_permissions={"create": True, "view": True},
            effective_access={"modules": ["finance_reporting"], "entities": {}},
        )

        evaluate_access(user, "finance_reporting", "create")
        self.assertTrue(has_permission(user, "finance_reporting.create"))
        self.assertFalse(has_permission(user, "connectors.create"))

    def test_legacy_workspace_role_aliases_allow_tds_workflow_actions(self):
        for role in ["manager", "finance", "accountant", "operator", "super_admin"]:
            with self.subTest(role=role):
                user = LocalAuthUser(
                    id=6,
                    username=f"user-{role}",
                    email=f"{role}@example.com",
                    full_name=f"{role.title()} User",
                    role="USER",
                    is_active=True,
                    permissions=[],
                    license_id=101,
                    license_is_active=True,
                    workspace_role=role,
                    effective_access={"modules": ["compliance"], "entities": {}},
                )
                evaluate_access(user, "compliance", "run_workflow")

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
