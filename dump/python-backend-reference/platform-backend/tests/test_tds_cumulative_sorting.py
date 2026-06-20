from datetime import datetime
from pathlib import Path
import sys
from types import SimpleNamespace


REPO_ROOT = Path(__file__).resolve().parents[3]
BACKEND_ROOT = REPO_ROOT / "platform" / "backend"
for root in (str(BACKEND_ROOT), str(REPO_ROOT)):
    if root not in sys.path:
        sys.path.insert(0, root)

from modules.compliance_tds.backend.tds_module import _transaction_cumulative_sort_key


def _tx_row(record_key: str, payload: dict[str, str]) -> SimpleNamespace:
    return SimpleNamespace(
        record_key=record_key,
        payload=payload,
        updated_at=datetime(2026, 1, 1),
        created_at=datetime(2025, 1, 1),
    )


def test_cumulative_sort_uses_accounting_date_as_primary_key() -> None:
    first = _tx_row(
        "TX-1",
        {
            "accounting_date": "2025-04-01",
            "invoice_date": "2025-12-31",
            "invoice_no": "INV-002",
        },
    )
    second = _tx_row(
        "TX-2",
        {
            "accounting_date": "2025-04-02",
            "invoice_date": "2025-01-01",
            "invoice_no": "INV-001",
        },
    )

    ordered = sorted([second, first], key=_transaction_cumulative_sort_key)
    assert [row.record_key for row in ordered] == ["TX-1", "TX-2"]


def test_cumulative_sort_uses_invoice_number_when_accounting_date_matches() -> None:
    tx10 = _tx_row("TX-10", {"accounting_date": "2025-04-01", "invoice_no": "INV-10"})
    tx2 = _tx_row("TX-2", {"accounting_date": "2025-04-01", "invoice_no": "INV-2"})
    tx1 = _tx_row("TX-1", {"accounting_date": "2025-04-01", "invoice_no": "INV-1"})

    ordered = sorted([tx10, tx2, tx1], key=_transaction_cumulative_sort_key)
    assert [row.record_key for row in ordered] == ["TX-1", "TX-2", "TX-10"]
