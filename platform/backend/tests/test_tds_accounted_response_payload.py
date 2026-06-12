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


def _snapshot_fixture() -> dict[str, object]:
    return {
        "deducted_rows": [
            {
                "voucher_key": "HQ|2025-04-10|Journal|JV-1",
                "branch": "HQ",
                "accounting_date": "2025-04-10",
                "voucher_type": "Journal",
                "voucher_no": "JV-1",
                "ref_type": "INV",
                "ref_no": "INV-1",
                "narration": "Test deducted row",
                "party_name": "Vendor A",
                "nature_of_transaction_ledger_name": "Professional Fees",
                "taxable_value": 1000.0,
                "gst_total": 180.0,
                "invoice_value": 1180.0,
                "tds_deducted": 100.0,
                "tds_ledger_name": "TDS Payable",
                "tds_ledger_names": ["TDS Payable"],
                "party_amount_calculated": 1080.0,
                "party_amount_actual": 1080.0,
                "party_amount_difference": 0.0,
                "match_status": "Matched",
                "gst_rcm": "No",
                "remarks": "ok",
                "financial_year": "2025-26",
                "month_bucket": "2025-04",
                "month_label": "Apr 2025",
            }
        ],
        "paid_rows": [
            {
                "voucher_key": "HQ|2025-04-15|Payment|PV-1",
                "branch": "HQ",
                "accounting_date": "2025-04-15",
                "voucher_type": "Payment",
                "voucher_no": "PV-1",
                "ref_type": "Challan",
                "ref_no": "CH-1",
                "narration": "Test paid row",
                "tds_ledger_name": "TDS Payable",
                "tds_ledger_names": ["TDS Payable"],
                "amount_paid": 100.0,
                "tds_paid_amount": 100.0,
                "bank_cash_ledger_name": "Bank",
                "bank_cash_amount": 100.0,
                "challan_no": "CH-1",
                "remarks": "ok",
                "financial_year": "2025-26",
                "month_bucket": "2025-04",
                "month_label": "Apr 2025",
            }
        ],
        "balance_rows": [
            {
                "branch": "HQ",
                "tds_ledger_name": "TDS Payable",
                "opening_date": "2025-04-01",
                "opening_balance": 0.0,
                "closing_date": "2025-04-30",
                "uploaded_closing_balance": 0.0,
                "financial_year": "2025-26",
                "month_bucket": "2025-04",
            }
        ],
        "financial_years": ["2025-26"],
        "months": ["2025-04"],
        "branches": ["HQ"],
        "tds_ledger_names": ["TDS Payable"],
        "opening_closing_reconciliation": {
            "ledger_entry_count": 2,
            "opening": {
                "combined_opening_entries": {"count": 1, "amount": 100.0, "rows": [{"id": "OPEN-1"}]},
                "adjustments": {"count": 0, "amount": 0.0, "rows": []},
                "balance_carried_forward": 100.0,
                "books_opening_balance": 100.0,
                "difference_vs_books": 0.0,
            },
            "closing": {
                "tds_deducted_for_period": {"count": 1, "amount": 100.0, "rows": [{"id": "DED-1"}]},
                "tds_paid": {"count": 1, "amount": 100.0, "rows": [{"id": "PAY-1"}]},
                "transfers": {"count": 0, "amount": 0.0, "rows": []},
                "adjustments": {"count": 0, "amount": 0.0, "rows": []},
                "final_ledger_balance": 100.0,
                "books_closing_balance": 100.0,
                "difference_vs_books": 0.0,
            },
            "balance_validation": {
                "rows": [{"branch": "HQ", "ledger_name": "TDS Payable"}],
                "books_opening_balance": 100.0,
                "books_closing_balance": 100.0,
            },
        },
    }


def _ledger_row(record_key: str, payload: dict[str, object], status: str = "active") -> SimpleNamespace:
    now = datetime(2026, 1, 1, 0, 0, 0)
    return SimpleNamespace(
        record_key=record_key,
        payload=payload,
        status=status,
        updated_at=now,
        created_at=now,
    )


def test_accounted_final_rows_ignore_stale_without_expense_tag_for_matched_row(monkeypatch) -> None:
    voucher_key = "HQ | 2025-04-10 | Journal | JV-1 | M_EDOX#2"
    snapshot = {
        "deducted_rows": [
            {
                "voucher_key": voucher_key,
                "source_voucher_key": "HQ | 2025-04-10 | Journal | JV-1",
                "edox_id": "M_EDOX#2",
                "transaction_section_edox_id": "M_EDOX#2",
                "branch": "HQ",
                "accounting_date": "2025-04-10",
                "voucher_type": "Journal",
                "voucher_no": "JV-1",
                "ref_type": "2",
                "ref_no": "2",
                "party_name": "Vendor A",
                "nature_of_transaction_ledger_name": "Professional Fees",
                "taxable_value": 100000.0,
                "gst_total": 0.0,
                "invoice_value": 100000.0,
                "tds_deducted": 1500.0,
                "tds_ledger_name": "TDS Payable",
                "tds_ledger_names": ["TDS Payable"],
                "party_amount_calculated": 98500.0,
                "party_amount_actual": 98500.0,
                "party_amount_difference": 0.0,
                "match_status": "Matched",
                "financial_year": "2025-26",
                "month_bucket": "2025-04",
                "month_label": "Apr 2025",
            }
        ],
        "paid_rows": [],
        "balance_rows": [],
        "branches": ["HQ"],
        "tds_ledger_names": ["TDS Payable"],
        "financial_years": ["2025-26"],
    }
    stale_tag = {
        "record_key": "stale-tag",
        "voucher_key": voucher_key,
        "mapped_nature_of_expense": "Professional Fees",
        "mapped_taxable_value": 100000.0,
        "mapped_gst_total": 1500.0,
        "mapped_invoice_value": 98500.0,
        "expense_tag": "Professional Fees",
    }
    monkeypatch.setattr(tds_module, "_build_tds_accounted_snapshot", lambda *_args, **_kwargs: snapshot)
    monkeypatch.setattr(
        tds_module,
        "_load_accounted_without_expense_tag_index",
        lambda _db, _cid: ({}, {tds_module._normalize_key(voucher_key): stale_tag}),
    )

    result = tds_module._build_tds_accounted_response(
        db=None,
        company_id=1,
        table="deducted",
        deducted_subview="final",
        fast_mode=True,
        include_rows=False,
    )

    row = result["deducted_rows"][0]
    assert row["gst_total"] == 0.0
    assert row.get("mapped_gst_total") is None
    assert row["invoice_value"] == 100000.0
    assert row["party_amount_calculated"] == 98500.0
    assert row["party_amount_actual"] == 98500.0
    assert row["match_status"] == "Matched"


def test_accounted_response_returns_only_requested_table_rows_and_compacts_opening_closing(monkeypatch) -> None:
    monkeypatch.setattr(tds_module, "_build_tds_accounted_snapshot", lambda _db, _cid, fast_mode=False: _snapshot_fixture())
    monkeypatch.setattr(tds_module, "_load_accounted_without_expense_tag_index", lambda _db, _cid: ({}, {}))

    result = tds_module._build_tds_accounted_response(
        db=None,
        company_id=1,
        financial_year="2025-26",
        table="paid",
        include_opening_closing=False,
    )

    assert result["filters"]["table"] == "paid"
    assert result["paid_rows"]
    assert result["deducted_rows"] == []
    assert result["reconciliation_rows"] == []

    opening_closing = result["opening_closing_reconciliation"]
    assert opening_closing["opening"]["combined_opening_entries"]["count"] == 1
    assert "rows" not in opening_closing["opening"]["combined_opening_entries"]
    assert opening_closing["balance_validation"]["rows_count"] == 1


def test_accounted_response_can_include_full_opening_closing_when_requested(monkeypatch) -> None:
    monkeypatch.setattr(tds_module, "_build_tds_accounted_snapshot", lambda _db, _cid, fast_mode=False: _snapshot_fixture())
    monkeypatch.setattr(tds_module, "_load_accounted_without_expense_tag_index", lambda _db, _cid: ({}, {}))

    result = tds_module._build_tds_accounted_response(
        db=None,
        company_id=1,
        financial_year="2025-26",
        table="deducted",
        include_opening_closing=True,
    )

    assert result["filters"]["table"] == "deducted"
    assert result["deducted_rows"]
    assert result["paid_rows"] == []
    assert "rows" in result["opening_closing_reconciliation"]["opening"]["combined_opening_entries"]


def test_accounted_transactions_endpoint_passes_fast_flag(monkeypatch) -> None:
    observed: dict[str, object] = {}

    def fake_build(*_args, **kwargs):
        observed["fast_mode"] = kwargs.get("fast_mode")
        observed["deducted_subview"] = kwargs.get("deducted_subview")
        observed["include_rows"] = kwargs.get("include_rows")
        return {"ok": True, "meta": {"fast_mode": kwargs.get("fast_mode")}}

    monkeypatch.setattr(tds_module, "_build_tds_accounted_response", fake_build)

    result = tds_module.list_tds_accounted_transactions(
        company_id=1,
        fast=True,
        include_rows=False,
        deducted_subview="without_expense",
        db=None,
        _=None,
    )

    assert result["ok"] is True
    assert observed["fast_mode"] is True
    assert observed["deducted_subview"] == "without_expense"
    assert observed["include_rows"] is False


