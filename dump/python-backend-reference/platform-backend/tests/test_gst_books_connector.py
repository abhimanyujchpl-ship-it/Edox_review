import unittest
from datetime import date
from types import SimpleNamespace

from app.modules.compliance.services.gst_books_connector import (
    _normalize_place_of_supply,
    _note_type_from_voucher,
    _safe_gst_rate,
    _sales_row_from_report,
    _source_details,
    _transfer_row_from_voucher,
)
from app.modules.connectors.api.reports import _gst_base_amount


class GstBooksConnectorTests(unittest.TestCase):
    def test_safe_gst_rate_keeps_valid_percentages(self) -> None:
        self.assertEqual(18.0, _safe_gst_rate("18"))
        self.assertEqual(18.0, _safe_gst_rate("5,18"))
        self.assertEqual(0.0, _safe_gst_rate(""))

    def test_safe_gst_rate_suppresses_connector_outliers(self) -> None:
        self.assertEqual(0.0, _safe_gst_rate(81300500.0))
        self.assertEqual(0.0, _safe_gst_rate(-1))

    def test_connector_place_of_supply_matches_excel_dropdown_label(self) -> None:
        self.assertEqual("29 - Karnataka", _normalize_place_of_supply("Karnataka"))
        self.assertEqual("29 - Karnataka", _normalize_place_of_supply("29"))
        self.assertEqual("27 - Maharashtra", _normalize_place_of_supply("27 - Maharashtra"))

    def test_note_type_defaults_to_invoice(self) -> None:
        self.assertEqual("Invoice", _note_type_from_voucher(SimpleNamespace(voucher_type="Sales GST")))
        self.assertEqual("Credit Note", _note_type_from_voucher(SimpleNamespace(voucher_type="Credit Note")))
        self.assertEqual("Debit Note", _note_type_from_voucher(SimpleNamespace(voucher_type="Debit Note")))

    def test_sales_connector_credit_values_are_staged_positive(self) -> None:
        voucher = SimpleNamespace(
            reference_date=date(2025, 11, 1),
            voucher_date=date(2025, 11, 1),
            reference_number="INV-1",
            voucher_number="VCH-1",
            voucher_type="Sales GST",
            narration="",
        )
        row = {
            "gstin": "29ABCDE1234F1Z5",
            "party_name": "Acme",
            "place_of_supply": "Karnataka",
            "gst_rate": "18",
            "voucher_reference": "INV-1",
            "invoice_total": -1180,
            "taxable_value": -1000,
            "igst_amount": -180,
            "cgst_amount": 0,
            "sgst_amount": 0,
            "cess_amount": 0,
        }

        staged = _sales_row_from_report(row, voucher, {"field": "connector_source"})

        self.assertEqual("29 - Karnataka", staged["place_of_supply"])
        self.assertEqual("Regular B2B", staged["invoice_type"])
        self.assertEqual("Invoice", staged["note_type"])
        self.assertEqual(1180, staged["invoice_value"])
        self.assertEqual(1000, staged["taxable_value"])
        self.assertEqual(180, staged["igst"])

    def test_sales_connector_debit_values_are_staged_negative(self) -> None:
        voucher = SimpleNamespace(
            reference_date=date(2025, 11, 1),
            voucher_date=date(2025, 11, 1),
            reference_number="DN-1",
            voucher_number="VCH-2",
            voucher_type="Debit Note",
            narration="",
        )
        row = {
            "party_name": "Retail",
            "place_of_supply": "Maharashtra",
            "gst_rate": "18",
            "voucher_reference": "DN-1",
            "invoice_total": 1180,
            "taxable_value": 1000,
            "igst_amount": 180,
            "cgst_amount": 0,
            "sgst_amount": 0,
            "cess_amount": 0,
        }

        staged = _sales_row_from_report(row, voucher, {"field": "connector_source"})

        self.assertEqual("27 - Maharashtra", staged["place_of_supply"])
        self.assertEqual("B2C (Small)", staged["invoice_type"])
        self.assertEqual("Debit Note", staged["note_type"])
        self.assertEqual(-1180, staged["invoice_value"])
        self.assertEqual(-1000, staged["taxable_value"])
        self.assertEqual(-180, staged["igst"])

    def test_gst_base_includes_sales_income_charges_and_discount_adjustments(self) -> None:
        voucher = SimpleNamespace(id=2741, company_id=1)
        ledger_lines = [
            SimpleNamespace(ledger_name="Shopify Online Receivables", amount=47250.09, is_debit=True),
            SimpleNamespace(ledger_name="B2C Shopify Sales", amount=40042.37, is_debit=False),
            SimpleNamespace(ledger_name="Shipping Charges", amount=1695.00, is_debit=False),
            SimpleNamespace(ledger_name="Discount Given", amount=2000.00, is_debit=True),
            SimpleNamespace(ledger_name="IGST Output", amount=7512.72, is_debit=False),
        ]
        ctx = {
            "company_tag_maps": {1: {"igst output": "outward_gst"}},
            "ledger_meta": {
                (1, "shopify online receivables"): {"primary_group": "Sundry Debtors"},
                (1, "b2c shopify sales"): {"primary_group": "Sales Accounts"},
                (1, "shipping charges"): {"primary_group": "Indirect Incomes"},
                (1, "discount given"): {"primary_group": "Indirect Expenses"},
                (1, "igst output"): {"primary_group": "Duties & Taxes"},
            },
        }

        taxable_value, ledger_category, base_ledger_names, base_dr_cr = _gst_base_amount(ctx, voucher, ledger_lines)

        self.assertEqual(-39737.37, taxable_value)
        self.assertEqual("Expense, Income, Sales", ledger_category)
        self.assertIn("Shipping Charges", base_ledger_names)
        self.assertEqual("Dr/Cr", base_dr_cr)

    def test_source_details_include_day_book_voucher_fields(self) -> None:
        voucher = SimpleNamespace(
            id=10,
            tally_guid="GUID-10",
            sync_run_id=20,
            voucher_number="INV-10",
            voucher_type="Sales GST",
            voucher_date=date(2025, 11, 1),
            effective_date=date(2025, 11, 1),
            reference_number="REF-10",
            reference_date=date(2025, 11, 1),
            party_name="Acme",
            party_gstin="29ABCDE1234F1Z5",
            place_of_supply="Karnataka",
            narration="Delivered to warehouse",
            amount=1180,
            is_cancelled=False,
            is_optional=False,
            irn="IRN-10",
            irn_ack_number="ACK-10",
            irn_ack_date=date(2025, 11, 1),
            eway_bill_number="EWB-10",
            eway_bill_date=date(2025, 11, 1),
            eway_bill_valid_upto=date(2025, 11, 3),
            vehicle_number="KA01AA1234",
            transport_mode="Road",
            transporter_name="Fast Transport",
            transporter_id="29TRANS1234F1Z5",
            distance_km=120,
            bill_to_name="Acme Billing",
            bill_to_address="Billing Address",
            ship_to_name="Acme Warehouse",
            ship_to_address="Warehouse Address",
            entered_by="sai",
            altered_by="sai",
            extra={"dispatch_from": "Bengaluru", "eway_bill_status": "Generated"},
        )
        ledger_line = SimpleNamespace(
            ledger_name="Acme",
            amount=1180,
            is_debit=False,
            cost_centre="Online",
            bill_allocations=[{"type_of_ref": "New Ref", "name": "REF-10", "amount": 1180}],
            extra={},
        )
        ctx = {
            "ledger_lines_by_voucher": {10: [ledger_line]},
            "inventory_lines_by_voucher": {10: []},
            "tax_lines_by_voucher": {10: []},
        }

        details = _source_details(ctx, voucher, [])

        self.assertEqual("IRN-10", details["irn"])
        self.assertEqual("EWB-10", details["eway_bill_number"])
        self.assertEqual("Acme Billing", details["bill_to_name"])
        self.assertEqual("Acme Warehouse", details["ship_to_name"])
        self.assertEqual("Bengaluru", details["header_extra"]["dispatch_from"])
        self.assertEqual("Generated", details["header_extra"]["eway_bill_status"])
        self.assertEqual("REF-10", details["ledger_lines"][0]["bill_allocations"][0]["name"])

    def _transfer_voucher(self) -> SimpleNamespace:
        return SimpleNamespace(
            id=30,
            company_id=1,
            tally_guid="GUID-30",
            sync_run_id=40,
            voucher_number="JV-30",
            voucher_type="Journal",
            voucher_date=date(2025, 11, 1),
            effective_date=date(2025, 11, 1),
            reference_number="JV-30",
            reference_date=date(2025, 11, 1),
            party_name="",
            party_gstin="",
            place_of_supply="Karnataka",
            narration="GST transfer",
            amount=100,
            is_cancelled=False,
            is_optional=False,
            irn=None,
            irn_ack_number=None,
            irn_ack_date=None,
            eway_bill_number=None,
            eway_bill_date=None,
            eway_bill_valid_upto=None,
            vehicle_number=None,
            transport_mode=None,
            transporter_name=None,
            transporter_id=None,
            distance_km=None,
            bill_to_name=None,
            bill_to_address=None,
            ship_to_name=None,
            ship_to_address=None,
            entered_by=None,
            altered_by=None,
            extra={},
        )

    def _transfer_ctx(self, ledger_lines, tag_map=None, ledger_meta=None):
        return {
            "company_tag_maps": {1: tag_map or {}},
            "ledger_meta": {
                (1, key): value
                for key, value in (ledger_meta or {}).items()
            },
            "ledger_lines_by_voucher": {30: ledger_lines},
            "inventory_lines_by_voucher": {30: []},
            "tax_lines_by_voucher": {30: []},
        }

    def test_transfer_row_balanced_when_all_ledgers_are_gst_mapped(self) -> None:
        voucher = self._transfer_voucher()
        lines = [
            SimpleNamespace(ledger_name="Output CGST", amount=100, is_debit=True, cost_centre=None, bill_allocations=[], extra={}),
            SimpleNamespace(ledger_name="GST Payable", amount=100, is_debit=False, cost_centre=None, bill_allocations=[], extra={}),
        ]
        ctx = self._transfer_ctx(
            lines,
            tag_map={"output cgst": "outward_gst", "gst payable": "duties_taxes"},
        )

        row = _transfer_row_from_voucher(ctx, voucher, [], 0.01)

        self.assertIsNotNone(row)
        assert row is not None
        self.assertEqual("balanced", row["classification_status"])
        self.assertEqual(100, row["debit_total"])
        self.assertEqual(100, row["credit_total"])
        self.assertFalse(row["needs_ledger_mapping"])

    def test_transfer_row_excludes_bank_cash_payment_entries(self) -> None:
        voucher = self._transfer_voucher()
        lines = [
            SimpleNamespace(ledger_name="GST Payable", amount=100, is_debit=True, cost_centre=None, bill_allocations=[], extra={}),
            SimpleNamespace(ledger_name="Bank", amount=100, is_debit=False, cost_centre=None, bill_allocations=[], extra={}),
        ]
        ctx = self._transfer_ctx(
            lines,
            tag_map={"gst payable": "duties_taxes"},
            ledger_meta={"bank": {"primary_group": "Bank Accounts", "parent": "Bank Accounts"}},
        )

        row = _transfer_row_from_voucher(ctx, voucher, [], 0.01)

        self.assertIsNone(row)

    def test_transfer_row_needs_review_for_unmapped_gst_ledger(self) -> None:
        voucher = self._transfer_voucher()
        lines = [
            SimpleNamespace(ledger_name="Output CGST", amount=100, is_debit=True, cost_centre=None, bill_allocations=[], extra={}),
            SimpleNamespace(ledger_name="GST Payable", amount=100, is_debit=False, cost_centre=None, bill_allocations=[], extra={}),
        ]
        ctx = self._transfer_ctx(
            lines,
            tag_map={"gst payable": "duties_taxes"},
            ledger_meta={"output cgst": {"primary_group": "Duties & Taxes", "parent": "Duties & Taxes"}},
        )

        row = _transfer_row_from_voucher(ctx, voucher, [], 0.01)

        self.assertIsNotNone(row)
        assert row is not None
        self.assertEqual("needs_review", row["classification_status"])
        self.assertTrue(row["needs_ledger_mapping"])
        self.assertIn("Output CGST", row["unknown_ledgers"])


if __name__ == "__main__":
    unittest.main()
