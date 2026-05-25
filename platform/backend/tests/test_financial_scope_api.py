import os
import tempfile
import unittest
from datetime import date
from unittest.mock import patch

from fastapi import FastAPI
from fastapi.testclient import TestClient
from sqlalchemy import create_engine
from sqlalchemy.orm import sessionmaker

from app.core.database import get_db
from app.core.security import LocalAuthUser, get_current_user
from app.models.company import Company
from app.models.financial import FinancialPeriod
from app.models.tenancy import EntityBook, EntityBranch, EntityGstin, TenantGroup, WorkspaceLicense
from app.modules.finance_reporting.api import financials as financials_api


class FinancialScopeApiTests(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        db_file = tempfile.NamedTemporaryFile(prefix="financial_scope_api_", suffix=".db", delete=False)
        cls._db_path = db_file.name
        db_file.close()

        cls._engine = create_engine(
            f"sqlite:///{cls._db_path}",
            connect_args={"check_same_thread": False},
        )
        cls._SessionLocal = sessionmaker(autocommit=False, autoflush=False, bind=cls._engine)

        WorkspaceLicense.__table__.create(bind=cls._engine, checkfirst=True)
        TenantGroup.__table__.create(bind=cls._engine, checkfirst=True)
        Company.__table__.create(bind=cls._engine, checkfirst=True)
        FinancialPeriod.__table__.create(bind=cls._engine, checkfirst=True)
        EntityBranch.__table__.create(bind=cls._engine, checkfirst=True)
        EntityGstin.__table__.create(bind=cls._engine, checkfirst=True)
        EntityBook.__table__.create(bind=cls._engine, checkfirst=True)
        cls._seed_scope_fixture()

        app = FastAPI()
        app.include_router(financials_api.router)

        def _override_get_db():
            db = cls._SessionLocal()
            try:
                yield db
            finally:
                db.close()

        def _override_get_current_user():
            return LocalAuthUser(
                id=1,
                username="tester",
                email="tester@example.com",
                full_name="Scope Tester",
                role="admin",
                is_active=True,
            )

        app.dependency_overrides[get_db] = _override_get_db
        app.dependency_overrides[get_current_user] = _override_get_current_user

        cls.client = TestClient(app)

    @classmethod
    def tearDownClass(cls):
        cls._engine.dispose()
        if cls._db_path and os.path.exists(cls._db_path):
            os.remove(cls._db_path)

    @classmethod
    def _seed_scope_fixture(cls):
        db = cls._SessionLocal()
        try:
            workspace = WorkspaceLicense(license_name="Test Workspace", owner_username="tester", is_active=True)
            db.add(workspace)
            db.flush()

            tenant_group = TenantGroup(
                workspace_id=workspace.id,
                name="Test Group",
                series_code="TST",
                is_active=True,
            )
            db.add(tenant_group)
            db.flush()

            company = Company(
                workspace_id=workspace.id,
                group_id=tenant_group.id,
                display_name="ABC Private Limited",
                tally_company_name="ABC Pvt Ltd",
                is_active=True,
            )
            db.add(company)
            db.flush()

            period = FinancialPeriod(
                company_id=company.id,
                name="FY 2025-26",
                start_date=date(2025, 4, 1),
                end_date=date(2026, 3, 31),
                is_audited=False,
                status="draft",
            )
            db.add(period)
            db.flush()

            branch_a = EntityBranch(entity_id=company.id, branch_name="Mumbai HO", is_primary=True, is_active=True)
            branch_b = EntityBranch(entity_id=company.id, branch_name="Delhi Office", is_primary=False, is_active=True)
            db.add_all([branch_a, branch_b])
            db.flush()

            gstin_a = EntityGstin(
                entity_id=company.id,
                gstin="27AABCA1234F1Z5",
                pan="AABCA1234F",
                state_code="27",
                state_name="Maharashtra",
                is_active=True,
            )
            gstin_b = EntityGstin(
                entity_id=company.id,
                gstin="07AABCA1234F1Z2",
                pan="AABCA1234F",
                state_code="07",
                state_name="Delhi",
                is_active=True,
            )
            db.add_all([gstin_a, gstin_b])
            db.flush()

            book_a = EntityBook(entity_id=company.id, book_name="Maharashtra Books", is_primary=True, is_active=True)
            book_b = EntityBook(entity_id=company.id, book_name="Delhi Books", is_primary=False, is_active=True)
            db.add_all([book_a, book_b])
            db.flush()

            cls.period_id = int(period.id)
            cls.valid_branch_id = int(branch_a.id)
            cls.valid_gstin_id = int(gstin_a.id)
            cls.valid_book_id = int(book_a.id)
            cls.invalid_scope_id = 999999

            db.commit()
        finally:
            db.close()

    def test_preview_scope_filters_are_forwarded_and_reflected(self):
        def _fake_preview(
            _db,
            period_id,
            standard="schedule_iii",
            *,
            branch_id=None,
            entity_gstin_id=None,
            entity_book_id=None,
            trial_balance_id=None,
        ):
            total_lines = 2 if branch_id is None else 1
            return {
                "period": {"id": period_id, "name": "FY 2025-26", "start": "2025-04-01", "end": "2026-03-31"},
                "standard": standard,
                "total_ledgers": 2,
                "total_voucher_lines": total_lines,
                "scope": {
                    "branch_id": branch_id,
                    "entity_gstin_id": entity_gstin_id,
                    "entity_book_id": entity_book_id,
                },
                "mapped": [],
                "unmapped": [],
            }

        with patch.object(financials_api, "get_computation_preview", side_effect=_fake_preview):
            base = self.client.get(
                f"/api/financials/periods/{self.period_id}/preview",
                params={"standard": "schedule_iii"},
            )
            scoped = self.client.get(
                f"/api/financials/periods/{self.period_id}/preview",
                params={
                    "standard": "schedule_iii",
                    "branch_id": self.valid_branch_id,
                    "entity_gstin_id": self.valid_gstin_id,
                    "entity_book_id": self.valid_book_id,
                },
            )

        self.assertEqual(base.status_code, 200, base.text)
        self.assertEqual(scoped.status_code, 200, scoped.text)

        base_payload = base.json()
        scoped_payload = scoped.json()

        self.assertEqual(base_payload["scope"]["branch_id"], None)
        self.assertEqual(base_payload["total_voucher_lines"], 2)
        self.assertEqual(scoped_payload["scope"]["branch_id"], self.valid_branch_id)
        self.assertEqual(scoped_payload["scope"]["entity_gstin_id"], self.valid_gstin_id)
        self.assertEqual(scoped_payload["scope"]["entity_book_id"], self.valid_book_id)
        self.assertEqual(scoped_payload["total_voucher_lines"], 1)

    def test_monthly_scope_filters_are_forwarded_and_reflected(self):
        def _fake_monthly(
            _db,
            period_id,
            standard="schedule_iii",
            *,
            range_start=None,
            range_end=None,
            period_name=None,
            branch_id=None,
            entity_gstin_id=None,
            entity_book_id=None,
        ):
            base_amount = 400.0 if branch_id is None else 150.0
            return {
                "months": ["Apr 2025"],
                "profit_loss": [
                    {
                        "label": "Revenue from operations",
                        "section": "revenue",
                        "note_ref": "24",
                        "is_total": False,
                        "is_heading": False,
                        "monthly": [base_amount],
                        "total": base_amount,
                    }
                ],
                "balance_sheet": [],
                "cash_flow": [],
                "changes_in_equity": [],
                "notes": [],
                "period": {
                    "id": period_id,
                    "name": period_name or "FY 2025-26",
                    "start": str(range_start or "2025-04-01"),
                    "end": str(range_end or "2026-03-31"),
                },
                "scope": {
                    "branch_id": branch_id,
                    "entity_gstin_id": entity_gstin_id,
                    "entity_book_id": entity_book_id,
                },
            }

        with patch.object(financials_api, "compute_monthly", side_effect=_fake_monthly):
            base = self.client.get(
                f"/api/financials/periods/{self.period_id}/monthly",
                params={"standard": "schedule_iii"},
            )
            scoped = self.client.get(
                f"/api/financials/periods/{self.period_id}/monthly",
                params={
                    "standard": "schedule_iii",
                    "branch_id": self.valid_branch_id,
                    "entity_gstin_id": self.valid_gstin_id,
                    "entity_book_id": self.valid_book_id,
                },
            )

        self.assertEqual(base.status_code, 200, base.text)
        self.assertEqual(scoped.status_code, 200, scoped.text)

        base_payload = base.json()
        scoped_payload = scoped.json()

        self.assertEqual(base_payload["scope"]["branch_id"], None)
        self.assertEqual(base_payload["profit_loss"][0]["total"], 400.0)
        self.assertEqual(scoped_payload["scope"]["branch_id"], self.valid_branch_id)
        self.assertEqual(scoped_payload["scope"]["entity_gstin_id"], self.valid_gstin_id)
        self.assertEqual(scoped_payload["scope"]["entity_book_id"], self.valid_book_id)
        self.assertEqual(scoped_payload["profit_loss"][0]["total"], 150.0)

    def test_invalid_scope_is_rejected(self):
        preview = self.client.get(
            f"/api/financials/periods/{self.period_id}/preview",
            params={"standard": "schedule_iii", "branch_id": self.invalid_scope_id},
        )
        monthly = self.client.get(
            f"/api/financials/periods/{self.period_id}/monthly",
            params={"standard": "schedule_iii", "entity_book_id": self.invalid_scope_id},
        )

        self.assertEqual(preview.status_code, 400, preview.text)
        self.assertIn("does not belong to selected entity", preview.text)
        self.assertEqual(monthly.status_code, 400, monthly.text)
        self.assertIn("does not belong to selected entity", monthly.text)


if __name__ == "__main__":
    unittest.main()
