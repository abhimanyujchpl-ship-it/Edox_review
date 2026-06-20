import unittest
from pathlib import Path


class FlywaySchemaOwnershipInventoryTests(unittest.TestCase):
    @classmethod
    def setUpClass(cls) -> None:
        cls.repo_root = Path(__file__).resolve().parents[3]
        cls.inventory = (
            cls.repo_root / "docs" / "flyway-schema-ownership-inventory.md"
        ).read_text(encoding="utf-8")

    def test_inventory_mentions_all_current_flyway_drafts(self):
        migration_dir = self.repo_root / "platform" / "backend" / "db" / "migration"
        migration_files = sorted(path.name for path in migration_dir.glob("V*.sql"))

        self.assertGreaterEqual(len(migration_files), 3)
        for migration_file in migration_files:
            self.assertIn(migration_file, self.inventory)

    def test_inventory_covers_java_readiness_domain_buckets(self):
        required_domains = [
            "Core/Auth/Tenancy/Master Admin",
            "Accounting/Books/Finance Reporting",
            "TEAM",
            "Tracker",
            "Payroll",
            "26AS",
            "GST Portal",
            "Compliance GST",
            "Compliance TDS",
            "External Connectors",
            "Automation Agent",
            "Sync/Collector",
        ]

        for domain in required_domains:
            self.assertIn(domain, self.inventory)

    def test_inventory_covers_runtime_ddl_source_files(self):
        required_sources = [
            "platform/backend/app/main.py",
            "platform/backend/scripts/init_db_schema.py",
            "platform/backend/app/modules/external-connectors/services/traces_service.py",
            "platform/backend/app/modules/external-connectors/services/income_tax_service.py",
            "platform/backend/app/modules/compliance/services/form26as_state.py",
            "platform/backend/app/modules/finance_reporting/api/retail_mis.py",
        ]

        for source in required_sources:
            self.assertIn(source, self.inventory)

    def test_inventory_keeps_go6_runtime_ddl_boundary_explicit(self):
        self.assertIn("baselineOnMigrate=true", self.inventory)
        self.assertIn("Go 6", self.inventory)
        self.assertIn("Runtime DDL Still Present", self.inventory)
        self.assertIn("No Java Spring Boot table should be created through application startup code", self.inventory)


if __name__ == "__main__":
    unittest.main()
