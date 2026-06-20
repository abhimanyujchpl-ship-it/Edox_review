import unittest
from pathlib import Path


class JavaSpringBootHandoffTests(unittest.TestCase):
    @classmethod
    def setUpClass(cls) -> None:
        cls.repo_root = Path(__file__).resolve().parents[3]
        cls.handoff = (
            cls.repo_root / "docs" / "java-spring-boot-handoff.md"
        ).read_text(encoding="utf-8")

    def test_handoff_links_required_readiness_inputs(self):
        required_docs = [
            "docs/backend-consolidation-map.md",
            "docs/single-frontend-backend-migration.md",
            "docs/java-api-contract-readiness.md",
            "docs/java-go21-final-handoff.md",
            "docs/flyway-schema-ownership-inventory.md",
            "docs/runtime-ddl-cleanup-plan.md",
            "docs/flyway-baseline-decision.md",
            "docs/payroll-data-cleanup-before-constraints.md",
            "docs/external-connectors-traces-audit.md",
            "docs/master-admin-parity-audit.md",
            "docs/flyway-validation-tracker-payroll.md",
            "docs/flyway-validation-compliance-gst.md",
        ]

        for doc in required_docs:
            self.assertTrue((self.repo_root / doc).exists(), doc)
            self.assertIn(doc, self.handoff)

    def test_foundation_scope_keeps_java_parallel_before_cutover(self):
        required_phrases = [
            "Build Java in parallel first",
            "`8126`",
            "`8116`",
            "Spring Boot backend",
            "baselineOnMigrate",
            "baseline version `1`",
            "`x-license-id`",
            "FastAPI running as the source of truth",
            "No frontend cutover",
        ]

        for phrase in required_phrases:
            self.assertIn(phrase, self.handoff)

    def test_domain_order_covers_all_java_migration_buckets(self):
        required_domains = [
            "Core platform/auth/tenancy/Master Admin",
            "Tracker",
            "Accounting/Books/KYC/Reports/Finance Reporting",
            "26AS",
            "GST Portal",
            "Payroll",
            "Compliance TDS",
            "External Connectors",
            "Automation Agent and Sync/Collector APIs",
            "Compliance GST",
        ]

        for domain in required_domains:
            self.assertIn(domain, self.handoff)

    def test_open_risks_keep_blockers_explicit(self):
        required_phrases = [
            "Payroll orphan company references",
            "Hard Payroll company FKs remain blocked",
            "Runtime DDL still exists",
            "26AS relational split remains pending",
            "GST Portal state is Java-owned but not applied to shared DB",
            "TRACES automation is a workstation/browser boundary",
            "Spring Boot must not auto-start Node/Playwright",
            "Compliance GST is large",
            "Domain-specific file/download storage paths",
            "Auth and license context parity",
            "Existing database baseline",
        ]

        for phrase in required_phrases:
            self.assertIn(phrase, self.handoff)

    def test_cutover_rules_preserve_single_surface_and_secret_boundary(self):
        required_phrases = [
            "Frontend API URLs do not change",
            "FastAPI remains the rollback path",
            "Legacy sidecar ports remain blocked from browser code",
            "No `.env` or local secret file is committed",
            "platform/backend/tests/test_java_api_contract_readiness.py",
            "platform/backend/tests/test_java_spring_boot_handoff.py",
            "frontend single-surface static guard passes",
        ]

        for phrase in required_phrases:
            self.assertIn(phrase, self.handoff)


if __name__ == "__main__":
    unittest.main()