def test_accounted_response_can_skip_duplicated_rows_payload(monkeypatch) -> None:
    monkeypatch.setattr(tds_module, "_build_tds_accounted_snapshot", lambda _db, _cid, fast_mode=False: _snapshot_fixture())
    monkeypatch.setattr(tds_module, "_load_accounted_without_expense_tag_index", lambda _db, _cid: ({}, {}))

    result = tds_module._build_tds_accounted_response(
        db=None,
        company_id=1,
        financial_year="2025-26",
        table="paid",
        include_rows=False,
    )

    assert result["filters"]["table"] == "paid"
    assert result["paid_rows"]
    assert result["rows"] == []
    assert result["summary"]["active_count"] == len(result["paid_rows"])


def test_accounted_response_does_not_pull_fyless_balance_rows_when_fy_selected(monkeypatch) -> None:
    snapshot = _snapshot_fixture()
    snapshot["balance_rows"] = [
        {
            "branch": "HQ",
            "tds_ledger_name": "TDS Payable",
            "opening_date": "2025-04-01",
            "opening_balance": 500.0,
            "closing_date": "2025-04-30",
            "uploaded_closing_balance": 300.0,
            "financial_year": "",
            "month_bucket": "2025-04",
        }
    ]
    monkeypatch.setattr(tds_module, "_build_tds_accounted_snapshot", lambda _db, _cid, fast_mode=False: snapshot)
    monkeypatch.setattr(tds_module, "_load_accounted_without_expense_tag_index", lambda _db, _cid: ({}, {}))
    monkeypatch.setattr(tds_module, "ACCOUNTED_BALANCE_ALLOW_FYLESS_FALLBACK", False)

    result = tds_module._build_tds_accounted_response(
        db=None,
        company_id=1,
        financial_year="2025-26",
        table="reconciliation",
        include_opening_closing=False,
    )

    assert result["reconciliation_rows"] == []
    assert result["summary"]["opening_balance"] == 0.0
    assert result["summary"]["uploaded_closing_balance"] == 0.0
    assert result["opening_balance_details"] == []
    assert result["uploaded_closing_balance_details"] == []


def test_accounted_snapshot_fast_mode_uses_cached_opening_closing(monkeypatch) -> None:
    monkeypatch.setattr(tds_module, "_accounted_snapshot_signature", lambda _db, _cid: (0,))
    monkeypatch.setattr(tds_module, "_build_coa_scope_lookup", lambda _db, _cid: {})
    monkeypatch.setattr(tds_module, "_build_tds_mapping_scope_lookup", lambda _db, _cid: {})
    monkeypatch.setattr(tds_module, "_list_records", lambda _db, _cid, _rtype, order_desc=False: [])
    monkeypatch.setattr(tds_module, "_build_deductee_lookup", lambda _db, _cid: {"by_name": {}})
    monkeypatch.setattr(
        tds_module,
        "_get_opening_closing_reconciliation_cached",
        lambda _cid: {
            "balance_validation": {
                "rows": [
                    {
                        "branch": "HQ",
                        "ledger_name": "TDS Payable",
                        "opening_date": "2025-04-01",
                        "opening_balance": 10.0,
                        "closing_date": "2025-04-30",
                        "closing_balance": 20.0,
                    }
                ],
                "books_opening_balance": 10.0,
                "books_closing_balance": 20.0,
            }
        },
    )
    monkeypatch.setattr(
        tds_module,
        "_build_opening_closing_reconciliation",
        lambda *_args, **_kwargs: (_ for _ in ()).throw(AssertionError("full opening/closing recompute should not run in fast mode")),
    )

    result = tds_module._build_tds_accounted_snapshot(db=None, company_id=1, fast_mode=True)

    assert result["opening_closing_reconciliation"]["balance_validation"]["rows"]
    assert result["balance_rows"]


def test_accounted_snapshot_fast_mode_falls_back_when_opening_closing_cache_missing(monkeypatch) -> None:
    tds_module.ACCOUNTED_SNAPSHOT_CACHE.clear()
    monkeypatch.setattr(tds_module, "_accounted_snapshot_signature", lambda _db, _cid: (0,))
    monkeypatch.setattr(tds_module, "_build_coa_scope_lookup", lambda _db, _cid: {})
    monkeypatch.setattr(tds_module, "_build_tds_mapping_scope_lookup", lambda _db, _cid: {})
    monkeypatch.setattr(tds_module, "_list_records", lambda _db, _cid, _rtype, order_desc=False: [])
    monkeypatch.setattr(tds_module, "_build_deductee_lookup", lambda _db, _cid: {"by_name": {}})
    monkeypatch.setattr(tds_module, "_get_opening_closing_reconciliation_cached", lambda _cid: None)

    observed = {"recomputed": False}

    def fake_full_opening_closing(*_args, **_kwargs):
        observed["recomputed"] = True
        return {
            "balance_validation": {
                "rows": [
                    {
                        "branch": "HQ",
                        "ledger_name": "TDS Payable",
                        "opening_date": "2025-04-01",
                        "opening_balance": 10.0,
                        "closing_date": "2025-04-30",
                        "closing_balance": 20.0,
                    }
                ],
                "books_opening_balance": 10.0,
                "books_closing_balance": 20.0,
            }
        }

    monkeypatch.setattr(tds_module, "_build_opening_closing_reconciliation", fake_full_opening_closing)

    result = tds_module._build_tds_accounted_snapshot(db=None, company_id=1, fast_mode=True)

    assert observed["recomputed"] is True
    assert result["opening_closing_reconciliation"]["balance_validation"]["rows"]
    assert result["balance_rows"]


def test_accounted_snapshot_signature_uses_short_term_cache(monkeypatch) -> None:
    call_count = {"count": 0}

    def fake_record_type_signature(_db, _cid, _record_type):
        call_count["count"] += 1
        return (1, 1, "now")

    monkeypatch.setattr(tds_module, "_record_type_signature", fake_record_type_signature)
    tds_module.ACCOUNTED_SIGNATURE_CACHE.clear()
    original_ttl = tds_module.ACCOUNTED_SIGNATURE_CACHE_TTL_SECONDS
    tds_module.ACCOUNTED_SIGNATURE_CACHE_TTL_SECONDS = 60
    try:
        first = tds_module._accounted_snapshot_signature(db=None, company_id=99)
        second = tds_module._accounted_snapshot_signature(db=None, company_id=99)

        assert first == second
        assert call_count["count"] == 7
    finally:
        tds_module.ACCOUNTED_SIGNATURE_CACHE_TTL_SECONDS = original_ttl


def test_accounted_response_deducted_subview_limits_payload(monkeypatch) -> None:
    snapshot = _snapshot_fixture()
    base_row = dict(snapshot["deducted_rows"][0])
    with_expense_without_party_row = {
        **base_row,
        "voucher_key": "HQ|2025-04-11|Journal|JV-4",
        "voucher_no": "JV-4",
        "ref_no": "INV-4",
        "party_name": "",
        "party_pan": "",
    }
    without_expense_row = {
        **base_row,
        "voucher_key": "HQ|2025-04-12|Journal|JV-2",
        "voucher_no": "JV-2",
        "ref_no": "INV-2",
        "party_name": "Vendor B",
        "nature_of_transaction_ledger_name": "",
        "party_amount_actual": 900.0,
        "party_amount_difference": 180.0,
        "match_status": "Mismatch",
    }
    snapshot["deducted_rows"] = [base_row, with_expense_without_party_row, without_expense_row]

    monkeypatch.setattr(tds_module, "_build_tds_accounted_snapshot", lambda _db, _cid, fast_mode=False: snapshot)
    monkeypatch.setattr(tds_module, "_load_accounted_without_expense_tag_index", lambda _db, _cid: ({}, {}))

    result = tds_module._build_tds_accounted_response(
        db=None,
        company_id=1,
        financial_year="2025-26",
        table="deducted",
        deducted_subview="with_expense_party",
        include_opening_closing=False,
    )

    assert result["filters"]["table"] == "deducted"
    assert result["meta"]["deducted_subview"] == "with_expense_party"
    assert len(result["deducted_rows"]) == 1
    assert result["deducted_with_expense_rows"] == []
    assert result["deducted_without_expense_rows"] == []
    assert result["deducted_final_rows"] == []
    assert result["summary"]["deducted_with_expense_count"] == 1
    assert result["summary"]["deducted_with_expense_without_party_count"] == 1
    assert result["summary"]["deducted_without_expense_count"] == 1
    assert result["summary"]["deducted_final_count"] == 3


