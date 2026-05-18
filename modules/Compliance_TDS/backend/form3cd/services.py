from __future__ import annotations

from collections import defaultdict
from datetime import date, datetime, timedelta
import json
import threading
import time
from typing import Any

from fastapi import HTTPException
from sqlalchemy import func
from sqlalchemy.orm import Session

from modules.Compliance_TDS.backend.tds_module import (
    ComplianceTracesDeductee,
    ComplianceTracesFile,
    TdsRecord,
)

from .models import Form3cdReport, Form3cdReportAuditLog, Form3cdReportRow

CLAUSE_34 = "34"
CLAUSE_21B = "21B"
CLAUSE_26 = "26"
ALL_CLAUSES = [CLAUSE_34, CLAUSE_21B, CLAUSE_26]

STATUS_DRAFT = "Draft"
STATUS_FINALIZED = "Finalized"
STATUS_LOCKED = "Locked"

AUTO_CACHE_TTL_SECONDS = 120
AUTO_CACHE_LOCK = threading.Lock()
AUTO_CACHE: dict[tuple[int, str, str, str], tuple[float, dict[str, Any]]] = {}


def company_scope(company_id: int | None) -> int:
    if not company_id or company_id <= 0:
        raise HTTPException(status_code=400, detail="Missing company_id")
    return int(company_id)


def actor_name(user: Any) -> str:
    return str(
        getattr(user, "email", None)
        or getattr(user, "username", None)
        or getattr(user, "id", None)
        or "system"
    )


def _clean_text(value: Any) -> str:
    return str(value or "").strip()


def _safe_float(value: Any, fallback: float = 0.0) -> float:
    if value is None:
        return fallback
    if isinstance(value, bool):
        return 1.0 if value else 0.0
    try:
        return float(str(value).replace(",", "").strip() or fallback)
    except (TypeError, ValueError):
        return fallback


def _norm_key(value: Any) -> str:
    return _clean_text(value).lower().replace(" ", "").replace("-", "").replace("_", "")


def _is_truthy(value: Any) -> bool:
    text = _clean_text(value).lower()
    return text in {"1", "true", "yes", "y", "checked", "applicable"}


def _parse_date(value: Any) -> date | None:
    if isinstance(value, datetime):
        return value.date()
    if isinstance(value, date):
        return value
    raw = _clean_text(value)
    if not raw:
        return None
    candidate = raw.replace("T", " ").replace("Z", "").split(" ")[0]
    formats = [
        "%Y-%m-%d",
        "%d-%m-%Y",
        "%d/%m/%Y",
        "%Y/%m/%d",
        "%d.%m.%Y",
        "%d-%b-%y",
        "%d-%b-%Y",
    ]
    for fmt in formats:
        try:
            return datetime.strptime(candidate, fmt).date()
        except ValueError:
            continue
    return None


def _to_iso(value: date | datetime | None) -> str:
    if value is None:
        return ""
    if isinstance(value, datetime):
        return value.date().isoformat()
    return value.isoformat()


def _normalize_fy(financial_year: str) -> str:
    raw = _clean_text(financial_year).replace("FY", "").replace("fy", "").replace(" ", "")
    if not raw:
        raise HTTPException(status_code=400, detail="Financial year is required")
    if "-" not in raw:
        return raw
    left, right = raw.split("-", 1)
    left = left.strip()
    right = right.strip()
    if len(left) == 4 and len(right) == 2:
        return f"{left}-{right}"
    return f"{left}-{right}"


def _derive_assessment_year(financial_year: str) -> str:
    text = _normalize_fy(financial_year)
    if "-" not in text:
        return ""
    left, right = text.split("-", 1)
    if len(left) != 4:
        return ""
    start_year = int(left)
    end_year = start_year + 1
    return f"{end_year}-{str(end_year + 1)[-2:]}"


def _fy_from_date(value: Any) -> str:
    dt = _parse_date(value)
    if not dt:
        return ""
    start = dt.year if dt.month >= 4 else dt.year - 1
    return f"{start}-{str(start + 1)[-2:]}"


def _quarter_due_date(financial_year: str, quarter: str) -> str:
    fy = _normalize_fy(financial_year)
    if "-" not in fy:
        return ""
    start_year = int(fy.split("-")[0])
    q = _clean_text(quarter).upper()
    mapping = {
        "Q1": date(start_year, 7, 31),
        "Q2": date(start_year, 10, 31),
        "Q3": date(start_year + 1, 1, 31),
        "Q4": date(start_year + 1, 5, 31),
    }
    return mapping.get(q, date(start_year + 1, 5, 31)).isoformat()


def _fy_end_date(financial_year: str) -> date:
    fy = _normalize_fy(financial_year)
    start_year = int(fy.split("-")[0])
    return date(start_year + 1, 3, 31)


def _default_43b_due_date(financial_year: str) -> date:
    fy_end = _fy_end_date(financial_year)
    return date(fy_end.year, 9, 30)


def _serialize_report(report: Form3cdReport | None) -> dict[str, Any]:
    if not report:
        return {}
    return {
        "id": report.id,
        "entity_id": report.entity_id,
        "financial_year": report.financial_year,
        "assessment_year": report.assessment_year,
        "clause_no": report.clause_no,
        "status": report.status,
        "finalized_at": report.finalized_at.isoformat() if report.finalized_at else None,
        "finalized_by": report.finalized_by,
        "created_at": report.created_at.isoformat() if report.created_at else None,
        "updated_at": report.updated_at.isoformat() if report.updated_at else None,
    }


def _serialize_row(row: Form3cdReportRow) -> dict[str, Any]:
    return {
        "id": row.id,
        "report_id": row.report_id,
        "subsection": row.subsection,
        "row_order": row.row_order,
        "source_type": row.source_type,
        "row_data_json": row.row_data_json or {},
        "totals_json": row.totals_json or {},
    }


def _permission_for_role(role: str) -> dict[str, bool]:
    value = _clean_text(role).lower()
    is_admin = value in {"admin", "super_admin"}
    is_reviewer = value in {"reviewer", "manager", "admin", "super_admin"}
    is_editor = value in {"editor", "accountant", "finance", "reviewer", "manager", "admin", "super_admin"}
    return {
        "can_edit": is_editor,
        "can_finalize": is_reviewer,
        "can_unlock": is_admin,
        "can_refresh": is_editor,
        "is_admin": is_admin,
    }


