import unittest
from pathlib import Path


class JavaGo21FinalHandoffTests(unittest.TestCase):
    @classmethod
    def setUpClass(cls) -> None:
        cls.repo_root = Path(__file__).resolve().parents[3]
        cls.handoff = (
            cls.repo_root / "docs" / "java-go21-final-handoff.md"
        ).read_text(encoding="utf-8")
        cls.backend_map = (
            cls.repo_root / "docs" / "backend-consolidation-map.md"
        ).read_text(encoding="utf-8")
        cls.single_surface = (
            cls.repo_root / "docs" / "single-frontend-backend-migration.md"
        ).read_text(encoding="utf-8")
        cls.java_handoff = (
            cls.repo_root / "docs" / "java-spring-boot-handoff.md"
        ).read_text(encoding="utf-8")

    def test_final_handoff_records_runtime_surfaces(self):
        required_phrases = [
            "`platform/frontend` remains the only browser surface",
            "`platform/backend` remains available",
            "`platform/java-backend` runs",
            "`8126`",
            "`8116`",
            "`5513`",
            "same `/api/*` route surface",
        ]

        for phrase in required_phrases:
            self.assertIn(phrase, self.handoff)

    def test_final_handoff_keeps_rollback_and_flyway_boundaries(self):
        required_phrases = [
            "This is a local handoff, not a forced production retirement of Python",
            "Rollback the single frontend to Python",
            "run_frontend_5513_python.ps1",
            "run_frontend_5513_java.ps1",
            "Only run Flyway on an approved cloned database",
            "run_java_backend_8126.ps1 -EnableFlyway",
            "Do not run Flyway against the shared/current database",
        ]

        for phrase in required_phrases:
            self.assertIn(phrase, self.handoff)

    def test_final_handoff_keeps_workstation_agents_external(self):
        required_phrases = [
            "Collector",
            "Tally",
            "browser automation",
            "CAPTCHA",
            "OTP",
            "portal-visible automation",
            "outside Spring Boot",
        ]

        for phrase in required_phrases:
            self.assertIn(phrase, self.handoff)

    def test_final_handoff_lists_java_flyway_ownership(self):
        required_migrations = [
            "V2__tracker_tables.sql",
            "V3__payroll_tables.sql",
            "V6__compliance_gst_tables.sql",
            "V7__compliance_26as_state.sql",
            "V8__gst_portal_state.sql",
            "V9__external_connectors_and_tds_state.sql",
            "V10__workstation_agent_state.sql",
        ]

        for migration in required_migrations:
            self.assertIn(migration, self.handoff)
            self.assertTrue(
                (
                    self.repo_root
                    / "platform"
                    / "java-backend"
                    / "src"
                    / "main"
                    / "resources"
                    / "db"
                    / "migration"
                    / migration
                ).exists(),
                migration,
            )

    def test_linked_docs_reference_go21_handoff(self):
        for content in [self.backend_map, self.single_surface, self.java_handoff]:
            self.assertIn("docs/java-go21-final-handoff.md", content)
            self.assertIn("8126", content)
            self.assertIn("8116", content)


if __name__ == "__main__":
    unittest.main()
