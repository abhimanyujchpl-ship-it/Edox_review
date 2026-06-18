import unittest
from pathlib import Path

from app.modules.external_portals import gst_portal as gst_portal_source
from app.modules.gst_portal.api import gst_proxy


def route_methods_by_path() -> dict[str, set[str]]:
    paths: dict[str, set[str]] = {}
    for route in gst_proxy.router.routes:
        methods = set(getattr(route, "methods", set()) or set())
        path = getattr(route, "path", "")
        paths.setdefault(path, set()).update(methods)
    return paths


class GstPortalRouteRegistrationTests(unittest.TestCase):
    def test_platform_loader_exposes_expected_gst_portal_route_groups(self):
        routes = route_methods_by_path()

        expected = {
            "/api/gst-portal/platform/context": {"GET"},
            "/api/gst-portal/platform/entities": {"GET"},
            "/api/gst-portal/automation/credentials": {"GET", "POST"},
            "/api/gst-portal/session/start-captcha": {"POST"},
            "/api/gst-portal/session/submit-captcha-and-run": {"POST"},
            "/api/gst-portal/notices": {"GET"},
            "/api/gst-portal/notices/fetch": {"POST"},
            "/api/gst-portal/notices/view": {"POST"},
            "/api/gst-portal/payments/challan-history/fetch": {"POST"},
            "/api/gst-portal/payments/challan-history/{client_id}": {"GET"},
            "/api/gst-portal/automation/fetch": {"POST"},
            "/api/gst-portal/automation/history": {"GET"},
            "/api/gst-portal/automation/files": {"GET"},
            "/api/gst-portal/automation/ledgers/fetch": {"POST"},
            "/api/gst-portal/ledgers/electronic-liability-register/fetch": {"POST"},
            "/api/gst-portal/payments/module/bootstrap": {"GET"},
            "/api/gst-portal/payments/module/requests": {"GET", "POST"},
            "/api/gst-portal/payments/approvals": {"GET"},
            "/api/gst-portal/payments/closing": {"GET"},
            "/api/gst-portal/payments/module/excel/import": {"POST"},
        }

        for path, methods in expected.items():
            self.assertIn(path, routes)
            self.assertTrue(methods.issubset(routes[path]), f"{path} missing {methods - routes[path]}")

    def test_gst_portal_routes_stay_under_gst_portal_contract(self):
        for route in gst_proxy.router.routes:
            self.assertTrue(getattr(route, "path", "").startswith("/api/gst-portal"))

    def test_gst_portal_source_is_platform_owned(self):
        source_path = Path(gst_portal_source.__file__).resolve()
        self.assertIn("platform", source_path.parts)
        self.assertIn("backend", source_path.parts)
        self.assertIn("external_portals", source_path.parts)

    def test_current_catch_all_fallback_is_last_for_compatibility(self):
        route_paths = [getattr(route, "path", "") for route in gst_proxy.router.routes]
        self.assertEqual(route_paths[-2:], ["/api/gst-portal", "/api/gst-portal/{target_path:path}"])

    def test_compliance_gst_compatibility_fallback_is_allowlisted(self):
        allowed = [
            "reports/dashboard/123",
            "gstr1/client/123",
            "gstr2b/client/123/supplier-summary",
            "books-import/batch/b1",
            "portal-import/files",
            "reconciliation/sales/123",
            "tagging/gstr1-books/summary/123",
            "uploads/client/123",
            "ledgers/credit/123/2025",
        ]
        blocked = [
            "",
            "unknown/path",
            "../reports/dashboard/123",
            "%2e%2e/reports/dashboard/123",
            "automation/not-registered",
            "session/not-registered",
            "platform/not-registered",
            "notices/not-registered",
            "payments/not-registered",
            "ledgers/electronic-liability-register/not-registered",
        ]

        for path in allowed:
            self.assertTrue(gst_portal_source._is_compliance_gst_compatibility_path(path), path)
        for path in blocked:
            self.assertFalse(gst_portal_source._is_compliance_gst_compatibility_path(path), path)

    def test_compliance_gst_compatibility_prefixes_stay_narrow(self):
        prefixes = list(gst_portal_source.COMPLIANCE_GST_COMPATIBILITY_PREFIXES)

        expected_prefixes = {
            "advanced-reports/",
            "books/",
            "books-import/",
            "clients/",
            "core-reports/",
            "einvoice/",
            "gstr1/",
            "gstr2b/",
            "gstr3b/",
            "ims/",
            "ledgers/",
            "operational-reports/",
            "portal-import/",
            "reconciliation/",
            "reports/",
            "tagging/",
            "uploads/",
        }
        self.assertEqual(set(prefixes), expected_prefixes)
        self.assertEqual(len(prefixes), len(expected_prefixes))
        for prefix in prefixes:
            self.assertTrue(prefix.endswith("/"), prefix)
            self.assertFalse(prefix.startswith("/"), prefix)
            self.assertEqual(prefix, prefix.lower())
            self.assertNotIn("..", prefix)

        native_prefixes = {
            "automation/",
            "notices/",
            "payments/",
            "platform/",
            "session/",
        }
        self.assertTrue(native_prefixes.isdisjoint(prefixes))

    def test_legacy_gst_portal_backend_source_is_shim_only(self):
        repo_root = Path(__file__).resolve().parents[3]
        legacy_source = repo_root / "modules" / "gst portal" / "backend" / "gst_proxy.py"
        content = legacy_source.read_text(encoding="utf-8")

        self.assertIn("app.modules.external_portals.gst_portal", content)
        self.assertNotIn("APIRouter", content)
        self.assertLessEqual(len(content.splitlines()), 8)


if __name__ == "__main__":
    unittest.main()
