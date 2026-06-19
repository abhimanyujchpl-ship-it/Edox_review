import re
import unittest
from pathlib import Path

from app.modules.compliance.api import gst_proxy


REPO_ROOT = Path(__file__).resolve().parents[3]
COMPLIANCE_GST_SERVER = REPO_ROOT / "modules" / "compliance_gst" / "Finance Tool" / "server"
COMPLIANCE_GST_INDEX = COMPLIANCE_GST_SERVER / "index.js"
COMPLIANCE_GST_ROUTES = COMPLIANCE_GST_SERVER / "routes"

EXPECTED_SIDECAR_MOUNTS = [
    ("/api/auth", "auth.js"),
    ("/api/workspaces", "workspaces.js"),
    ("/api/clients", "clients.js"),
    ("/api/financial-years", "financialYears.js"),
    ("/api/gstr1", "gstr1.js"),
    ("/api/gstr2b", "gstr2b.js"),
    ("/api/gstr3b", "gstr3b.js"),
    ("/api/einvoice", "einvoice.js"),
    ("/api/books", "books.js"),
    ("/api/reconciliation", "reconciliation.js"),
    ("/api/reports", "reports.js"),
    ("/api/advanced-reports", "advancedReports.js"),
    ("/api/core-reports", "coreReports.js"),
    ("/api/operational-reports", "operationalReports.js"),
    ("/api/uploads", "uploads.js"),
    ("/api/tagging", "tagging.js"),
    ("/api/reports", "filingReports.js"),
    ("/api/books-import", "booksImport.js"),
    ("/api/portal-import", "portalImport.js"),
    ("/api/reconciliation-v2", "reconciliationOptimized.js"),
    ("/api/ledgers", "ledgers.js"),
    ("/api/ims", "ims.js"),
    ("/api/month-close", "monthClose.js"),
    ("/api/platform", "platform.js"),
]

EXPECTED_ENDPOINT_COUNTS_BY_ROUTE_FILE = {
    "advancedReports.js": 22,
    "auth.js": 10,
    "books.js": 25,
    "booksImport.js": 23,
    "clients.js": 9,
    "coreReports.js": 23,
    "einvoice.js": 4,
    "filingReports.js": 4,
    "financialYears.js": 6,
    "gstr1.js": 4,
    "gstr2b.js": 7,
    "gstr3b.js": 9,
    "ims.js": 18,
    "ledgers.js": 17,
    "monthClose.js": 9,
    "operationalReports.js": 8,
    "platform.js": 2,
    "portalImport.js": 6,
    "reconciliation.js": 4,
    "reconciliationOptimized.js": 6,
    "reports.js": 22,
    "tagging.js": 32,
    "uploads.js": 5,
    "workspaces.js": 9,
}

EXPECTED_SCHEMA_STARTUP_ORDER = [
    "ensureAuthSchema",
    "ensureUploadsSchema",
    "ensureBooksSchema",
    "ensureTaggingSchema",
    "ensureGstinsSchema",
    "ensureLedgersSchema",
    "createBooksImportSchema",
    "runSchemaMigrations",
]


def route_methods_by_path() -> dict[str, set[str]]:
    paths: dict[str, set[str]] = {}
    for route in gst_proxy.router.routes:
        methods = set(getattr(route, "methods", set()) or set())
        path = getattr(route, "path", "")
        paths.setdefault(path, set()).update(methods)
    return paths


