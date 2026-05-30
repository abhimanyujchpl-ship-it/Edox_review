from pathlib import Path
import sys
from types import SimpleNamespace


REPO_ROOT = Path(__file__).resolve().parents[3]
BACKEND_ROOT = REPO_ROOT / "platform" / "backend"
for root in (str(BACKEND_ROOT), str(REPO_ROOT)):
    if root not in sys.path:
        sys.path.insert(0, root)

from modules.compliance_tds.backend import tds_module
from modules.compliance_tds.backend.tds_module import _parse_tally_ledger_excel_rows


def test_parse_tally_ledger_expands_particulars_agst_ref_rows() -> None:
    rows = [
        ("Ledger:", "CIPLA HEALTH-BLR", None, None, None, None, None),
        ("Date", "Particulars", None, "Vch Type", "Vch No.", "Debit", "Credit"),
        ("24-Apr-25", "To", "Kotak Bank A/c No. 9342699000", "Payment", "P/0343", 4538062.00, None),
        (None, "Agst Ref", "3865004515", "45 Days", "1322476.00 Dr", None, None),
        (None, "Agst Ref", "3865004532", "45 Days", "1680509.00 Dr", None, None),
        (None, "Agst Ref", "3865004537", "45 Days", "1535077.00 Dr", None, None),
    ]

    parsed = _parse_tally_ledger_excel_rows(rows)

    assert len(parsed) == 3
    assert [row["Voucher Number"] for row in parsed] == ["P/0343", "P/0343", "P/0343"]
    assert [row["Ref Type"] for row in parsed] == ["Agst Ref", "Agst Ref", "Agst Ref"]
    assert [row["Ref No"] for row in parsed] == ["3865004515", "3865004532", "3865004537"]
    assert [row["Debit Amount"] for row in parsed] == [1322476.0, 1680509.0, 1535077.0]
    assert [row["Credit Amount"] for row in parsed] == [0.0, 0.0, 0.0]


def test_parse_tally_ledger_keeps_multiple_vouchers_for_same_against_ledger() -> None:
    rows = [
        ("Ledger:", "CIPLA HEALTH-BLR", None, None, None, None, None),
        ("Date", "Particulars", None, "Vch Type", "Vch No.", "Debit", "Credit"),
        ("23-Apr-25", "To", "Kotak Bank A/c No. 9342699000", "Payment", "P/0244", 1882409.00, None),
        (None, "Agst Ref", "3865004523", "45 Days", "1882409.00 Dr", None, None),
        ("24-Apr-25", "To", "Kotak Bank A/c No. 9342699000", "Payment", "P/0343", 5194365.00, None),
        (None, "Agst Ref", "3865004515", "45 Days", "1322476.00 Dr", None, None),
        ("24-Apr-25", "To", "Kotak Bank A/c No. 9342699000", "Payment", "P/0344", 1680509.00, None),
        (None, "Agst Ref", "3865004532", "45 Days", "1680509.00 Dr", None, None),
    ]

    parsed = _parse_tally_ledger_excel_rows(rows)

    assert len(parsed) == 3
    assert [row["Voucher Number"] for row in parsed] == ["P/0244", "P/0343", "P/0344"]
    assert [row["Ref No"] for row in parsed] == ["3865004523", "", "3865004532"]
    assert [row["Debit Amount"] for row in parsed] == [1882409.0, 5194365.0, 1680509.0]


def test_parse_tally_ledger_keeps_repeated_voucher_rows_without_date_cell() -> None:
    rows = [
        ("Ledger:", "Professional Tax Payable", None, None, None, None, None),
        ("Date", "Particulars", None, "Vch Type", "Vch No.", "Debit", "Credit"),
        ("30-Apr-25", "By", "Director's Remuneration", "Journal", "Director's Remuneration", None, 200.00),
        (None, "By", "Director's Remuneration", "Journal", "Director's Remuneration", None, 200.00),
    ]

    parsed = _parse_tally_ledger_excel_rows(rows)

    assert len(parsed) == 2
    assert [row["Voucher Number"] for row in parsed] == ["Director's Remuneration", "Director's Remuneration"]
    assert [row["Credit Amount"] for row in parsed] == [200.0, 200.0]
    assert [row["Accounting date"] for row in parsed] == ["2025-04-30", "2025-04-30"]


