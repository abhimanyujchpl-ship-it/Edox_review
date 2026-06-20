from __future__ import annotations

import csv
import io
import json
import base64
import re
import zipfile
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
BOOKS_HEADER_ALIASES = {
    "accountingdate": "accounting_date",
    "accounting_date": "accounting_date",
    "vchtype": "voucher_type",
    "vouchertype": "voucher_type",
    "voucher_type": "voucher_type",
    "vchno": "voucher_no",
    "voucherno": "voucher_no",
    "voucher_no": "voucher_no",
    "invoicedate": "invoice_date",
    "invoice_date": "invoice_date",
    "invoiceno": "invoice_no",
    "invoice_no": "invoice_no",
    "partyname": "party_name",
    "party_name": "party_name",
    "partypan": "party_pan",
    "party_pan": "party_pan",
    "partytan": "party_tan",
    "party_tan": "party_tan",
    "partyacsclassification": "party_accounts_classification",
    "partyaccountsclassification": "party_accounts_classification",
    "party_accounts_classification": "party_accounts_classification",
    "partyheadclassification": "party_head_classification",
    "party_head_classification": "party_head_classification",
    "booksledgername": "books_ledger_name",
    "books_ledger_name": "books_ledger_name",
    "expenseacsclassification": "expense_accounts_classification",
    "expenseaccountsclassification": "expense_accounts_classification",
    "expense_accounts_classification": "expense_accounts_classification",
    "expenseheadclassification": "expense_head_classification",
    "expense_head_classification": "expense_head_classification",
    "taxablevalue": "taxable_value",
    "taxable_value": "taxable_value",
    "gstamount": "gst_amount",
    "gst_amount": "gst_amount",
    "other": "other",
    "totalinvoiceamount": "total_invoice_amount",
    "total_invoice_amount": "total_invoice_amount",
    "tdspayableamount": "tds_payable_amount",
    "tds_payable_amount": "tds_payable_amount",
    "tdsreceivableamount": "tds_receivable_amount",
    "tds_receivable_amount": "tds_receivable_amount",
    "narration": "narration",
    "datasource": "data_source",
    "data_source": "data_source",
    "bookssource": "data_source",
    "books_source": "data_source",
    "source": "data_source",
}
BOOKS_NUMERIC_FIELDS = {
    "taxable_value",
    "gst_amount",
    "other",
    "total_invoice_amount",
    "tds_payable_amount",
    "tds_receivable_amount",
}
TAXBRIDGE_ACTIONS = {"connect", "auto_connect", "split_connect", "review", "ignore", "bulk_connect"}
TAXBRIDGE_CONNECT_ACTIONS = {"connect", "auto_connect", "split_connect", "bulk_connect"}
FORM26AS_PORTAL_STATUSES = {
    "Not Started",
    "Login Required",
    "OTP Required",
    "CAPTCHA Required",
    "Downloading",
    "Parsing",
    "Preview Ready",
    "Saved",
    "Failed",
    "Retry Required",
    "Manual Upload Required",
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


def _decode_bytes(content: bytes) -> str:
    for encoding in ("utf-8-sig", "utf-8", "cp1252", "latin-1"):
        try:
            return content.decode(encoding)
        except UnicodeDecodeError:
            continue
    return content.decode("utf-8", errors="replace")


def _read_tabular_rows(content: bytes, filename: str = "", content_type: str = "") -> list[dict[str, Any]]:
    lower_name = filename.lower()
    lower_type = content_type.lower()
    if lower_name.endswith((".xlsx", ".xls")) or "spreadsheet" in lower_type or "excel" in lower_type:
        from openpyxl import load_workbook

        workbook = load_workbook(io.BytesIO(content), read_only=True, data_only=True)
        worksheet = workbook[workbook.sheetnames[0]]
        matrix = list(worksheet.iter_rows(values_only=True))
        if not matrix:
            return []
        headers = ["" if value is None else str(value) for value in matrix[0]]
        rows: list[dict[str, Any]] = []
        for values in matrix[1:]:
            if not any(_books_text(value) for value in values):
                continue
            rows.append({header: values[index] if index < len(values) and values[index] is not None else "" for index, header in enumerate(headers)})
        return rows

    text = _decode_bytes(content)
    lines = [line for line in text.splitlines() if line.strip()]
    if not lines:
        return []
    sample = "\n".join(lines[:5])
    try:
        dialect = csv.Sniffer().sniff(sample, delimiters=",\t|^")
    except csv.Error:
        dialect = csv.excel
    reader = csv.reader(lines, dialect)
    parsed = list(reader)
    if not parsed:
        return []
    headers = parsed[0]
    return [
        {str(header): values[index] if index < len(values) else "" for index, header in enumerate(headers)}
        for values in parsed[1:]
        if any(_books_text(value) for value in values)
    ]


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


def _books_header_token(value: Any) -> str:
    return re.sub(r"[^a-z0-9_]+", "", _books_text(value).lower().replace("&", "and"))


def _normalize_books_row_input(row: dict[str, Any]) -> dict[str, Any]:
    normalized: dict[str, Any] = {field: "" for field in BOOKS_MUTABLE_FIELDS}
    for key, value in row.items():
        token = _books_header_token(key)
        field = BOOKS_HEADER_ALIASES.get(token) or (token if token in BOOKS_MUTABLE_FIELDS else "")
        if field:
            normalized[field] = value
    return normalized


def _parse_books_upload_rows(file: UploadFile, fallback_source: str) -> list[dict[str, Any]]:
    content = file.file.read()
    raw_rows = _read_tabular_rows(content, file.filename or "", file.content_type or "")
    normalized_source = _normalize_books_source_value(fallback_source or "edox_books")
    rows = []
    for raw in raw_rows:
        normalized = _normalize_books_row_input(raw)
        normalized["data_source"] = normalized.get("data_source") or normalized_source
        rows.append(normalized)
    return rows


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


def _form26as_header_token(value: Any) -> str:
    return re.sub(r"[^a-z0-9]+", "", _books_text(value).lower())


def _form26as_pick(row: dict[str, Any], headers: tuple[str, ...], index: int, cells: list[str]) -> str:
    header_lookup = {_form26as_header_token(key): value for key, value in row.items()}
    for header in headers:
        value = header_lookup.get(_form26as_header_token(header))
        if value not in (None, ""):
            return _books_text(value)
    return _books_text(cells[index]) if index < len(cells) else ""


def _strip_html_text(raw_text: str) -> str:
    text = re.sub(r"(?is)<script.*?</script>|<style.*?</style>", "\n", raw_text or "")
    text = re.sub(r"(?i)<br\s*/?>|</tr>|</p>|</div>", "\n", text)
    text = re.sub(r"(?s)<[^>]+>", " ", text)
    return re.sub(r"[ \t]+", " ", text)


def _form26as_parse_rows_from_text(raw_text: str) -> tuple[list[dict[str, Any]], list[dict[str, Any]], list[dict[str, Any]]]:
    text = _strip_html_text(raw_text)
    lines = [line.strip() for line in text.splitlines() if line.strip()]
    if not lines:
        return [], [], []
    delimiter = "|"
    for candidate in ("|", ",", "\t", "^"):
        if any(candidate in line for line in lines[:10]):
            delimiter = candidate
            break

    reader = csv.reader(lines, delimiter=delimiter)
    matrix = [[_books_text(cell) for cell in row] for row in reader if any(_books_text(cell) for cell in row)]
    if not matrix:
        return [], [], []
    first_tokens = {_form26as_header_token(cell) for cell in matrix[0]}
    has_header = bool(first_tokens & {"tan", "deductor", "deductorname", "nameofdeductor", "collector", "collectorname", "section", "sectioncode"})
    headers = matrix[0] if has_header else []
    rows = matrix[1:] if has_header else matrix
    header_keys = headers or [f"col{index}" for index in range(max((len(row) for row in rows), default=0))]

    tds_rows: list[dict[str, Any]] = []
    tcs_rows: list[dict[str, Any]] = []
    default_rows: list[dict[str, Any]] = []
    today = datetime.utcnow().date().isoformat()
    for row_index, cells in enumerate(rows):
        data = {header_keys[index] if index < len(header_keys) else f"col{index}": cells[index] for index in range(len(cells))}
        raw_row = delimiter.join(cells)
        section = _form26as_pick(data, ("section", "section_code", "sectioncode", "section no"), 2, cells).upper() or "194C"
        tan = _form26as_pick(data, ("tan", "tan_of_deductor", "deductor_tan", "tan of deductor", "tan_of_collector", "collector_tan"), 0, cells).upper()
        name = _form26as_pick(data, ("deductor", "deductor_name", "deductorname", "name_of_deductor", "collector", "collector_name", "name_of_collector"), 1, cells) or f"Deductor {row_index + 1}"
        transaction_date = _date_key(_form26as_pick(data, ("transaction_date", "transactiondate", "date", "date of payment"), 3, cells)) or today
        booking_date = _date_key(_form26as_pick(data, ("booking_date", "bookingdate", "date of booking"), 4, cells)) or transaction_date
        remarks = _form26as_pick(data, ("remarks", "status", "booking_status"), 9, cells)
        is_tcs = any(token in first_tokens for token in {"collector", "collectorname", "nameofcollector", "taxcollected", "tcsdeposited", "amountpaidorcrediteddebited"}) or section.startswith("206")
        is_default = "default" in " ".join(first_tokens) or any("default" in cell.lower() for cell in cells[:3])
        if is_default:
            default_rows.append(
                {
                    "financial_year": "",
                    "tan": tan,
                    "short_payment": _num(_form26as_pick(data, ("short_payment", "short payment"), 2, cells)),
                    "short_deduction_or_collection": _num(_form26as_pick(data, ("short_deduction_or_collection", "short deduction", "short collection"), 3, cells)),
                    "interest_payment_default": _num(_form26as_pick(data, ("interest_payment_default", "interest payment default"), 4, cells)),
                    "interest_deduction_collection_default": _num(_form26as_pick(data, ("interest_deduction_collection_default", "interest deduction collection default"), 5, cells)),
                    "late_filing_fee_234e": _num(_form26as_pick(data, ("late_filing_fee_234e", "late filing fee"), 6, cells)),
                    "interest_220_2": _num(_form26as_pick(data, ("interest_220_2", "interest 220"), 7, cells)),
                    "total_default": _num(_form26as_pick(data, ("total_default", "total default"), 8, cells)),
                    "raw_row": raw_row,
                }
            )
        elif is_tcs:
            tcs_rows.append(
                {
                    "collector_name": name,
                    "tan": tan,
                    "section_code": section,
                    "transaction_date": transaction_date,
                    "booking_status": remarks,
                    "booking_date": booking_date,
                    "remarks": remarks,
                    "amount_paid_or_debited": _num(_form26as_pick(data, ("amount_paid_or_debited", "amount_paid_debited", "amount", "amount paid/debited"), 5, cells)),
                    "tax_collected": _num(_form26as_pick(data, ("tax_collected", "tax collected", "tcs", "tax"), 6, cells)),
                    "tcs_deposited": _num(_form26as_pick(data, ("tcs_deposited", "deposited", "tax deposited"), 7, cells)),
                    "raw_row": raw_row,
                }
            )
        else:
            tds_rows.append(
                {
                    "deductor_name": name,
                    "tan": tan,
                    "section_code": section,
                    "transaction_date": transaction_date,
                    "booking_status": remarks,
                    "booking_date": booking_date,
                    "remarks": remarks,
                    "amount_paid_or_credited": _num(_form26as_pick(data, ("amount_paid_or_credited", "amount_paid_credited", "amount", "amount paid/credited"), 5, cells)),
                    "tds_deducted": _num(_form26as_pick(data, ("tds_deducted", "tax_deducted", "tds", "tax"), 6, cells)),
                    "tds_deposited": _num(_form26as_pick(data, ("tds_deposited", "deposited", "tax deposited"), 7, cells)),
                    "raw_row": raw_row,
                }
            )
    return tds_rows, tcs_rows, default_rows


def _form26as_part(part_name: str, title: str, columns: list[str], rows: list[dict[str, Any]], order_no: int) -> dict[str, Any]:
    return {
        "part_name": part_name,
        "part_title": title,
        "status": "HAS_DATA" if rows else "NO_TRANSACTIONS",
        "order_no": order_no,
        "tables": [
            {
                "table_name": "Parsed Transactions",
                "columns": columns,
                "rows": rows,
            }
        ] if rows else [],
    }


def _parse_form26as_text(raw_text: str, payload: dict[str, Any]) -> dict[str, Any]:
    tds_rows, tcs_rows, default_rows = _form26as_parse_rows_from_text(raw_text)
    pan = _profile_pan(payload.get("pan")) or (re.search(r"\b[A-Z]{5}[0-9]{4}[A-Z]\b", raw_text.upper()).group(0) if re.search(r"\b[A-Z]{5}[0-9]{4}[A-Z]\b", raw_text.upper()) else "")
    financial_year = _normalize_financial_year(payload.get("financial_year") or payload.get("financialYear"))
    if not financial_year:
        fy_match = re.search(r"(20\d{2})[-/](\d{2,4})", raw_text)
        financial_year = _normalize_financial_year(fy_match.group(0) if fy_match else "")
    assessment_year = _normalize_financial_year(payload.get("assessment_year") or payload.get("assessmentYear")) or _assessment_year_from_fy(financial_year)
    header = {
        "pan": pan,
        "financial_year": financial_year,
        "assessment_year": assessment_year,
        "name_of_assessee": _books_text(payload.get("entity_name") or payload.get("entityName")),
        "file_creation_date": "",
        "address": "",
    }
    parts = [
        _form26as_part(
            "PART-I",
            "TDS Details",
            ["deductor_name", "tan", "section_code", "transaction_date", "booking_status", "booking_date", "remarks", "amount_paid_or_credited", "tds_deducted", "tds_deposited"],
            tds_rows,
            1,
        ),
        _form26as_part(
            "PART-VI",
            "TCS Details",
            ["collector_name", "tan", "section_code", "transaction_date", "booking_status", "booking_date", "remarks", "amount_paid_or_debited", "tax_collected", "tcs_deposited"],
            tcs_rows,
            2,
        ),
        _form26as_part(
            "PART-X",
            "Defaults",
            ["financial_year", "tan", "short_payment", "short_deduction_or_collection", "interest_payment_default", "interest_deduction_collection_default", "late_filing_fee_234e", "interest_220_2", "total_default"],
            default_rows,
            3,
        ),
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
    return {"header": header, "parts": parts, "summary": summary, "normalized": {"tds": tds_rows, "tcs": tcs_rows, "defaults": default_rows}}


def _pick_zip_candidates(zip_file: zipfile.ZipFile) -> list[str]:
    candidates = []
    for info in zip_file.infolist():
        if info.is_dir():
            continue
        name = info.filename
        if name.lower().endswith((".txt", ".html", ".htm", ".csv")):
            candidates.append(name)
    return candidates


def _upload_form26as_zip(state: dict[str, list[Any]], file: UploadFile, payload: dict[str, Any], actor_id: str) -> dict[str, Any]:
    if not file.filename or not file.filename.lower().endswith(".zip"):
        raise ValueError("Only .zip files are supported")
    content = file.file.read()
    import_batch_id = _books_text(payload.get("import_batch_id") or f"BATCH-{re.sub(r'[^0-9]', '', now_iso())[:17]}")
    try:
        zip_file = zipfile.ZipFile(io.BytesIO(content))
    except zipfile.BadZipFile as error:
        raise ValueError("Invalid or corrupted ZIP file") from error
    with zip_file:
        encrypted = any(info.flag_bits & 0x1 for info in zip_file.infolist())
        password = _books_text(payload.get("password"))
        if encrypted and not password:
            batch = create_entity(
                {
                    "import_batch_id": import_batch_id,
                    "upload_status": "Uploaded",
                    "parse_status": "Password Required",
                    "save_status": "Pending",
                    "uploaded_file_name": file.filename,
                    "created_by": actor_id,
                }
            )
            state["form26ASImportBatch"] = [row for row in state["form26ASImportBatch"] if _books_text(row.get("import_batch_id")) != import_batch_id]
            state["form26ASImportBatch"].append(batch)
            push_audit(state, actor_id, "FORM26AS_PASSWORD_REQUESTED", "Form26ASImportBatch", import_batch_id, None, {"uploaded_file_name": file.filename})
            return {"import_batch_id": import_batch_id, "password_required": True, "message": "ZIP is password-protected. Enter password and retry."}

        candidates = _pick_zip_candidates(zip_file)
        if not candidates:
            raise ValueError("No text/html/pdf file found inside ZIP")
        selected = _books_text(payload.get("selected_file")) or next((name for name in candidates if name.lower().endswith(".txt")), candidates[0])
        if selected not in candidates:
            raise ValueError("Selected file not found inside ZIP")
        if not payload.get("selected_file") and len(candidates) > 1 and not any(name.lower().endswith(".txt") for name in candidates):
            return {"import_batch_id": import_batch_id, "file_selection_required": True, "candidates": candidates}
        try:
            raw_bytes = zip_file.read(selected, pwd=password.encode("utf-8") if password else None)
        except RuntimeError as error:
            if encrypted:
                raise ValueError("Wrong password for encrypted ZIP") from error
            raise ValueError("Invalid or corrupted ZIP file") from error
    raw_text = _decode_bytes(raw_bytes)
    parsed = _parse_form26as_text(raw_text, payload)
    total_records = sum(row.get("record_count", 0) for row in parsed["summary"])
    if total_records <= 0:
        raise ValueError("Empty 26AS or parsing failed")
    financial_year = _normalize_financial_year(parsed["header"].get("financial_year") or payload.get("financial_year"))
    assessment_year = _normalize_financial_year(parsed["header"].get("assessment_year") or payload.get("assessment_year")) or _assessment_year_from_fy(financial_year)
    batch = create_entity(
        {
            "import_batch_id": import_batch_id,
            "entity_id": payload.get("entity_id") or "",
            "entity_name": payload.get("entity_name") or parsed["header"].get("name_of_assessee") or "",
            "client_id": payload.get("client_id") or "",
            "client_year_id": payload.get("client_year_id") or "",
            "pan": payload.get("pan") or parsed["header"].get("pan") or "",
            "financial_year": financial_year,
            "assessment_year": assessment_year,
            "uploaded_file_name": file.filename,
            "extracted_file_name": selected,
            "upload_status": "Uploaded",
            "parse_status": "Parsed",
            "save_status": "Pending",
            "total_records": total_records,
            "tds_records": len(parsed["normalized"]["tds"]),
            "tcs_records": len(parsed["normalized"]["tcs"]),
            "default_records": len(parsed["normalized"]["defaults"]),
            "error_count": 0,
            "created_by": actor_id,
        }
    )
    state["form26ASImportBatch"] = [row for row in state["form26ASImportBatch"] if _books_text(row.get("import_batch_id")) != import_batch_id]
    state["form26ASImportBatch"].append(batch)
    state["form26ASDocument"] = [row for row in state["form26ASDocument"] if _books_text(row.get("import_batch_id")) != import_batch_id]
    state["form26ASDocument"].append(
        create_entity(
            {
                "import_batch_id": import_batch_id,
                "source_file_name": file.filename,
                "extracted_file_name": selected,
                "raw_text": raw_text,
                "parsed_json": parsed,
            }
        )
    )
    push_audit(state, actor_id, "FORM26AS_FILE_PARSED", "Form26ASImportBatch", import_batch_id, None, {"records": total_records})
    return {
        "import_batch_id": import_batch_id,
        "header": parsed["header"],
        "candidates": candidates,
        "selected_file": selected,
        "parts": parsed["parts"],
        "summary": parsed["summary"],
        "preview_rows": [*parsed["normalized"]["tds"], *parsed["normalized"]["tcs"], *parsed["normalized"]["defaults"]],
    }


def _traces_clean(value: Any) -> str:
    return _books_text(value)


def _traces_date(value: Any) -> str:
    raw = re.sub(r"[^\d]", "", _traces_clean(value))
    if re.match(r"^\d{8}$", raw):
        return f"{raw[4:8]}-{raw[2:4]}-{raw[0:2]}"
    return _traces_clean(value)


def _parse_traces_text(raw_text: str) -> dict[str, Any]:
    lines = [line for line in (raw_text or "").splitlines() if _books_text(line)]
    parsed: dict[str, Any] = {"fileHeader": None, "batches": [], "unlinkedDeductees": []}
    current_batch: dict[str, Any] | None = None
    current_challan: dict[str, Any] | None = None
    for line_no, line in enumerate(lines, start=1):
        cells = [_traces_clean(cell) for cell in line.split("^")]
        record_type = _traces_clean(cells[0] if cells else "").upper()
        if record_type == "FH":
            parsed["fileHeader"] = {
                "lineNo": line_no,
                "fileVersion": cells[1] if len(cells) > 1 else "",
                "fileCreationDate": _traces_date(cells[2] if len(cells) > 2 else ""),
                "raw": cells,
            }
            continue
        if record_type == "BH":
            current_batch = {
                "lineNo": line_no,
                "tan": cells[1] if len(cells) > 1 else "",
                "name": cells[2] if len(cells) > 2 else "",
                "address": cells[3] if len(cells) > 3 else "",
                "challans": [],
            }
            parsed["batches"].append(current_batch)
            current_challan = None
            continue
        if record_type == "CD":
            challan = {
                "lineNo": line_no,
                "challanNumber": cells[1] if len(cells) > 1 else "",
                "bsrCode": cells[2] if len(cells) > 2 else "",
                "challanDate": _traces_date(cells[3] if len(cells) > 3 else ""),
                "totalAmount": _num(cells[4] if len(cells) > 4 else 0),
                "totalTds": _num(cells[5] if len(cells) > 5 else 0),
                "deductees": [],
            }
            if not current_batch:
                current_batch = {"lineNo": line_no, "tan": "", "name": "", "address": "", "challans": []}
                parsed["batches"].append(current_batch)
            current_batch["challans"].append(challan)
            current_challan = challan
            continue
        if record_type == "DD":
            deductee = {
                "lineNo": line_no,
                "serialNo": cells[1] if len(cells) > 1 else "",
                "name": cells[2] if len(cells) > 2 else "",
                "pan": cells[3] if len(cells) > 3 else "",
                "sectionCode": cells[4] if len(cells) > 4 else "",
                "transactionDate": _traces_date(cells[5] if len(cells) > 5 else ""),
                "amountPaid": _num(cells[6] if len(cells) > 6 else 0),
                "tdsDeducted": _num(cells[7] if len(cells) > 7 else 0),
                "tdsDeposited": _num(cells[8] if len(cells) > 8 else 0),
            }
            if current_challan:
                current_challan["deductees"].append(deductee)
            else:
                parsed["unlinkedDeductees"].append(deductee)
    export_rows: list[dict[str, Any]] = []
    for batch in parsed["batches"]:
        for challan in batch.get("challans", []):
            if not challan.get("deductees"):
                export_rows.append(
                    {
                        "batch_tan": batch.get("tan"),
                        "batch_name": batch.get("name"),
                        "challan_number": challan.get("challanNumber"),
                        "challan_bsr_code": challan.get("bsrCode"),
                        "challan_date": challan.get("challanDate"),
                        "challan_total_amount": challan.get("totalAmount"),
                        "challan_total_tds": challan.get("totalTds"),
                        "deductee_name": "",
                        "deductee_pan": "",
                        "section_code": "",
                        "transaction_date": "",
                        "amount_paid": 0,
                        "tds_deducted": 0,
                        "tds_deposited": 0,
                    }
                )
                continue
            for deductee in challan.get("deductees", []):
                export_rows.append(
                    {
                        "batch_tan": batch.get("tan"),
                        "batch_name": batch.get("name"),
                        "challan_number": challan.get("challanNumber"),
                        "challan_bsr_code": challan.get("bsrCode"),
                        "challan_date": challan.get("challanDate"),
                        "challan_total_amount": challan.get("totalAmount"),
                        "challan_total_tds": challan.get("totalTds"),
                        "deductee_name": deductee.get("name"),
                        "deductee_pan": deductee.get("pan"),
                        "section_code": deductee.get("sectionCode"),
                        "transaction_date": deductee.get("transactionDate"),
                        "amount_paid": deductee.get("amountPaid"),
                        "tds_deducted": deductee.get("tdsDeducted"),
                        "tds_deposited": deductee.get("tdsDeposited"),
                    }
                )
    challan_count = sum(len(batch.get("challans", [])) for batch in parsed["batches"])
    deductee_count = sum(len(challan.get("deductees", [])) for batch in parsed["batches"] for challan in batch.get("challans", []))
    total_tax = sum(_num(challan.get("totalTds")) for batch in parsed["batches"] for challan in batch.get("challans", []))
    return {
        **parsed,
        "summary": {
            "challanCount": challan_count,
            "deducteeCount": deductee_count,
            "totalTax": total_tax,
            "unlinkedDeductees": len(parsed["unlinkedDeductees"]),
        },
        "exportRows": export_rows,
    }


def _traces_export_response(parsed: dict[str, Any], filename: str) -> Response:
    columns = [
        "batch_tan",
        "batch_name",
        "challan_number",
        "challan_bsr_code",
        "challan_date",
        "challan_total_amount",
        "challan_total_tds",
        "deductee_name",
        "deductee_pan",
        "section_code",
        "transaction_date",
        "amount_paid",
        "tds_deducted",
        "tds_deposited",
    ]
    rows = parsed.get("exportRows") if isinstance(parsed.get("exportRows"), list) else []
    csv_body = "\n".join(
        [
            ",".join(columns),
            *[",".join(_csv_cell(row.get(column)) for column in columns) for row in rows],
        ]
    )
    base_name = re.sub(r"\.[^.]+$", "", filename or "traces") or "traces"
    return Response(
        content=csv_body.encode("utf-8"),
        media_type="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
        headers={"Content-Disposition": f'attachment; filename="{base_name}.xlsx"'},
    )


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


def _date_key(value: Any) -> str:
    text_value = _books_text(value)
    if not text_value or text_value == "-":
        return ""
    if re.match(r"^\d{4}-\d{2}-\d{2}$", text_value):
        return text_value
    match = re.match(r"^(\d{1,2})[-/](\d{1,2}|[A-Za-z]{3,9})[-/](\d{2,4})$", text_value, re.IGNORECASE)
    if match:
        months = {
            "jan": "01",
            "january": "01",
            "feb": "02",
            "february": "02",
            "mar": "03",
            "march": "03",
            "apr": "04",
            "april": "04",
            "may": "05",
            "jun": "06",
            "june": "06",
            "jul": "07",
            "july": "07",
            "aug": "08",
            "august": "08",
            "sep": "09",
            "sept": "09",
            "september": "09",
            "oct": "10",
            "october": "10",
            "nov": "11",
            "november": "11",
            "dec": "12",
            "december": "12",
        }
        month_token = match.group(2).lower()
        month = months.get(month_token) or (month_token.zfill(2) if month_token.isdigit() else "")
        if not month:
            return ""
        year = f"20{match.group(3)}" if len(match.group(3)) == 2 else match.group(3)
        return f"{year}-{month}-{match.group(1).zfill(2)}"
    try:
        parsed = datetime.fromisoformat(text_value.replace("Z", "+00:00"))
    except ValueError:
        return ""
    return parsed.date().isoformat()


def _date_key_sort(value: Any) -> str:
    return _date_key(value) or _books_text(value)


def _reconhub_scope(input_data: Any) -> dict[str, str]:
    get_value = input_data.get
    return {
        "entityId": _books_text(
            get_value("entity_id") or get_value("entityId") or get_value("client_id") or get_value("clientId")
        ),
        "clientYearId": _books_text(get_value("client_year_id") or get_value("clientYearId")),
        "financialYear": _normalize_financial_year(get_value("financial_year") or get_value("financialYear")),
    }


def _matches_reconhub_scope(row: dict[str, Any], scope: dict[str, str]) -> bool:
    if scope.get("entityId") and _books_text(row.get("entity_id") or row.get("entityId")) != scope["entityId"]:
        return False
    if scope.get("clientYearId") and _books_text(row.get("client_year_id") or row.get("clientYearId")) != scope["clientYearId"]:
        return False
    if scope.get("financialYear") and _normalize_financial_year(row.get("financial_year") or row.get("financialYear")) != scope["financialYear"]:
        return False
    return True


def _latest_reconhub_snapshot(state: dict[str, list[Any]], scope: dict[str, str]) -> dict[str, Any] | None:
    rows = [row for row in state["reconHubSavedSnapshots"] if _matches_reconhub_scope(row, scope)]
    rows.sort(key=lambda row: _books_text(row.get("saved_at") or row.get("updatedAt") or row.get("createdAt")), reverse=True)
    return rows[0] if rows else None


def _reconciliation_runs(
    state: dict[str, list[Any]],
    client_id: str = "",
    client_year_id: str = "",
) -> list[dict[str, Any]]:
    rows = list(state["reconciliationRuns"])
    if client_id:
        rows = [
            row
            for row in rows
            if _books_text(row.get("clientId") or row.get("client_id")) == _books_text(client_id)
        ]
    if client_year_id:
        rows = [
            row
            for row in rows
            if _books_text(row.get("clientYearId") or row.get("client_year_id")) == _books_text(client_year_id)
        ]
    rows.sort(key=lambda row: _books_text(row.get("startedAt") or row.get("createdAt") or row.get("updatedAt")), reverse=True)
    return rows


def _run_rows(state: dict[str, list[Any]], run_id: str) -> tuple[dict[str, Any] | None, list[dict[str, Any]], list[dict[str, Any]]]:
    run = find_by_id(state["reconciliationRuns"], run_id)
    matches = [row for row in state["matchResults"] if _books_text(row.get("runId")) == _books_text(run_id)]
    mismatches = [row for row in state["mismatches"] if _books_text(row.get("runId")) == _books_text(run_id)]
    return run, matches, mismatches


def _impact_summary(state: dict[str, list[Any]], run_id: str) -> dict[str, Any]:
    return next(
        (
            row
            for row in state["reconciliationImpactSummaries"]
            if _books_text(row.get("runId") or row.get("reconciliationRunId")) == _books_text(run_id)
        ),
        {},
    )


def _reconciliation_tax_totals(matches: list[dict[str, Any]], mismatches: list[dict[str, Any]], impact: dict[str, Any]) -> dict[str, float]:
    impact_26as = _num(impact.get("total26AS") or impact.get("total26as") or impact.get("total26ASTDS"))
    impact_books = _num(impact.get("totalBooks") or impact.get("totalBooksTDS"))
    if impact_26as or impact_books:
        return {"total26AS": round(impact_26as, 2), "totalBooks": round(impact_books, 2)}
    total_26as = sum(
        _first_amount(row, ("row26Tds", "row26ASTds", "tdsDelta", "tdsAmount", "tds_amount")) for row in [*matches, *mismatches]
    )
    total_books = sum(_first_amount(row, ("rowBooksTds", "booksTds", "booksAmount", "tdsAmount", "tds_amount")) for row in matches)
    return {"total26AS": round(total_26as, 2), "totalBooks": round(total_books, 2)}


def _gap_type(row: dict[str, Any]) -> str:
    return _books_text(row.get("type") or row.get("gapType"))


def _gap_financial_impact(row: dict[str, Any]) -> float:
    return _first_amount(row, ("financialImpact", "tdsImpact", "tdsDelta", "row26Tds", "amount"))


def _risk_level_from_score(score: float) -> str:
    if score >= 70:
        return "High"
    if score >= 30:
        return "Medium"
    return "Low"


def _reconciliation_metrics(state: dict[str, list[Any]], run_id: str) -> dict[str, Any] | None:
    run, matches, mismatches = _run_rows(state, run_id)
    if not run:
        return None
    impact = _impact_summary(state, run_id)
    matched_count = len(
        [
            row
            for row in matches
            if _books_text(row.get("status") or "Matched").lower() in {"matched", "confirmed", "auto matched"}
        ]
    )
    partial_count = len(
        [
            row
            for row in matches
            if "partial" in _books_text(row.get("matchType") or row.get("matchingType") or row.get("status")).lower()
        ]
    )
    needs_review_count = len(
        [
            row
            for row in [*matches, *mismatches]
            if _books_text(row.get("workflowStatus") or row.get("status")).lower() in {"needs review", "in review", "review required"}
        ]
    )
    missing_books_count = len([row for row in mismatches if "book" in _gap_type(row).lower()])
    missing_26as_count = len(
        [
            row
            for row in mismatches
            if "26" in _gap_type(row).lower() or "form" in _gap_type(row).lower() or "as" in _gap_type(row).lower()
        ]
    )
    duplicate_count = len([row for row in mismatches if "duplicate" in _gap_type(row).lower()])
    grouped_match_count = len([row for row in matches if "group" in _books_text(row.get("matchType") or row.get("matchingType")).lower()])
    total_mismatch_value = round(sum(_gap_financial_impact(row) for row in mismatches), 2)
    total_26_rows = int(_num(run.get("total26Rows") or run.get("total26ASRows") or run.get("total_26as_rows") or 0)) or len(matches) + missing_books_count
    total_books_rows = int(_num(run.get("totalBooksRows") or run.get("total_books_rows") or 0)) or len(matches) + missing_26as_count
    denominator = max(total_26_rows, total_books_rows, len(matches) + len(mismatches), 1)
    match_percentage = _num(run.get("matchPercentage") or run.get("match_percentage"))
    if not match_percentage:
        match_percentage = round((matched_count / denominator) * 100, 2)
    tax_totals = _reconciliation_tax_totals(matches, mismatches, impact)
    risk_score = _num(impact.get("clientRiskScore") or run.get("riskScore") or run.get("risk_score"))
    if not risk_score and mismatches:
        high_count = len([row for row in mismatches if _books_text(row.get("riskLevel")).lower() == "high"])
        risk_score = min(100, high_count * 20 + len(mismatches) * 5)
    return {
        "run": run,
        "total26Rows": total_26_rows,
        "totalBooksRows": total_books_rows,
        "matchedCount": matched_count,
        "partialCount": partial_count,
        "needsReviewCount": needs_review_count,
        "missingBooksCount": missing_books_count,
        "missing26ASCount": missing_26as_count,
        "duplicateCount": duplicate_count,
        "groupedMatchCount": grouped_match_count,
        "totalMismatchValue": total_mismatch_value,
        "total26ASTDS": tax_totals["total26AS"],
        "totalBooksTDS": tax_totals["totalBooks"],
        "matchPercentage": match_percentage,
        "reconciliationImpact": impact,
        "riskScore": risk_score,
        "riskLevel": impact.get("riskLevel") or run.get("riskLevel") or _risk_level_from_score(risk_score),
    }


def _zero_reconciliation_dashboard() -> dict[str, Any]:
    return {
        "total26Rows": 0,
        "totalBooksRows": 0,
        "matchedCount": 0,
        "partialCount": 0,
        "needsReviewCount": 0,
        "missingBooksCount": 0,
        "missing26ASCount": 0,
        "duplicateCount": 0,
        "groupedMatchCount": 0,
        "totalMismatchValue": 0,
        "total26ASTDS": 0,
        "totalBooksTDS": 0,
        "claimableTDS": 0,
        "blockedTDS": 0,
        "matchPercentage": 0,
        "riskScore": 0,
        "riskLevel": "Low",
    }


def _taxbridge_find_client(state: dict[str, list[Any]], *values: Any) -> dict[str, Any] | None:
    candidates = {_books_text(value) for value in values if _books_text(value)}
    pan_candidates = {_profile_pan(value) for value in values if _profile_pan(value)}
    if not candidates and not pan_candidates:
        return None
    return next(
        (
            row
            for row in state["clients"]
            if _books_text(row.get("id")) in candidates
            or _books_text(row.get("externalEntityId") or row.get("external_entity_id")) in candidates
            or _profile_pan(row.get("pan") or row.get("entity_pan")) in pan_candidates
        ),
        None,
    )


def _taxbridge_scope(state: dict[str, list[Any]], input_data: Any) -> dict[str, str]:
    get_value = input_data.get
    selected_year = next(
        (
            row
            for row in state["clientYears"]
            if _books_text(row.get("id")) == _books_text(get_value("client_year_id") or get_value("clientYearId"))
        ),
        None,
    )
    requested_entity_id = _books_text(
        get_value("entity_id")
        or get_value("entityId")
        or get_value("client_id")
        or get_value("clientId")
        or (selected_year or {}).get("clientId")
        or (selected_year or {}).get("client_id")
    )
    selected_client = _taxbridge_find_client(
        state,
        requested_entity_id,
        get_value("pan") or get_value("entity_pan") or get_value("entityPan"),
    )
    external_entity_id = _books_text((selected_client or {}).get("externalEntityId") or (selected_client or {}).get("external_entity_id"))
    entity_id = external_entity_id or requested_entity_id
    client_id = _books_text(
        get_value("client_id")
        or get_value("clientId")
        or (selected_year or {}).get("clientId")
        or (selected_year or {}).get("client_id")
        or (selected_client or {}).get("id")
        or entity_id
    )
    client_year_id = _books_text(get_value("client_year_id") or get_value("clientYearId") or (selected_year or {}).get("id"))
    financial_year = _normalize_financial_year(
        get_value("financial_year")
        or get_value("financialYear")
        or (selected_year or {}).get("financialYear")
        or (selected_year or {}).get("financial_year")
    )
    assessment_year = _books_text(get_value("assessment_year") or get_value("assessmentYear") or _assessment_year_from_fy(financial_year))
    books_source = _normalize_books_source_value(get_value("books_source") or get_value("booksSource") or "edox_connector")
    return {
        "entityId": entity_id,
        "clientId": client_id,
        "clientYearId": client_year_id,
        "financialYear": financial_year,
        "assessmentYear": assessment_year,
        "booksSource": books_source,
    }


def _taxbridge_mapping_matches_scope(row: dict[str, Any], scope: dict[str, str]) -> bool:
    row_entity = _books_text(row.get("entity_id") or row.get("entityId") or row.get("client_id") or row.get("clientId"))
    row_client = _books_text(row.get("client_id") or row.get("clientId"))
    if scope.get("entityId") and row_entity not in {scope["entityId"], scope.get("clientId", "")}:
        return False
    if scope.get("clientId") and row_client and row_client != scope["clientId"] and row_client != scope.get("entityId", ""):
        return False
    row_client_year = _books_text(row.get("client_year_id") or row.get("clientYearId"))
    if scope.get("clientYearId") and row_client_year and row_client_year != scope["clientYearId"]:
        return False
    row_financial_year = _normalize_financial_year(row.get("financial_year") or row.get("financialYear"))
    if scope.get("financialYear") and row_financial_year and row_financial_year != scope["financialYear"]:
        return False
    row_source = _normalize_books_source_value(row.get("books_source") or row.get("booksSource"))
    if scope.get("booksSource") and row_source and row_source != scope["booksSource"]:
        return False
    return True


def _taxbridge_mappings(state: dict[str, list[Any]], scope: dict[str, str]) -> list[dict[str, Any]]:
    rows = [row for row in state["taxBridgeMappings"] if _taxbridge_mapping_matches_scope(row, scope)]
    rows.sort(key=lambda row: _books_text(row.get("updatedAt") or row.get("createdAt")), reverse=True)
    return rows


def _taxbridge_status_maps(mappings: list[dict[str, Any]]) -> dict[str, dict[str, dict[str, str]]]:
    books: dict[str, dict[str, str]] = {}
    dock: dict[str, dict[str, str]] = {}
    for mapping in mappings:
        state = {
            "status": _books_text(mapping.get("status")),
            "action": _books_text(mapping.get("action")),
            "mapping_id": _books_text(mapping.get("id")),
            "mappedAt": _books_text(mapping.get("updatedAt") or mapping.get("createdAt")),
        }
        for row_id in mapping.get("books_ids") if isinstance(mapping.get("books_ids"), list) else []:
            books.setdefault(_books_text(row_id), state)
        for row_id in mapping.get("data_dock_ids") if isinstance(mapping.get("data_dock_ids"), list) else []:
            dock.setdefault(_books_text(row_id), state)
    return {"books": books, "dock": dock}


def _taxbridge_book_status(mapping_state: dict[str, str] | None) -> str:
    if not mapping_state:
        return "Unlinked"
    if mapping_state.get("action") == "review":
        return "Review Required"
    if mapping_state.get("action") == "ignore":
        return "Ignored"
    if mapping_state.get("action") == "split_connect":
        return "Partial"
    return "Connected"


def _taxbridge_dock_status(mapping_state: dict[str, str] | None) -> str:
    if not mapping_state:
        return "Available"
    if mapping_state.get("action") == "review":
        return "Exception"
    if mapping_state.get("action") == "ignore":
        return "Ignored"
    return "Linked"


def _taxbridge_book_row(row: dict[str, Any], scope: dict[str, str]) -> dict[str, Any]:
    date_value = _date_key(row.get("accounting_date") or row.get("transaction_date") or row.get("invoice_date") or row.get("date"))
    tds_amount = _first_amount(row, ("tds_receivable_amount", "tds_accounted", "tds_tcs_accounted", "tdsDeducted", "tds_amount"))
    gross_amount = _first_amount(row, ("taxable_value", "taxableAmount", "total_invoice_amount", "amount_paid_or_credited", "grossAmount"))
    row_id = _books_text(row.get("id") or row.get("record_key") or row.get("receivable_record_key") or f"{row.get('party_tan')}-{date_value}-{tds_amount}")
    return {
        "id": row_id,
        "source_id": _books_text(row.get("id")),
        "date": date_value,
        "partyName": _books_text(row.get("party_name") or row.get("deductorName") or row.get("deductor_name")) or "-",
        "tan": _books_text(row.get("party_tan") or row.get("tan")).upper(),
        "pan": _books_text(row.get("party_pan") or row.get("pan")).upper(),
        "section": _books_text(row.get("section") or row.get("section_code") or "-").upper(),
        "grossAmount": round(gross_amount, 2),
        "tdsAmount": round(tds_amount, 2),
        "status": "Unlinked",
        "voucherNo": _books_text(row.get("voucher_no") or row.get("voucherNo") or row.get("ref_no") or row.get("invoice_no")),
        "voucherType": _books_text(row.get("voucher_type") or row.get("voucherType") or row.get("manual_voucher_type")),
        "refNo": _books_text(row.get("ref_no") or row.get("refNo") or row.get("reference_no") or row.get("referenceNo")),
        "refType": _books_text(row.get("ref_type") or row.get("refType") or row.get("reference_type") or row.get("referenceType")),
        "edoxId": _books_text(row.get("edox_id") or row.get("edoxId") or row.get("EDOX ID")),
        "branch": _books_text(row.get("branch") or row.get("Branch")),
        "financialYear": _normalize_financial_year(row.get("financial_year") or row.get("financialYear") or scope.get("financialYear")),
        "assessmentYear": _books_text(row.get("assessment_year") or row.get("assessmentYear") or scope.get("assessmentYear")),
        "booksSource": _normalize_books_source_value(row.get("books_source") or row.get("data_source") or row.get("source") or scope.get("booksSource")),
        "raw": row,
    }


def _taxbridge_dock_row(row: dict[str, Any], scope: dict[str, str], source_type: str) -> dict[str, Any]:
    is_tcs = source_type == "PART-VI" or bool(row.get("collector_name") or row.get("tax_collected") or row.get("amount_paid_or_debited"))
    date_value = _date_key(row.get("transaction_date") or row.get("date"))
    tds_amount = _first_amount(row, ("tax_collected", "tds_deducted", "tdsDeducted", "tax", "tds_amount"))
    gross_amount = _first_amount(row, ("amount_paid_or_debited", "amount_paid_or_credited", "taxableAmount", "amountPaidCredited", "grossAmount"))
    row_id = _books_text(row.get("id") or row.get("record_key") or row.get("raw_row") or f"{row.get('tan')}-{date_value}-{tds_amount}")
    return {
        "id": row_id,
        "source_id": _books_text(row.get("id")),
        "source_type": "PART-VI" if is_tcs else "PART-I",
        "deductorName": _books_text(
            row.get("collector_name")
            or row.get("deductor_name")
            or row.get("name_of_collector")
            or row.get("name_of_deductor")
            or row.get("deductorName")
        )
        or "-",
        "tan": _books_text(row.get("tan") or row.get("collector_tan") or row.get("deductor_tan")).upper(),
        "section": _books_text(row.get("section_code") or row.get("section") or "-").upper(),
        "transactionDate": date_value,
        "grossAmount": round(gross_amount, 2),
        "tdsAmount": round(tds_amount, 2),
        "assessmentYear": _books_text(row.get("assessment_year") or row.get("assessmentYear") or scope.get("assessmentYear")),
        "financialYear": _normalize_financial_year(row.get("financial_year") or row.get("financialYear") or scope.get("financialYear")),
        "importBatch": _books_text(row.get("import_batch_id") or row.get("importBatchId")),
        "pan": _books_text(row.get("pan")).upper(),
        "raw": row,
    }


def _taxbridge_date_in_period(date_value: str, period: dict[str, Any]) -> bool:
    if not period:
        return True
    from_date = _date_key(period.get("from_date") or period.get("fromDate"))
    to_date = _date_key(period.get("to_date") or period.get("toDate"))
    if from_date and (not date_value or date_value < from_date):
        return False
    if to_date and (not date_value or date_value > to_date):
        return False
    return True


def _taxbridge_source_rows(
    state: dict[str, list[Any]],
    scope: dict[str, str],
    period: dict[str, Any] | None = None,
) -> tuple[list[dict[str, Any]], list[dict[str, Any]]]:
    backend_scope = _resolve_client_year_scope(
        state,
        client_id=scope.get("clientId", ""),
        client_year_id=scope.get("clientYearId", ""),
        financial_year=scope.get("financialYear", ""),
    )
    entity_id = scope.get("entityId", "")
    books_rows = [
        _taxbridge_book_row(row, scope)
        for row in state["booksDataEntries"]
        if _matches_books_scope(row, backend_scope, entity_id)
        and (
            not scope.get("booksSource")
            or not _normalize_books_source_value(row.get("books_source") or row.get("data_source") or row.get("source"))
            or _normalize_books_source_value(row.get("books_source") or row.get("data_source") or row.get("source")) == scope["booksSource"]
        )
    ]
    books_rows = [
        row
        for row in books_rows
        if row.get("tdsAmount", 0) > 0 and _taxbridge_date_in_period(row.get("date", ""), period or {})
    ]
    dock_rows = [
        _taxbridge_dock_row(row, scope, "PART-I")
        for row in state["form26ASData"]
        if _form26as_matches_scope(row, backend_scope, entity_id)
    ] + [
        _taxbridge_dock_row(row, scope, "PART-VI")
        for row in state["form26ASTCSData"]
        if _form26as_matches_scope(row, backend_scope, entity_id)
    ]
    dock_rows = [
        row
        for row in dock_rows
        if row.get("tdsAmount", 0) > 0 and _taxbridge_date_in_period(row.get("transactionDate", ""), period or {})
    ]
    return books_rows, dock_rows


def _taxbridge_indicators(books_rows: list[dict[str, Any]], dock_rows: list[dict[str, Any]]) -> dict[str, bool]:
    books_tds = sum(_num(row.get("tdsAmount")) for row in books_rows)
    dock_tds = sum(_num(row.get("tdsAmount")) for row in dock_rows)
    books_gross = sum(_num(row.get("grossAmount")) for row in books_rows)
    dock_gross = sum(_num(row.get("grossAmount")) for row in dock_rows)
    book_sections = {_books_text(row.get("section")).upper() for row in books_rows if _books_text(row.get("section"))}
    dock_sections = {_books_text(row.get("section")).upper() for row in dock_rows if _books_text(row.get("section"))}
    book_tans = {_books_text(row.get("tan")).upper() for row in books_rows if _books_text(row.get("tan"))}
    dock_tans = {_books_text(row.get("tan")).upper() for row in dock_rows if _books_text(row.get("tan"))}
    book_dates = {_books_text(row.get("date")) for row in books_rows if _books_text(row.get("date"))}
    dock_dates = {_books_text(row.get("transactionDate")) for row in dock_rows if _books_text(row.get("transactionDate"))}
    return {
        "amountMatch": abs(books_gross - dock_gross) <= 1,
        "taxableAmountMatch": abs(books_gross - dock_gross) <= 1,
        "tdsAmountMatch": abs(books_tds - dock_tds) <= 1,
        "sectionMatch": bool(book_sections and dock_sections and book_sections & dock_sections),
        "tanMatch": bool(book_tans and dock_tans and book_tans & dock_tans),
        "dateMatch": bool(book_dates and dock_dates and book_dates & dock_dates),
    }


def _taxbridge_mapping_type(book_count: int, dock_count: int) -> str:
    if book_count > 1 and dock_count > 1:
        return "Many-to-many"
    if book_count > 1:
        return "Many-to-one"
    if dock_count > 1:
        return "One-to-many"
    return "One-to-one"


def _taxbridge_confidence(indicators: dict[str, bool], books_rows: list[dict[str, Any]], dock_rows: list[dict[str, Any]]) -> int:
    if not books_rows or not dock_rows:
        return 0
    score = 20
    weights = {
        "tdsAmountMatch": 30,
        "tanMatch": 20,
        "sectionMatch": 15,
        "dateMatch": 10,
        "taxableAmountMatch": 5,
    }
    return min(100, score + sum(weight for key, weight in weights.items() if indicators.get(key)))


def _taxbridge_suggestions(
    books_rows: list[dict[str, Any]],
    dock_rows: list[dict[str, Any]],
    mappings: list[dict[str, Any]],
) -> list[dict[str, Any]]:
    status_maps = _taxbridge_status_maps(mappings)
    suggestions: list[dict[str, Any]] = []
    used_dock: set[str] = set()
    for book in books_rows:
        if status_maps["books"].get(book["id"]):
            continue
        candidates = [
            dock
            for dock in dock_rows
            if not status_maps["dock"].get(dock["id"])
            and dock["id"] not in used_dock
            and _books_text(dock.get("tan")).upper() == _books_text(book.get("tan")).upper()
            and _books_text(dock.get("section")).upper() == _books_text(book.get("section")).upper()
        ]
        if not candidates:
            continue
        candidates.sort(key=lambda dock: abs(_num(dock.get("tdsAmount")) - _num(book.get("tdsAmount"))))
        dock = candidates[0]
        used_dock.add(dock["id"])
        indicators = _taxbridge_indicators([book], [dock])
        suggestions.append(
            {
                "books_ids": [book["id"]],
                "data_dock_ids": [dock["id"]],
                "mappingType": "One-to-one",
                "confidence": _taxbridge_confidence(indicators, [book], [dock]),
                "variance": round(abs(_num(book.get("tdsAmount")) - _num(dock.get("tdsAmount"))), 2),
                "indicators": indicators,
            }
        )
    return suggestions[:100]


def _taxbridge_dashboard(books_rows: list[dict[str, Any]], dock_rows: list[dict[str, Any]], mappings: list[dict[str, Any]]) -> dict[str, Any]:
    connected_book_ids: set[str] = set()
    reviewed_book_ids: set[str] = set()
    for mapping in mappings:
        action = _books_text(mapping.get("action"))
        if action in TAXBRIDGE_CONNECT_ACTIONS:
            connected_book_ids.update(_books_text(row_id) for row_id in mapping.get("books_ids", []) if _books_text(row_id))
        if action == "review":
            reviewed_book_ids.update(_books_text(row_id) for row_id in mapping.get("books_ids", []) if _books_text(row_id))
    total_books_tds = sum(_num(row.get("tdsAmount")) for row in books_rows)
    total_26as_tds = sum(_num(row.get("tdsAmount")) for row in dock_rows)
    connected_amount = sum(_num(row.get("tdsAmount")) for row in books_rows if row["id"] in connected_book_ids)
    pending_amount = max(0.0, total_books_tds - connected_amount)
    exceptions = len(
        [
            row
            for row in books_rows
            if row.get("status") in {"Partial", "Review Required"} or row.get("id") in reviewed_book_ids
        ]
    )
    return {
        "totalBooksTds": round(total_books_tds, 2),
        "total26asTds": round(total_26as_tds, 2),
        "connectedAmount": round(connected_amount, 2),
        "pendingAmount": round(pending_amount, 2),
        "exceptions": exceptions,
        "progress": round((connected_amount / total_books_tds) * 100, 2) if total_books_tds else 0,
    }


def _taxbridge_workspace(
    state: dict[str, list[Any]],
    scope: dict[str, str],
    period: dict[str, Any] | None = None,
) -> dict[str, Any]:
    books_rows, dock_rows = _taxbridge_source_rows(state, scope, period)
    mappings = _taxbridge_mappings(state, scope)
    status_maps = _taxbridge_status_maps(mappings)
    decorated_books = [
        {**row, "status": _taxbridge_book_status(status_maps["books"].get(row["id"])), "mappingId": (status_maps["books"].get(row["id"]) or {}).get("mapping_id")}
        for row in books_rows
    ]
    decorated_dock = [
        {**row, "status": _taxbridge_dock_status(status_maps["dock"].get(row["id"])), "mappingId": (status_maps["dock"].get(row["id"]) or {}).get("mapping_id")}
        for row in dock_rows
    ]
    return {
        "booksRows": decorated_books,
        "dataDockRows": decorated_dock,
        "mappings": mappings,
        "suggestions": _taxbridge_suggestions(decorated_books, decorated_dock, mappings),
        "dashboard": _taxbridge_dashboard(decorated_books, decorated_dock, mappings),
    }


def _contains(value: Any, needle: Any) -> bool:
    return _books_text(needle).lower() in _books_text(value).lower()


def _taxbridge_filter_rows(rows: list[dict[str, Any]], filters: dict[str, Any], row_type: str) -> list[dict[str, Any]]:
    result = list(rows)
    search = _books_text(filters.get("search"))
    if search:
        result = [
            row
            for row in result
            if any(_contains(row.get(key), search) for key in ("partyName", "deductorName", "tan", "section", "voucherNo", "refNo", "edoxId"))
        ]
    if filters.get("section"):
        result = [row for row in result if _contains(row.get("section"), filters["section"])]
    if row_type == "books":
        if filters.get("party"):
            result = [row for row in result if _contains(row.get("partyName"), filters["party"])]
        if filters.get("status"):
            result = [row for row in result if _books_text(row.get("status")) == _books_text(filters["status"])]
        for filter_key, row_key in (
            ("voucher_no", "voucherNo"),
            ("voucher_type", "voucherType"),
            ("ref_no", "refNo"),
            ("ref_type", "refType"),
            ("edox_id", "edoxId"),
            ("branch", "branch"),
        ):
            if filters.get(filter_key):
                result = [row for row in result if _contains(row.get(row_key), filters[filter_key])]
        date_from = _date_key(filters.get("date_from"))
        date_to = _date_key(filters.get("date_to"))
        if date_from:
            result = [row for row in result if _books_text(row.get("date")) >= date_from]
        if date_to:
            result = [row for row in result if _books_text(row.get("date")) <= date_to]
    amount_min = filters.get("amount_min")
    amount_max = filters.get("amount_max")
    if amount_min not in (None, ""):
        result = [row for row in result if _num(row.get("tdsAmount")) >= _num(amount_min)]
    if amount_max not in (None, ""):
        result = [row for row in result if _num(row.get("tdsAmount")) <= _num(amount_max)]
    return result


def _taxbridge_sort_dock_rows(rows: list[dict[str, Any]], sort_value: str) -> list[dict[str, Any]]:
    reverse = not sort_value.endswith("-asc")
    if sort_value.startswith("amount"):
        return sorted(rows, key=lambda row: _num(row.get("tdsAmount")), reverse=reverse)
    return sorted(rows, key=lambda row: _date_key_sort(row.get("transactionDate")), reverse=reverse)


def _taxbridge_paginate(rows: list[dict[str, Any]], page_raw: Any, page_size_raw: Any) -> dict[str, Any]:
    page = max(1, int(_num(page_raw) or 1))
    page_size = min(500, max(10, int(_num(page_size_raw) or 100)))
    start = (page - 1) * page_size
    return {
        "rows": rows[start : start + page_size],
        "page": page,
        "page_size": page_size,
        "total": len(rows),
        "total_pages": max(1, (len(rows) + page_size - 1) // page_size),
    }


def _unique_sorted(values: list[Any]) -> list[str]:
    return sorted({_books_text(value) for value in values if _books_text(value)})


def _taxbridge_action(value: Any) -> str:
    action = re.sub(r"[\s-]+", "_", _books_text(value or "connect").lower())
    return action if action in TAXBRIDGE_ACTIONS else "connect"


def _taxbridge_id_list(value: Any) -> list[str]:
    if isinstance(value, list):
        return [_books_text(row_id) for row_id in value if _books_text(row_id)]
    if isinstance(value, str) and value.strip():
        return [_books_text(part) for part in value.split(",") if _books_text(part)]
    return []


def _taxbridge_allocations(allocations: Any, selected_dock: list[dict[str, Any]]) -> list[dict[str, Any]]:
    if not isinstance(allocations, list):
        return []
    dock_ids = {row["id"] for row in selected_dock}
    normalized: list[dict[str, Any]] = []
    for row in allocations:
        if not isinstance(row, dict):
            continue
        dock_id = _books_text(row.get("data_dock_id") or row.get("dataDockId") or row.get("id"))
        if dock_id not in dock_ids:
            continue
        normalized.append(
            {
                "data_dock_id": dock_id,
                "amount": round(_num(row.get("amount")), 2),
                "notes": _books_text(row.get("notes")),
            }
        )
    return normalized


def _gap_response_rows(state: dict[str, list[Any]], query: Any) -> list[dict[str, Any]]:
    rows = list(state["mismatches"])
    if query.get("runId"):
        rows = [row for row in rows if _books_text(row.get("runId")) == _books_text(query.get("runId"))]
    if query.get("risk"):
        rows = [row for row in rows if _books_text(row.get("riskLevel")) == _books_text(query.get("risk"))]
    gap_type = query.get("type") or query.get("gapType")
    if gap_type:
        rows = [row for row in rows if _books_text(row.get("type") or row.get("gapType")) == _books_text(gap_type)]
    if query.get("status"):
        rows = [
            row
            for row in rows
            if _books_text(row.get("workflowStatus") or row.get("status")) == _books_text(query.get("status"))
        ]
    if query.get("owner"):
        rows = [row for row in rows if _contains(row.get("assignedTo"), query.get("owner"))]
    if query.get("priority"):
        rows = [row for row in rows if _books_text(row.get("priority")) == _books_text(query.get("priority"))]
    if query.get("section"):
        rows = [row for row in rows if _contains(row.get("sectionGroup"), query.get("section"))]
    if query.get("deductor"):
        rows = [row for row in rows if _contains(row.get("deductorGroup"), query.get("deductor"))]
    if query.get("minImpact") not in (None, ""):
        rows = [row for row in rows if _gap_financial_impact(row) >= _num(query.get("minImpact"))]
    if query.get("maxImpact") not in (None, ""):
        rows = [row for row in rows if _gap_financial_impact(row) <= _num(query.get("maxImpact"))]
    return rows


def _gap_csv_response(rows: list[dict[str, Any]]) -> Response:
    csv_body = "\n".join(
        [
            "Gap ID,Type,Risk,Status,Owner,Financial Impact,TDS Impact,Description,Suggested Action",
            *[
                ",".join(
                    _csv_cell(value)
                    for value in [
                        row.get("id"),
                        row.get("type") or row.get("gapType"),
                        row.get("riskLevel"),
                        row.get("workflowStatus") or row.get("status"),
                        row.get("assignedTo"),
                        row.get("financialImpact"),
                        row.get("tdsImpact") or row.get("tdsDelta"),
                        row.get("description"),
                        row.get("suggestedAction"),
                    ]
                )
                for row in rows
            ],
        ]
    )
    return Response(
        content=csv_body.encode("utf-8"),
        media_type="text/csv; charset=utf-8",
        headers={"Content-Disposition": 'attachment; filename="gaps_export.csv"'},
    )


def _apply_gap_action(gap: dict[str, Any], action: str, payload: dict[str, Any], actor_id: str) -> None:
    timestamp = now_iso()
    if action == "review":
        gap["workflowStatus"] = "In Review"
        gap["status"] = "In Review"
        gap["reviewed"] = True
        gap["reviewerComments"] = [*(gap.get("reviewerComments") or []), payload.get("comment") or "Marked as In Review"]
    elif action == "ignore":
        gap["ignored"] = True
        gap["ignoreReason"] = payload.get("reason") or gap.get("ignoreReason")
        gap["workflowStatus"] = "Ignored"
        gap["status"] = "Ignored"
    elif action == "resolve":
        gap["workflowStatus"] = "Resolved"
        gap["status"] = "Resolved"
        gap["resolutionReason"] = payload.get("reason") or gap.get("resolutionReason")
        gap["reviewed"] = True
    elif action == "assign":
        gap["assignedTo"] = payload.get("assignedTo")
    gap["reviewedBy"] = actor_id
    gap["reviewedAt"] = timestamp
    gap["updatedAt"] = timestamp


def _run_simple_reconciliation(
    state: dict[str, list[Any]],
    scope: dict[str, str],
    run_id: str,
    tolerance: float = 1.0,
) -> tuple[list[dict[str, Any]], list[dict[str, Any]]]:
    workspace = _taxbridge_workspace(state, scope, None)
    books_rows = workspace["booksRows"]
    dock_rows = workspace["dataDockRows"]
    remaining_dock = list(dock_rows)
    matches: list[dict[str, Any]] = []
    mismatches: list[dict[str, Any]] = []
    for book in books_rows:
        candidates = [
            dock
            for dock in remaining_dock
            if _books_text(dock.get("tan")).upper() == _books_text(book.get("tan")).upper()
            and _books_text(dock.get("section")).upper() == _books_text(book.get("section")).upper()
        ]
        candidates.sort(key=lambda dock: abs(_num(dock.get("tdsAmount")) - _num(book.get("tdsAmount"))))
        best = candidates[0] if candidates else None
        if best and abs(_num(best.get("tdsAmount")) - _num(book.get("tdsAmount"))) <= tolerance:
            remaining_dock = [dock for dock in remaining_dock if dock["id"] != best["id"]]
            indicators = _taxbridge_indicators([book], [best])
            confidence = _taxbridge_confidence(indicators, [book], [best])
            matches.append(
                create_entity(
                    {
                        "runId": run_id,
                        "rowBooksId": book["id"],
                        "row26ASId": best["id"],
                        "rowBooksTds": book.get("tdsAmount"),
                        "row26Tds": best.get("tdsAmount"),
                        "matchType": "Auto",
                        "matchingType": "Auto match",
                        "status": "Matched",
                        "confidence": confidence,
                        "finalScore": confidence,
                        "explanation": "Matched by TAN, section, and TDS amount tolerance",
                        "matchReasonCodes": ["TAN_SECTION_TDS_MATCH"],
                        "trace": "Native platform reconciliation",
                    }
                )
            )
        else:
            mismatches.append(
                create_entity(
                    {
                        "runId": run_id,
                        "type": "Missing 26AS",
                        "gapType": "Missing 26AS",
                        "riskLevel": "Medium",
                        "workflowStatus": "Needs Review",
                        "status": "Needs Review",
                        "sectionGroup": book.get("section"),
                        "deductorGroup": book.get("partyName"),
                        "financialImpact": book.get("tdsAmount"),
                        "tdsImpact": book.get("tdsAmount"),
                        "rowBooksId": book["id"],
                        "rowBooksTds": book.get("tdsAmount"),
                        "description": "Books TDS row was not matched with a 26AS row",
                        "suggestedAction": "Review 26AS data or mark as timing difference",
                    }
                )
            )
    for dock in remaining_dock:
        mismatches.append(
            create_entity(
                {
                    "runId": run_id,
                    "type": "Missing Books",
                    "gapType": "Missing Books",
                    "riskLevel": "Medium",
                    "workflowStatus": "Needs Review",
                    "status": "Needs Review",
                    "sectionGroup": dock.get("section"),
                    "deductorGroup": dock.get("deductorName"),
                    "financialImpact": dock.get("tdsAmount"),
                    "tdsImpact": dock.get("tdsAmount"),
                    "row26ASId": dock["id"],
                    "row26Tds": dock.get("tdsAmount"),
                    "description": "26AS row was not matched with a Books row",
                    "suggestedAction": "Review books entry or claim treatment",
                }
            )
        )
    return matches, mismatches


def _tdsr_pick(row: dict[str, Any], keys: tuple[str, ...]) -> Any:
    for key in keys:
        value = row.get(key)
        if value not in (None, ""):
            return value
    lookup = {re.sub(r"[^a-z0-9]+", "", key.lower()): value for key, value in row.items()}
    for key in keys:
        value = lookup.get(re.sub(r"[^a-z0-9]+", "", key.lower()))
        if value not in (None, ""):
            return value
    return ""


def _tdsr_company_id(source: Any) -> str:
    get_value = source.get
    return _books_text(
        get_value("company_id")
        or get_value("companyId")
        or get_value("entity_id")
        or get_value("entityId")
        or get_value("client_id")
        or get_value("clientId")
    )


def _tdsr_record_key(row: dict[str, Any], index: int = 0) -> str:
    explicit = _books_text(
        _tdsr_pick(
            row,
            (
                "record_key",
                "receivable_record_key",
                "without_expense_record_key",
                "voucher_key",
                "edox_id",
                "edoxId",
                "EDOX ID",
                "Edox ID",
            ),
        )
    )
    if explicit:
        return explicit if explicit.startswith("RCV|") else f"RCV|{explicit}"
    parts = [
        _tdsr_pick(row, ("branch", "Branch")),
        _tdsr_pick(row, ("accounting_date", "accountingDate", "Accounting Date", "transaction_date", "date")),
        _tdsr_pick(row, ("voucher_type", "voucherType", "Voucher Type")),
        _tdsr_pick(row, ("voucher_no", "voucherNo", "Voucher Number")),
        _tdsr_pick(row, ("ref_type", "refType", "Reference Type")),
        _tdsr_pick(row, ("ref_no", "refNo", "Reference Number")),
        _tdsr_pick(row, ("party_name", "partyName", "Party Name")),
        _tdsr_pick(row, ("party_tan", "partyTan", "Party TAN", "party_pan", "partyPan", "Party PAN")),
        _tdsr_pick(row, ("tds_ledger_name", "tdsLedgerName", "TDS/TCS Ledger Name")),
    ]
    if any(_books_text(part) for part in parts):
        return "RCV|" + "|".join(_books_text(part) for part in parts)
    return f"RCV|row-{index + 1}"


def _tdsr_financial_year(row: dict[str, Any]) -> str:
    by_date = _normalize_financial_year(row.get("financial_year") or row.get("financialYear") or row.get("tax_year") or row.get("taxYear"))
    if by_date:
        return by_date
    date_value = _date_key(_tdsr_pick(row, ("accounting_date", "transaction_date", "invoice_date", "date")))
    if not date_value:
        return ""
    try:
        year, month, _day = date_value.split("-")
        start = int(year) if int(month) >= 4 else int(year) - 1
    except (ValueError, TypeError):
        return ""
    return f"{start}-{str((start + 1) % 100).zfill(2)}"


def _tdsr_books_source(row: dict[str, Any]) -> str:
    return _normalize_books_source_value(
        _tdsr_pick(
            row,
            (
                "books_source",
                "booksSource",
                "data_source",
                "dataSource",
                "source",
                "Source",
                "transaction_section_source",
                "ledger_transaction_source",
            ),
        )
    )


def _tdsr_books_source_label(value: Any) -> str:
    normalized = _normalize_books_source_value(value)
    labels = {
        "edox_connector": "Edox Connector",
        "edox_books": "Edox Books",
        "tally_ledger": "Tally-Ledger",
        "tally_transaction": "Tally-Transaction",
        "zoho_ledger": "Zoho-Ledger",
        "zoho_transaction": "Zoho-Transaction",
        "tally": "Tally",
        "zoho": "Zoho",
    }
    return labels.get(normalized, _books_text(value))


def _tdsr_amount(row: dict[str, Any], keys: tuple[str, ...]) -> float:
    return _first_amount(row, keys)


def _tdsr_has_taxable_value(row: dict[str, Any]) -> bool:
    return abs(
        _tdsr_amount(
            row,
            (
                "taxable_value",
                "taxableValue",
                "booksTaxable",
                "taxableAmount",
                "transaction_section_taxable_value",
                "mapped_taxable_value",
                "amount_paid_or_credited",
                "total_invoice_amount",
            ),
        )
    ) > 1e-9


def _tdsr_materialize_row(row: dict[str, Any], company_id: str, financial_year: str = "", books_source: str = "", index: int = 0) -> dict[str, Any]:
    source_row = deepcopy(row)
    row_financial_year = _tdsr_financial_year(source_row) or _normalize_financial_year(financial_year)
    source_label = _tdsr_pick(source_row, ("books_source", "booksSource", "data_source", "source")) or _tdsr_books_source_label(books_source)
    record_key = _tdsr_record_key(source_row, index)
    accounting_date = _date_key(_tdsr_pick(source_row, ("accounting_date", "transaction_date", "invoice_date", "date")))
    section = _books_text(
        _tdsr_pick(
            source_row,
            (
                "section_map",
                "manual_section",
                "section",
                "section_code",
                "section_no",
                "sectionNo",
                "section_number",
                "mapped_section",
                "applicable_section",
                "tds_section",
                "tds_section_code",
                "tds_tcs_section",
            ),
        )
    ).upper()
    taxable_value = _tdsr_amount(
        source_row,
        (
            "taxable_value",
            "taxableValue",
            "booksTaxable",
            "taxableAmount",
            "transaction_section_taxable_value",
            "mapped_taxable_value",
            "amount_paid_or_credited",
            "total_invoice_amount",
        ),
    )
    tds_amount = _tdsr_amount(
        source_row,
        (
            "tds_accounted",
            "tds_tcs_accounted",
            "tdsTcsAccounted",
            "tds_receivable_amount",
            "tds_deducted",
            "tdsDeducted",
            "tds_amount",
            "tdsAmount",
            "tax_deducted",
            "booksTdsAmount",
        ),
    )
    party_name = _books_text(_tdsr_pick(source_row, ("party_name", "partyName", "Party Name", "deductee_name", "vendor_name", "customer_name", "name")))
    party_tan = _books_text(_tdsr_pick(source_row, ("party_tan", "partyTan", "Party TAN", "tan", "TAN"))).upper()
    party_pan = _books_text(_tdsr_pick(source_row, ("party_pan", "partyPan", "Party PAN", "pan", "PAN"))).upper()
    return {
        **source_row,
        "id": source_row.get("id") or record_key,
        "source": source_label,
        "source_tag": source_row.get("source_tag") or "TDS_RECEIVABLES",
        "record_key": record_key,
        "receivable_record_key": record_key,
        "company_id": company_id,
        "entity_id": company_id,
        "client_id": source_row.get("client_id") or source_row.get("clientId") or company_id,
        "financial_year": row_financial_year,
        "assessment_year": source_row.get("assessment_year") or _assessment_year_from_fy(row_financial_year),
        "books_source": source_row.get("books_source") or source_label,
        "data_source": source_row.get("data_source") or source_label,
        "accounting_date": accounting_date or _books_text(_tdsr_pick(source_row, ("accounting_date", "transaction_date", "date"))),
        "transaction_date": accounting_date or _books_text(_tdsr_pick(source_row, ("transaction_date", "accounting_date", "date"))),
        "invoice_date": source_row.get("invoice_date") or accounting_date,
        "branch": _books_text(_tdsr_pick(source_row, ("branch", "Branch"))),
        "edox_id": _books_text(_tdsr_pick(source_row, ("edox_id", "edoxId", "EDOX ID", "Edox ID"))),
        "voucher_type": _books_text(_tdsr_pick(source_row, ("voucher_type", "voucherType", "Voucher Type"))),
        "voucher_no": _books_text(_tdsr_pick(source_row, ("voucher_no", "voucherNo", "Voucher Number"))),
        "ref_type": _books_text(_tdsr_pick(source_row, ("ref_type", "refType", "Reference Type"))),
        "ref_no": _books_text(_tdsr_pick(source_row, ("ref_no", "refNo", "Reference Number"))),
        "party_name": party_name,
        "party_tan": party_tan,
        "tan": party_tan,
        "party_pan": party_pan,
        "pan": party_pan,
        "tds_ledger_name": _books_text(_tdsr_pick(source_row, ("tds_ledger_name", "tdsLedgerName", "TDS/TCS Ledger Name"))),
        "nature_of_transaction_ledger_name": _books_text(
            _tdsr_pick(
                source_row,
                (
                    "nature_of_transaction_ledger_name",
                    "natureOfTransactionLedgerName",
                    "mapped_nature_of_expense",
                    "nature_of_expense",
                    "expense_ledger_name",
                    "sales_ledger_name",
                    "income_ledger_name",
                    "against_ledger",
                ),
            )
        ),
        "section_map": section,
        "section_map_status": "Manual" if _books_text(source_row.get("section_map_status") or source_row.get("status")).lower() == "manual" else source_row.get("section_map_status") or "Auto",
        "section": section,
        "section_code": section,
        "taxable_value": round(taxable_value, 2),
        "taxableAmount": round(taxable_value, 2),
        "booksTaxable": round(taxable_value, 2),
        "amount_paid_or_credited": round(taxable_value, 2),
        "total_invoice_amount": round(taxable_value, 2),
        "tds_accounted": round(tds_amount, 2),
        "tds_tcs_accounted": round(tds_amount, 2),
        "tds_receivable_amount": round(tds_amount, 2),
        "tds_payable_amount": 0,
        "tds_deducted": round(tds_amount, 2),
        "tdsDeducted": round(tds_amount, 2),
        "booksTdsAmount": round(tds_amount, 2),
        "remarks": _books_text(source_row.get("remarks")),
        "source_module": source_row.get("source_module") or "26as_tds_receivables",
    }


def _tdsr_select_entries(
    state: dict[str, list[Any]],
    company_id: str,
    financial_year: str = "",
    books_source: str = "",
) -> list[dict[str, Any]]:
    requested_financial_year = _normalize_financial_year(financial_year)
    requested_books_source = _normalize_books_source_value(books_source)
    rows = []
    for entry in state["tdsReceivablesFinalRows"]:
        entry_company_id = _books_text(entry.get("company_id") or entry.get("entity_id"))
        if company_id and entry_company_id != company_id:
            continue
        entry_financial_year = _normalize_financial_year(entry.get("financial_year") or entry.get("financialYear"))
        if requested_financial_year and entry_financial_year and entry_financial_year != requested_financial_year:
            continue
        entry_books_source = _normalize_books_source_value(entry.get("books_source") or entry.get("booksSource"))
        if requested_books_source and entry_books_source and entry_books_source != requested_books_source:
            continue
        for index, row in enumerate(entry.get("rows") if isinstance(entry.get("rows"), list) else []):
            materialized = _tdsr_materialize_row(
                row if isinstance(row, dict) else {},
                company_id or entry_company_id,
                entry_financial_year or requested_financial_year,
                entry_books_source or requested_books_source,
                index,
            )
            rows.append(materialized)
    return _tdsr_dedupe_rows(rows)


def _tdsr_dedupe_rows(rows: list[dict[str, Any]]) -> list[dict[str, Any]]:
    seen: set[str] = set()
    deduped: list[dict[str, Any]] = []
    for index, row in enumerate(rows):
        key = _tdsr_record_key(row, index)
        if key in seen:
            continue
        seen.add(key)
        deduped.append(row)
    return deduped


def _tdsr_month_value(row: dict[str, Any]) -> str:
    explicit = _books_text(row.get("month_bucket") or row.get("month"))
    if explicit and explicit.lower() != "all":
        return explicit
    date_value = _date_key(row.get("accounting_date") or row.get("transaction_date") or row.get("invoice_date"))
    return date_value[:7] if date_value else ""


def _tdsr_filter_rows(rows: list[dict[str, Any]], query: Any) -> list[dict[str, Any]]:
    result = list(rows)
    financial_year = _normalize_financial_year(query.get("financial_year") or query.get("tax_year"))
    if financial_year:
        result = [row for row in result if not _tdsr_financial_year(row) or _tdsr_financial_year(row) == financial_year]
    month = _books_text(query.get("month"))
    if month and month.lower() != "all":
        result = [row for row in result if _tdsr_month_value(row) == month or _tdsr_month_value(row).endswith(f"-{month.zfill(2)}")]
    if query.get("branch"):
        result = [row for row in result if _books_text(row.get("branch")) == _books_text(query.get("branch"))]
    if query.get("tds_ledger_name"):
        result = [row for row in result if _books_text(row.get("tds_ledger_name")) == _books_text(query.get("tds_ledger_name"))]
    books_source = _normalize_books_source_value(query.get("books_source") or query.get("booksSource"))
    if books_source:
        result = [row for row in result if not _tdsr_books_source(row) or _tdsr_books_source(row) == books_source]
    return result


def _tdsr_is_final(row: dict[str, Any]) -> bool:
    return _tdsr_has_taxable_value(row) and bool(_books_text(row.get("section_map") or row.get("section") or row.get("section_code")))


def _tdsr_without_expense(row: dict[str, Any]) -> bool:
    return not bool(_books_text(row.get("nature_of_transaction_ledger_name") or row.get("mapped_nature_of_expense") or row.get("expense_tag")))


def _tdsr_options(rows: list[dict[str, Any]]) -> dict[str, Any]:
    years = _unique_sorted([_tdsr_financial_year(row) for row in rows])
    months = _unique_sorted([_tdsr_month_value(row) for row in rows])
    return {
        "financial_years": years,
        "tax_years": years,
        "months": [{"value": "all", "label": "All"}] + [{"value": month, "label": month} for month in months if month],
        "branches": _unique_sorted([row.get("branch") for row in rows]),
        "tds_ledger_names": _unique_sorted([row.get("tds_ledger_name") for row in rows]),
        "books_sources": _unique_sorted([row.get("books_source") or row.get("data_source") for row in rows]),
    }


def _tdsr_summary(deducted_rows: list[dict[str, Any]], paid_rows: list[dict[str, Any]], final_rows: list[dict[str, Any]]) -> dict[str, Any]:
    total_deducted = round(sum(_num(row.get("tds_accounted") or row.get("tds_receivable_amount") or row.get("tds_deducted")) for row in deducted_rows), 2)
    total_paid = round(sum(_num(row.get("tds_paid") or row.get("paid_amount")) for row in paid_rows), 2)
    difference = round(total_deducted - total_paid, 2)
    without_expense = [row for row in deducted_rows if _tdsr_without_expense(row)]
    with_expense = [row for row in deducted_rows if not _tdsr_without_expense(row)]
    return {
        "opening_balance": 0,
        "opening_balance_calculated": 0,
        "uploaded_opening_balance": 0,
        "total_tds_deducted": total_deducted,
        "closing_balance_calculated": difference,
        "calculated_closing_balance": difference,
        "total_tds_paid": total_paid,
        "uploaded_closing_balance": 0,
        "difference": difference,
        "reconciliation_status": "Matched" if abs(difference) <= 1 else "Mismatch",
        "closing_difference_vs_uploaded": difference,
        "closing_balance_matches_uploaded": abs(difference) <= 1,
        "tds_deducted_total": total_deducted,
        "tds_paid_total": total_paid,
        "deducted_count": len(deducted_rows),
        "deducted_with_expense_count": len(with_expense),
        "deducted_with_expense_without_party_count": len([row for row in with_expense if not _books_text(row.get("party_name"))]),
        "deducted_without_expense_count": len(without_expense),
        "deducted_final_count": len(final_rows),
        "paid_count": len(paid_rows),
        "active_count": len(deducted_rows),
    }


def _tdsr_response(state: dict[str, list[Any]], request: Request, table_override: str | None = None) -> dict[str, Any]:
    company_id = _tdsr_company_id(request.query_params)
    financial_year = _normalize_financial_year(request.query_params.get("financial_year") or request.query_params.get("tax_year"))
    books_source = _normalize_books_source_value(request.query_params.get("books_source") or request.query_params.get("booksSource"))
    table = table_override or _books_text(request.query_params.get("table") or "all")
    table = table if table in {"deducted", "paid", "reconciliation", "all"} else "all"
    deducted_subview = _books_text(request.query_params.get("deducted_subview") or "all")
    if deducted_subview not in {"all", "with_expense_party", "with_expense_without_party", "without_expense", "final"}:
        deducted_subview = "all"
    rows = _tdsr_filter_rows(_tdsr_select_entries(state, company_id, financial_year, books_source), request.query_params)
    final_rows = [row for row in rows if _tdsr_is_final(row)]
    without_expense_rows = [row for row in rows if _tdsr_without_expense(row)]
    with_expense_rows = [row for row in rows if not _tdsr_without_expense(row)]
    with_expense_without_party_rows = [row for row in with_expense_rows if not _books_text(row.get("party_name"))]
    paid_rows: list[dict[str, Any]] = []
    reconciliation_rows = [
        {
            "branch": row.get("branch"),
            "tds_ledger_name": row.get("tds_ledger_name"),
            "financial_year": row.get("financial_year"),
            "total_tds_deducted": row.get("tds_accounted"),
            "total_tds_paid": 0,
            "difference": row.get("tds_accounted"),
            "reconciliation_status": "Mismatch" if _num(row.get("tds_accounted")) else "Matched",
        }
        for row in rows
    ]
    active_rows: list[dict[str, Any]]
    if table == "paid":
        active_rows = paid_rows
    elif table == "reconciliation":
        active_rows = reconciliation_rows
    elif deducted_subview == "final":
        active_rows = final_rows
    elif deducted_subview == "without_expense":
        active_rows = without_expense_rows
    elif deducted_subview == "with_expense_party":
        active_rows = [row for row in with_expense_rows if _books_text(row.get("party_name"))]
    elif deducted_subview == "with_expense_without_party":
        active_rows = with_expense_without_party_rows
    else:
        active_rows = rows
    selected_year = financial_year or (rows[0].get("financial_year") if rows else "")
    return {
        "filters": {
            "financial_year": selected_year,
            "tax_year": selected_year,
            "assessment_year": _assessment_year_from_fy(selected_year),
            "month": request.query_params.get("month") or "all",
            "branch": request.query_params.get("branch") or "",
            "tds_ledger_name": request.query_params.get("tds_ledger_name") or "",
            "books_source": request.query_params.get("books_source") or "",
            "table": table,
        },
        "options": _tdsr_options(rows),
        "summary": _tdsr_summary(rows, paid_rows, final_rows),
        "deducted_rows": active_rows if table in {"deducted", "all"} else [],
        "deducted_with_expense_rows": with_expense_rows if deducted_subview == "all" else [],
        "deducted_with_expense_without_party_rows": with_expense_without_party_rows if deducted_subview == "all" else [],
        "deducted_without_expense_rows": without_expense_rows if deducted_subview == "all" else [],
        "deducted_final_rows": final_rows if deducted_subview in {"all", "final"} else [],
        "paid_rows": paid_rows if table in {"paid", "all"} else [],
        "reconciliation_rows": reconciliation_rows if table in {"reconciliation", "all"} else [],
        "opening_balance_details": [],
        "uploaded_closing_balance_details": [],
        "rows": active_rows,
        "count": len(active_rows),
        "opening_closing_reconciliation": {},
        "meta": {
            "fast_mode": request.query_params.get("fast") in {"1", "true", "True", "yes"},
            "deducted_subview": deducted_subview if table in {"deducted", "all"} else "all",
            "tds_mapping_category": "tds_receivable",
            "tds_receivable_mapping_required": False,
            "tds_receivable_mapping_count": len(state["tdsReceivablesSectionMaps"]),
            "tds_receivable_mapping_missing": False,
            "tds_receivable_mapping_message": "",
            "source": "platform_26as_state",
        },
    }


def _tdsr_save_final_rows(state: dict[str, list[Any]], payload: dict[str, Any], query: Any) -> dict[str, Any]:
    company_id = _tdsr_company_id(payload) or _tdsr_company_id(query)
    if not company_id:
        raise ValueError("Company/entity id is required to save final TDS Receivable rows.")
    input_rows = payload.get("rows") if isinstance(payload.get("rows"), list) else []
    financial_year = _normalize_financial_year(
        payload.get("financial_year")
        or payload.get("financialYear")
        or payload.get("tax_year")
        or query.get("financial_year")
        or query.get("tax_year")
    )
    if not financial_year:
        for row in input_rows:
            if isinstance(row, dict):
                financial_year = _tdsr_financial_year(row)
                if financial_year:
                    break
    books_source = _normalize_books_source_value(payload.get("books_source") or payload.get("booksSource") or query.get("books_source") or query.get("booksSource"))
    if not input_rows:
        return {"received": 0, "saved": 0, "company_id": company_id, "financial_year": financial_year, "books_source": books_source, "rows": []}
    scoped_rows = [
        _tdsr_materialize_row(row, company_id, financial_year, books_source, index)
        for index, row in enumerate(input_rows)
        if isinstance(row, dict) and _tdsr_has_taxable_value(row)
    ]
    existing_index = next(
        (
            index
            for index, entry in enumerate(state["tdsReceivablesFinalRows"])
            if _books_text(entry.get("company_id") or entry.get("entity_id")) == company_id
            and _normalize_financial_year(entry.get("financial_year")) == financial_year
            and _normalize_books_source_value(entry.get("books_source")) == books_source
        ),
        -1,
    )
    entry_payload = {
        "company_id": company_id,
        "entity_id": company_id,
        "financial_year": financial_year,
        "books_source": books_source,
        "books_source_label": _tdsr_books_source_label(books_source) if books_source else "All Sources",
        "source_module": "26as_tds_receivables",
        "rows": scoped_rows,
        "row_count": len(scoped_rows),
        "cachedAt": datetime.utcnow().timestamp() * 1000,
    }
    if existing_index >= 0:
        state["tdsReceivablesFinalRows"][existing_index] = {
            **state["tdsReceivablesFinalRows"][existing_index],
            **entry_payload,
            "updatedAt": now_iso(),
        }
    else:
        state["tdsReceivablesFinalRows"].append(create_entity(entry_payload))
    persisted = _tdsr_select_entries(state, company_id, financial_year, books_source)
    return {
        "received": len(input_rows),
        "skipped": max(len(input_rows) - len(persisted), 0),
        "saved": len(persisted),
        "company_id": company_id,
        "financial_year": financial_year,
        "books_source": books_source,
        "rows": persisted,
    }


def _tdsr_section_map_payload(row: dict[str, Any], company_id: str, record_key: str) -> dict[str, Any]:
    return {
        "company_id": company_id,
        "entity_id": company_id,
        "record_key": record_key,
        "edox_id": _books_text(_tdsr_pick(row, ("edox_id", "edoxId", "EDOX ID", "Edox ID"))),
        "branch": _books_text(_tdsr_pick(row, ("branch", "Branch"))),
        "accounting_date": _books_text(_tdsr_pick(row, ("accounting_date", "transaction_date", "date"))),
        "voucher_type": _books_text(_tdsr_pick(row, ("voucher_type", "voucherType", "Voucher Type"))),
        "voucher_no": _books_text(_tdsr_pick(row, ("voucher_no", "voucherNo", "Voucher Number"))),
        "ref_type": _books_text(_tdsr_pick(row, ("ref_type", "refType", "Reference Type"))),
        "ref_no": _books_text(_tdsr_pick(row, ("ref_no", "refNo", "Reference Number"))),
        "party_name": _books_text(_tdsr_pick(row, ("party_name", "partyName", "Party Name"))),
        "party_tan": _books_text(_tdsr_pick(row, ("party_tan", "partyTan", "Party TAN", "party_pan", "partyPan", "Party PAN"))).upper(),
        "tds_ledger_name": _books_text(_tdsr_pick(row, ("tds_ledger_name", "tdsLedgerName", "TDS/TCS Ledger Name"))),
        "source": _tdsr_pick(row, ("source", "books_source", "data_source")),
        "books_source": _tdsr_pick(row, ("books_source", "data_source", "source")),
        "data_source": _tdsr_pick(row, ("data_source", "books_source", "source")),
        "taxable_value": _tdsr_amount(row, ("taxable_value", "taxableAmount", "mapped_taxable_value", "amount_paid_or_credited")),
        "tds_accounted": _tdsr_amount(row, ("tds_accounted", "tds_tcs_accounted", "tds_receivable_amount", "tds_deducted", "tds_amount")),
        "section_map": _books_text(_tdsr_pick(row, ("section_map", "section", "section_code", "manual_section"))).upper(),
        "section_map_status": "Manual" if _books_text(row.get("section_map_status") or row.get("status")).lower() == "manual" else "Auto",
        "remarks": _books_text(row.get("remarks")),
        "financial_year": _tdsr_financial_year(row),
        "month_bucket": _books_text(row.get("month_bucket") or row.get("month")),
        "month_label": _books_text(row.get("month_label")),
        "source_module": "26as_tds_receivables",
    }


def _tdsr_save_section_maps(state: dict[str, list[Any]], payload: dict[str, Any], query: Any, actor_id: str) -> dict[str, Any]:
    company_id = _tdsr_company_id(payload) or _tdsr_company_id(query)
    if not company_id:
        raise ValueError("Company/entity id is required to save TDS Receivables section maps.")
    input_rows = payload.get("rows") if isinstance(payload.get("rows"), list) else []
    inserted = 0
    updated = 0
    skipped = 0
    changed_rows: list[dict[str, Any]] = []
    for index, row in enumerate(input_rows):
        if not isinstance(row, dict):
            skipped += 1
            continue
        record_key = _tdsr_record_key(row, index)
        if not record_key:
            skipped += 1
            continue
        next_payload = _tdsr_section_map_payload(row, company_id, record_key)
        existing_index = next(
            (
                idx
                for idx, entry in enumerate(state["tdsReceivablesSectionMaps"])
                if _books_text(entry.get("company_id") or entry.get("entity_id")) == company_id
                and _books_text(entry.get("record_key")) == record_key
            ),
            -1,
        )
        if existing_index >= 0:
            before = deepcopy(state["tdsReceivablesSectionMaps"][existing_index])
            state["tdsReceivablesSectionMaps"][existing_index] = {
                **state["tdsReceivablesSectionMaps"][existing_index],
                **next_payload,
                "updatedAt": now_iso(),
            }
            changed_rows.append(state["tdsReceivablesSectionMaps"][existing_index])
            updated += 1
            push_audit(
                state,
                actor_id,
                "update",
                "tdsReceivablesSectionMap",
                state["tdsReceivablesSectionMaps"][existing_index]["id"],
                before,
                state["tdsReceivablesSectionMaps"][existing_index],
                {"clientId": company_id},
            )
            continue
        created = create_entity(next_payload)
        state["tdsReceivablesSectionMaps"].append(created)
        changed_rows.append(created)
        inserted += 1
        push_audit(state, actor_id, "create", "tdsReceivablesSectionMap", created["id"], None, created, {"clientId": company_id})
    rows = [
        row
        for row in state["tdsReceivablesSectionMaps"]
        if _books_text(row.get("company_id") or row.get("entity_id")) == company_id
    ]
    rows.sort(key=lambda row: _books_text(row.get("updatedAt") or row.get("createdAt")))
    return {"received": len(input_rows), "inserted": inserted, "updated": updated, "skipped": skipped, "rows": rows, "changed_rows": changed_rows}


def _tdsr_apply_without_expense_tags(state: dict[str, list[Any]], payload: dict[str, Any], query: Any) -> dict[str, Any]:
    company_id = _tdsr_company_id(payload) or _tdsr_company_id(query)
    if not company_id:
        raise ValueError("company_id is required")
    input_rows = payload.get("rows") if isinstance(payload.get("rows"), list) else []
    updated = 0
    inserted = 0
    skipped = 0
    for row in input_rows:
        if not isinstance(row, dict):
            skipped += 1
            continue
        record_key = _tdsr_record_key(row)
        matched = False
        for entry in state["tdsReceivablesFinalRows"]:
            if _books_text(entry.get("company_id") or entry.get("entity_id")) != company_id:
                continue
            rows = entry.get("rows") if isinstance(entry.get("rows"), list) else []
            for saved_row in rows:
                if isinstance(saved_row, dict) and _tdsr_record_key(saved_row) == record_key:
                    saved_row.update({key: value for key, value in row.items() if value not in (None, "")})
                    saved_row["updatedAt"] = now_iso()
                    matched = True
                    updated += 1
                    break
            if matched:
                entry["updatedAt"] = now_iso()
                break
        if not matched:
            materialized = _tdsr_materialize_row(row, company_id, _tdsr_financial_year(row), _tdsr_books_source(row))
            target_entry = next(
                (
                    entry
                    for entry in state["tdsReceivablesFinalRows"]
                    if _books_text(entry.get("company_id") or entry.get("entity_id")) == company_id
                    and _normalize_financial_year(entry.get("financial_year")) == _tdsr_financial_year(materialized)
                    and _normalize_books_source_value(entry.get("books_source")) == _tdsr_books_source(materialized)
                ),
                None,
            )
            if target_entry is None:
                target_entry = create_entity(
                    {
                        "company_id": company_id,
                        "entity_id": company_id,
                        "financial_year": _tdsr_financial_year(materialized),
                        "books_source": _tdsr_books_source(materialized),
                        "source_module": "26as_tds_receivables",
                        "rows": [],
                        "row_count": 0,
                    }
                )
                state["tdsReceivablesFinalRows"].append(target_entry)
            target_entry.setdefault("rows", []).append(materialized)
            target_entry["row_count"] = len(target_entry["rows"])
            target_entry["updatedAt"] = now_iso()
            inserted += 1
    return {"detail": "Saved", "received": len(input_rows), "inserted": inserted, "updated": updated, "skipped": skipped}


def _tdsr_chart_of_accounts_response(state: dict[str, list[Any]], request: Request) -> dict[str, Any]:
    company_id = _tdsr_company_id(request.query_params)
    view = request.query_params.get("view") or "all"
    search = _books_text(request.query_params.get("search")).lower()
    rows = []
    for row in _tdsr_select_entries(state, company_id):
        ledger_name = _books_text(row.get("tds_ledger_name") or row.get("nature_of_transaction_ledger_name") or row.get("party_name"))
        if not ledger_name:
            continue
        out = {
            "record_key": row.get("record_key"),
            "ledger_name": ledger_name,
            "Ledger Name": ledger_name,
            "books_ledger_name": ledger_name,
            "Books Ledger Name": ledger_name,
            "branch": row.get("branch"),
            "party_name": row.get("party_name"),
            "Party Name": row.get("party_name"),
            "pan": row.get("party_pan") or row.get("pan"),
            "PAN": row.get("party_pan") or row.get("pan"),
            "tan": row.get("party_tan") or row.get("tan"),
            "TAN": row.get("party_tan") or row.get("tan"),
            "category": "TDS Receivable",
            "source_module": "26as_tds_receivables",
        }
        haystack = " | ".join(_books_text(value).lower() for value in out.values())
        if search and search not in haystack:
            continue
        rows.append(out)
    mappings = [
        {
            "record_key": row.get("record_key"),
            "ledger_name": row.get("tds_ledger_name") or row.get("party_name"),
            "section": row.get("section_map"),
            "section_code": row.get("section_map"),
            "mapping_update": row.get("section_map_status") or "Manual",
            "branch": row.get("branch"),
        }
        for row in state["tdsReceivablesSectionMaps"]
        if not company_id or _books_text(row.get("company_id") or row.get("entity_id")) == company_id
    ]
    return {
        "ingestion_type": "chart_of_accounts",
        "view": view,
        "found": bool(rows or mappings),
        "rows": rows if view in {"all", "preview"} else [],
        "count": len(rows),
        "mappings": mappings if view in {"all", "mapping"} else [],
        "mapping_count": len(mappings),
    }


def _tdsr_export_response(state: dict[str, list[Any]], request: Request) -> Response:
    response = _tdsr_response(state, request)
    view = request.query_params.get("view") or response["filters"]["table"] or "deducted"
    export_format = _books_text(request.query_params.get("format") or "csv").lower()
    rows = response.get("rows") or []
    headers = [
        "Date",
        "Branch",
        "Voucher Type",
        "Voucher No",
        "Ref Type",
        "Ref No",
        "Party Name",
        "Party PAN",
        "Party TAN",
        "Ledger",
        "Section",
        "Taxable Value",
        "TDS Receivable",
        "Books Source",
        "Remarks",
    ]
    csv_body = "\n".join(
        [
            ",".join(headers),
            *[
                ",".join(
                    _csv_cell(value)
                    for value in [
                        row.get("accounting_date"),
                        row.get("branch"),
                        row.get("voucher_type"),
                        row.get("voucher_no"),
                        row.get("ref_type"),
                        row.get("ref_no"),
                        row.get("party_name"),
                        row.get("party_pan"),
                        row.get("party_tan"),
                        row.get("tds_ledger_name") or row.get("nature_of_transaction_ledger_name"),
                        row.get("section_map") or row.get("section"),
                        row.get("taxable_value"),
                        row.get("tds_accounted") or row.get("tds_receivable_amount"),
                        row.get("books_source"),
                        row.get("remarks"),
                    ]
                )
                for row in rows
            ],
        ]
    )
    as_xlsx = export_format == "xlsx"
    return Response(
        content=csv_body.encode("utf-8"),
        media_type="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet" if as_xlsx else "text/csv; charset=utf-8",
        headers={"Content-Disposition": f'attachment; filename="tds_receivables_{view}.{"xlsx" if as_xlsx else "csv"}"'},
    )


def _portal_payload_value(payload: dict[str, Any], *keys: str) -> Any:
    for key in keys:
        if key in payload and payload.get(key) not in (None, ""):
            return payload.get(key)
    return ""


def _portal_source_type(portal_type: Any) -> str:
    return "TRACES Portal" if _books_text(portal_type).upper() == "TRACES" else "Income Tax Portal"


def _portal_sync_batch_id(session_id: str) -> str:
    compact_time = re.sub(r"[^0-9]", "", now_iso())[:17]
    return f"SYNC-{compact_time}-{session_id[:8]}"


def _portal_resolve_client_year_id(state: dict[str, list[Any]], client_id: str, financial_year: str) -> str:
    normalized_fy = _normalize_financial_year(financial_year)
    for row in state["clientYears"]:
        if _books_text(row.get("clientId") or row.get("client_id")) == client_id and _normalize_financial_year(row.get("financialYear") or row.get("financial_year")) == normalized_fy:
            return _books_text(row.get("id"))
    return ""


def _portal_history_entry(session: dict[str, Any], actor_id: str) -> dict[str, Any]:
    return create_entity(
        {
            "session_id": session.get("id"),
            "sync_session_id": session.get("id"),
            "sync_batch_id": session.get("sync_batch_id"),
            "entity_id": session.get("entity_id"),
            "entity_name": session.get("entity_name"),
            "client_id": session.get("client_id"),
            "client_year_id": session.get("client_year_id"),
            "pan": session.get("pan"),
            "financial_year": session.get("financial_year"),
            "assessment_year": session.get("assessment_year"),
            "portal_type": session.get("portal_type"),
            "source_type": session.get("source_type"),
            "sync_date_time": now_iso(),
            "status": session.get("status"),
            "error_message": session.get("error_message") or "",
            "source_file_name": session.get("source_file_name") or "",
            "record_count": session.get("record_count") or 0,
            "actor_id": actor_id,
        }
    )


def _portal_append_history(state: dict[str, list[Any]], session: dict[str, Any], actor_id: str) -> None:
    state["form26ASSyncHistory"].append(_portal_history_entry(session, actor_id))


def _portal_parse_raw_text(raw_text: str) -> list[dict[str, Any]]:
    lines = [line.strip() for line in (raw_text or "").splitlines() if line.strip()]
    if lines and "TAN" in lines[0].upper() and "DEDUCTOR" in lines[0].upper():
        lines = lines[1:]
    today = datetime.utcnow().date().isoformat()
    rows: list[dict[str, Any]] = []
    for index, line in enumerate(lines):
        parts = [part.strip() for part in line.split("|")]
        rows.append(
            {
                "tan": (parts[0] if len(parts) > 0 and parts[0] else f"TAN00000{index}").upper(),
                "deductor_name": parts[1] if len(parts) > 1 and parts[1] else f"Deductor {index + 1}",
                "section_code": (parts[2] if len(parts) > 2 and parts[2] else "194C").upper(),
                "transaction_date": parts[3] if len(parts) > 3 and parts[3] else today,
                "booking_date": parts[4] if len(parts) > 4 and parts[4] else today,
                "amount_paid_or_credited": _num(parts[5] if len(parts) > 5 else 0),
                "tds_deducted": _num(parts[6] if len(parts) > 6 else 0),
                "tds_deposited": _num(parts[7] if len(parts) > 7 else 0),
                "quarter": parts[8] if len(parts) > 8 and parts[8] else "Q1",
                "status": "Preview Ready",
                "remarks": parts[9] if len(parts) > 9 else "",
                "raw_row": line,
            }
        )
    return rows


def _portal_session_from_payload(state: dict[str, list[Any]], payload: dict[str, Any]) -> dict[str, Any]:
    financial_year = _normalize_financial_year(_portal_payload_value(payload, "financial_year", "financialYear"))
    pan = _books_text(_portal_payload_value(payload, "pan", "panOrLoginId", "login_id", "loginId")).upper()
    if not financial_year:
        raise ValueError("Financial year is required")
    if not pan:
        raise ValueError("PAN / User ID is required")
    portal_type = _books_text(_portal_payload_value(payload, "portal_type", "portalType") or "TRACES").upper()
    client_id = _books_text(_portal_payload_value(payload, "client_id", "clientId"))
    client_year_id = _books_text(_portal_payload_value(payload, "client_year_id", "clientYearId")) or _portal_resolve_client_year_id(state, client_id, financial_year)
    entity_id = _books_text(_portal_payload_value(payload, "entity_id", "entityId")) or client_id
    session = create_entity(
        {
            "entity_id": entity_id,
            "entity_name": _books_text(_portal_payload_value(payload, "entity_name", "entityName")),
            "client_id": client_id,
            "client_year_id": client_year_id,
            "pan": pan,
            "financial_year": financial_year,
            "assessment_year": _books_text(_portal_payload_value(payload, "assessment_year", "assessmentYear")) or _assessment_year_from_fy(financial_year),
            "portal_type": portal_type,
            "source_type": _portal_source_type(portal_type),
            "status": "Login Required",
            "sync_date_time": now_iso(),
            "error_message": "",
            "source_file_name": "",
            "record_count": 0,
        }
    )
    session["sync_batch_id"] = _portal_sync_batch_id(session["id"])
    return session


def _portal_store_consent_and_credential(state: dict[str, list[Any]], session: dict[str, Any], payload: dict[str, Any], actor_id: str) -> None:
    state["portalConsents"].append(
        create_entity(
            {
                "session_id": session.get("id"),
                "sync_batch_id": session.get("sync_batch_id"),
                "client_id": session.get("client_id"),
                "entity_id": session.get("entity_id"),
                "pan": session.get("pan"),
                "portal_type": session.get("portal_type"),
                "consent": True,
                "consented_at": now_iso(),
                "actor_id": actor_id,
            }
        )
    )
    password = _books_text(payload.get("password"))
    save_credentials = bool(payload.get("save_credentials") or payload.get("saveCredentials"))
    if not save_credentials or not password:
        return
    credential = create_entity(
        {
            "connectionId": session.get("id"),
            "connection_id": session.get("id"),
            "session_id": session.get("id"),
            "client_id": session.get("client_id"),
            "entity_id": session.get("entity_id"),
            "panOrLoginId": session.get("pan"),
            "pan_or_login_id": session.get("pan"),
            "portal_type": session.get("portal_type"),
            "encrypted_password": base64.b64encode(password.encode("utf-8")).decode("ascii"),
            "consent": True,
            "saved_at": now_iso(),
        }
    )
    state["portalCredentialVault"].append(credential)
    push_audit(state, actor_id, "PORTAL_CREDENTIAL_SAVED", "PortalCredential", credential["id"], None, credential, {"clientId": session.get("client_id")})


def _portal_set_session_status(session: dict[str, Any], status_value: str, error_message: str = "") -> None:
    session["status"] = status_value if status_value in FORM26AS_PORTAL_STATUSES else status_value
    session["error_message"] = error_message
    session["updatedAt"] = now_iso()


def _portal_progress_session(state: dict[str, list[Any]], session: dict[str, Any], payload: dict[str, Any], actor_id: str) -> dict[str, Any]:
    step = _books_text(payload.get("step")).lower()
    if step not in {"login", "otp", "captcha", "download"}:
        raise ValueError("Unsupported sync step")
    before = deepcopy(session)
    if step == "login":
        next_status = "CAPTCHA Required" if _books_text(session.get("portal_type")).upper() == "TRACES" else "OTP Required"
        _portal_set_session_status(session, next_status)
    elif step == "otp":
        otp = _books_text(payload.get("otp"))
        if len(otp) < 4:
            _portal_set_session_status(session, "Retry Required", "OTP failure")
        else:
            _portal_set_session_status(session, "CAPTCHA Required")
    elif step == "captcha":
        captcha = _books_text(payload.get("captcha"))
        if len(captcha) < 4:
            _portal_set_session_status(session, "Retry Required", "CAPTCHA failure")
        else:
            _portal_set_session_status(session, "Downloading")
    elif step == "download":
        _portal_set_session_status(session, "Parsing")
    _portal_append_history(state, session, actor_id)
    push_audit(state, actor_id, "PORTAL_SYNC_STEP", "Form26ASSyncSession", session["id"], before, session, {"clientId": session.get("client_id")})
    return session


def _portal_rows_for_batch(state: dict[str, list[Any]], sync_batch_id: str) -> list[dict[str, Any]]:
    return [row for row in state["form26ASData"] if _books_text(row.get("sync_batch_id")) == _books_text(sync_batch_id)]


def _portal_attach_and_parse_file(
    state: dict[str, list[Any]],
    session: dict[str, Any],
    file_name: str,
    raw_text: str,
    source_type: str,
    actor_id: str,
) -> dict[str, Any]:
    parsed_rows = _portal_parse_raw_text(raw_text)
    timestamp = now_iso()
    source_file = create_entity(
        {
            "session_id": session.get("id"),
            "sync_batch_id": session.get("sync_batch_id"),
            "entity_id": session.get("entity_id"),
            "client_id": session.get("client_id"),
            "pan": session.get("pan"),
            "financial_year": session.get("financial_year"),
            "source_file_name": file_name,
            "source_type": source_type,
            "raw_text": raw_text,
            "content_type": "application/pdf" if file_name.lower().endswith(".pdf") else "text/plain",
        }
    )
    state["form26ASSourceFiles"].append(source_file)
    before = deepcopy(session)
    session["source_file_name"] = file_name
    session["record_count"] = len(parsed_rows)
    _portal_set_session_status(session, "Preview Ready" if parsed_rows else "Failed", "" if parsed_rows else "No 26AS rows parsed")
    state["form26ASData"] = [
        row
        for row in state["form26ASData"]
        if not (_books_text(row.get("sync_batch_id")) == _books_text(session.get("sync_batch_id")) and _books_text(row.get("save_state") or "Saved") == "Preview")
    ]
    saved_rows: list[dict[str, Any]] = []
    for row in parsed_rows:
        saved_row = create_entity(
            {
                "entity_id": session.get("entity_id"),
                "entity_name": session.get("entity_name"),
                "client_id": session.get("client_id"),
                "client_year_id": session.get("client_year_id"),
                "pan": session.get("pan"),
                "financial_year": session.get("financial_year"),
                "assessment_year": session.get("assessment_year"),
                "source_type": source_type,
                "source_file_name": file_name,
                "sync_batch_id": session.get("sync_batch_id"),
                "tan": row.get("tan"),
                "deductor_name": row.get("deductor_name"),
                "section_code": row.get("section_code"),
                "transaction_date": row.get("transaction_date"),
                "booking_date": row.get("booking_date"),
                "amount_paid_or_credited": row.get("amount_paid_or_credited"),
                "tds_deducted": row.get("tds_deducted"),
                "tds_deposited": row.get("tds_deposited"),
                "quarter": row.get("quarter"),
                "status": row.get("status"),
                "remarks": row.get("remarks"),
                "raw_row": row.get("raw_row"),
                "save_state": "Preview",
                "created_at": timestamp,
                "updated_at": timestamp,
            }
        )
        saved_rows.append(saved_row)
        state["form26ASData"].append(saved_row)
    state["uploadedDocuments"].append(
        create_entity(
            {
                "clientId": session.get("client_id"),
                "clientYearId": session.get("client_year_id"),
                "name": file_name,
                "type": "26AS",
                "sourceTag": "Manual Upload" if source_type == "Manual Upload" else "Portal Download",
                "version": 1,
                "archived": False,
                "fileSize": len(raw_text.encode("utf-8")),
                "sync_batch_id": session.get("sync_batch_id"),
            }
        )
    )
    _portal_append_history(state, session, actor_id)
    push_audit(state, actor_id, "PORTAL_SYNC_PARSED", "Form26ASSyncSession", session["id"], before, session, {"clientId": session.get("client_id")})
    return {"session": session, "parsedRows": saved_rows, "sourceFile": source_file}


def _portal_preview_response(state: dict[str, list[Any]], request: Request) -> dict[str, Any]:
    query = request.query_params
    rows = list(state["form26ASData"])
    financial_year = _normalize_financial_year(query.get("financial_year") or query.get("financialYear"))
    entity_id = _books_text(query.get("entity_id") or query.get("entityId"))
    tan = _books_text(query.get("tan")).upper()
    section_code = _books_text(query.get("section_code") or query.get("sectionCode")).upper()
    search = _books_text(query.get("search")).lower()
    if financial_year:
        rows = [row for row in rows if _normalize_financial_year(row.get("financial_year") or row.get("financialYear")) == financial_year]
    if entity_id:
        rows = [
            row
            for row in rows
            if entity_id
            in {
                _books_text(row.get("entity_id") or row.get("entityId")),
                _books_text(row.get("client_id") or row.get("clientId")),
            }
        ]
    if tan:
        rows = [row for row in rows if _books_text(row.get("tan")).upper() == tan]
    if section_code:
        rows = [row for row in rows if _books_text(row.get("section_code") or row.get("section")).upper() == section_code]
    if search:
        rows = [
            row
            for row in rows
            if any(
                search in _books_text(row.get(key)).lower()
                for key in ("deductor_name", "tan", "section_code", "transaction_date", "booking_date", "remarks", "source_file_name")
            )
        ]
    sort_by = _books_text(query.get("sortBy") or query.get("sort_by") or "transaction_date")
    sort_order = _books_text(query.get("sortOrder") or query.get("sort_order") or "desc").lower()
    numeric_fields = {"amount_paid_or_credited", "tds_deducted", "tds_deposited"}
    rows.sort(
        key=lambda row: _num(row.get(sort_by)) if sort_by in numeric_fields else _books_text(row.get(sort_by)),
        reverse=sort_order == "desc",
    )
    try:
        page = max(1, int(query.get("page") or 1))
    except (TypeError, ValueError):
        page = 1
    try:
        page_size = min(500, max(1, int(query.get("pageSize") or query.get("page_size") or 50)))
    except (TypeError, ValueError):
        page_size = 50
    total = len(rows)
    offset = (page - 1) * page_size
    return {"rows": rows[offset : offset + page_size], "total": total, "page": page, "pageSize": page_size}


def _portal_save_batch(state: dict[str, list[Any]], sync_batch_id: str, actor_id: str) -> dict[str, Any]:
    rows = _portal_rows_for_batch(state, sync_batch_id)
    if not rows:
        raise ValueError("No 26AS rows found for sync batch")
    missing_required = [
        key
        for key in ("entity_id", "client_id", "pan", "financial_year", "assessment_year")
        if not _books_text(rows[0].get(key))
    ]
    if missing_required:
        raise ValueError(f"Missing required fields before save: {', '.join(missing_required)}")
    timestamp = now_iso()
    for row in rows:
        row["status"] = "Saved"
        row["save_state"] = "Saved"
        row["updated_at"] = timestamp
        row["updatedAt"] = timestamp
    session = next((item for item in state["form26ASSyncSessions"] if _books_text(item.get("sync_batch_id")) == _books_text(sync_batch_id)), None)
    before = deepcopy(session) if session else None
    if session:
        session["record_count"] = len(rows)
        _portal_set_session_status(session, "Saved")
        _portal_append_history(state, session, actor_id)
    result = {"syncBatchId": sync_batch_id, "sync_batch_id": sync_batch_id, "status": "Saved", "recordsSaved": len(rows)}
    push_audit(
        state,
        actor_id,
        "FORM26AS_SAVE",
        "Form26ASData",
        sync_batch_id,
        before,
        {"session": session, "rows": len(rows)},
        {"clientId": rows[0].get("client_id")},
    )
    return result


def _portal_download_response(state: dict[str, list[Any]], sync_batch_id: str, format_value: str) -> Response:
    rows = _portal_rows_for_batch(state, sync_batch_id)
    if not rows:
        return _error(status.HTTP_404_NOT_FOUND, "No 26AS rows found for sync batch")
    first = rows[0]
    normalized_format = _books_text(format_value or "xlsx").lower()
    safe_entity = re.sub(r"[^A-Za-z0-9]+", "_", _books_text(first.get("entity_name") or first.get("pan") or "ENTITY")).strip("_") or "ENTITY"
    if normalized_format == "pdf":
        body = "\n".join(
            [
                "Form 26AS Export",
                f"Entity: {first.get('entity_name') or ''}",
                f"PAN: {first.get('pan') or ''}",
                f"Financial Year: {first.get('financial_year') or ''}",
                "",
                *[
                    " | ".join(
                        _books_text(value)
                        for value in [
                            row.get("tan"),
                            row.get("deductor_name"),
                            row.get("section_code"),
                            row.get("transaction_date"),
                            row.get("amount_paid_or_credited"),
                            row.get("tds_deducted"),
                            row.get("tds_deposited"),
                            row.get("status"),
                        ]
                    )
                    for row in rows
                ],
            ]
        )
        return Response(
            content=body.encode("utf-8"),
            media_type="application/pdf",
            headers={"Content-Disposition": f'attachment; filename="26AS_{first.get("financial_year")}_{safe_entity}.pdf"'},
        )
    headers = [
        "TAN",
        "Deductor Name",
        "Section",
        "Transaction Date",
        "Booking Date",
        "Amount Paid/Credited",
        "TDS Deducted",
        "TDS Deposited",
        "Quarter",
        "Status",
        "Remarks",
        "Source File",
    ]
    csv_body = "\n".join(
        [
            ",".join(headers),
            *[
                ",".join(
                    _csv_cell(value)
                    for value in [
                        row.get("tan"),
                        row.get("deductor_name"),
                        row.get("section_code"),
                        row.get("transaction_date"),
                        row.get("booking_date"),
                        row.get("amount_paid_or_credited"),
                        row.get("tds_deducted"),
                        row.get("tds_deposited"),
                        row.get("quarter"),
                        row.get("status"),
                        row.get("remarks"),
                        row.get("source_file_name"),
                    ]
                )
                for row in rows
            ],
        ]
    )
    return Response(
        content=csv_body.encode("utf-8"),
        media_type="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
        headers={"Content-Disposition": f'attachment; filename="26AS_{first.get("financial_year")}_{safe_entity}.xlsx"'},
    )


def _portal_source_file(state: dict[str, list[Any]], sync_batch_id: str) -> dict[str, Any] | None:
    matches = [row for row in state["form26ASSourceFiles"] if _books_text(row.get("sync_batch_id")) == _books_text(sync_batch_id)]
    matches.sort(key=lambda row: _books_text(row.get("updatedAt") or row.get("createdAt")), reverse=True)
    return matches[0] if matches else None


def _portal_create_automation_run(state: dict[str, list[Any]], payload: dict[str, Any], actor_id: str) -> dict[str, Any]:
    session_id = _books_text(payload.get("session_id") or payload.get("sessionId"))
    session = find_by_id(state["form26ASSyncSessions"], session_id) if session_id else None
    run = create_entity(
        {
            "session_id": session_id,
            "sync_batch_id": (session or {}).get("sync_batch_id"),
            "portal_type": _books_text(payload.get("portal_type") or payload.get("portalType") or (session or {}).get("portal_type") or "TRACES").upper(),
            "pan": _books_text(payload.get("pan") or (session or {}).get("pan")).upper(),
            "financial_year": _normalize_financial_year(payload.get("financial_year") or payload.get("financialYear") or (session or {}).get("financial_year")),
            "assessment_year": _books_text(payload.get("assessment_year") or payload.get("assessmentYear") or (session or {}).get("assessment_year")),
            "status": "Manual Upload Required",
            "message": "Portal browser automation must run through the workstation agent. Continue with manual upload fallback from this screen.",
            "error": "",
            "debugPath": "",
            "actor_id": actor_id,
        }
    )
    state["portalAutomationRuns"].append(run)
    push_audit(state, actor_id, "PORTAL_AUTOMATION_STARTED", "PortalAutomationRun", run["id"], None, run, {"clientId": (session or {}).get("client_id")})
    return run


def _portal_update_automation_run(state: dict[str, list[Any]], run: dict[str, Any], payload: dict[str, Any], action: str, actor_id: str) -> dict[str, Any]:
    before = deepcopy(run)
    session = find_by_id(state["form26ASSyncSessions"], _books_text(run.get("session_id")))
    if action == "otp":
        if len(_books_text(payload.get("otp"))) < 4:
            run["status"] = "Failed"
            run["error"] = "OTP failure"
            if session:
                _portal_set_session_status(session, "Retry Required", "OTP failure")
        else:
            run["status"] = "CAPTCHA Required"
            run["error"] = ""
            if session:
                _portal_set_session_status(session, "CAPTCHA Required")
    elif action == "captcha":
        if len(_books_text(payload.get("captcha"))) < 4:
            run["status"] = "Failed"
            run["error"] = "CAPTCHA failure"
            if session:
                _portal_set_session_status(session, "Retry Required", "CAPTCHA failure")
        else:
            run["status"] = "Manual Upload Required"
            run["error"] = ""
            run["message"] = "CAPTCHA accepted in workflow state. Use manual upload fallback unless the workstation agent downloads the file."
            if session:
                _portal_set_session_status(session, "Manual Upload Required")
    run["updatedAt"] = now_iso()
    if session:
        _portal_append_history(state, session, actor_id)
    push_audit(state, actor_id, "PORTAL_AUTOMATION_UPDATED", "PortalAutomationRun", run["id"], before, run, {"clientId": (session or {}).get("client_id")})
    return run


def _data_standardized_record(row: dict[str, Any]) -> dict[str, Any]:
    financial_year = _normalize_financial_year(row.get("financialYear") or row.get("financial_year"))
    assessment_year = _normalize_financial_year(row.get("assessmentYear") or row.get("assessment_year")) or _assessment_year_from_fy(financial_year)
    return {
        **row,
        "clientId": _books_text(row.get("clientId") or row.get("client_id")),
        "clientYearId": _books_text(row.get("clientYearId") or row.get("client_year_id")),
        "pan": _profile_pan(row.get("pan") or row.get("party_pan")),
        "tan": _profile_pan(row.get("tan") or row.get("party_tan")),
        "section": _books_text(row.get("section") or row.get("section_code") or row.get("classification")).upper(),
        "deductorName": _books_text(row.get("deductorName") or row.get("deductor_name") or row.get("party_name") or row.get("collector_name")),
        "amountPaidCredited": _num(row.get("amountPaidCredited") or row.get("amount_paid_or_credited") or row.get("total_invoice_amount") or row.get("amount")),
        "tdsDeducted": _num(row.get("tdsDeducted") or row.get("tds_deducted") or row.get("tds_payable_amount") or row.get("tax_collected") or row.get("tax")),
        "tdsDeposited": _num(row.get("tdsDeposited") or row.get("tds_deposited") or row.get("tds_receivable_amount") or row.get("deposited") or row.get("tcs_deposited")),
        "transactionDate": _date_key(row.get("transactionDate") or row.get("transaction_date") or row.get("accounting_date") or row.get("invoice_date") or row.get("date")),
        "financialYear": financial_year,
        "assessmentYear": assessment_year,
        "invoiceNo": _books_text(row.get("invoice_no") or row.get("invoiceNo")),
        "voucherNo": _books_text(row.get("voucher_no") or row.get("voucherNo")),
        "narration": _books_text(row.get("narration") or row.get("remarks")),
        "quarter": _books_text(row.get("quarter")),
    }


def _data_validation_errors(row: dict[str, Any]) -> list[str]:
    errors: list[str] = []
    if not row.get("financialYear"):
        errors.append("Missing financial year")
    if not row.get("assessmentYear"):
        errors.append("Missing assessment year")
    if not row.get("clientId"):
        errors.append("Missing client id")
    return errors


def _data_import_records(state: dict[str, list[Any]], payload: dict[str, Any], actor_id: str) -> dict[str, Any]:
    form26as_records = payload.get("form26asRecords") if isinstance(payload.get("form26asRecords"), list) else []
    books_records = payload.get("booksRecords") if isinstance(payload.get("booksRecords"), list) else []
    standardized_26as = [_data_standardized_record(row if isinstance(row, dict) else {}) for row in form26as_records]
    standardized_books = [_data_standardized_record(row if isinstance(row, dict) else {}) for row in books_records]
    errors: list[dict[str, Any]] = []
    for index, row in enumerate(standardized_26as):
        row_errors = _data_validation_errors(row)
        if row_errors:
            errors.append({"index": index, "source": "26AS", "errors": row_errors})
    for index, row in enumerate(standardized_books):
        row_errors = _data_validation_errors(row)
        if row_errors:
            errors.append({"index": index, "source": "Books", "errors": row_errors})
    made26 = [create_entity(row) for row in standardized_26as]
    made_books = [create_entity(row) for row in standardized_books]
    state["form26asRecords"].extend(made26)
    state["booksRecords"].extend(made_books)
    first = made26[0] if made26 else (made_books[0] if made_books else {})
    batch = create_entity(
        {
            "clientId": first.get("clientId") or "unknown",
            "clientYearId": first.get("clientYearId") or "unknown",
            "documentId": "import-batch",
            "status": "Error" if errors else "Validated",
            "errorCount": len(errors),
            "duplicateCount": 0,
        }
    )
    state["importBatches"].append(batch)
    result = {"made26": made26, "madeBooks": made_books, "errors": errors, "batch": batch}
    push_audit(state, actor_id, "IMPORT_DATA", "ImportBatch", "bulk", None, {"count26AS": len(made26), "countBooks": len(made_books), "errors": errors})
    return result


def _data_preview_form26as_row(row: dict[str, Any]) -> dict[str, Any]:
    raw = row.get("raw") if isinstance(row.get("raw"), dict) else {}
    part = row.get("source_type") or "PART-I"
    taxable_amount = _num(row.get("grossAmount"))
    tds_amount = _num(row.get("tdsAmount"))
    deposited_amount = _first_amount(raw, ("tds_deposited", "tcs_deposited", "deposited"))
    return {
        "id": row.get("id"),
        "source": "Data Dock 26AS",
        "part": part,
        "clientId": raw.get("clientId") or raw.get("client_id"),
        "clientYearId": raw.get("clientYearId") or raw.get("client_year_id"),
        "entity_id": raw.get("entity_id"),
        "financial_year": row.get("financialYear") or raw.get("financial_year"),
        "assessment_year": row.get("assessmentYear") or raw.get("assessment_year"),
        "pan": row.get("pan") or raw.get("pan"),
        "tan": row.get("tan"),
        "tan_of_deductor": row.get("tan") if part == "PART-I" else "",
        "tan_of_collector": row.get("tan") if part == "PART-VI" else "",
        "deductor_name": row.get("deductorName"),
        "collector_name": row.get("deductorName"),
        "deductorName": row.get("deductorName"),
        "name_of_deductor": row.get("deductorName") if part == "PART-I" else "",
        "name_of_collector": row.get("deductorName") if part == "PART-VI" else "",
        "section": row.get("section") or "-",
        "section_code": row.get("section") or "-",
        "amount_paid_or_credited": taxable_amount,
        "amount_paid_or_debited": taxable_amount,
        "taxableAmount": taxable_amount,
        "amountPaidCredited": taxable_amount,
        "tds_deducted": tds_amount,
        "tax_collected": tds_amount,
        "tdsDeducted": tds_amount,
        "tds_deposited": deposited_amount,
        "tcs_deposited": deposited_amount,
        "transaction_date": row.get("transactionDate") or "-",
        "quarter": raw.get("quarter") or row.get("transactionDate") or "-",
        "raw": raw,
    }


def _data_preview_books_row(row: dict[str, Any]) -> dict[str, Any]:
    raw = row.get("raw") if isinstance(row.get("raw"), dict) else {}
    return {
        "id": row.get("id"),
        "source": "Books",
        "clientId": raw.get("clientId") or raw.get("client_id"),
        "clientYearId": raw.get("clientYearId") or raw.get("client_year_id"),
        "entity_id": raw.get("entity_id"),
        "financial_year": row.get("financialYear") or raw.get("financial_year"),
        "assessment_year": row.get("assessmentYear") or raw.get("assessment_year"),
        "pan": row.get("pan") or raw.get("party_pan"),
        "tan": row.get("tan") or raw.get("party_tan"),
        "deductorName": row.get("partyName"),
        "party_name": row.get("partyName"),
        "section": row.get("section") or "-",
        "section_code": row.get("section") or "-",
        "taxableAmount": _num(row.get("grossAmount")),
        "amountPaidCredited": _num(row.get("grossAmount")),
        "tdsDeducted": _num(row.get("tdsAmount")),
        "tds_deducted": _num(row.get("tdsAmount")),
        "transaction_date": row.get("date") or "-",
        "quarter": row.get("date") or "-",
        "voucherNo": row.get("voucherNo"),
        "voucherType": row.get("voucherType"),
        "raw": raw,
    }


def _data_preview_response(state: dict[str, list[Any]], request: Request) -> dict[str, Any]:
    scope = _taxbridge_scope(state, request.query_params)
    books_rows, dock_rows = _taxbridge_source_rows(state, scope)
    form26as = [_data_preview_form26as_row(row) for row in dock_rows]
    books = [_data_preview_books_row(row) for row in books_rows]
    form26as.sort(key=lambda row: _books_text(row.get("transaction_date")), reverse=True)
    books.sort(key=lambda row: _books_text(row.get("transaction_date")), reverse=True)
    return {
        "form26as": form26as,
        "books": books,
        "books_meta": {
            "requested_source": scope.get("booksSource"),
            "resolved_source": "platform_26as_state" if books else "tds_receivables_none",
            "books_count": len(books),
        },
    }


def _demo_scope(state: dict[str, list[Any]], payload: dict[str, Any]) -> dict[str, str]:
    scope = _taxbridge_scope(state, payload)
    if not scope.get("clientId") and scope.get("entityId"):
        client = _taxbridge_find_client(state, scope.get("entityId"))
        if client:
            scope["clientId"] = _books_text(client.get("id"))
    if not scope.get("clientYearId") and scope.get("clientId") and scope.get("financialYear"):
        scope["clientYearId"] = _portal_resolve_client_year_id(state, scope["clientId"], scope["financialYear"])
    if not scope.get("assessmentYear") and scope.get("financialYear"):
        scope["assessmentYear"] = _assessment_year_from_fy(scope["financialYear"])
    return scope


def _demo_generate_books(state: dict[str, list[Any]], payload: dict[str, Any], actor_id: str) -> dict[str, Any]:
    scope = _demo_scope(state, payload)
    if not scope.get("clientId"):
        raise ValueError("Unable to resolve client scope for demo generation")
    if not scope.get("financialYear"):
        raise ValueError("Unable to resolve financial year for demo generation")
    if not scope.get("clientYearId"):
        year = create_entity(
            {
                "clientId": scope["clientId"],
                "financialYear": scope["financialYear"],
                "assessmentYear": scope.get("assessmentYear") or _assessment_year_from_fy(scope["financialYear"]),
                "status": "Not Started",
            }
        )
        state["clientYears"].append(year)
        scope["clientYearId"] = year["id"]
        scope["assessmentYear"] = year.get("assessmentYear") or scope.get("assessmentYear")
    try:
        max_rows = int(payload.get("maxRows") or payload.get("max_rows") or 50)
    except (TypeError, ValueError):
        max_rows = 50
    max_rows = min(500, max(1, max_rows))
    overwrite = payload.get("overwrite") is not False
    auto_run = payload.get("auto_run_reconciliation") is not False and payload.get("autoRunReconciliation") is not False
    backend_scope = _resolve_client_year_scope(state, scope["clientId"], scope.get("clientYearId", ""), scope["financialYear"])
    source_rows = [
        _taxbridge_dock_row(row, scope, "PART-I")
        for row in state["form26ASData"]
        if _form26as_matches_scope(row, backend_scope, scope.get("entityId", ""))
    ][:max_rows]
    if not source_rows:
        raise ValueError("No saved 26AS rows found for selected scope")
    removed_existing = 0
    if overwrite:
        before = len(state["booksDataEntries"])
        state["booksDataEntries"] = [
            row
            for row in state["booksDataEntries"]
            if not _matches_books_scope(row, backend_scope, scope.get("entityId", ""))
        ]
        removed_existing = before - len(state["booksDataEntries"])
    created_rows: list[dict[str, Any]] = []
    for index, source in enumerate(source_rows):
        gross = max(_num(source.get("grossAmount")), _num(source.get("tdsAmount")) * 10, 1000)
        tds = _num(source.get("tdsAmount"))
        taxable = round(gross * 0.82, 2)
        gst = round(gross * 0.12, 2)
        row = create_entity(
            {
                "clientId": scope["clientId"],
                "clientYearId": scope.get("clientYearId"),
                "entity_id": scope.get("entityId"),
                "entity_name": payload.get("entityName") or payload.get("entity_name") or "",
                "financial_year": scope["financialYear"],
                "assessment_year": scope.get("assessmentYear") or _assessment_year_from_fy(scope["financialYear"]),
                "source_tag": "AUTO_DEMO_GENERATOR",
                "data_source": "edox_books",
                "scenario_index": index + 1,
                "demo_scenario": "exact_match",
                "accounting_date": source.get("transactionDate") or now_iso()[:10],
                "voucher_type": "Journal",
                "voucher_no": f"JV-{index + 1:04d}",
                "invoice_date": source.get("transactionDate") or now_iso()[:10],
                "invoice_no": f"INV-{index + 1:05d}",
                "party_name": source.get("deductorName"),
                "party_pan": source.get("pan"),
                "party_tan": source.get("tan"),
                "party_accounts_classification": "Trade Payables",
                "party_head_classification": "Operations",
                "books_ledger_name": f"{source.get('deductorName') or 'Deductor'} Ledger",
                "expense_accounts_classification": "Direct Expense",
                "expense_head_classification": source.get("section"),
                "section": source.get("section"),
                "taxable_value": taxable,
                "gst_amount": gst,
                "other": round(gross - taxable - gst, 2),
                "total_invoice_amount": round(gross, 2),
                "tds_payable_amount": round(tds, 2),
                "tds_receivable_amount": round(tds, 2),
                "narration": "Auto generated from uploaded 26AS data",
            }
        )
        state["booksDataEntries"].append(row)
        created_rows.append(row)
    selected_year = find_by_id(state["clientYears"], scope.get("clientYearId", ""))
    if selected_year:
        selected_year["status"] = "Matching"
        selected_year["updatedAt"] = now_iso()
    outcome: dict[str, Any] = {
        "demoProfile": payload.get("demo_profile") or payload.get("demoProfile") or "showcase",
        "scope": scope,
        "source26Rows": len(source_rows),
        "normalized26Rows": len(source_rows),
        "targetBaseRows": len(source_rows),
        "usedBaseRows": len(source_rows),
        "createdBooksRows": len(created_rows),
        "removedExistingBooksRows": removed_existing,
        "scenarioCounts": {"exact_match": len(created_rows)},
    }
    push_audit(state, actor_id, "BOOKS_DEMO_DATA_GENERATED", "BooksData", f"{scope['clientId']}::{scope.get('clientYearId')}", None, outcome, {"clientId": scope["clientId"], "clientYearId": scope.get("clientYearId")})
    if not auto_run:
        return {**outcome, "reconciliationRun": None}
    run = create_entity(
        {
            "clientId": scope["clientId"],
            "clientYearId": scope.get("clientYearId"),
            "financialYear": scope["financialYear"],
            "assessmentYear": scope.get("assessmentYear"),
            "initiatedBy": actor_id,
            "status": "Completed",
            "startedAt": now_iso(),
            "completedAt": now_iso(),
        }
    )
    matches, mismatches = _run_simple_reconciliation(state, scope, run["id"])
    run.update(
        {
            "total26Rows": len(source_rows),
            "totalBooksRows": len(created_rows),
            "matchedCount": len(matches),
            "mismatchCount": len(mismatches),
            "matchPercentage": round((len(matches) / max(len(created_rows), 1)) * 100, 2),
        }
    )
    state["reconciliationRuns"].append(run)
    state["matchResults"].extend(matches)
    state["mismatches"].extend(mismatches)
    push_audit(state, actor_id, "RUN_RECONCILIATION", "ReconciliationRun", run["id"], None, run, {"clientId": scope["clientId"], "clientYearId": scope.get("clientYearId")})
    return {**outcome, "reconciliationRun": run}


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


@router.post("/data/upload", status_code=status.HTTP_201_CREATED)
def upload_data_documents(
    request: Request,
    files: list[UploadFile] | None = File(None),
    clientId: str = Form(""),
    clientYearId: str = Form(""),
    type: str = Form("Support"),
    sourceTag: str = Form("Manual Upload"),
    version: str = Form("1"),
    linkedMismatchId: str = Form(""),
    db: Session = Depends(get_db),
) -> list[dict[str, Any]]:
    uploaded_files = files or []
    state = load_state(db)
    docs: list[dict[str, Any]] = []
    try:
        parsed_version = int(version or 1)
    except (TypeError, ValueError):
        parsed_version = 1
    for index, file in enumerate(uploaded_files):
        content = file.file.read()
        doc = create_entity(
            {
                "clientId": clientId,
                "clientYearId": clientYearId,
                "name": file.filename or f"upload-{index + 1}",
                "type": type or "Support",
                "sourceTag": sourceTag or "Manual Upload",
                "version": parsed_version,
                "archived": False,
                "linkedMismatchId": linkedMismatchId or None,
                "fileSize": len(content),
                "ordinal": index + 1,
            }
        )
        docs.append(doc)
        state["uploadedDocuments"].append(doc)
        push_audit(state, _actor_id(request), "UPLOAD_DOC", "UploadedDocument", doc["id"], None, doc, {"clientId": clientId, "clientYearId": clientYearId})
    save_state(db, state)
    db.commit()
    return docs


@router.post("/data/import", status_code=status.HTTP_201_CREATED)
def import_data_records(
    request: Request,
    payload: dict[str, Any] | None = None,
    db: Session = Depends(get_db),
) -> dict[str, Any]:
    state = load_state(db)
    result = _data_import_records(state, payload or {}, _actor_id(request))
    save_state(db, state)
    db.commit()
    return result


@router.get("/data/import-history")
def get_data_import_history(db: Session = Depends(get_db)) -> dict[str, Any]:
    state = load_state(db)
    return {"batches": state["importBatches"], "documents": state["uploadedDocuments"]}


@router.get("/data/preview")
def get_data_preview(request: Request, db: Session = Depends(get_db)) -> dict[str, Any]:
    return _data_preview_response(load_state(db), request)


@router.post("/demo/books/generate", status_code=status.HTTP_201_CREATED)
def generate_demo_books_data(
    request: Request,
    payload: dict[str, Any] | None = None,
    db: Session = Depends(get_db),
) -> Any:
    state = load_state(db)
    try:
        result = _demo_generate_books(state, payload or {}, _actor_id(request))
    except ValueError as error:
        return _error(status.HTTP_400_BAD_REQUEST, str(error))
    save_state(db, state)
    db.commit()
    return result


@router.get("/data-dock/books/template")
def download_books_template(request: Request) -> Response:
    return _books_template_response(str(request.query_params.get("format") or "csv"))


@router.post("/data-dock/books/upload-preview", status_code=status.HTTP_201_CREATED)
def upload_books_preview(
    request: Request,
    file: UploadFile | None = File(None),
    clientId: str = Form(""),
    clientYearId: str = Form(""),
    entity_id: str = Form(""),
    entity_name: str = Form(""),
    financial_year: str = Form(""),
    assessment_year: str = Form(""),
    preview_session_id: str = Form(""),
    data_source: str = Form(""),
    books_source: str = Form(""),
    db: Session = Depends(get_db),
) -> Any:
    if not file:
        return _error(status.HTTP_400_BAD_REQUEST, "Books file is required")
    state = load_state(db)
    try:
        rows = _parse_books_upload_rows(file, data_source or books_source or "edox_books")
    except Exception as error:
        return _error(status.HTTP_400_BAD_REQUEST, str(error) or "Unable to parse Books upload")
    validated_rows = _validate_books_rows(rows)
    session_id = preview_session_id or f"BOOKS-PREVIEW-{re.sub(r'[^0-9]', '', now_iso())[:17]}"
    draft = create_entity(
        {
            "clientId": clientId,
            "clientYearId": clientYearId,
            "entity_id": entity_id,
            "entity_name": entity_name,
            "financial_year": financial_year,
            "assessment_year": assessment_year,
            "preview_session_id": session_id,
            "fileName": file.filename,
            "rows": validated_rows,
        }
    )
    state["booksUploadDrafts"].append(draft)
    errors = [
        {"row": row.get("_row_no"), "message": message}
        for row in validated_rows
        for message in row.get("_errors", [])
    ]
    push_audit(state, _actor_id(request), "BOOKS_UPLOAD_PREVIEW", "BooksUploadDraft", draft["id"], None, {"rows": len(validated_rows), "errors": len(errors)}, {"clientId": clientId, "clientYearId": clientYearId})
    save_state(db, state)
    db.commit()
    return {
        "draft_id": draft["id"],
        "preview_session_id": session_id,
        "rows": validated_rows,
        "total_rows": len(validated_rows),
        "error_count": len(errors),
        "errors": errors,
    }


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


@router.post("/data-dock/26as/upload-zip", status_code=status.HTTP_201_CREATED)
def upload_form26as_zip(
    request: Request,
    file: UploadFile | None = File(None),
    import_batch_id: str = Form(""),
    client_id: str = Form(""),
    client_year_id: str = Form(""),
    entity_id: str = Form(""),
    entity_name: str = Form(""),
    pan: str = Form(""),
    financial_year: str = Form(""),
    assessment_year: str = Form(""),
    password: str = Form(""),
    selected_file: str = Form(""),
    db: Session = Depends(get_db),
) -> Any:
    if not file:
        return _error(status.HTTP_400_BAD_REQUEST, "File is required")
    payload = {
        "import_batch_id": import_batch_id,
        "client_id": client_id,
        "client_year_id": client_year_id,
        "entity_id": entity_id,
        "entity_name": entity_name,
        "pan": pan,
        "financial_year": financial_year,
        "assessment_year": assessment_year,
        "password": password,
        "selected_file": selected_file,
    }
    state = load_state(db)
    try:
        result = _upload_form26as_zip(state, file, payload, _actor_id(request))
    except ValueError as error:
        return _error(status.HTTP_400_BAD_REQUEST, str(error))
    save_state(db, state)
    db.commit()
    return result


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


@router.post("/data-dock/traces/parse", status_code=status.HTTP_201_CREATED)
def parse_traces_tds_file(file: UploadFile | None = File(None)) -> Any:
    if not file:
        return _error(status.HTTP_400_BAD_REQUEST, "File is required")
    raw_text = _decode_bytes(file.file.read())
    try:
        return _parse_traces_text(raw_text)
    except Exception as error:
        return _error(status.HTTP_400_BAD_REQUEST, str(error))


@router.post("/data-dock/traces/export/xlsx")
def export_traces_tds_file(file: UploadFile | None = File(None)) -> Response:
    if not file:
        return _error(status.HTTP_400_BAD_REQUEST, "File is required")
    raw_text = _decode_bytes(file.file.read())
    try:
        parsed = _parse_traces_text(raw_text)
    except Exception as error:
        return _error(status.HTTP_400_BAD_REQUEST, str(error))
    return _traces_export_response(parsed, file.filename or "traces")


@router.get("/recon-hub/saved-table")
def get_reconhub_saved_table(request: Request, db: Session = Depends(get_db)) -> Any:
    state = load_state(db)
    scope = _reconhub_scope(request.query_params)
    if not scope.get("entityId"):
        return _error(status.HTTP_400_BAD_REQUEST, "entity_id is required")
    record = _latest_reconhub_snapshot(state, scope)
    return {"found": bool(record), "record": record}


@router.post("/recon-hub/saved-table", status_code=status.HTTP_201_CREATED)
def save_reconhub_saved_table(
    request: Request,
    payload: dict[str, Any],
    db: Session = Depends(get_db),
) -> Any:
    state = load_state(db)
    scope = _reconhub_scope(payload)
    if not scope.get("entityId"):
        return _error(status.HTTP_400_BAD_REQUEST, "entity_id is required")
    table = payload.get("table") if isinstance(payload.get("table"), dict) else {}
    if not isinstance(table.get("rows"), list):
        return _error(status.HTTP_400_BAD_REQUEST, "table.rows is required")
    actor_id = _actor_id(request) or "recon-hub"
    timestamp = now_iso()
    snapshot = {
        "entity_id": scope["entityId"],
        "entity_name": payload.get("entity_name") or payload.get("entityName"),
        "entity_pan": payload.get("entity_pan") or payload.get("entityPan"),
        "client_id": payload.get("client_id") or payload.get("clientId"),
        "client_year_id": scope["clientYearId"],
        "financial_year": scope["financialYear"],
        "assessment_year": payload.get("assessment_year") or payload.get("assessmentYear"),
        "books_source": payload.get("books_source") or payload.get("booksSource"),
        "period": payload.get("period") if isinstance(payload.get("period"), dict) else {},
        "grouping": payload.get("grouping") if isinstance(payload.get("grouping"), dict) else {},
        "filters": payload.get("filters") if isinstance(payload.get("filters"), dict) else {},
        "sort": payload.get("sort") if isinstance(payload.get("sort"), dict) else {},
        "visible_columns": payload.get("visible_columns") or payload.get("visibleColumns") or [],
        "table": table,
        "dashboard": payload.get("dashboard") if isinstance(payload.get("dashboard"), dict) else {},
        "snapshot": payload.get("snapshot") if isinstance(payload.get("snapshot"), dict) else {},
        "saved_at": timestamp,
        "saved_by": actor_id,
    }
    existing_index = next(
        (
            index
            for index, row in enumerate(state["reconHubSavedSnapshots"])
            if _matches_reconhub_scope(row, scope)
        ),
        -1,
    )
    before = None
    if existing_index >= 0:
        before = deepcopy(state["reconHubSavedSnapshots"][existing_index])
        record = {
            **state["reconHubSavedSnapshots"][existing_index],
            **snapshot,
            "id": state["reconHubSavedSnapshots"][existing_index]["id"],
            "createdAt": state["reconHubSavedSnapshots"][existing_index].get("createdAt"),
            "updatedAt": timestamp,
        }
        state["reconHubSavedSnapshots"][existing_index] = record
    else:
        record = create_entity(snapshot)
        state["reconHubSavedSnapshots"].append(record)
    push_audit(
        state,
        actor_id,
        "RECONHUB_TABLE_SAVE",
        "ReconHubSavedSnapshot",
        record["id"],
        before,
        record,
        {"clientId": scope["entityId"], "clientYearId": scope["clientYearId"]},
    )
    save_state(db, state)
    db.commit()
    return {"saved": True, "persisted": True, "record": record}


@router.get("/credilink/workspace")
def get_credilink_workspace(request: Request, db: Session = Depends(get_db)) -> dict[str, Any]:
    state = load_state(db)
    scope = _taxbridge_scope(state, request.query_params)
    workspace = _taxbridge_workspace(
        state,
        scope,
        {"from_date": request.query_params.get("from_date"), "to_date": request.query_params.get("to_date")},
    )
    books_filtered = _taxbridge_filter_rows(
        workspace["booksRows"],
        {
            "search": request.query_params.get("books_search"),
            "section": request.query_params.get("books_section"),
            "party": request.query_params.get("books_party"),
            "status": request.query_params.get("books_status"),
            "amount_min": request.query_params.get("amount_min"),
            "amount_max": request.query_params.get("amount_max"),
            "date_from": request.query_params.get("books_date_from"),
            "date_to": request.query_params.get("books_date_to"),
            "voucher_no": request.query_params.get("books_voucher_no"),
            "voucher_type": request.query_params.get("books_voucher_type"),
            "ref_no": request.query_params.get("books_ref_no"),
            "ref_type": request.query_params.get("books_ref_type"),
            "edox_id": request.query_params.get("books_edox_id"),
            "branch": request.query_params.get("books_branch"),
        },
        "books",
    )
    dock_filtered = _taxbridge_sort_dock_rows(
        _taxbridge_filter_rows(
            workspace["dataDockRows"],
            {
                "search": request.query_params.get("dock_search"),
                "section": request.query_params.get("dock_section"),
            },
            "dock",
        ),
        request.query_params.get("dock_sort") or "date-desc",
    )
    return {
        "scope": scope,
        "dashboard": workspace["dashboard"],
        "books": {
            **_taxbridge_paginate(
                books_filtered,
                request.query_params.get("books_page"),
                request.query_params.get("books_page_size"),
            ),
            "total_unfiltered": len(workspace["booksRows"]),
        },
        "dataDock": {
            **_taxbridge_paginate(
                dock_filtered,
                request.query_params.get("dock_page"),
                request.query_params.get("dock_page_size"),
            ),
            "total_unfiltered": len(workspace["dataDockRows"]),
        },
        "suggestions": workspace["suggestions"],
        "mappings": workspace["mappings"],
        "filters": {
            "books_sections": _unique_sorted([row.get("section") for row in workspace["booksRows"]]),
            "books_parties": _unique_sorted([row.get("partyName") for row in workspace["booksRows"]]),
            "books_branches": _unique_sorted([row.get("branch") for row in workspace["booksRows"]]),
            "books_voucher_types": _unique_sorted([row.get("voucherType") for row in workspace["booksRows"]]),
            "books_ref_types": _unique_sorted([row.get("refType") for row in workspace["booksRows"]]),
            "dock_sections": _unique_sorted([row.get("section") for row in workspace["dataDockRows"]]),
        },
    }


@router.get("/credilink/report")
def get_credilink_report(request: Request, db: Session = Depends(get_db)) -> dict[str, Any]:
    state = load_state(db)
    scope = _taxbridge_scope(state, request.query_params)
    workspace = _taxbridge_workspace(
        state,
        scope,
        {"from_date": request.query_params.get("from_date"), "to_date": request.query_params.get("to_date")},
    )
    books_mapped = [row for row in workspace["booksRows"] if row.get("status") in {"Connected", "Partial"}]
    books_unmapped = [row for row in workspace["booksRows"] if row.get("status") == "Unlinked"]
    books_exceptions = [row for row in workspace["booksRows"] if row.get("status") in {"Review Required", "Ignored"}]
    dock_mapped = [row for row in workspace["dataDockRows"] if row.get("status") == "Linked"]
    dock_unmapped = [row for row in workspace["dataDockRows"] if row.get("status") == "Available"]
    dock_exceptions = [row for row in workspace["dataDockRows"] if row.get("status") in {"Exception", "Ignored"}]
    sum_tds = lambda rows: round(sum(_num(row.get("tdsAmount")) for row in rows), 2)
    return {
        "scope": scope,
        "summary": {
            "booksMapped": len(books_mapped),
            "booksUnmapped": len(books_unmapped),
            "booksExceptions": len(books_exceptions),
            "dataDockMapped": len(dock_mapped),
            "dataDockUnmapped": len(dock_unmapped),
            "dataDockExceptions": len(dock_exceptions),
            "booksMappedTds": sum_tds(books_mapped),
            "booksUnmappedTds": sum_tds(books_unmapped),
            "dataDockMappedTds": sum_tds(dock_mapped),
            "dataDockUnmappedTds": sum_tds(dock_unmapped),
        },
        "books": {"mapped": books_mapped, "unmapped": books_unmapped, "exceptions": books_exceptions},
        "dataDock": {"mapped": dock_mapped, "unmapped": dock_unmapped, "exceptions": dock_exceptions},
        "mappings": workspace["mappings"],
    }


@router.post("/credilink/mappings", status_code=status.HTTP_201_CREATED)
def save_credilink_mapping(
    request: Request,
    payload: dict[str, Any],
    db: Session = Depends(get_db),
) -> Any:
    state = load_state(db)
    scope = _taxbridge_scope(state, payload)
    if not scope.get("entityId") and not scope.get("clientId"):
        return _error(status.HTTP_400_BAD_REQUEST, "entity_id or client_id is required")
    action = _taxbridge_action(payload.get("action"))
    books_ids = _taxbridge_id_list(payload.get("books_ids") if "books_ids" in payload else payload.get("booksIds"))
    data_dock_ids = _taxbridge_id_list(payload.get("data_dock_ids") if "data_dock_ids" in payload else payload.get("dataDockIds"))
    if not books_ids:
        return _error(status.HTTP_400_BAD_REQUEST, "At least one Books transaction is required")
    if action in TAXBRIDGE_CONNECT_ACTIONS and not data_dock_ids:
        return _error(status.HTTP_400_BAD_REQUEST, "At least one 26AS transaction is required")
    period = payload.get("period") if isinstance(payload.get("period"), dict) else {}
    workspace = _taxbridge_workspace(state, scope, period)
    selected_books = [row for row in workspace["booksRows"] if row["id"] in set(books_ids)]
    selected_dock = [row for row in workspace["dataDockRows"] if row["id"] in set(data_dock_ids)]
    if len(selected_books) != len(set(books_ids)):
        return _error(status.HTTP_404_NOT_FOUND, "One or more Books transactions were not found for the selected scope")
    if data_dock_ids and len(selected_dock) != len(set(data_dock_ids)):
        return _error(status.HTTP_404_NOT_FOUND, "One or more 26AS transactions were not found for the selected scope")
    indicators = _taxbridge_indicators(selected_books, selected_dock) if selected_dock else {
        "amountMatch": False,
        "taxableAmountMatch": False,
        "tdsAmountMatch": False,
        "sectionMatch": False,
        "tanMatch": False,
        "dateMatch": False,
    }
    mapping_type = _books_text(payload.get("mapping_type") or payload.get("mappingType") or _taxbridge_mapping_type(len(selected_books), len(selected_dock)))
    confidence = _num(payload.get("confidence")) or _taxbridge_confidence(indicators, selected_books, selected_dock)
    books_amount = round(sum(_num(row.get("tdsAmount")) for row in selected_books), 2)
    data_dock_amount = round(sum(_num(row.get("tdsAmount")) for row in selected_dock), 2)
    status_value = (
        "Review Required"
        if action == "review"
        else "Ignored"
        if action == "ignore"
        else "Partial"
        if action == "split_connect"
        else "Connected"
    )
    allocations = _taxbridge_allocations(payload.get("allocations"), selected_dock)
    if action == "split_connect" and selected_dock and not allocations:
        allocations = [
            {"data_dock_id": row["id"], "amount": _num(row.get("tdsAmount")), "notes": "Auto allocation from selected 26AS row amount"}
            for row in selected_dock
        ]
    record = create_entity(
        {
            "entity_id": scope.get("entityId") or scope.get("clientId"),
            "client_id": scope.get("clientId") or scope.get("entityId"),
            "client_year_id": scope.get("clientYearId"),
            "financial_year": scope.get("financialYear"),
            "assessment_year": scope.get("assessmentYear"),
            "books_source": scope.get("booksSource"),
            "action": action,
            "status": status_value,
            "mapping_type": mapping_type,
            "confidence": confidence,
            "indicators": indicators,
            "books_ids": books_ids,
            "data_dock_ids": data_dock_ids,
            "books_amount": books_amount,
            "data_dock_amount": data_dock_amount,
            "variance": round(abs(books_amount - data_dock_amount), 2),
            "allocations": allocations,
            "notes": _books_text(payload.get("notes")),
        }
    )
    state["taxBridgeMappings"].append(record)
    for allocation in allocations:
        state["taxBridgeSplitAllocations"].append(
            create_entity(
                {
                    "mapping_id": record["id"],
                    "entity_id": record["entity_id"],
                    "financial_year": record["financial_year"],
                    **allocation,
                }
            )
        )
    push_audit(
        state,
        _actor_id(request) or "taxbridge",
        "TAXBRIDGE_MAPPING_SAVE",
        "TaxBridgeMapping",
        record["id"],
        None,
        record,
        {"clientId": record["client_id"], "clientYearId": record["client_year_id"]},
    )
    save_state(db, state)
    db.commit()
    return {"saved": True, "persisted": True, "mapping": record}


@router.delete("/credilink/mappings/{mapping_id}")
def delete_credilink_mapping(
    mapping_id: str,
    request: Request,
    db: Session = Depends(get_db),
) -> Any:
    state = load_state(db)
    index = next((idx for idx, row in enumerate(state["taxBridgeMappings"]) if _books_text(row.get("id")) == mapping_id), -1)
    if index < 0:
        return _error(status.HTTP_404_NOT_FOUND, "Mapping not found")
    before = state["taxBridgeMappings"].pop(index)
    state["taxBridgeSplitAllocations"] = [
        row
        for row in state["taxBridgeSplitAllocations"]
        if _books_text(row.get("mapping_id")) != _books_text(before.get("id"))
    ]
    push_audit(
        state,
        _actor_id(request) or "taxbridge",
        "TAXBRIDGE_MAPPING_DELETE",
        "TaxBridgeMapping",
        before.get("id"),
        before,
        None,
        {"clientId": before.get("client_id"), "clientYearId": before.get("client_year_id")},
    )
    save_state(db, state)
    db.commit()
    return {"deleted": True, "persisted": True, "mapping": before}


@router.get("/credilink/audit")
def get_credilink_audit(request: Request, db: Session = Depends(get_db)) -> dict[str, Any]:
    state = load_state(db)
    scope = _taxbridge_scope(state, request.query_params)
    mappings = _taxbridge_mappings(state, scope)
    mapping_ids = {_books_text(row.get("id")) for row in mappings}
    limit = int(_num(request.query_params.get("limit")) or 100)
    audit = [
        row
        for row in state["auditLogs"]
        if _books_text(row.get("entityName") or row.get("entityType")) == "TaxBridgeMapping"
        and (not mapping_ids or _books_text(row.get("entityId")) in mapping_ids)
    ]
    audit.sort(key=lambda row: _books_text(row.get("timestamp") or row.get("createdAt")), reverse=True)
    return {"audit": audit[:limit], "mappings": mappings}


@router.get("/credilink/export")
def export_credilink(request: Request, db: Session = Depends(get_db)) -> Response:
    state = load_state(db)
    scope = _taxbridge_scope(state, request.query_params)
    workspace = _taxbridge_workspace(
        state,
        scope,
        {"from_date": request.query_params.get("from_date"), "to_date": request.query_params.get("to_date")},
    )
    status_maps = _taxbridge_status_maps(workspace["mappings"])
    rows = []
    for book in workspace["booksRows"]:
        mapping_state = status_maps["books"].get(book["id"])
        mapping = next(
            (item for item in workspace["mappings"] if _books_text(item.get("id")) == _books_text((mapping_state or {}).get("mapping_id"))),
            None,
        )
        rows.append(
            [
                book.get("date"),
                book.get("branch"),
                book.get("edoxId"),
                book.get("voucherType"),
                book.get("voucherNo"),
                book.get("refType"),
                book.get("refNo"),
                book.get("partyName"),
                book.get("tan"),
                book.get("section"),
                book.get("grossAmount"),
                book.get("tdsAmount"),
                book.get("status"),
                (mapping or {}).get("mapping_type"),
                (mapping or {}).get("confidence"),
                "|".join((mapping or {}).get("data_dock_ids") or []),
                (mapping or {}).get("variance"),
            ]
        )
    csv_body = "\n".join(
        [
            "Date,Branch,EDOX ID,Vch Type,Vch No,Ref Type,Ref No,Party Name,TAN,Section,Gross Amount,Books TDS,Status,Mapping Type,Confidence,Mapped 26AS IDs,Variance",
            *[",".join(_csv_cell(value) for value in row) for row in rows],
        ]
    )
    filename = f"taxbridge-creditlink-{scope.get('financialYear') or 'export'}.csv"
    return Response(
        content=csv_body.encode("utf-8"),
        media_type="text/csv; charset=utf-8",
        headers={"Content-Disposition": f'attachment; filename="{filename}"'},
    )


@router.post("/reconciliation/run", status_code=status.HTTP_201_CREATED)
def run_reconciliation(
    request: Request,
    payload: dict[str, Any],
    db: Session = Depends(get_db),
) -> dict[str, Any]:
    state = load_state(db)
    config = payload.get("config") if isinstance(payload.get("config"), dict) else {}
    scope = _taxbridge_scope(state, {**config, **payload})
    books_rows, dock_rows = _taxbridge_source_rows(state, scope, None)
    timestamp = now_iso()
    run = create_entity(
        {
            "clientId": payload.get("clientId") or payload.get("client_id") or scope.get("clientId"),
            "clientYearId": payload.get("clientYearId") or payload.get("client_year_id") or scope.get("clientYearId"),
            "entity_id": scope.get("entityId"),
            "financial_year": scope.get("financialYear"),
            "assessment_year": scope.get("assessmentYear"),
            "books_source": scope.get("booksSource"),
            "initiatedBy": payload.get("initiatedBy") or _actor_id(request),
            "preset": payload.get("preset"),
            "config": config,
            "status": "Completed",
            "startedAt": timestamp,
            "completedAt": timestamp,
            "total26Rows": len(dock_rows),
            "totalBooksRows": len(books_rows),
        }
    )
    matches, mismatches = _run_simple_reconciliation(state, scope, run["id"], tolerance=_num(config.get("tdsTolerance")) or 1.0)
    run["matchedCount"] = len(matches)
    run["mismatchCount"] = len(mismatches)
    denominator = max(len(books_rows), len(dock_rows), len(matches) + len(mismatches), 1)
    run["matchPercentage"] = round((len(matches) / denominator) * 100, 2)
    state["reconciliationRuns"].append(run)
    state["matchResults"].extend(matches)
    state["mismatches"].extend(mismatches)
    push_audit(
        state,
        _actor_id(request),
        "RECONCILIATION_RUN",
        "ReconciliationRun",
        run["id"],
        None,
        run,
        {"clientId": run.get("clientId"), "clientYearId": run.get("clientYearId"), "reconciliationRunId": run["id"]},
    )
    save_state(db, state)
    db.commit()
    return run


@router.get("/reconciliation/runs")
def list_reconciliation_runs(request: Request, db: Session = Depends(get_db)) -> list[dict[str, Any]]:
    state = load_state(db)
    return _reconciliation_runs(
        state,
        client_id=request.query_params.get("clientId") or request.query_params.get("client_id") or "",
        client_year_id=request.query_params.get("clientYearId") or request.query_params.get("client_year_id") or "",
    )


@router.get("/reconciliation/metrics/{run_id}")
def get_reconciliation_metrics(run_id: str, db: Session = Depends(get_db)) -> Any:
    state = load_state(db)
    metrics = _reconciliation_metrics(state, run_id)
    if not metrics:
        return _error(status.HTTP_404_NOT_FOUND, "Reconciliation run not found")
    return metrics


@router.get("/reconciliation/dashboard")
def get_reconciliation_dashboard(request: Request, db: Session = Depends(get_db)) -> dict[str, Any]:
    state = load_state(db)
    runs = _reconciliation_runs(
        state,
        client_id=request.query_params.get("clientId") or request.query_params.get("client_id") or "",
        client_year_id=request.query_params.get("clientYearId") or request.query_params.get("client_year_id") or "",
    )
    if not runs:
        return _zero_reconciliation_dashboard()
    metrics = _reconciliation_metrics(state, runs[0]["id"]) or _zero_reconciliation_dashboard()
    impact = metrics.get("reconciliationImpact") or {}
    return {
        "total26Rows": metrics.get("total26Rows", 0),
        "totalBooksRows": metrics.get("totalBooksRows", 0),
        "matchedCount": metrics.get("matchedCount", 0),
        "partialCount": metrics.get("partialCount", 0),
        "needsReviewCount": metrics.get("needsReviewCount", 0),
        "missingBooksCount": metrics.get("missingBooksCount", 0),
        "missing26ASCount": metrics.get("missing26ASCount", 0),
        "duplicateCount": metrics.get("duplicateCount", 0),
        "groupedMatchCount": metrics.get("groupedMatchCount", 0),
        "totalMismatchValue": metrics.get("totalMismatchValue", 0),
        "total26ASTDS": metrics.get("total26ASTDS", 0),
        "totalBooksTDS": metrics.get("totalBooksTDS", 0),
        "claimableTDS": impact.get("claimableTds") or impact.get("claimableTDS") or 0,
        "blockedTDS": impact.get("blockedTds") or impact.get("blockedTDS") or 0,
        "matchPercentage": metrics.get("matchPercentage", 0),
        "riskScore": impact.get("clientRiskScore") or metrics.get("riskScore", 0),
        "riskLevel": impact.get("riskLevel") or metrics.get("riskLevel", "Low"),
        "run": runs[0],
    }


@router.get("/reconciliation/results/{run_id}")
def get_reconciliation_results(run_id: str, db: Session = Depends(get_db)) -> Any:
    state = load_state(db)
    run, matches, mismatches = _run_rows(state, run_id)
    if not run:
        return _error(status.HTTP_404_NOT_FOUND, "Reconciliation run not found")
    return {"run": run, "matches": matches, "mismatches": mismatches}


@router.get("/reconciliation/match/{match_id}")
def get_reconciliation_match(match_id: str, db: Session = Depends(get_db)) -> Any:
    state = load_state(db)
    match = find_by_id(state["matchResults"], match_id)
    if not match:
        return _error(status.HTTP_404_NOT_FOUND, "Match result not found")
    return match


@router.patch("/reconciliation/match/{match_id}/confirm")
def confirm_reconciliation_match(
    match_id: str,
    request: Request,
    payload: dict[str, Any] | None = None,
    db: Session = Depends(get_db),
) -> Any:
    payload = payload or {}
    state = load_state(db)
    match = find_by_id(state["matchResults"], match_id)
    if not match:
        return _error(status.HTTP_404_NOT_FOUND, "Match result not found")
    before = deepcopy(match)
    match["status"] = "Matched"
    match["manualOverride"] = True
    match["confirmedBy"] = _actor_id(request)
    match["confirmedAt"] = now_iso()
    match["updatedAt"] = now_iso()
    push_audit(
        state,
        _actor_id(request),
        "MANUAL_MATCH_OVERRIDE",
        "MatchResult",
        match["id"],
        before,
        match,
        {
            "reconciliationRunId": match.get("runId"),
            "clientId": payload.get("clientId"),
            "clientYearId": payload.get("clientYearId"),
        },
    )
    save_state(db, state)
    db.commit()
    return match


@router.patch("/reconciliation/match/{match_id}/reject")
def reject_reconciliation_match(
    match_id: str,
    request: Request,
    payload: dict[str, Any] | None = None,
    db: Session = Depends(get_db),
) -> Any:
    payload = payload or {}
    state = load_state(db)
    match = find_by_id(state["matchResults"], match_id)
    if not match:
        return _error(status.HTTP_404_NOT_FOUND, "Match result not found")
    before = deepcopy(match)
    match["status"] = "Needs Review"
    match["manualOverride"] = True
    match["rejectedBy"] = _actor_id(request)
    match["rejectedAt"] = now_iso()
    match["rejectionReason"] = payload.get("reason") or "Rejected by reviewer"
    match["updatedAt"] = now_iso()
    push_audit(
        state,
        _actor_id(request),
        "MANUAL_MATCH_REJECT",
        "MatchResult",
        match["id"],
        before,
        match,
        {"reconciliationRunId": match.get("runId")},
    )
    save_state(db, state)
    db.commit()
    return match


@router.post("/reconciliation/manual-match", status_code=status.HTTP_201_CREATED)
def create_manual_match(
    request: Request,
    payload: dict[str, Any] | None = None,
    db: Session = Depends(get_db),
) -> dict[str, Any]:
    payload = payload or {}
    state = load_state(db)
    match = create_entity(
        {
            **payload,
            "matchType": payload.get("matchType") or "Manual",
            "matchingType": "Manual match",
            "status": "Matched",
            "confidence": 100,
            "finalScore": 100,
            "explanation": payload.get("explanation") or "Manual override",
            "matchReasonCodes": ["MANUAL_OVERRIDE"],
            "trace": "Manual override",
        }
    )
    state["matchResults"].append(match)
    push_audit(
        state,
        _actor_id(request),
        "MANUAL_MATCH",
        "MatchResult",
        match["id"],
        None,
        match,
        {"reconciliationRunId": match.get("runId")},
    )
    save_state(db, state)
    db.commit()
    return match


@router.post("/reconciliation/manual-unmatch")
def manual_unmatch(
    request: Request,
    payload: dict[str, Any] | None = None,
    db: Session = Depends(get_db),
) -> Any:
    payload = payload or {}
    state = load_state(db)
    match = find_by_id(state["matchResults"], payload.get("matchResultId"))
    if not match:
        return _error(status.HTTP_404_NOT_FOUND, "Match result not found")
    before = deepcopy(match)
    match["status"] = "Needs Review"
    match["matchingType"] = "Manual unmatch"
    match["manualOverride"] = True
    match["updatedAt"] = now_iso()
    push_audit(
        state,
        _actor_id(request),
        "MANUAL_UNMATCH",
        "MatchResult",
        match["id"],
        before,
        match,
        {"reconciliationRunId": match.get("runId")},
    )
    save_state(db, state)
    db.commit()
    return match


@router.get("/gaps")
def list_gaps(request: Request, db: Session = Depends(get_db)) -> list[dict[str, Any]]:
    return _gap_response_rows(load_state(db), request.query_params)


@router.patch("/gaps/{gap_id}/review")
def review_gap(
    gap_id: str,
    request: Request,
    payload: dict[str, Any] | None = None,
    db: Session = Depends(get_db),
) -> Any:
    payload = payload or {}
    state = load_state(db)
    gap = find_by_id(state["mismatches"], gap_id)
    if not gap:
        return _error(status.HTTP_404_NOT_FOUND, "Mismatch not found")
    before = deepcopy(gap)
    _apply_gap_action(gap, "review", payload, _actor_id(request))
    push_audit(state, _actor_id(request), "GAP_STATUS_CHANGED", "Mismatch", gap["id"], before, gap, {"reconciliationRunId": gap.get("runId")})
    save_state(db, state)
    db.commit()
    return gap


@router.patch("/gaps/{gap_id}/ignore")
def ignore_gap(
    gap_id: str,
    request: Request,
    payload: dict[str, Any] | None = None,
    db: Session = Depends(get_db),
) -> Any:
    payload = payload or {}
    if not payload.get("reason"):
        return _error(status.HTTP_400_BAD_REQUEST, "Ignore reason required")
    state = load_state(db)
    gap = find_by_id(state["mismatches"], gap_id)
    if not gap:
        return _error(status.HTTP_404_NOT_FOUND, "Mismatch not found")
    before = deepcopy(gap)
    _apply_gap_action(gap, "ignore", payload, _actor_id(request))
    push_audit(state, _actor_id(request), "GAP_STATUS_CHANGED", "Mismatch", gap["id"], before, gap, {"reconciliationRunId": gap.get("runId")})
    save_state(db, state)
    db.commit()
    return gap


@router.patch("/gaps/{gap_id}/resolve")
def resolve_gap(
    gap_id: str,
    request: Request,
    payload: dict[str, Any] | None = None,
    db: Session = Depends(get_db),
) -> Any:
    payload = payload or {}
    if not payload.get("reason"):
        return _error(status.HTTP_400_BAD_REQUEST, "Resolution reason required")
    state = load_state(db)
    gap = find_by_id(state["mismatches"], gap_id)
    if not gap:
        return _error(status.HTTP_404_NOT_FOUND, "Mismatch not found")
    before = deepcopy(gap)
    _apply_gap_action(gap, "resolve", payload, _actor_id(request))
    push_audit(state, _actor_id(request), "GAP_STATUS_CHANGED", "Mismatch", gap["id"], before, gap, {"reconciliationRunId": gap.get("runId")})
    save_state(db, state)
    db.commit()
    return gap


@router.patch("/gaps/{gap_id}/assign")
def assign_gap(
    gap_id: str,
    request: Request,
    payload: dict[str, Any] | None = None,
    db: Session = Depends(get_db),
) -> Any:
    payload = payload or {}
    state = load_state(db)
    gap = find_by_id(state["mismatches"], gap_id)
    if not gap:
        return _error(status.HTTP_404_NOT_FOUND, "Mismatch not found")
    before = deepcopy(gap)
    _apply_gap_action(gap, "assign", payload, _actor_id(request))
    push_audit(state, _actor_id(request), "GAP_ASSIGNED", "Mismatch", gap["id"], before, gap, {"reconciliationRunId": gap.get("runId")})
    save_state(db, state)
    db.commit()
    return gap


@router.post("/gaps/{gap_id}/comment")
def comment_gap(
    gap_id: str,
    request: Request,
    payload: dict[str, Any] | None = None,
    db: Session = Depends(get_db),
) -> Any:
    payload = payload or {}
    comment = _books_text(payload.get("comment"))
    if not comment:
        return _error(status.HTTP_400_BAD_REQUEST, "Comment is required")
    state = load_state(db)
    gap = find_by_id(state["mismatches"], gap_id)
    if not gap:
        return _error(status.HTTP_404_NOT_FOUND, "Mismatch not found")
    before = deepcopy(gap)
    gap["reviewerComments"] = [*(gap.get("reviewerComments") or []), comment]
    gap["updatedAt"] = now_iso()
    push_audit(state, _actor_id(request), "REVIEWER_COMMENT_ADDED", "Mismatch", gap["id"], before, gap, {"reconciliationRunId": gap.get("runId")})
    save_state(db, state)
    db.commit()
    return gap


@router.patch("/gaps/bulk")
def bulk_update_gaps(
    request: Request,
    payload: dict[str, Any] | None = None,
    db: Session = Depends(get_db),
) -> Any:
    payload = payload or {}
    ids = _taxbridge_id_list(payload.get("ids"))
    if not ids:
        return _error(status.HTTP_400_BAD_REQUEST, "ids are required")
    action = _books_text(payload.get("action")).lower()
    if action not in {"assign", "resolve", "ignore", "review"}:
        return _error(status.HTTP_400_BAD_REQUEST, "Unsupported bulk action")
    state = load_state(db)
    updated: list[dict[str, Any]] = []
    for gap in state["mismatches"]:
        if _books_text(gap.get("id")) not in set(ids):
            continue
        before = deepcopy(gap)
        _apply_gap_action(gap, action, payload, _actor_id(request))
        push_audit(state, _actor_id(request), "GAP_BULK_UPDATED", "Mismatch", gap["id"], before, gap, {"reconciliationRunId": gap.get("runId")})
        updated.append(gap)
    save_state(db, state)
    db.commit()
    return {"updatedCount": len(updated), "rows": updated}


@router.post("/gaps/export")
def export_gaps(payload: dict[str, Any] | None = None, db: Session = Depends(get_db)) -> Response:
    payload = payload or {}
    state = load_state(db)
    ids = set(_taxbridge_id_list(payload.get("ids")))
    rows = [row for row in state["mismatches"] if not ids or _books_text(row.get("id")) in ids]
    return _gap_csv_response(rows)


@router.get("/portal/form26as/statuses")
def get_portal_form26as_statuses() -> dict[str, Any]:
    return {"statuses": sorted(FORM26AS_PORTAL_STATUSES)}


@router.get("/portal/form26as/history")
def get_portal_form26as_history(db: Session = Depends(get_db)) -> dict[str, Any]:
    state = load_state(db)
    sessions = sorted(
        state["form26ASSyncSessions"],
        key=lambda row: _books_text(row.get("sync_date_time") or row.get("updatedAt") or row.get("createdAt")),
        reverse=True,
    )
    history = sorted(
        state["form26ASSyncHistory"],
        key=lambda row: _books_text(row.get("sync_date_time") or row.get("updatedAt") or row.get("createdAt")),
        reverse=True,
    )
    audit = [
        row
        for row in state["auditLogs"]
        if _books_text(row.get("action")).startswith("PORTAL_") or _books_text(row.get("action")) == "FORM26AS_SAVE"
    ]
    audit.sort(key=lambda row: _books_text(row.get("timestamp") or row.get("updatedAt") or row.get("createdAt")), reverse=True)
    return {"sessions": sessions, "history": history, "audit": audit}


@router.get("/portal/form26as/preview")
def get_portal_form26as_preview(request: Request, db: Session = Depends(get_db)) -> dict[str, Any]:
    return _portal_preview_response(load_state(db), request)


@router.post("/portal/form26as/sync/start", status_code=status.HTTP_201_CREATED)
def start_portal_form26as_sync(
    request: Request,
    payload: dict[str, Any] | None = None,
    db: Session = Depends(get_db),
) -> Any:
    payload = payload or {}
    state = load_state(db)
    actor_id = _actor_id(request)
    try:
        session = _portal_session_from_payload(state, payload)
    except ValueError as error:
        return _error(status.HTTP_400_BAD_REQUEST, str(error))
    state["form26ASSyncSessions"].append(session)
    _portal_append_history(state, session, actor_id)
    _portal_store_consent_and_credential(state, session, payload, actor_id)
    push_audit(state, actor_id, "PORTAL_SYNC_TRIGGER", "Form26ASSyncSession", session["id"], None, session, {"clientId": session.get("client_id")})
    save_state(db, state)
    db.commit()
    return session


@router.post("/portal/form26as/sync/{session_id}/step")
def progress_portal_form26as_sync(
    session_id: str,
    request: Request,
    payload: dict[str, Any] | None = None,
    db: Session = Depends(get_db),
) -> Any:
    payload = payload or {}
    state = load_state(db)
    session = find_by_id(state["form26ASSyncSessions"], session_id)
    if not session:
        return _error(status.HTTP_404_NOT_FOUND, "Sync session not found")
    try:
        result = _portal_progress_session(state, session, payload, _actor_id(request))
    except ValueError as error:
        return _error(status.HTTP_400_BAD_REQUEST, str(error))
    save_state(db, state)
    db.commit()
    return result


@router.post("/portal/form26as/upload/{session_id}")
def upload_portal_form26as_fallback(
    session_id: str,
    request: Request,
    file: UploadFile | None = File(None),
    source_type: str = Form("Manual Upload"),
    db: Session = Depends(get_db),
) -> Any:
    if not file:
        return _error(status.HTTP_400_BAD_REQUEST, "Upload file is required")
    state = load_state(db)
    session = find_by_id(state["form26ASSyncSessions"], session_id)
    if not session:
        return _error(status.HTTP_404_NOT_FOUND, "Sync session not found")
    content = file.file.read()
    try:
        raw_text = content.decode("utf-8-sig")
    except UnicodeDecodeError:
        raw_text = content.decode("utf-8", errors="replace")
    result = _portal_attach_and_parse_file(
        state,
        session,
        file.filename or "form26as_upload.txt",
        raw_text,
        source_type or "Manual Upload",
        _actor_id(request),
    )
    save_state(db, state)
    db.commit()
    return result


@router.post("/portal/form26as/save")
def save_portal_form26as_batch(
    request: Request,
    payload: dict[str, Any] | None = None,
    db: Session = Depends(get_db),
) -> Any:
    payload = payload or {}
    sync_batch_id = _books_text(payload.get("sync_batch_id") or payload.get("syncBatchId"))
    if not sync_batch_id:
        return _error(status.HTTP_400_BAD_REQUEST, "sync_batch_id is required")
    state = load_state(db)
    try:
        result = _portal_save_batch(state, sync_batch_id, _actor_id(request))
    except ValueError as error:
        return _error(status.HTTP_400_BAD_REQUEST, str(error))
    save_state(db, state)
    db.commit()
    return result


@router.get("/portal/form26as/download/{sync_batch_id}/{format_value}")
def download_portal_form26as_batch(sync_batch_id: str, format_value: str, db: Session = Depends(get_db)) -> Response:
    return _portal_download_response(load_state(db), sync_batch_id, format_value)


@router.get("/portal/form26as/source-file/{sync_batch_id}")
def get_portal_form26as_source_file(sync_batch_id: str, db: Session = Depends(get_db)) -> Any:
    source_file = _portal_source_file(load_state(db), sync_batch_id)
    if not source_file:
        return _error(status.HTTP_404_NOT_FOUND, "Source file not found")
    return source_file


@router.post("/portal/form26as/retry/{session_id}")
def retry_portal_form26as_sync(
    session_id: str,
    request: Request,
    payload: dict[str, Any] | None = None,
    db: Session = Depends(get_db),
) -> Any:
    payload = payload or {}
    state = load_state(db)
    session = find_by_id(state["form26ASSyncSessions"], session_id)
    if not session:
        return _error(status.HTTP_404_NOT_FOUND, "Sync session not found")
    before = deepcopy(session)
    _portal_set_session_status(session, "Retry Required", _books_text(payload.get("error_message") or payload.get("errorMessage") or "Retry requested"))
    _portal_append_history(state, session, _actor_id(request))
    push_audit(state, _actor_id(request), "PORTAL_SYNC_RETRY", "Form26ASSyncSession", session["id"], before, session, {"clientId": session.get("client_id")})
    save_state(db, state)
    db.commit()
    return session


@router.delete("/portal/form26as/credentials/{session_id}")
def delete_portal_form26as_credentials(
    session_id: str,
    request: Request,
    db: Session = Depends(get_db),
) -> dict[str, Any]:
    state = load_state(db)
    before = list(state["portalCredentialVault"])
    state["portalCredentialVault"] = [
        row
        for row in state["portalCredentialVault"]
        if _books_text(row.get("connectionId") or row.get("connection_id") or row.get("session_id") or row.get("id")) != _books_text(session_id)
    ]
    deleted = len(before) - len(state["portalCredentialVault"])
    push_audit(
        state,
        _actor_id(request),
        "PORTAL_CREDENTIAL_DELETED",
        "PortalCredential",
        session_id,
        {"count": len(before)},
        {"deleted": deleted},
    )
    save_state(db, state)
    db.commit()
    return {"deleted": deleted, "session_id": session_id}


@router.post("/portal/form26as/automation/start", status_code=status.HTTP_201_CREATED)
def start_portal_form26as_automation(
    request: Request,
    payload: dict[str, Any] | None = None,
    db: Session = Depends(get_db),
) -> dict[str, Any]:
    payload = payload or {}
    state = load_state(db)
    run = _portal_create_automation_run(state, payload, _actor_id(request))
    save_state(db, state)
    db.commit()
    return run


@router.get("/portal/form26as/automation/{run_id}/status")
def get_portal_form26as_automation_status(run_id: str, db: Session = Depends(get_db)) -> Any:
    run = find_by_id(load_state(db)["portalAutomationRuns"], run_id)
    if not run:
        return _error(status.HTTP_404_NOT_FOUND, "Automation run not found")
    return run


@router.post("/portal/form26as/automation/{run_id}/otp")
def submit_portal_form26as_automation_otp(
    run_id: str,
    request: Request,
    payload: dict[str, Any] | None = None,
    db: Session = Depends(get_db),
) -> Any:
    payload = payload or {}
    state = load_state(db)
    run = find_by_id(state["portalAutomationRuns"], run_id)
    if not run:
        return _error(status.HTTP_404_NOT_FOUND, "Automation run not found")
    result = _portal_update_automation_run(state, run, payload, "otp", _actor_id(request))
    save_state(db, state)
    db.commit()
    return result


@router.post("/portal/form26as/automation/{run_id}/captcha")
def submit_portal_form26as_automation_captcha(
    run_id: str,
    request: Request,
    payload: dict[str, Any] | None = None,
    db: Session = Depends(get_db),
) -> Any:
    payload = payload or {}
    state = load_state(db)
    run = find_by_id(state["portalAutomationRuns"], run_id)
    if not run:
        return _error(status.HTTP_404_NOT_FOUND, "Automation run not found")
    result = _portal_update_automation_run(state, run, payload, "captcha", _actor_id(request))
    save_state(db, state)
    db.commit()
    return result


@router.get("/tds-receivables/chart-of-accounts/saved")
def get_tds_receivables_chart_of_accounts(request: Request, db: Session = Depends(get_db)) -> dict[str, Any]:
    return _tdsr_chart_of_accounts_response(load_state(db), request)


@router.get("/tds-receivables/accounted/transactions")
def get_tds_receivables_transactions(request: Request, db: Session = Depends(get_db)) -> dict[str, Any]:
    return _tdsr_response(load_state(db), request)


@router.get("/tds-receivables/accounted/deducted")
def get_tds_receivables_deducted(request: Request, db: Session = Depends(get_db)) -> dict[str, Any]:
    return _tdsr_response(load_state(db), request, table_override="deducted")


@router.get("/tds-receivables/accounted/paid")
def get_tds_receivables_paid(request: Request, db: Session = Depends(get_db)) -> dict[str, Any]:
    return _tdsr_response(load_state(db), request, table_override="paid")


@router.get("/tds-receivables/accounted/reconciliation")
def get_tds_receivables_reconciliation(request: Request, db: Session = Depends(get_db)) -> dict[str, Any]:
    return _tdsr_response(load_state(db), request, table_override="reconciliation")


@router.post("/tds-receivables/accounted/without-expense-tags/save")
def save_tds_receivables_without_expense_tags(
    request: Request,
    payload: dict[str, Any] | None = None,
    db: Session = Depends(get_db),
) -> Any:
    payload = payload or {}
    state = load_state(db)
    try:
        result = _tdsr_apply_without_expense_tags(state, payload, request.query_params)
    except ValueError as error:
        return _error(status.HTTP_400_BAD_REQUEST, str(error))
    push_audit(
        state,
        _actor_id(request),
        "TDS_RECEIVABLES_WITHOUT_EXPENSE_TAGS_SAVE",
        "TdsReceivablesFinalRows",
        _tdsr_company_id(payload) or _tdsr_company_id(request.query_params),
        None,
        result,
        {"clientId": _tdsr_company_id(payload) or _tdsr_company_id(request.query_params)},
    )
    save_state(db, state)
    db.commit()
    return result


@router.get("/tds-receivables/accounted/section-maps/saved")
def get_tds_receivables_section_maps(request: Request, db: Session = Depends(get_db)) -> dict[str, Any]:
    company_id = _tdsr_company_id(request.query_params)
    if not company_id:
        return {"rows": []}
    rows = [
        row
        for row in load_state(db)["tdsReceivablesSectionMaps"]
        if _books_text(row.get("company_id") or row.get("entity_id")) == company_id
    ]
    rows.sort(key=lambda row: _books_text(row.get("updatedAt") or row.get("createdAt")))
    return {"rows": rows}


@router.post("/tds-receivables/accounted/section-maps/save")
def save_tds_receivables_section_maps(
    request: Request,
    payload: dict[str, Any] | None = None,
    db: Session = Depends(get_db),
) -> Any:
    payload = payload or {}
    state = load_state(db)
    try:
        result = _tdsr_save_section_maps(state, payload, request.query_params, _actor_id(request))
    except ValueError as error:
        return _error(status.HTTP_400_BAD_REQUEST, str(error))
    save_state(db, state)
    db.commit()
    return result


@router.post("/tds-receivables/accounted/final-rows/save")
def save_tds_receivables_final_rows(
    request: Request,
    payload: dict[str, Any] | None = None,
    db: Session = Depends(get_db),
) -> Any:
    payload = payload or {}
    state = load_state(db)
    try:
        result = _tdsr_save_final_rows(state, payload, request.query_params)
    except ValueError as error:
        return _error(status.HTTP_400_BAD_REQUEST, str(error))
    push_audit(
        state,
        _actor_id(request),
        "TDS_RECEIVABLES_FINAL_ROWS_SAVE",
        "TdsReceivablesFinalRows",
        result.get("company_id"),
        None,
        result,
        {"clientId": result.get("company_id")},
    )
    save_state(db, state)
    db.commit()
    return result


@router.get("/tds-receivables/accounted/export")
def export_tds_receivables(request: Request, db: Session = Depends(get_db)) -> Response:
    return _tdsr_export_response(load_state(db), request)
