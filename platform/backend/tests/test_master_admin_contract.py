import unittest
from pathlib import Path

from app.api import auth, master_admin


def route_methods_by_path(router) -> dict[str, set[str]]:
    paths: dict[str, set[str]] = {}
    for route in router.routes:
        methods = set(getattr(route, "methods", set()) or set())
        path = getattr(route, "path", "")
        paths.setdefault(path, set()).update(methods)
    return paths


class MasterAdminContractTests(unittest.TestCase):
    def test_platform_master_admin_routes_cover_active_frontend_contract(self):
        routes = route_methods_by_path(master_admin.router)

        expected = {
            "/api/master-admin/dashboard": {"GET"},
            "/api/master-admin/licenses": {"GET", "POST"},
            "/api/master-admin/licenses/{license_id}": {"PATCH"},
            "/api/master-admin/users": {"GET", "POST"},
            "/api/master-admin/users/{user_id}": {"GET", "PATCH", "DELETE"},
            "/api/master-admin/users/{user_id}/role": {"POST"},
            "/api/master-admin/users/{user_id}/status": {"POST"},
            "/api/master-admin/modules": {"GET"},
            "/api/master-admin/permissions": {"GET"},
            "/api/master-admin/users/{user_id}/permissions": {"GET", "PUT", "POST", "DELETE"},
            "/api/master-admin/organizations": {"GET", "POST"},
            "/api/master-admin/organizations/{organization_id}/assign-license": {"POST"},
            "/api/master-admin/settings": {"GET"},
        }

        for path, methods in expected.items():
            self.assertIn(path, routes)
            self.assertTrue(methods.issubset(routes[path]), f"{path} missing {methods - routes[path]}")

    def test_platform_master_admin_auth_route_is_canonical(self):
        routes = route_methods_by_path(auth.router)

        self.assertIn("/api/auth/master-admin/login", routes)
        self.assertIn("POST", routes["/api/auth/master-admin/login"])

    def test_master_admin_login_accepts_username_or_email(self):
        repo_root = Path(__file__).resolve().parents[3]
        auth_api = repo_root / "platform" / "backend" / "app" / "api" / "auth.py"
        content = auth_api.read_text(encoding="utf-8")

        self.assertIn("Username or email is required.", content)
        self.assertIn("Invalid username/email or password.", content)
        self.assertNotIn("A valid email is required.", content)

    def test_platform_master_admin_routes_do_not_use_legacy_standalone_prefixes(self):
        for route in master_admin.router.routes:
            path = getattr(route, "path", "")
            self.assertTrue(path.startswith("/api/master-admin"))
            self.assertNotIn("/master-admin/auth", path)

        for route in auth.router.routes:
            path = getattr(route, "path", "")
            self.assertFalse(path.startswith("/master-admin"))

    def test_master_admin_standalone_readme_marks_reference_only_boundary(self):
        repo_root = Path(__file__).resolve().parents[3]
        readme = repo_root / "master_admin" / "README.md"
        content = readme.read_text(encoding="utf-8")

        self.assertIn("Legacy Standalone", content)
        self.assertIn("reference-only", content)
        self.assertIn("http://127.0.0.1:5513/master-admin/login", content)
        self.assertIn("platform/backend", content)
        self.assertIn("Do not migrate", content)

    def test_frontend_single_surface_guard_blocks_standalone_master_admin_source(self):
        repo_root = Path(__file__).resolve().parents[3]
        guard = repo_root / "platform" / "frontend" / "tests" / "edox-jw-single-surface-static.spec.ts"
        content = guard.read_text(encoding="utf-8")

        self.assertIn("STANDALONE_MASTER_ADMIN_ROOT", content)
        self.assertIn("8117", content)
        self.assertIn("5514", content)
        self.assertIn("platform frontend does not import standalone Master Admin app sources", content)


if __name__ == "__main__":
    unittest.main()