def test_parse_tally_ledger_keeps_repeated_voucher_rows_with_on_account_continuation() -> None:
    rows = [
        ("Ledger:", "Professional Tax Payable", None, None, None, None, None),
        ("Date", "Particulars", None, "Vch Type", "Vch No.", "Debit", "Credit"),
        ("30-Apr-25", "By", "Director's Remuneration", "Journal", "Director's Remuneration", None, 200.00),
        (None, "On Account", None, None, "200.00 Cr", None, None),
        (None, "APR25", None, None, None, None, None),
        (None, "By", "Director's Remuneration", "Journal", "Director's Remuneration", None, 200.00),
        (None, "On Account", None, None, "200.00 Cr", None, None),
        (None, "APR25", None, None, None, None, None),
    ]

    parsed = _parse_tally_ledger_excel_rows(rows)

    assert len(parsed) == 2
    assert [row["Voucher Number"] for row in parsed] == ["Director's Remuneration", "Director's Remuneration"]
    assert [row["Credit Amount"] for row in parsed] == [200.0, 200.0]
    assert [row["Accounting date"] for row in parsed] == ["2025-04-30", "2025-04-30"]


def test_parse_tally_ledger_keeps_base_row_when_ref_split_is_partial() -> None:
    rows = [
        ("Ledger:", "CIPLA HEALTH-BLR", None, None, None, None, None),
        ("Date", "Particulars", None, "Vch Type", "Vch No.", "Debit", "Credit"),
        ("24-Apr-25", "To", "Kotak Bank A/c No. 9342699000", "Payment", "P/0343", 5194365.00, None),
        (None, "Agst Ref", "3865004515", "45 Days", "1322476.00 Dr", None, None),
    ]

    parsed = _parse_tally_ledger_excel_rows(rows)

    assert len(parsed) == 1
    assert parsed[0]["Voucher Number"] == "P/0343"
    assert parsed[0]["Debit Amount"] == 5194365.0
    assert parsed[0]["Ref Type"] == ""


def test_parse_tally_ledger_carries_explicit_opening_and_closing_balances() -> None:
    rows = [
        ("Ledger:", "Aadya Pharma", "1-Apr-25 to 30-Apr-25", None, None, None, None, None),
        ("Date", "Particulars", None, None, "Vch Type", "Vch No.", "Debit", "Credit"),
        ("1-Apr-25", "To", "Opening Balance", None, None, None, 57148, None),
        ("9-Apr-25", "To", "Sales @ 12%", None, "Sales", "800/25/S/1", 7095, None),
        ("", "By", "Closing Balance", None, None, None, None, 64243),
    ]

    parsed = _parse_tally_ledger_excel_rows(rows)

    assert len(parsed) == 1
    assert parsed[0]["opening_balance"] == 57148.0
    assert parsed[0]["closing_balance"] == 64243.0
    assert parsed[0]["opening_date"] == "2025-04-01"
    assert parsed[0]["closing_date"] == "2025-04-30"

    balance_rows = tds_module._build_tds_payable_balance_rows(
        [
            {
                "branch": parsed[0].get("Branch"),
                "ledger_name": parsed[0].get("Ledger name"),
                "voucher_date": parsed[0].get("Accounting date"),
                "amount": float(parsed[0].get("Debit Amount") or 0) - float(parsed[0].get("Credit Amount") or 0),
                "opening_balance": parsed[0].get("opening_balance"),
                "closing_balance": parsed[0].get("closing_balance"),
                "opening_date": parsed[0].get("opening_date"),
                "closing_date": parsed[0].get("closing_date"),
                "ledger_period_start": parsed[0].get("ledger_period_start"),
                "ledger_period_end": parsed[0].get("ledger_period_end"),
            }
        ]
    )
    assert len(balance_rows) == 1
    assert balance_rows[0]["opening_balance"] == 57148.0
    assert balance_rows[0]["closing_balance"] == 64243.0


