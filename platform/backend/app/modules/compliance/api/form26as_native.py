from __future__ import annotations

import csv
import io
import json
import re
from copy import deepcopy
from datetime import datetime
from typing import Any

from fastapi import APIRouter, Depends, File, Form, Request, UploadFile, status
from fastapi.responses import JSONResponse, Response
from sqlalchemy.orm import Session

from app.core.database import get_db
from app.modules.compliance.services.form26as_state import (
    create_entity,
    find_by_id,
    load_state,
    now_iso,
    push_audit,
    save_state,
)


router = APIRouter(prefix="/api/compliance_26as", tags=["Compliance - 26AS"])
PAN_RE = re.compile(r"^[A-Z]{5}[0-9]{4}[A-Z]$")
TAN_RE = re.compile(r"^[A-Z]{4}[0-9]{5}[A-Z]$")
CUSTOMER_PROFILE_COLUMNS = ["Customer Name", "PAN", "TAN", "Ledgers"]
BOOKS_COLUMNS = [
    "Accounting date",
    "Vch type",
    "vch no",
    "Invoice date",
    "Invoice no",
    "Party name",
    "Party PAN",
    "Party TAN",
    "Party A/cs Classification",
    "Party - Head Classification",
    "Books Ledger Name",
    "Expense A/cs Classification",
    "Expense - Head Classification",
    "taxable value",
    "gst amount",
    "other",
    "Total invoice amount",
    "TDS Payable amount",
    "TDS Receivable amount",
    "narration",
]
BOOKS_MUTABLE_FIELDS = [
    "accounting_date",
    "voucher_type",
    "voucher_no",
    "invoice_date",
    "invoice_no",
    "party_name",
    "party_pan",
    "party_tan",
    "party_accounts_classification",
    "party_head_classification",
    "books_ledger_name",
    "expense_accounts_classification",
    "expense_head_classification",
    "taxable_value",
    "gst_amount",
    "other",
    "total_invoice_amount",
    "tds_payable_amount",
    "tds_receivable_amount",
    "narration",
    "data_source",
]
BOOKS_NUMERIC_FIELDS = {
    "taxable_value",
    "gst_amount",
    "other",
    "total_invoice_amount",
    "tds_payable_amount",
    "tds_receivable_amount",
}


def _actor_id(request: Request) -> str:
    return request.headers.get("x-user-id") or "system"


def _error(status_code: int, message: str) -> JSONResponse:
    return JSONResponse(status_code=status_code, content={"error": message})


def _normalize_financial_year(value: Any) -> str:
    text_value = re.sub(r"^F\.?\s*Y\.?\s*:?", "", str(value or "").strip().upper()).replace(" ", "")
    if not text_value:
        return ""
    full_match = re.search(r"(20\d{2})[-/:](20\d{2})", text_value)
    if full_match:
        return f"{full_match.group(1)}-{full_match.group(2)[-2:]}"
    short_match = re.search(r"(20\d{2})[-/:](\d{2})", text_value)
    if short_match:
        return f"{short_match.group(1)}-{short_match.group(2)}"
    if len(text_value) == 7 and text_value[4] in {"-", "/"}:
        return f"{text_value[:4]}-{text_value[-2:]}"
    return text_value


def _assessment_year_from_fy(financial_year: str) -> str:
    try:
        start = int(str(financial_year or "").split("-")[0])
    except (TypeError, ValueError):
        return ""
    ay_start = start + 1
    return f"{ay_start}-{str((ay_start + 1) % 100).zfill(2)}"


def _num(value: Any) -> float:
    if value is None or isinstance(value, bool):
        return 0.0
    try:
        cleaned = str(value).replace(",", "").strip()
        return float(cleaned) if cleaned else 0.0
    except (TypeError, ValueError):
        return 0.0


def _first_amount(row: dict[str, Any], keys: tuple[str, ...]) -> float:
    for key in keys:
        value = row.get(key)
        if value not in (None, ""):
            return _num(value)
    return 0.0


def _scope_values(request: Request) -> set[str]:
    values: set[str] = set()
    for key in ("entity_id", "entityId", "clientId", "client_id", "company_id", "companyId"):
        raw = request.query_params.get(key)
        if raw:
            values.add(str(raw).strip())
    return {value for value in values if value}


def _row_matches_scope(row: dict[str, Any], scope: set[str]) -> bool:
    if not scope:
        return True
    candidates = (
        row.get("id"),
        row.get("clientId"),
        row.get("client_id"),
        row.get("entity_id"),
        row.get("entityId"),
        row.get("externalEntityId"),
        row.get("external_entity_id"),
        row.get("company_id"),
        row.get("companyId"),
    )
    return any(str(value or "").strip() in scope for value in candidates)


def _profile_text(value: Any) -> str:
    return str(value if value is not None else "").strip()


def _profile_pan(value: Any) -> str:
    return _profile_text(value).upper()


def _profile_entity_identity(source: dict[str, Any]) -> dict[str, str]:
    return {
        "entity_name": _profile_text(
            source.get("entity_name")
            or source.get("entityName")
            or source.get("company_name")
            or source.get("companyName")
        ),
        "entity_pan": _profile_pan(
            source.get("entity_pan")
            or source.get("entityPan")
            or source.get("company_pan")
            or source.get("companyPan")
            or source.get("pan")
        ),
    }


def _apply_profile_entity_identity(target: dict[str, Any], identity: dict[str, str]) -> dict[str, Any]:
    if identity.get("entity_name"):
        target["entity_name"] = identity["entity_name"]
    if identity.get("entity_pan"):
        target["entity_pan"] = identity["entity_pan"]
    return target


def _profile_entity_identity_matches(row: dict[str, Any], identity: dict[str, str]) -> bool:
    row_pan = _profile_pan(row.get("entity_pan") or row.get("entityPan") or row.get("company_pan") or row.get("companyPan"))
    row_name = _profile_text(row.get("entity_name") or row.get("entityName") or row.get("company_name") or row.get("companyName")).lower()
    identity_pan = _profile_pan(identity.get("entity_pan"))
    identity_name = _profile_text(identity.get("entity_name")).lower()
    return bool((identity_pan and row_pan == identity_pan) or (identity_name and row_name == identity_name))


def _recover_profile_rows_for_entity(
    rows: list[dict[str, Any]],
    entity_id: str,
    identity: dict[str, str],
    is_deleted: Any,
) -> bool:
    target_entity_id = str(entity_id or "")
    if not target_entity_id or (not identity.get("entity_name") and not identity.get("entity_pan")):
        return False
    has_current_rows = any(str(row.get("entity_id") or "") == target_entity_id and not is_deleted(row) for row in rows)
    if has_current_rows:
        return False

    candidates = [
        row
        for row in rows
        if str(row.get("entity_id") or "")
        and str(row.get("entity_id") or "") != target_entity_id
        and not is_deleted(row)
    ]
    matching_ids = {
        str(row.get("entity_id") or "")
        for row in candidates
        if _profile_entity_identity_matches(row, identity)
    }
    recover_from_entity_id = next(iter(matching_ids)) if len(matching_ids) == 1 else ""

    if not recover_from_entity_id:
        legacy_ids = {
            str(row.get("entity_id") or "")
            for row in candidates
            if not _profile_text(row.get("entity_name") or row.get("entityName"))
            and not _profile_pan(row.get("entity_pan") or row.get("entityPan"))
        }
        recover_from_entity_id = next(iter(legacy_ids)) if len(legacy_ids) == 1 else ""

    if not recover_from_entity_id:
        return False

    for row in rows:
        if str(row.get("entity_id") or "") != recover_from_entity_id:
            continue
        row["entity_id"] = target_entity_id
        _apply_profile_entity_identity(row, identity)
        row["updatedAt"] = now_iso()
    return True


def _profile_cell(row: dict[str, Any], candidates: tuple[str, ...]) -> Any:
    for key in candidates:
        value = row.get(key)
        if value is not None and str(value).strip() != "":
            return value

    normalized_map = {
        re.sub(r"[^a-z0-9]", "", str(key).strip().lower()): value
        for key, value in row.items()
    }
    for key in candidates:
        normalized_key = re.sub(r"[^a-z0-9]", "", str(key).strip().lower())
        if normalized_key in normalized_map:
            return normalized_map[normalized_key]
    return ""


def _profile_bool(value: Any) -> bool:
    return _profile_text(value).lower() in {"true", "yes", "y", "1"}


def _profile_upload_config_status(value: Any) -> str:
    raw = _profile_text(value).lower()
    if raw == "deleted":
        return "deleted"
    if raw == "inactive":
        return "inactive"
    return "active"


def _normalize_profile_upload_config_payload(row: dict[str, Any]) -> dict[str, Any]:
    payload = row.get("payload") if isinstance(row.get("payload"), dict) else row
    source = _profile_text(_profile_cell(payload, ("source", "data_source"))) or "tally"
    upload_mode = _profile_text(
        _profile_cell(payload, ("upload_mode", "upload_type", "books_template_or_ledger_upload"))
    ) or "books_template"
    has_multiple_branches = _profile_bool(
        _profile_cell(payload, ("has_multiple_branches", "multiple_branches", "is_multiple_branch"))
    )
    return {
        "upload_mode": upload_mode,
        "upload_type": upload_mode,
        "source": source,
        "data_source": source,
        "has_multiple_branches": has_multiple_branches,
        "tally_branch_mode": _profile_text(
            _profile_cell(payload, ("tally_branch_mode", "branch_mode", "tally_mode"))
        ),
        "branch_name": _profile_text(_profile_cell(payload, ("branch_name", "branch", "Branch Name"))),
        "tally_name": _profile_text(_profile_cell(payload, ("tally_name", "tally", "Tally Name"))),
    }


def _slugify_profile_key(value: Any) -> str:
    slug = re.sub(r"[^a-z0-9]+", "_", _profile_text(value).lower()).strip("_")
    return slug[:80]


def _build_profile_upload_config_key(payload: dict[str, Any], index: int) -> str:
    seed = "-".join(
        [
            _profile_text(payload.get("upload_mode")),
            _profile_text(payload.get("source")),
            _profile_text(payload.get("branch_name")),
            _profile_text(payload.get("tally_name")),
            "multi" if payload.get("has_multiple_branches") else "single",
            _profile_text(payload.get("tally_branch_mode")),
        ]
    )
    return f"profile-upload-config-{_slugify_profile_key(seed) or f'row_{index + 1}'}"


def _list_profile_upload_configs_for_entity(
    rows: list[dict[str, Any]],
    entity_id: str,
    include_deleted: bool = False,
) -> list[dict[str, Any]]:
    def _sort_key(row: dict[str, Any]) -> str:
        payload = row.get("payload") if isinstance(row.get("payload"), dict) else {}
        return _profile_text(payload.get("branch_name") or payload.get("tally_name") or row.get("record_key")).lower()

    return sorted(
        [
            row
            for row in rows
            if str(row.get("entity_id") or "") == str(entity_id or "")
            and (include_deleted or _profile_upload_config_status(row.get("status")) != "deleted")
        ],
        key=_sort_key,
    )


def _normalize_customer_profile_input(row: dict[str, Any]) -> dict[str, str]:
    return {
        "customer_name": _profile_text(
            _profile_cell(row, ("customer_name", "customerName", "Customer Name", "name", "Name", "Customer"))
        ),
        "pan": _profile_pan(_profile_cell(row, ("pan", "PAN", "Party PAN", "Customer PAN"))),
        "tan": _profile_pan(_profile_cell(row, ("tan", "TAN", "Party TAN", "Customer TAN"))),
        "ledgers": _profile_text(
            _profile_cell(row, ("ledgers", "Ledgers", "ledger", "Ledger", "ledger_name", "Ledger Name"))
        ),
    }


def _build_customer_profile_key(row: dict[str, Any]) -> str:
    pan = _profile_pan(row.get("pan"))
    if pan:
        return f"PAN:{pan}"
    return f"NAME:{_profile_text(row.get('customer_name')).lower()}"


def _validate_customer_profile(row: dict[str, Any]) -> list[str]:
    errors: list[str] = []
    if not _profile_text(row.get("customer_name")):
        errors.append("Customer Name is required")
    if not _profile_pan(row.get("pan")):
        errors.append("PAN is required")
    elif not PAN_RE.match(_profile_pan(row.get("pan"))):
        errors.append("PAN must be in valid format")
    if not _profile_pan(row.get("tan")):
        errors.append("TAN is required")
    elif not TAN_RE.match(_profile_pan(row.get("tan"))):
        errors.append("TAN must be in valid format")
    return errors


def _is_active_customer_profile(row: dict[str, Any]) -> bool:
    return _profile_text(row.get("status") or "active").lower() != "deleted"


