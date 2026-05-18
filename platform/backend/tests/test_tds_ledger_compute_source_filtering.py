from datetime import datetime
from pathlib import Path
import sys
from types import SimpleNamespace


REPO_ROOT = Path(__file__).resolve().parents[3]
BACKEND_ROOT = REPO_ROOT / "platform" / "backend"
for root in (str(BACKEND_ROOT), str(REPO_ROOT)):
    if root not in sys.path:
        sys.path.insert(0, root)

from modules.Compliance_TDS.backend import tds_module


def _row(record_key: str, payload: dict[str, object], status: str = "active") -> SimpleNamespace:
    now = datetime(2026, 1, 1, 0, 0, 0)
    return SimpleNamespace(
        record_key=record_key,
        payload=payload,
        status=status,
        updated_at=now,
        created_at=now,
    )


def test_is_ledger_row_included_for_compute_respects_ignore_and_voucher_status() -> None:
    include_key = tds_module._ledger_voucher_mapping_record_key("HQ", "Journal")
    include_statuses = {tds_module._normalize_key(include_key): "include"}
    exclude_statuses = {tds_module._normalize_key(include_key): "exclude"}

    ignored_row = _row(
        "LEDGER-IGNORED",
        {
            "branch": "HQ",
            "voucher_type": "Journal",
            "status": "ignored",
        },
    )
    included_row = _row(
        "LEDGER-INCLUDE",
        {
            "branch": "HQ",
            "voucher_type": "Journal",
            "status": "valid",
        },
    )

    assert tds_module._is_ledger_row_included_for_compute(ignored_row, include_statuses) is False
    assert tds_module._is_ledger_row_included_for_compute(included_row, exclude_statuses) is False
    assert tds_module._is_ledger_row_included_for_compute(included_row, include_statuses) is True


def test_list_compute_source_records_for_ledger_uses_voucher_mapping_filters(monkeypatch) -> None:
    journal_key = tds_module._ledger_voucher_mapping_record_key("HQ", "Journal")
    payment_key = tds_module._ledger_voucher_mapping_record_key("HQ", "Payment")

    ledger_rows = [
        _row("LEDGER-JRNL-1", {"branch": "HQ", "voucher_type": "Journal", "status": "valid"}),
        _row("LEDGER-PAY-1", {"branch": "HQ", "voucher_type": "Payment", "status": "valid"}),
        _row("LEDGER-IGNORED", {"branch": "HQ", "voucher_type": "Payment", "status": "ignored"}),
        _row("LEDGER-NO-VT", {"branch": "HQ", "voucher_type": "", "status": "valid"}),
    ]
    mapping_rows = [
        _row(
            journal_key,
            {
                "branch": "HQ",
                "voucher_type": "Journal",
                "tds_computation_status": "exclude",
            },
        ),
    ]
    defaults = {
        tds_module._normalize_key(journal_key): {"tds_computation_status": "include"},
        tds_module._normalize_key(payment_key): {"tds_computation_status": "include"},
    }

    def fake_list_records(_db, _company_id: int, record_type: str):
        if record_type == "ledger_entry":
            return ledger_rows
        if record_type == "ledger_voucher_mapping":
            return mapping_rows
        return []

    monkeypatch.setattr(tds_module, "_list_records", fake_list_records)
    monkeypatch.setattr(tds_module, "_derive_ledger_voucher_mapping_defaults", lambda _db, _cid: defaults)

    result = tds_module._list_compute_source_records(db=None, company_id=1, source_mode="ledger")
    assert [row.record_key for row in result] == ["LEDGER-PAY-1"]


def test_list_compute_source_records_for_transaction_uses_transaction_rows(monkeypatch) -> None:
    tx_rows = [
        _row("TX-1", {"status": "valid"}),
        _row("TX-2", {"status": "valid"}),
    ]

    def fake_list_records(_db, _company_id: int, record_type: str):
        if record_type == "transaction":
            return tx_rows
        return []

    monkeypatch.setattr(tds_module, "_list_records", fake_list_records)

    result = tds_module._list_compute_source_records(db=None, company_id=1, source_mode="transaction")
    assert [row.record_key for row in result] == ["TX-1", "TX-2"]


def test_build_coa_ledger_identity_lookup_matches_by_ledger_name(monkeypatch) -> None:
    coa_rows = [
        _row("COA-1", {"ledger_name": "Acme Supplies", "pan": "ABCDE1234F", "gstin": "", "tan": ""}),
        _row("COA-2", {"ledger_name": "Acme Supplies", "pan": "ABCDE1234F", "gstin": "22ABCDE1234F1Z5", "tan": "ABCD12345E"}),
    ]

    def fake_list_records(_db, _company_id: int, record_type: str):
        if record_type == "chart_of_accounts":
            return coa_rows
        return []

    monkeypatch.setattr(tds_module, "_list_records", fake_list_records)

    lookup = tds_module._build_coa_ledger_identity_lookup(db=None, company_id=1)
    key = tds_module._normalize_key("Acme Supplies")
    assert key in lookup
    assert lookup[key]["pan"] == "ABCDE1234F"
    assert lookup[key]["gstin"] == "22ABCDE1234F1Z5"
    assert lookup[key]["tan"] == "ABCD12345E"