def test_parse_tally_ledger_preserves_zero_opening_balance_from_balance_section() -> None:
    rows = [
        ("Ledger:", "TDS Payable", "1-Apr-25 to 30-Apr-25", None, None, None, None, None),
        ("Date", "Particulars", None, None, "Vch Type", "Vch No.", "Debit", "Credit"),
        ("1-Apr-25", "To", "Opening Balance", None, None, None, 0, None),
        ("2-Apr-25", "By", "Professional Fees", None, "Journal", "JV-1", None, 21500),
        ("", "By", "Closing Balance", None, None, None, None, 21500),
    ]

    parsed = _parse_tally_ledger_excel_rows(rows)

    assert len(parsed) == 1
    assert parsed[0]["opening_balance"] == 0.0
    assert parsed[0]["closing_balance"] == 21500.0


def test_parse_tally_ledger_signs_opening_and_closing_for_credit_balance_ledgers() -> None:
    rows = [
        ("Ledger:", "TDS", "1-Apr-25 to 30-Apr-25", None, None, None, None, None),
        ("Date", "Particulars", None, None, "Vch Type", "Vch No.", "Debit", "Credit"),
        ("1-Apr-25", "By", "Opening Balance", None, None, None, None, 4300065.64),
        ("2-Apr-25", "To", "Kotak Bank", None, "Payment", "P/025", 527318, None),
        ("", "To", "Closing Balance", 3233809.64, None, None, None, None),
    ]

    parsed = _parse_tally_ledger_excel_rows(rows)

    assert len(parsed) == 1
    assert parsed[0]["opening_balance"] == -4300065.64
    assert parsed[0]["closing_balance"] == -3233809.64

    balance_rows = tds_module._build_tds_payable_balance_rows(
        [
            {
                "branch": parsed[0].get("Branch"),
                "ledger_name": parsed[0].get("Ledger name"),
                "voucher_date": parsed[0].get("Accounting date"),
                "amount": float(parsed[0].get("Debit Amount") or 0) - float(parsed[0].get("Credit Amount") or 0),
                "opening_balance": parsed[0].get("opening_balance"),
                "closing_balance": parsed[0].get("closing_balance"),
                "opening_date": parsed[0].get("opening_date"),
                "closing_date": parsed[0].get("closing_date"),
                "ledger_period_start": parsed[0].get("ledger_period_start"),
                "ledger_period_end": parsed[0].get("ledger_period_end"),
            }
        ]
    )
    assert len(balance_rows) == 1
    assert balance_rows[0]["opening_balance"] == -4300065.64
    assert balance_rows[0]["closing_balance"] == -3233809.64


def test_parse_tally_ledger_signs_balances_when_to_by_marker_is_in_pre_voucher_columns() -> None:
    rows = [
        ("Ledger:", "TDS", "1-Apr-25 to 30-Apr-25", None, None, None, None, None),
        ("Date", "Particulars", None, None, "Vch Type", "Vch No.", "Debit", "Credit"),
        ("1-Apr-25", "Opening Balance", "By", 4300065.64, None, None, None, None),
        ("2-Apr-25", "To", "Kotak Bank", None, "Payment", "P/025", 527318, None),
        ("", "Closing Balance", "To", 3233809.64, None, None, None, None),
    ]

    parsed = _parse_tally_ledger_excel_rows(rows)

    assert len(parsed) == 1
    assert parsed[0]["opening_balance"] == -4300065.64
    assert parsed[0]["closing_balance"] == -3233809.64


def test_parse_tally_ledger_signs_balances_when_side_is_only_dr_cr_amount_token() -> None:
    rows = [
        ("Ledger:", "TDS", "1-Apr-25 to 30-Apr-25", None, None, None, None, None),
        ("Date", "Particulars", None, None, "Vch Type", "Vch No.", "Debit", "Credit"),
        ("1-Apr-25", "Opening Balance", "4300065.64 Cr", None, None, None, None, None),
        ("2-Apr-25", "To", "Kotak Bank", None, "Payment", "P/025", 527318, None),
        ("", "Closing Balance", "3233809.64 Dr", None, None, None, None, None),
    ]

    parsed = _parse_tally_ledger_excel_rows(rows)

    assert len(parsed) == 1
    assert parsed[0]["opening_balance"] == -4300065.64
    assert parsed[0]["closing_balance"] == -3233809.64