def _find_existing_customer_profile(
    rows: list[dict[str, Any]],
    entity_id: str,
    row_id: str,
    record_key: str,
) -> dict[str, Any] | None:
    for candidate in rows:
        if str(candidate.get("entity_id") or "") != str(entity_id or ""):
            continue
        if row_id and str(candidate.get("id") or "") == str(row_id):
            return candidate
        if record_key and str(candidate.get("record_key") or "") == str(record_key):
            return candidate
    return None


def _customer_profile_duplicate_errors(
    row: dict[str, Any],
    rows: list[dict[str, Any]],
    current_id: str = "",
) -> list[str]:
    errors: list[str] = []
    pan = _profile_pan(row.get("pan"))
    tan = _profile_pan(row.get("tan"))
    duplicate_pan = next(
        (
            candidate
            for candidate in rows
            if _is_active_customer_profile(candidate)
            and str(candidate.get("id") or "") != str(current_id or "")
            and _profile_pan(candidate.get("pan")) == pan
        ),
        None,
    )
    if pan and duplicate_pan:
        errors.append(f"PAN {pan} already exists for another customer")
    duplicate_tan = next(
        (
            candidate
            for candidate in rows
            if _is_active_customer_profile(candidate)
            and str(candidate.get("id") or "") != str(current_id or "")
            and _profile_pan(candidate.get("tan")) == tan
        ),
        None,
    )
    if tan and duplicate_tan:
        errors.append(f"TAN {tan} already exists for another customer")
    return errors


def _list_customer_profiles_for_entity(
    rows: list[dict[str, Any]],
    entity_id: str,
    include_deleted: bool = False,
) -> list[dict[str, Any]]:
    return sorted(
        [
            row
            for row in rows
            if str(row.get("entity_id") or "") == str(entity_id or "")
            and (include_deleted or _is_active_customer_profile(row))
        ],
        key=lambda row: _profile_text(row.get("customer_name")).lower(),
    )


def _csv_response(rows: list[list[Any]], filename: str, quote_all: bool = False) -> Response:
    buffer = io.StringIO()
    writer = csv.writer(buffer, quoting=csv.QUOTE_ALL if quote_all else csv.QUOTE_MINIMAL, lineterminator="\n")
    writer.writerows(rows)
    return Response(
        content=buffer.getvalue().encode("utf-8"),
        media_type="text/csv",
        headers={"Content-Disposition": f'attachment; filename="{filename}"'},
    )


def _customer_profile_template_xlsx_response() -> Response:
    from openpyxl import Workbook

    workbook = Workbook()
    worksheet = workbook.active
    worksheet.title = "Customer Profile"
    worksheet.append(CUSTOMER_PROFILE_COLUMNS)
    worksheet.append(["Example Customer", "ABCDE1234F", "ABCD12345E", "Sales Ledger; TDS Receivable"])
    output = io.BytesIO()
    workbook.save(output)
    return Response(
        content=output.getvalue(),
        media_type="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
        headers={"Content-Disposition": 'attachment; filename="26as_customer_profile_template.xlsx"'},
    )


def _parse_profile_upload_rows(file: UploadFile) -> list[dict[str, Any]]:
    content = file.file.read()
    filename = (file.filename or "").lower()
    content_type = (file.content_type or "").lower()
    if filename.endswith(".csv") or "csv" in content_type:
        text = content.decode("utf-8-sig")
        lines = [line for line in text.splitlines() if line.strip()]
        if not lines:
            return []
        reader = csv.reader(lines)
        parsed = list(reader)
        headers = parsed[0]
        return [
            {str(header): values[index] if index < len(values) else "" for index, header in enumerate(headers)}
            for values in parsed[1:]
        ]

    from openpyxl import load_workbook

    workbook = load_workbook(io.BytesIO(content), read_only=True, data_only=True)
    worksheet = workbook[workbook.sheetnames[0]]
    rows = list(worksheet.iter_rows(values_only=True))
    if not rows:
        return []
    headers = ["" if value is None else str(value) for value in rows[0]]
    parsed_rows: list[dict[str, Any]] = []
    for values in rows[1:]:
        parsed_rows.append(
            {
                header: "" if index >= len(values) or values[index] is None else values[index]
                for index, header in enumerate(headers)
            }
        )
    return parsed_rows


def _books_text(value: Any) -> str:
    return str(value if value is not None else "").strip()


def _books_number(value: Any) -> float:
    try:
        parsed = float(str(value if value is not None else "").replace(",", "").strip())
    except ValueError:
        return 0.0
    return round(parsed, 2) if parsed == parsed and parsed not in (float("inf"), float("-inf")) else 0.0


def _normalize_books_source_value(value: Any) -> str:
    text = re.sub(r"[_\s]+", "-", _books_text(value).lower())
    if not text:
        return ""
    if "connector" in text:
        return "edox_connector"
    if "edox-books" in text or text in {"edoxbooks", "edox"}:
        return "edox_books"
    if "tally" in text and "ledger" in text:
        return "tally_ledger"
    if "tally" in text and "transaction" in text:
        return "tally_transaction"
    if "zoho" in text and "ledger" in text:
        return "zoho_ledger"
    if "zoho" in text and "transaction" in text:
        return "zoho_transaction"
    if "tally" in text:
        return "tally"
    if "zoho" in text:
        return "zoho"
    if text in {"edox_connector", "edox-connector"}:
        return "edox_connector"
    if text in {"edox_books", "edox-books"}:
        return "edox_books"
    return text.replace("-", "_")


def _normalize_books_row_input(row: dict[str, Any]) -> dict[str, Any]:
    return {field: row.get(field, "") for field in BOOKS_MUTABLE_FIELDS}


def _is_valid_date_like(value: Any) -> bool:
    text = _books_text(value)
    if not text:
        return False
    normalized = text.replace("Z", "+00:00")
    try:
        datetime.fromisoformat(normalized)
        return True
    except ValueError:
        pass
    for fmt in ("%Y-%m-%d", "%Y/%m/%d", "%d-%m-%Y", "%d/%m/%Y", "%m/%d/%Y"):
        try:
            datetime.strptime(text, fmt)
            return True
        except ValueError:
            continue
    return False


def _to_float_or_none(value: Any) -> float | None:
    try:
        parsed = float(str(value if value is not None else "").replace(",", "").strip())
    except ValueError:
        return None
    return parsed if parsed == parsed and parsed not in (float("inf"), float("-inf")) else None


def _validate_books_rows(rows: list[dict[str, Any]]) -> list[dict[str, Any]]:
    duplicate_count: dict[str, int] = {}
    for row in rows:
        key = _books_text(row.get("invoice_no")).upper()
        if key:
            duplicate_count[key] = duplicate_count.get(key, 0) + 1

    validated_rows: list[dict[str, Any]] = []
    for index, row in enumerate(rows):
        errors: list[str] = []
        for field in (
            "accounting_date",
            "voucher_type",
            "voucher_no",
            "invoice_date",
            "invoice_no",
            "party_name",
            "party_pan",
        ):
            if not _books_text(row.get(field)):
                errors.append(f"{field.replace('_', ' ')} is required")

        if row.get("accounting_date") and not _is_valid_date_like(row.get("accounting_date")):
            errors.append("Invalid accounting date")
        if row.get("invoice_date") and not _is_valid_date_like(row.get("invoice_date")):
            errors.append("Invalid invoice date")

        pan = _books_text(row.get("party_pan")).upper()
        tan = _books_text(row.get("party_tan")).upper()
        if pan and not PAN_RE.match(pan):
            errors.append("Invalid Party PAN format")
        if tan and not TAN_RE.match(tan):
            errors.append("Invalid Party TAN format")

        for field in BOOKS_NUMERIC_FIELDS:
            if _books_text(row.get(field)) and _to_float_or_none(row.get(field)) is None:
                errors.append(f"{field.replace('_', ' ')} must be numeric")

        taxable = _to_float_or_none(row.get("taxable_value") or 0)
        gst = _to_float_or_none(row.get("gst_amount") or 0)
        other = _to_float_or_none(row.get("other") or 0)
        total = _to_float_or_none(row.get("total_invoice_amount") or 0)
        if None not in (taxable, gst, other, total) and abs((taxable or 0) + (gst or 0) + (other or 0) - (total or 0)) > 0.01:
            errors.append("Total invoice amount must equal taxable value + gst amount + other")

        invoice_key = _books_text(row.get("invoice_no")).upper()
        if invoice_key and duplicate_count.get(invoice_key, 0) > 1:
            errors.append("Duplicate invoice number in upload")

        validated_rows.append(
            {
                **row,
                "party_pan": pan,
                "party_tan": tan,
                "_row_no": index + 2,
                "_errors": errors,
                "_is_valid": not errors,
            }
        )
    return validated_rows


def _build_books_record_key(row: dict[str, Any]) -> str:
    return "|".join(
        [
            _books_text(row.get("accounting_date")),
            _books_text(row.get("voucher_type")).upper(),
            _books_text(row.get("voucher_no")).upper(),
            _books_text(row.get("invoice_no")).upper(),
            _books_text(row.get("party_pan")).upper(),
        ]
    )


def _compare_books_row_fields(next_row: dict[str, Any], existing_row: dict[str, Any]) -> list[str]:
    changed: list[str] = []
    for field in BOOKS_MUTABLE_FIELDS:
        current_value = next_row.get(field)
        previous_value = existing_row.get(field)
        if field in BOOKS_NUMERIC_FIELDS:
            if abs(_books_number(current_value) - _books_number(previous_value)) > 0.01:
                changed.append(field)
            continue
        if _books_text(current_value) != _books_text(previous_value):
            changed.append(field)
    return changed


def _resolve_client_year_scope(
    state: dict[str, list[Any]],
    client_id: str = "",
    client_year_id: str = "",
    financial_year: str = "",
) -> dict[str, Any]:
    selected_year = next(
        (
            row
            for row in state["clientYears"]
            if str(row.get("id") or "") == str(client_year_id or "")
        ),
        None,
    )
    scoped_client_id = str(client_id or (selected_year or {}).get("clientId") or (selected_year or {}).get("client_id") or "")
    scoped_financial_year = _normalize_financial_year(
        financial_year or (selected_year or {}).get("financialYear") or (selected_year or {}).get("financial_year") or ""
    )
    client_year_ids: set[str] = set()
    if client_year_id:
        client_year_ids.add(str(client_year_id))
    if scoped_client_id and scoped_financial_year:
        for row in state["clientYears"]:
            if str(row.get("clientId") or row.get("client_id") or "") != scoped_client_id:
                continue
            if _normalize_financial_year(row.get("financialYear") or row.get("financial_year") or "") != scoped_financial_year:
                continue
            client_year_ids.add(str(row.get("id") or ""))
    return {
        "clientId": scoped_client_id,
        "financialYear": scoped_financial_year,
        "clientYearIds": client_year_ids,
        "hasYearFilter": bool(client_year_id or scoped_financial_year),
    }


def _matches_books_scope(row: dict[str, Any], scope: dict[str, Any], entity_id: str = "") -> bool:
    row_client_id = str(row.get("clientId") or row.get("client_id") or "")
    row_client_year_id = str(row.get("clientYearId") or row.get("client_year_id") or "")
    row_financial_year = _normalize_financial_year(row.get("financialYear") or row.get("financial_year") or "")
    row_entity_id = str(row.get("entity_id") or "")
    scoped_entity_id = str(entity_id or "")

    if scope.get("clientId") and scoped_entity_id:
        if row_client_id != scope["clientId"] and row_entity_id != scoped_entity_id:
            return False
    elif scope.get("clientId"):
        if row_client_id != scope["clientId"]:
            return False
    elif scoped_entity_id:
        if row_entity_id != scoped_entity_id:
            return False

    if not scope.get("hasYearFilter"):
        return True
    if row_client_year_id and row_client_year_id in scope["clientYearIds"]:
        return True
    if scope.get("financialYear") and row_financial_year and row_financial_year == scope["financialYear"]:
        return True
    return False


def _books_normalized_payload(row: dict[str, Any], fallback_source: str) -> dict[str, Any]:
    return {
        "accounting_date": _books_text(row.get("accounting_date")),
        "voucher_type": _books_text(row.get("voucher_type")),
        "voucher_no": _books_text(row.get("voucher_no")),
        "invoice_date": _books_text(row.get("invoice_date")),
        "invoice_no": _books_text(row.get("invoice_no")),
        "party_name": _books_text(row.get("party_name")),
        "party_pan": _books_text(row.get("party_pan")).upper(),
        "party_tan": _books_text(row.get("party_tan")).upper(),
        "party_accounts_classification": _books_text(row.get("party_accounts_classification")),
        "party_head_classification": _books_text(row.get("party_head_classification")),
        "books_ledger_name": _books_text(row.get("books_ledger_name")),
        "expense_accounts_classification": _books_text(row.get("expense_accounts_classification")),
        "expense_head_classification": _books_text(row.get("expense_head_classification")),
        "taxable_value": _books_number(row.get("taxable_value")),
        "gst_amount": _books_number(row.get("gst_amount")),
        "other": _books_number(row.get("other")),
        "total_invoice_amount": _books_number(row.get("total_invoice_amount")),
        "tds_payable_amount": _books_number(row.get("tds_payable_amount")),
        "tds_receivable_amount": _books_number(row.get("tds_receivable_amount")),
        "narration": _books_text(row.get("narration")),
        "data_source": _normalize_books_source_value(row.get("data_source") or fallback_source),
    }


