import unittest
from pathlib import Path


class JavaApiContractReadinessTests(unittest.TestCase):
    @classmethod
    def setUpClass(cls) -> None:
        cls.repo_root = Path(__file__).resolve().parents[3]
        cls.contract = (
            cls.repo_root / "docs" / "java-api-contract-readiness.md"
        ).read_text(encoding="utf-8")

    def test_contract_documents_canonical_single_surface(self):
        required_phrases = [
            "`platform/frontend` on `5513`",
            "`platform/backend` on `8116`",
            "`platform/backend/app/api/router.py`",
            "3310",
            "4105",
            "5102",
            "5106",
            "5201",
            "5514",
            "5574",
            "8117",
        ]

        for phrase in required_phrases:
            self.assertIn(phrase, self.contract)

    def test_contract_lists_route_prefixes_java_must_preserve(self):
        required_prefixes = [
            "/api/auth/*",
            "/api/auth/master-admin/login",
            "/api/master-admin/*",
            "/api/tracker/*",
            "/api/payroll/*",
            "/api/compliance_26as/*",
            "/api/compliance/gst/*",
            "/api/gst-portal/*",
            "/api/external-connectors/*",
            "/api/external-connectors/traces/*",
            "/api/compliance/tds/*",
            "/api/automation-agent/*",
            "/api/sync/*",
            "legacy sync routes",
            "/api/books/*",
            "/api/reports/*",
            "/api/kyc/*",
        ]

        for prefix in required_prefixes:
            self.assertIn(prefix, self.contract)

    def test_router_mounts_are_listed_and_still_present(self):
        router_source = (
            self.repo_root / "platform" / "backend" / "app" / "api" / "router.py"
        ).read_text(encoding="utf-8")
        required_mounts = [
            "companies.router",
            "auth.router",
            "master_admin.router",
            "external_connectors.router",
            "external_connectors_module_router",
            "payroll.router",
            "sync_api.router",
            "sync_api.legacy_router",
            "zoho_books_api.router",
            "automation_agent.router",
            "reports.router",
            "kyc.router",
            "books.router",
            "whitebooks_gst_api.router",
            "compliance_gst_proxy.router",
            "form26as_native.router",
            "tds_bridge.router",
            "traces_session_proxy.router",
            "gst_portal_proxy.router",
            "tracker_proxy.router",
        ]

        for mount in required_mounts:
            self.assertIn(mount, self.contract)
            self.assertIn(f"api_router.include_router({mount}", router_source)

    def test_contract_references_existing_backend_and_frontend_guards(self):
        required_guard_files = [
            "platform/backend/tests/test_master_admin_contract.py",
            "platform/backend/tests/test_gst_portal_routes.py",
            "platform/backend/tests/test_form26as_native_routes.py",
            "platform/backend/tests/test_compliance_gst_contract.py",
            "platform/backend/tests/test_payroll_native_routes.py",
            "platform/backend/tests/test_tracker_native_routes.py",
            "platform/backend/tests/test_tds_bridge_routes.py",
            "platform/backend/tests/test_traces_local_adapter_policy.py",
            "platform/backend/tests/test_flyway_schema_ownership_inventory.py",
            "platform/backend/tests/test_runtime_ddl_cleanup_plan.py",
            "platform/backend/tests/test_payroll_constraint_cleanup_plan.py",
            "platform/frontend/tests/edox-jw-single-surface-static.spec.ts",
            "platform/frontend/tests/edox-jw-single-surface.smoke.spec.ts",
            "platform/frontend/tests/edox-jw-payroll-proxy.smoke.spec.ts",
            "platform/frontend/tests/edox-jw-tracker-proxy.smoke.spec.ts",
            "platform/frontend/tests/edox-jw-26as-proxy.smoke.spec.ts",
            "platform/frontend/tests/edox-jw-compliance-gst-proxy.smoke.spec.ts",
        ]

        for guard_file in required_guard_files:
            self.assertTrue((self.repo_root / guard_file).exists(), guard_file)
            self.assertIn(guard_file, self.contract)

    def test_contract_keeps_not_found_and_automation_boundaries_explicit(self):
        required_phrases = [
            "Unknown Tracker paths must return platform 404",
            "Unknown Payroll paths must return platform 404",
            "Unknown GST Portal paths must return platform 404",
            "No catch-all sidecar fallback",
            "Do not auto-start Node/Playwright from Spring Boot",
            "workstation/browser automation boundary",
            "docs/runtime-ddl-cleanup-plan.md",
            "tools/audit_payroll_entity_scope.py",
        ]

        for phrase in required_phrases:
            self.assertIn(phrase, self.contract)

    def test_frontend_static_guards_still_block_documented_sidecar_ports(self):
        static_guard = (
            self.repo_root
            / "platform"
            / "frontend"
            / "tests"
            / "edox-jw-single-surface-static.spec.ts"
        ).read_text(encoding="utf-8")
        smoke_guard = (
            self.repo_root
            / "platform"
            / "frontend"
            / "tests"
            / "edox-jw-single-surface.smoke.spec.ts"
        ).read_text(encoding="utf-8")

        for port in ["3310", "4105", "5102", "5106", "5201", "5514", "5574", "8117"]:
            self.assertIn(port, static_guard)
            self.assertIn(port, smoke_guard)
            self.assertIn(port, self.contract)


if __name__ == "__main__":
    unittest.main()