def test_parse_tally_ledger_opening_sign_honors_dr_cr_amount_token_in_debit_credit_column() -> None:
    rows = [
        ("Ledger:", "TDS", "1-Apr-25 to 30-Apr-25", None, None, None, None, None),
        ("Date", "Particulars", None, None, "Vch Type", "Vch No.", "Debit", "Credit"),
        # Amount token carries Cr side but appears under Debit column.
        ("1-Apr-25", "Opening Balance", None, None, None, None, "4300065.64 Cr", None),
        ("2-Apr-25", "To", "Kotak Bank", None, "Payment", "P/025", 527318, None),
        ("", "Closing Balance", "To", 3233809.64, None, None, None, None),
    ]

    parsed = _parse_tally_ledger_excel_rows(rows)

    assert len(parsed) == 1
    assert parsed[0]["opening_balance"] == -4300065.64
    assert parsed[0]["closing_balance"] == -3233809.64


def test_parse_tally_ledger_opening_sign_prefers_debit_credit_columns_over_to_by_marker() -> None:
    rows = [
        ("Ledger:", "TDS", "1-Apr-25 to 30-Apr-25", None, None, None, None, None),
        ("Date", "Particulars", None, None, "Vch Type", "Vch No.", "Debit", "Credit"),
        # Side marker says "To", but balance is present in Credit column.
        ("1-Apr-25", "To", "Opening Balance", None, None, None, None, 4300065.64),
        ("2-Apr-25", "To", "Kotak Bank", None, "Payment", "P/025", 527318, None),
        ("", "To", "Closing Balance", 3233809.64, None, None, None, None),
    ]

    parsed = _parse_tally_ledger_excel_rows(rows)

    assert len(parsed) == 1
    assert parsed[0]["opening_balance"] == -4300065.64


def test_parse_tally_ledger_does_not_treat_reference_text_with_opening_balance_as_balance_row() -> None:
    rows = [
        ("Ledger:", "TDS 194C", "1-Apr-25 to 31-Mar-26", None, None, None, None, None),
        ("Date", "Particulars", None, None, "Vch Type", "Vch No.", "Debit", "Credit"),
        ("1-Apr-25", "By", "Opening Balance", None, None, None, None, 5122.0),
        ("29-Apr-25", "To", "ICICI Gandhinagar Bank : 369305000377", None, "Payment", "93", 5184.0, None),
        (None, None, "New Ref", "Paid Againest Opening Balance", None, 5184.0, "Dr", None),
        ("", "To", "Closing Balance", 6183.7, None, None, None, None),
    ]

    parsed = _parse_tally_ledger_excel_rows(rows)

    assert len(parsed) == 1
    assert parsed[0]["opening_balance"] == -5122.0
    assert parsed[0]["closing_balance"] == -6183.7


def test_build_tds_payable_balance_rows_does_not_resolve_generic_amount_as_opening_balance() -> None:
    balance_rows = tds_module._build_tds_payable_balance_rows(
        [
            {
                "branch": "AZP BLR",
                "ledger_name": "Aadya Pharma",
                "voucher_date": "2025-04-09",
                "amount": 7095.0,
                "ledger_period_start": "2025-04-01",
                "ledger_period_end": "2025-04-30",
            }
        ]
    )
    assert len(balance_rows) == 1
    assert balance_rows[0]["opening_balance"] == 0.0
    assert balance_rows[0]["closing_balance"] == 7095.0


def test_build_tds_payable_balance_rows_does_not_use_first_day_non_opening_movement_as_opening_balance() -> None:
    balance_rows = tds_module._build_tds_payable_balance_rows(
        [
            {
                "branch": "HQ",
                "ledger_name": "TDS Payable",
                "voucher_date": "2025-04-01",
                "amount": -21500.0,
                "classification": "deduction",
                "ledger_period_start": "2025-04-01",
                "ledger_period_end": "2025-04-30",
            }
        ]
    )

    assert len(balance_rows) == 1
    assert balance_rows[0]["opening_balance"] == 0.0
    assert balance_rows[0]["closing_balance"] == -21500.0