def _highest_status(values: list[str]) -> str:
    order = {STATUS_DRAFT: 1, STATUS_FINALIZED: 2, STATUS_LOCKED: 3}
    if not values:
        return STATUS_DRAFT
    return sorted(values, key=lambda x: order.get(x, 0), reverse=True)[0]


def _enforce_editable(report: Form3cdReport | None, user_role: str) -> None:
    if not report:
        return
    perms = _permission_for_role(user_role)
    if report.status == STATUS_FINALIZED:
        raise HTTPException(status_code=423, detail="Finalized reports are read-only")
    if report.status == STATUS_LOCKED and not perms["is_admin"]:
        raise HTTPException(status_code=403, detail="Only admin can edit locked reports")


def _audit(
    db: Session,
    report_id: int,
    action: str,
    actor: str,
    old_value: dict[str, Any] | None = None,
    new_value: dict[str, Any] | None = None,
) -> None:
    db.add(
        Form3cdReportAuditLog(
            report_id=report_id,
            action=action,
            old_value_json=old_value or {},
            new_value_json=new_value or {},
            changed_by=actor,
        )
    )


def _fetch_report(
    db: Session,
    entity_id: int,
    financial_year: str,
    clause_no: str,
) -> Form3cdReport | None:
    return (
        db.query(Form3cdReport)
        .filter(
            Form3cdReport.entity_id == entity_id,
            Form3cdReport.financial_year == financial_year,
            Form3cdReport.clause_no == clause_no,
        )
        .first()
    )


def _upsert_report(
    db: Session,
    entity_id: int,
    financial_year: str,
    assessment_year: str,
    clause_no: str,
    actor: str,
) -> Form3cdReport:
    row = _fetch_report(db, entity_id, financial_year, clause_no)
    if row:
        row.assessment_year = assessment_year or row.assessment_year
        row.updated_by = actor
        row.updated_at = datetime.utcnow()
        return row
    row = Form3cdReport(
        entity_id=entity_id,
        financial_year=financial_year,
        assessment_year=assessment_year,
        clause_no=clause_no,
        status=STATUS_DRAFT,
        created_by=actor,
        updated_by=actor,
    )
    db.add(row)
    db.flush()
    return row


def _load_report_rows(db: Session, report_id: int) -> list[Form3cdReportRow]:
    return (
        db.query(Form3cdReportRow)
        .filter(Form3cdReportRow.report_id == report_id)
        .order_by(Form3cdReportRow.subsection.asc(), Form3cdReportRow.row_order.asc(), Form3cdReportRow.id.asc())
        .all()
    )


def _hashable_row_payload(payload: dict[str, Any]) -> str:
    stable = {k: v for k, v in (payload or {}).items() if k not in {"row_id", "_editing", "_dirty"}}
    return json.dumps(stable, ensure_ascii=False, sort_keys=True, default=str)


def _persist_rows(
    db: Session,
    report: Form3cdReport,
    rows: list[dict[str, Any]],
    actor: str,
) -> dict[str, Any]:
    existing = _load_report_rows(db, report.id)
    old_snapshot = [_serialize_row(x) for x in existing]
    if existing:
        db.query(Form3cdReportRow).filter(Form3cdReportRow.report_id == report.id).delete(synchronize_session=False)

    dedupe_set: set[str] = set()
    inserted = 0
    skipped_duplicates = 0
    for idx, row in enumerate(rows, start=1):
        subsection = _clean_text(row.get("subsection"))
        if not subsection:
            continue
        payload = dict(row.get("row_data_json") or {})
        source_type = _clean_text(row.get("source_type")).upper() or "AUTO"
        signature = f"{subsection}|{_hashable_row_payload(payload)}"
        if signature in dedupe_set:
            skipped_duplicates += 1
            continue
        dedupe_set.add(signature)
        db.add(
            Form3cdReportRow(
                report_id=report.id,
                subsection=subsection,
                row_order=int(row.get("row_order") or idx),
                source_type="MANUAL" if source_type == "MANUAL" else "AUTO",
                row_data_json=payload,
                totals_json=dict(row.get("totals_json") or {}),
            )
        )
        inserted += 1

    report.updated_by = actor
    report.updated_at = datetime.utcnow()
    db.flush()
    new_snapshot = [_serialize_row(x) for x in _load_report_rows(db, report.id)]
    _audit(
        db,
        report.id,
        action="SAVE_ROWS",
        actor=actor,
        old_value={"rows": old_snapshot},
        new_value={"rows": new_snapshot, "inserted": inserted, "skipped_duplicates": skipped_duplicates},
    )
    return {"inserted": inserted, "skipped_duplicates": skipped_duplicates}


def _get_row_value(payload: dict[str, Any], keys: list[str], default: Any = "") -> Any:
    for key in keys:
        if key in payload and payload.get(key) not in {None, ""}:
            return payload.get(key)
        for candidate_key, candidate_value in payload.items():
            if _norm_key(candidate_key) == _norm_key(key) and candidate_value not in {None, ""}:
                return candidate_value
    return default


def _extract_source_fy(payload: dict[str, Any]) -> str:
    for candidate in [
        payload.get("financial_year"),
        payload.get("fy"),
        payload.get("accounting_fy"),
        payload.get("invoice_fy"),
        _fy_from_date(payload.get("accounting_date")),
        _fy_from_date(payload.get("invoice_date")),
        _fy_from_date(payload.get("voucher_date")),
        _fy_from_date(payload.get("date")),
    ]:
        text = _clean_text(candidate)
        if text:
            return _normalize_fy(text)
    return ""


