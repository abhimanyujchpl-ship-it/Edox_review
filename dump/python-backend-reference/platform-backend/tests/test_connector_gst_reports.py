from datetime import date
from types import SimpleNamespace
import unittest

from app.modules.connectors.api import reports


def _voucher(voucher_type: str = "Sales") -> SimpleNamespace:
    return SimpleNamespace(
        id=1,
        company_id=1,
        entity_gstin_id=None,
        voucher_date=date(2025, 4, 15),
        reference_number="REF-1",
        voucher_number="GST-1",
        voucher_type=voucher_type,
        party_name="Acme Vendors",
        party_gstin="29ABCDE1234F1Z5",
        bill_to_name=None,
        bill_to_address=None,
        ship_to_name=None,
        ship_to_address=None,
        place_of_supply=None,
        narration="GST voucher narration",
        amount=0,
        extra={},
        is_cancelled=False,
    )


def _line(line_id: int, ledger_name: str, amount: float, is_debit: bool) -> SimpleNamespace:
    return SimpleNamespace(id=line_id, voucher_id=1, ledger_name=ledger_name, amount=amount, is_debit=is_debit)


def _tax_line(ledger_name: str, tax_type: str, amount: float, rate: float = 18) -> SimpleNamespace:
    return SimpleNamespace(
        voucher_id=1,
        ledger_name=ledger_name,
        tax_type=tax_type,
        tax_amount=amount,
        taxable_amount=0,
        tax_rate=rate,
    )


def _inventory_line(item_name: str, amount: float) -> SimpleNamespace:
    return SimpleNamespace(voucher_id=1, item_name=item_name, amount=amount, hsn_code=None, sac_code=None)


def _ctx(
    lines: list[SimpleNamespace],
    tax_lines: list[SimpleNamespace],
    ledger_meta: dict[str, dict[str, str]],
    mapped_tags: dict[str, str],
    inventory_lines: list[SimpleNamespace] | None = None,
) -> dict:
    return {
        "company_tag_maps": {1: {reports._normalize_ledger_key(key): value for key, value in mapped_tags.items()}},
        "ledger_meta": {
            (1, reports._normalize_ledger_key(key)): value
            for key, value in ledger_meta.items()
        },
        "ledger_lines_by_voucher": {1: lines},
        "tax_lines_by_voucher": {1: tax_lines},
        "inventory_lines_by_voucher": {1: inventory_lines or []},
        "entity_gstin_map": {},
        "company_map": {},
    }