def _csv_cell(value: Any) -> str:
    return f'"{str(value if value is not None else "").replace(chr(34), chr(34) + chr(34))}"'


def _books_template_response(format_value: str) -> Response:
    sample = [
        "2026-04-01",
        "Journal",
        "JV-001",
        "2026-04-01",
        "INV-001",
        "ABC Traders",
        "ABCDE1234F",
        "ABCD12345E",
        "Sundry Creditors",
        "Trade Payables",
        "Expenses Ledger",
        "Direct Expense",
        "Professional Fees",
        "10000",
        "1800",
        "200",
        "12000",
        "1000",
        "0",
        "Sample narration",
    ]
    csv_body = f"{','.join(BOOKS_COLUMNS)}\n{','.join(_csv_cell(value) for value in sample)}\n"
    as_xlsx = _books_text(format_value).lower() == "xlsx"
    return Response(
        content=csv_body.encode("utf-8"),
        media_type="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet" if as_xlsx else "text/csv",
        headers={"Content-Disposition": f'attachment; filename="{"books_data_template.xlsx" if as_xlsx else "books_data_template.csv"}"'},
    )


def _books_export_response(rows: list[dict[str, Any]], format_value: str) -> Response:
    csv_rows = [
        ",".join(
            _csv_cell(value)
            for value in [
                row.get("accounting_date"),
                row.get("voucher_type"),
                row.get("voucher_no"),
                row.get("invoice_date"),
                row.get("invoice_no"),
                row.get("party_name"),
                row.get("party_pan"),
                row.get("party_tan"),
                row.get("party_accounts_classification"),
                row.get("party_head_classification"),
                row.get("books_ledger_name"),
                row.get("expense_accounts_classification"),
                row.get("expense_head_classification"),
                row.get("taxable_value"),
                row.get("gst_amount"),
                row.get("other"),
                row.get("total_invoice_amount"),
                row.get("tds_payable_amount"),
                row.get("tds_receivable_amount"),
                row.get("narration"),
            ]
        )
        for row in rows
    ]
    csv_body = "\n".join([",".join(BOOKS_COLUMNS), *csv_rows])
    format_normalized = _books_text(format_value or "csv").lower()
    as_xlsx = format_normalized == "xlsx"
    return Response(
        content=csv_body.encode("utf-8"),
        media_type="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet" if as_xlsx else "text/csv",
        headers={"Content-Disposition": f'attachment; filename="{"books_saved_data.xlsx" if as_xlsx else "books_saved_data.csv"}"'},
    )


def _as_dict(value: Any) -> dict[str, Any]:
    if isinstance(value, dict):
        return value
    if isinstance(value, str) and value.strip():
        try:
            parsed = json.loads(value)
        except json.JSONDecodeError:
            return {}
        return parsed if isinstance(parsed, dict) else {}
    return {}


def _form26as_preview_from_document(state: dict[str, list[Any]], import_batch_id: str) -> dict[str, Any]:
    batch = next(
        (row for row in state["form26ASImportBatch"] if str(row.get("import_batch_id") or "") == import_batch_id),
        None,
    )
    if not batch:
        raise ValueError("Import batch not found")
    document = next(
        (row for row in state["form26ASDocument"] if str(row.get("import_batch_id") or "") == import_batch_id),
        None,
    )
    if not document:
        raise ValueError("Document not found")
    parsed = _as_dict(document.get("parsed_json"))
    if not parsed:
        raise ValueError("Parsed document not found")
    return parsed


def _form26as_matches_scope(
    row: dict[str, Any],
    scope: dict[str, Any],
    entity_id: str = "",
    pan: str = "",
) -> bool:
    if _matches_books_scope(
        {
            "clientId": row.get("client_id") or row.get("clientId"),
            "clientYearId": row.get("client_year_id") or row.get("clientYearId"),
            "financial_year": row.get("financial_year") or row.get("financialYear"),
            "entity_id": row.get("entity_id"),
        },
        scope,
        entity_id,
    ):
        return True
    if not scope.get("financialYear") or not PAN_RE.match(_profile_pan(pan)):
        return False
    return (
        _normalize_financial_year(row.get("financial_year") or row.get("financialYear") or "") == scope["financialYear"]
        and _profile_pan(row.get("pan")) == _profile_pan(pan)
    )


def _normal_saved_tds(row: dict[str, Any]) -> dict[str, Any]:
    return {
        "deductor_name": row.get("deductor_name") or "",
        "tan": row.get("tan") or "",
        "section_code": row.get("section_code") or "",
        "transaction_date": row.get("transaction_date") or "",
        "booking_status": row.get("booking_status") or "",
        "booking_date": row.get("booking_date") or "",
        "remarks": row.get("remarks") or "",
        "amount_paid_or_credited": _num(row.get("amount_paid_or_credited")),
        "tds_deducted": _num(row.get("tds_deducted")),
        "tds_deposited": _num(row.get("tds_deposited")),
        "raw_row": row.get("raw_row") or "",
    }


def _normal_saved_tcs(row: dict[str, Any]) -> dict[str, Any]:
    return {
        "collector_name": row.get("collector_name") or "",
        "tan": row.get("tan") or "",
        "section_code": row.get("section_code") or "",
        "transaction_date": row.get("transaction_date") or "",
        "booking_status": row.get("booking_status") or "",
        "booking_date": row.get("booking_date") or "",
        "remarks": row.get("remarks") or "",
        "amount_paid_or_debited": _num(row.get("amount_paid_or_debited")),
        "tax_collected": _num(row.get("tax_collected")),
        "tcs_deposited": _num(row.get("tcs_deposited")),
        "raw_row": row.get("raw_row") or "",
    }


def _normal_saved_default(row: dict[str, Any]) -> dict[str, Any]:
    return {
        "financial_year": row.get("financial_year") or "",
        "tan": row.get("tan") or "",
        "short_payment": _num(row.get("short_payment")),
        "short_deduction_or_collection": _num(row.get("short_deduction_or_collection")),
        "interest_payment_default": _num(row.get("interest_payment_default")),
        "interest_deduction_collection_default": _num(row.get("interest_deduction_collection_default")),
        "late_filing_fee_234e": _num(row.get("late_filing_fee_234e")),
        "interest_220_2": _num(row.get("interest_220_2")),
        "total_default": _num(row.get("total_default")),
        "raw_row": row.get("raw_row") or "",
    }


def _saved_26as_preview(
    tds_rows: list[dict[str, Any]],
    tcs_rows: list[dict[str, Any]],
    default_rows: list[dict[str, Any]],
    latest: dict[str, Any],
    financial_year: str,
) -> dict[str, Any]:
    latest_batch_id = str(latest.get("import_batch_id") or "")
    scoped_tds = [row for row in tds_rows if str(row.get("import_batch_id") or "") == latest_batch_id] if latest_batch_id else tds_rows
    scoped_tcs = [row for row in tcs_rows if str(row.get("import_batch_id") or "") == latest_batch_id] if latest_batch_id else tcs_rows
    scoped_defaults = [row for row in default_rows if str(row.get("import_batch_id") or "") == latest_batch_id] if latest_batch_id else default_rows
    normalized = {
        "tds": [_normal_saved_tds(row) for row in scoped_tds],
        "tcs": [_normal_saved_tcs(row) for row in scoped_tcs],
        "defaults": [_normal_saved_default(row) for row in scoped_defaults],
    }
    parts = [
        {
            "part_name": "PART-I",
            "part_title": "TDS Details",
            "status": "HAS_DATA" if normalized["tds"] else "NO_TRANSACTIONS",
            "order_no": 1,
            "tables": [
                {
                    "table_name": "Saved Preview",
                    "columns": [
                        "deductor_name",
                        "tan",
                        "section_code",
                        "transaction_date",
                        "booking_status",
                        "booking_date",
                        "remarks",
                        "amount_paid_or_credited",
                        "tds_deducted",
                        "tds_deposited",
                    ],
                    "rows": normalized["tds"],
                }
            ] if normalized["tds"] else [],
        },
        {
            "part_name": "PART-VI",
            "part_title": "TCS Details",
            "status": "HAS_DATA" if normalized["tcs"] else "NO_TRANSACTIONS",
            "order_no": 2,
            "tables": [
                {
                    "table_name": "Saved Preview",
                    "columns": [
                        "collector_name",
                        "tan",
                        "section_code",
                        "transaction_date",
                        "booking_status",
                        "booking_date",
                        "remarks",
                        "amount_paid_or_debited",
                        "tax_collected",
                        "tcs_deposited",
                    ],
                    "rows": normalized["tcs"],
                }
            ] if normalized["tcs"] else [],
        },
        {
            "part_name": "PART-X",
            "part_title": "Defaults",
            "status": "HAS_DATA" if normalized["defaults"] else "NO_TRANSACTIONS",
            "order_no": 3,
            "tables": [
                {
                    "table_name": "Saved Preview",
                    "columns": [
                        "financial_year",
                        "tan",
                        "short_payment",
                        "short_deduction_or_collection",
                        "interest_payment_default",
                        "interest_deduction_collection_default",
                        "late_filing_fee_234e",
                        "interest_220_2",
                        "total_default",
                    ],
                    "rows": normalized["defaults"],
                }
            ] if normalized["defaults"] else [],
        },
    ]
    summary = [
        {
            "part_name": part["part_name"],
            "part_title": part["part_title"],
            "status": part["status"],
            "table_count": len(part["tables"]),
            "record_count": sum(len(table.get("rows") or []) for table in part["tables"]),
        }
        for part in parts
    ]
    return {
        "import_batch_id": "",
        "preview_source": "saved_db",
        "header": {
            "pan": str(latest.get("pan") or ""),
            "financial_year": str(latest.get("financial_year") or financial_year or ""),
            "assessment_year": str(latest.get("assessment_year") or ""),
            "name_of_assessee": str(latest.get("entity_name") or ""),
            "file_creation_date": "",
            "address": "",
        },
        "parts": parts,
        "summary": summary,
        "normalized": normalized,
    }


def _form26as_duplicate_key(record: dict[str, Any], batch: dict[str, Any]) -> str:
    return "|".join(
        [
            str(batch.get("pan") or ""),
            str(batch.get("financial_year") or ""),
            str(record.get("tan") or ""),
            str(record.get("section_code") or ""),
            str(record.get("transaction_date") or ""),
            str(record.get("amount") or ""),
            str(record.get("tax_value") or ""),
            str(record.get("booking_date") or ""),
        ]
    )


def _form26as_existing_duplicate_keys(state: dict[str, list[Any]], batch: dict[str, Any]) -> set[str]:
    def _in_scope(record: dict[str, Any]) -> bool:
        return str(record.get("pan") or "") == str(batch.get("pan") or "") and str(record.get("financial_year") or "") == str(batch.get("financial_year") or "")

    keys: set[str] = set()
    for record in state["form26ASData"]:
        if _in_scope(record):
            keys.add(
                _form26as_duplicate_key(
                    {
                        "tan": record.get("tan"),
                        "section_code": record.get("section_code"),
                        "transaction_date": record.get("transaction_date"),
                        "amount": record.get("amount_paid_or_credited") or record.get("amount_paid_or_debited"),
                        "tax_value": record.get("tds_deducted") if record.get("tds_deducted") is not None else record.get("tax_collected"),
                        "booking_date": record.get("booking_date"),
                    },
                    batch,
                )
            )
    for record in state["form26ASTCSData"]:
        if _in_scope(record):
            keys.add(
                _form26as_duplicate_key(
                    {
                        "tan": record.get("tan"),
                        "section_code": record.get("section_code"),
                        "transaction_date": record.get("transaction_date"),
                        "amount": record.get("amount_paid_or_credited") or record.get("amount_paid_or_debited"),
                        "tax_value": record.get("tds_deducted") if record.get("tds_deducted") is not None else record.get("tax_collected"),
                        "booking_date": record.get("booking_date"),
                    },
                    batch,
                )
            )
    for record in state["form26ASDefaultData"]:
        if _in_scope(record):
            keys.add(
                _form26as_duplicate_key(
                    {
                        "tan": record.get("tan"),
                        "section_code": "",
                        "transaction_date": "",
                        "amount": record.get("short_payment"),
                        "tax_value": record.get("short_deduction_or_collection"),
                        "booking_date": "",
                    },
                    batch,
                )
            )
    return keys


