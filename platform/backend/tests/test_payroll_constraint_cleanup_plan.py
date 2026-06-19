import unittest
from pathlib import Path


class PayrollConstraintCleanupPlanTests(unittest.TestCase):
    @classmethod
    def setUpClass(cls) -> None:
        cls.repo_root = Path(__file__).resolve().parents[3]
        cls.plan = (
            cls.repo_root / "docs" / "payroll-data-cleanup-before-constraints.md"
        ).read_text(encoding="utf-8")

    def test_plan_records_current_payroll_orphan_audit(self):
        required_phrases = [
            "Audit date: 2026-06-19",
            "No database writes were made",
            "`company_count` | `30`",
            "Payroll rows with non-null `entity_id` | `331`",
            "`payroll_master_records`",
            "`16` | `8` | `8`",
            "`17` | `1` | `1`",
            "`18` | `1` | `1`",
            "`6 employee_category`, `1 leave_general_settings`, `1 payroll_user`",
        ]

        for phrase in required_phrases:
            self.assertIn(phrase, self.plan)

    def test_plan_blocks_hard_fk_until_audit_is_clean(self):
        required_phrases = [
            "Do not add hard foreign keys",
            "tools\\audit_payroll_entity_scope.py",
            "Soft-deleting the rows alone is not enough",
            "Only then add hard foreign keys in a new Flyway migration",
        ]

        for phrase in required_phrases:
            self.assertIn(phrase, self.plan)

    def test_payroll_flyway_draft_does_not_enforce_company_fk_yet(self):
        migration = (
            self.repo_root
            / "platform"
            / "backend"
            / "db"
            / "migration"
            / "V3__payroll_tables.sql"
        ).read_text(encoding="utf-8").lower()

        self.assertIn("create table if not exists payroll_master_records", migration)
        self.assertIn("entity_id integer not null", migration)
        self.assertNotIn("references companies", migration)
        self.assertNotIn("foreign key (entity_id)", migration)

    def test_audit_tool_remains_read_only(self):
        tool = (
            self.repo_root / "platform" / "backend" / "tools" / "audit_payroll_entity_scope.py"
        ).read_text(encoding="utf-8").upper()

        self.assertIn("SELECT COUNT(*) FROM COMPANIES", tool)
        self.assertIn("INFORMATION_SCHEMA.COLUMNS", tool)
        self.assertIn("MISSING_MASTER_TYPES", tool)
        self.assertNotIn("UPDATE ", tool)
        self.assertNotIn("DELETE ", tool)
        self.assertNotIn("INSERT ", tool)


if __name__ == "__main__":
    unittest.main()