def _source_dataset(db: Session, entity_id: int, financial_year: str) -> dict[str, Any]:
    fy = _normalize_fy(financial_year)
    tx_rows = (
        db.query(TdsRecord)
        .filter(
            TdsRecord.company_id == entity_id,
            TdsRecord.record_type.in_(["transaction", "tds_working"]),
            TdsRecord.status != "deleted",
        )
        .all()
    )
    ledger_rows = (
        db.query(TdsRecord)
        .filter(
            TdsRecord.company_id == entity_id,
            TdsRecord.record_type == "ledger_entry",
            TdsRecord.status != "deleted",
        )
        .all()
    )
    traces_dd = (
        db.query(ComplianceTracesDeductee)
        .filter(
            ComplianceTracesDeductee.client_id == entity_id,
        )
        .all()
    )
    traces_files = (
        db.query(ComplianceTracesFile)
        .filter(ComplianceTracesFile.client_id == entity_id)
        .order_by(ComplianceTracesFile.created_at.desc(), ComplianceTracesFile.id.desc())
        .all()
    )

    filtered_tx = []
    for row in tx_rows:
        payload = dict(row.payload or {})
        row_fy = _extract_source_fy(payload)
        if row_fy and row_fy != fy:
            continue
        filtered_tx.append(row)

    filtered_ledgers = []
    for row in ledger_rows:
        payload = dict(row.payload or {})
        row_fy = _extract_source_fy(payload)
        if row_fy and row_fy != fy:
            continue
        filtered_ledgers.append(row)

    filtered_traces_dd = []
    for row in traces_dd:
        payload = dict(row.payload_json or {})
        row_fy = _clean_text(row.financial_year) or _clean_text(payload.get("financial_year"))
        row_fy = _normalize_fy(row_fy) if row_fy else ""
        if row_fy and row_fy != fy:
            continue
        filtered_traces_dd.append(row)

    filtered_traces_files = []
    for row in traces_files:
        row_fy = _clean_text(row.financial_year)
        row_fy = _normalize_fy(row_fy) if row_fy else ""
        if row_fy and row_fy != fy:
            continue
        filtered_traces_files.append(row)

    return {
        "transactions": filtered_tx,
        "ledgers": filtered_ledgers,
        "traces_deductees": filtered_traces_dd,
        "traces_files": filtered_traces_files,
    }


def _is_lower_rate(payload: dict[str, Any]) -> bool:
    if any(
        _is_truthy(payload.get(key))
        for key in [
            "lower_nil_flag",
            "lower_deduction",
            "lower_deduction_flag",
            "is_lower_rate",
            "is_nil_rate",
        ]
    ):
        return True
    reason = _clean_text(payload.get("deduction_reason") or payload.get("remarks") or "").lower()
    if "lower" in reason or "nil" in reason:
        return True
    rate = _safe_float(payload.get("tds_rate"))
    specified = _safe_float(payload.get("specified_rate"))
    return specified > 0 and rate > 0 and rate < specified


def _generate_clause34(dataset: dict[str, Any], financial_year: str) -> dict[str, Any]:
    traces_deductees: list[ComplianceTracesDeductee] = dataset.get("traces_deductees") or []
    traces_files: list[ComplianceTracesFile] = dataset.get("traces_files") or []

    summary_buckets: dict[tuple[str, str, str], dict[str, Any]] = {}
    tcs_applicable = False
    interest_liability = False
    for row in traces_deductees:
        payload = dict(row.payload_json or {})
        tan = _clean_text(row.tan or payload.get("batch_tan") or payload.get("tan"))
        section = _clean_text(row.section or payload.get("section") or payload.get("section_code"))
        nature = _clean_text(
            payload.get("nature_of_payment")
            or payload.get("nature_payment")
            or payload.get("nature")
            or payload.get("expense_head")
            or "Unspecified"
        )
        key = (tan, section, nature)
        bucket = summary_buckets.get(key)
        if not bucket:
            bucket = {
                "row_id": f"34A-{len(summary_buckets) + 1}",
                "deductor_branch_division": _clean_text(payload.get("deductor_name") or payload.get("branch") or ""),
                "tan": tan,
                "tds_section": section,
                "nature_of_payment": nature,
                "total_payments_specified_nature": 0.0,
                "sum_liable_to_tds": 0.0,
                "specified_rate_sum_liable": 0.0,
                "specified_rate_tds": 0.0,
                "lower_rate_sum_liable": 0.0,
                "lower_rate_tds": 0.0,
                "tds_deducted_not_deposited": 0.0,
                "source_type": "AUTO",
            }
            summary_buckets[key] = bucket

        payment = _safe_float(payload.get("payment_amount"), _safe_float(row.deduction_amount))
        tds = _safe_float(payload.get("total_tax_deducted"), _safe_float(row.traces_tds))
        has_challan = bool(_clean_text(row.challan_no or payload.get("challan_no")))
        lower_rate = _is_lower_rate(payload)

        bucket["total_payments_specified_nature"] += payment
        bucket["sum_liable_to_tds"] += payment
        if lower_rate:
            bucket["lower_rate_sum_liable"] += payment
            bucket["lower_rate_tds"] += tds
        else:
            bucket["specified_rate_sum_liable"] += payment
            bucket["specified_rate_tds"] += tds
        if tds > 0 and not has_challan:
            bucket["tds_deducted_not_deposited"] += tds

        tcs_applicable = tcs_applicable or _is_truthy(payload.get("tcs_applicable")) or "27EQ" in _clean_text(payload.get("form_no")).upper()
        interest_liability = interest_liability or _safe_float(payload.get("interest_amount")) > 0 or _safe_float(payload.get("interest_201_1a")) > 0

    tds_summary_rows = sorted(
        list(summary_buckets.values()),
        key=lambda x: (_norm_key(x.get("tan")), _norm_key(x.get("tds_section")), _norm_key(x.get("nature_of_payment"))),
    )
    for row in tds_summary_rows:
        for key in [
            "total_payments_specified_nature",
            "sum_liable_to_tds",
            "specified_rate_sum_liable",
            "specified_rate_tds",
            "lower_rate_sum_liable",
            "lower_rate_tds",
            "tds_deducted_not_deposited",
        ]:
            row[key] = round(_safe_float(row.get(key)), 2)

    return_detail_map: dict[tuple[str, str, str], dict[str, Any]] = {}
    for file_row in traces_files:
        raw_json = dict(file_row.raw_json or {})
        batch = dict(raw_json.get("batch_header") or {})
        summary_json = dict(file_row.summary_json or {})
        tan = _clean_text(file_row.tan or batch.get("tan"))
        form_no = _clean_text(batch.get("form_no") or batch.get("return_type") or file_row.return_type)
        if form_no.upper() not in {"24Q", "26Q", "27Q", "27EQ"}:
            form_no = _clean_text(summary_json.get("form_no") or file_row.return_type or "26Q")
        quarter = _clean_text(file_row.quarter or batch.get("quarter") or "Q4").upper()
        filing_date = (
            _to_iso(_parse_date(summary_json.get("filing_date")))
            or _to_iso(_parse_date(raw_json.get("file_header", {}).get("filing_date")))
            or _to_iso(file_row.created_at)
        )
        inaccurate_details = _clean_text(summary_json.get("inaccurate_details") or summary_json.get("errors_summary"))
        accurate = not inaccurate_details
        key = (tan, form_no, quarter)
        existing = return_detail_map.get(key)
        candidate = {
            "row_id": f"34C-{len(return_detail_map) + 1}",
            "deductor_branch_division_collector": _clean_text(batch.get("deductor_name") or "Deductor"),
            "tan": tan,
            "form_no": form_no.upper(),
            "quarter": quarter,
            "due_date": _quarter_due_date(financial_year, quarter),
            "date_of_filing": filing_date,
            "inaccurate_details": inaccurate_details,
            "return_accurate": accurate,
            "source_type": "AUTO",
            "_created_at": file_row.created_at,
        }
        if not existing or (existing.get("_created_at") or datetime.min) < file_row.created_at:
            return_detail_map[key] = candidate
        interest_liability = interest_liability or _safe_float(summary_json.get("interest_amount")) > 0
        tcs_applicable = tcs_applicable or form_no.upper() == "27EQ"

    return_detail_rows = sorted(
        list(return_detail_map.values()),
        key=lambda x: (_norm_key(x.get("tan")), _norm_key(x.get("form_no")), _norm_key(x.get("quarter"))),
    )
    for idx, row in enumerate(return_detail_rows, start=1):
        row["row_id"] = f"34C-{idx}"
        row.pop("_created_at", None)

    totals = {
        "tds_summary": {
            "total_payments_specified_nature": round(sum(_safe_float(x.get("total_payments_specified_nature")) for x in tds_summary_rows), 2),
            "sum_liable_to_tds": round(sum(_safe_float(x.get("sum_liable_to_tds")) for x in tds_summary_rows), 2),
            "specified_rate_sum_liable": round(sum(_safe_float(x.get("specified_rate_sum_liable")) for x in tds_summary_rows), 2),
            "specified_rate_tds": round(sum(_safe_float(x.get("specified_rate_tds")) for x in tds_summary_rows), 2),
            "lower_rate_sum_liable": round(sum(_safe_float(x.get("lower_rate_sum_liable")) for x in tds_summary_rows), 2),
            "lower_rate_tds": round(sum(_safe_float(x.get("lower_rate_tds")) for x in tds_summary_rows), 2),
            "tds_deducted_not_deposited": round(sum(_safe_float(x.get("tds_deducted_not_deposited")) for x in tds_summary_rows), 2),
        }
    }
    return {
        "clause_no": CLAUSE_34,
        "tds_summary_rows": tds_summary_rows,
        "tcs_applicable": bool(tcs_applicable),
        "return_detail_rows": return_detail_rows,
        "interest_liability": bool(interest_liability),
        "totals": totals,
    }