def test_accounted_with_expense_without_party_subview_only_returns_without_party_rows(monkeypatch) -> None:
    snapshot = _snapshot_fixture()
    base_row = dict(snapshot["deducted_rows"][0])
    with_expense_without_party_row = {
        **base_row,
        "voucher_key": "HQ|2025-04-11|Journal|JV-4",
        "voucher_no": "JV-4",
        "ref_no": "INV-4",
        "party_name": "",
        "party_pan": "",
    }
    without_expense_row = {
        **base_row,
        "voucher_key": "HQ|2025-04-12|Journal|JV-2",
        "voucher_no": "JV-2",
        "ref_no": "INV-2",
        "party_name": "Vendor B",
        "nature_of_transaction_ledger_name": "",
        "party_amount_actual": 900.0,
        "party_amount_difference": 180.0,
        "match_status": "Mismatch",
    }
    snapshot["deducted_rows"] = [base_row, with_expense_without_party_row, without_expense_row]

    monkeypatch.setattr(tds_module, "_build_tds_accounted_snapshot", lambda _db, _cid, fast_mode=False: snapshot)
    monkeypatch.setattr(tds_module, "_load_accounted_without_expense_tag_index", lambda _db, _cid: ({}, {}))

    result = tds_module._build_tds_accounted_response(
        db=None,
        company_id=1,
        financial_year="2025-26",
        table="deducted",
        deducted_subview="with_expense_without_party",
        include_opening_closing=False,
    )

    assert result["meta"]["deducted_subview"] == "with_expense_without_party"
    assert len(result["deducted_rows"]) == 1
    assert result["deducted_rows"][0]["voucher_no"] == "JV-4"
    assert result["summary"]["deducted_with_expense_count"] == 1
    assert result["summary"]["deducted_with_expense_without_party_count"] == 1
    assert result["summary"]["deducted_without_expense_count"] == 1
    assert result["summary"]["deducted_final_count"] == 3


def test_accounted_without_expense_subview_only_returns_mismatch_rows(monkeypatch) -> None:
    snapshot = _snapshot_fixture()
    base_row = dict(snapshot["deducted_rows"][0])
    matched_without_expense_row = {
        **base_row,
        "voucher_key": "HQ|2025-04-12|Journal|JV-2",
        "voucher_no": "JV-2",
        "ref_no": "INV-2",
        "party_name": "Vendor B",
        "nature_of_transaction_ledger_name": "",
        "party_amount_difference": 0.0,
        "match_status": "Matched",
    }
    mismatch_without_expense_row = {
        **base_row,
        "voucher_key": "HQ|2025-04-13|Journal|JV-3",
        "voucher_no": "JV-3",
        "ref_no": "INV-3",
        "party_name": "Vendor C",
        "nature_of_transaction_ledger_name": "",
        "party_amount_actual": 900.0,
        "party_amount_difference": 180.0,
        "match_status": "Mismatch",
    }
    snapshot["deducted_rows"] = [base_row, matched_without_expense_row, mismatch_without_expense_row]

    monkeypatch.setattr(tds_module, "_build_tds_accounted_snapshot", lambda _db, _cid, fast_mode=False: snapshot)
    monkeypatch.setattr(tds_module, "_load_accounted_without_expense_tag_index", lambda _db, _cid: ({}, {}))

    result = tds_module._build_tds_accounted_response(
        db=None,
        company_id=1,
        financial_year="2025-26",
        table="deducted",
        deducted_subview="without_expense",
        include_opening_closing=False,
    )

    assert result["meta"]["deducted_subview"] == "without_expense"
    assert len(result["deducted_rows"]) == 1
    assert result["deducted_rows"][0]["voucher_no"] == "JV-3"
    assert result["deducted_rows"][0]["match_status"] == "Mismatch"
    assert result["summary"]["deducted_without_expense_count"] == 1
    assert result["summary"]["deducted_final_count"] == 3


def test_accounted_response_skips_without_expense_tag_lookup_for_with_expense_subview_and_loads_for_final(monkeypatch) -> None:
    monkeypatch.setattr(tds_module, "_build_tds_accounted_snapshot", lambda _db, _cid, fast_mode=False: _snapshot_fixture())

    calls = {"count": 0}

    def fake_tag_lookup(_db, _cid):
        calls["count"] += 1
        return ({}, {})

    monkeypatch.setattr(tds_module, "_load_accounted_without_expense_tag_index", fake_tag_lookup)

    tds_module._build_tds_accounted_response(
        db=None,
        company_id=1,
        financial_year="2025-26",
        table="deducted",
        deducted_subview="with_expense_party",
        include_opening_closing=False,
    )
    tds_module._build_tds_accounted_response(
        db=None,
        company_id=1,
        financial_year="2025-26",
        table="deducted",
        deducted_subview="with_expense_without_party",
        include_opening_closing=False,
    )
    final_result = tds_module._build_tds_accounted_response(
        db=None,
        company_id=1,
        financial_year="2025-26",
        table="deducted",
        deducted_subview="final",
        include_opening_closing=False,
    )

    assert calls["count"] == 1
    assert len(final_result["deducted_rows"]) == 1
    assert final_result["deducted_final_rows"] == []


def test_accounted_final_subview_applies_saved_without_expense_mapping(monkeypatch) -> None:
    snapshot = _snapshot_fixture()
    base_row = dict(snapshot["deducted_rows"][0])
    mismatch_row = {
        **base_row,
        "voucher_key": "HQ|2025-04-12|Journal|JV-2",
        "voucher_no": "JV-2",
        "ref_no": "INV-2",
        "party_name": "Vendor B",
        "nature_of_transaction_ledger_name": "",
        "party_amount_actual": 900.0,
        "party_amount_difference": 180.0,
        "match_status": "Mismatch",
        "without_expense_candidates": [
            {
                "voucher_type": "Journal",
                "voucher_no": "JV-2",
                "transaction_map": "Purchase",
                "nature_of_expense": "Consultancy",
                "taxable_value": 850.0,
                "gst_total": 150.0,
                "invoice_value": 1000.0,
            }
        ],
    }
    snapshot["deducted_rows"] = [mismatch_row]

    saved_tag = {
        "voucher_key": mismatch_row["voucher_key"],
        "manual_voucher_type": "Journal",
        "manual_voucher_no": "JV-2",
        "transaction_map": "Purchase",
        "mapped_nature_of_expense": "Consultancy",
        "mapped_taxable_value": 850.0,
        "mapped_gst_total": 150.0,
        "mapped_invoice_value": 1000.0,
        "invoice_no": "INV-2",
        "expense_tag": "Consultancy",
        "without_expense_action": "tagged",
    }

    monkeypatch.setattr(tds_module, "_build_tds_accounted_snapshot", lambda _db, _cid, fast_mode=False: snapshot)
    monkeypatch.setattr(
        tds_module,
        "_load_accounted_without_expense_tag_index",
        lambda _db, _cid: ({}, {tds_module._normalize_key(mismatch_row["voucher_key"]): saved_tag}),
    )

    result = tds_module._build_tds_accounted_response(
        db=None,
        company_id=1,
        financial_year="2025-26",
        table="deducted",
        deducted_subview="final",
        include_opening_closing=False,
    )

    assert len(result["deducted_rows"]) == 1
    mapped_row = result["deducted_rows"][0]
    assert mapped_row["manual_voucher_type"] == "Journal"
    assert mapped_row["manual_voucher_no"] == "JV-2"
    assert mapped_row["transaction_map"] == "Purchase"
    assert mapped_row["nature_of_transaction_ledger_name"] == "Consultancy"
    assert mapped_row["taxable_value"] == 850.0
    assert mapped_row["gst_total"] == 150.0
    assert mapped_row["invoice_value"] == 1000.0
    assert mapped_row["party_amount_calculated"] == 900.0
    assert mapped_row["party_amount_difference"] == 0.0
    assert mapped_row["match_status"] == "Matched"


def test_accounted_response_uses_signature_scoped_cache(monkeypatch) -> None:
    calls = {"snapshot": 0}

    def fake_snapshot(_db, _cid, fast_mode=False):
        calls["snapshot"] += 1
        return _snapshot_fixture()

    monkeypatch.setattr(tds_module, "_accounted_snapshot_signature", lambda _db, _cid: ("same-signature",))
    monkeypatch.setattr(tds_module, "_build_tds_accounted_snapshot", fake_snapshot)
    tds_module.ACCOUNTED_RESPONSE_CACHE.clear()
    try:
        first = tds_module._build_tds_accounted_response(
            db=object(),
            company_id=321,
            financial_year="2025-26",
            table="paid",
            include_opening_closing=False,
        )
        second = tds_module._build_tds_accounted_response(
            db=object(),
            company_id=321,
            financial_year="2025-26",
            table="paid",
            include_opening_closing=False,
        )

        assert first == second
        assert calls["snapshot"] == 1
    finally:
        tds_module.ACCOUNTED_RESPONSE_CACHE.clear()