def _form26as_normalized_rows(parsed: dict[str, Any]) -> list[dict[str, Any]]:
    normalized = _as_dict(parsed.get("normalized"))
    rows: list[dict[str, Any]] = []
    for row in normalized.get("tds") if isinstance(normalized.get("tds"), list) else []:
        rows.append({**row, "part": "PART-I", "amount": row.get("amount_paid_or_credited"), "tax_value": row.get("tds_deducted"), "booking_date": row.get("booking_date")})
    for row in normalized.get("tcs") if isinstance(normalized.get("tcs"), list) else []:
        rows.append({**row, "part": "PART-VI", "amount": row.get("amount_paid_or_debited"), "tax_value": row.get("tax_collected"), "booking_date": row.get("booking_date")})
    for row in normalized.get("defaults") if isinstance(normalized.get("defaults"), list) else []:
        rows.append({**row, "part": "PART-X", "amount": row.get("short_payment"), "tax_value": row.get("short_deduction_or_collection"), "booking_date": ""})
    return rows


def _form26as_clear_batch_parse_tables(state: dict[str, list[Any]], import_batch_id: str) -> None:
    state["form26ASPart"] = [row for row in state["form26ASPart"] if str(row.get("import_batch_id") or "") != import_batch_id]
    state["form26ASTable"] = [row for row in state["form26ASTable"] if str(row.get("import_batch_id") or "") != import_batch_id]
    state["form26ASRow"] = [row for row in state["form26ASRow"] if str(row.get("import_batch_id") or "") != import_batch_id]


def _form26as_persist_parse_tables(state: dict[str, list[Any]], import_batch_id: str, parsed: dict[str, Any]) -> None:
    _form26as_clear_batch_parse_tables(state, import_batch_id)
    for part in parsed.get("parts") if isinstance(parsed.get("parts"), list) else []:
        part_entity = create_entity(
            {
                "import_batch_id": import_batch_id,
                "part_name": part.get("part_name"),
                "part_title": part.get("part_title"),
                "status": part.get("status"),
                "order_no": part.get("order_no"),
                "created_at": now_iso(),
            }
        )
        state["form26ASPart"].append(part_entity)
        table_order = 0
        for table in part.get("tables") if isinstance(part.get("tables"), list) else []:
            table_order += 1
            table_entity = create_entity(
                {
                    "import_batch_id": import_batch_id,
                    "part_id": part_entity["id"],
                    "table_name": table.get("table_name"),
                    "columns_json": table.get("columns") if isinstance(table.get("columns"), list) else [],
                    "row_count": len(table.get("rows") if isinstance(table.get("rows"), list) else []),
                    "order_no": table_order,
                    "created_at": now_iso(),
                }
            )
            state["form26ASTable"].append(table_entity)
            parent_row_id = None
            for row_index, row in enumerate(table.get("rows") if isinstance(table.get("rows"), list) else []):
                row_entity = create_entity(
                    {
                        "import_batch_id": import_batch_id,
                        "part_id": part_entity["id"],
                        "table_id": table_entity["id"],
                        "parent_row_id": None if table.get("table_name") == "Summary" else parent_row_id,
                        "row_index": row_index + 1,
                        "row_data_json": row,
                        "raw_row": row.get("raw_row") if isinstance(row, dict) else "",
                        "created_at": now_iso(),
                    }
                )
                if table.get("table_name") == "Summary" and row_index == 0:
                    parent_row_id = row_entity["id"]
                state["form26ASRow"].append(row_entity)


def _form26as_csv_export_response(batch: dict[str, Any], part_i: list[dict[str, Any]], part_vi: list[dict[str, Any]]) -> Response:
    export_rows = [
        {
            "part": "PART-I",
            "name": row.get("deductor_name"),
            "tan": row.get("tan"),
            "section": row.get("section_code"),
            "transaction_date": row.get("transaction_date"),
            "booking_date": row.get("booking_date"),
            "booking_status": row.get("booking_status"),
            "remarks": row.get("remarks"),
            "amount": row.get("amount_paid_or_credited"),
            "tax": row.get("tds_deducted"),
            "deposited": row.get("tds_deposited"),
            "status": row.get("status"),
        }
        for row in part_i
    ] + [
        {
            "part": "PART-VI",
            "name": row.get("collector_name"),
            "tan": row.get("tan"),
            "section": row.get("section_code"),
            "transaction_date": row.get("transaction_date"),
            "booking_date": row.get("booking_date"),
            "booking_status": row.get("booking_status"),
            "remarks": row.get("remarks"),
            "amount": row.get("amount_paid_or_debited"),
            "tax": row.get("tax_collected"),
            "deposited": row.get("tcs_deposited"),
            "status": row.get("status"),
        }
        for row in part_vi
    ]
    csv_body = "\n".join(
        [
            "Entity Name,PAN,Financial Year,Assessment Year,Part,Deductor/Collector Name,TAN,Section,Transaction Date,Booking Date,Booking Status,Remarks,Amount,TDS/TCS,Deposited,Source File,Status",
            *[
                ",".join(
                    _csv_cell(value)
                    for value in [
                        batch.get("entity_name"),
                        batch.get("pan"),
                        batch.get("financial_year"),
                        batch.get("assessment_year"),
                        row.get("part"),
                        row.get("name"),
                        row.get("tan"),
                        row.get("section"),
                        row.get("transaction_date"),
                        row.get("booking_date"),
                        row.get("booking_status"),
                        row.get("remarks"),
                        row.get("amount"),
                        row.get("tax"),
                        row.get("deposited"),
                        batch.get("uploaded_file_name"),
                        row.get("status"),
                    ]
                )
                for row in export_rows
            ],
        ]
    )
    file_name = f"26AS_{batch.get('financial_year')}_{re.sub(r'[^a-zA-Z0-9]', '_', str(batch.get('entity_name') or 'ENTITY'))}.xlsx"
    return Response(
        content=csv_body.encode("utf-8"),
        media_type="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
        headers={"Content-Disposition": f'attachment; filename="{file_name}"'},
    )


def _dashboard_payload(state: dict[str, list[Any]], request: Request) -> dict[str, Any]:
    scope = _scope_values(request)
    clients = [row for row in state["clients"] if _row_matches_scope(row, scope)]
    client_years = [row for row in state["clientYears"] if _row_matches_scope(row, scope)]
    reconciliation_runs = [row for row in state["reconciliationRuns"] if _row_matches_scope(row, scope)]
    run_ids = {str(row.get("id") or "") for row in reconciliation_runs}
    mismatches = [
        row
        for row in state["mismatches"]
        if _row_matches_scope(row, scope) or str(row.get("runId") or "") in run_ids
    ]
    form26as_rows = [row for row in state["form26ASData"] if _row_matches_scope(row, scope)]
    saved_books_rows = [row for row in state["booksDataEntries"] if _row_matches_scope(row, scope)]
    total_26as = sum(
        _first_amount(
            row,
            (
                "tds_deposited",
                "tax_deposited",
                "total_tax_deposited",
                "tdsAmount",
                "tds_amount",
                "amount",
            ),
        )
        for row in form26as_rows
    )
    total_books = sum(
        _first_amount(
            row,
            (
                "tds_receivable_amount",
                "tds_payable_amount",
                "tdsAmount",
                "tds_amount",
                "amount",
            ),
        )
        for row in saved_books_rows
    )
    return {
        "totalClients": len([row for row in clients if not row.get("archived")]),
        "clientsPending26AS": len([row for row in client_years if row.get("status") == "Portal Pending"]),
        "clientsPendingBooks": len([row for row in client_years if row.get("status") == "Data Pending"]),
        "reconciliationInProgress": len([row for row in client_years if row.get("status") == "Matching"]),
        "completed": len([row for row in client_years if row.get("status") == "Completed"]),
        "highRiskMismatches": len([row for row in mismatches if row.get("riskLevel") in {"High", "Critical"}]),
        "total26AS": total_26as,
        "totalBooks": total_books,
        "totalMismatch": abs(total_26as - total_books),
        "blockedTDS": max(0.0, total_26as - total_books),
        "pendingClientQueries": len(
            [
                row
                for row in state["clientQueries"]
                if row.get("status") == "Open" and _row_matches_scope(row, scope)
            ]
        ),
        "pendingReviewerApprovals": len([row for row in client_years if row.get("status") == "Under Review"]),
        "recentActivity": [
            row for row in state["auditLogs"] if _row_matches_scope(row, scope)
        ][-10:][::-1],
    }


@router.get("/health")
def form26as_health() -> dict[str, Any]:
    return {"module": "TaxLens 26AS", "ok": True, "backend": "platform"}


@router.get("/dashboard")
def form26as_dashboard(request: Request, db: Session = Depends(get_db)) -> dict[str, Any]:
    return _dashboard_payload(load_state(db), request)


@router.get("/clients")
def list_clients(db: Session = Depends(get_db)) -> list[dict[str, Any]]:
    return load_state(db)["clients"]


@router.post("/clients", status_code=status.HTTP_201_CREATED)
def create_client(request: Request, payload: dict[str, Any], db: Session = Depends(get_db)) -> dict[str, Any]:
    state = load_state(db)
    client = create_entity({"archived": False, **payload})
    state["clients"].append(client)
    push_audit(state, _actor_id(request), "ADD_CLIENT", "Client", client["id"], None, client)
    save_state(db, state)
    db.commit()
    return client


@router.patch("/clients/{client_id}")
def update_client(client_id: str, request: Request, payload: dict[str, Any], db: Session = Depends(get_db)) -> dict[str, Any]:
    state = load_state(db)
    client = find_by_id(state["clients"], client_id)
    if not client:
        return _error(status.HTTP_404_NOT_FOUND, "Client not found")
    before = deepcopy(client)
    client.update(payload)
    client["updatedAt"] = now_iso()
    push_audit(state, _actor_id(request), "UPDATE_CLIENT", "Client", client_id, before, client)
    save_state(db, state)
    db.commit()
    return client


@router.get("/years")
def list_years(db: Session = Depends(get_db)) -> list[dict[str, Any]]:
    return load_state(db)["clientYears"]


@router.post("/years", status_code=status.HTTP_201_CREATED)
def create_year(request: Request, payload: dict[str, Any], db: Session = Depends(get_db)) -> dict[str, Any]:
    state = load_state(db)
    client_id = str(payload.get("clientId") or payload.get("client_id") or "")
    financial_year = _normalize_financial_year(payload.get("financialYear") or payload.get("financial_year")) or str(
        payload.get("financialYear") or payload.get("financial_year") or ""
    )
    existing = next(
        (
            row
            for row in state["clientYears"]
            if str(row.get("clientId") or "") == client_id
            and _normalize_financial_year(row.get("financialYear")) == _normalize_financial_year(financial_year)
        ),
        None,
    )
    if existing:
        return existing
    year = create_entity(
        {
            "locked": False,
            **payload,
            "clientId": client_id,
            "financialYear": financial_year,
            "assessmentYear": str(payload.get("assessmentYear") or payload.get("assessment_year") or _assessment_year_from_fy(financial_year)),
        }
    )
    state["clientYears"].append(year)
    push_audit(state, _actor_id(request), "ADD_YEAR", "ClientYear", year["id"], None, year)
    save_state(db, state)
    db.commit()
    return year


@router.get("/client-room/queries")
def list_client_queries(db: Session = Depends(get_db)) -> list[dict[str, Any]]:
    return load_state(db)["clientQueries"]


@router.get("/client-room/{client_id}")
def get_client_room(client_id: str, db: Session = Depends(get_db)) -> dict[str, Any]:
    state = load_state(db)
    client = find_by_id(state["clients"], client_id)
    if not client:
        return _error(status.HTTP_404_NOT_FOUND, "Client not found")
    return {
        "client": client,
        "pendingDocuments": [
            row for row in state["uploadedDocuments"] if row.get("clientId") == client_id and not row.get("archived")
        ],
        "queries": [row for row in state["clientQueries"] if row.get("clientId") == client_id],
        "years": [row for row in state["clientYears"] if row.get("clientId") == client_id],
    }


@router.post("/client-room/query", status_code=status.HTTP_201_CREATED)
def create_client_query(payload: dict[str, Any], db: Session = Depends(get_db)) -> dict[str, Any]:
    state = load_state(db)
    query = create_entity({**payload, "status": payload.get("status") or "Open", "replies": payload.get("replies") or []})
    state["clientQueries"].append(query)
    state["notifications"].append(
        create_entity(
            {
                "userId": payload.get("assignedTo") or "manager",
                "title": "New Client Query",
                "message": f"Client query raised for client {payload.get('clientId')}",
                "read": False,
            }
        )
    )
    save_state(db, state)
    db.commit()
    return query