def _infer_subsection(payload: dict[str, Any]) -> str:
    section = _clean_text(payload.get("section") or payload.get("tds_section") or payload.get("mapped_section"))
    nature = _clean_text(payload.get("nature_of_payment") or payload.get("expense_head_classification") or payload.get("narration")).lower()
    residential = _clean_text(payload.get("residential_status") or payload.get("party_residential_status")).lower()
    country = _clean_text(payload.get("country") or payload.get("country_code")).lower()
    non_resident = "non" in residential or (country and country not in {"india", "in"})
    is_salary = "salary" in nature
    is_equalisation = "equalisation" in nature or "equalization" in nature or "eq" in section.lower()
    if is_salary and non_resident:
        return "40(a)(iii)"
    if is_equalisation:
        return "40(a)(ib)"
    if non_resident:
        return "40(a)(i)"
    return "40(a)(ia)"


def _tcs_trace_index(traces_rows: list[ComplianceTracesDeductee]) -> dict[tuple[str, str], dict[str, Any]]:
    out: dict[tuple[str, str], dict[str, Any]] = {}
    for row in traces_rows:
        payload = dict(row.payload_json or {})
        pan = _clean_text(row.pan or payload.get("pan")).upper()
        section = _clean_text(row.section or payload.get("section") or payload.get("section_code")).upper()
        if not pan:
            continue
        key = (pan, section)
        bucket = out.get(key)
        if not bucket:
            bucket = {"deposited": 0.0, "has_challan": False, "latest_booking_date": None}
            out[key] = bucket
        bucket["deposited"] += _safe_float(row.traces_tds, _safe_float(payload.get("total_tax_deducted")))
        has_challan = bool(_clean_text(row.challan_no or payload.get("challan_no")))
        bucket["has_challan"] = bucket["has_challan"] or has_challan
        booking = _parse_date(row.booking_date or payload.get("booking_date") or payload.get("challan_date"))
        if booking and (bucket["latest_booking_date"] is None or booking > bucket["latest_booking_date"]):
            bucket["latest_booking_date"] = booking
    return out


def _next_month_due(payment_date: date | None) -> date | None:
    if not payment_date:
        return None
    month = payment_date.month + 1
    year = payment_date.year
    if month > 12:
        month = 1
        year += 1
    return date(year, month, 7)