def test_pan_accounted_reconciliation_uses_final_deducted_subview_data(monkeypatch) -> None:
    class _DummyQuery:
        def __init__(self, rows):
            self._rows = rows

        def filter(self, *_args, **_kwargs):
            return self

        def order_by(self, *_args, **_kwargs):
            return self

        def all(self):
            return list(self._rows)

    class _DummyDb:
        def query(self, model):
            model_name = getattr(model, "__name__", "")
            if model_name == "ComplianceTracesFile":
                return _DummyQuery([])
            if model_name == "ComplianceTracesDeductee":
                return _DummyQuery([])
            return _DummyQuery([])

    monkeypatch.setattr(
        tds_module,
        "_build_tds_accounted_snapshot",
        lambda *_args, **_kwargs: (_ for _ in ()).throw(AssertionError("raw accounted snapshot should not be used here")),
    )

    observed: dict[str, object] = {}

    def fake_accounted_response(*_args, **kwargs):
        observed["table"] = kwargs.get("table")
        observed["deducted_subview"] = kwargs.get("deducted_subview")
        return {
            "options": {"financial_years": ["2025-26"]},
            "deducted_rows": [
                {
                    "financial_year": "2025-26",
                    "accounting_date": "2025-04-01",
                    "month_bucket": "2025-04",
                    "party_pan": "AAAPA1111A",
                    "party_name": "Raw Row",
                    "invoice_value": 1.0,
                    "tds_deducted": 1.0,
                }
            ],
            "deducted_final_rows": [
                {
                    "financial_year": "2025-26",
                    "accounting_date": "2025-04-01",
                    "month_bucket": "2025-04",
                    "party_pan": "AAAPA1111A",
                    "party_name": "Final Row",
                    "invoice_value": 1000.0,
                    "tds_deducted": 100.0,
                }
            ],
        }

    monkeypatch.setattr(tds_module, "_build_tds_accounted_response", fake_accounted_response)

    result = tds_module._reconciliation_pan_left_vs_traces(
        db=_DummyDb(),
        company_id=1,
        left_source="tds_accounted_deducted",
    )

    assert observed["table"] == "deducted"
    assert observed["deducted_subview"] == "final"
    assert result["count"] == 1
    assert result["rows"][0]["pan"] == "AAAPA1111A"
    assert result["rows"][0]["accounted_total_tds"] == 100.0
    assert result["summary"]["accounted_total_tds"] == 100.0


def test_pan_accounted_reconciliation_splits_unknown_pan_by_deductee(monkeypatch) -> None:
    class _DummyQuery:
        def __init__(self, rows):
            self._rows = rows

        def filter(self, *_args, **_kwargs):
            return self

        def order_by(self, *_args, **_kwargs):
            return self

        def all(self):
            return list(self._rows)

    class _DummyDb:
        def query(self, model):
            model_name = getattr(model, "__name__", "")
            if model_name == "ComplianceTracesFile":
                return _DummyQuery([])
            if model_name == "ComplianceTracesDeductee":
                return _DummyQuery([])
            return _DummyQuery([])

    monkeypatch.setattr(
        tds_module,
        "_build_tds_accounted_response",
        lambda *_args, **_kwargs: {
            "options": {"financial_years": ["2025-26"]},
            "deducted_final_rows": [
                {
                    "financial_year": "2025-26",
                    "accounting_date": "2025-04-01",
                    "month_bucket": "2025-04",
                    "party_pan": "",
                    "party_name": "Narpat Ram (Local Transport)",
                    "taxable_value": 1000.0,
                    "tds_deducted": 100.0,
                },
                {
                    "financial_year": "2025-26",
                    "accounting_date": "2025-04-02",
                    "month_bucket": "2025-04",
                    "party_pan": "",
                    "party_name": "Another Unknown Party",
                    "taxable_value": 2000.0,
                    "tds_deducted": 200.0,
                },
            ],
        },
    )

    result = tds_module._reconciliation_pan_left_vs_traces(
        db=_DummyDb(),
        company_id=1,
        left_source="tds_accounted_deducted",
    )

    assert result["count"] == 2
    rows_by_name = {row["deductee_name"]: row for row in result["rows"]}
    assert rows_by_name["Narpat Ram (Local Transport)"]["pan"] == "UNKNOWN"
    assert rows_by_name["Narpat Ram (Local Transport)"]["accounted_total_amount"] == 1000.0
    assert rows_by_name["Narpat Ram (Local Transport)"]["accounted_total_tds"] == 100.0
    assert rows_by_name["Another Unknown Party"]["pan"] == "UNKNOWN"
    assert rows_by_name["Another Unknown Party"]["accounted_total_amount"] == 2000.0
    assert rows_by_name["Another Unknown Party"]["accounted_total_tds"] == 200.0


def test_pan_accounted_reconciliation_prefers_taxable_value_for_amount(monkeypatch) -> None:
    class _DummyQuery:
        def __init__(self, rows):
            self._rows = rows

        def filter(self, *_args, **_kwargs):
            return self

        def order_by(self, *_args, **_kwargs):
            return self

        def all(self):
            return list(self._rows)

    class _DummyDb:
        def query(self, model):
            model_name = getattr(model, "__name__", "")
            if model_name == "ComplianceTracesFile":
                return _DummyQuery([])
            if model_name == "ComplianceTracesDeductee":
                return _DummyQuery([])
            return _DummyQuery([])

    monkeypatch.setattr(
        tds_module,
        "_build_tds_accounted_response",
        lambda *_args, **_kwargs: {
            "options": {"financial_years": ["2025-26"]},
            "deducted_final_rows": [
                {
                    "financial_year": "2025-26",
                    "accounting_date": "2025-04-01",
                    "month_bucket": "2025-04",
                    "party_pan": "AAAPA1111A",
                    "party_name": "Vendor A",
                    "taxable_value": 1000.0,
                    "invoice_value": 1180.0,
                    "tds_deducted": 100.0,
                }
            ],
        },
    )

    result = tds_module._reconciliation_pan_left_vs_traces(
        db=_DummyDb(),
        company_id=1,
        left_source="tds_accounted_deducted",
    )

    assert result["count"] == 1
    assert result["rows"][0]["accounted_total_amount"] == 1000.0
    assert result["rows"][0]["accounted_total_tds"] == 100.0


def test_pan_computed_reconciliation_uses_ledger_compute_rows(monkeypatch) -> None:
    class _DummyQuery:
        def __init__(self, rows):
            self._rows = rows

        def filter(self, *_args, **_kwargs):
            return self

        def order_by(self, *_args, **_kwargs):
            return self

        def all(self):
            return list(self._rows)

    class _DummyDb:
        def query(self, model):
            model_name = getattr(model, "__name__", "")
            if model_name == "ComplianceTracesFile":
                return _DummyQuery([])
            if model_name == "ComplianceTracesDeductee":
                return _DummyQuery([])
            return _DummyQuery([])

    monkeypatch.setattr(
        tds_module,
        "_get_cached_computed_rows",
        lambda *_args, **_kwargs: [
            {
                "financial_year": "2025-26",
                "transaction_date": "2025-04-01",
                "pan": "AAAPA1111A",
                "deductee_name": "Vendor A",
                "amount": 1000.0,
                "tds_amount": 100.0,
            },
            {
                "financial_year": "2025-26",
                "transaction_date": "2025-04-15",
                "pan": "AAAPA1111A",
                "deductee_name": "Vendor A",
                "amount": 250.0,
                "tds_amount": 25.0,
            },
        ],
    )

    result = tds_module._reconciliation_pan_left_vs_traces(
        db=_DummyDb(),
        company_id=1,
        left_source="ledger_compute",
    )

    assert result["count"] == 1
    row = result["rows"][0]
    assert row["pan"] == "AAAPA1111A"
    assert row["computed_total_amount"] == 1250.0
    assert row["computed_total_tds"] == 125.0
    assert result["summary"]["computed_total_tds"] == 125.0


def test_pan_computed_reconciliation_applies_fy_and_quarter_filters(monkeypatch) -> None:
    class _DummyQuery:
        def __init__(self, rows):
            self._rows = rows

        def filter(self, *_args, **_kwargs):
            return self

        def order_by(self, *_args, **_kwargs):
            return self

        def all(self):
            return list(self._rows)

    class _DummyDb:
        def query(self, model):
            model_name = getattr(model, "__name__", "")
            if model_name == "ComplianceTracesFile":
                return _DummyQuery([])
            if model_name == "ComplianceTracesDeductee":
                return _DummyQuery([])
            return _DummyQuery([])

    monkeypatch.setattr(
        tds_module,
        "_get_cached_computed_rows",
        lambda *_args, **_kwargs: [
            {
                "financial_year": "2025-26",
                "transaction_date": "2025-05-01",
                "pan": "AAAPA1111A",
                "deductee_name": "Vendor A",
                "amount": 1000.0,
                "tds_amount": 100.0,
            },
            {
                "financial_year": "2024-25",
                "transaction_date": "2024-12-01",
                "pan": "BBBBB2222B",
                "deductee_name": "Vendor B",
                "amount": 500.0,
                "tds_amount": 50.0,
            },
        ],
    )

    result = tds_module._reconciliation_pan_left_vs_traces(
        db=_DummyDb(),
        company_id=1,
        left_source="ledger_compute",
        financial_year="2025-26",
        quarter="Q1",
    )

    assert result["count"] == 1
    assert result["rows"][0]["pan"] == "AAAPA1111A"
    assert result["summary"]["computed_total_tds"] == 100.0