def test_build_tds_payable_balance_rows_parses_cr_dr_marked_explicit_balances() -> None:
    balance_rows = tds_module._build_tds_payable_balance_rows(
        [
            {
                "branch": "AZP BLR",
                "ledger_name": "TDS",
                "voucher_date": "2025-04-01",
                "amount": 527318.0,
                "opening_balance": "4300065.64 Cr",
                "closing_balance": "3233809.64 Dr",
                "ledger_period_start": "2025-04-01",
                "ledger_period_end": "2025-04-30",
            }
        ]
    )
    assert len(balance_rows) == 1
    assert balance_rows[0]["opening_balance"] == -4300065.64
    assert balance_rows[0]["closing_balance"] == 3233809.64


def test_validate_ledger_preserves_explicit_opening_closing_fields(monkeypatch) -> None:
    class _FakeQueryCount:
        def filter(self, *_args, **_kwargs):
            return self

        def scalar(self):
            return 0

    class _FakeQueryRows:
        def filter(self, *_args, **_kwargs):
            return self

        def yield_per(self, _size):
            return []

    class _FakeDb:
        def query(self, *args, **_kwargs):
            if len(args) == 1:
                return _FakeQueryCount()
            return _FakeQueryRows()

    monkeypatch.setattr(tds_module, "_find_records_by_keys", lambda *_args, **_kwargs: {})

    rows = [
        {
            "Accounting date": "02-Apr-25",
            "Voucher type": "Payment",
            "Voucher Number": "P/025",
            "Debit Amount": 527318.0,
            "Credit Amount": 0.0,
            "Ledger name": "TDS",
            "Against Ledger": "Kotak Bank O/D A/c-8013719162",
            "opening_date": "2025-04-01",
            "closing_date": "2025-04-30",
            "opening_balance": -4300065.64,
            "closing_balance": -3233809.64,
            "ledger_period_start": "2025-04-01",
            "ledger_period_end": "2025-04-30",
            "Branch": "AZP BLR",
        }
    ]

    result = tds_module._validate_ledger(_FakeDb(), 1, rows)
    assert len(result["errors"]) == 0
    assert len(result["preview_rows"]) == 1
    normalized = result["preview_rows"][0]
    assert normalized["opening_date"] == "2025-04-01"
    assert normalized["closing_date"] == "2025-04-30"
    assert normalized["opening_balance"] == -4300065.64
    assert normalized["closing_balance"] == -3233809.64
    assert normalized["ledger_period_start"] == "2025-04-01"
    assert normalized["ledger_period_end"] == "2025-04-30"


def test_validate_ledger_parses_cr_dr_marked_opening_closing_fields(monkeypatch) -> None:
    class _FakeQueryCount:
        def filter(self, *_args, **_kwargs):
            return self

        def scalar(self):
            return 0

    class _FakeQueryRows:
        def filter(self, *_args, **_kwargs):
            return self

        def yield_per(self, _size):
            return []

    class _FakeDb:
        def query(self, *args, **_kwargs):
            if len(args) == 1:
                return _FakeQueryCount()
            return _FakeQueryRows()

    monkeypatch.setattr(tds_module, "_find_records_by_keys", lambda *_args, **_kwargs: {})

    rows = [
        {
            "Accounting date": "02-Apr-25",
            "Voucher type": "Payment",
            "Voucher Number": "P/025",
            "Debit Amount": 527318.0,
            "Credit Amount": 0.0,
            "Ledger name": "TDS",
            "Against Ledger": "Kotak Bank O/D A/c-8013719162",
            "opening_balance": "4300065.64 Cr",
            "closing_balance": "3233809.64 Dr",
            "ledger_period_start": "2025-04-01",
            "ledger_period_end": "2025-04-30",
            "Branch": "AZP BLR",
        }
    ]

    result = tds_module._validate_ledger(_FakeDb(), 1, rows)
    assert len(result["errors"]) == 0
    assert len(result["preview_rows"]) == 1
    normalized = result["preview_rows"][0]
    assert normalized["opening_balance"] == -4300065.64
    assert normalized["closing_balance"] == 3233809.64