def _generate_clause21b(dataset: dict[str, Any]) -> dict[str, Any]:
    tx_rows: list[TdsRecord] = dataset.get("transactions") or []
    traces_rows: list[ComplianceTracesDeductee] = dataset.get("traces_deductees") or []
    trace_index = _tcs_trace_index(traces_rows)

    subsections: dict[str, list[dict[str, Any]]] = {
        "40(a)(ia)": [],
        "40(a)(ib)": [],
        "40(a)(i)": [],
        "40(a)(iii)": [],
    }
    counters = defaultdict(int)

    for tx in tx_rows:
        payload = dict(tx.payload or {})
        section = _clean_text(payload.get("section") or payload.get("mapped_section") or payload.get("tds_section")).upper()
        tds_done = _safe_float(
            payload.get("tds_deducted"),
            _safe_float(payload.get("tds_payable_amount"), _safe_float(payload.get("tds_amount"))),
        )
        is_tds_subject = bool(section) or tds_done > 0 or "tds" in _clean_text(payload.get("narration")).lower()
        if not is_tds_subject:
            continue

        pan = _clean_text(payload.get("party_pan") or payload.get("vendor_pan") or payload.get("pan")).upper()
        trace_key = (pan, section)
        trace_bucket = trace_index.get(trace_key) or {"deposited": 0.0, "has_challan": False, "latest_booking_date": None}
        tds_deposited = _safe_float(payload.get("tds_deposited"), trace_bucket.get("deposited"))
        payment_date = _parse_date(payload.get("accounting_date") or payload.get("invoice_date") or payload.get("voucher_date"))
        deposit_date = _parse_date(payload.get("deposit_date")) or trace_bucket.get("latest_booking_date")
        due_date = _next_month_due(payment_date)

        exception_type = ""
        if tds_done <= 0:
            exception_type = "NO_TDS_DEDUCTED"
        elif tds_deposited <= 0 or not bool(trace_bucket.get("has_challan")):
            exception_type = "TDS_DEDUCTED_NOT_DEPOSITED"
        elif due_date and deposit_date and deposit_date > due_date:
            exception_type = "TDS_DEPOSITED_AFTER_DUE_DATE"

        if not exception_type:
            continue

        subsection = _infer_subsection(payload)
        counters[subsection] += 1
        row_data = {
            "row_id": f"21B-{subsection}-{counters[subsection]}",
            "deductee_name": _clean_text(payload.get("party_name") or payload.get("vendor_name") or payload.get("deductee_name")),
            "date_of_payment": _to_iso(payment_date),
            "expense_amount": round(
                _safe_float(payload.get("expense_amount"), _safe_float(payload.get("taxable_value"), _safe_float(payload.get("amount")))),
                2,
            ),
            "tds_done_if_any": round(tds_done, 2),
            "tds_deposited_if_any": round(tds_deposited, 2),
            "tds_section": section,
            "nature_of_payment": _clean_text(payload.get("nature_of_payment") or payload.get("nature_of_transaction_ledger_name") or payload.get("narration")),
            "address": _clean_text(payload.get("address") or payload.get("vendor_address")),
            "city": _clean_text(payload.get("city")),
            "state": _clean_text(payload.get("state")),
            "pin_zip_code": _clean_text(payload.get("pin") or payload.get("pincode") or payload.get("zip")),
            "pan_aadhaar": pan or _clean_text(payload.get("aadhaar")),
            "exception_type": exception_type,
            "source_type": "AUTO",
        }
        subsections[subsection].append(row_data)

    totals: dict[str, dict[str, float]] = {}
    for subsection, rows in subsections.items():
        totals[subsection] = {
            "expense_amount": round(sum(_safe_float(x.get("expense_amount")) for x in rows), 2),
            "tds_done_if_any": round(sum(_safe_float(x.get("tds_done_if_any")) for x in rows), 2),
            "tds_deposited_if_any": round(sum(_safe_float(x.get("tds_deposited_if_any")) for x in rows), 2),
        }

    return {
        "clause_no": CLAUSE_21B,
        "subsections": subsections,
        "totals": totals,
    }


def _liability_category(text: str) -> str:
    value = _norm_key(text)
    mapping = [
        ("GST Payable", ["gst", "cgst", "sgst", "igst"]),
        ("PF Payable", ["pf", "providentfund"]),
        ("ESI Payable", ["esi"]),
        ("Bonus Payable", ["bonus"]),
        ("Leave Encashment", ["leaveencash"]),
        ("Interest to Banks", ["interest", "bank"]),
        ("Interest to NBFCs", ["interest", "nbfc"]),
        ("MSME Interest", ["msme", "micro", "small"]),
        ("Taxes and Duties", ["tax", "duty", "cess"]),
    ]
    for label, keywords in mapping:
        if any(keyword in value for keyword in keywords):
            return label
    return ""


def _category_section_map(category: str) -> str:
    return {
        "GST Payable": "43B(a)",
        "PF Payable": "43B(b)",
        "ESI Payable": "43B(b)",
        "Bonus Payable": "43B(c)",
        "Leave Encashment": "43B(f)",
        "Interest to Banks": "43B(d)",
        "Interest to NBFCs": "43B(da)",
        "MSME Interest": "43B(h)",
        "Taxes and Duties": "43B(a)",
    }.get(category, "43B")


def _category_due_date(category: str, voucher_date: date | None, financial_year: str) -> date:
    default_due = _default_43b_due_date(financial_year)
    if not voucher_date:
        return default_due
    if category == "GST Payable":
        month = voucher_date.month + 1
        year = voucher_date.year
        if month > 12:
            month = 1
            year += 1
        return min(default_due, date(year, month, 20))
    if category in {"PF Payable", "ESI Payable"}:
        month = voucher_date.month + 1
        year = voucher_date.year
        if month > 12:
            month = 1
            year += 1
        return min(default_due, date(year, month, 15))
    return default_due


def _generate_clause26(dataset: dict[str, Any], financial_year: str) -> dict[str, Any]:
    ledger_rows: list[TdsRecord] = dataset.get("ledgers") or []
    grouped: dict[str, dict[str, Any]] = {}

    for row in ledger_rows:
        payload = dict(row.payload or {})
        ledger_name = _clean_text(payload.get("ledger_name") or payload.get("books_ledger_name"))
        narration = _clean_text(payload.get("narration"))
        category = _liability_category(f"{ledger_name} {narration}")
        if not category:
            continue
        amount = abs(
            _safe_float(
                payload.get("amount"),
                _safe_float(payload.get("credit_amount"), _safe_float(payload.get("debit_amount"))),
            )
        )
        entry_text = _norm_key(
            " ".join(
                [
                    _clean_text(payload.get("entry_type")),
                    _clean_text(payload.get("tagging")),
                    _clean_text(payload.get("voucher_type")),
                    narration,
                ]
            )
        )
        voucher_date = _parse_date(payload.get("accounting_date") or payload.get("voucher_date") or payload.get("date"))
        due_date = _category_due_date(category, voucher_date, financial_year)

        bucket = grouped.get(category)
        if not bucket:
            bucket = {
                "nature_of_liability": category,
                "opening_balance": 0.0,
                "incurred_during_year": 0.0,
                "paid_on_or_before_due_date": 0.0,
                "paid_after_due_date": 0.0,
                "unpaid_as_on_year_end": 0.0,
                "allowable": 0.0,
                "disallowable": 0.0,
                "relevant_section": _category_section_map(category),
                "source_type": "AUTO",
            }
            grouped[category] = bucket

        if "opening" in entry_text:
            bucket["opening_balance"] += amount
        elif any(token in entry_text for token in ["payment", "challan", "bank", "cash"]):
            if voucher_date and voucher_date <= due_date:
                bucket["paid_on_or_before_due_date"] += amount
            else:
                bucket["paid_after_due_date"] += amount
        else:
            bucket["incurred_during_year"] += amount

    rows: list[dict[str, Any]] = []
    for idx, category in enumerate(sorted(grouped.keys()), start=1):
        bucket = grouped[category]
        unpaid = bucket["opening_balance"] + bucket["incurred_during_year"] - bucket["paid_on_or_before_due_date"] - bucket["paid_after_due_date"]
        bucket["unpaid_as_on_year_end"] = round(unpaid, 2)
        bucket["allowable"] = round(bucket["paid_on_or_before_due_date"], 2)
        bucket["disallowable"] = round(max(unpaid, 0.0) + bucket["paid_after_due_date"], 2)
        for key in [
            "opening_balance",
            "incurred_during_year",
            "paid_on_or_before_due_date",
            "paid_after_due_date",
            "unpaid_as_on_year_end",
            "allowable",
            "disallowable",
        ]:
            bucket[key] = round(_safe_float(bucket.get(key)), 2)
        bucket["row_id"] = f"26-{idx}"
        rows.append(bucket)

    totals = {
        "opening_balance": round(sum(_safe_float(x.get("opening_balance")) for x in rows), 2),
        "incurred_during_year": round(sum(_safe_float(x.get("incurred_during_year")) for x in rows), 2),
        "paid_on_or_before_due_date": round(sum(_safe_float(x.get("paid_on_or_before_due_date")) for x in rows), 2),
        "paid_after_due_date": round(sum(_safe_float(x.get("paid_after_due_date")) for x in rows), 2),
        "unpaid_as_on_year_end": round(sum(_safe_float(x.get("unpaid_as_on_year_end")) for x in rows), 2),
        "allowable": round(sum(_safe_float(x.get("allowable")) for x in rows), 2),
        "disallowable": round(sum(_safe_float(x.get("disallowable")) for x in rows), 2),
    }
    return {
        "clause_no": CLAUSE_26,
        "rows": rows,
        "totals": totals,
    }