def test_pan_accounted_vs_computed_reconciliation_uses_ledger_compute_rows(monkeypatch) -> None:
    observed: dict[str, object] = {}

    monkeypatch.setattr(
        tds_module,
        "_build_tds_accounted_response",
        lambda *_args, **_kwargs: {
            "options": {"financial_years": ["2025-26"]},
            "deducted_final_rows": [
                {
                    "financial_year": "2025-26",
                    "accounting_date": "2025-04-05",
                    "month_bucket": "2025-04",
                    "party_pan": "AAAPA1111A",
                    "party_name": "Vendor A",
                    "taxable_value": 1000.0,
                    "tds_deducted": 100.0,
                },
                {
                    "financial_year": "2025-26",
                    "accounting_date": "2025-05-10",
                    "month_bucket": "2025-05",
                    "party_pan": "AAAPA1111A",
                    "party_name": "Vendor A",
                    "taxable_value": 200.0,
                    "tds_deducted": 20.0,
                },
            ],
        },
    )

    def fake_cached_computed_rows(*_args, **kwargs):
        observed["source_mode"] = kwargs.get("source_mode")
        observed["include_deleted"] = kwargs.get("include_deleted")
        return [
            {
                "financial_year": "2025-26",
                "transaction_date": "2025-04-15",
                "pan": "AAAPA1111A",
                "deductee_name": "Vendor A",
                "computed_amount": 990.0,
                "tds_amount": 90.0,
            },
            {
                "financial_year": "2025-26",
                "transaction_date": "2025-05-18",
                "pan": "AAAPA1111A",
                "deductee_name": "Vendor A",
                "computed_amount": 198.0,
                "tds_amount": 18.0,
            },
        ]

    monkeypatch.setattr(tds_module, "_get_cached_computed_rows", fake_cached_computed_rows)

    result = tds_module._reconciliation_pan_accounted_vs_computed(
        db=object(),
        company_id=1,
        financial_year="2025-26",
        quarter="Q1",
    )

    assert observed["source_mode"] == "ledger"
    assert observed["include_deleted"] is False
    assert result["source"]["left"] == "tds_accounted_deducted"
    assert result["source"]["right"] == "ledger_compute"
    assert result["count"] == 1
    row = result["rows"][0]
    assert row["pan"] == "AAAPA1111A"
    assert row["books_total_tds"] == 120.0
    assert row["traces_total_tds"] == 108.0
    assert row["accounted_total_tds"] == 120.0
    assert row["computed_total_tds"] == 108.0
    assert row["difference_total_tds"] == 12.0
    assert row["status"] == "partially_matched"
    assert result["summary"]["accounted_total_tds"] == 120.0
    assert result["summary"]["computed_total_tds"] == 108.0
    assert result["summary"]["difference_total_tds"] == 12.0


def test_accounted_response_short_circuits_when_tds_payable_mapping_missing(monkeypatch) -> None:
    class _DbWithQuery:
        def query(self, *_args, **_kwargs):
            raise AssertionError("database query should not be used in this test")

    observed = {"snapshot_called": False}

    def fake_snapshot(*_args, **_kwargs):
        observed["snapshot_called"] = True
        return _snapshot_fixture()

    monkeypatch.setattr(tds_module, "_accounted_snapshot_signature", lambda _db, _cid: ("sig",))
    monkeypatch.setattr(tds_module, "_build_tds_accounted_snapshot", fake_snapshot)
    monkeypatch.setattr(tds_module, "_tds_payable_mapping_index", lambda _db, _cid: {})
    tds_module.ACCOUNTED_RESPONSE_CACHE.clear()

    result = tds_module._build_tds_accounted_response(
        db=_DbWithQuery(),
        company_id=1,
        table="deducted",
    )

    assert observed["snapshot_called"] is False
    assert result["deducted_rows"] == []
    assert result["summary"]["active_count"] == 0
    assert result["meta"]["tds_payable_mapping_missing"] is True
    assert "not mapped" in str(result["meta"]["tds_payable_mapping_message"]).lower()


def test_accounted_response_filters_to_explicitly_mapped_tds_ledgers(monkeypatch) -> None:
    class _DbWithQuery:
        def query(self, *_args, **_kwargs):
            raise AssertionError("database query should not be used in this test")

    snapshot = _snapshot_fixture()
    base_deducted = dict(snapshot["deducted_rows"][0])
    base_paid = dict(snapshot["paid_rows"][0])
    base_balance = dict(snapshot["balance_rows"][0])
    snapshot["deducted_rows"] = [
        base_deducted,
        {
            **base_deducted,
            "voucher_key": "HQ|2025-04-11|Journal|JV-2",
            "voucher_no": "JV-2",
            "ref_no": "INV-2",
            "tds_ledger_name": "TDS Receivable",
            "tds_ledger_names": ["TDS Receivable"],
        },
        {
            **base_deducted,
            "voucher_key": "HQ|2025-04-12|Journal|JV-3",
            "voucher_no": "JV-3",
            "ref_no": "INV-3",
            "tds_ledger_name": "TDS Payable, TDS Receivable",
            "tds_ledger_names": ["TDS Payable", "TDS Receivable"],
        },
    ]
    snapshot["paid_rows"] = [
        base_paid,
        {
            **base_paid,
            "voucher_key": "HQ|2025-04-16|Payment|PV-2",
            "voucher_no": "PV-2",
            "ref_no": "CH-2",
            "tds_ledger_name": "TDS Receivable",
            "tds_ledger_names": ["TDS Receivable"],
        },
    ]
    snapshot["balance_rows"] = [
        base_balance,
        {
            **base_balance,
            "tds_ledger_name": "TDS Receivable",
        },
    ]
    snapshot["tds_ledger_names"] = ["TDS Payable", "TDS Receivable"]

    monkeypatch.setattr(tds_module, "_accounted_snapshot_signature", lambda _db, _cid: ("sig",))
    monkeypatch.setattr(tds_module, "_build_tds_accounted_snapshot", lambda _db, _cid, fast_mode=False: snapshot)
    monkeypatch.setattr(
        tds_module,
        "_tds_payable_mapping_index",
        lambda _db, _cid: {tds_module._normalize_key("TDS Payable"): {""}},
    )
    monkeypatch.setattr(tds_module, "_load_accounted_without_expense_tag_index", lambda _db, _cid: ({}, {}))
    tds_module.ACCOUNTED_RESPONSE_CACHE.clear()

    result = tds_module._build_tds_accounted_response(
        db=_DbWithQuery(),
        company_id=1,
        financial_year="2025-26",
        table="all",
    )

    assert result["meta"]["tds_payable_mapping_missing"] is False
    assert all("receivable" not in str(row.get("tds_ledger_name") or "").lower() for row in result["deducted_rows"])
    assert all("receivable" not in str(row.get("tds_ledger_name") or "").lower() for row in result["paid_rows"])
    assert all(str(row.get("tds_ledger_name") or "") == "TDS Payable" for row in result["opening_balance_details"])
    filtered_mixed_row = next(row for row in result["deducted_rows"] if row["voucher_no"] == "JV-3")
    assert filtered_mixed_row["tds_ledger_name"] == "TDS Payable"
    assert filtered_mixed_row["tds_ledger_names"] == ["TDS Payable"]
    assert result["options"]["tds_ledger_names"] == ["TDS Payable"]


