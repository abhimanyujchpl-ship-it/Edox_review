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

    def fake_list_records(_db, _company_id: int, record_type: str, **_kwargs):
        if record_type == "ledger_entry":
            return ledger_rows
        if record_type == "ledger_voucher_mapping":
            return mapping_rows
        return []

    monkeypatch.setattr(tds_module, "_list_records", fake_list_records)
    monkeypatch.setattr(tds_module, "_derive_ledger_voucher_mapping_defaults", lambda _db, _cid: defaults)

    result = tds_module._list_compute_source_records(db=None, company_id=1, source_mode="ledger")
    assert [row.record_key for row in result] == ["LEDGER-PAY-1"]


def test_list_compute_source_records_for_ledger_applies_year_wise_voucher_mapping(monkeypatch) -> None:
    journal_fy_2024 = tds_module._ledger_voucher_mapping_record_key("HQ", "Journal", "2024-25")
    journal_fy_2025 = tds_module._ledger_voucher_mapping_record_key("HQ", "Journal", "2025-26")

    ledger_rows = [
        _row(
            "LEDGER-JRNL-2024",
            {
                "branch": "HQ",
                "voucher_type": "Journal",
                "accounting_date": "2024-06-15",
                "status": "valid",
            },
        ),
        _row(
            "LEDGER-JRNL-2025",
            {
                "branch": "HQ",
                "voucher_type": "Journal",
                "accounting_date": "2025-06-15",
                "status": "valid",
            },
        ),
    ]
    mapping_rows = [
        _row(
            journal_fy_2024,
            {
                "financial_year": "2024-25",
                "branch": "HQ",
                "voucher_type": "Journal",
                "tds_computation_status": "exclude",
            },
        ),
        _row(
            journal_fy_2025,
            {
                "financial_year": "2025-26",
                "branch": "HQ",
                "voucher_type": "Journal",
                "tds_computation_status": "include",
            },
        ),
    ]
    defaults = {
        tds_module._normalize_key(journal_fy_2024): {"tds_computation_status": "include"},
        tds_module._normalize_key(journal_fy_2025): {"tds_computation_status": "include"},
    }

    def fake_list_records(_db, _company_id: int, record_type: str, **_kwargs):
        if record_type == "ledger_entry":
            return ledger_rows
        if record_type == "ledger_voucher_mapping":
            return mapping_rows
        return []

    monkeypatch.setattr(tds_module, "_list_records", fake_list_records)
    monkeypatch.setattr(tds_module, "_derive_ledger_voucher_mapping_defaults", lambda _db, _cid: defaults)

    result = tds_module._list_compute_source_records(db=None, company_id=1, source_mode="ledger")
    assert [row.record_key for row in result] == ["LEDGER-JRNL-2025"]


def test_list_compute_source_records_for_transaction_uses_transaction_rows(monkeypatch) -> None:
    tx_rows = [
        _row("TX-1", {"status": "valid"}),
        _row("TX-2", {"status": "valid"}),
    ]

    def fake_list_records(_db, _company_id: int, record_type: str, **_kwargs):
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

    def fake_list_records(_db, _company_id: int, record_type: str, **_kwargs):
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


def test_list_computed_transactions_can_exclude_audit_payload(monkeypatch) -> None:
    monkeypatch.setattr(
        tds_module,
        "_collect_computed_transactions_extended",
        lambda *_args, **_kwargs: (
            [
                {"transaction": "TX-1", "audit": {"step": "x"}, "amount": 10},
                {"transaction": "TX-2", "amount": 20},
            ],
            {"total_transactions": 2},
            {"total": 2, "page": 1, "page_size": 25},
        ),
    )

    result = tds_module.list_computed_transactions(
        company_id=1,
        include_audit=False,
        db=None,
        _=None,
    )

    assert len(result["rows"]) == 2
    assert "audit" not in result["rows"][0]
    assert result["rows"][0]["transaction"] == "TX-1"
    assert result["rows"][1]["transaction"] == "TX-2"


def test_computed_rows_signature_uses_short_term_cache(monkeypatch) -> None:
    call_count = {"count": 0}

    def fake_record_type_signature(_db, _cid, _record_type):
        call_count["count"] += 1
        return (1, 1, "now")

    monkeypatch.setattr(tds_module, "_record_type_signature", fake_record_type_signature)
    tds_module.COMPUTED_SIGNATURE_CACHE.clear()
    original_ttl = tds_module.COMPUTED_SIGNATURE_CACHE_TTL_SECONDS
    tds_module.COMPUTED_SIGNATURE_CACHE_TTL_SECONDS = 60
    try:
        first = tds_module._computed_rows_signature(db=None, company_id=77, source_mode="transaction", include_deleted=False)
        second = tds_module._computed_rows_signature(db=None, company_id=77, source_mode="transaction", include_deleted=False)
        assert first == second
        assert call_count["count"] == 9
    finally:
        tds_module.COMPUTED_SIGNATURE_CACHE_TTL_SECONDS = original_ttl
        tds_module.COMPUTED_SIGNATURE_CACHE.clear()


