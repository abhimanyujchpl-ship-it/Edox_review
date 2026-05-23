from datetime import date
from types import SimpleNamespace
import unittest

from app.modules.connectors.api import reports


def _voucher() -> SimpleNamespace:
    return SimpleNamespace(
        id=1,
        company_id=1,
        voucher_date=date(2025, 4, 15),
        reference_number="REF-1",
        voucher_number="VCH-1",
        voucher_type="Journal",
        party_name="Acme Vendors",
        party_gstin="29ABCDE1234F1Z5",
        narration="TDS voucher narration",
        amount=0,
    )


def _line(line_id: int, ledger_name: str, amount: float, is_debit: bool) -> SimpleNamespace:
    return SimpleNamespace(id=line_id, voucher_id=1, ledger_name=ledger_name, amount=amount, is_debit=is_debit)


def _ctx(lines: list[SimpleNamespace], ledger_meta: dict[str, dict[str, str]], mapped_tags: dict[str, str]) -> dict:
    return {
        "company_tag_maps": {1: {reports._normalize_ledger_key(key): value for key, value in mapped_tags.items()}},
        "ledger_meta": {
            (1, reports._normalize_ledger_key(key)): value
            for key, value in ledger_meta.items()
        },
        "ledger_lines_by_voucher": {1: lines},
        "tax_lines_by_voucher": {1: []},
        "inventory_lines_by_voucher": {1: []},
        "entity_gstin_map": {},
        "company_map": {},
    }