def test_validate_ledger_allows_repeated_upload_rows_as_valid(monkeypatch) -> None:
    class _FakeQueryCount:
        def filter(self, *_args, **_kwargs):
            return self

        def scalar(self):
            return 0

    class _FakeQueryRows:
        def filter(self, *_args, **_kwargs):
            return self

        def yield_per(self, _size):
            return []

    class _FakeDb:
        def query(self, *args, **_kwargs):
            if len(args) == 1:
                return _FakeQueryCount()
            return _FakeQueryRows()

    monkeypatch.setattr(tds_module, "_find_records_by_keys", lambda *_args, **_kwargs: {})

    rows = [
        {
            "Accounting date": "30-Apr-25",
            "Voucher type": "Journal",
            "Voucher Number": "Director's Remuneration",
            "Debit Amount": 0.0,
            "Credit Amount": 200.0,
            "Ledger name": "Professional Tax Payable",
            "Against Ledger": "Director's Remuneration",
            "Ref Type": "On Account",
            "Ref No": "200",
            "Branch": "AZP BLR",
        },
        {
            "Accounting date": "30-Apr-25",
            "Voucher type": "Journal",
            "Voucher Number": "Director's Remuneration",
            "Debit Amount": 0.0,
            "Credit Amount": 200.0,
            "Ledger name": "Professional Tax Payable",
            "Against Ledger": "Director's Remuneration",
            "Ref Type": "On Account",
            "Ref No": "200",
            "Branch": "AZP BLR",
        },
    ]

    result = tds_module._validate_ledger(_FakeDb(), 1, rows)

    assert len(result["errors"]) == 0
    assert [row["status"] for row in result["preview_rows"]] == ["valid", "valid"]
    assert any("repeated" in str(msg).lower() for msg in result.get("warnings", []))


def test_validate_ledger_assigns_edox_voucher_numbers_for_blank_values(monkeypatch) -> None:
    class _FakeQueryCount:
        def filter(self, *_args, **_kwargs):
            return self

        def scalar(self):
            return 0

    class _FakeQueryRows:
        def filter(self, *_args, **_kwargs):
            return self

        def yield_per(self, _size):
            return []

    class _FakeDb:
        def query(self, *args, **_kwargs):
            if len(args) == 1:
                return _FakeQueryCount()
            return _FakeQueryRows()

    monkeypatch.setattr(tds_module, "_find_records_by_keys", lambda *_args, **_kwargs: {})

    rows = [
        {
            "Accounting date": "30-Apr-25",
            "Voucher type": "Journal",
            "Voucher Number": "",
            "Debit Amount": 150.0,
            "Credit Amount": 0.0,
            "Ledger name": "Professional Tax Payable",
            "Against Ledger": "Director's Remuneration",
            "Branch": "AZP BLR",
        },
        {
            "Accounting date": "30-Apr-25",
            "Voucher type": "Journal",
            "Voucher Number": "",
            "Debit Amount": 250.0,
            "Credit Amount": 0.0,
            "Ledger name": "Professional Tax Payable",
            "Against Ledger": "Director's Remuneration",
            "Branch": "AZP BLR",
        },
    ]

    result = tds_module._validate_ledger(_FakeDb(), 1, rows)

    assert len(result["errors"]) == 0
    assert len(result["preview_rows"]) == 2
    assert [row["voucher_no"] for row in result["preview_rows"]] == ["Blank#1", "Blank#1"]


def test_validate_ledger_preserves_blank_ref_no_when_uploaded_ref_no_is_blank(monkeypatch) -> None:
    class _FakeQueryCount:
        def filter(self, *_args, **_kwargs):
            return self

        def scalar(self):
            return 0

    class _FakeQueryRows:
        def filter(self, *_args, **_kwargs):
            return self

        def yield_per(self, _size):
            return []

    class _FakeDb:
        def query(self, *args, **_kwargs):
            if len(args) == 1:
                return _FakeQueryCount()
            return _FakeQueryRows()

    monkeypatch.setattr(tds_module, "_find_records_by_keys", lambda *_args, **_kwargs: {})

    rows = [
        {
            "Accounting date": "30-Apr-25",
            "Voucher type": "Journal",
            "Voucher Number": "JV-100",
            "Ref No": "",
            "Debit Amount": 150.0,
            "Credit Amount": 0.0,
            "Ledger name": "Professional Tax Payable",
            "Against Ledger": "Director's Remuneration",
            "Branch": "AZP BLR",
        },
    ]

    result = tds_module._validate_ledger(_FakeDb(), 1, rows)

    assert len(result["errors"]) == 0
    assert len(result["preview_rows"]) == 1
    assert result["preview_rows"][0]["voucher_no"] == "JV-100"
    assert result["preview_rows"][0]["ref_no"] == ""