def test_collect_cached_compute_page_for_ledger_serializes_only_current_page(monkeypatch) -> None:
    rows = [
        _row("LEDGER-3", {"status": "valid"}),
        _row("LEDGER-2", {"status": "valid"}),
        _row("LEDGER-1", {"status": "valid"}),
    ]

    monkeypatch.setattr(
        tds_module,
        "_list_compute_source_records",
        lambda *_args, **_kwargs: rows,
    )
    monkeypatch.setattr(
        tds_module,
        "_list_records",
        lambda *_args, **_kwargs: [],
    )
    monkeypatch.setattr(
        tds_module,
        "_build_applicability_rule_payload_lookup",
        lambda *_args, **_kwargs: {},
    )
    monkeypatch.setattr(tds_module, "_computed_rows_signature", lambda *_args, **_kwargs: ("ledger-page", 1))

    serialized_keys: list[str] = []

    def fake_serialize(row, **_kwargs):
        serialized_keys.append(str(row.record_key))
        return {
            "transaction": str(row.record_key),
            "section": "194C",
            "person_type": "Individual",
            "residential_status": "Resident",
            "status": "computed",
            "deductee_name": f"Deductee-{row.record_key}",
            "nature_of_transaction": "Contract",
            "data_ingestion_batch": "",
            "data_ingestion_book": "",
            "source_columns": [],
            "tds_applicable": True,
            "final_status": "computed",
            "tds_amount": 100.0,
            "review_status": "pending_review",
            "computed_amount": 1000.0,
            "books_tds": 90.0,
            "variance": 10.0,
            "is_recomputed": False,
        }

    monkeypatch.setattr(tds_module, "_serialize_computed_transaction_row", fake_serialize)

    page_rows, summary, meta = tds_module._collect_cached_compute_page(
        db=None,
        company_id=1,
        source_mode="ledger",
        include_deleted=False,
        page=1,
        page_size=2,
        sort_dir="desc",
    )

    assert [row["transaction"] for row in page_rows] == ["LEDGER-3", "LEDGER-2"]
    assert serialized_keys == ["LEDGER-3", "LEDGER-2"]
    assert summary["total_transactions"] == 3
    assert meta["total"] == 3
    assert meta["summary_scope"] == "page_fast_path"


def test_get_cached_computed_rows_for_ledger_uses_persisted_snapshot(monkeypatch) -> None:
    signature = ("ledger-source", 1)
    digest = tds_module._computed_rows_signature_digest(signature)
    snapshot_record = _row(
        "ledger_compute:snapshot",
        {
            "_snapshot_schema_version": tds_module.LEDGER_COMPUTE_SNAPSHOT_SCHEMA_VERSION,
            "_source_signature_digest": digest,
            "_snapshot_order": 0,
            "row": {
                "transaction": "LEDGER-COMPUTED-1",
                "pan": "AAAPA1111A",
                "computed_amount": 1000.0,
                "tds_amount": 100.0,
                "final_status": "computed",
            },
        },
    )

    monkeypatch.setattr(tds_module, "_computed_rows_signature", lambda *_args, **_kwargs: signature)
    monkeypatch.setattr(
        tds_module,
        "_list_records",
        lambda _db, _cid, record_type, order_desc=True: [snapshot_record]
        if record_type == tds_module.LEDGER_COMPUTE_SNAPSHOT_RECORD_TYPE
        else [],
    )
    monkeypatch.setattr(
        tds_module,
        "_build_computed_serialized_rows",
        lambda *_args, **_kwargs: (_ for _ in ()).throw(AssertionError("raw ledger rows should not be rebuilt")),
    )

    tds_module.COMPUTED_ROWS_CACHE.clear()
    try:
        rows = tds_module._get_cached_computed_rows(
            db=None,
            company_id=1,
            source_mode="ledger",
            include_deleted=False,
        )
    finally:
        tds_module.COMPUTED_ROWS_CACHE.clear()

    assert rows == [
        {
            "transaction": "LEDGER-COMPUTED-1",
            "pan": "AAAPA1111A",
            "computed_amount": 1000.0,
            "tds_amount": 100.0,
            "final_status": "computed",
        }
    ]


def test_coerce_export_cell_value_serializes_collections_and_bytes() -> None:
    assert tds_module._coerce_export_cell_value(["a", 1, True]) == '["a", 1, true]'
    assert tds_module._coerce_export_cell_value({"ledger": "TDS"}) == '{"ledger": "TDS"}'
    assert tds_module._coerce_export_cell_value(b"ledger-bytes") == "ledger-bytes"


def test_coerce_export_cell_value_for_excel_sanitizes_illegal_characters_and_limits_length() -> None:
    raw = f"Start\x00Middle\x07End{('X' * 33000)}"
    value = tds_module._coerce_export_cell_value(raw, for_excel=True)
    assert isinstance(value, str)
    assert "\x00" not in value
    assert "\x07" not in value
    assert value.startswith("StartMiddleEnd")
    assert len(value) == tds_module.EXCEL_MAX_CELL_CHARACTERS


def test_coerce_export_cell_value_drops_nan_and_inf() -> None:
    assert tds_module._coerce_export_cell_value(float("nan")) == ""
    assert tds_module._coerce_export_cell_value(float("inf")) == ""
    assert tds_module._coerce_export_cell_value(float("-inf")) == ""