def test_accounted_response_can_filter_to_tds_receivable_mapping(monkeypatch) -> None:
    class _DbWithQuery:
        def query(self, *_args, **_kwargs):
            raise AssertionError("database query should not be used in this test")

    snapshot = _snapshot_fixture()
    payable_deducted = dict(snapshot["deducted_rows"][0])
    payable_paid = dict(snapshot["paid_rows"][0])
    payable_balance = dict(snapshot["balance_rows"][0])
    snapshot["deducted_rows"] = [
        payable_deducted,
        {
            **payable_deducted,
            "voucher_key": "HQ|2025-04-11|Journal|JV-2",
            "voucher_no": "JV-2",
            "ref_no": "INV-2",
            "tds_ledger_name": "TDS Receivable",
            "tds_ledger_names": ["TDS Receivable"],
        },
    ]
    snapshot["paid_rows"] = [
        payable_paid,
        {
            **payable_paid,
            "voucher_key": "HQ|2025-04-16|Receipt|RV-1",
            "voucher_type": "Receipt",
            "voucher_no": "RV-1",
            "ref_no": "RCPT-1",
            "tds_ledger_name": "TDS Receivable",
            "tds_ledger_names": ["TDS Receivable"],
        },
    ]
    snapshot["balance_rows"] = [
        payable_balance,
        {
            **payable_balance,
            "tds_ledger_name": "TDS Receivable",
            "opening_balance": 125.0,
            "uploaded_closing_balance": -75.0,
        },
    ]
    snapshot["tds_ledger_names"] = ["TDS Payable", "TDS Receivable"]
    observed: dict[str, object] = {}

    def fake_snapshot(
        _db,
        _cid,
        fast_mode=False,
        mapped_tds_ledgers=None,
        tds_mapping_categories=None,
    ):
        observed["snapshot_fast_mode"] = fast_mode
        observed["snapshot_categories"] = tds_mapping_categories
        observed["mapped_tds_ledgers"] = mapped_tds_ledgers
        return snapshot

    def fake_mapping_index(_db, _cid, mapping_categories=None):
        observed["mapping_categories"] = mapping_categories
        if mapping_categories == {"tds_receivable"}:
            return {tds_module._normalize_key("TDS Receivable"): {tds_module._normalize_key("Mapped Branch")}}
        return {tds_module._normalize_key("TDS Payable"): {""}}

    monkeypatch.setattr(tds_module, "_accounted_snapshot_signature", lambda _db, _cid: ("sig-receivable",))
    monkeypatch.setattr(tds_module, "_build_tds_accounted_snapshot", fake_snapshot)
    monkeypatch.setattr(tds_module, "_tds_payable_mapping_index", fake_mapping_index)
    monkeypatch.setattr(tds_module, "_load_accounted_without_expense_tag_index", lambda _db, _cid: ({}, {}))
    tds_module.ACCOUNTED_RESPONSE_CACHE.clear()

    result = tds_module._build_tds_accounted_response(
        db=_DbWithQuery(),
        company_id=1,
        financial_year="2025-26",
        table="all",
        tds_mapping_category="tds_receivable",
        fast_mode=True,
    )

    assert observed["mapping_categories"] == {"tds_receivable"}
    assert observed["snapshot_fast_mode"] is False
    assert observed["snapshot_categories"] == {"tds_receivable"}
    assert result["meta"]["tds_mapping_category"] == "tds_receivable"
    assert result["meta"]["tds_receivable_mapping_missing"] is False
    assert all("receivable" in str(row.get("tds_ledger_name") or "").lower() for row in result["deducted_rows"])
    assert all("receivable" in str(row.get("tds_ledger_name") or "").lower() for row in result["paid_rows"])
    assert result["options"]["tds_ledger_names"] == ["TDS Receivable"]
    assert result["opening_balance_details"] == [
        {
            "branch": "HQ",
            "tds_ledger_name": "TDS Receivable",
            "financial_year": "2025-26",
            "opening_balance": 125.0,
        }
    ]
    assert result["uploaded_closing_balance_details"] == [
        {
            "branch": "HQ",
            "tds_ledger_name": "TDS Receivable",
            "financial_year": "2025-26",
            "uploaded_closing_balance": -75.0,
        }
    ]
    assert result["reconciliation_rows"][0]["opening_balance"] == 125.0
    assert result["reconciliation_rows"][0]["uploaded_closing_balance"] == -75.0
    assert result["summary"]["uploaded_opening_balance"] == 125.0
    assert result["summary"]["uploaded_closing_balance"] == -75.0


def test_accounted_response_receivable_mapping_message_uses_tds_tcs_label(monkeypatch) -> None:
    class _DbWithQuery:
        def query(self, *_args, **_kwargs):
            raise AssertionError("database query should not be used in this test")

    monkeypatch.setattr(tds_module, "_accounted_snapshot_signature", lambda _db, _cid: ("sig-receivable-missing",))
    monkeypatch.setattr(tds_module, "_tds_payable_mapping_index", lambda _db, _cid, mapping_categories=None: {})
    tds_module.ACCOUNTED_RESPONSE_CACHE.clear()

    result = tds_module._build_tds_accounted_response(
        db=_DbWithQuery(),
        company_id=1,
        table="deducted",
        tds_mapping_category="tds_tcs_ledger",
    )

    assert result["meta"]["tds_mapping_category"] == "tds_receivable"
    assert result["meta"]["tds_receivable_mapping_missing"] is True
    assert "TDS/TCS Ledger" in result["meta"]["tds_receivable_mapping_message"]


def test_accounted_transaction_index_can_include_ledger_upload_transaction_section(monkeypatch) -> None:
    ledger_rows = [
        _ledger_row(
            "LEDGER-SALE-1",
            {
                "branch": "HQ",
                "edox_id": "EDOX#42.1",
                "accounting_date": "2025-04-10",
                "voucher_type": "Journal",
                "voucher_no": "JV-RCV-1",
                "ledger_name": "Sales Ledger",
                "ledger_mapping_category": "sale_goods",
                "credit_amount": 1250.0,
                "source": "Ledger Transaction Section",
            },
        ),
        _ledger_row(
            "LEDGER-PARTY-1",
            {
                "branch": "HQ",
                "edox_id": "EDOX#42.2",
                "accounting_date": "2025-04-10",
                "voucher_type": "Journal",
                "voucher_no": "JV-RCV-1",
                "ledger_name": "Customer A",
                "ledger_mapping_category": "debtors_services",
                "debit_amount": 1125.0,
            },
        ),
        _ledger_row(
            "LEDGER-GST-1",
            {
                "branch": "HQ",
                "edox_id": "EDOX#42.3",
                "accounting_date": "2025-04-10",
                "voucher_type": "Journal",
                "voucher_no": "JV-RCV-1",
                "ledger_name": "GST Output",
                "ledger_mapping_category": "gst_output",
                "credit_amount": 225.0,
            },
        ),
        _ledger_row(
            "LEDGER-TDS-1",
            {
                "branch": "HQ",
                "edox_id": "EDOX#42.4",
                "accounting_date": "2025-04-10",
                "voucher_type": "Journal",
                "voucher_no": "JV-RCV-1",
                "ledger_name": "TDS Receivable",
                "ledger_mapping_category": "tds_receivable",
                "debit_amount": 125.0,
            },
        ),
    ]

    monkeypatch.setattr(
        tds_module,
        "_list_records",
        lambda _db, _cid, record_type, order_desc=False: ledger_rows if record_type == "ledger_entry" else [],
    )
    monkeypatch.setattr(tds_module, "_ledger_compute_voucher_status_by_key", lambda _db, _cid: {})

    plain_index = tds_module._build_accounted_transaction_index(
        db=None,
        company_id=1,
        include_ledger_transaction_sections=False,
    )
    enriched_index = tds_module._build_accounted_transaction_index(
        db=None,
        company_id=1,
        include_ledger_transaction_sections=True,
    )

    index_key = tds_module._accounted_tx_compose_key("HQ", "2025-04-10", "Journal", "JV-RCV-1")
    assert index_key not in plain_index
    section_rows = [
        row
        for row in enriched_index[index_key]
        if row["source_record_type"] == "ledger_transaction_section"
    ]
    assert len(section_rows) == 1
    assert section_rows[0]["edox_id"] == "EDOX#42"
    assert section_rows[0]["party_name"] == "Customer A"
    assert section_rows[0]["taxable_value"] == -1250.0