class ConnectorTdsReportTests(unittest.TestCase):
    def test_tds_voucher_amount_is_credit_minus_debit_and_rate_uses_gross(self) -> None:
        voucher = _voucher()
        lines = [
            _line(1, "Professional Fees", 1000, True),
            _line(2, "Acme Vendors", 900, False),
            _line(3, "TDS Payable", 100, False),
        ]
        ctx = _ctx(
            lines,
            {
                "Professional Fees": {"primary_group": "Indirect Expenses"},
                "Acme Vendors": {"primary_group": "Sundry Creditors", "pan": "ABCDE1234F", "gstin": "29ABCDE1234F1Z5"},
                "TDS Payable": {"primary_group": "Duties & Taxes"},
            },
            {"TDS Payable": "tds_payable"},
        )

        rows, exceptions = reports._build_tds_report_rows([voucher], ctx)

        self.assertEqual([], exceptions)
        self.assertEqual(1, len(rows))
        self.assertEqual("29ABCDE1234F1Z5", rows[0]["gstn"])
        self.assertEqual("TDS voucher narration", rows[0]["narration"])
        self.assertEqual("Professional Fees", rows[0]["expense_ledger_name"])
        self.assertEqual("Dr", rows[0]["expense_dr_cr"])
        self.assertEqual(1000, rows[0]["expense_dr_amount"])
        self.assertEqual(0, rows[0]["expense_cr_amount"])
        self.assertEqual(1000, rows[0]["gross_amount"])
        self.assertEqual("Cr", rows[0]["tds_dr_cr"])
        self.assertEqual(0, rows[0]["tds_dr_amount"])
        self.assertEqual(100, rows[0]["tds_cr_amount"])
        self.assertEqual(100, rows[0]["tds_amount"])
        self.assertEqual(0, rows[0]["dr_amount"])
        self.assertEqual(100, rows[0]["cr_amount"])
        self.assertEqual(900, rows[0]["net_payable"])
        self.assertEqual(10, rows[0]["tds_rate"])

    def test_tds_voucher_gross_uses_only_allowed_primary_groups(self) -> None:
        voucher = _voucher()
        lines = [
            _line(1, "Professional Fees", 2500, True),
            _line(2, "Acme Vendors", 2450, False),
            _line(3, "TDS Payable", 50, False),
        ]
        ctx = _ctx(
            lines,
            {
                "Acme Vendors": {"primary_group": "Sundry Creditors", "pan": "ABCDE1234F"},
                "TDS Payable": {"primary_group": "Duties & Taxes"},
            },
            {"TDS Payable": "tds_payable"},
        )

        rows, exceptions = reports._build_tds_report_rows([voucher], ctx)

        self.assertEqual([], exceptions)
        self.assertEqual(1, len(rows))
        self.assertEqual(0, rows[0]["gross_amount"])
        self.assertEqual(50, rows[0]["tds_amount"])
        self.assertEqual("", rows[0]["tds_rate"])

    def test_unmapped_tds_section_ledger_under_duties_is_not_counted_as_tds_amount(self) -> None:
        voucher = _voucher()
        lines = [
            _line(1, "Contractor Charges", 1200, True),
            _line(2, "Acme Vendors", 1188, False),
            _line(3, "194C Payable", 12, False),
        ]
        ctx = _ctx(
            lines,
            {
                "Contractor Charges": {"primary_group": "Direct Expenses"},
                "Acme Vendors": {"primary_group": "Sundry Creditors", "pan": "ABCDE1234F"},
                "194C Payable": {"primary_group": "Duties & Taxes"},
            },
            {},
        )

        rows, _exceptions = reports._build_tds_report_rows([voucher], ctx)

        self.assertEqual(1, len(rows))
        self.assertEqual("Contractor Charges", rows[0]["expense_ledger_name"])
        self.assertEqual("", rows[0]["tds_ledger_name"])
        self.assertEqual(1200, rows[0]["gross_amount"])
        self.assertEqual(0, rows[0]["tds_amount"])

    def test_mapped_tds_payable_section_ledger_is_reported_with_group_gross(self) -> None:
        voucher = _voucher()
        lines = [
            _line(1, "Contractor Charges", 1200, True),
            _line(2, "Acme Vendors", 1188, False),
            _line(3, "194C Payable", 12, False),
        ]
        ctx = _ctx(
            lines,
            {
                "Contractor Charges": {"primary_group": "Direct Expenses"},
                "Acme Vendors": {"primary_group": "Sundry Creditors", "pan": "ABCDE1234F"},
                "194C Payable": {"primary_group": "Duties & Taxes"},
            },
            {"194C Payable": "tds_payable"},
        )

        rows, _exceptions = reports._build_tds_report_rows([voucher], ctx)

        self.assertEqual(1, len(rows))
        self.assertEqual("194C Payable", rows[0]["tds_ledger_name"])
        self.assertEqual(1200, rows[0]["gross_amount"])
        self.assertEqual(12, rows[0]["tds_amount"])
        self.assertEqual(1, rows[0]["tds_rate"])

    def test_multiple_base_ledgers_are_reported_separately_and_credit_base_is_included(self) -> None:
        voucher = _voucher()
        lines = [
            _line(1, "Professional Fees", 1000, True),
            _line(2, "Purchase Return", 300, False),
            _line(3, "Acme Vendors", 1170, False),
            _line(4, "TDS Payable", 130, False),
        ]
        ctx = _ctx(
            lines,
            {
                "Professional Fees": {"primary_group": "Indirect Expenses"},
                "Purchase Return": {"primary_group": "Purchase Accounts"},
                "Acme Vendors": {"primary_group": "Sundry Creditors", "pan": "ABCDE1234F"},
                "TDS Payable": {"primary_group": "Duties & Taxes"},
            },
            {"TDS Payable": "tds_payable"},
        )

        rows, exceptions = reports._build_tds_report_rows([voucher], ctx)

        self.assertEqual([], exceptions)
        self.assertEqual(2, len(rows))
        self.assertEqual("Professional Fees", rows[0]["expense_ledger_name"])
        self.assertEqual(1000, rows[0]["gross_amount"])
        self.assertEqual("TDS Payable", rows[0]["tds_ledger_name"])
        self.assertEqual(130, rows[0]["tds_amount"])
        self.assertEqual(13, rows[0]["tds_rate"])
        self.assertEqual("Purchase Return", rows[1]["expense_ledger_name"])
        self.assertEqual("Cr", rows[1]["expense_dr_cr"])
        self.assertEqual(0, rows[1]["expense_dr_amount"])
        self.assertEqual(300, rows[1]["expense_cr_amount"])
        self.assertEqual(-300, rows[1]["gross_amount"])
        self.assertEqual("", rows[1]["tds_ledger_name"])
        self.assertEqual("", rows[1]["tds_amount"])
        self.assertEqual("", rows[1]["tds_rate"])
        self.assertEqual(130, sum(reports._to_float(row["tds_amount"]) for row in rows))

    def test_tds_payable_maps_to_highest_expense_base_row(self) -> None:
        voucher = _voucher()
        lines = [
            _line(1, "Professional Fees", 400, True),
            _line(2, "Other Expenses", 1000, True),
            _line(3, "Acme Vendors", 1300, False),
            _line(4, "TDS Payable", 100, False),
        ]
        ctx = _ctx(
            lines,
            {
                "Professional Fees": {"primary_group": "Indirect Expenses"},
                "Other Expenses": {"primary_group": "Indirect Expenses"},
                "Acme Vendors": {"primary_group": "Sundry Creditors", "pan": "ABCDE1234F"},
                "TDS Payable": {"primary_group": "Duties & Taxes"},
            },
            {"TDS Payable": "tds_payable"},
        )

        rows, exceptions = reports._build_tds_report_rows([voucher], ctx)

        self.assertEqual([], exceptions)
        self.assertEqual(2, len(rows))
        self.assertEqual("Professional Fees", rows[0]["expense_ledger_name"])
        self.assertEqual("", rows[0]["tds_ledger_name"])
        self.assertEqual("", rows[0]["tds_amount"])
        self.assertEqual("Other Expenses", rows[1]["expense_ledger_name"])
        self.assertEqual("TDS Payable", rows[1]["tds_ledger_name"])
        self.assertEqual(100, rows[1]["tds_amount"])
        self.assertEqual(10, rows[1]["tds_rate"])

    def test_mapped_tds_receivable_is_not_counted_as_tds_payable(self) -> None:
        voucher = _voucher()
        lines = [
            _line(1, "Commission Income", 5000, False),
            _line(2, "Acme Vendors", 4900, True),
            _line(3, "TDS Receivable", 100, True),
        ]
        ctx = _ctx(
            lines,
            {
                "Commission Income": {"primary_group": "Indirect Expenses"},
                "Acme Vendors": {"primary_group": "Sundry Debtors", "pan": "ABCDE1234F"},
                "TDS Receivable": {"primary_group": "Duties & Taxes"},
            },
            {"TDS Receivable": "tds_receivable"},
        )

        rows, _exceptions = reports._build_tds_report_rows([voucher], ctx)

        self.assertEqual(1, len(rows))
        self.assertEqual("", rows[0]["tds_ledger_name"])
        self.assertEqual(0, rows[0]["tds_amount"])
        self.assertNotIn("TDS Receivable", rows[0]["tds_ledger_name"])

    def test_tds_payable_only_voucher_is_reported_with_zero_gross(self) -> None:
        voucher = _voucher()
        lines = [
            _line(1, "TDS Payable", 100, True),
            _line(2, "Bank", 100, False),
        ]
        ctx = _ctx(
            lines,
            {
                "TDS Payable": {"primary_group": "Duties & Taxes"},
                "Bank": {"primary_group": "Bank Accounts"},
            },
            {"TDS Payable": "tds_payable"},
        )

        rows, _exceptions = reports._build_tds_report_rows([voucher], ctx)

        self.assertEqual(1, len(rows))
        self.assertEqual("", rows[0]["expense_ledger_name"])
        self.assertEqual("TDS Payable", rows[0]["tds_ledger_name"])
        self.assertEqual(0, rows[0]["gross_amount"])
        self.assertEqual("Dr", rows[0]["tds_dr_cr"])
        self.assertEqual(-100, rows[0]["tds_amount"])


if __name__ == "__main__":
    unittest.main()
