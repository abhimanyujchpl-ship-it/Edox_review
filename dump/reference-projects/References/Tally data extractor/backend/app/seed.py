"""
Seed script — Creates default super_admin user and sample data for testing.
Run: python -m app.seed
"""
import sys
import os
sys.path.insert(0, os.path.dirname(os.path.dirname(os.path.abspath(__file__))))

from app.core.database import SessionLocal, engine, Base
from app.core.schema_patch import ensure_workspace_schema
from app.core.security import hash_password
from app.models.user import User
from app.models.workspace import Workspace
from app.models.company import Company
from app.models.masters import LedgerMaster, StockItemMaster, GroupMaster, VoucherTypeMaster, GodownMaster, UnitMaster
from app.models.voucher import VoucherHeader, VoucherLedgerLine, VoucherInventoryLine, VoucherTaxLine
from app.models.sync import SyncRun
from app.models.raw_xml import RawXmlStore
from datetime import date, datetime, timezone, timedelta
from decimal import Decimal
import random

Base.metadata.create_all(bind=engine)
ensure_workspace_schema(engine)


def seed():
    db = SessionLocal()
    try:
        # --- Users ---
        if not db.query(User).filter(User.username == "admin").first():
            db.add(User(
                username="admin",
                email="admin@tallyextractor.local",
                full_name="System Administrator",
                hashed_password=hash_password("admin123"),
                role="super_admin",
            ))
            db.add(User(
                username="operator",
                email="operator@tallyextractor.local",
                full_name="Sync Operator",
                hashed_password=hash_password("operator123"),
                role="operator",
            ))
            db.add(User(
                username="viewer",
                email="viewer@tallyextractor.local",
                full_name="Report Viewer",
                hashed_password=hash_password("viewer123"),
                role="viewer",
            ))
            db.commit()
            print("[+] Users created: admin/admin123, operator/operator123, viewer/viewer123")

        # --- Companies ---
        if not db.query(Company).first():
            default_ws = db.query(Workspace).order_by(Workspace.id).first()
            if not default_ws:
                default_ws = Workspace(name="Default Workspace", is_active=True)
                db.add(default_ws)
                db.commit()
                db.refresh(default_ws)

            c1 = Company(
                workspace_id=default_ws.id,
                display_name="ABC Trading Co.",
                tally_company_name="ABC Trading Co",
                tally_host="localhost",
                tally_port=9000,
                sync_frequency_minutes=30,
                sync_from_date="2024-04-01",
                gstin="29ABCDE1234F1Z5",
                branch_name="Main Branch",
                enable_einvoice=True,
                enable_ewaybill=True,
                enable_stock=True,
            )
            c2 = Company(
                workspace_id=default_ws.id,
                display_name="XYZ Enterprises",
                tally_company_name="XYZ Enterprises",
                tally_host="localhost",
                tally_port=9000,
                sync_frequency_minutes=60,
                sync_from_date="2024-04-01",
                gstin="27XYZAB5678G1H2",
                branch_name="Head Office",
                is_active=True,
            )
            db.add_all([c1, c2])
            db.commit()
            print("[+] Companies created: ABC Trading Co., XYZ Enterprises")

            company_id = c1.id

            # --- Sample Sync Run ---
            sr = SyncRun(
                company_id=company_id,
                sync_type="initial",
                module="all",
                status="success",
                started_at=datetime.now(timezone.utc) - timedelta(hours=1),
                finished_at=datetime.now(timezone.utc) - timedelta(minutes=55),
                records_processed=247,
                records_failed=0,
                triggered_by="admin",
                date_from="2024-04-01",
                date_to="2025-03-31",
            )
            db.add(sr)
            db.commit()

            # --- Sample Groups ---
            groups = [
                ("Sundry Debtors", "Current Assets", True),
                ("Sundry Creditors", "Current Liabilities", True),
                ("Sales Accounts", "Revenue", True),
                ("Purchase Accounts", "Expense", True),
                ("Bank Accounts", "Current Assets", False),
                ("Cash-in-Hand", "Current Assets", False),
                ("Duties & Taxes", "Current Liabilities", False),
                ("Direct Expenses", "Expense", True),
                ("Indirect Expenses", "Expense", True),
            ]
            for name, parent, is_rev in groups:
                db.add(GroupMaster(company_id=company_id, name=name, parent=parent, is_revenue=is_rev))
            db.commit()

            # --- Sample Ledgers ---
            ledgers_data = [
                ("Cash", "Cash-in-Hand", "Cash-in-Hand", None, None, Decimal("50000"), Decimal("75000")),
                ("HDFC Bank", "Bank Accounts", "Bank Accounts", None, None, Decimal("500000"), Decimal("450000")),
                ("Sales - GST", "Sales Accounts", "Sales Accounts", None, None, Decimal("0"), Decimal("2500000")),
                ("Purchase - GST", "Purchase Accounts", "Purchase Accounts", None, None, Decimal("0"), Decimal("1800000")),
                ("Reliance Retail Ltd", "Sundry Debtors", "Sundry Debtors", "29AABCR1234F1Z5", "Karnataka", Decimal("0"), Decimal("350000")),
                ("Tata Steel Ltd", "Sundry Debtors", "Sundry Debtors", "27AABCT5678G1H2", "Maharashtra", Decimal("0"), Decimal("280000")),
                ("Infosys Technologies", "Sundry Debtors", "Sundry Debtors", "29AABCI9012J1K3", "Karnataka", Decimal("0"), Decimal("420000")),
                ("Amazon India", "Sundry Debtors", "Sundry Debtors", "29AABCA3456L1M4", "Karnataka", Decimal("0"), Decimal("175000")),
                ("Flipkart Internet", "Sundry Debtors", "Sundry Debtors", "29AABCF7890N1P5", "Karnataka", Decimal("0"), Decimal("290000")),
                ("Raw Material Supplier Co", "Sundry Creditors", "Sundry Creditors", "27AABCR2345Q1R6", "Maharashtra", Decimal("0"), Decimal("-450000")),
                ("Office Supplies India", "Sundry Creditors", "Sundry Creditors", "29AABCO6789S1T7", "Karnataka", Decimal("0"), Decimal("-120000")),
                ("Tech Components Ltd", "Sundry Creditors", "Sundry Creditors", "07AABCT0123U1V8", "Delhi", Decimal("0"), Decimal("-680000")),
                ("CGST Output", "Duties & Taxes", "Duties & Taxes", None, None, Decimal("0"), Decimal("225000")),
                ("SGST Output", "Duties & Taxes", "Duties & Taxes", None, None, Decimal("0"), Decimal("225000")),
                ("IGST Output", "Duties & Taxes", "Duties & Taxes", None, None, Decimal("0"), Decimal("180000")),
                ("CGST Input", "Duties & Taxes", "Duties & Taxes", None, None, Decimal("0"), Decimal("-162000")),
                ("SGST Input", "Duties & Taxes", "Duties & Taxes", None, None, Decimal("0"), Decimal("-162000")),
                ("IGST Input", "Duties & Taxes", "Duties & Taxes", None, None, Decimal("0"), Decimal("-144000")),
                ("Freight Charges", "Direct Expenses", "Direct Expenses", None, None, Decimal("0"), Decimal("45000")),
                ("Rent", "Indirect Expenses", "Indirect Expenses", None, None, Decimal("0"), Decimal("120000")),
            ]
            ledger_map = {}
            for name, parent, pgroup, gstin, state, ob, cb in ledgers_data:
                l = LedgerMaster(
                    company_id=company_id, name=name, parent=parent, primary_group=pgroup,
                    gstin=gstin, state=state, opening_balance=ob, closing_balance=cb,
                    last_synced_at=datetime.now(timezone.utc),
                )
                db.add(l)
                db.flush()
                ledger_map[name] = l.id
            db.commit()

            # --- Sample Voucher Types ---
            for vt in ["Sales", "Purchase", "Payment", "Receipt", "Journal", "Contra", "Debit Note", "Credit Note"]:
                db.add(VoucherTypeMaster(company_id=company_id, name=vt, parent=vt))
            db.commit()

            # --- Sample Stock Items ---
            stock_data = [
                ("Laptop - Dell Inspiron 15", "Computers", "Electronics", "Nos", "84713010", Decimal("18")),
                ("Laptop - HP Pavilion", "Computers", "Electronics", "Nos", "84713010", Decimal("18")),
                ("Mouse - Logitech M235", "Peripherals", "Electronics", "Nos", "84716060", Decimal("18")),
                ("Keyboard - Logitech K380", "Peripherals", "Electronics", "Nos", "84716060", Decimal("18")),
                ("Monitor - LG 27 inch", "Monitors", "Electronics", "Nos", "85285200", Decimal("18")),
                ("USB Cable Type-C", "Accessories", "Electronics", "Nos", "85444290", Decimal("18")),
                ("Printer - HP LaserJet", "Printers", "Electronics", "Nos", "84433210", Decimal("18")),
                ("Webcam - Logitech C920", "Peripherals", "Electronics", "Nos", "85258090", Decimal("18")),
                ("SSD - Samsung 500GB", "Storage", "Electronics", "Nos", "84717020", Decimal("18")),
                ("RAM - Corsair 16GB", "Memory", "Electronics", "Nos", "84733020", Decimal("18")),
            ]
            stock_map = {}
            for name, parent, cat, unit, hsn, gst in stock_data:
                s = StockItemMaster(
                    company_id=company_id, name=name, parent=parent, category=cat,
                    base_unit=unit, hsn_code=hsn, gst_rate=gst,
                    last_synced_at=datetime.now(timezone.utc),
                )
                db.add(s)
                db.flush()
                stock_map[name] = s.id
            db.commit()

            # --- Sample Units ---
            for sym, fname in [("Nos", "Numbers"), ("Kg", "Kilograms"), ("Pcs", "Pieces"), ("Box", "Boxes")]:
                db.add(UnitMaster(company_id=company_id, symbol=sym, formal_name=fname, is_simple_unit=True))
            db.commit()

            # --- Sample Godowns ---
            for gd in ["Main Warehouse", "Branch Store - Bangalore", "Branch Store - Mumbai"]:
                db.add(GodownMaster(company_id=company_id, name=gd, parent=""))
            db.commit()

            # --- Sample Vouchers ---
            customers = ["Reliance Retail Ltd", "Tata Steel Ltd", "Infosys Technologies", "Amazon India", "Flipkart Internet"]
            suppliers = ["Raw Material Supplier Co", "Office Supplies India", "Tech Components Ltd"]
            items = list(stock_map.keys())

            base_date = date(2025, 1, 1)

            # Sales Vouchers
            for i in range(40):
                vdate = base_date + timedelta(days=random.randint(0, 80))
                customer = random.choice(customers)
                item = random.choice(items)
                qty = random.randint(1, 20)
                rate = Decimal(str(random.randint(500, 80000)))
                amount = qty * rate
                cgst = amount * Decimal("0.09")
                sgst = amount * Decimal("0.09")
                total = amount + cgst + sgst

                has_irn = random.random() > 0.3
                has_eway = random.random() > 0.5

                vh = VoucherHeader(
                    company_id=company_id,
                    voucher_number=f"S/{i+1:04d}",
                    voucher_type="Sales",
                    voucher_date=vdate,
                    party_name=customer,
                    party_gstin=f"29ABCDE{random.randint(1000,9999)}F1Z{random.randint(1,9)}",
                    place_of_supply="Karnataka",
                    reference_number=f"INV-{vdate.strftime('%y%m')}-{i+1:04d}",
                    narration=f"Sale of {item} to {customer}",
                    amount=total,
                    irn=f"IRN{random.randint(100000000,999999999)}" if has_irn else None,
                    irn_ack_number=f"ACK{random.randint(10000,99999)}" if has_irn else None,
                    eway_bill_number=f"EWB{random.randint(100000000,999999999)}" if has_eway else None,
                    vehicle_number=f"KA{random.randint(1,50):02d}AB{random.randint(1000,9999)}" if has_eway else None,
                    bill_to_name=customer,
                    ship_to_name=customer,
                    sync_run_id=sr.id,
                )
                db.add(vh)
                db.flush()

                db.add(VoucherLedgerLine(voucher_id=vh.id, ledger_name=customer, amount=total, is_debit=True))
                db.add(VoucherLedgerLine(voucher_id=vh.id, ledger_name="Sales - GST", amount=amount, is_debit=False))
                db.add(VoucherLedgerLine(voucher_id=vh.id, ledger_name="CGST Output", amount=cgst, is_debit=False))
                db.add(VoucherLedgerLine(voucher_id=vh.id, ledger_name="SGST Output", amount=sgst, is_debit=False))

                db.add(VoucherInventoryLine(
                    voucher_id=vh.id, item_name=item, quantity=qty, rate=rate,
                    amount=amount, unit="Nos", hsn_code="84713010",
                    godown=random.choice(["Main Warehouse", "Branch Store - Bangalore"]),
                ))

                db.add(VoucherTaxLine(voucher_id=vh.id, tax_type="CGST", tax_rate=Decimal("9"), taxable_amount=amount, tax_amount=cgst, ledger_name="CGST Output"))
                db.add(VoucherTaxLine(voucher_id=vh.id, tax_type="SGST", tax_rate=Decimal("9"), taxable_amount=amount, tax_amount=sgst, ledger_name="SGST Output"))

            # Purchase Vouchers
            for i in range(25):
                vdate = base_date + timedelta(days=random.randint(0, 80))
                supplier = random.choice(suppliers)
                item = random.choice(items)
                qty = random.randint(5, 50)
                rate = Decimal(str(random.randint(300, 60000)))
                amount = qty * rate
                cgst = amount * Decimal("0.09")
                sgst = amount * Decimal("0.09")
                total = amount + cgst + sgst

                vh = VoucherHeader(
                    company_id=company_id,
                    voucher_number=f"P/{i+1:04d}",
                    voucher_type="Purchase",
                    voucher_date=vdate,
                    party_name=supplier,
                    reference_number=f"PO-{vdate.strftime('%y%m')}-{i+1:04d}",
                    narration=f"Purchase of {item} from {supplier}",
                    amount=total,
                    sync_run_id=sr.id,
                )
                db.add(vh)
                db.flush()

                db.add(VoucherLedgerLine(voucher_id=vh.id, ledger_name="Purchase - GST", amount=amount, is_debit=True))
                db.add(VoucherLedgerLine(voucher_id=vh.id, ledger_name="CGST Input", amount=cgst, is_debit=True))
                db.add(VoucherLedgerLine(voucher_id=vh.id, ledger_name="SGST Input", amount=sgst, is_debit=True))
                db.add(VoucherLedgerLine(voucher_id=vh.id, ledger_name=supplier, amount=total, is_debit=False))

                db.add(VoucherInventoryLine(
                    voucher_id=vh.id, item_name=item, quantity=qty, rate=rate,
                    amount=amount, unit="Nos", hsn_code="84713010",
                ))

                db.add(VoucherTaxLine(voucher_id=vh.id, tax_type="CGST", tax_rate=Decimal("9"), taxable_amount=amount, tax_amount=cgst, ledger_name="CGST Input"))
                db.add(VoucherTaxLine(voucher_id=vh.id, tax_type="SGST", tax_rate=Decimal("9"), taxable_amount=amount, tax_amount=sgst, ledger_name="SGST Input"))

            # Payment Vouchers
            for i in range(15):
                vdate = base_date + timedelta(days=random.randint(0, 80))
                supplier = random.choice(suppliers)
                amount = Decimal(str(random.randint(10000, 500000)))

                vh = VoucherHeader(
                    company_id=company_id,
                    voucher_number=f"PMT/{i+1:04d}",
                    voucher_type="Payment",
                    voucher_date=vdate,
                    party_name=supplier,
                    narration=f"Payment to {supplier}",
                    amount=amount,
                    sync_run_id=sr.id,
                )
                db.add(vh)
                db.flush()
                db.add(VoucherLedgerLine(voucher_id=vh.id, ledger_name=supplier, amount=amount, is_debit=True))
                db.add(VoucherLedgerLine(voucher_id=vh.id, ledger_name="HDFC Bank", amount=amount, is_debit=False))

            # Receipt Vouchers
            for i in range(12):
                vdate = base_date + timedelta(days=random.randint(0, 80))
                customer = random.choice(customers)
                amount = Decimal(str(random.randint(20000, 600000)))

                vh = VoucherHeader(
                    company_id=company_id,
                    voucher_number=f"RCT/{i+1:04d}",
                    voucher_type="Receipt",
                    voucher_date=vdate,
                    party_name=customer,
                    narration=f"Receipt from {customer}",
                    amount=amount,
                    sync_run_id=sr.id,
                )
                db.add(vh)
                db.flush()
                db.add(VoucherLedgerLine(voucher_id=vh.id, ledger_name="HDFC Bank", amount=amount, is_debit=True))
                db.add(VoucherLedgerLine(voucher_id=vh.id, ledger_name=customer, amount=amount, is_debit=False))

            # Journal Vouchers
            for i in range(8):
                vdate = base_date + timedelta(days=random.randint(0, 80))
                amount = Decimal(str(random.randint(5000, 100000)))

                vh = VoucherHeader(
                    company_id=company_id,
                    voucher_number=f"JV/{i+1:04d}",
                    voucher_type="Journal",
                    voucher_date=vdate,
                    narration=f"Journal entry for adjustments",
                    amount=amount,
                    sync_run_id=sr.id,
                )
                db.add(vh)
                db.flush()
                db.add(VoucherLedgerLine(voucher_id=vh.id, ledger_name="Rent", amount=amount, is_debit=True))
                db.add(VoucherLedgerLine(voucher_id=vh.id, ledger_name="Cash", amount=amount, is_debit=False))

            db.commit()
            print(f"[+] Sample vouchers created: 40 Sales, 25 Purchase, 15 Payment, 12 Receipt, 8 Journal")

        print("[+] Seed complete!")

    except Exception as e:
        db.rollback()
        print(f"[!] Seed error: {e}")
        raise
    finally:
        db.close()


if __name__ == "__main__":
    seed()