def test_validate_ledger_assigns_edox_voucher_numbers_per_branch_date_voucher_type_scope(monkeypatch) -> None:
    class _FakeQueryCount:
        def filter(self, *_args, **_kwargs):
            return self

        def scalar(self):
            return 0

    class _FakeQueryRows:
        def filter(self, *_args, **_kwargs):
            return self

        def yield_per(self, _size):
            return []

    class _FakeDb:
        def query(self, *args, **_kwargs):
            if len(args) == 1:
                return _FakeQueryCount()
            return _FakeQueryRows()

    monkeypatch.setattr(tds_module, "_find_records_by_keys", lambda *_args, **_kwargs: {})

    rows = [
        {
            "Accounting date": "30-Apr-25",
            "Voucher type": "Journal",
            "Voucher Number": "",
            "Debit Amount": 100.0,
            "Credit Amount": 0.0,
            "Ledger name": "Professional Tax Payable",
            "Against Ledger": "Expense A",
            "Branch": "AZP BLR",
        },
        {
            "Accounting date": "30-Apr-25",
            "Voucher type": "Journal",
            "Voucher Number": "",
            "Debit Amount": 200.0,
            "Credit Amount": 0.0,
            "Ledger name": "Professional Tax Payable",
            "Against Ledger": "Expense B",
            "Branch": "AZP BLR",
        },
        {
            "Accounting date": "30-Apr-25",
            "Voucher type": "Payment",
            "Voucher Number": "",
            "Debit Amount": 300.0,
            "Credit Amount": 0.0,
            "Ledger name": "Professional Tax Payable",
            "Against Ledger": "Expense C",
            "Branch": "AZP BLR",
        },
    ]

    result = tds_module._validate_ledger(_FakeDb(), 1, rows)

    assert len(result["errors"]) == 0
    assert len(result["preview_rows"]) == 3
    assert [row["voucher_no"] for row in result["preview_rows"]] == ["Blank#1", "Blank#1", "Blank#2"]


def test_opening_closing_uses_tds_payable_ledger_upload_balance_when_mapping_misses_row(monkeypatch) -> None:
    tds_module.OPENING_CLOSING_CACHE.clear()

    mapping_row = SimpleNamespace(
        status="active",
        payload={
            "ledger_name": "Some Other TDS Payable",
            "treat_as_tds_payable": True,
        },
    )
    ledger_row = SimpleNamespace(
        status="active",
        record_key="OPEN-TDS",
        amount=-1000,
        payload={
            "ledger_name": "TDS Payable",
            "books_ledger_name": "TDS Payable",
            "branch": "BLR",
            "accounting_date": "2025-04-01",
            "voucher_type": "Opening Balance",
            "voucher_no": "OPEN-TDS",
            "reference": "OPEN-TDS",
            "narration": "Opening balance for TDS Payable",
            "debit_amount": 0,
            "credit_amount": 1000,
            "amount": -1000,
            "ledger_period_start": "2025-04-01",
            "ledger_period_end": "2026-03-31",
        },
    )

    def fake_list_records(_db, _company_id, record_type, order_desc=True):
        if record_type == "tds_payable_ledger_mapping":
            return [mapping_row]
        if record_type == "ledger_entry":
            return [ledger_row]
        return []

    monkeypatch.setattr(tds_module, "_list_records", fake_list_records)

    result = tds_module._build_opening_closing_reconciliation(None, 1)
    balance_rows = result["balance_validation"]["rows"]

    assert len(balance_rows) == 1
    assert balance_rows[0]["ledger_name"] == "TDS Payable"
    assert balance_rows[0]["opening_balance"] == -1000
    assert result["balance_validation"]["books_opening_balance"] == -1000
