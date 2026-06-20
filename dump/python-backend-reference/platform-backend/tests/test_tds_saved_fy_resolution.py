from pathlib import Path
import sys


REPO_ROOT = Path(__file__).resolve().parents[3]
BACKEND_ROOT = REPO_ROOT / "platform" / "backend"
for root in (str(BACKEND_ROOT), str(REPO_ROOT)):
    if root not in sys.path:
        sys.path.insert(0, root)

from modules.compliance_tds.backend import tds_module


def test_resolve_payload_financial_year_prefers_explicit_value() -> None:
    payload = {"financial_year": "FY 2026-27", "accounting_date": "2025-04-10"}
    assert tds_module._resolve_payload_financial_year(payload) == "2026-27"


def test_resolve_payload_financial_year_uses_period_dates_for_ledger_rows() -> None:
    payload = {
        "opening_date": "01/04/2026",
        "closing_date": "31/03/2027",
    }
    assert tds_module._resolve_payload_financial_year(payload) == "2026-27"


def test_resolve_payload_financial_year_supports_two_digit_day_month_year_dates() -> None:
    payload = {
        "accounting_date": "01/04/26",
    }
    assert tds_module._resolve_payload_financial_year(payload) == "2026-27"


def test_resolve_payload_financial_year_ignores_invalid_explicit_and_falls_back_to_dates() -> None:
    payload = {"financial_year": "2026-29", "accounting_date": "2026-05-10"}
    assert tds_module._resolve_payload_financial_year(payload) == "2026-27"


def test_resolve_payload_financial_year_returns_empty_when_unavailable() -> None:
    payload = {"voucher_no": "JV-001"}
    assert tds_module._resolve_payload_financial_year(payload) == ""
