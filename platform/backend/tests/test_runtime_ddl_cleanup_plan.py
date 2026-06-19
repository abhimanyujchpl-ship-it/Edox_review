import re
import unittest
from pathlib import Path


DDL_PATTERNS = (
    re.compile(r"\bCREATE\s+TABLE\b", re.IGNORECASE),
    re.compile(r"\bALTER\s+TABLE\b", re.IGNORECASE),
    re.compile(r"\bCREATE\s+(?:UNIQUE\s+)?INDEX\b", re.IGNORECASE),
    re.compile(r"\bmetadata\.create_all\b", re.IGNORECASE),
    re.compile(r"\bBase\.metadata\.create_all\b", re.IGNORECASE),
)


class RuntimeDdlCleanupPlanTests(unittest.TestCase):
    @classmethod
    def setUpClass(cls) -> None:
        cls.repo_root = Path(__file__).resolve().parents[3]
        cls.plan = (cls.repo_root / "docs" / "runtime-ddl-cleanup-plan.md").read_text(
            encoding="utf-8"
        )

    def _runtime_ddl_sources(self) -> list[str]:
        sources: list[str] = []
        for root in (
            self.repo_root / "platform" / "backend" / "app",
            self.repo_root / "platform" / "backend" / "scripts",
        ):
            for path in root.rglob("*.py"):
                content = path.read_text(encoding="utf-8", errors="ignore")
                if any(pattern.search(content) for pattern in DDL_PATTERNS):
                    sources.append(path.relative_to(self.repo_root).as_posix())
        return sorted(sources)

    def test_plan_mentions_each_current_platform_runtime_ddl_source_file(self):
        sources = self._runtime_ddl_sources()

        self.assertEqual(
            sources,
            [
                "platform/backend/app/main.py",
                "platform/backend/app/modules/compliance/services/form26as_state.py",
                "platform/backend/app/modules/external-connectors/services/income_tax_service.py",
                "platform/backend/app/modules/external-connectors/services/traces_service.py",
                "platform/backend/app/modules/finance_reporting/api/retail_mis.py",
                "platform/backend/scripts/init_db_schema.py",
            ],
        )
        for source in sources:
            self.assertIn(source, self.plan)

    def test_plan_keeps_java_runtime_ddl_boundary_explicit(self):
        required_phrases = [
            "Do not add new runtime",
            "metadata.create_all",
            "Move server-owned persistence to an External Connectors Flyway migration",
            "minimal Flyway migration for the JSONB state table",
            "Do not remove `Base.metadata.create_all` globally",
            "use `V7+` for new migrations",
        ]

        for phrase in required_phrases:
            self.assertIn(phrase, self.plan)

    def test_plan_points_go7_to_payroll_constraint_cleanup(self):
        self.assertIn("Go 7", self.plan)
        self.assertIn("docs/payroll-data-cleanup-before-constraints.md", self.plan)
        self.assertIn("business confirmation for remap/delete decisions", self.plan)
        self.assertIn("hard Payroll foreign keys remain blocked", self.plan)


if __name__ == "__main__":
    unittest.main()
