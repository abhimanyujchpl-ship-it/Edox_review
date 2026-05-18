from pathlib import Path
import sys


REPO_ROOT = Path(__file__).resolve().parents[3]
BACKEND_ROOT = REPO_ROOT / "platform" / "backend"
for root in (str(BACKEND_ROOT), str(REPO_ROOT)):
    if root not in sys.path:
        sys.path.insert(0, root)

from modules.Compliance_TDS.backend.tds_module import _parse_tally_ledger_excel_rows


def test_parse_tally_ledger_expands_particulars_agst_ref_rows() -> None:
    rows = [
        ("Ledger:", "CIPLA HEALTH-BLR", None, None, None, None, None),
        ("Date", "Particulars", None, "Vch Type", "Vch No.", "Debit", "Credit"),
        ("24-Apr-25", "To", "Kotak Bank A/c No. 9342699000", "Payment", "P/0343", 5194365.00, None),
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
    assert [row["Ref No"] for row in parsed] == ["3865004523", "3865004515", "3865004532"]