def _auto_clause_payload(clause_no: str, dataset: dict[str, Any], financial_year: str) -> dict[str, Any]:
    cache_key = (int(dataset.get("_entity_id")), financial_year, clause_no, "auto")
    now = time.time()
    with AUTO_CACHE_LOCK:
        cached = AUTO_CACHE.get(cache_key)
        if cached and cached[0] > now:
            return json.loads(json.dumps(cached[1], ensure_ascii=False, default=str))
    if clause_no == CLAUSE_34:
        payload = _generate_clause34(dataset, financial_year)
    elif clause_no == CLAUSE_21B:
        payload = _generate_clause21b(dataset)
    elif clause_no == CLAUSE_26:
        payload = _generate_clause26(dataset, financial_year)
    else:
        payload = {}
    with AUTO_CACHE_LOCK:
        AUTO_CACHE[cache_key] = (now + AUTO_CACHE_TTL_SECONDS, payload)
    return json.loads(json.dumps(payload, ensure_ascii=False, default=str))


def _flatten_clause_rows(clause_no: str, payload: dict[str, Any]) -> list[dict[str, Any]]:
    rows: list[dict[str, Any]] = []
    if clause_no == CLAUSE_34:
        rows.append(
            {
                "subsection": "meta_flags",
                "row_order": 1,
                "source_type": "MANUAL",
                "row_data_json": {
                    "row_id": "34-meta",
                    "tcs_applicable": bool(payload.get("tcs_applicable")),
                    "interest_liability": bool(payload.get("interest_liability")),
                },
                "totals_json": dict(payload.get("totals") or {}),
            }
        )
        for idx, row in enumerate(payload.get("tds_summary_rows") or [], start=1):
            rows.append(
                {
                    "subsection": "tds_summary",
                    "row_order": idx,
                    "source_type": _clean_text(row.get("source_type")).upper() or "AUTO",
                    "row_data_json": dict(row),
                    "totals_json": dict(payload.get("totals") or {}),
                }
            )
        for idx, row in enumerate(payload.get("return_detail_rows") or [], start=1):
            rows.append(
                {
                    "subsection": "return_details",
                    "row_order": idx,
                    "source_type": _clean_text(row.get("source_type")).upper() or "AUTO",
                    "row_data_json": dict(row),
                    "totals_json": dict(payload.get("totals") or {}),
                }
            )
        return rows

    if clause_no == CLAUSE_21B:
        section_order = ["40(a)(ia)", "40(a)(ib)", "40(a)(i)", "40(a)(iii)"]
        subsection_map = payload.get("subsections") or {}
        totals_map = payload.get("totals") or {}
        for section in section_order:
            for idx, row in enumerate(subsection_map.get(section) or [], start=1):
                rows.append(
                    {
                        "subsection": section,
                        "row_order": idx,
                        "source_type": _clean_text(row.get("source_type")).upper() or "AUTO",
                        "row_data_json": dict(row),
                        "totals_json": dict(totals_map.get(section) or {}),
                    }
                )
        return rows

    if clause_no == CLAUSE_26:
        for idx, row in enumerate(payload.get("rows") or [], start=1):
            rows.append(
                {
                    "subsection": "liability_rows",
                    "row_order": idx,
                    "source_type": _clean_text(row.get("source_type")).upper() or "AUTO",
                    "row_data_json": dict(row),
                    "totals_json": dict(payload.get("totals") or {}),
                }
            )
        return rows
    return rows