@router.patch("/client-room/query/{query_id}/reply")
def reply_client_query(query_id: str, payload: dict[str, Any], db: Session = Depends(get_db)) -> dict[str, Any]:
    state = load_state(db)
    query = find_by_id(state["clientQueries"], query_id)
    if not query:
        return _error(status.HTTP_404_NOT_FOUND, "Query not found")
    query["replies"] = [*(query.get("replies") or []), payload.get("reply")]
    if payload.get("status"):
        query["status"] = payload["status"]
    query["updatedAt"] = now_iso()
    save_state(db, state)
    db.commit()
    return query


@router.get("/documents")
def list_documents(db: Session = Depends(get_db)) -> list[dict[str, Any]]:
    return load_state(db)["uploadedDocuments"]


@router.patch("/documents/{document_id}/archive")
def archive_document(document_id: str, request: Request, db: Session = Depends(get_db)) -> dict[str, Any]:
    state = load_state(db)
    document = find_by_id(state["uploadedDocuments"], document_id)
    if not document:
        return _error(status.HTTP_404_NOT_FOUND, "Document not found")
    document["archived"] = True
    document["updatedAt"] = now_iso()
    push_audit(state, _actor_id(request), "ARCHIVE_DOCUMENT", "UploadedDocument", document_id, None, document)
    save_state(db, state)
    db.commit()
    return document


@router.patch("/documents/{document_id}/link-mismatch")
def link_document_mismatch(document_id: str, payload: dict[str, Any], db: Session = Depends(get_db)) -> dict[str, Any]:
    state = load_state(db)
    document = find_by_id(state["uploadedDocuments"], document_id)
    if not document:
        return _error(status.HTTP_404_NOT_FOUND, "Document not found")
    document["linkedMismatchId"] = payload.get("linkedMismatchId")
    document["updatedAt"] = now_iso()
    save_state(db, state)
    db.commit()
    return document


@router.post("/documents/{document_id}/tags", status_code=status.HTTP_201_CREATED)
def create_document_tag(document_id: str, payload: dict[str, Any], db: Session = Depends(get_db)) -> dict[str, Any]:
    state = load_state(db)
    tag = create_entity({"documentId": document_id, "tag": payload.get("tag")})
    state["documentTags"].append(tag)
    save_state(db, state)
    db.commit()
    return tag


@router.get("/documents/{document_id}/tags")
def list_document_tags(document_id: str, db: Session = Depends(get_db)) -> list[dict[str, Any]]:
    return [row for row in load_state(db)["documentTags"] if row.get("documentId") == document_id]


@router.get("/users")
def list_users(db: Session = Depends(get_db)) -> list[dict[str, Any]]:
    return load_state(db)["users"]


@router.post("/users", status_code=status.HTTP_201_CREATED)
def create_user(payload: dict[str, Any], db: Session = Depends(get_db)) -> dict[str, Any]:
    state = load_state(db)
    user = create_entity(payload)
    state["users"].append(user)
    save_state(db, state)
    db.commit()
    return user


@router.patch("/users/{user_id}")
def update_user(user_id: str, payload: dict[str, Any], db: Session = Depends(get_db)) -> dict[str, Any]:
    state = load_state(db)
    user = find_by_id(state["users"], user_id)
    if not user:
        return _error(status.HTTP_404_NOT_FOUND, "User not found")
    user.update(payload)
    user["updatedAt"] = now_iso()
    save_state(db, state)
    db.commit()
    return user


@router.get("/notifications")
def list_notifications(db: Session = Depends(get_db)) -> list[dict[str, Any]]:
    return load_state(db)["notifications"]


@router.patch("/notifications/{notification_id}/read")
def read_notification(notification_id: str, db: Session = Depends(get_db)) -> dict[str, Any]:
    state = load_state(db)
    notification = find_by_id(state["notifications"], notification_id)
    if not notification:
        return _error(status.HTTP_404_NOT_FOUND, "Notification not found")
    notification["read"] = True
    notification["updatedAt"] = now_iso()
    save_state(db, state)
    db.commit()
    return notification


@router.get("/profile/upload-config")
def list_profile_upload_config(request: Request, db: Session = Depends(get_db)) -> dict[str, Any]:
    entity_id = str(request.query_params.get("entity_id") or request.query_params.get("entityId") or "")
    if not entity_id:
        return _error(status.HTTP_400_BAD_REQUEST, "entity_id is required")

    state = load_state(db)
    include_deleted = str(request.query_params.get("include_deleted") or "").lower() == "true"
    identity = _profile_entity_identity(dict(request.query_params))
    recovered = _recover_profile_rows_for_entity(
        state["profileUploadConfigs"],
        entity_id,
        identity,
        lambda row: _profile_upload_config_status(row.get("status")) == "deleted",
    )
    if recovered:
        save_state(db, state)
        db.commit()
    return {
        "entity_id": entity_id,
        "rows": _list_profile_upload_configs_for_entity(state["profileUploadConfigs"], entity_id, include_deleted),
    }


@router.post("/profile/upload-config/commit")
def commit_profile_upload_config(
    request: Request,
    payload: dict[str, Any],
    db: Session = Depends(get_db),
) -> dict[str, Any]:
    entity_id = str(payload.get("entity_id") or payload.get("entityId") or "")
    if not entity_id:
        return _error(status.HTTP_400_BAD_REQUEST, "entity_id is required")

    state = load_state(db)
    state.setdefault("profileUploadConfigs", [])
    identity = _profile_entity_identity(payload)
    input_rows = payload.get("rows") if isinstance(payload.get("rows"), list) else []
    actor_id = _actor_id(request)
    counts = {"created": 0, "updated": 0, "deleted": 0, "skipped": 0}
    existing_rows = [
        row for row in state["profileUploadConfigs"] if str(row.get("entity_id") or "") == entity_id
    ]
    if not input_rows and existing_rows:
        return _error(
            status.HTTP_400_BAD_REQUEST,
            "No upload config rows were submitted. Existing upload configuration was left unchanged.",
        )

    existing_by_key = {str(row.get("record_key") or ""): row for row in existing_rows}
    next_rows: list[dict[str, Any]] = []
    used_keys: set[str] = set()

    for index, item in enumerate(input_rows):
        row_input = item if isinstance(item, dict) else {}
        row_payload = _normalize_profile_upload_config_payload(row_input)
        row_status = _profile_upload_config_status(row_input.get("status"))
        requested_key = _profile_text(row_input.get("record_key") or row_input.get("recordKey"))
        base_key = requested_key or _build_profile_upload_config_key(row_payload, index)
        record_key = base_key
        suffix = 1
        while record_key in used_keys:
            suffix += 1
            record_key = f"{base_key}-{suffix}"
        used_keys.add(record_key)
        existing = existing_by_key.get(record_key)

        if row_status == "deleted":
            if existing:
                push_audit(
                    state,
                    actor_id,
                    "PROFILE_UPLOAD_CONFIG_DELETE",
                    "ProfileUploadConfig",
                    existing.get("id"),
                    deepcopy(existing),
                    None,
                    {"entityId": entity_id},
                )
                counts["deleted"] += 1
            else:
                counts["skipped"] += 1
            continue

        if existing:
            before = deepcopy(existing)
            existing.update(
                {
                    "entity_id": entity_id,
                    "record_key": record_key,
                    "payload": row_payload,
                    "status": row_status,
                    "updatedAt": now_iso(),
                }
            )
            _apply_profile_entity_identity(existing, identity)
            next_rows.append(existing)
            push_audit(
                state,
                actor_id,
                "PROFILE_UPLOAD_CONFIG_UPDATE",
                "ProfileUploadConfig",
                existing.get("id"),
                before,
                existing,
                {"entityId": entity_id},
            )
            counts["updated"] += 1
            continue

        created = create_entity(
            {
                "entity_id": entity_id,
                **identity,
                "record_key": record_key,
                "payload": row_payload,
                "status": row_status,
            }
        )
        next_rows.append(created)
        push_audit(
            state,
            actor_id,
            "PROFILE_UPLOAD_CONFIG_CREATE",
            "ProfileUploadConfig",
            created["id"],
            None,
            created,
            {"entityId": entity_id},
        )
        counts["created"] += 1

    for row in existing_rows:
        record_key = str(row.get("record_key") or "")
        if record_key in used_keys:
            continue
        push_audit(
            state,
            actor_id,
            "PROFILE_UPLOAD_CONFIG_DELETE",
            "ProfileUploadConfig",
            row.get("id"),
            deepcopy(row),
            None,
            {"entityId": entity_id, "reason": "omitted_from_replace_request"},
        )
        counts["deleted"] += 1

    state["profileUploadConfigs"] = [
        row for row in state["profileUploadConfigs"] if str(row.get("entity_id") or "") != entity_id
    ] + next_rows
    save_state(db, state)
    db.commit()
    rows = _list_profile_upload_configs_for_entity(state["profileUploadConfigs"], entity_id, False)
    saved_at = now_iso()
    return {
        **counts,
        "entity_id": entity_id,
        "persisted": True,
        "database_rows": len(rows),
        "saved_at": saved_at,
        "rows": rows,
    }


@router.get("/profile/customers")
def list_profile_customers(request: Request, db: Session = Depends(get_db)) -> dict[str, Any]:
    entity_id = str(request.query_params.get("entity_id") or request.query_params.get("entityId") or "")
    if not entity_id:
        return _error(status.HTTP_400_BAD_REQUEST, "entity_id is required")

    state = load_state(db)
    include_deleted = str(request.query_params.get("include_deleted") or "").lower() == "true"
    identity = _profile_entity_identity(dict(request.query_params))
    recovered = _recover_profile_rows_for_entity(
        state["customerProfiles"],
        entity_id,
        identity,
        lambda row: not _is_active_customer_profile(row),
    )
    if recovered:
        save_state(db, state)
        db.commit()
    return {
        "entity_id": entity_id,
        "rows": _list_customer_profiles_for_entity(state["customerProfiles"], entity_id, include_deleted),
    }


@router.get("/profile/customers/template")
def download_profile_customers_template(request: Request) -> Response:
    rows = [
        CUSTOMER_PROFILE_COLUMNS,
        ["Example Customer", "ABCDE1234F", "ABCD12345E", "Sales Ledger; TDS Receivable"],
    ]
    if str(request.query_params.get("format") or "").lower() == "csv":
        return _csv_response(rows, "26as_customer_profile_template.csv", quote_all=True)
    return _customer_profile_template_xlsx_response()


@router.post("/profile/customers/upload-preview")
def preview_profile_customers_upload(
    file: UploadFile | None = File(None),
    entity_id: str = Form(""),
    entityId: str = Form(""),
    db: Session = Depends(get_db),
) -> dict[str, Any]:
    if not file:
        return _error(status.HTTP_400_BAD_REQUEST, "Upload file is required")

    state = load_state(db)
    parsed_rows = _parse_profile_upload_rows(file)
    resolved_entity_id = str(entity_id or entityId or "")
    saved_rows = (
        _list_customer_profiles_for_entity(state["customerProfiles"], resolved_entity_id, False)
        if resolved_entity_id
        else []
    )
    seen_pan: dict[str, int] = {}
    seen_tan: dict[str, int] = {}
    preview_rows: list[dict[str, Any]] = []

    for index, raw in enumerate(parsed_rows):
        row_payload = _normalize_customer_profile_input(raw)
        validation_errors = _validate_customer_profile(row_payload)
        record_key = _build_customer_profile_key(row_payload)
        pan = _profile_pan(row_payload.get("pan"))
        tan = _profile_pan(row_payload.get("tan"))
        if pan and pan in seen_pan:
            validation_errors.append(f"Duplicate PAN {pan} in upload file")
        if tan and tan in seen_tan:
            validation_errors.append(f"Duplicate TAN {tan} in upload file")
        if pan:
            seen_pan[pan] = seen_pan.get(pan, 0) + 1
        if tan:
            seen_tan[tan] = seen_tan.get(tan, 0) + 1

        saved_by_pan = next((row for row in saved_rows if pan and _profile_pan(row.get("pan")) == pan), None)
        duplicate_saved_tan = next(
            (
                row
                for row in saved_rows
                if tan
                and _profile_pan(row.get("tan")) == tan
                and (not saved_by_pan or str(row.get("id") or "") != str(saved_by_pan.get("id") or ""))
            ),
            None,
        )
        if duplicate_saved_tan:
            validation_errors.append(f"TAN {tan} already exists for another saved customer")

        preview_rows.append(
            {
                "row_number": index + 2,
                "status": "invalid" if validation_errors else "valid",
                "record_key": record_key,
                "payload": row_payload,
                "errors": validation_errors,
            }
        )

    return {
        "file_name": file.filename,
        "total_rows": len(preview_rows),
        "valid_rows": len([row for row in preview_rows if row["status"] == "valid"]),
        "invalid_rows": len([row for row in preview_rows if row["status"] != "valid"]),
        "preview_rows": preview_rows,
        "errors": [
            {"row_number": row["row_number"], "message": ", ".join(row["errors"])}
            for row in preview_rows
            if row["errors"]
        ],
    }


