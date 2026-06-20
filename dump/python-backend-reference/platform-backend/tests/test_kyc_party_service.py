import os
import tempfile
import unittest
from datetime import date, datetime, timezone
from types import SimpleNamespace

from fastapi import HTTPException
from sqlalchemy import create_engine
from sqlalchemy.orm import sessionmaker

from app.modules.compliance.api.gst_proxy import ScopeSnapshot, _iter_party_like_rows, _seed_gst_kyc_from_rows
from app.modules.compliance.services.gst_books_connector import _seed_kyc_parties
from app.models.company import Company
from app.models.kyc import KycParty
from app.models.masters import LedgerMaster
from app.models.raw_xml import RawXmlStore
from app.models.sync import SyncOfflineSource, SyncRun
from app.models.tenancy import EntityBook, EntityBranch, EntityGstin, TenantGroup, WorkspaceLicense
from app.models.user import GlobalUser
from app.models.voucher import VoucherHeader
from app.services.kyc_backfill import backfill_kyc_parties
from app.services.kyc_party import assert_kyc_parties_usable, party_missing_fields, party_status, seed_kyc_party


class KycPartyServiceTests(unittest.TestCase):
    def setUp(self):
        db_file = tempfile.NamedTemporaryFile(prefix="kyc_party_service_", suffix=".db", delete=False)
        self._db_path = db_file.name
        db_file.close()
        self._engine = create_engine(
            f"sqlite:///{self._db_path}",
            connect_args={"check_same_thread": False},
        )
        self._SessionLocal = sessionmaker(autocommit=False, autoflush=False, bind=self._engine, expire_on_commit=False)
        for table in (
            GlobalUser.__table__,
            WorkspaceLicense.__table__,
            TenantGroup.__table__,
            Company.__table__,
            EntityBranch.__table__,
            EntityGstin.__table__,
            EntityBook.__table__,
            SyncOfflineSource.__table__,
            SyncRun.__table__,
            RawXmlStore.__table__,
            LedgerMaster.__table__,
            VoucherHeader.__table__,
            KycParty.__table__,
        ):
            table.create(bind=self._engine, checkfirst=True)

    def tearDown(self):
        self._engine.dispose()
        if self._db_path and os.path.exists(self._db_path):
            os.remove(self._db_path)

    def _seed_company(self, db, *, voucher_type_category_map=None) -> Company:
        workspace = WorkspaceLicense(license_name="KYC Test License", owner_username="tester", is_active=True)
        db.add(workspace)
        db.flush()
        company = Company(
            workspace_id=workspace.id,
            display_name="KYC Test Entity",
            tally_company_name="KYC Test Entity",
            voucher_type_category_map=voucher_type_category_map or {},
            is_active=True,
        )
        db.add(company)
        db.commit()
        db.refresh(company)
        return company

    def test_imported_party_needs_review_but_does_not_block_when_mandatory_fields_exist(self):
        db = self._SessionLocal()
        try:
            company = self._seed_company(db)
            row = seed_kyc_party(
                db,
                workspace_id=int(company.workspace_id),
                entity_id=int(company.id),
                party_type="vendor",
                legal_name="Acme Supplies",
                gstin="29ABCDE1234F1Z5",
                source="gstr2b",
                source_reference="gstr2b:INV-1",
            )
            db.commit()

            self.assertEqual("needs_review", party_status(row))
            self.assertEqual([], party_missing_fields(row))
            assert_kyc_parties_usable(db, usage_label="Purchase ITC reconciliation", parties=[row])

            row.reviewed_at = datetime.now(timezone.utc)
            db.add(row)
            db.commit()
            self.assertEqual("complete", party_status(row))
            assert_kyc_parties_usable(db, usage_label="Purchase ITC reconciliation", parties=[row])
        finally:
            db.close()

    def test_party_blocks_when_mandatory_identity_is_missing(self):
        db = self._SessionLocal()
        try:
            company = self._seed_company(db)
            row = seed_kyc_party(
                db,
                workspace_id=int(company.workspace_id),
                entity_id=int(company.id),
                party_type="customer",
                legal_name="Retail Receivables",
                state="Karnataka",
                source="sales_import",
                source_reference="voucher:INV-1",
            )
            db.commit()

            self.assertEqual("incomplete", party_status(row))
            with self.assertRaises(HTTPException) as exc:
                assert_kyc_parties_usable(
                    db,
                    usage_label="Books Sales connector import",
                    parties=[row, row, row],
                )
            self.assertEqual(409, exc.exception.status_code)
            self.assertEqual("kyc_party_blocked", exc.exception.detail["code"])
            self.assertEqual(1, exc.exception.detail["blocked_count"])
            self.assertEqual(1, len(exc.exception.detail["blocked_parties"]))
            self.assertIn("GSTIN or PAN", exc.exception.detail["blocked_parties"][0]["missing_fields"])
            self.assertTrue(exc.exception.detail["review_links"][0]["url"].startswith("/module/kyc/customers?"))
        finally:
            db.close()

    def test_books_connector_import_seeds_incomplete_kyc_without_blocking(self):
        db = self._SessionLocal()
        try:
            company = self._seed_company(db)
            for voucher_id, module, party_name in (
                (101, "sales", "Retail Walkin Customer"),
                (102, "purchases", "Murugesh and Co"),
            ):
                with self.subTest(module=module):
                    voucher = SimpleNamespace(
                        id=voucher_id,
                        party_name=party_name,
                        party_gstin="",
                        place_of_supply="Karnataka",
                        bill_to_address="Bengaluru" if module == "sales" else None,
                        voucher_number=f"VCH-{voucher_id}",
                        voucher_date=date(2025, 11, 1),
                        voucher_type="Sales GST" if module == "sales" else "Purchase GST",
                    )
                    _seed_kyc_parties(
                        db,
                        company=company,
                        module=module,
                        report_rows=[{"voucher_id": voucher_id, "party_name": party_name, "place_of_supply": "Karnataka"}],
                        voucher_by_id={voucher_id: voucher},
                    )
                    row = (
                        db.query(KycParty)
                        .filter(KycParty.entity_id == company.id, KycParty.legal_name == party_name)
                        .first()
                    )
                    self.assertIsNotNone(row)
                    self.assertEqual("incomplete", party_status(row))
        finally:
            db.close()

    def test_gst_proxy_kyc_seed_ignores_generated_b2c_aggregate_labels(self):
        db = self._SessionLocal()
        try:
            company = self._seed_company(db)
            payload = {
                "data": {
                    "matched": [
                        {
                            "source_scope": "b2c",
                            "gstr1": {
                                "invoice_number": "B2C 10 - Bihar",
                                "invoice_type": "B2C Tagged",
                                "receiver_name": "1 GSTR-1 row(s)",
                            },
                            "books": {
                                "invoice_number": "B2C 10 - Bihar",
                                "invoice_type": "B2C Tagged",
                                "customer_name": "4 Books row(s)",
                            },
                        }
                    ]
                }
            }
            rows = list(_iter_party_like_rows(payload))

            self.assertEqual([], rows)
            _seed_gst_kyc_from_rows(
                db,
                scope=ScopeSnapshot(
                    workspace_id=int(company.workspace_id),
                    workspace_name="KYC Test License",
                    company_id=int(company.id),
                    company_name=company.display_name,
                ),
                rows=rows,
                default_party_type="customer",
                source="gstr1",
                block_usage=False,
                usage_label="Sales GST reconciliation",
            )

            self.assertEqual(0, db.query(KycParty).filter(KycParty.entity_id == company.id).count())
        finally:
            db.close()

    def test_gst_proxy_kyc_seed_still_accepts_real_gstr1_parties(self):
        db = self._SessionLocal()
        try:
            company = self._seed_company(db)
            payload = {
                "data": {
                    "matched": [
                        {
                            "gstr1": {
                                "invoice_number": "INV-1",
                                "invoice_type": "B2B",
                                "receiver_name": "Acme Customer",
                                "receiver_gstin": "29ABCDE1234F1Z5",
                            }
                        }
                    ]
                }
            }
            rows = list(_iter_party_like_rows(payload))

            self.assertEqual(1, len(rows))
            _seed_gst_kyc_from_rows(
                db,
                scope=ScopeSnapshot(
                    workspace_id=int(company.workspace_id),
                    workspace_name="KYC Test License",
                    company_id=int(company.id),
                    company_name=company.display_name,
                ),
                rows=rows,
                default_party_type="customer",
                source="gstr1",
                block_usage=False,
                usage_label="Sales GST reconciliation",
            )

            seeded = db.query(KycParty).filter(KycParty.entity_id == company.id).one()
            self.assertEqual("Acme Customer", seeded.legal_name)
            self.assertEqual("29ABCDE1234F1Z5", seeded.gstin)
        finally:
            db.close()

    def test_non_party_customer_does_not_require_gstin_or_pan(self):
        db = self._SessionLocal()
        try:
            company = self._seed_company(db)
            row = seed_kyc_party(
                db,
                workspace_id=int(company.workspace_id),
                entity_id=int(company.id),
                party_type="customer",
                legal_name="Shopify Online Receivables",
                source="sales_import",
                source_reference="voucher:1",
                is_non_party=True,
            )
            db.commit()

            self.assertEqual("needs_review", party_status(row))
            self.assertEqual([], party_missing_fields(row))
            assert_kyc_parties_usable(db, usage_label="Books Sales connector import", parties=[row])
        finally:
            db.close()

    def test_non_gst_party_does_not_require_gstin_pan_or_state(self):
        db = self._SessionLocal()
        try:
            company = self._seed_company(db)
            row = seed_kyc_party(
                db,
                workspace_id=int(company.workspace_id),
                entity_id=int(company.id),
                party_type="vendor",
                legal_name="Non GST Vendor",
                source="purchase_import",
                source_reference="voucher:2",
                is_non_gst=True,
            )
            db.commit()

            self.assertTrue(row.is_non_gst)
            self.assertEqual("needs_review", party_status(row))
            self.assertEqual([], party_missing_fields(row))
            assert_kyc_parties_usable(db, usage_label="Books Purchases connector import", parties=[row])
        finally:
            db.close()

    def test_seed_kyc_party_upserts_by_gstin_and_fills_blanks(self):
        db = self._SessionLocal()
        try:
            company = self._seed_company(db)
            first = seed_kyc_party(
                db,
                workspace_id=int(company.workspace_id),
                entity_id=int(company.id),
                party_type="vendor",
                legal_name="Acme Supplies",
                gstin="29ABCDE1234F1Z5",
                source="tally_connector",
            )
            second = seed_kyc_party(
                db,
                workspace_id=int(company.workspace_id),
                entity_id=int(company.id),
                party_type="vendor",
                legal_name="Acme Supplies Updated",
                gstin="29ABCDE1234F1Z5",
                email="accounts@acme.test",
                source="tally_connector",
            )
            db.commit()

            self.assertEqual(first.id, second.id)
            self.assertEqual(1, db.query(KycParty).filter(KycParty.entity_id == company.id).count())
            self.assertEqual("accounts@acme.test", second.email)
        finally:
            db.close()

    def test_backfill_seeds_ledgers_and_voucher_parties_idempotently(self):
        db = self._SessionLocal()
        try:
            company = self._seed_company(db, voucher_type_category_map={"Purchase GST": "purchase"})
            db.add_all(
                [
                    LedgerMaster(
                        company_id=company.id,
                        name="Creditor Vendor",
                        parent="Sundry Creditors",
                        primary_group="Sundry Creditors",
                        gstin="27FGHIJ5678K1Z5",
                        address="Mumbai",
                    ),
                    LedgerMaster(
                        company_id=company.id,
                        name="Debtor Customer",
                        parent="Sundry Debtors",
                        primary_group="Sundry Debtors",
                        gstin="29ABCDE1234F1Z5",
                        address="Bengaluru",
                    ),
                    VoucherHeader(
                        company_id=company.id,
                        voucher_number="PUR-1",
                        voucher_type="Purchase GST",
                        voucher_date=date(2026, 4, 1),
                        party_name="Voucher Vendor",
                        party_gstin="24LMNOP1234Q1Z5",
                        place_of_supply="Gujarat",
                        amount=1000,
                    ),
                ]
            )
            db.commit()

            result = backfill_kyc_parties(db, company=company, max_vouchers=100)
            self.assertEqual(2, result.ledgers_scanned)
            self.assertEqual(1, result.vouchers_scanned)
            self.assertEqual(3, result.created_count)
            self.assertEqual(0, result.blocked_count)
            self.assertEqual(2, db.query(KycParty).filter(KycParty.entity_id == company.id, KycParty.party_type == "vendor").count())
            self.assertEqual(1, db.query(KycParty).filter(KycParty.entity_id == company.id, KycParty.party_type == "customer").count())

            again = backfill_kyc_parties(db, company=company, max_vouchers=100)
            self.assertEqual(0, again.created_count)
            self.assertEqual(3, db.query(KycParty).filter(KycParty.entity_id == company.id).count())
        finally:
            db.close()


if __name__ == "__main__":
    unittest.main()
