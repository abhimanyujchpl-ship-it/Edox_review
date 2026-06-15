import os
import tempfile
import unittest

from fastapi import FastAPI
from fastapi.testclient import TestClient
from sqlalchemy import create_engine
from sqlalchemy.orm import sessionmaker

from app.api import companies as companies_api
from app.core.database import get_db
from app.core.security import LocalAuthUser, get_current_user
from app.models.company import Company
from app.models.tenancy import EntityBook, EntityBranch, EntityGstin, TenantGroup, WorkspaceLicense, WorkspaceUserAccess


class CompanyGstinScopeTests(unittest.TestCase):
    def setUp(self):
        db_file = tempfile.NamedTemporaryFile(prefix="company_gstin_scope_", suffix=".db", delete=False)
        self._db_path = db_file.name
        db_file.close()

        self._engine = create_engine(
            f"sqlite:///{self._db_path}",
            connect_args={"check_same_thread": False},
        )
        self._SessionLocal = sessionmaker(autocommit=False, autoflush=False, bind=self._engine)

        WorkspaceLicense.__table__.create(bind=self._engine, checkfirst=True)
        WorkspaceUserAccess.__table__.create(bind=self._engine, checkfirst=True)
        TenantGroup.__table__.create(bind=self._engine, checkfirst=True)
        Company.__table__.create(bind=self._engine, checkfirst=True)
        EntityBranch.__table__.create(bind=self._engine, checkfirst=True)
        EntityBook.__table__.create(bind=self._engine, checkfirst=True)
        EntityGstin.__table__.create(bind=self._engine, checkfirst=True)
        self._seed_workspaces()

        app = FastAPI()
        app.include_router(companies_api.router)

        def _override_get_db():
            db = self._SessionLocal()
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
                license_id=1,
                workspace_id=1,
                license_is_active=True,
            )

        app.dependency_overrides[get_db] = _override_get_db
        app.dependency_overrides[get_current_user] = _override_get_current_user
        self.client = TestClient(app)

    def tearDown(self):
        self._engine.dispose()
        if self._db_path and os.path.exists(self._db_path):
            os.remove(self._db_path)

    def _seed_workspaces(self):
        db = self._SessionLocal()
        try:
            workspace_a = WorkspaceLicense(license_name="License A", owner_username="tester", is_active=True)
            workspace_b = WorkspaceLicense(license_name="License B", owner_username="tester", is_active=True)
            db.add_all([workspace_a, workspace_b])
            db.flush()
            db.add_all(
                [
                    WorkspaceUserAccess(user_id=1, workspace_id=workspace_a.id, is_active=True),
                    WorkspaceUserAccess(user_id=1, workspace_id=workspace_b.id, is_active=True),
                ]
            )
            db.commit()
        finally:
            db.close()

    @staticmethod
    def _company_payload(name: str) -> dict:
        return {
            "display_name": name,
            "tally_company_name": name,
            "tally_host": "localhost",
            "tally_port": 9000,
        }

    def _create_company(self, workspace_id: int, name: str) -> int:
        response = self.client.post(
            "/api/companies",
            json={**self._company_payload(name), "workspace_id": workspace_id},
        )
        self.assertEqual(response.status_code, 200, response.text)
        return int(response.json()["id"])

    def test_same_gstin_is_allowed_in_different_licenses_but_not_same_license(self):
        gstin = "27AABCA1234F1Z5"
        company_a = self._create_company(1, "Alpha Pvt Ltd")
        company_b = self._create_company(2, "Beta Pvt Ltd")

        first = self.client.post(
            f"/api/companies/{company_a}/gstins",
            headers={"x-workspace-id": "1"},
            json={"gstin": gstin},
        )
        self.assertEqual(first.status_code, 200, first.text)

        same_other_license = self.client.post(
            f"/api/companies/{company_b}/gstins",
            headers={"x-workspace-id": "2"},
            json={"gstin": gstin},
        )
        self.assertEqual(same_other_license.status_code, 200, same_other_license.text)

        duplicate_same_license = self.client.post(
            f"/api/companies/{company_a}/gstins",
            headers={"x-workspace-id": "1"},
            json={"gstin": gstin},
        )
        self.assertEqual(duplicate_same_license.status_code, 400)
        self.assertEqual(duplicate_same_license.json()["detail"], "GSTIN already exists for this license")

    def test_company_creation_uses_license_scoped_gstin_uniqueness(self):
        gstin = "29AABCA1234F1Z5"

        first = self.client.post(
            "/api/companies",
            json={**self._company_payload("Alpha With GSTIN"), "workspace_id": 1, "gstin": gstin},
        )
        self.assertEqual(first.status_code, 200, first.text)

        same_other_license = self.client.post(
            "/api/companies",
            json={**self._company_payload("Beta With GSTIN"), "workspace_id": 2, "gstin": gstin},
        )
        self.assertEqual(same_other_license.status_code, 200, same_other_license.text)

        duplicate_same_license = self.client.post(
            "/api/companies",
            json={**self._company_payload("Gamma Duplicate GSTIN"), "workspace_id": 1, "gstin": gstin},
        )
        self.assertEqual(duplicate_same_license.status_code, 400)
        self.assertEqual(duplicate_same_license.json()["detail"], "GSTIN already exists for this license")


if __name__ == "__main__":
    unittest.main()