def _restore_clause_payload(clause_no: str, rows: list[Form3cdReportRow]) -> dict[str, Any]:
    if clause_no == CLAUSE_34:
        payload = {
            "clause_no": CLAUSE_34,
            "tds_summary_rows": [],
            "tcs_applicable": False,
            "return_detail_rows": [],
            "interest_liability": False,
            "totals": {},
        }
        for row in rows:
            item = dict(row.row_data_json or {})
            if row.subsection == "meta_flags":
                payload["tcs_applicable"] = bool(item.get("tcs_applicable"))
                payload["interest_liability"] = bool(item.get("interest_liability"))
                payload["totals"] = dict(row.totals_json or payload.get("totals") or {})
            elif row.subsection == "tds_summary":
                item["source_type"] = _clean_text(row.source_type).upper() or "AUTO"
                payload["tds_summary_rows"].append(item)
                payload["totals"] = dict(row.totals_json or payload.get("totals") or {})
            elif row.subsection == "return_details":
                item["source_type"] = _clean_text(row.source_type).upper() or "AUTO"
                payload["return_detail_rows"].append(item)
                payload["totals"] = dict(row.totals_json or payload.get("totals") or {})
        return payload

    if clause_no == CLAUSE_21B:
        payload = {
            "clause_no": CLAUSE_21B,
            "subsections": {"40(a)(ia)": [], "40(a)(ib)": [], "40(a)(i)": [], "40(a)(iii)": []},
            "totals": {},
        }
        for row in rows:
            section = row.subsection
            if section not in payload["subsections"]:
                payload["subsections"][section] = []
            item = dict(row.row_data_json or {})
            item["source_type"] = _clean_text(row.source_type).upper() or "AUTO"
            payload["subsections"][section].append(item)
            payload["totals"][section] = dict(row.totals_json or payload["totals"].get(section) or {})
        return payload

    if clause_no == CLAUSE_26:
        payload = {"clause_no": CLAUSE_26, "rows": [], "totals": {}}
        for row in rows:
            item = dict(row.row_data_json or {})
            item["source_type"] = _clean_text(row.source_type).upper() or "AUTO"
            payload["rows"].append(item)
            payload["totals"] = dict(row.totals_json or payload.get("totals") or {})
        return payload

    return {}


def get_manifest(db: Session, entity_id: int, user_role: str) -> dict[str, Any]:
    fy_candidates: set[str] = set()
    traces_fy = (
        db.query(ComplianceTracesFile.financial_year)
        .filter(ComplianceTracesFile.client_id == entity_id)
        .all()
    )
    for row in traces_fy:
        text = _clean_text(row[0])
        if text:
            fy_candidates.add(_normalize_fy(text))

    record_payloads = (
        db.query(TdsRecord.payload)
        .filter(
            TdsRecord.company_id == entity_id,
            TdsRecord.record_type.in_(["transaction", "tds_working", "ledger_entry"]),
            TdsRecord.status != "deleted",
        )
        .limit(5000)
        .all()
    )
    for item in record_payloads:
        payload = dict(item[0] or {})
        fy = _extract_source_fy(payload)
        if fy:
            fy_candidates.add(fy)

    if not fy_candidates:
        today = date.today()
        start = today.year if today.month >= 4 else today.year - 1
        fy_candidates.add(f"{start}-{str(start + 1)[-2:]}")

    fy_sorted = sorted(list(fy_candidates), reverse=True)
    permissions = _permission_for_role(user_role)
    return {
        "financial_year_options": fy_sorted,
        "statuses": [STATUS_DRAFT, STATUS_FINALIZED, STATUS_LOCKED],
        "clauses": [
            {"clause_no": CLAUSE_34, "label": "Clause 34 - TDS/TCS"},
            {"clause_no": CLAUSE_21B, "label": "Clause 21(b) - TDS Disallowance"},
            {"clause_no": CLAUSE_26, "label": "Clause 26 - Section 43B"},
        ],
        "permissions": permissions,
    }


def load_report_bundle(
    db: Session,
    entity_id: int,
    financial_year: str,
    assessment_year: str,
    user_role: str,
    force_refresh: bool = False,
) -> dict[str, Any]:
    fy = _normalize_fy(financial_year)
    ay = _clean_text(assessment_year) or _derive_assessment_year(fy)
    dataset = _source_dataset(db, entity_id, fy)
    dataset["_entity_id"] = entity_id

    clauses: dict[str, dict[str, Any]] = {}
    clause_meta: list[dict[str, Any]] = []
    statuses: list[str] = []

    for clause in ALL_CLAUSES:
        report = _fetch_report(db, entity_id, fy, clause)
        if report and not force_refresh:
            saved_rows = _load_report_rows(db, report.id)
            payload = _restore_clause_payload(clause, saved_rows)
            source = "saved"
            statuses.append(report.status)
            report_id = report.id
            updated_at = report.updated_at.isoformat() if report.updated_at else None
        else:
            payload = _auto_clause_payload(clause, dataset, fy)
            source = "auto"
            report_id = report.id if report else None
            updated_at = report.updated_at.isoformat() if report and report.updated_at else None
            statuses.append(report.status if report else STATUS_DRAFT)
        clauses[clause] = payload
        clause_meta.append(
            {
                "clause_no": clause,
                "report_id": report_id,
                "source": source,
                "status": report.status if report else STATUS_DRAFT,
                "updated_at": updated_at,
            }
        )

    return {
        "meta": {
            "entity_id": entity_id,
            "financial_year": fy,
            "assessment_year": ay,
            "status": _highest_status(statuses),
            "permissions": _permission_for_role(user_role),
            "clause_meta": clause_meta,
            "generated_at": datetime.utcnow().isoformat(),
        },
        "clause34": clauses.get(CLAUSE_34) or {},
        "clause21b": clauses.get(CLAUSE_21B) or {},
        "clause26": clauses.get(CLAUSE_26) or {},
    }


def save_clause(
    db: Session,
    entity_id: int,
    financial_year: str,
    assessment_year: str,
    clause_no: str,
    rows: list[dict[str, Any]],
    actor: str,
    user_role: str,
) -> dict[str, Any]:
    fy = _normalize_fy(financial_year)
    ay = _clean_text(assessment_year) or _derive_assessment_year(fy)
    clause = _clean_text(clause_no).upper()
    report = _upsert_report(db, entity_id, fy, ay, clause, actor)
    _enforce_editable(report, user_role)

    persist_info = _persist_rows(db, report, rows, actor)
    report.status = STATUS_DRAFT if report.status in {STATUS_FINALIZED, STATUS_LOCKED} else report.status
    report.updated_by = actor
    report.updated_at = datetime.utcnow()
    db.commit()
    db.refresh(report)

    return {
        "detail": "Form 3CD clause data saved",
        "report": _serialize_report(report),
        **persist_info,
    }


def _merge_refresh_rows(existing_rows: list[Form3cdReportRow], refreshed_rows: list[dict[str, Any]]) -> list[dict[str, Any]]:
    manual_rows = [
        {
            "subsection": row.subsection,
            "row_order": row.row_order,
            "source_type": "MANUAL",
            "row_data_json": dict(row.row_data_json or {}),
            "totals_json": dict(row.totals_json or {}),
        }
        for row in existing_rows
        if _clean_text(row.source_type).upper() == "MANUAL"
    ]
    merged = list(manual_rows) + list(refreshed_rows)
    for idx, row in enumerate(merged, start=1):
        row["row_order"] = idx
    return merged