def test_receivable_snapshot_uses_ledger_transaction_section_sources(monkeypatch) -> None:
    tds_module.ACCOUNTED_SNAPSHOT_CACHE.clear()
    monkeypatch.setattr(tds_module, "_accounted_snapshot_signature", lambda _db, _cid: ("sig-receivable-section",))
    monkeypatch.setattr(tds_module, "_build_tds_mapping_scope_lookup", lambda _db, _cid: {})
    monkeypatch.setattr(
        tds_module,
        "_build_deductee_lookup",
        lambda _db, _cid: {"by_name": {}},
    )
    monkeypatch.setattr(tds_module, "_ledger_compute_voucher_status_by_key", lambda _db, _cid: {})
    empty_balance_reconciliation = {
        "balance_validation": {
            "rows": [],
            "books_opening_balance": 0.0,
            "books_closing_balance": 0.0,
        }
    }
    monkeypatch.setattr(tds_module, "_build_opening_closing_reconciliation", lambda _db, _cid: empty_balance_reconciliation)
    monkeypatch.setattr(
        tds_module,
        "_get_opening_closing_reconciliation_cached",
        lambda _cid: empty_balance_reconciliation,
    )

    coa_rows = [
        _ledger_row(
            "COA-SALE-1",
            {
                "branch": "HQ",
                "ledger_name": "Sales Ledger",
                "category": "Income",
            },
        ),
        _ledger_row(
            "COA-CUSTOMER-1",
            {
                "branch": "HQ",
                "ledger_name": "Customer A Private Limited",
                "category": "Assets",
                "tan": "ABCD12345E",
            },
        ),
        _ledger_row(
            "COA-TDS-1",
            {
                "branch": "HQ",
                "ledger_name": "TDS Receivable",
                "category": "Assets",
            },
        ),
    ]
    ledger_rows = [
        _ledger_row(
            "LEDGER-SALE-1",
            {
                "branch": "HQ",
                "edox_id": "EDOX#42.1",
                "accounting_date": "2025-04-10",
                "voucher_type": "Journal",
                "voucher_no": "JV-RCV-1",
                "ledger_name": "Sales Ledger",
                "ledger_mapping_category": "sale_goods",
                "credit_amount": 1250.0,
                "source": "Ledger Transaction Section",
            },
        ),
        _ledger_row(
            "LEDGER-PARTY-1",
            {
                "branch": "HQ",
                "edox_id": "EDOX#42.2",
                "accounting_date": "2025-04-10",
                "voucher_type": "Journal",
                "voucher_no": "JV-RCV-1",
                "ledger_name": "Customer A Pvt. Ltd.",
                "ledger_mapping_category": "debtors_services",
                "debit_amount": 1125.0,
            },
        ),
        _ledger_row(
            "LEDGER-GST-1",
            {
                "branch": "HQ",
                "edox_id": "EDOX#42.3",
                "accounting_date": "2025-04-10",
                "voucher_type": "Journal",
                "voucher_no": "JV-RCV-1",
                "ledger_name": "GST Output",
                "ledger_mapping_category": "gst_output",
                "credit_amount": 225.0,
            },
        ),
        _ledger_row(
            "LEDGER-TDS-1",
            {
                "branch": "HQ",
                "edox_id": "EDOX#42.4",
                "accounting_date": "2025-04-10",
                "voucher_type": "Journal",
                "voucher_no": "JV-RCV-1",
                "ledger_name": "TDS Receivable",
                "ledger_mapping_category": "tds_receivable",
                "debit_amount": 125.0,
            },
        ),
    ]

    monkeypatch.setattr(
        tds_module,
        "_list_records",
        lambda _db, _cid, record_type, order_desc=False: (
            ledger_rows
            if record_type == "ledger_entry"
            else coa_rows
            if record_type == "chart_of_accounts"
            else []
        ),
    )

    snapshot = tds_module._build_tds_accounted_snapshot(
        db=None,
        company_id=1,
        fast_mode=True,
        mapped_tds_ledgers={tds_module._normalize_key("TDS Receivable"): {tds_module._normalize_key("Mapped Branch")}},
        tds_mapping_categories={"tds_receivable"},
    )

    assert len(snapshot["deducted_rows"]) == 1
    row = snapshot["deducted_rows"][0]
    assert row["edox_id"] == "EDOX#42"
    assert row["transaction_section_edox_id"] == "EDOX#42"
    assert row["party_tan"] == "ABCD12345E"
    assert row["nature_of_transaction_ledger_name"] == "Sales Ledger"
    assert row["transaction_section_ledger_name"] == "Sales Ledger"
    assert row["source"] == "Ledger Transaction Section"
    assert row["transaction_section_source"] == "Ledger Transaction Section"
    assert row["taxable_value"] == 1250.0
    assert row["transaction_section_taxable_value"] == 1250.0
    assert row["gst_total"] == 225.0
    assert row["invoice_value"] == 1475.0
    assert row["tds_deducted"] == 125.0


def test_receivable_snapshot_blanks_taxable_and_gst_without_nature_ledger(monkeypatch) -> None:
    tds_module.ACCOUNTED_SNAPSHOT_CACHE.clear()
    monkeypatch.setattr(tds_module, "_accounted_snapshot_signature", lambda _db, _cid: ("sig-receivable-no-nature",))
    monkeypatch.setattr(tds_module, "_build_tds_mapping_scope_lookup", lambda _db, _cid: {})
    monkeypatch.setattr(
        tds_module,
        "_build_deductee_lookup",
        lambda _db, _cid: {"by_name": {}},
    )
    monkeypatch.setattr(tds_module, "_ledger_compute_voucher_status_by_key", lambda _db, _cid: {})
    empty_balance_reconciliation = {
        "balance_validation": {
            "rows": [],
            "books_opening_balance": 0.0,
            "books_closing_balance": 0.0,
        }
    }
    monkeypatch.setattr(tds_module, "_build_opening_closing_reconciliation", lambda _db, _cid: empty_balance_reconciliation)
    monkeypatch.setattr(
        tds_module,
        "_get_opening_closing_reconciliation_cached",
        lambda _cid: empty_balance_reconciliation,
    )

    ledger_rows = [
        _ledger_row(
            "LEDGER-TDS-ONLY",
            {
                "branch": "HQ",
                "edox_id": "EDOX#77.1",
                "accounting_date": "2025-04-12",
                "voucher_type": "Journal",
                "voucher_no": "JV-RCV-77",
                "ledger_name": "TDS Receivable",
                "ledger_mapping_category": "tds_receivable",
                "debit_amount": 50.0,
            },
        )
    ]
    transaction_rows = [
        _ledger_row(
            "TX-RCV-77",
            {
                "branch": "HQ",
                "accounting_date": "2025-04-12",
                "voucher_type": "Journal",
                "voucher_no": "JV-RCV-77",
                "taxable_value": 900.0,
                "gst_amount": 90.0,
                "tds_receivable_amount": 50.0,
            },
        )
    ]

    monkeypatch.setattr(
        tds_module,
        "_list_records",
        lambda _db, _cid, record_type, order_desc=False: (
            ledger_rows
            if record_type == "ledger_entry"
            else transaction_rows
            if record_type == "transaction"
            else []
        ),
    )

    snapshot = tds_module._build_tds_accounted_snapshot(
        db=None,
        company_id=1,
        fast_mode=False,
        mapped_tds_ledgers={tds_module._normalize_key("TDS Receivable"): {tds_module._normalize_key("Mapped Branch")}},
        tds_mapping_categories={"tds_receivable"},
    )

    assert len(snapshot["deducted_rows"]) == 1
    row = snapshot["deducted_rows"][0]
    assert row["nature_of_transaction_ledger_name"] == ""
    assert row["transaction_section_ledger_name"] == ""
    assert row["taxable_value"] == 0.0
    assert row["transaction_section_taxable_value"] == ""
    assert row["gst_total"] == 0.0
    assert row["invoice_value"] == 0.0
    assert row["tds_deducted"] == 50.0