class ComplianceGstContractTests(unittest.TestCase):
    def test_native_master_routes_are_explicit_before_catch_all(self):
        routes = route_methods_by_path()
        expected = {
            "/api/compliance/gst/platform/context": {"GET"},
            "/api/compliance/gst/platform/entities": {"GET"},
            "/api/compliance/gst/clients/workspace/{workspace_id}": {"GET"},
            "/api/compliance/gst/clients": {"POST"},
            "/api/compliance/gst/clients/{client_id}": {"GET", "PUT", "DELETE"},
            "/api/compliance/gst/clients/{client_id}/gstins": {"GET", "POST"},
            "/api/compliance/gst/clients/gstins/{gstin_id}": {"PUT", "DELETE"},
            "/api/compliance/gst/financial-years/initialize/{client_id}": {"POST"},
            "/api/compliance/gst/financial-years/client/{client_id}": {"GET"},
            "/api/compliance/gst/financial-years": {"POST"},
            "/api/compliance/gst/financial-years/{financial_year_id}/toggle-active": {"PATCH"},
            "/api/compliance/gst/financial-years/{financial_year_id}": {"PUT", "DELETE"},
            "/api/compliance/gst/uploads/client/{client_id}": {"GET"},
            "/api/compliance/gst/uploads/{upload_id}/download": {"GET"},
            "/api/compliance/gst/uploads/{upload_id}/status": {"PATCH"},
            "/api/compliance/gst/uploads/{upload_id}": {"GET", "DELETE"},
            "/api/compliance/gst/portal-import/cloud-files": {"GET", "POST"},
            "/api/compliance/gst/portal-import/cloud-files/{file_id}/download": {"GET"},
            "/api/compliance/gst/portal-import/files": {"GET"},
            "/api/compliance/gst/portal-import/preview": {"POST"},
            "/api/compliance/gst/portal-import/apply": {"POST"},
            "/api/compliance/gst/books-import/analyze-columns": {"POST"},
            "/api/compliance/gst/books-import/upload": {"POST"},
            "/api/compliance/gst/books-import/stage-json": {"POST"},
            "/api/compliance/gst/books-import/from-connector": {"POST"},
            "/api/compliance/gst/books-import/batch/{batch_id}": {"GET", "DELETE"},
            "/api/compliance/gst/books-import/batch/{batch_id}/staged": {"GET"},
            "/api/compliance/gst/books-import/batch/{batch_id}/staged/ids": {"GET"},
            "/api/compliance/gst/books-import/batch/{batch_id}/missing": {"GET"},
            "/api/compliance/gst/books-import/batch/{batch_id}/missing/ids": {"GET"},
            "/api/compliance/gst/books-import/batch/{batch_id}/transfers": {"GET"},
            "/api/compliance/gst/books-import/batch/{batch_id}/transfers/ids": {"GET"},
            "/api/compliance/gst/books-import/batch/{batch_id}/decision": {"PUT"},
            "/api/compliance/gst/books-import/batch/{batch_id}/export-review-workbook": {"GET"},
            "/api/compliance/gst/books-import/batch/{batch_id}/import-review-workbook": {"POST"},
            "/api/compliance/gst/books-import/batch/{batch_id}/dry-run": {"GET"},
            "/api/compliance/gst/books-import/batch/{batch_id}/apply": {"POST"},
            "/api/compliance/gst/books-import/batch/{batch_id}/rollback": {"POST"},
            "/api/compliance/gst/books-import/batches": {"GET"},
            "/api/compliance/gst/books-import/batch/{batch_id}/results": {"GET"},
            "/api/compliance/gst/books-import/batch/{batch_id}/export-results": {"GET"},
            "/api/compliance/gst/books-import/batch/{batch_id}/export-conflicts": {"GET"},
            "/api/compliance/gst/books-import/batch/{batch_id}/export-errors": {"GET"},
            "/api/compliance/gst/books-import/template/{module}": {"GET"},
            "/api/compliance/gst/books/sales/import": {"POST"},
            "/api/compliance/gst/books/sales/client/{client_id}": {"GET", "DELETE"},
            "/api/compliance/gst/books/sales/client/{client_id}/export": {"GET"},
            "/api/compliance/gst/books/sales/client/{client_id}/file-gstr1/options": {"GET"},
            "/api/compliance/gst/books/sales/client/{client_id}/file-gstr1/preview": {"GET"},
            "/api/compliance/gst/books/sales/client/{client_id}/file-gstr1/generate": {"POST"},
            "/api/compliance/gst/books/sales/client/{client_id}/file-gstr1/mark-filed": {"POST"},
            "/api/compliance/gst/books/sales/client/{client_id}/gstr1-json": {"GET"},
            "/api/compliance/gst/books/sales": {"POST"},
            "/api/compliance/gst/books/sales/{record_id}": {"PUT", "DELETE"},
            "/api/compliance/gst/books/sales/client/{client_id}/period/{return_period}": {"DELETE"},
            "/api/compliance/gst/books/sales/client/{client_id}/range": {"DELETE"},
            "/api/compliance/gst/books/downloads/client/{client_id}": {"GET"},
            "/api/compliance/gst/books/downloads/client/{client_id}/{download_id}/download": {"GET"},
            "/api/compliance/gst/books/purchases/import": {"POST"},
            "/api/compliance/gst/books/purchases/client/{client_id}": {"GET", "DELETE"},
            "/api/compliance/gst/books/purchases/client/{client_id}/export": {"GET"},
            "/api/compliance/gst/books/purchases": {"POST"},
            "/api/compliance/gst/books/purchases/{record_id}": {"PUT", "DELETE"},
            "/api/compliance/gst/books/purchases/client/{client_id}/period/{return_period}": {"DELETE"},
            "/api/compliance/gst/books/purchases/client/{client_id}/range": {"DELETE"},
            "/api/compliance/gst/reconciliation-v2/sales/summary/{client_id}": {"GET"},
            "/api/compliance/gst/reconciliation-v2/sales/matched/{client_id}": {"GET"},
            "/api/compliance/gst/reconciliation-v2/sales/mismatched/{client_id}": {"GET"},
            "/api/compliance/gst/reconciliation-v2/sales/missing-in-gstr1/{client_id}": {"GET"},
            "/api/compliance/gst/reconciliation-v2/sales/missing-in-books/{client_id}": {"GET"},
            "/api/compliance/gst/reconciliation-v2/purchase/summary/{client_id}": {"GET"},
            "/api/compliance/gst/reconciliation/sales/{client_id}": {"GET"},
            "/api/compliance/gst/reconciliation/purchases/{client_id}": {"GET"},
            "/api/compliance/gst/reconciliation/einvoice/{client_id}": {"GET"},
            "/api/compliance/gst/reconciliation/gstr3b/{client_id}": {"GET"},
            "/api/compliance/gst/reports/reconciliation-summary/{client_id}": {"GET"},
            "/api/compliance/gst/reports/matched/{client_id}": {"GET"},
            "/api/compliance/gst/reports/mismatched/{client_id}": {"GET"},
            "/api/compliance/gst/reports/missing/{client_id}": {"GET"},
            "/api/compliance/gst/reports/compliance/{client_id}": {"GET"},
            "/api/compliance/gst/reports/filing-summary/{client_id}": {"GET", "PUT"},
            "/api/compliance/gst/reports/filing-summary/{client_id}/fetch-portal": {"POST"},
            "/api/compliance/gst/reports/filing-summary/{client_id}/rebuild": {"POST"},
            "/api/compliance/gst/reports/gstr1-filing/{client_id}": {"GET"},
            "/api/compliance/gst/reports/gstr1-filing/{client_id}/drilldown": {"GET"},
            "/api/compliance/gst/reports/gstr3b-filing/{client_id}": {"GET"},
            "/api/compliance/gst/reports/gstr3b-filing/{client_id}/drilldown": {"GET"},
            "/api/compliance/gst/reports/dashboard/{client_id}": {"GET"},
            "/api/compliance/gst/reports/compliance-settings/{client_id}": {"GET", "PUT"},
            "/api/compliance/gst/reports/compliance-verifications/{client_id}": {"GET"},
            "/api/compliance/gst/reports/compliance-verifications/{client_id}/{return_period}": {"PUT"},
            "/api/compliance/gst/reports/compliance-control/{client_id}": {"GET"},
            "/api/compliance/gst/reports/compliance-overrides/{client_id}": {"GET", "POST"},
            "/api/compliance/gst/reports/compliance-overrides/{client_id}/{override_id}/decision": {"POST"},
            "/api/compliance/gst/reports/compliance-overrides/{client_id}/{override_id}": {"DELETE"},
            "/api/compliance/gst/reports/data-quality/{client_id}": {"GET"},
            "/api/compliance/gst/reports/audit-events/{client_id}": {"GET"},
            "/api/compliance/gst/reports/dashboard-overall/{workspace_id}": {"GET"},
            "/api/compliance/gst/advanced-reports/{group}/{report}/{client_id}": {"GET"},
            "/api/compliance/gst/core-reports/{group}/{report}/{client_id}": {"GET"},
            "/api/compliance/gst/operational-reports/dashboard/{report}/{client_id}": {"GET"},
            "/api/compliance/gst/operational-reports/{report}/{client_id}": {"GET"},
            "/api/compliance/gst/ims/portal-captcha/{client_id}": {"GET"},
            "/api/compliance/gst/ims/portal-captcha": {"GET"},
            "/api/compliance/gst/ims/portal-debug/{client_id}": {"GET"},
            "/api/compliance/gst/ims/portal-debug": {"GET"},
            "/api/compliance/gst/ims/fetch-portal/{client_id}": {"POST"},
            "/api/compliance/gst/ims/fetch-portal": {"POST"},
            "/api/compliance/gst/ims/fetch-portal-interactive/{client_id}": {"POST"},
            "/api/compliance/gst/ims/fetch-portal-interactive": {"POST"},
            "/api/compliance/gst/ims/portal-fetch-requests/{client_id}/{request_id}/download": {"GET"},
            "/api/compliance/gst/ims/portal-fetch-requests/{client_id}": {"GET"},
            "/api/compliance/gst/ims/summary/{client_id}": {"GET"},
            "/api/compliance/gst/ims/records/{client_id}": {"GET"},
            "/api/compliance/gst/ims/export/{client_id}": {"GET"},
            "/api/compliance/gst/ims/records/{client_id}/actions": {"POST"},
            "/api/compliance/gst/ims/push-portal-interactive/{client_id}": {"POST"},
            "/api/compliance/gst/ims/push-portal-interactive": {"POST"},
            "/api/compliance/gst/ims/approvals/{client_id}": {"GET"},
            "/api/compliance/gst/ims/approvals/{client_id}/{approval_id}/decision": {"POST"},
            "/api/compliance/gst/ledgers/{ledger_type}/export/{client_id}/{financial_year_id}": {"GET"},
            "/api/compliance/gst/ledgers/credit/{client_id}/{financial_year_id}": {"GET", "DELETE"},
            "/api/compliance/gst/ledgers/credit/import": {"POST"},
            "/api/compliance/gst/ledgers/credit/freeze/{client_id}/{financial_year_id}": {"PUT"},
            "/api/compliance/gst/ledgers/credit/update/{record_id}": {"PUT"},
            "/api/compliance/gst/ledgers/cash/{client_id}/{financial_year_id}": {"GET", "DELETE"},
            "/api/compliance/gst/ledgers/cash/import": {"POST"},
            "/api/compliance/gst/ledgers/cash/freeze/{client_id}/{financial_year_id}": {"PUT"},
            "/api/compliance/gst/ledgers/cash/update/{record_id}": {"PUT"},
            "/api/compliance/gst/ledgers/liability/{client_id}/{financial_year_id}": {"GET", "DELETE"},
            "/api/compliance/gst/ledgers/controls/{client_id}/{financial_year_id}": {"GET"},
            "/api/compliance/gst/ledgers/liability/import": {"POST"},
            "/api/compliance/gst/ledgers/liability/freeze/{client_id}/{financial_year_id}": {"PUT"},
            "/api/compliance/gst/ledgers/liability/update/{record_id}": {"PUT"},
            "/api/compliance/gst/month-close/{client_id}/period/{return_period}": {"GET"},
            "/api/compliance/gst/month-close/{client_id}/profile": {"PUT"},
            "/api/compliance/gst/month-close/{client_id}/period/{return_period}/gstr1a": {"PUT"},
            "/api/compliance/gst/month-close/{client_id}/period/{return_period}/pmt06": {"PUT"},
            "/api/compliance/gst/month-close/{client_id}/period/{return_period}/approval": {"POST"},
            "/api/compliance/gst/month-close/{client_id}/period/{return_period}/freeze": {"POST"},
            "/api/compliance/gst/month-close/{client_id}/uploads/{upload_id}/rollback-request": {"POST"},
            "/api/compliance/gst/month-close/{client_id}/period/{return_period}/review-pack.xlsx": {"GET"},
            "/api/compliance/gst/month-close/{client_id}/period/{return_period}/review-pack.html": {"GET"},
            "/api/compliance/gst/tagging/gstr1-books/auto-tag/{client_id}": {"POST"},
            "/api/compliance/gst/tagging/gstr1-books/summary/{client_id}": {"GET"},
            "/api/compliance/gst/tagging/gstr1-books/pending/{client_id}": {"GET"},
            "/api/compliance/gst/tagging/gstr1-books/{tag_id}/confirm": {"PATCH"},
            "/api/compliance/gst/tagging/gstr1-books/manual": {"POST"},
            "/api/compliance/gst/tagging/gstr1-books/books-sales/ignore": {"POST"},
            "/api/compliance/gst/tagging/gstr1-books/{tag_id}": {"DELETE"},
            "/api/compliance/gst/tagging/gstr1-books/untagged/{client_id}": {"GET"},
            "/api/compliance/gst/tagging/gstr1-books/tagged/{client_id}": {"GET"},
            "/api/compliance/gst/tagging/gstr1-books/restore-tags/{client_id}": {"POST"},
            "/api/compliance/gst/tagging/gstr1-books/all/{client_id}": {"GET"},
            "/api/compliance/gst/tagging/einvoice-books/auto-tag/{client_id}": {"POST"},
            "/api/compliance/gst/tagging/einvoice-books/summary/{client_id}": {"GET"},
            "/api/compliance/gst/tagging/einvoice-books/pending/{client_id}": {"GET"},
            "/api/compliance/gst/tagging/einvoice-books/{tag_id}/confirm": {"PATCH"},
            "/api/compliance/gst/tagging/einvoice-books/manual": {"POST"},
            "/api/compliance/gst/tagging/einvoice-books/{tag_id}": {"DELETE"},
            "/api/compliance/gst/tagging/einvoice-books/untagged/{client_id}": {"GET"},
            "/api/compliance/gst/tagging/einvoice-books/tagged/{client_id}": {"GET"},
            "/api/compliance/gst/tagging/gstr2b-purchases/auto-tag/{client_id}": {"POST"},
            "/api/compliance/gst/tagging/gstr2b-purchases/summary/{client_id}": {"GET"},
            "/api/compliance/gst/tagging/gstr2b-purchases/pending/{client_id}": {"GET"},
            "/api/compliance/gst/tagging/gstr2b-purchases/{tag_id}/confirm": {"PATCH"},
            "/api/compliance/gst/tagging/gstr2b-purchases/manual": {"POST"},
            "/api/compliance/gst/tagging/gstr2b-purchases/{tag_id}": {"DELETE"},
            "/api/compliance/gst/tagging/gstr2b-purchases/untagged/{client_id}": {"GET"},
            "/api/compliance/gst/tagging/gstr2b-purchases/tagged/{client_id}": {"GET"},
            "/api/compliance/gst/tagging/gstr2b-purchases/restore-tags/{client_id}": {"POST"},
            "/api/compliance/gst/tagging/gstr2b-purchases/all/{client_id}": {"GET"},
            "/api/compliance/gst/tagging/b2c/summary/{client_id}": {"GET"},
            "/api/compliance/gst/tagging/b2c/detailed/{client_id}": {"GET"},
            "/api/compliance/gst/tagging/b2c/tagged/{client_id}": {"GET"},
            "/api/compliance/gst/gstr1/import": {"POST"},
            "/api/compliance/gst/gstr1/client/{client_id}": {"GET"},
            "/api/compliance/gst/gstr1/filing/{client_id}/{return_period}": {"PUT"},
            "/api/compliance/gst/gstr1/client/{client_id}/period/{return_period}": {"DELETE"},
            "/api/compliance/gst/gstr2b/import": {"POST"},
            "/api/compliance/gst/gstr2b/client/{client_id}": {"GET"},
            "/api/compliance/gst/gstr2b/client/{client_id}/period/{return_period}": {"DELETE"},
            "/api/compliance/gst/gstr2b/client/{client_id}/range": {"DELETE"},
            "/api/compliance/gst/gstr2b/client/{client_id}/document-summary": {"GET"},
            "/api/compliance/gst/gstr2b/client/{client_id}/supplier-summary": {"GET"},
            "/api/compliance/gst/gstr2b/{record_id}": {"DELETE"},
            "/api/compliance/gst/gstr3b/import": {"POST"},
            "/api/compliance/gst/gstr3b/client/{client_id}": {"GET"},
            "/api/compliance/gst/gstr3b/client/{client_id}/{return_period}": {"GET"},
            "/api/compliance/gst/gstr3b/toggle-freeze/{client_id}/{return_period}": {"POST"},
            "/api/compliance/gst/gstr3b": {"POST"},
            "/api/compliance/gst/gstr3b/{client_id}/{return_period}": {"DELETE"},
            "/api/compliance/gst/gstr3b/monthly-consolidated/{client_id}": {"GET"},
            "/api/compliance/gst/gstr3b/export/single/{client_id}": {"GET"},
            "/api/compliance/gst/gstr3b/export/monthly/{client_id}": {"GET"},
            "/api/compliance/gst/einvoice/import": {"POST"},
            "/api/compliance/gst/einvoice/client/{client_id}": {"GET"},
            "/api/compliance/gst/einvoice/client/{client_id}/period/{return_period}": {"DELETE"},
            "/api/compliance/gst/einvoice/{record_id}": {"DELETE"},
        }

        self.assertEqual(set(routes), set(expected))
        for path, methods in expected.items():
            self.assertEqual(routes[path], methods, path)

        route_paths = [getattr(route, "path", "") for route in gst_proxy.router.routes]
        self.assertNotIn("/api/compliance/gst", route_paths)
        self.assertNotIn("/api/compliance/gst/{target_path:path}", route_paths)

    def test_sidecar_mounts_are_inventoried(self):
        index_source = COMPLIANCE_GST_INDEX.read_text(encoding="utf-8")
        requires = {
            variable: f"{route_file}.js"
            for variable, route_file in re.findall(
                r"const\s+(\w+)\s*=\s*require\('./routes/([^']+)'\)",
                index_source,
            )
        }
        mounts = []
        for mount, variable in re.findall(r"app\.use\('([^']+)',\s*(\w+)", index_source):
            route_file = requires.get(variable)
            if route_file:
                mounts.append((mount, route_file))

        self.assertEqual(mounts, EXPECTED_SIDECAR_MOUNTS)
        self.assertIn("app.get('/api/health'", index_source)

    def test_sidecar_route_file_endpoint_counts_are_locked(self):
        route_pattern = re.compile(r"router\.(get|post|put|patch|delete|all)\s*\(")
        counts = {}
        for route_file in sorted(COMPLIANCE_GST_ROUTES.glob("*.js")):
            source = route_file.read_text(encoding="utf-8")
            counts[route_file.name] = len(route_pattern.findall(source))

        self.assertEqual(counts, EXPECTED_ENDPOINT_COUNTS_BY_ROUTE_FILE)
        self.assertEqual(sum(counts.values()), 284)

    def test_sidecar_schema_startup_order_is_inventoried(self):
        index_source = COMPLIANCE_GST_INDEX.read_text(encoding="utf-8")
        startup_calls = re.findall(
            r"await\s+(ensure\w+Schema|createBooksImportSchema|runSchemaMigrations)\(",
            index_source,
        )
        self.assertEqual(startup_calls, EXPECTED_SCHEMA_STARTUP_ORDER)

    def test_sidecar_routes_stay_gateway_token_protected(self):
        auth_source = (COMPLIANCE_GST_SERVER / "middleware" / "auth.js").read_text(encoding="utf-8")
        gateway_source = (COMPLIANCE_GST_SERVER / "middleware" / "trustedGateway.js").read_text(encoding="utf-8")

        self.assertIn("isTrustedGatewayRequest(req)", auth_source)
        self.assertIn("ensureGatewayTenantContext(req)", auth_source)
        self.assertIn("x-platform-gateway-token", gateway_source)
        self.assertIn("COMPLIANCE_GST_GATEWAY_TOKEN", gateway_source)

    def test_platform_runtime_no_longer_launches_compliance_gst_sidecar(self):
        start_script = (REPO_ROOT / "start-backends.ps1").read_text(encoding="utf-8")
        stop_script = (REPO_ROOT / "stop-backends.ps1").read_text(encoding="utf-8")
        config_source = (REPO_ROOT / "platform" / "backend" / "app" / "core" / "config.py").read_text(encoding="utf-8")
        env_example = (REPO_ROOT / "platform" / "backend" / ".env.example").read_text(encoding="utf-8")

        for content in (start_script, stop_script, config_source, env_example):
            self.assertNotIn("COMPLIANCE_GST_BASE_URL", content)
            self.assertNotIn("COMPLIANCE_GST_TIMEOUT_SECONDS", content)
            self.assertNotIn("COMPLIANCE_GST_GATEWAY_TOKEN", content)
            self.assertNotIn("5102", content)

        self.assertIn("Compliance GST routes are served by the platform backend", start_script)

    def test_compliance_gst_flyway_draft_covers_native_tables(self):
        migration = REPO_ROOT / "platform" / "backend" / "db" / "migration" / "V6__compliance_gst_tables.sql"
        source = migration.read_text(encoding="utf-8")

        required_tables = {
            "clients",
            "financial_years",
            "client_gstins",
            "uploads",
            "gstr1_data",
            "gstr2b_data",
            "gstr3b_data",
            "e_invoice_data",
            "books_sales",
            "books_purchases",
            "gst_portal_download_files",
            "books_import_batches",
            "ims_actions",
            "credit_ledger",
            "cash_ledger",
            "liability_ledger",
            "gst_month_close_status",
        }
        for table in required_tables:
            self.assertIn(f"CREATE TABLE IF NOT EXISTS {table}", source)

        self.assertIn(
            "UNIQUE (client_id, gstin, financial_year, return_type, return_period, file_name, sha256)",
            source,
        )
        self.assertIn("ALTER TABLE public.%I ADD COLUMN %I %s", source)
        self.assertIn("('gstr1_data', 'workspace_id', 'BIGINT')", source)
        self.assertIn("('gst_month_close_status', 'metadata', 'JSONB NOT NULL DEFAULT ''{}''::jsonb')", source)


if __name__ == "__main__":
    unittest.main()