def refresh_from_source(
    db: Session,
    entity_id: int,
    financial_year: str,
    assessment_year: str,
    clause_no: str | None,
    actor: str,
    user_role: str,
) -> dict[str, Any]:
    fy = _normalize_fy(financial_year)
    ay = _clean_text(assessment_year) or _derive_assessment_year(fy)
    target_clauses = [clause_no] if clause_no else list(ALL_CLAUSES)
    dataset = _source_dataset(db, entity_id, fy)
    dataset["_entity_id"] = entity_id

    refreshed = []
    for clause in target_clauses:
        report = _upsert_report(db, entity_id, fy, ay, clause, actor)
        _enforce_editable(report, user_role)
        auto_payload = _auto_clause_payload(clause, dataset, fy)
        auto_rows = _flatten_clause_rows(clause, auto_payload)
        existing_rows = _load_report_rows(db, report.id)
        merged_rows = _merge_refresh_rows(existing_rows, auto_rows)
        _persist_rows(db, report, merged_rows, actor)
        report.updated_by = actor
        report.updated_at = datetime.utcnow()
        refreshed.append({"clause_no": clause, "report_id": report.id, "rows": len(merged_rows)})

    db.commit()
    return {
        "detail": "Source refresh complete. AUTO rows recomputed; MANUAL rows preserved.",
        "refreshed": refreshed,
    }


def _fetch_reports_for_scope(
    db: Session,
    entity_id: int,
    financial_year: str,
    clause_no: str | None,
) -> list[Form3cdReport]:
    query = db.query(Form3cdReport).filter(
        Form3cdReport.entity_id == entity_id,
        Form3cdReport.financial_year == financial_year,
    )
    if clause_no:
        query = query.filter(Form3cdReport.clause_no == clause_no)
    return query.order_by(Form3cdReport.id.asc()).all()


def finalize_reports(
    db: Session,
    entity_id: int,
    financial_year: str,
    assessment_year: str,
    clause_no: str | None,
    target_status: str,
    actor: str,
    user_role: str,
) -> dict[str, Any]:
    permissions = _permission_for_role(user_role)
    if not permissions["can_finalize"]:
        raise HTTPException(status_code=403, detail="Only reviewer/admin can finalize reports")

    fy = _normalize_fy(financial_year)
    ay = _clean_text(assessment_year) or _derive_assessment_year(fy)
    reports = _fetch_reports_for_scope(db, entity_id, fy, clause_no)
    if not reports:
        raise HTTPException(status_code=404, detail="No saved Form 3CD report found. Save report before finalize.")

    updated = 0
    for report in reports:
        old_snapshot = _serialize_report(report)
        report.assessment_year = ay
        report.status = STATUS_LOCKED if target_status == STATUS_LOCKED else STATUS_FINALIZED
        report.finalized_at = datetime.utcnow()
        report.finalized_by = actor
        report.updated_by = actor
        report.updated_at = datetime.utcnow()
        _audit(
            db,
            report.id,
            action="FINALIZE",
            actor=actor,
            old_value=old_snapshot,
            new_value=_serialize_report(report),
        )
        updated += 1
    db.commit()
    return {"detail": f"Report status updated to {target_status}", "updated": updated}


def unlock_reports(
    db: Session,
    entity_id: int,
    financial_year: str,
    clause_no: str | None,
    actor: str,
    user_role: str,
) -> dict[str, Any]:
    permissions = _permission_for_role(user_role)
    if not permissions["can_unlock"]:
        raise HTTPException(status_code=403, detail="Only admin can unlock reports")
    fy = _normalize_fy(financial_year)
    reports = _fetch_reports_for_scope(db, entity_id, fy, clause_no)
    if not reports:
        raise HTTPException(status_code=404, detail="No report found to unlock")
    updated = 0
    for report in reports:
        old_snapshot = _serialize_report(report)
        report.status = STATUS_DRAFT
        report.updated_by = actor
        report.updated_at = datetime.utcnow()
        _audit(
            db,
            report.id,
            action="UNLOCK",
            actor=actor,
            old_value=old_snapshot,
            new_value=_serialize_report(report),
        )
        updated += 1
    db.commit()
    return {"detail": "Report unlocked", "updated": updated}


def require_saved_bundle(
    db: Session,
    entity_id: int,
    financial_year: str,
    assessment_year: str,
    user_role: str,
) -> dict[str, Any]:
    fy = _normalize_fy(financial_year)
    reports = _fetch_reports_for_scope(db, entity_id, fy, None)
    if not reports:
        raise HTTPException(status_code=400, detail="Export allowed only after Save")
    saved_clause_set = {str(row.clause_no or "").upper() for row in reports}
    if not all(clause in saved_clause_set for clause in ALL_CLAUSES):
        raise HTTPException(status_code=400, detail="Save all Clause 34, Clause 21(b), and Clause 26 tabs before export")
    return load_report_bundle(
        db=db,
        entity_id=entity_id,
        financial_year=fy,
        assessment_year=assessment_year,
        user_role=user_role,
        force_refresh=False,
    )


def list_audit_logs(
    db: Session,
    entity_id: int,
    financial_year: str,
    clause_no: str | None,
    limit: int = 200,
) -> list[dict[str, Any]]:
    fy = _normalize_fy(financial_year)
    reports = _fetch_reports_for_scope(db, entity_id, fy, clause_no)
    if not reports:
        return []
    report_ids = [x.id for x in reports]
    rows = (
        db.query(Form3cdReportAuditLog)
        .filter(Form3cdReportAuditLog.report_id.in_(report_ids))
        .order_by(Form3cdReportAuditLog.changed_at.desc(), Form3cdReportAuditLog.id.desc())
        .limit(max(1, min(2000, limit)))
        .all()
    )
    report_map = {x.id: x for x in reports}
    out = []
    for row in rows:
        report = report_map.get(row.report_id)
        out.append(
            {
                "id": row.id,
                "report_id": row.report_id,
                "clause_no": report.clause_no if report else "",
                "action": row.action,
                "old_value_json": row.old_value_json or {},
                "new_value_json": row.new_value_json or {},
                "changed_by": row.changed_by,
                "changed_at": row.changed_at.isoformat() if row.changed_at else None,
            }
        )
    return out


def clause_rows_from_payload(clause_no: str, payload: dict[str, Any]) -> list[dict[str, Any]]:
    return _flatten_clause_rows(clause_no, payload)