def test_accounted_snapshot_groups_same_voucher_by_first_level_edox_id(monkeypatch) -> None:
    tds_module.ACCOUNTED_SNAPSHOT_CACHE.clear()
    monkeypatch.setattr(tds_module, "_accounted_snapshot_signature", lambda _db, _cid: ("sig-edox-bucket",))
    monkeypatch.setattr(tds_module, "_build_tds_mapping_scope_lookup", lambda _db, _cid: {})
    monkeypatch.setattr(
        tds_module,
        "_build_coa_scope_lookup",
        lambda _db, _cid: {
            tds_module._ledger_scope_key("Vendor A", "HQ"): {"category": "Liabilities", "pan": "AAAAA1111A"},
            tds_module._ledger_scope_key("Vendor B", "HQ"): {"category": "Liabilities", "pan": "BBBBB2222B"},
            tds_module._ledger_scope_key("Professional Fees", "HQ"): {"category": "Expense"},
            tds_module._ledger_scope_key("Work Contract", "HQ"): {"category": "Expense"},
            tds_module._ledger_scope_key("TDS Payable", "HQ"): {"category": "Liabilities"},
        },
    )
    monkeypatch.setattr(
        tds_module,
        "_build_deductee_lookup",
        lambda _db, _cid: {"by_name": {"vendor a": [{"pan": "AAAAA1111A"}]}},
    )
    monkeypatch.setattr(
        tds_module,
        "_get_opening_closing_reconciliation_cached",
        lambda _cid: {
            "balance_validation": {
                "rows": [],
                "books_opening_balance": 0.0,
                "books_closing_balance": 0.0,
            }
        },
    )
    monkeypatch.setattr(
        tds_module,
        "_build_opening_closing_reconciliation",
        lambda _db, _cid: {
            "balance_validation": {
                "rows": [],
                "books_opening_balance": 0.0,
                "books_closing_balance": 0.0,
            }
        },
    )

    ledger_rows = [
        _ledger_row(
            "MERGE-A-M_EDOX#1.1",
            {
                "branch": "HQ",
                "edox_id": "M_EDOX#1.1",
                "accounting_date": "2025-04-10",
                "voucher_type": "Journal",
                "voucher_no": "JV-1",
                "ledger_name": "Vendor A",
                "books_ledger_name": "Vendor A",
                "ledger_mapping_category": "creditors_expense",
                "credit_amount": 50000.0,
            },
        ),
        _ledger_row(
            "MERGE-A-M_EDOX#1.2",
            {
                "branch": "HQ",
                "edox_id": "M_EDOX#1.2",
                "accounting_date": "2025-04-10",
                "voucher_type": "Journal",
                "voucher_no": "JV-1",
                "ledger_name": "Work Contract",
                "books_ledger_name": "Work Contract",
                "ledger_mapping_category": "expenses",
                "debit_amount": 50000.0,
            },
        ),
        _ledger_row(
            "MERGE-B-M_EDOX#2.1",
            {
                "branch": "HQ",
                "edox_id": "M_EDOX#2.1",
                "accounting_date": "2025-04-10",
                "voucher_type": "Journal",
                "voucher_no": "JV-1",
                "ledger_name": "Vendor B",
                "books_ledger_name": "Vendor A",
                "party_ledger_name": "Vendor A",
                "ledger_mapping_category": "creditors_expense",
                "credit_amount": 98500.0,
            },
        ),
        _ledger_row(
            "MERGE-B-M_EDOX#2.2",
            {
                "branch": "HQ",
                "edox_id": "M_EDOX#2.2",
                "accounting_date": "2025-04-10",
                "voucher_type": "Journal",
                "voucher_no": "JV-1",
                "ledger_name": "TDS Payable",
                "books_ledger_name": "TDS Payable",
                "ledger_mapping_category": "tds_payable",
                "credit_amount": 1500.0,
            },
        ),
        _ledger_row(
            "MERGE-B-M_EDOX#2.3",
            {
                "branch": "HQ",
                "edox_id": "M_EDOX#2.3",
                "accounting_date": "2025-04-10",
                "voucher_type": "Journal",
                "voucher_no": "JV-1",
                "ledger_name": "Work Contract",
                "books_ledger_name": "Professional Fees",
                "ledger_mapping_category": "expenses",
                "debit_amount": 100000.0,
            },
        ),
    ]
    monkeypatch.setattr(
        tds_module,
        "_list_records",
        lambda _db, _cid, record_type, order_desc=False: ledger_rows if record_type == "ledger_entry" else [],
    )

    snapshot = tds_module._build_tds_accounted_snapshot(db=None, company_id=1, fast_mode=True)

    assert len(snapshot["deducted_rows"]) == 1
    row = snapshot["deducted_rows"][0]
    assert row["voucher_no"] == "JV-1"
    assert row["edox_id"] == "M_EDOX#2"
    assert row["transaction_section_edox_id"] == "M_EDOX#2"
    assert row["party_name"] == "Vendor A"
    assert row["party_pan"] == "AAAAA1111A"
    assert row["nature_of_transaction_ledger_name"] == "Professional Fees"
    assert row["tds_deducted"] == 1500.0
    assert row["taxable_value"] == 100000.0
    assert row["invoice_value"] == 100000.0
    assert row["party_amount_calculated"] == 98500.0
    assert row["party_amount_actual"] == 98500.0
    assert row["match_status"] == "Matched"


def test_accounted_snapshot_marks_debit_side_tds_deducted_rows_as_negative(monkeypatch) -> None:
    tds_module.ACCOUNTED_SNAPSHOT_CACHE.clear()
    monkeypatch.setattr(tds_module, "_accounted_snapshot_signature", lambda _db, _cid: ("sig",))
    monkeypatch.setattr(tds_module, "_build_tds_mapping_scope_lookup", lambda _db, _cid: {})
    monkeypatch.setattr(
        tds_module,
        "_build_coa_scope_lookup",
        lambda _db, _cid: {
            tds_module._ledger_scope_key("Professional Fees", "HQ"): {"category": "Expense"},
            tds_module._ledger_scope_key("Vendor A", "HQ"): {"category": "Liabilities"},
            tds_module._ledger_scope_key("TDS Payable", "HQ"): {"category": "Liabilities"},
        },
    )
    monkeypatch.setattr(tds_module, "_build_deductee_lookup", lambda _db, _cid: {"by_name": {}})
    monkeypatch.setattr(
        tds_module,
        "_get_opening_closing_reconciliation_cached",
        lambda _cid: {
            "balance_validation": {
                "rows": [
                    {
                        "branch": "HQ",
                        "ledger_name": "TDS Payable",
                        "opening_date": "2025-04-01",
                        "opening_balance": 0.0,
                        "closing_date": "2025-04-30",
                        "closing_balance": 0.0,
                    }
                ],
                "books_opening_balance": 0.0,
                "books_closing_balance": 0.0,
            }
        },
    )

    ledger_rows = [
        _ledger_row(
            "LEDGER-EXP-1",
            {
                "branch": "HQ",
                "edox_id": "EDOX#77.1",
                "accounting_date": "2025-04-10",
                "voucher_type": "Journal",
                "voucher_no": "JV-REV-1",
                "ledger_name": "Professional Fees",
                "credit_amount": 1000.0,
            },
        ),
        _ledger_row(
            "LEDGER-PARTY-1",
            {
                "branch": "HQ",
                "edox_id": "EDOX#77.2",
                "accounting_date": "2025-04-10",
                "voucher_type": "Journal",
                "voucher_no": "JV-REV-1",
                "ledger_name": "Vendor A",
                "debit_amount": 900.0,
            },
        ),
        _ledger_row(
            "LEDGER-TDS-1",
            {
                "branch": "HQ",
                "edox_id": "EDOX#77.3",
                "accounting_date": "2025-04-10",
                "voucher_type": "Journal",
                "voucher_no": "JV-REV-1",
                "ledger_name": "TDS Payable",
                "debit_amount": 100.0,
            },
        ),
    ]

    monkeypatch.setattr(
        tds_module,
        "_list_records",
        lambda _db, _cid, record_type, order_desc=False: ledger_rows if record_type == "ledger_entry" else [],
    )

    snapshot = tds_module._build_tds_accounted_snapshot(db=None, company_id=1, fast_mode=True)

    assert len(snapshot["deducted_rows"]) == 1
    row = snapshot["deducted_rows"][0]
    assert row["edox_id"] == "EDOX#77"
    assert row["transaction_section_edox_id"] == "EDOX#77"
    assert row["voucher_no"] == "JV-REV-1"
    assert row["tds_deducted"] == -100.0
    assert row["taxable_value"] == -1000.0
    assert row["invoice_value"] == -1000.0
    assert row["party_amount_calculated"] == -900.0
    assert row["party_amount_actual"] == -900.0


def test_accounted_snapshot_marks_reverse_receipt_rows_negative_in_tds_paid(monkeypatch) -> None:
    tds_module.ACCOUNTED_SNAPSHOT_CACHE.clear()
    monkeypatch.setattr(tds_module, "_accounted_snapshot_signature", lambda _db, _cid: ("sig",))
    monkeypatch.setattr(tds_module, "_build_tds_mapping_scope_lookup", lambda _db, _cid: {})
    monkeypatch.setattr(tds_module, "_build_coa_scope_lookup", lambda _db, _cid: {})
    monkeypatch.setattr(tds_module, "_build_deductee_lookup", lambda _db, _cid: {"by_name": {}})
    monkeypatch.setattr(
        tds_module,
        "_get_opening_closing_reconciliation_cached",
        lambda _cid: {
            "balance_validation": {
                "rows": [
                    {
                        "branch": "HQ",
                        "ledger_name": "TDS Payable",
                        "opening_date": "2025-04-01",
                        "opening_balance": 0.0,
                        "closing_date": "2025-04-30",
                        "closing_balance": 0.0,
                    }
                ],
                "books_opening_balance": 0.0,
                "books_closing_balance": 0.0,
            }
        },
    )

    ledger_rows = [
        _ledger_row(
            "LEDGER-TDS-RCV-1",
            {
                "branch": "HQ",
                "edox_id": "EDOX#78.1",
                "accounting_date": "2025-04-15",
                "voucher_type": "Receipt",
                "voucher_no": "RV-1",
                "ledger_name": "TDS Payable",
                "credit_amount": 250.0,
            },
        ),
        _ledger_row(
            "LEDGER-BANK-RCV-1",
            {
                "branch": "HQ",
                "edox_id": "EDOX#78.2",
                "accounting_date": "2025-04-15",
                "voucher_type": "Receipt",
                "voucher_no": "RV-1",
                "ledger_name": "Main Bank",
                "debit_amount": 250.0,
            },
        ),
    ]

    monkeypatch.setattr(
        tds_module,
        "_list_records",
        lambda _db, _cid, record_type, order_desc=False: ledger_rows if record_type == "ledger_entry" else [],
    )

    snapshot = tds_module._build_tds_accounted_snapshot(db=None, company_id=1, fast_mode=True)

    assert snapshot["deducted_rows"] == []
    assert len(snapshot["paid_rows"]) == 1
    paid_row = snapshot["paid_rows"][0]
    assert paid_row["edox_id"] == "EDOX#78"
    assert paid_row["transaction_section_edox_id"] == "EDOX#78"
    assert paid_row["voucher_no"] == "RV-1"
    assert paid_row["amount_paid"] == -250.0
    assert paid_row["tds_paid_amount"] == -250.0