@router.post("/profile/customers/commit-summary")
def commit_profile_customers_summary(
    request: Request,
    payload: dict[str, Any],
    db: Session = Depends(get_db),
) -> dict[str, Any]:
    entity_id = str(payload.get("entity_id") or payload.get("entityId") or "")
    if not entity_id:
        return _error(status.HTTP_400_BAD_REQUEST, "entity_id is required")

    state = load_state(db)
    state.setdefault("customerProfiles", [])
    identity = _profile_entity_identity(payload)
    items = payload.get("items") if isinstance(payload.get("items"), list) else []
    selected = [item for item in items if isinstance(item, dict) and item.get("saveable") is not False]
    actor_id = _actor_id(request)
    counts = {"created": 0, "updated": 0, "deleted": 0, "skipped": 0}
    operations: list[dict[str, Any]] = []

    for index, item in enumerate(selected):
        category = _profile_text(item.get("category")).lower()
        item_row = item.get("row") if isinstance(item.get("row"), dict) else {}
        source_row = item_row or item
        row_payload = _normalize_customer_profile_input(source_row)
        row_id = str(item.get("id") or item_row.get("id") or "")
        record_key = _build_customer_profile_key(row_payload)
        existing = _find_existing_customer_profile(state["customerProfiles"], entity_id, row_id, record_key)
        operations.append(
            {
                "item": item,
                "index": index,
                "category": category,
                "row": row_payload,
                "row_id": row_id,
                "record_key": record_key,
                "existing": existing,
            }
        )

    delete_ids = {
        str(operation["existing"].get("id") if operation.get("existing") else operation.get("row_id") or "")
        for operation in operations
        if operation["category"] == "deleted" or operation["item"].get("marked_deleted")
    }
    delete_ids.discard("")
    active_rows_after_deletes = [
        row
        for row in state["customerProfiles"]
        if str(row.get("entity_id") or "") == entity_id
        and _is_active_customer_profile(row)
        and str(row.get("id") or "") not in delete_ids
    ]
    validation_issues: list[str] = []
    selected_pan_owners: dict[str, str] = {}
    selected_tan_owners: dict[str, str] = {}

    for operation in operations:
        if operation["category"] == "deleted" or operation["item"].get("marked_deleted"):
            continue
        row_payload = operation["row"]
        row_label = row_payload.get("customer_name") or row_payload.get("pan") or f"Row {operation['index'] + 1}"
        current_id = str(operation["existing"].get("id") if operation.get("existing") else operation.get("row_id") or "")
        for message in _validate_customer_profile(row_payload):
            validation_issues.append(f"{row_label}: {message}")
        for message in _customer_profile_duplicate_errors(row_payload, active_rows_after_deletes, current_id):
            validation_issues.append(f"{row_label}: {message}")

        owner_key = (
            current_id
            or str(
                operation["item"].get("local_id")
                or (
                    operation["item"].get("row", {}).get("local_id")
                    if isinstance(operation["item"].get("row"), dict)
                    else ""
                )
                or ""
            )
            or f"new-{operation['index']}"
        )
        pan = _profile_pan(row_payload.get("pan"))
        tan = _profile_pan(row_payload.get("tan"))
        if pan:
            previous_owner = selected_pan_owners.get(pan)
            if previous_owner and previous_owner != owner_key:
                validation_issues.append(f"{row_label}: Duplicate PAN {pan} in selected rows")
            selected_pan_owners[pan] = owner_key
        if tan:
            previous_owner = selected_tan_owners.get(tan)
            if previous_owner and previous_owner != owner_key:
                validation_issues.append(f"{row_label}: Duplicate TAN {tan} in selected rows")
            selected_tan_owners[tan] = owner_key

    if validation_issues:
        return JSONResponse(
            status_code=status.HTTP_400_BAD_REQUEST,
            content={"error": validation_issues[0], "details": validation_issues},
        )

    for operation in operations:
        item = operation["item"]
        category = operation["category"]
        row_payload = operation["row"]
        record_key = operation["record_key"]
        existing = operation["existing"]

        if category == "deleted" or item.get("marked_deleted"):
            if not existing:
                counts["skipped"] += 1
                continue
            before = deepcopy(existing)
            existing["status"] = "deleted"
            existing["updatedAt"] = now_iso()
            push_audit(
                state,
                actor_id,
                "CUSTOMER_PROFILE_DELETE",
                "CustomerProfile",
                existing.get("id"),
                before,
                existing,
                {"entityId": entity_id},
            )
            counts["deleted"] += 1
            continue

        if existing:
            before = deepcopy(existing)
            existing.update(
                {
                    **row_payload,
                    "entity_id": entity_id,
                    "record_key": record_key,
                    "status": "active",
                    "updatedAt": now_iso(),
                }
            )
            _apply_profile_entity_identity(existing, identity)
            push_audit(
                state,
                actor_id,
                "CUSTOMER_PROFILE_UPDATE",
                "CustomerProfile",
                existing.get("id"),
                before,
                existing,
                {"entityId": entity_id},
            )
            counts["updated"] += 1
            continue

        created = create_entity(
            {
                "entity_id": entity_id,
                **identity,
                "record_key": record_key,
                "status": "active",
                **row_payload,
            }
        )
        state["customerProfiles"].append(created)
        push_audit(
            state,
            actor_id,
            "CUSTOMER_PROFILE_CREATE",
            "CustomerProfile",
            created["id"],
            None,
            created,
            {"entityId": entity_id},
        )
        counts["created"] += 1

    save_state(db, state)
    db.commit()
    rows = _list_customer_profiles_for_entity(state["customerProfiles"], entity_id, False)
    saved_at = now_iso()
    return {
        **counts,
        "entity_id": entity_id,
        "persisted": True,
        "database_rows": len(rows),
        "saved_at": saved_at,
        "rows": rows,
    }


@router.get("/data-dock/books/template")
def download_books_template(request: Request) -> Response:
    return _books_template_response(str(request.query_params.get("format") or "csv"))


@router.get("/data-dock/books/preview")
def books_preview(request: Request, db: Session = Depends(get_db)) -> dict[str, Any]:
    state = load_state(db)
    query = request.query_params
    client_id = str(query.get("client_id") or "")
    client_year_id = str(query.get("client_year_id") or "")
    entity_id = str(query.get("entity_id") or "")
    financial_year = str(query.get("financial_year") or "")
    requested_session_id = str(query.get("preview_session_id") or "")
    scope = _resolve_client_year_scope(state, client_id, client_year_id, financial_year)

    scoped_drafts = sorted(
        [
            draft
            for draft in state["booksUploadDrafts"]
            if _matches_books_scope(
                {
                    "clientId": draft.get("clientId"),
                    "clientYearId": draft.get("clientYearId"),
                    "financial_year": draft.get("financial_year"),
                    "entity_id": draft.get("entity_id"),
                },
                scope,
                entity_id,
            )
        ],
        key=lambda row: str(row.get("updatedAt") or row.get("createdAt") or ""),
        reverse=True,
    )

    if not scoped_drafts:
        scoped_saved_rows = sorted(
            [
                row
                for row in state["booksDataEntries"]
                if _matches_books_scope(
                    {
                        "clientId": row.get("clientId"),
                        "clientYearId": row.get("clientYearId"),
                        "financial_year": row.get("financial_year"),
                        "entity_id": row.get("entity_id"),
                    },
                    scope,
                    entity_id,
                )
            ],
            key=lambda row: str(row.get("updatedAt") or row.get("createdAt") or ""),
            reverse=True,
        )
        if not scoped_saved_rows:
            return _error(status.HTTP_404_NOT_FOUND, "Books preview not found for selected scope")
        rows = [
            {
                "accounting_date": row.get("accounting_date") or "",
                "voucher_type": row.get("voucher_type") or "",
                "voucher_no": row.get("voucher_no") or "",
                "invoice_date": row.get("invoice_date") or "",
                "invoice_no": row.get("invoice_no") or "",
                "party_name": row.get("party_name") or "",
                "party_pan": row.get("party_pan") or "",
                "party_tan": row.get("party_tan") or "",
                "party_accounts_classification": row.get("party_accounts_classification") or "",
                "party_head_classification": row.get("party_head_classification") or "",
                "books_ledger_name": row.get("books_ledger_name") or "",
                "expense_accounts_classification": row.get("expense_accounts_classification") or "",
                "expense_head_classification": row.get("expense_head_classification") or "",
                "taxable_value": _books_number(row.get("taxable_value")),
                "gst_amount": _books_number(row.get("gst_amount")),
                "other": _books_number(row.get("other")),
                "total_invoice_amount": _books_number(row.get("total_invoice_amount")),
                "tds_payable_amount": _books_number(row.get("tds_payable_amount")),
                "tds_receivable_amount": _books_number(row.get("tds_receivable_amount")),
                "narration": row.get("narration") or "",
                "_row_no": index + 1,
                "_errors": [],
                "_is_valid": True,
                "_source": "saved_db",
            }
            for index, row in enumerate(scoped_saved_rows)
        ]
        return {
            "preview_session_id": "SAVED_DB",
            "draft_ids": [],
            "draft_count": 0,
            "rows": rows,
            "total_rows": len(rows),
            "valid_rows": len(rows),
            "invalid_rows": 0,
            "updated_at": str(scoped_saved_rows[0].get("updatedAt") or scoped_saved_rows[0].get("createdAt") or ""),
            "preview_source": "saved_db",
        }

    resolved_session_id = requested_session_id or str(scoped_drafts[0].get("preview_session_id") or "")
    selected_drafts = [
        draft
        for draft in scoped_drafts
        if str(draft.get("preview_session_id") or "") == resolved_session_id
    ] if resolved_session_id else [scoped_drafts[0]]
    if not selected_drafts:
        return _error(status.HTTP_404_NOT_FOUND, "Books preview session not found for selected scope")

    rows = [
        row
        for draft in selected_drafts
        for row in (draft.get("rows") if isinstance(draft.get("rows"), list) else [])
    ]
    invalid_rows = len([row for row in rows if not row.get("_is_valid")])
    latest_updated_at = sorted(
        [str(draft.get("updatedAt") or draft.get("createdAt") or "") for draft in selected_drafts],
        reverse=True,
    )[0] if selected_drafts else ""
    return {
        "preview_session_id": resolved_session_id or "",
        "draft_ids": [draft.get("id") for draft in selected_drafts],
        "draft_count": len(selected_drafts),
        "rows": rows,
        "total_rows": len(rows),
        "valid_rows": len(rows) - invalid_rows,
        "invalid_rows": invalid_rows,
        "updated_at": latest_updated_at,
        "preview_source": "draft",
    }