class ConnectorGstReportTests(unittest.TestCase):
    def test_outward_gst_uses_signed_sum_of_sales_ledgers_and_mapped_tax_ledgers(self) -> None:
        voucher = _voucher("Sales")
        lines = [
            _line(1, "Sales", 1000, False),
            _line(2, "Other Sales", 500, False),
            _line(3, "Output CGST", 135, False),
            _line(4, "Output SGST", 135, False),
            _line(5, "Acme Vendors", 1770, True),
        ]
        ctx = _ctx(
            lines,
            [_tax_line("Output CGST", "CGST", 135, 9), _tax_line("Output SGST", "SGST", 135, 9)],
            {
                "Sales": {"primary_group": "Sales Accounts"},
                "Other Sales": {"primary_group": "Sales Accounts"},
                "Output CGST": {"primary_group": "Duties & Taxes"},
                "Output SGST": {"primary_group": "Duties & Taxes"},
                "Acme Vendors": {"primary_group": "Sundry Debtors", "gstin": "29ABCDE1234F1Z5"},
            },
            {"Output CGST": "outward_gst", "Output SGST": "outward_gst"},
        )

        outward_rows, inward_rows, rcm_rows, summary, exceptions = reports._build_gst_report_rows([voucher], ctx)

        self.assertEqual([], inward_rows)
        self.assertEqual([], rcm_rows)
        self.assertEqual([], exceptions)
        self.assertEqual(1, len(outward_rows))
        row = outward_rows[0]
        self.assertEqual("Outward", row["gst_category"])
        self.assertEqual("Sales, Other Sales", row["base_ledger_names"])
        self.assertEqual("Cr", row["base_dr_cr"])
        self.assertEqual(-1500, row["taxable_value"])
        self.assertEqual("Cr", row["gst_dr_cr"])
        self.assertEqual(-135, row["cgst_amount"])
        self.assertEqual(-135, row["sgst_amount"])
        self.assertEqual(-270, row["total_tax"])
        self.assertEqual(-1770, row["invoice_total"])
        self.assertEqual(-1500, summary["total_outward_taxable_value"])
        self.assertEqual(-270, summary["total_output_tax"])

    def test_inward_gst_uses_signed_purchase_and_expense_base(self) -> None:
        voucher = _voucher("Purchase")
        lines = [
            _line(1, "Purchases", 1000, True),
            _line(2, "Freight Inward", 500, True),
            _line(3, "Input IGST", 270, True),
            _line(4, "Acme Vendors", 1770, False),
        ]
        ctx = _ctx(
            lines,
            [_tax_line("Input IGST", "IGST", 270, 18)],
            {
                "Purchases": {"primary_group": "Purchase Accounts"},
                "Freight Inward": {"primary_group": "Direct Expenses"},
                "Input IGST": {"primary_group": "Duties & Taxes"},
                "Acme Vendors": {"primary_group": "Sundry Creditors", "gstin": "29ABCDE1234F1Z5"},
            },
            {"Input IGST": "inward_gst"},
        )

        outward_rows, inward_rows, rcm_rows, summary, exceptions = reports._build_gst_report_rows([voucher], ctx)

        self.assertEqual([], outward_rows)
        self.assertEqual([], rcm_rows)
        self.assertEqual([], exceptions)
        self.assertEqual(1, len(inward_rows))
        row = inward_rows[0]
        self.assertEqual("Inward", row["gst_category"])
        self.assertEqual("Purchases, Freight Inward", row["base_ledger_names"])
        self.assertEqual("Dr", row["base_dr_cr"])
        self.assertEqual(1500, row["taxable_value"])
        self.assertEqual("Dr", row["gst_dr_cr"])
        self.assertEqual(270, row["igst_itc"])
        self.assertEqual(1770, row["invoice_total"])
        self.assertEqual(1500, summary["total_inward_taxable_value"])
        self.assertEqual(270, summary["total_eligible_itc"])

    def test_gst_only_voucher_is_reported_with_zero_taxable_value(self) -> None:
        voucher = _voucher("Journal")
        lines = [
            _line(1, "Output IGST", 180, False),
            _line(2, "Acme Vendors", 180, True),
        ]
        ctx = _ctx(
            lines,
            [_tax_line("Output IGST", "IGST", 180, 18)],
            {
                "Output IGST": {"primary_group": "Duties & Taxes"},
                "Acme Vendors": {"primary_group": "Sundry Debtors", "gstin": "29ABCDE1234F1Z5"},
            },
            {"Output IGST": "outward_gst"},
        )

        outward_rows, inward_rows, rcm_rows, _summary, exceptions = reports._build_gst_report_rows([voucher], ctx)

        self.assertEqual([], inward_rows)
        self.assertEqual([], rcm_rows)
        self.assertEqual([], exceptions)
        self.assertEqual(1, len(outward_rows))
        self.assertEqual("Outward", outward_rows[0]["gst_category"])
        self.assertEqual(0, outward_rows[0]["taxable_value"])
        self.assertEqual("Cr", outward_rows[0]["gst_dr_cr"])
        self.assertEqual(-180, outward_rows[0]["igst_amount"])
        self.assertEqual(-180, outward_rows[0]["invoice_total"])

    def test_inventory_sales_voucher_uses_item_amount_as_taxable_base(self) -> None:
        voucher = _voucher("Sales GST")
        lines = [
            _line(1, "Output IGST", 180, False),
            _line(2, "Acme Vendors", 1180, True),
        ]
        ctx = _ctx(
            lines,
            [_tax_line("Output IGST", "IGST", 180, 18)],
            {
                "Output IGST": {"primary_group": "Duties & Taxes"},
                "Acme Vendors": {"primary_group": "Sundry Debtors", "gstin": "29ABCDE1234F1Z5"},
            },
            {"Output IGST": "outward_gst"},
            [_inventory_line("Shirt - New", 1000)],
        )

        outward_rows, inward_rows, rcm_rows, summary, exceptions = reports._build_gst_report_rows([voucher], ctx)

        self.assertEqual([], inward_rows)
        self.assertEqual([], rcm_rows)
        self.assertEqual([], exceptions)
        self.assertEqual(1, len(outward_rows))
        row = outward_rows[0]
        self.assertEqual(-1000, row["taxable_value"])
        self.assertEqual(-1180, row["invoice_total"])
        self.assertEqual("Inventory", row["ledger_category"])
        self.assertEqual("Shirt - New", row["base_ledger_names"])
        self.assertEqual(-1000, summary["total_outward_taxable_value"])

    def test_unmapped_gst_tax_ledger_is_not_counted(self) -> None:
        voucher = _voucher("Sales")
        lines = [
            _line(1, "Sales", 1000, False),
            _line(2, "Output CGST", 90, False),
            _line(3, "Output SGST", 90, False),
            _line(4, "Acme Vendors", 1180, True),
        ]
        ctx = _ctx(
            lines,
            [_tax_line("Output CGST", "CGST", 90, 9), _tax_line("Output SGST", "SGST", 90, 9)],
            {
                "Sales": {"primary_group": "Sales Accounts"},
                "Output CGST": {"primary_group": "Duties & Taxes"},
                "Output SGST": {"primary_group": "Duties & Taxes"},
                "Acme Vendors": {"primary_group": "Sundry Debtors", "gstin": "29ABCDE1234F1Z5"},
            },
            {"Output CGST": "outward_gst"},
        )

        outward_rows, _inward_rows, _rcm_rows, _summary, exceptions = reports._build_gst_report_rows([voucher], ctx)

        self.assertEqual(1, len(outward_rows))
        self.assertEqual(-90, outward_rows[0]["cgst_amount"])
        self.assertEqual(0, outward_rows[0]["sgst_amount"])
        self.assertTrue(any(row["issue"] == "Tax ledger not mapped" for row in exceptions))

    def test_combined_gst_report_rows_include_category(self) -> None:
        outward = [{"voucher_date": "2025-04-15", "voucher_id": 1, "gst_category": "Outward"}]
        inward = [{"voucher_date": "2025-04-16", "voucher_id": 2, "gst_category": "Inward"}]
        rcm = [{"voucher_date": "2025-04-15", "voucher_id": 1, "gst_category": "RCM"}]

        rows = reports._combined_gst_report_rows(outward, inward, rcm)

        self.assertEqual(["Inward", "RCM", "Outward"], [row["gst_category"] for row in rows])


if __name__ == "__main__":
    unittest.main()