@router.post("/data-dock/books/save-summary")
def books_save_summary(payload: dict[str, Any], db: Session = Depends(get_db)) -> dict[str, Any]:
    state = load_state(db)
    raw_rows = payload.get("rows") if isinstance(payload.get("rows"), list) else []
    request_books_source = _normalize_books_source_value(
        payload.get("data_source") or payload.get("books_source") or "edox_books"
    )
    client_id = str(payload.get("clientId") or payload.get("client_id") or "")
    client_year_id = str(payload.get("clientYearId") or payload.get("client_year_id") or "")
    entity_id = str(payload.get("entity_id") or "")
    financial_year = str(payload.get("financial_year") or "")
    scope = _resolve_client_year_scope(state, client_id, client_year_id, financial_year)

    rows_for_validation = []
    for row in raw_rows:
        source_row = row if isinstance(row, dict) else {}
        normalized = _normalize_books_row_input(source_row)
        normalized["data_source"] = _normalize_books_source_value(
            source_row.get("data_source") or source_row.get("source") or request_books_source
        )
        rows_for_validation.append(normalized)

    validated_rows = []
    for index, row in enumerate(_validate_books_rows(rows_for_validation)):
        source = raw_rows[index] if index < len(raw_rows) and isinstance(raw_rows[index], dict) else {}
        validated_rows.append(
            {
                **row,
                "_local_id": str(source.get("_local_id") or f"books-row-{index + 1}"),
                "_row_deleted": bool(source.get("_row_deleted")),
                "_row_no": int(source.get("_row_no") or row.get("_row_no") or index + 1),
            }
        )

    scoped_saved_rows = [
        row
        for row in state["booksDataEntries"]
        if _matches_books_scope(
            {
                "clientId": row.get("clientId"),
                "clientYearId": row.get("clientYearId"),
                "financial_year": row.get("financial_year"),
                "entity_id": row.get("entity_id"),
            },
            scope,
            entity_id,
        )
    ]
    saved_by_key: dict[str, list[dict[str, Any]]] = {}
    for row in scoped_saved_rows:
        key = _build_books_record_key(row)
        if key:
            saved_by_key.setdefault(key, []).append(row)

    summary_rows: list[dict[str, Any]] = []
    for row in validated_rows:
        key = _build_books_record_key(row)
        matches = saved_by_key.get(key) or []
        existing = matches[0] if matches else None
        changed_fields = _compare_books_row_fields(row, existing) if existing else []
        errors = list(row.get("_errors") if isinstance(row.get("_errors"), list) else [])
        existing_data = _normalize_books_row_input(existing) if existing else {}
        new_data = _normalize_books_row_input(row)
        category = "new"
        saveable = True
        row_status = "New"

        if row.get("_row_deleted"):
            if existing:
                category = "deleted"
                row_status = "Deleted"
            else:
                category = "invalid"
                saveable = False
                row_status = "Delete Skipped"
                errors.append("Deleted row has no matching saved record in current scope.")
        elif not row.get("_is_valid"):
            category = "invalid"
            saveable = False
            row_status = "Invalid"
        elif existing:
            category = "modified" if changed_fields else "duplicate"
            row_status = "Modified" if changed_fields else "Duplicate"

        summary_rows.append(
            {
                "local_id": row.get("_local_id"),
                "row_no": int(row.get("_row_no") or 0),
                "category": category,
                "row_status": row_status,
                "saveable": saveable,
                "record_key": key,
                "changed_fields": changed_fields,
                "validation_errors": errors,
                "existing_id": existing.get("id") if existing else None,
                "existing_data": existing_data,
                "new_data": new_data,
                "row_payload": new_data,
            }
        )

    counts = {"total": 0, "new": 0, "modified": 0, "deleted": 0, "duplicate": 0, "invalid": 0, "saveable": 0}
    for row in summary_rows:
        counts["total"] += 1
        counts[row["category"]] = int(counts.get(row["category"], 0)) + 1
        if row.get("saveable"):
            counts["saveable"] += 1
    return {"summary_rows": summary_rows, "counts": counts}


@router.post("/data-dock/books/commit-summary", status_code=status.HTTP_201_CREATED)
def commit_books_summary(
    request: Request,
    payload: dict[str, Any],
    db: Session = Depends(get_db),
) -> dict[str, Any]:
    state = load_state(db)
    items = payload.get("items") if isinstance(payload.get("items"), list) else []
    selected_local_ids = {str(value) for value in (payload.get("selected_local_ids") if isinstance(payload.get("selected_local_ids"), list) else [])}
    duplicate_mode = "append" if _books_text(payload.get("duplicate_mode") or "overwrite").lower() == "append" else "overwrite"
    client_id = str(payload.get("clientId") or payload.get("client_id") or "")
    client_year_id = str(payload.get("clientYearId") or payload.get("client_year_id") or "")
    entity_id = str(payload.get("entity_id") or "")
    entity_name = str(payload.get("entity_name") or "")
    financial_year = str(payload.get("financial_year") or "")
    assessment_year = str(payload.get("assessment_year") or "")
    request_books_source = _normalize_books_source_value(
        payload.get("data_source") or payload.get("books_source") or "edox_books"
    )
    scope = _resolve_client_year_scope(state, client_id, client_year_id, financial_year)
    selected_year = next((row for row in state["clientYears"] if str(row.get("id") or "") == client_year_id), None)
    resolved_client_id = client_id or str((selected_year or {}).get("clientId") or "")
    resolved_client_year_id = client_year_id or str((selected_year or {}).get("id") or "")
    actor_id = _actor_id(request)

    def _in_scope(row: dict[str, Any]) -> bool:
        return _matches_books_scope(
            {
                "clientId": row.get("clientId"),
                "clientYearId": row.get("clientYearId"),
                "financial_year": row.get("financial_year"),
                "entity_id": row.get("entity_id"),
            },
            scope,
            entity_id,
        )

    selected_items = [
        item
        for item in items
        if isinstance(item, dict)
        and (
            (selected_local_ids and str(item.get("local_id") or "") in selected_local_ids)
            or (not selected_local_ids and bool(item.get("selected")))
        )
    ]
    result: dict[str, Any] = {"inserted": 0, "updated": 0, "deleted": 0, "skipped": 0, "failed": 0, "errors": []}

    def _remove_rows_by_ids(row_ids: set[str]) -> int:
        before = len(state["booksDataEntries"])
        state["booksDataEntries"] = [
            row for row in state["booksDataEntries"] if str(row.get("id") or "") not in row_ids
        ]
        return before - len(state["booksDataEntries"])

    for item in selected_items:
        local_id = str(item.get("local_id") or "")
        category = _books_text(item.get("category") or "new").lower()
        if item.get("saveable") is False or category == "invalid":
            result["skipped"] += 1
            continue

        raw_payload = item.get("row_payload") if isinstance(item.get("row_payload"), dict) else item.get("row")
        payload_row = _normalize_books_row_input(raw_payload if isinstance(raw_payload, dict) else {})
        payload_row["data_source"] = _normalize_books_source_value(payload_row.get("data_source") or request_books_source)
        validated = _validate_books_rows([payload_row])[0]
        key = _build_books_record_key(validated)
        matching_rows = [
            row
            for row in state["booksDataEntries"]
            if _in_scope(row) and _build_books_record_key(row) == key
        ]

        if category == "deleted":
            if not matching_rows:
                result["skipped"] += 1
                continue
            result["deleted"] += _remove_rows_by_ids({str(row.get("id") or "") for row in matching_rows})
            continue

        if not validated.get("_is_valid"):
            result["failed"] += 1
            result["errors"].append({"local_id": local_id, "message": "Row is invalid and cannot be saved."})
            continue

        normalized_payload = _books_normalized_payload(validated, request_books_source)

        if category == "modified" and matching_rows and duplicate_mode == "overwrite":
            target = matching_rows[0]
            target.update({**normalized_payload, "updatedAt": now_iso()})
            if len(matching_rows) > 1:
                result["deleted"] += _remove_rows_by_ids({str(row.get("id") or "") for row in matching_rows[1:]})
            result["updated"] += 1
            continue

        if matching_rows and duplicate_mode == "overwrite":
            result["deleted"] += _remove_rows_by_ids({str(row.get("id") or "") for row in matching_rows})

        state["booksDataEntries"].append(
            create_entity(
                {
                    "clientId": resolved_client_id,
                    "clientYearId": resolved_client_year_id,
                    "entity_id": entity_id,
                    "entity_name": entity_name,
                    "financial_year": financial_year,
                    "assessment_year": assessment_year,
                    **normalized_payload,
                }
            )
        )
        result["inserted"] += 1

    push_audit(
        state,
        actor_id,
        "BOOKS_DATA_COMMIT_SUMMARY",
        "BooksData",
        f"{resolved_client_id or 'NA'}::{resolved_client_year_id or 'NA'}",
        None,
        {"duplicate_mode": duplicate_mode, "selected_count": len(selected_items), **result},
    )
    save_state(db, state)
    db.commit()
    return {"detail": "Books summary committed", "duplicate_mode": duplicate_mode, **result}


@router.post("/data-dock/books/save", status_code=status.HTTP_201_CREATED)
def save_books_draft(
    request: Request,
    payload: dict[str, Any],
    db: Session = Depends(get_db),
) -> dict[str, Any]:
    state = load_state(db)
    draft = find_by_id(state["booksUploadDrafts"], str(payload.get("draft_id") or ""))
    if not draft:
        return _error(status.HTTP_404_NOT_FOUND, "Upload draft not found")

    invalid = [row for row in (draft.get("rows") if isinstance(draft.get("rows"), list) else []) if not row.get("_is_valid")]
    if invalid:
        return JSONResponse(
            status_code=status.HTTP_400_BAD_REQUEST,
            content={"error": "Resolve validation errors before saving", "invalid_rows": len(invalid)},
        )

    scope_client_id = str(payload.get("clientId") or draft.get("clientId") or "")
    scope_client_year_id = str(payload.get("clientYearId") or draft.get("clientYearId") or "")
    scope_financial_year = str(payload.get("financial_year") or "")
    scope_assessment_year = str(payload.get("assessment_year") or "")
    scope_entity_id = str(payload.get("entity_id") or "")
    scope_entity_name = str(payload.get("entity_name") or "")
    request_books_source = _normalize_books_source_value(
        payload.get("data_source") or payload.get("books_source") or "edox_books"
    )
    saved_count = 0
    for row in draft.get("rows") or []:
        normalized_payload = _books_normalized_payload(row, row.get("data_source") or request_books_source)
        state["booksDataEntries"].append(
            create_entity(
                {
                    "clientId": scope_client_id,
                    "clientYearId": scope_client_year_id,
                    "entity_id": scope_entity_id,
                    "entity_name": scope_entity_name,
                    "financial_year": scope_financial_year,
                    "assessment_year": scope_assessment_year,
                    **normalized_payload,
                }
            )
        )
        saved_count += 1
    push_audit(
        state,
        _actor_id(request),
        "BOOKS_DATA_SAVE",
        "BooksData",
        draft.get("id"),
        None,
        {"saved": saved_count, "clientId": scope_client_id, "clientYearId": scope_client_year_id},
    )
    save_state(db, state)
    db.commit()
    return {"saved_count": saved_count, "clientId": scope_client_id, "clientYearId": scope_client_year_id}


@router.get("/data-dock/books/saved")
def list_saved_books(request: Request, db: Session = Depends(get_db)) -> dict[str, Any]:
    state = load_state(db)
    query = request.query_params
    client_id = str(query.get("client_id") or "")
    client_year_id = str(query.get("client_year_id") or "")
    financial_year = str(query.get("financial_year") or "")
    from_date = str(query.get("from_date") or "")
    to_date = str(query.get("to_date") or "")
    party_name = str(query.get("party_name") or "").lower()
    pan = str(query.get("pan") or "").lower()
    invoice_no = str(query.get("invoice_no") or "").lower()
    voucher_type = str(query.get("voucher_type") or "").lower()
    scope = _resolve_client_year_scope(state, client_id, client_year_id, financial_year)
    rows: list[dict[str, Any]] = []
    totals = {
        "taxable_value": 0.0,
        "gst_amount": 0.0,
        "total_invoice_amount": 0.0,
        "tds_payable_amount": 0.0,
        "tds_receivable_amount": 0.0,
    }
    for row in state["booksDataEntries"]:
        if not _matches_books_scope(
            {
                "clientId": row.get("clientId"),
                "clientYearId": row.get("clientYearId"),
                "financial_year": row.get("financial_year"),
            },
            scope,
        ):
            continue
        if from_date and str(row.get("accounting_date") or "") < from_date:
            continue
        if to_date and str(row.get("accounting_date") or "") > to_date:
            continue
        if party_name and party_name not in str(row.get("party_name") or "").lower():
            continue
        if pan and pan not in str(row.get("party_pan") or "").lower():
            continue
        if invoice_no and invoice_no not in str(row.get("invoice_no") or "").lower():
            continue
        if voucher_type and voucher_type not in str(row.get("voucher_type") or "").lower():
            continue
        rows.append(row)
        totals["taxable_value"] += _books_number(row.get("taxable_value"))
        totals["gst_amount"] += _books_number(row.get("gst_amount"))
        totals["total_invoice_amount"] += _books_number(row.get("total_invoice_amount"))
        totals["tds_payable_amount"] += _books_number(row.get("tds_payable_amount"))
        totals["tds_receivable_amount"] += _books_number(row.get("tds_receivable_amount"))
    return {"rows": rows, "totals": totals, "total_rows": len(rows)}


@router.patch("/data-dock/books/saved/{row_id}")
def update_saved_books_row(row_id: str, payload: dict[str, Any], db: Session = Depends(get_db)) -> dict[str, Any]:
    state = load_state(db)
    row = find_by_id(state["booksDataEntries"], row_id)
    if not row:
        return _error(status.HTTP_404_NOT_FOUND, "Books row not found")
    row.update(payload)
    row["updatedAt"] = now_iso()
    save_state(db, state)
    db.commit()
    return row


@router.delete("/data-dock/books/saved/{row_id}")
def delete_saved_books_row(row_id: str, db: Session = Depends(get_db)) -> dict[str, int]:
    state = load_state(db)
    before = len(state["booksDataEntries"])
    state["booksDataEntries"] = [row for row in state["booksDataEntries"] if str(row.get("id") or "") != row_id]
    deleted = before - len(state["booksDataEntries"])
    save_state(db, state)
    db.commit()
    return {"deleted": deleted}


@router.get("/data-dock/books/export/{export_format}")
def export_saved_books(export_format: str, request: Request, db: Session = Depends(get_db)) -> Response:
    state = load_state(db)
    query = request.query_params
    scope = _resolve_client_year_scope(
        state,
        str(query.get("client_id") or ""),
        str(query.get("client_year_id") or ""),
        str(query.get("financial_year") or ""),
    )
    rows = [
        row
        for row in state["booksDataEntries"]
        if _matches_books_scope(
            {
                "clientId": row.get("clientId"),
                "clientYearId": row.get("clientYearId"),
                "financial_year": row.get("financial_year"),
            },
            scope,
        )
    ]
    return _books_export_response(rows, export_format)


@router.get("/data-dock/26as/preview")
def form26as_data_dock_preview(request: Request, db: Session = Depends(get_db)) -> dict[str, Any]:
    state = load_state(db)
    query = request.query_params
    import_batch_id = str(query.get("import_batch_id") or "")
    if import_batch_id:
        try:
            parsed = _form26as_preview_from_document(state, import_batch_id)
        except ValueError as error:
            return _error(status.HTTP_404_NOT_FOUND, str(error))
        return {"import_batch_id": import_batch_id, **parsed}

    client_id = str(query.get("client_id") or "")
    client_year_id = str(query.get("client_year_id") or "")
    entity_id = str(query.get("entity_id") or "")
    financial_year = str(query.get("financial_year") or "")
    pan = str(query.get("pan") or "").strip().upper()
    scope = _resolve_client_year_scope(state, client_id, client_year_id, financial_year)

    matching_batches = sorted(
        [
            batch
            for batch in state["form26ASImportBatch"]
            if _form26as_matches_scope(
                {
                    "client_id": batch.get("client_id"),
                    "client_year_id": batch.get("client_year_id"),
                    "financial_year": batch.get("financial_year"),
                    "entity_id": batch.get("entity_id"),
                    "pan": batch.get("pan"),
                },
                scope,
                entity_id,
                pan,
            )
        ],
        key=lambda row: str(row.get("updatedAt") or row.get("createdAt") or ""),
        reverse=True,
    )
    latest_batch = next(
        (
            batch
            for batch in matching_batches
            if any(str(doc.get("import_batch_id") or "") == str(batch.get("import_batch_id") or "") for doc in state["form26ASDocument"])
        ),
        None,
    )
    if latest_batch:
        import_batch_id = str(latest_batch.get("import_batch_id") or "")
        try:
            parsed = _form26as_preview_from_document(state, import_batch_id)
        except ValueError as error:
            return _error(status.HTTP_404_NOT_FOUND, str(error))
        return {"import_batch_id": import_batch_id, "preview_source": "parsed_batch", **parsed}

    tds_rows = [
        row
        for row in state["form26ASData"]
        if _form26as_matches_scope(row, scope, entity_id, pan)
    ]
    tcs_rows = [
        row
        for row in state["form26ASTCSData"]
        if _form26as_matches_scope(row, scope, entity_id, pan)
    ]
    default_rows = [
        row
        for row in state["form26ASDefaultData"]
        if _form26as_matches_scope(row, scope, entity_id, pan)
    ]
    if not tds_rows and not tcs_rows and not default_rows:
        return _error(status.HTTP_404_NOT_FOUND, "26AS preview not found for selected scope")

    sorted_saved_rows = sorted(
        [*tds_rows, *tcs_rows, *default_rows],
        key=lambda row: str(row.get("updatedAt") or row.get("updated_at") or row.get("createdAt") or row.get("created_at") or ""),
        reverse=True,
    )
    return _saved_26as_preview(tds_rows, tcs_rows, default_rows, sorted_saved_rows[0], financial_year)


@router.get("/data-dock/26as/preview/{import_batch_id}")
def form26as_data_dock_preview_by_batch(import_batch_id: str, db: Session = Depends(get_db)) -> dict[str, Any]:
    state = load_state(db)
    try:
        parsed = _form26as_preview_from_document(state, import_batch_id)
    except ValueError as error:
        return _error(status.HTTP_400_BAD_REQUEST, str(error))
    return {"import_batch_id": import_batch_id, **parsed}


@router.post("/data-dock/26as/save", status_code=status.HTTP_201_CREATED)
def save_form26as_preview(request: Request, payload: dict[str, Any], db: Session = Depends(get_db)) -> dict[str, Any]:
    state = load_state(db)
    import_batch_id = str(payload.get("import_batch_id") or "")
    batch = next(
        (row for row in state["form26ASImportBatch"] if str(row.get("import_batch_id") or "") == import_batch_id),
        None,
    )
    if not batch:
        return _error(status.HTTP_400_BAD_REQUEST, "Import batch not found")

    if "entity_id" in payload:
        batch["entity_id"] = payload.get("entity_id")
    if "entity_name" in payload:
        batch["entity_name"] = payload.get("entity_name")
    if "client_id" in payload:
        batch["client_id"] = payload.get("client_id")
    if "client_year_id" in payload:
        batch["client_year_id"] = payload.get("client_year_id")
    if "financial_year" in payload:
        batch["financial_year"] = _normalize_financial_year(payload.get("financial_year"))
    if "assessment_year" in payload:
        batch["assessment_year"] = _normalize_financial_year(payload.get("assessment_year"))

    try:
        parsed = _form26as_preview_from_document(state, import_batch_id)
    except ValueError as error:
        return _error(status.HTTP_400_BAD_REQUEST, str(error))

    header = _as_dict(parsed.get("header"))
    parsed_financial_year = _normalize_financial_year(header.get("financial_year"))
    parsed_assessment_year = _normalize_financial_year(header.get("assessment_year"))
    if parsed_financial_year:
        batch["financial_year"] = parsed_financial_year
    if parsed_assessment_year:
        batch["assessment_year"] = parsed_assessment_year

    _form26as_persist_parse_tables(state, import_batch_id, parsed)
    existing_keys = _form26as_existing_duplicate_keys(state, batch)
    normalized_rows = _form26as_normalized_rows(parsed)
    duplicates = [row for row in normalized_rows if _form26as_duplicate_key(row, batch) in existing_keys]
    duplicate_action = str(payload.get("duplicate_action") or "")
    if duplicates and not duplicate_action:
        return {
            "duplicate_warning": True,
            "duplicate_count": len(duplicates),
            "options": ["skip", "overwrite_all", "append", "replace", "new_version"],
        }

    def _in_batch_scope(record: dict[str, Any]) -> bool:
        return (
            str(record.get("pan") or "") == str(batch.get("pan") or "")
            and str(record.get("financial_year") or "") == str(batch.get("financial_year") or "")
        )

    if duplicate_action in {"replace", "overwrite_all"}:
        state["form26ASData"] = [row for row in state["form26ASData"] if not _in_batch_scope(row)]
        state["form26ASTCSData"] = [row for row in state["form26ASTCSData"] if not _in_batch_scope(row)]
        state["form26ASDefaultData"] = [row for row in state["form26ASDefaultData"] if not _in_batch_scope(row)]

    skip_set: set[str] = set()
    if duplicate_action == "skip":
        skip_set = {_form26as_duplicate_key(row, batch) for row in duplicates}

    normalized = _as_dict(parsed.get("normalized"))
    timestamp = now_iso()
    for row in normalized.get("tds") if isinstance(normalized.get("tds"), list) else []:
        if _form26as_duplicate_key({**row, "amount": row.get("amount_paid_or_credited"), "tax_value": row.get("tds_deducted"), "booking_date": row.get("booking_date")}, batch) in skip_set:
            continue
        state["form26ASData"].append(
            create_entity(
                {
                    "entity_id": batch.get("entity_id"),
                    "entity_name": batch.get("entity_name"),
                    "client_id": batch.get("client_id"),
                    "client_year_id": batch.get("client_year_id") or "",
                    "pan": batch.get("pan"),
                    "financial_year": batch.get("financial_year"),
                    "assessment_year": batch.get("assessment_year"),
                    "source_type": "ZIP Upload",
                    "source_file_name": batch.get("uploaded_file_name"),
                    "import_batch_id": import_batch_id,
                    "deductor_name": row.get("deductor_name"),
                    "tan": row.get("tan"),
                    "section_code": row.get("section_code"),
                    "transaction_date": row.get("transaction_date"),
                    "booking_status": row.get("booking_status"),
                    "booking_date": row.get("booking_date"),
                    "remarks": row.get("remarks"),
                    "amount_paid_or_credited": row.get("amount_paid_or_credited"),
                    "tds_deducted": row.get("tds_deducted"),
                    "tds_deposited": row.get("tds_deposited"),
                    "raw_row": row.get("raw_row"),
                    "status": "Saved",
                    "created_at": timestamp,
                    "updated_at": timestamp,
                }
            )
        )

    for row in normalized.get("tcs") if isinstance(normalized.get("tcs"), list) else []:
        if _form26as_duplicate_key({**row, "amount": row.get("amount_paid_or_debited"), "tax_value": row.get("tax_collected"), "booking_date": row.get("booking_date")}, batch) in skip_set:
            continue
        state["form26ASTCSData"].append(
            create_entity(
                {
                    "entity_id": batch.get("entity_id"),
                    "entity_name": batch.get("entity_name"),
                    "client_id": batch.get("client_id"),
                    "client_year_id": batch.get("client_year_id") or "",
                    "pan": batch.get("pan"),
                    "financial_year": batch.get("financial_year"),
                    "assessment_year": batch.get("assessment_year"),
                    "source_type": "ZIP Upload",
                    "source_file_name": batch.get("uploaded_file_name"),
                    "import_batch_id": import_batch_id,
                    "collector_name": row.get("collector_name"),
                    "tan": row.get("tan"),
                    "section_code": row.get("section_code"),
                    "transaction_date": row.get("transaction_date"),
                    "booking_status": row.get("booking_status"),
                    "booking_date": row.get("booking_date"),
                    "remarks": row.get("remarks"),
                    "amount_paid_or_debited": row.get("amount_paid_or_debited"),
                    "tax_collected": row.get("tax_collected"),
                    "tcs_deposited": row.get("tcs_deposited"),
                    "raw_row": row.get("raw_row"),
                    "status": "Saved",
                    "created_at": timestamp,
                    "updated_at": timestamp,
                }
            )
        )

    for row in normalized.get("defaults") if isinstance(normalized.get("defaults"), list) else []:
        state["form26ASDefaultData"].append(
            create_entity(
                {
                    "entity_id": batch.get("entity_id"),
                    "entity_name": batch.get("entity_name"),
                    "client_id": batch.get("client_id"),
                    "client_year_id": batch.get("client_year_id") or "",
                    "pan": batch.get("pan"),
                    "financial_year": batch.get("financial_year"),
                    "assessment_year": batch.get("assessment_year"),
                    "source_file_name": batch.get("uploaded_file_name"),
                    "import_batch_id": import_batch_id,
                    "tan": row.get("tan"),
                    **row,
                    "raw_row": row.get("raw_row"),
                    "status": "Saved",
                    "created_at": timestamp,
                    "updated_at": timestamp,
                }
            )
        )

    batch["save_status"] = "Saved"
    batch["error_count"] = 0
    batch["updatedAt"] = now_iso()
    push_audit(
        state,
        _actor_id(request),
        "FORM26AS_RECORDS_SAVED",
        "Form26ASImportBatch",
        import_batch_id,
        None,
        {"duplicate_action": duplicate_action or "none"},
    )
    save_state(db, state)
    db.commit()
    return {"import_batch_id": import_batch_id, "saved": True, "duplicate_count": len(duplicates)}


@router.get("/data-dock/26as/import-batches")
def list_form26as_import_batches(db: Session = Depends(get_db)) -> list[dict[str, Any]]:
    return load_state(db)["form26ASImportBatch"]


@router.get("/data-dock/26as/download/{import_batch_id}/excel")
def download_form26as_excel(import_batch_id: str, db: Session = Depends(get_db)) -> Response:
    state = load_state(db)
    batch = next(
        (row for row in state["form26ASImportBatch"] if str(row.get("import_batch_id") or "") == import_batch_id),
        None,
    )
    if not batch:
        return _error(status.HTTP_404_NOT_FOUND, "Batch not found")
    part_i = [row for row in state["form26ASData"] if str(row.get("import_batch_id") or "") == import_batch_id]
    part_vi = [row for row in state["form26ASTCSData"] if str(row.get("import_batch_id") or "") == import_batch_id]
    response = _form26as_csv_export_response(batch, part_i, part_vi)
    push_audit(
        state,
        "system",
        "FORM26AS_DOWNLOAD_EXCEL",
        "Form26ASImportBatch",
        import_batch_id,
        None,
        {"fileName": response.headers.get("Content-Disposition", "")},
    )
    save_state(db, state)
    db.commit()
    return response
