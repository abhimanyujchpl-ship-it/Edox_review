from __future__ import annotations

import csv
from datetime import date, datetime
from decimal import Decimal
import hashlib
import html
import io
import json
from pathlib import Path
import re
import time
from typing import Any

from fastapi import APIRouter, Depends, HTTPException, Request, Response, status
from fastapi.responses import StreamingResponse
from sqlalchemy import text
from sqlalchemy.orm import Session

from app.core.database import get_db
from app.core.license_access import resolve_user_workspace
from app.core.security import LocalAuthUser, get_current_user
from app.models.admin import AdminFinancialYear
from app.models.company import Company
from app.models.tenancy import WorkspaceLicense

router = APIRouter()

LEDGER_TYPES = {"credit", "cash", "liability"}
LEDGER_TABLES = {
    "credit": "credit_ledger",
    "cash": "cash_ledger",
    "liability": "liability_ledger",
}
MONTH_NAMES = {
    "JAN": "01",
    "FEB": "02",
    "MAR": "03",
    "APR": "04",
    "MAY": "05",
    "JUN": "06",
    "JUL": "07",
    "AUG": "08",
    "SEP": "09",
    "OCT": "10",
    "NOV": "11",
    "DEC": "12",
}
REGISTRATION_TYPES = {"regular", "qrmp", "composition", "isd", "tds_tcs"}
FILING_FREQUENCIES = {"monthly", "quarterly"}
GSTR1A_STATUSES = {"NOT_REVIEWED", "NOT_REQUIRED", "REQUIRED", "IN_PROGRESS", "COMPLETED"}
APPROVAL_STATUSES = {"DRAFT", "APPROVED", "REOPENED"}
PMT06_STATUSES = {"NOT_REQUIRED", "PENDING", "PREPARED", "PAID", "FAILED"}
RECON_TOLERANCE = 1

DATA_SOURCES = (
    {"key": "gstr1", "label": "GSTR-1", "table": "gstr1_data", "sum_sql": "COALESCE(SUM(taxable_value), 0)::numeric"},
    {"key": "einvoice", "label": "E-Invoice", "table": "e_invoice_data", "sum_sql": "COALESCE(SUM(taxable_value), 0)::numeric"},
    {"key": "gstr2b", "label": "GSTR-2B / IMS", "table": "gstr2b_data", "sum_sql": "COALESCE(SUM(taxable_value), 0)::numeric"},
    {"key": "booksSales", "label": "Books Sales", "table": "books_sales", "sum_sql": "COALESCE(SUM(taxable_value), 0)::numeric"},
    {"key": "booksPurchases", "label": "Books Purchases", "table": "books_purchases", "sum_sql": "COALESCE(SUM(taxable_value), 0)::numeric"},
    {"key": "gstr3b", "label": "GSTR-3B", "table": "gstr3b_data", "sum_sql": "0::numeric"},
)

SOURCE_GROUPS = (
    {"key": "gstr1", "label": "GSTR-1", "data_key": "gstr1", "upload_types": ("gstr1",)},
    {"key": "gstr2b", "label": "GSTR-2B / IMS", "data_key": "gstr2b", "upload_types": ("gstr2b", "ims")},
    {"key": "sales", "label": "Books Sales", "data_key": "booksSales", "upload_types": ("books_sales", "books_sales_import")},
    {"key": "purchases", "label": "Books Purchases", "data_key": "booksPurchases", "upload_types": ("books_purchases", "books_purchases_import")},
    {"key": "gstr3b", "label": "GSTR-3B", "data_key": "gstr3b", "upload_types": ("gstr3b",)},
)

TAG_STREAMS = (
    {
        "key": "sales_gstr1_books",
        "label": "Sales vs GSTR-1",
        "tag_table": "gstr1_books_tags",
        "source_table": "gstr1_data",
        "source_id": "gstr1_id",
        "source_count_key": "gstr1",
        "book_count_key": "booksSales",
        "doc_sql": "COALESCE(s.invoice_number, CONCAT('GSTR1-', s.id::text))",
    },
    {
        "key": "sales_einvoice_books",
        "label": "Sales vs E-Invoice",
        "tag_table": "einvoice_books_tags",
        "source_table": "e_invoice_data",
        "source_id": "einvoice_id",
        "source_count_key": "einvoice",
        "book_count_key": "booksSales",
        "doc_sql": "COALESCE(s.invoice_number, CONCAT('EINV-', s.id::text))",
    },
    {
        "key": "purchases_2b_books",
        "label": "Books ITC vs 2B",
        "tag_table": "gstr2b_purchases_tags",
        "source_table": "gstr2b_data",
        "source_id": "gstr2b_id",
        "source_count_key": "gstr2b",
        "book_count_key": "booksPurchases",
        "doc_sql": "COALESCE(s.invoice_number, s.note_number, s.boe_number, CONCAT('2B-', s.id::text))",
    },
)


def _parse_positive_int(value: Any) -> int | None:
    try:
        parsed = int(str(value or "").strip())
    except (TypeError, ValueError):
        return None
    return parsed if parsed > 0 else None


def _row_dict(row: Any) -> dict[str, Any]:
    return dict(row._mapping if hasattr(row, "_mapping") else row)


def _rows(db: Session, sql: str, params: dict[str, Any]) -> list[dict[str, Any]]:
    return [_row_dict(row) for row in db.execute(text(sql), params).mappings().all()]


def _single_row(db: Session, sql: str, params: dict[str, Any]) -> dict[str, Any]:
    row = db.execute(text(sql), params).mappings().first()
    return _row_dict(row) if row else {}


def _number(value: Any, fallback: float = 0.0) -> float:
    if value is None or value == "":
        return fallback
    try:
        return float(value)
    except (TypeError, ValueError):
        text_value = re.sub(r"[^0-9.\-+]", "", str(value))
        try:
            return float(text_value)
        except ValueError:
            return fallback


def _int_value(value: Any) -> int | None:
    if value is None or value == "":
        return None
    try:
        return int(float(str(value).replace(",", "").strip()))
    except (TypeError, ValueError):
        return None


def _clean_text(value: Any, limit: int | None = None) -> str:
    text_value = str(value or "").strip()
    if text_value in {"-", "None", "null"}:
        text_value = ""
    return text_value[:limit] if limit else text_value


def _enum(value: Any, allowed: set[str], fallback: str) -> str:
    normalized = str(value or "").strip().upper()
    return normalized if normalized in allowed else fallback


def _lower_enum(value: Any, allowed: set[str], fallback: str) -> str:
    normalized = str(value or "").strip().lower()
    return normalized if normalized in allowed else fallback


def _bool_value(value: Any, fallback: bool = False) -> bool:
    if isinstance(value, bool):
        return value
    if isinstance(value, (int, float)):
        return value != 0
    normalized = str(value or "").strip().lower()
    if normalized in {"true", "1", "yes", "y", "on"}:
        return True
    if normalized in {"false", "0", "no", "n", "off"}:
        return False
    return fallback


def _json_dumps(value: Any) -> str:
    return json.dumps(value if value is not None else {}, default=str)


def _json_dict(value: Any) -> dict[str, Any]:
    return value if isinstance(value, dict) else {}


def _as_array(value: Any) -> list[Any]:
    return value if isinstance(value, list) else []


def _repo_root() -> Path:
    return Path(__file__).resolve().parents[6]


def _uploads_root() -> Path:
    return (_repo_root() / "modules" / "compliance_gst" / "Finance Tool" / "server" / "uploads").resolve()


def _safe_filename(value: Any, fallback: str = "upload") -> str:
    name = Path(str(value or fallback)).name
    safe = re.sub(r"[^A-Za-z0-9_.-]+", "_", name).strip("._")
    return safe or fallback


def _store_upload(original_filename: str, content: bytes) -> str:
    safe_name = _safe_filename(original_filename)
    token = hashlib.sha1(f"{time.time_ns()}:{safe_name}".encode("utf-8")).hexdigest()[:8]
    stored = f"imports/{int(time.time() * 1000)}-{token}-{safe_name}"
    root = _uploads_root()
    target = (root / stored).resolve()
    try:
        target.relative_to(root)
    except ValueError as exc:
        raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail="Invalid upload file name.") from exc
    target.parent.mkdir(parents=True, exist_ok=True)
    target.write_bytes(content)
    return stored


def _resolve_workspace(db: Session, request: Request, user: LocalAuthUser) -> WorkspaceLicense:
    return resolve_user_workspace(db=db, user_id=user.id, request=request)


def _company_or_404(db: Session, workspace_id: int, company_id: int) -> Company:
    company = db.query(Company).filter(Company.id == company_id).first()
    if not company or int(company.workspace_id or 0) != int(workspace_id):
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Client not found.")
    return company


def _resolve_company(db: Session, request: Request, user: LocalAuthUser, client_id: int) -> tuple[WorkspaceLicense, Company]:
    workspace = _resolve_workspace(db, request, user)
    return workspace, _company_or_404(db, int(workspace.id), client_id)


def _financial_year_context(
    db: Session,
    *,
    workspace_id: int,
    client_id: int,
    financial_year_id: int,
) -> dict[str, Any]:
    admin_row = (
        db.query(AdminFinancialYear)
        .filter(AdminFinancialYear.id == financial_year_id, AdminFinancialYear.workspace_id == workspace_id)
        .first()
    )
    if admin_row:
        return {
            "id": int(admin_row.id),
            "client_id": client_id,
            "name": admin_row.fy_year or admin_row.name or "",
            "year_start": admin_row.start_date.isoformat() if admin_row.start_date else None,
            "year_end": admin_row.end_date.isoformat() if admin_row.end_date else None,
        }
    row = db.execute(
        text(
            """
            SELECT id, client_id, year_start, year_end, name, is_active
              FROM financial_years
             WHERE id = :financial_year_id AND client_id = :client_id
             LIMIT 1
            """
        ),
        {"financial_year_id": financial_year_id, "client_id": client_id},
    ).mappings().first()
    if not row:
        raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail="Invalid financial year.")
    return _row_dict(row)


def _normalize_return_period(value: Any) -> str | None:
    raw = str(value or "").strip().upper()
    if not raw:
        return None
    digits = re.sub(r"[^0-9]", "", raw)
    if re.fullmatch(r"\d{6}", digits):
        return digits
    match = re.fullmatch(r"([A-Z]{3})[-\s]?(\d{2,4})", raw)
    if not match:
        return None
    month = MONTH_NAMES.get(match.group(1))
    if not month:
        return None
    year = match.group(2)
    return f"{month}{('20' + year) if len(year) == 2 else year}"


def _require_month_close_period(value: Any) -> str:
    period = _normalize_return_period(value)
    if not period or not re.fullmatch(r"\d{6}", period):
        raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail="MMYYYY returnPeriod is required.")
    return period


def _parse_iso_date_filter(value: Any) -> str | None:
    raw = str(value or "").strip()
    if not raw:
        return None
    if not re.fullmatch(r"\d{4}-\d{2}-\d{2}", raw):
        raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail="Invalid date format. Use YYYY-MM-DD.")
    try:
        date.fromisoformat(raw)
    except ValueError as exc:
        raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail="Invalid date format. Use YYYY-MM-DD.") from exc
    return raw


def _parse_date_value(value: Any) -> str | None:
    if value is None or value == "":
        return None
    if isinstance(value, datetime):
        return value.date().isoformat()
    if isinstance(value, date):
        return value.isoformat()
    text_value = str(value).strip().replace('"', "")
    if not text_value or text_value == "-":
        return None
    if " " in text_value:
        text_value = text_value.split(" ")[0]
    if re.fullmatch(r"\d{4}-\d{2}-\d{2}", text_value):
        return text_value
    dmy = re.fullmatch(r"(\d{1,2})[/-](\d{1,2})[/-](\d{2,4})", text_value)
    if dmy:
        year = dmy.group(3)
        if len(year) == 2:
            year = f"20{year}" if int(year) < 50 else f"19{year}"
        return f"{year}-{dmy.group(2).zfill(2)}-{dmy.group(1).zfill(2)}"
    return None


def _ledger_period_expr(column_ref: str) -> str:
    return f"""(
    CASE
      WHEN {column_ref} IS NULL OR TRIM({column_ref}) = '' THEN NULL
      WHEN REGEXP_REPLACE({column_ref}, '[^0-9]', '', 'g') ~ '^\\d{{6}}$'
        THEN REGEXP_REPLACE({column_ref}, '[^0-9]', '', 'g')
      WHEN UPPER({column_ref}) ~ '^[A-Z]{{3}}[- ]?\\d{{2}}$'
        THEN TO_CHAR(TO_DATE(REPLACE(UPPER({column_ref}), ' ', '-'), 'MON-YY'), 'MMYYYY')
      WHEN UPPER({column_ref}) ~ '^[A-Z]{{3}}[- ]?\\d{{4}}$'
        THEN TO_CHAR(TO_DATE(REPLACE(UPPER({column_ref}), ' ', '-'), 'MON-YYYY'), 'MMYYYY')
      ELSE NULL
    END
  )"""


def _ledger_config(ledger_type: str) -> dict[str, str]:
    if ledger_type == "credit":
        period_expr = _ledger_period_expr("tax_period")
        return {
            "table": "credit_ledger",
            "period_column": "tax_period",
            "date_expr": f"COALESCE(date, TO_DATE({period_expr}, 'MMYYYY'))",
            "order_by": "date ASC NULLS LAST, sr_no ASC NULLS LAST, id ASC",
        }
    if ledger_type == "cash":
        period_expr = _ledger_period_expr("tax_period")
        return {
            "table": "cash_ledger",
            "period_column": "tax_period",
            "date_expr": f"COALESCE(reporting_date, date_of_deposit, TO_DATE({period_expr}, 'MMYYYY'))",
            "order_by": "date_of_deposit ASC NULLS LAST, sr_no ASC NULLS LAST, id ASC",
        }
    period_expr = _ledger_period_expr("tax_period")
    return {
        "table": "liability_ledger",
        "period_column": "tax_period",
        "date_expr": f"TO_DATE({period_expr}, 'MMYYYY')",
        "order_by": f"TO_DATE({_ledger_period_expr('tax_period')}, 'MMYYYY') ASC NULLS LAST, id ASC",
    }


def _ledger_filter_sql(query: Any, params: dict[str, Any], *, period_column: str, date_expr: str) -> str:
    filters: list[str] = []
    return_period = _normalize_return_period(query.get("returnPeriod") or query.get("return_period"))
    if return_period:
        filters.append(f"{_ledger_period_expr(period_column)} = :return_period")
        params["return_period"] = return_period
    start_date = _parse_iso_date_filter(query.get("start_date") or query.get("startDate"))
    end_date = _parse_iso_date_filter(query.get("end_date") or query.get("endDate"))
    if start_date:
        filters.append(f"{date_expr} >= CAST(:start_date AS date)")
        params["start_date"] = start_date
    if end_date:
        filters.append(f"{date_expr} <= CAST(:end_date AS date)")
        params["end_date"] = end_date
    return (" AND " + " AND ".join(filters)) if filters else ""


def _ledger_select_columns(ledger_type: str, compact: bool) -> str:
    if not compact:
        return "*"
    if ledger_type == "credit":
        return """
          id, sr_no, date, reference_no, tax_period, description, transaction_type,
          credit_igst, credit_cgst, credit_sgst, credit_cess, credit_total,
          balance_igst, balance_cgst, balance_sgst, balance_cess, balance_total,
          is_frozen
        """
    if ledger_type == "cash":
        return """
          id, sr_no, date_of_deposit, reference_no, tax_period, description, transaction_type,
          igst_total_debit, cgst_total_debit, sgst_total_debit, cess_total_debit,
          igst_total_debit AS igst_total_deposit,
          cgst_total_debit AS cgst_total_deposit,
          sgst_total_debit AS sgst_total_deposit,
          cess_total_debit AS cess_total_deposit,
          igst_total_balance, cgst_total_balance, sgst_total_balance, cess_total_balance,
          is_frozen
        """
    return """
      id, tax_period,
      gstr3b_igst, gstr3b_cgst, gstr3b_sgst, gstr3b_cess,
      gstr2b_igst, gstr2b_cgst, gstr2b_sgst, gstr2b_cess,
      diff_igst, diff_cgst, diff_sgst, diff_cess,
      cumulative_igst, cumulative_cgst, cumulative_sgst, cumulative_cess,
      percent_igst, percent_cgst, percent_sgst, percent_cess,
      is_frozen
    """


def _ledger_summary(ledger_type: str, rows: list[dict[str, Any]]) -> dict[str, Any]:
    if ledger_type == "credit":
        summary = {
            "totalRecords": len(rows),
            "openingBalance": {"igst": 0, "cgst": 0, "sgst": 0, "cess": 0, "total": 0},
            "closingBalance": {"igst": 0, "cgst": 0, "sgst": 0, "cess": 0, "total": 0},
            "totalCredit": {"igst": 0, "cgst": 0, "sgst": 0, "cess": 0, "total": 0},
            "totalDebit": {"igst": 0, "cgst": 0, "sgst": 0, "cess": 0, "total": 0},
        }
        for index, row in enumerate(rows):
            if index == 0:
                summary["openingBalance"] = {
                    "igst": _number(row.get("balance_igst")) - _number(row.get("credit_igst")),
                    "cgst": _number(row.get("balance_cgst")) - _number(row.get("credit_cgst")),
                    "sgst": _number(row.get("balance_sgst")) - _number(row.get("credit_sgst")),
                    "cess": _number(row.get("balance_cess")) - _number(row.get("credit_cess")),
                }
                summary["openingBalance"]["total"] = sum(summary["openingBalance"].values())
            target = "totalCredit" if row.get("transaction_type") == "Credit" else "totalDebit" if row.get("transaction_type") == "Debit" else None
            if target:
                for key, field in (("igst", "credit_igst"), ("cgst", "credit_cgst"), ("sgst", "credit_sgst"), ("cess", "credit_cess"), ("total", "credit_total")):
                    summary[target][key] += _number(row.get(field))
            if index == len(rows) - 1:
                summary["closingBalance"] = {
                    "igst": _number(row.get("balance_igst")),
                    "cgst": _number(row.get("balance_cgst")),
                    "sgst": _number(row.get("balance_sgst")),
                    "cess": _number(row.get("balance_cess")),
                    "total": _number(row.get("balance_total")),
                }
        return summary
    if ledger_type == "cash":
        summary = {
            "totalRecords": len(rows),
            "totalDeposits": {"igst": 0, "cgst": 0, "sgst": 0, "cess": 0},
            "totalDebits": {"igst": 0, "cgst": 0, "sgst": 0, "cess": 0},
            "closingBalance": {"igst": 0, "cgst": 0, "sgst": 0, "cess": 0},
        }
        for index, row in enumerate(rows):
            target = "totalDeposits" if row.get("transaction_type") == "Credit" else "totalDebits" if row.get("transaction_type") == "Debit" else None
            if target:
                for key, field in (("igst", "igst_total_debit"), ("cgst", "cgst_total_debit"), ("sgst", "sgst_total_debit"), ("cess", "cess_total_debit")):
                    summary[target][key] += _number(row.get(field))
            if index == len(rows) - 1:
                summary["closingBalance"] = {
                    "igst": _number(row.get("igst_total_balance")),
                    "cgst": _number(row.get("cgst_total_balance")),
                    "sgst": _number(row.get("sgst_total_balance")),
                    "cess": _number(row.get("cess_total_balance")),
                }
        return summary
    summary = {
        "totalRecords": len(rows),
        "totalGstr3b": {"igst": 0, "cgst": 0, "sgst": 0, "cess": 0},
        "totalGstr2b": {"igst": 0, "cgst": 0, "sgst": 0, "cess": 0},
        "totalDiff": {"igst": 0, "cgst": 0, "sgst": 0, "cess": 0},
    }
    for row in rows:
        for key in ("igst", "cgst", "sgst", "cess"):
            summary["totalGstr3b"][key] += _number(row.get(f"gstr3b_{key}"))
            summary["totalGstr2b"][key] += _number(row.get(f"gstr2b_{key}"))
            summary["totalDiff"][key] += _number(row.get(f"diff_{key}"))
    return summary


def _export_scalar(value: Any) -> Any:
    if isinstance(value, (date, datetime)):
        return value.isoformat()
    if isinstance(value, Decimal):
        return float(value)
    if isinstance(value, (dict, list)):
        return json.dumps(value, default=str, separators=(",", ":"))
    return "" if value is None else value


def _rows_to_csv_response(rows: list[dict[str, Any]], filename: str) -> StreamingResponse:
    buffer = io.StringIO()
    if rows:
        columns = list(rows[0].keys())
        writer = csv.DictWriter(buffer, fieldnames=columns, lineterminator="\n")
        writer.writeheader()
        for row in rows:
            writer.writerow({key: _export_scalar(row.get(key)) for key in columns})
    safe_name = _safe_filename(filename, "export.csv")
    if not safe_name.lower().endswith(".csv"):
        safe_name += ".csv"
    return StreamingResponse(
        io.BytesIO(buffer.getvalue().encode("utf-8")),
        media_type="text/csv; charset=utf-8",
        headers={"Content-Disposition": f'attachment; filename="{safe_name}"'},
    )


def _xlsx_response(rows: list[dict[str, Any]], sheet_name: str, filename: str) -> StreamingResponse:
    try:
        from openpyxl import Workbook
        from openpyxl.styles import Font, PatternFill
        from openpyxl.utils import get_column_letter
    except ImportError as exc:
        raise HTTPException(status_code=status.HTTP_500_INTERNAL_SERVER_ERROR, detail=f"openpyxl unavailable: {exc}") from exc

    workbook = Workbook()
    sheet = workbook.active
    sheet.title = re.sub(r"[:\\/?*\[\]]+", "_", sheet_name)[:31] or "Sheet"
    columns = list(rows[0].keys()) if rows else []
    if columns:
        sheet.append(columns)
        for cell in sheet[1]:
            cell.font = Font(bold=True, color="FFFFFFFF")
            cell.fill = PatternFill("solid", fgColor="FF37474F")
        for row in rows:
            sheet.append([_export_scalar(row.get(column)) for column in columns])
        for index, column in enumerate(columns, start=1):
            sheet.column_dimensions[get_column_letter(index)].width = min(48, max(12, len(column) + 2))
        sheet.freeze_panes = "A2"
    output = io.BytesIO()
    workbook.save(output)
    output.seek(0)
    safe_name = _safe_filename(filename, "export.xlsx")
    if not safe_name.lower().endswith(".xlsx"):
        safe_name += ".xlsx"
    return StreamingResponse(
        output,
        media_type="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
        headers={"Content-Disposition": f'attachment; filename="{safe_name}"'},
    )


def _ledger_rows_response(
    db: Session,
    *,
    ledger_type: str,
    client_id: int,
    financial_year_id: int,
    request: Request,
) -> dict[str, Any]:
    config = _ledger_config(ledger_type)
    params = {"client_id": client_id, "financial_year_id": financial_year_id}
    filter_sql = _ledger_filter_sql(
        request.query_params,
        params,
        period_column=config["period_column"],
        date_expr=config["date_expr"],
    )
    compact = str(request.query_params.get("compact") or "").strip().lower() == "true"
    rows = _rows(
        db,
        f"""
        SELECT {_ledger_select_columns(ledger_type, compact)}
          FROM {config["table"]}
         WHERE client_id = :client_id
           AND financial_year_id = :financial_year_id{filter_sql}
         ORDER BY {config["order_by"]}
        """,
        params,
    )
    return {"data": rows, "summary": _ledger_summary(ledger_type, rows)}


def _create_upload_record(
    db: Session,
    *,
    client_id: int,
    financial_year_id: int,
    user_id: int | None,
    upload_type: str,
    original_filename: str,
    stored_filename: str,
    file_size: int,
) -> int:
    row = db.execute(
        text(
            """
            INSERT INTO uploads (
                client_id, financial_year_id, user_id,
                file_name, file_type, upload_type, status,
                records_processed, records_success, records_failed,
                original_filename, stored_filename, file_size
            ) VALUES (
                :client_id, :financial_year_id, :user_id,
                :file_name, :file_type, :upload_type, 'processing',
                0, 0, 0,
                :original_filename, :stored_filename, :file_size
            )
            RETURNING id
            """
        ),
        {
            "client_id": client_id,
            "financial_year_id": financial_year_id,
            "user_id": user_id,
            "file_name": stored_filename or original_filename,
            "file_type": Path(original_filename).suffix.replace(".", "").upper() or upload_type,
            "upload_type": upload_type,
            "original_filename": original_filename,
            "stored_filename": stored_filename,
            "file_size": file_size,
        },
    ).mappings().first()
    db.commit()
    if not row:
        raise HTTPException(status_code=status.HTTP_500_INTERNAL_SERVER_ERROR, detail="Failed to create upload record.")
    return int(row["id"])


def _set_upload_status(db: Session, upload_id: int, *, status_value: str, count: int = 0, error_message: str | None = None) -> None:
    db.execute(
        text(
            """
            UPDATE uploads
               SET status = :status,
                   records_processed = :records_processed,
                   records_success = CASE WHEN :status = 'completed' THEN :records_processed ELSE records_success END,
                   records_failed = CASE WHEN :status = 'completed' THEN 0 ELSE records_failed END,
                   error_message = :error_message
             WHERE id = :upload_id
            """
        ),
        {"upload_id": upload_id, "status": status_value, "records_processed": count, "error_message": error_message},
    )
    db.commit()


def _csv_lines(content: bytes) -> list[list[str]]:
    text_value = content.decode("utf-8-sig", errors="replace")
    return [row for row in csv.reader(text_value.splitlines())]


def _find_csv_header(rows: list[list[str]]) -> int:
    for index, row in enumerate(rows):
        joined = ",".join(str(item) for item in row)
        if "Sr.No" in joined or "Sr. No" in joined:
            return index
    return -1


def _parse_credit_records(content: bytes) -> list[dict[str, Any]]:
    rows = _csv_lines(content)
    header_index = _find_csv_header(rows)
    if header_index < 0:
        raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail="Invalid CSV format: Header row not found")
    records: list[dict[str, Any]] = []
    for row in rows[header_index + 1 :]:
        if not row:
            continue
        first = _clean_text(row[0] if row else "")
        if not first or first.lower().startswith("opening balance") or len(row) < 16:
            continue
        records.append(
            {
                "sr_no": _int_value(row[0]),
                "date": _parse_date_value(row[1]),
                "reference_no": _clean_text(row[2]),
                "tax_period": _clean_text(row[3]),
                "description": _clean_text(row[4]),
                "transaction_type": "Credit" if "credit" in _clean_text(row[5]).lower() else "Debit",
                "credit_igst": _number(row[6]),
                "credit_cgst": _number(row[7]),
                "credit_sgst": _number(row[8]),
                "credit_cess": _number(row[9]),
                "credit_total": _number(row[10]),
                "balance_igst": _number(row[11]),
                "balance_cgst": _number(row[12]),
                "balance_sgst": _number(row[13]),
                "balance_cess": _number(row[14]),
                "balance_total": _number(row[15]),
            }
        )
    return records


def _parse_cash_records(content: bytes) -> list[dict[str, Any]]:
    rows = _csv_lines(content)
    header_index = _find_csv_header(rows)
    if header_index < 0:
        raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail="Invalid CSV format: Header row not found")
    records: list[dict[str, Any]] = []
    for row in rows[header_index + 1 :]:
        first = _clean_text(row[0] if row else "")
        if not first or first.lower().startswith("opening balance") or len(row) < 56:
            continue
        records.append(
            {
                "sr_no": _int_value(row[0]),
                "date_of_deposit": _parse_date_value(row[1]),
                "time_of_deposit": _clean_text(row[2]) or None,
                "reporting_date": _parse_date_value(row[3]),
                "reference_no": _clean_text(row[4]),
                "tax_period": _clean_text(row[5]),
                "description": _clean_text(row[6]),
                "transaction_type": "Credit" if "credit" in _clean_text(row[7]).lower() else "Debit",
                "igst_tax_debit": _number(row[8]),
                "igst_interest_debit": _number(row[9]),
                "igst_penalty_debit": _number(row[10]),
                "igst_fee_debit": _number(row[11]),
                "igst_others_debit": _number(row[12]),
                "igst_total_debit": _number(row[13]),
                "cgst_tax_debit": _number(row[14]),
                "cgst_interest_debit": _number(row[15]),
                "cgst_penalty_debit": _number(row[16]),
                "cgst_fee_debit": _number(row[17]),
                "cgst_others_debit": _number(row[18]),
                "cgst_total_debit": _number(row[19]),
                "sgst_tax_debit": _number(row[20]),
                "sgst_interest_debit": _number(row[21]),
                "sgst_penalty_debit": _number(row[22]),
                "sgst_fee_debit": _number(row[23]),
                "sgst_others_debit": _number(row[24]),
                "sgst_total_debit": _number(row[25]),
                "cess_tax_debit": _number(row[26]),
                "cess_interest_debit": _number(row[27]),
                "cess_penalty_debit": _number(row[28]),
                "cess_fee_debit": _number(row[29]),
                "cess_others_debit": _number(row[30]),
                "cess_total_debit": _number(row[31]),
                "igst_tax_balance": _number(row[32]),
                "igst_interest_balance": _number(row[33]),
                "igst_penalty_balance": _number(row[34]),
                "igst_fee_balance": _number(row[35]),
                "igst_others_balance": _number(row[36]),
                "igst_total_balance": _number(row[37]),
                "cgst_tax_balance": _number(row[38]),
                "cgst_interest_balance": _number(row[39]),
                "cgst_penalty_balance": _number(row[40]),
                "cgst_fee_balance": _number(row[41]),
                "cgst_others_balance": _number(row[42]),
                "cgst_total_balance": _number(row[43]),
                "sgst_tax_balance": _number(row[44]),
                "sgst_interest_balance": _number(row[45]),
                "sgst_penalty_balance": _number(row[46]),
                "sgst_fee_balance": _number(row[47]),
                "sgst_others_balance": _number(row[48]),
                "sgst_total_balance": _number(row[49]),
                "cess_tax_balance": _number(row[50]),
                "cess_interest_balance": _number(row[51]),
                "cess_penalty_balance": _number(row[52]),
                "cess_fee_balance": _number(row[53]),
                "cess_others_balance": _number(row[54]),
                "cess_total_balance": _number(row[55]),
            }
        )
    return records


def _workbook_grid(filename: str, content: bytes) -> list[list[Any]]:
    suffix = Path(filename or "").suffix.lower()
    if suffix in {".xlsx", ".xlsm"}:
        try:
            from openpyxl import load_workbook
        except ImportError as exc:
            raise HTTPException(status_code=status.HTTP_500_INTERNAL_SERVER_ERROR, detail=f"openpyxl unavailable: {exc}") from exc
        workbook = load_workbook(io.BytesIO(content), read_only=True, data_only=True)
        sheet = workbook[workbook.sheetnames[0]]
        return [list(row) for row in sheet.iter_rows(values_only=True)]
    if suffix == ".xls":
        try:
            import xlrd
        except ImportError as exc:
            raise HTTPException(
                status_code=status.HTTP_400_BAD_REQUEST,
                detail="Legacy .xls files require xlrd on the backend. Save the workbook as .xlsx and upload again.",
            ) from exc
        workbook = xlrd.open_workbook(file_contents=content)
        sheet = workbook.sheet_by_index(0)
        return [[sheet.cell_value(row_index, col_index) for col_index in range(sheet.ncols)] for row_index in range(sheet.nrows)]
    raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail="Only Excel files are allowed.")


def _parse_liability_records(filename: str, content: bytes) -> list[dict[str, Any]]:
    grid = _workbook_grid(filename, content)
    data_start = -1
    for index, row in enumerate(grid):
        first = _clean_text(row[0] if row else "")
        if re.search(r"[A-Za-z]{3}-?\d{2,4}|\d{6}", first):
            data_start = index
            break
    if data_start < 0:
        raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail="Invalid Excel format: Data rows not found")
    records: list[dict[str, Any]] = []
    cumulative = {"igst": 0.0, "cgst": 0.0, "sgst": 0.0, "cess": 0.0}
    for row in grid[data_start:]:
        first = _clean_text(row[0] if row else "")
        if not first or not re.search(r"[A-Za-z]{3}-?\d{2,4}|\d{6}", first):
            continue
        gstr3b = {"igst": _number(row[1] if len(row) > 1 else 0), "cgst": _number(row[2] if len(row) > 2 else 0), "sgst": _number(row[3] if len(row) > 3 else 0), "cess": _number(row[4] if len(row) > 4 else 0)}
        gstr2b = {"igst": _number(row[5] if len(row) > 5 else 0), "cgst": _number(row[6] if len(row) > 6 else 0), "sgst": _number(row[7] if len(row) > 7 else 0), "cess": _number(row[8] if len(row) > 8 else 0)}
        diff = {key: gstr3b[key] - gstr2b[key] for key in ("igst", "cgst", "sgst", "cess")}
        for key in cumulative:
            cumulative[key] += diff[key]
        percent = {key: (cumulative[key] / gstr2b[key] * 100) if gstr2b[key] else 0 for key in cumulative}
        records.append(
            {
                "tax_period": first,
                "gstr3b_igst": gstr3b["igst"],
                "gstr3b_cgst": gstr3b["cgst"],
                "gstr3b_sgst": gstr3b["sgst"],
                "gstr3b_cess": gstr3b["cess"],
                "gstr2b_igst": gstr2b["igst"],
                "gstr2b_cgst": gstr2b["cgst"],
                "gstr2b_sgst": gstr2b["sgst"],
                "gstr2b_cess": gstr2b["cess"],
                "diff_igst": diff["igst"],
                "diff_cgst": diff["cgst"],
                "diff_sgst": diff["sgst"],
                "diff_cess": diff["cess"],
                "cumulative_igst": cumulative["igst"],
                "cumulative_cgst": cumulative["cgst"],
                "cumulative_sgst": cumulative["sgst"],
                "cumulative_cess": cumulative["cess"],
                "percent_igst": percent["igst"],
                "percent_cgst": percent["cgst"],
                "percent_sgst": percent["sgst"],
                "percent_cess": percent["cess"],
            }
        )
    return records


def _form_text(form: Any, *keys: str) -> str:
    for key in keys:
        value = form.get(key)
        if value is not None and not hasattr(value, "filename"):
            text_value = str(value).strip()
            if text_value:
                return text_value
    return ""


def _insert_ledger_records(
    db: Session,
    *,
    ledger_type: str,
    client_id: int,
    financial_year_id: int,
    upload_id: int,
    gstin: str,
    records: list[dict[str, Any]],
) -> None:
    if ledger_type == "credit":
        sql = text(
            """
            INSERT INTO credit_ledger (
              client_id, financial_year_id, upload_id, gstin, sr_no, date, reference_no, tax_period,
              description, transaction_type, credit_igst, credit_cgst, credit_sgst, credit_cess, credit_total,
              balance_igst, balance_cgst, balance_sgst, balance_cess, balance_total
            ) VALUES (
              :client_id, :financial_year_id, :upload_id, :gstin, :sr_no, :date, :reference_no, :tax_period,
              :description, :transaction_type, :credit_igst, :credit_cgst, :credit_sgst, :credit_cess, :credit_total,
              :balance_igst, :balance_cgst, :balance_sgst, :balance_cess, :balance_total
            )
            """
        )
    elif ledger_type == "cash":
        sql = text(
            """
            INSERT INTO cash_ledger (
              client_id, financial_year_id, upload_id, gstin, sr_no, date_of_deposit, time_of_deposit, reporting_date,
              reference_no, tax_period, description, transaction_type,
              igst_tax_debit, igst_interest_debit, igst_penalty_debit, igst_fee_debit, igst_others_debit, igst_total_debit,
              cgst_tax_debit, cgst_interest_debit, cgst_penalty_debit, cgst_fee_debit, cgst_others_debit, cgst_total_debit,
              sgst_tax_debit, sgst_interest_debit, sgst_penalty_debit, sgst_fee_debit, sgst_others_debit, sgst_total_debit,
              cess_tax_debit, cess_interest_debit, cess_penalty_debit, cess_fee_debit, cess_others_debit, cess_total_debit,
              igst_tax_balance, igst_interest_balance, igst_penalty_balance, igst_fee_balance, igst_others_balance, igst_total_balance,
              cgst_tax_balance, cgst_interest_balance, cgst_penalty_balance, cgst_fee_balance, cgst_others_balance, cgst_total_balance,
              sgst_tax_balance, sgst_interest_balance, sgst_penalty_balance, sgst_fee_balance, sgst_others_balance, sgst_total_balance,
              cess_tax_balance, cess_interest_balance, cess_penalty_balance, cess_fee_balance, cess_others_balance, cess_total_balance
            ) VALUES (
              :client_id, :financial_year_id, :upload_id, :gstin, :sr_no, :date_of_deposit, :time_of_deposit, :reporting_date,
              :reference_no, :tax_period, :description, :transaction_type,
              :igst_tax_debit, :igst_interest_debit, :igst_penalty_debit, :igst_fee_debit, :igst_others_debit, :igst_total_debit,
              :cgst_tax_debit, :cgst_interest_debit, :cgst_penalty_debit, :cgst_fee_debit, :cgst_others_debit, :cgst_total_debit,
              :sgst_tax_debit, :sgst_interest_debit, :sgst_penalty_debit, :sgst_fee_debit, :sgst_others_debit, :sgst_total_debit,
              :cess_tax_debit, :cess_interest_debit, :cess_penalty_debit, :cess_fee_debit, :cess_others_debit, :cess_total_debit,
              :igst_tax_balance, :igst_interest_balance, :igst_penalty_balance, :igst_fee_balance, :igst_others_balance, :igst_total_balance,
              :cgst_tax_balance, :cgst_interest_balance, :cgst_penalty_balance, :cgst_fee_balance, :cgst_others_balance, :cgst_total_balance,
              :sgst_tax_balance, :sgst_interest_balance, :sgst_penalty_balance, :sgst_fee_balance, :sgst_others_balance, :sgst_total_balance,
              :cess_tax_balance, :cess_interest_balance, :cess_penalty_balance, :cess_fee_balance, :cess_others_balance, :cess_total_balance
            )
            """
        )
    else:
        sql = text(
            """
            INSERT INTO liability_ledger (
              client_id, financial_year_id, upload_id, gstin, tax_period,
              gstr3b_igst, gstr3b_cgst, gstr3b_sgst, gstr3b_cess,
              gstr2b_igst, gstr2b_cgst, gstr2b_sgst, gstr2b_cess,
              diff_igst, diff_cgst, diff_sgst, diff_cess,
              cumulative_igst, cumulative_cgst, cumulative_sgst, cumulative_cess,
              percent_igst, percent_cgst, percent_sgst, percent_cess
            ) VALUES (
              :client_id, :financial_year_id, :upload_id, :gstin, :tax_period,
              :gstr3b_igst, :gstr3b_cgst, :gstr3b_sgst, :gstr3b_cess,
              :gstr2b_igst, :gstr2b_cgst, :gstr2b_sgst, :gstr2b_cess,
              :diff_igst, :diff_cgst, :diff_sgst, :diff_cess,
              :cumulative_igst, :cumulative_cgst, :cumulative_sgst, :cumulative_cess,
              :percent_igst, :percent_cgst, :percent_sgst, :percent_cess
            )
            ON CONFLICT (client_id, financial_year_id, tax_period)
            DO UPDATE SET
              gstr3b_igst = EXCLUDED.gstr3b_igst,
              gstr3b_cgst = EXCLUDED.gstr3b_cgst,
              gstr3b_sgst = EXCLUDED.gstr3b_sgst,
              gstr3b_cess = EXCLUDED.gstr3b_cess,
              gstr2b_igst = EXCLUDED.gstr2b_igst,
              gstr2b_cgst = EXCLUDED.gstr2b_cgst,
              gstr2b_sgst = EXCLUDED.gstr2b_sgst,
              gstr2b_cess = EXCLUDED.gstr2b_cess,
              diff_igst = EXCLUDED.diff_igst,
              diff_cgst = EXCLUDED.diff_cgst,
              diff_sgst = EXCLUDED.diff_sgst,
              diff_cess = EXCLUDED.diff_cess,
              cumulative_igst = EXCLUDED.cumulative_igst,
              cumulative_cgst = EXCLUDED.cumulative_cgst,
              cumulative_sgst = EXCLUDED.cumulative_sgst,
              cumulative_cess = EXCLUDED.cumulative_cess,
              percent_igst = EXCLUDED.percent_igst,
              percent_cgst = EXCLUDED.percent_cgst,
              percent_sgst = EXCLUDED.percent_sgst,
              percent_cess = EXCLUDED.percent_cess,
              upload_id = EXCLUDED.upload_id,
              updated_at = CURRENT_TIMESTAMP
            """
        )
    for record in records:
        db.execute(
            sql,
            {
                **record,
                "client_id": client_id,
                "financial_year_id": financial_year_id,
                "upload_id": upload_id,
                "gstin": gstin or None,
            },
        )
    db.commit()


async def _ledger_import_response(
    *,
    ledger_type: str,
    request: Request,
    db: Session,
    user: LocalAuthUser,
) -> dict[str, Any]:
    form = await request.form()
    file_item = form.get("file")
    if file_item is None or not hasattr(file_item, "filename"):
        raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail="No file uploaded")
    client_id = _parse_positive_int(_form_text(form, "clientId", "client_id"))
    financial_year_id = _parse_positive_int(_form_text(form, "financialYearId", "financial_year_id"))
    if not client_id:
        raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail="Valid clientId is required.")
    if not financial_year_id:
        raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail="Valid financialYearId is required.")
    workspace, company = _resolve_company(db, request, user, client_id)
    _financial_year_context(db, workspace_id=int(workspace.id), client_id=client_id, financial_year_id=financial_year_id)

    original_filename = _safe_filename(getattr(file_item, "filename", None), f"{ledger_type}_ledger_upload")
    content = await file_item.read()
    if not content:
        raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail="No file uploaded")
    stored = _store_upload(original_filename, content)
    upload_id = _create_upload_record(
        db,
        client_id=client_id,
        financial_year_id=financial_year_id,
        user_id=int(user.id) if getattr(user, "id", None) else None,
        upload_type=f"{ledger_type.upper()}_LEDGER",
        original_filename=original_filename,
        stored_filename=stored,
        file_size=len(content),
    )
    try:
        if ledger_type == "credit":
            records = _parse_credit_records(content)
        elif ledger_type == "cash":
            records = _parse_cash_records(content)
        else:
            records = _parse_liability_records(original_filename, content)
        _insert_ledger_records(
            db,
            ledger_type=ledger_type,
            client_id=client_id,
            financial_year_id=financial_year_id,
            upload_id=upload_id,
            gstin=_form_text(form, "gstin", "selectedGstin", "selected_gstin") or str(company.gstin or ""),
            records=records,
        )
        _set_upload_status(db, upload_id, status_value="completed", count=len(records))
    except HTTPException:
        _set_upload_status(db, upload_id, status_value="error", error_message="Ledger import validation failed")
        raise
    except Exception as exc:
        db.rollback()
        _set_upload_status(db, upload_id, status_value="error", error_message=str(exc))
        raise HTTPException(status_code=status.HTTP_500_INTERNAL_SERVER_ERROR, detail=f"Failed to import {ledger_type} ledger") from exc
    label = f"{ledger_type} ledger"
    return {
        "success": True,
        "message": f"Successfully imported {len(records)} {label} records",
        "recordCount": len(records),
        "uploadId": upload_id,
    }


def _record_owner_client(db: Session, table_name: str, record_id: int) -> int:
    row = db.execute(text(f"SELECT client_id FROM {table_name} WHERE id = :record_id"), {"record_id": record_id}).mappings().first()
    if not row:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Record not found")
    client_id = _parse_positive_int(row.get("client_id"))
    if not client_id:
        raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail="Invalid record scope.")
    return client_id


def _ensure_record_editable(db: Session, table_name: str, record_id: int) -> None:
    row = db.execute(text(f"SELECT is_frozen FROM {table_name} WHERE id = :record_id"), {"record_id": record_id}).mappings().first()
    if not row:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Record not found")
    if bool(row.get("is_frozen")):
        raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail="Cannot edit frozen records")


def _payload_number(payload: dict[str, Any], key: str, fallback: float = 0.0) -> float:
    return _number(payload.get(key), fallback)


def _update_ledger_record(db: Session, *, ledger_type: str, record_id: int, payload: dict[str, Any]) -> dict[str, Any]:
    table = LEDGER_TABLES[ledger_type]
    _ensure_record_editable(db, table, record_id)
    if ledger_type == "credit":
        credit_total = sum(_payload_number(payload, key) for key in ("credit_igst", "credit_cgst", "credit_sgst", "credit_cess"))
        row = db.execute(
            text(
                """
                UPDATE credit_ledger
                   SET date = :date,
                       reference_no = :reference_no,
                       tax_period = :tax_period,
                       description = :description,
                       transaction_type = :transaction_type,
                       credit_igst = :credit_igst,
                       credit_cgst = :credit_cgst,
                       credit_sgst = :credit_sgst,
                       credit_cess = :credit_cess,
                       credit_total = :credit_total,
                       updated_at = CURRENT_TIMESTAMP
                 WHERE id = :record_id
                   AND is_frozen = FALSE
                 RETURNING *
                """
            ),
            {
                "record_id": record_id,
                "date": _parse_date_value(payload.get("date")),
                "reference_no": _clean_text(payload.get("reference_no"), 255),
                "tax_period": _clean_text(payload.get("tax_period"), 20),
                "description": _clean_text(payload.get("description")),
                "transaction_type": "Credit" if str(payload.get("transaction_type") or "").strip() == "Credit" else "Debit",
                "credit_igst": _payload_number(payload, "credit_igst"),
                "credit_cgst": _payload_number(payload, "credit_cgst"),
                "credit_sgst": _payload_number(payload, "credit_sgst"),
                "credit_cess": _payload_number(payload, "credit_cess"),
                "credit_total": credit_total,
            },
        ).mappings().first()
        message = "Credit ledger record updated successfully"
    elif ledger_type == "cash":
        row = db.execute(
            text(
                """
                UPDATE cash_ledger
                   SET date_of_deposit = :date_of_deposit,
                       reference_no = :reference_no,
                       tax_period = :tax_period,
                       description = :description,
                       transaction_type = :transaction_type,
                       igst_total_debit = :igst_total_debit,
                       cgst_total_debit = :cgst_total_debit,
                       sgst_total_debit = :sgst_total_debit,
                       cess_total_debit = :cess_total_debit,
                       igst_total_balance = COALESCE(:igst_total_balance, igst_total_balance),
                       cgst_total_balance = COALESCE(:cgst_total_balance, cgst_total_balance),
                       sgst_total_balance = COALESCE(:sgst_total_balance, sgst_total_balance),
                       cess_total_balance = COALESCE(:cess_total_balance, cess_total_balance),
                       updated_at = CURRENT_TIMESTAMP
                 WHERE id = :record_id
                   AND is_frozen = FALSE
                 RETURNING *
                """
            ),
            {
                "record_id": record_id,
                "date_of_deposit": _parse_date_value(payload.get("date_of_deposit")),
                "reference_no": _clean_text(payload.get("reference_no"), 255),
                "tax_period": _clean_text(payload.get("tax_period"), 20),
                "description": _clean_text(payload.get("description")),
                "transaction_type": "Credit" if str(payload.get("transaction_type") or "").strip() == "Credit" else "Debit",
                "igst_total_debit": _payload_number(payload, "igst_total_debit", _payload_number(payload, "igst_total_deposit")),
                "cgst_total_debit": _payload_number(payload, "cgst_total_debit", _payload_number(payload, "cgst_total_deposit")),
                "sgst_total_debit": _payload_number(payload, "sgst_total_debit", _payload_number(payload, "sgst_total_deposit")),
                "cess_total_debit": _payload_number(payload, "cess_total_debit", _payload_number(payload, "cess_total_deposit")),
                "igst_total_balance": _number(payload.get("igst_total_balance"), None) if "igst_total_balance" in payload else None,
                "cgst_total_balance": _number(payload.get("cgst_total_balance"), None) if "cgst_total_balance" in payload else None,
                "sgst_total_balance": _number(payload.get("sgst_total_balance"), None) if "sgst_total_balance" in payload else None,
                "cess_total_balance": _number(payload.get("cess_total_balance"), None) if "cess_total_balance" in payload else None,
            },
        ).mappings().first()
        message = "Cash ledger record updated successfully"
    else:
        gstr3b = {key: _payload_number(payload, f"gstr3b_{key}") for key in ("igst", "cgst", "sgst", "cess")}
        gstr2b = {key: _payload_number(payload, f"gstr2b_{key}") for key in ("igst", "cgst", "sgst", "cess")}
        diff = {key: gstr3b[key] - gstr2b[key] for key in gstr3b}
        row = db.execute(
            text(
                """
                UPDATE liability_ledger
                   SET tax_period = :tax_period,
                       gstr3b_igst = :gstr3b_igst,
                       gstr3b_cgst = :gstr3b_cgst,
                       gstr3b_sgst = :gstr3b_sgst,
                       gstr3b_cess = :gstr3b_cess,
                       gstr2b_igst = :gstr2b_igst,
                       gstr2b_cgst = :gstr2b_cgst,
                       gstr2b_sgst = :gstr2b_sgst,
                       gstr2b_cess = :gstr2b_cess,
                       diff_igst = :diff_igst,
                       diff_cgst = :diff_cgst,
                       diff_sgst = :diff_sgst,
                       diff_cess = :diff_cess,
                       updated_at = CURRENT_TIMESTAMP
                 WHERE id = :record_id
                   AND is_frozen = FALSE
                 RETURNING *
                """
            ),
            {
                "record_id": record_id,
                "tax_period": _clean_text(payload.get("tax_period"), 20),
                "gstr3b_igst": gstr3b["igst"],
                "gstr3b_cgst": gstr3b["cgst"],
                "gstr3b_sgst": gstr3b["sgst"],
                "gstr3b_cess": gstr3b["cess"],
                "gstr2b_igst": gstr2b["igst"],
                "gstr2b_cgst": gstr2b["cgst"],
                "gstr2b_sgst": gstr2b["sgst"],
                "gstr2b_cess": gstr2b["cess"],
                "diff_igst": diff["igst"],
                "diff_cgst": diff["cgst"],
                "diff_sgst": diff["sgst"],
                "diff_cess": diff["cess"],
            },
        ).mappings().first()
        message = "Liability ledger record updated successfully"
    db.commit()
    if not row:
        raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail="Cannot update frozen record")
    return {"success": True, "message": message, "data": _row_dict(row)}


@router.get("/ledgers/{ledger_type}/export/{client_id}/{financial_year_id}")
async def gst_ledgers_export(
    ledger_type: str,
    client_id: int,
    financial_year_id: int,
    request: Request,
    db: Session = Depends(get_db),
    user: LocalAuthUser = Depends(get_current_user),
) -> StreamingResponse:
    if ledger_type not in LEDGER_TYPES:
        raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail="Invalid ledger type.")
    workspace, _company = _resolve_company(db, request, user, client_id)
    _financial_year_context(db, workspace_id=int(workspace.id), client_id=client_id, financial_year_id=financial_year_id)
    response = _ledger_rows_response(db, ledger_type=ledger_type, client_id=client_id, financial_year_id=financial_year_id, request=request)
    export_format = str(request.query_params.get("format") or "csv").strip().lower()
    if export_format not in {"csv", "xlsx"}:
        raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail="Unsupported export format. Use csv or xlsx.")
    safe_period = _normalize_return_period(request.query_params.get("returnPeriod") or request.query_params.get("return_period")) or "all"
    filename = f"ledger_{ledger_type}_fy{financial_year_id}_{safe_period}.{export_format}"
    if export_format == "xlsx":
        return _xlsx_response(response["data"], f"{ledger_type}_ledger", filename)
    return _rows_to_csv_response(response["data"], filename)


@router.get("/ledgers/credit/{client_id}/{financial_year_id}")
async def gst_credit_ledger(
    client_id: int,
    financial_year_id: int,
    request: Request,
    db: Session = Depends(get_db),
    user: LocalAuthUser = Depends(get_current_user),
) -> dict[str, Any]:
    workspace, _company = _resolve_company(db, request, user, client_id)
    _financial_year_context(db, workspace_id=int(workspace.id), client_id=client_id, financial_year_id=financial_year_id)
    return _ledger_rows_response(db, ledger_type="credit", client_id=client_id, financial_year_id=financial_year_id, request=request)


@router.post("/ledgers/credit/import")
async def gst_credit_ledger_import(
    request: Request,
    db: Session = Depends(get_db),
    user: LocalAuthUser = Depends(get_current_user),
) -> dict[str, Any]:
    return await _ledger_import_response(ledger_type="credit", request=request, db=db, user=user)


@router.delete("/ledgers/credit/{client_id}/{financial_year_id}")
async def gst_credit_ledger_delete(
    client_id: int,
    financial_year_id: int,
    request: Request,
    db: Session = Depends(get_db),
    user: LocalAuthUser = Depends(get_current_user),
) -> dict[str, Any]:
    workspace, _company = _resolve_company(db, request, user, client_id)
    _financial_year_context(db, workspace_id=int(workspace.id), client_id=client_id, financial_year_id=financial_year_id)
    result = db.execute(
        text("DELETE FROM credit_ledger WHERE client_id = :client_id AND financial_year_id = :financial_year_id AND is_frozen = FALSE RETURNING id"),
        {"client_id": client_id, "financial_year_id": financial_year_id},
    )
    deleted = int(result.rowcount or 0)
    db.commit()
    return {"success": True, "message": f"Deleted {deleted} credit ledger records", "deletedCount": deleted}


@router.put("/ledgers/credit/freeze/{client_id}/{financial_year_id}")
async def gst_credit_ledger_freeze(
    client_id: int,
    financial_year_id: int,
    request: Request,
    db: Session = Depends(get_db),
    user: LocalAuthUser = Depends(get_current_user),
) -> dict[str, Any]:
    workspace, _company = _resolve_company(db, request, user, client_id)
    _financial_year_context(db, workspace_id=int(workspace.id), client_id=client_id, financial_year_id=financial_year_id)
    result = db.execute(
        text("UPDATE credit_ledger SET is_frozen = TRUE WHERE client_id = :client_id AND financial_year_id = :financial_year_id"),
        {"client_id": client_id, "financial_year_id": financial_year_id},
    )
    frozen = int(result.rowcount or 0)
    db.commit()
    return {"success": True, "message": f"Froze {frozen} credit ledger records", "frozenCount": frozen}


@router.put("/ledgers/credit/update/{record_id}")
async def gst_credit_ledger_update(
    record_id: int,
    payload: dict[str, Any],
    request: Request,
    db: Session = Depends(get_db),
    user: LocalAuthUser = Depends(get_current_user),
) -> dict[str, Any]:
    client_id = _record_owner_client(db, "credit_ledger", record_id)
    _resolve_company(db, request, user, client_id)
    return _update_ledger_record(db, ledger_type="credit", record_id=record_id, payload=payload or {})


@router.get("/ledgers/cash/{client_id}/{financial_year_id}")
async def gst_cash_ledger(
    client_id: int,
    financial_year_id: int,
    request: Request,
    db: Session = Depends(get_db),
    user: LocalAuthUser = Depends(get_current_user),
) -> dict[str, Any]:
    workspace, _company = _resolve_company(db, request, user, client_id)
    _financial_year_context(db, workspace_id=int(workspace.id), client_id=client_id, financial_year_id=financial_year_id)
    return _ledger_rows_response(db, ledger_type="cash", client_id=client_id, financial_year_id=financial_year_id, request=request)


@router.post("/ledgers/cash/import")
async def gst_cash_ledger_import(
    request: Request,
    db: Session = Depends(get_db),
    user: LocalAuthUser = Depends(get_current_user),
) -> dict[str, Any]:
    return await _ledger_import_response(ledger_type="cash", request=request, db=db, user=user)


@router.delete("/ledgers/cash/{client_id}/{financial_year_id}")
async def gst_cash_ledger_delete(
    client_id: int,
    financial_year_id: int,
    request: Request,
    db: Session = Depends(get_db),
    user: LocalAuthUser = Depends(get_current_user),
) -> dict[str, Any]:
    workspace, _company = _resolve_company(db, request, user, client_id)
    _financial_year_context(db, workspace_id=int(workspace.id), client_id=client_id, financial_year_id=financial_year_id)
    result = db.execute(
        text("DELETE FROM cash_ledger WHERE client_id = :client_id AND financial_year_id = :financial_year_id AND is_frozen = FALSE RETURNING id"),
        {"client_id": client_id, "financial_year_id": financial_year_id},
    )
    deleted = int(result.rowcount or 0)
    db.commit()
    return {"success": True, "message": f"Deleted {deleted} cash ledger records", "deletedCount": deleted}


@router.put("/ledgers/cash/freeze/{client_id}/{financial_year_id}")
async def gst_cash_ledger_freeze(
    client_id: int,
    financial_year_id: int,
    request: Request,
    db: Session = Depends(get_db),
    user: LocalAuthUser = Depends(get_current_user),
) -> dict[str, Any]:
    workspace, _company = _resolve_company(db, request, user, client_id)
    _financial_year_context(db, workspace_id=int(workspace.id), client_id=client_id, financial_year_id=financial_year_id)
    result = db.execute(
        text("UPDATE cash_ledger SET is_frozen = TRUE WHERE client_id = :client_id AND financial_year_id = :financial_year_id"),
        {"client_id": client_id, "financial_year_id": financial_year_id},
    )
    frozen = int(result.rowcount or 0)
    db.commit()
    return {"success": True, "message": f"Froze {frozen} cash ledger records", "frozenCount": frozen}


@router.put("/ledgers/cash/update/{record_id}")
async def gst_cash_ledger_update(
    record_id: int,
    payload: dict[str, Any],
    request: Request,
    db: Session = Depends(get_db),
    user: LocalAuthUser = Depends(get_current_user),
) -> dict[str, Any]:
    client_id = _record_owner_client(db, "cash_ledger", record_id)
    _resolve_company(db, request, user, client_id)
    return _update_ledger_record(db, ledger_type="cash", record_id=record_id, payload=payload or {})


@router.get("/ledgers/liability/{client_id}/{financial_year_id}")
async def gst_liability_ledger(
    client_id: int,
    financial_year_id: int,
    request: Request,
    db: Session = Depends(get_db),
    user: LocalAuthUser = Depends(get_current_user),
) -> dict[str, Any]:
    workspace, _company = _resolve_company(db, request, user, client_id)
    _financial_year_context(db, workspace_id=int(workspace.id), client_id=client_id, financial_year_id=financial_year_id)
    return _ledger_rows_response(db, ledger_type="liability", client_id=client_id, financial_year_id=financial_year_id, request=request)


@router.get("/ledgers/controls/{client_id}/{financial_year_id}")
async def gst_ledger_controls(
    client_id: int,
    financial_year_id: int,
    request: Request,
    db: Session = Depends(get_db),
    user: LocalAuthUser = Depends(get_current_user),
) -> dict[str, Any]:
    workspace, _company = _resolve_company(db, request, user, client_id)
    _financial_year_context(db, workspace_id=int(workspace.id), client_id=client_id, financial_year_id=financial_year_id)
    config = _ledger_config("liability")
    params = {"client_id": client_id, "financial_year_id": financial_year_id}
    filter_sql = _ledger_filter_sql(request.query_params, params, period_column="tax_period", date_expr=config["date_expr"])
    liability_rows = _rows(
        db,
        f"""
        SELECT *
          FROM liability_ledger
         WHERE client_id = :client_id
           AND financial_year_id = :financial_year_id{filter_sql}
         ORDER BY {config["order_by"]}
        """,
        params,
    )
    output_rows = []
    for row in liability_rows:
        gstr3b_total = sum(_number(row.get(f"gstr3b_{key}")) for key in ("igst", "cgst", "sgst", "cess"))
        gstr2b_total = sum(_number(row.get(f"gstr2b_{key}")) for key in ("igst", "cgst", "sgst", "cess"))
        diff_total = sum(_number(row.get(f"diff_{key}")) for key in ("igst", "cgst", "sgst", "cess"))
        cumulative_total = sum(_number(row.get(f"cumulative_{key}")) for key in ("igst", "cgst", "sgst", "cess"))
        absolute_diff = abs(diff_total)
        control_status = "Balanced" if absolute_diff <= 1 else "Review" if absolute_diff <= 100 else "Critical"
        output_rows.append(
            {
                "id": row.get("id"),
                "tax_period": row.get("tax_period"),
                "return_period_code": _normalize_return_period(row.get("tax_period")),
                "gstr3b_total": gstr3b_total,
                "gstr2b_total": gstr2b_total,
                "diff_total": diff_total,
                "cumulative_diff_total": cumulative_total,
                "is_frozen": bool(row.get("is_frozen")),
                "control_status": control_status,
            }
        )
    summary = {
        "totalPeriods": len(output_rows),
        "balancedPeriods": sum(1 for row in output_rows if row["control_status"] == "Balanced"),
        "reviewPeriods": sum(1 for row in output_rows if row["control_status"] == "Review"),
        "criticalPeriods": sum(1 for row in output_rows if row["control_status"] == "Critical"),
        "totalGstr3b": sum(_number(row.get("gstr3b_total")) for row in output_rows),
        "totalGstr2b": sum(_number(row.get("gstr2b_total")) for row in output_rows),
        "totalDiff": sum(_number(row.get("diff_total")) for row in output_rows),
    }
    return {"data": output_rows, "summary": summary}


@router.post("/ledgers/liability/import")
async def gst_liability_ledger_import(
    request: Request,
    db: Session = Depends(get_db),
    user: LocalAuthUser = Depends(get_current_user),
) -> dict[str, Any]:
    return await _ledger_import_response(ledger_type="liability", request=request, db=db, user=user)


@router.delete("/ledgers/liability/{client_id}/{financial_year_id}")
async def gst_liability_ledger_delete(
    client_id: int,
    financial_year_id: int,
    request: Request,
    db: Session = Depends(get_db),
    user: LocalAuthUser = Depends(get_current_user),
) -> dict[str, Any]:
    workspace, _company = _resolve_company(db, request, user, client_id)
    _financial_year_context(db, workspace_id=int(workspace.id), client_id=client_id, financial_year_id=financial_year_id)
    result = db.execute(
        text("DELETE FROM liability_ledger WHERE client_id = :client_id AND financial_year_id = :financial_year_id AND is_frozen = FALSE RETURNING id"),
        {"client_id": client_id, "financial_year_id": financial_year_id},
    )
    deleted = int(result.rowcount or 0)
    db.commit()
    return {"success": True, "message": f"Deleted {deleted} liability ledger records", "deletedCount": deleted}


@router.put("/ledgers/liability/freeze/{client_id}/{financial_year_id}")
async def gst_liability_ledger_freeze(
    client_id: int,
    financial_year_id: int,
    request: Request,
    db: Session = Depends(get_db),
    user: LocalAuthUser = Depends(get_current_user),
) -> dict[str, Any]:
    workspace, _company = _resolve_company(db, request, user, client_id)
    _financial_year_context(db, workspace_id=int(workspace.id), client_id=client_id, financial_year_id=financial_year_id)
    result = db.execute(
        text("UPDATE liability_ledger SET is_frozen = TRUE WHERE client_id = :client_id AND financial_year_id = :financial_year_id"),
        {"client_id": client_id, "financial_year_id": financial_year_id},
    )
    frozen = int(result.rowcount or 0)
    db.commit()
    return {"success": True, "message": f"Froze {frozen} liability ledger records", "frozenCount": frozen}


@router.put("/ledgers/liability/update/{record_id}")
async def gst_liability_ledger_update(
    record_id: int,
    payload: dict[str, Any],
    request: Request,
    db: Session = Depends(get_db),
    user: LocalAuthUser = Depends(get_current_user),
) -> dict[str, Any]:
    client_id = _record_owner_client(db, "liability_ledger", record_id)
    _resolve_company(db, request, user, client_id)
    return _update_ledger_record(db, ledger_type="liability", record_id=record_id, payload=payload or {})


def _try_select(default: Any, fn: Any) -> Any:
    try:
        return fn()
    except Exception:
        for cell in getattr(fn, "__closure__", ()) or ():
            try:
                value = cell.cell_contents
            except ValueError:
                continue
            if isinstance(value, Session):
                value.rollback()
                break
        return default


def _profile_from_row(row: dict[str, Any] | None = None) -> dict[str, Any]:
    row = row or {}
    return {
        "id": row.get("id"),
        "clientId": row.get("client_id"),
        "registrationType": row.get("registration_type") or "regular",
        "filingFrequency": row.get("filing_frequency") or "monthly",
        "qrmpEnabled": bool(row.get("qrmp_enabled")),
        "iffEnabled": bool(row.get("iff_enabled")),
        "iffMonths": [int(value) for value in _as_array(row.get("iff_months")) if int(value) in {1, 2}],
        "pmt06Required": bool(row.get("pmt06_required")),
        "notes": row.get("notes") or "",
        "updatedAt": row.get("updated_at"),
    }


def _status_from_row(row: dict[str, Any] | None = None) -> dict[str, Any]:
    row = row or {}
    return {
        "id": row.get("id"),
        "gstr1aStatus": row.get("gstr1a_status") or "NOT_REVIEWED",
        "gstr1aNotes": row.get("gstr1a_notes") or "",
        "gstr1aRequiredOverride": row.get("gstr1a_required_override") if isinstance(row.get("gstr1a_required_override"), bool) else None,
        "approvalStatus": row.get("approval_status") or "DRAFT",
        "approvedBy": row.get("approved_by"),
        "approvedAt": row.get("approved_at"),
        "approvalNotes": row.get("approval_notes") or "",
        "isFrozen": bool(row.get("is_frozen")),
        "frozenBy": row.get("frozen_by"),
        "frozenAt": row.get("frozen_at"),
        "freezeNotes": row.get("freeze_notes") or "",
        "updatedAt": row.get("updated_at"),
    }


def _pmt06_from_row(row: dict[str, Any] | None = None) -> dict[str, Any]:
    row = row or {}
    return {
        "id": row.get("id"),
        "challanStatus": row.get("challan_status") or "PENDING",
        "challanDate": row.get("challan_date"),
        "challanRef": row.get("challan_ref") or "",
        "amount": _number(row.get("amount")),
        "notes": row.get("notes") or "",
        "updatedAt": row.get("updated_at"),
    }


def _format_period(return_period: str) -> str:
    month = int(return_period[:2])
    year = return_period[2:]
    names = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"]
    return f"{names[month - 1] if 1 <= month <= 12 else return_period[:2]} {year}"


def _quarter_position(return_period: str) -> int | None:
    month = int(return_period[:2])
    if month in {4, 7, 10, 1}:
        return 1
    if month in {5, 8, 11, 2}:
        return 2
    if month in {6, 9, 12, 3}:
        return 3
    return None


def _month_profile(db: Session, client_id: int) -> dict[str, Any]:
    row = db.execute(text("SELECT * FROM gst_client_compliance_profiles WHERE client_id = :client_id LIMIT 1"), {"client_id": client_id}).mappings().first()
    return _profile_from_row(_row_dict(row) if row else {})


def _month_status(db: Session, client_id: int, financial_year_id: int, return_period: str) -> dict[str, Any]:
    db.execute(
        text(
            """
            INSERT INTO gst_month_close_status (client_id, financial_year_id, return_period)
            VALUES (:client_id, :financial_year_id, :return_period)
            ON CONFLICT (client_id, financial_year_id, return_period) DO NOTHING
            """
        ),
        {"client_id": client_id, "financial_year_id": financial_year_id, "return_period": return_period},
    )
    db.commit()
    row = db.execute(
        text(
            """
            SELECT *
              FROM gst_month_close_status
             WHERE client_id = :client_id
               AND financial_year_id = :financial_year_id
               AND return_period = :return_period
             LIMIT 1
            """
        ),
        {"client_id": client_id, "financial_year_id": financial_year_id, "return_period": return_period},
    ).mappings().first()
    return _status_from_row(_row_dict(row) if row else {})


def _month_pmt06(db: Session, client_id: int, financial_year_id: int, return_period: str) -> dict[str, Any]:
    row = db.execute(
        text(
            """
            SELECT *
              FROM gst_pmt06_challans
             WHERE client_id = :client_id
               AND financial_year_id = :financial_year_id
               AND return_period = :return_period
             LIMIT 1
            """
        ),
        {"client_id": client_id, "financial_year_id": financial_year_id, "return_period": return_period},
    ).mappings().first()
    return _pmt06_from_row(_row_dict(row) if row else {})


def _month_data_counts(db: Session, client_id: int, financial_year_id: int, return_period: str) -> dict[str, Any]:
    output: dict[str, Any] = {}
    for source in DATA_SOURCES:
        def query(source: dict[str, Any] = source) -> dict[str, Any]:
            row = _single_row(
                db,
                f"""
                SELECT COUNT(*)::int AS count, {source["sum_sql"]} AS taxable_value
                  FROM {source["table"]}
                 WHERE client_id = :client_id
                   AND financial_year_id = :financial_year_id
                   AND return_period = :return_period
                """,
                {"client_id": client_id, "financial_year_id": financial_year_id, "return_period": return_period},
            )
            return {"label": source["label"], "count": int(row.get("count") or 0), "taxableValue": _number(row.get("taxable_value"))}

        output[source["key"]] = _try_select(
            {"label": source["label"], "count": 0, "taxableValue": 0, "unavailable": True},
            query,
        )
    return output


def _month_uploads(db: Session, client_id: int, financial_year_id: int, return_period: str) -> dict[str, Any]:
    return _try_select(
        {"rows": [], "summary": [], "duplicates": []},
        lambda: {
            "rows": _rows(
                db,
                """
                SELECT id, upload_type, file_name, original_filename, file_type, status, error_message,
                       records_processed, records_success, records_failed, return_period, is_overwrite, created_at
                  FROM uploads
                 WHERE client_id = :client_id
                   AND (financial_year_id = :financial_year_id OR financial_year_id IS NULL)
                   AND COALESCE(return_period, :return_period) = :return_period
                 ORDER BY created_at DESC, id DESC
                 LIMIT 100
                """,
                {"client_id": client_id, "financial_year_id": financial_year_id, "return_period": return_period},
            ),
            "summary": _rows(
                db,
                """
                SELECT upload_type, status, COUNT(*)::int AS count,
                       COALESCE(SUM(records_success), 0)::int AS records_success,
                       COALESCE(SUM(records_failed), 0)::int AS records_failed
                  FROM uploads
                 WHERE client_id = :client_id
                   AND (financial_year_id = :financial_year_id OR financial_year_id IS NULL)
                   AND COALESCE(return_period, :return_period) = :return_period
                 GROUP BY upload_type, status
                 ORDER BY upload_type, status
                """,
                {"client_id": client_id, "financial_year_id": financial_year_id, "return_period": return_period},
            ),
            "duplicates": _rows(
                db,
                """
                SELECT LOWER(COALESCE(NULLIF(original_filename, ''), file_name)) AS filename,
                       upload_type, COUNT(*)::int AS count,
                       array_agg(id ORDER BY created_at DESC) AS upload_ids,
                       MAX(created_at) AS latest_upload_at
                  FROM uploads
                 WHERE client_id = :client_id
                   AND (financial_year_id = :financial_year_id OR financial_year_id IS NULL)
                   AND COALESCE(return_period, :return_period) = :return_period
                 GROUP BY LOWER(COALESCE(NULLIF(original_filename, ''), file_name)), upload_type
                HAVING COUNT(*) > 1
                 ORDER BY latest_upload_at DESC
                 LIMIT 50
                """,
                {"client_id": client_id, "financial_year_id": financial_year_id, "return_period": return_period},
            ),
        },
    )


def _upload_health(uploads: dict[str, Any], data_counts: dict[str, Any]) -> dict[str, Any]:
    upload_rows = uploads.get("rows") or []
    successful_types = {
        str(row.get("upload_type") or "").lower()
        for row in upload_rows
        if str(row.get("status") or "").lower() in {"completed", "success", "processed"}
    }
    failed_uploads = [
        row
        for row in upload_rows
        if str(row.get("status") or "").lower() in {"failed", "error", "validation_failed", "rollback_requested"}
    ]
    missing_periods = []
    for source in SOURCE_GROUPS:
        count = int((data_counts.get(source["data_key"]) or {}).get("count") or 0)
        has_upload = any(item in successful_types for item in source["upload_types"])
        if count == 0 and not has_upload:
            missing_periods.append(
                {
                    "key": source["key"],
                    "label": source["label"],
                    "dataKey": source["data_key"],
                    "uploadTypes": list(source["upload_types"]),
                }
            )
    total = len(SOURCE_GROUPS)
    ready = sum(1 for source in SOURCE_GROUPS if int((data_counts.get(source["data_key"]) or {}).get("count") or 0) > 0)
    return {
        "failedUploads": failed_uploads,
        "duplicateUploads": uploads.get("duplicates") or [],
        "missingPeriods": missing_periods,
        "completeness": {"ready": ready, "total": total, "percent": round((ready / total) * 100) if total else 0},
    }


def _tag_summary(db: Session, stream: dict[str, Any], client_id: int, financial_year_id: int, return_period: str, data_counts: dict[str, Any]) -> dict[str, Any]:
    def query() -> dict[str, Any]:
        summary = _single_row(
            db,
            f"""
            SELECT COUNT(*)::int AS total,
                   COUNT(*) FILTER (WHERE LOWER(t.match_type) = 'exact')::int AS exact,
                   COUNT(*) FILTER (WHERE LOWER(t.match_type) IN ('partial', 'fuzzy'))::int AS fuzzy,
                   COUNT(*) FILTER (WHERE LOWER(t.match_type) = 'manual')::int AS manual,
                   COUNT(*) FILTER (WHERE COALESCE(t.is_confirmed, false) = false)::int AS pending_confirmation,
                   COALESCE(AVG(t.match_score), 0)::numeric AS average_score
              FROM {stream["tag_table"]} t
              JOIN {stream["source_table"]} s ON s.id = t.{stream["source_id"]}
             WHERE t.client_id = :client_id
               AND t.financial_year_id = :financial_year_id
               AND s.return_period = :return_period
            """,
            {"client_id": client_id, "financial_year_id": financial_year_id, "return_period": return_period},
        )
        examples = _rows(
            db,
            f"""
            SELECT t.id, t.match_type, t.match_score, t.match_fields, t.is_confirmed, t.notes,
                   {stream["doc_sql"]} AS document_number,
                   s.return_period
              FROM {stream["tag_table"]} t
              JOIN {stream["source_table"]} s ON s.id = t.{stream["source_id"]}
             WHERE t.client_id = :client_id
               AND t.financial_year_id = :financial_year_id
               AND s.return_period = :return_period
             ORDER BY COALESCE(t.is_confirmed, false) ASC, COALESCE(t.match_score, 0) DESC, t.id DESC
             LIMIT 20
            """,
            {"client_id": client_id, "financial_year_id": financial_year_id, "return_period": return_period},
        )
        source_count = int((data_counts.get(stream["source_count_key"]) or {}).get("count") or 0)
        book_count = int((data_counts.get(stream["book_count_key"]) or {}).get("count") or 0)
        total = int(summary.get("total") or 0)
        unmatched = max(0, max(source_count, book_count) - total)
        pending_confirmation = int(summary.get("pending_confirmation") or 0)
        return {
            "key": stream["key"],
            "label": stream["label"],
            "tolerance": RECON_TOLERANCE,
            "summary": {
                "total": total,
                "exact": int(summary.get("exact") or 0),
                "fuzzy": int(summary.get("fuzzy") or 0),
                "manual": int(summary.get("manual") or 0),
                "pendingConfirmation": pending_confirmation,
                "unmatched": unmatched,
                "pending": pending_confirmation + unmatched,
                "averageScore": _number(summary.get("average_score")),
            },
            "explanations": [
                {
                    "id": row.get("id"),
                    "documentNumber": row.get("document_number") or "-",
                    "matchType": row.get("match_type") or "unknown",
                    "matchScore": _number(row.get("match_score")),
                    "isConfirmed": bool(row.get("is_confirmed")),
                    "notes": row.get("notes") or "",
                    "matchFields": row.get("match_fields") or {},
                    "reason": "Manual match selected by reviewer."
                    if str(row.get("match_type") or "").lower() == "manual"
                    else "Exact match on configured invoice/GSTIN/date/value fields."
                    if str(row.get("match_type") or "").lower() == "exact"
                    else f"Fuzzy match within configured tolerance; review score {_number(row.get('match_score')):.0f}.",
                }
                for row in examples
            ],
        }

    return _try_select(
        {
            "key": stream["key"],
            "label": stream["label"],
            "tolerance": RECON_TOLERANCE,
            "unavailable": True,
            "summary": {"total": 0, "exact": 0, "fuzzy": 0, "manual": 0, "pendingConfirmation": 0, "unmatched": 0, "pending": 0, "averageScore": 0},
            "explanations": [],
        },
        query,
    )


def _month_reconciliation(db: Session, client_id: int, financial_year_id: int, return_period: str, data_counts: dict[str, Any]) -> dict[str, Any]:
    streams = [_tag_summary(db, stream, client_id, financial_year_id, return_period, data_counts) for stream in TAG_STREAMS]
    totals = {"total": 0, "exact": 0, "fuzzy": 0, "manual": 0, "pending": 0, "unmatched": 0}
    for stream in streams:
        summary = stream.get("summary") or {}
        for key in totals:
            totals[key] += int(summary.get(key) or 0)
    return {"tolerance": RECON_TOLERANCE, "totals": totals, "streams": streams}


def _month_ims(db: Session, client_id: int, financial_year_id: int, return_period: str) -> dict[str, Any]:
    def query() -> dict[str, Any]:
        summary = _single_row(
            db,
            """
            WITH base AS (
              SELECT CASE
                       WHEN ia.action_status IS NOT NULL THEN ia.action_status
                       WHEN LOWER(REGEXP_REPLACE(COALESCE(g.ims_status, ''), '[^a-z]', '', 'g')) IN ('accepted', 'accept', 'a') THEN 'ACCEPTED'
                       WHEN LOWER(REGEXP_REPLACE(COALESCE(g.ims_status, ''), '[^a-z]', '', 'g')) IN ('rejected', 'reject', 'r') THEN 'REJECTED'
                       WHEN LOWER(REGEXP_REPLACE(COALESCE(g.ims_status, ''), '[^a-z]', '', 'g')) IN ('pending', 'p') THEN 'PENDING'
                       ELSE 'NO_ACTION'
                     END AS status
                FROM gstr2b_data g
                LEFT JOIN ims_actions ia
                  ON ia.gstr2b_id = g.id
                 AND ia.client_id = g.client_id
                 AND ia.financial_year_id = g.financial_year_id
               WHERE g.client_id = :client_id
                 AND g.financial_year_id = :financial_year_id
                 AND g.return_period = :return_period
            )
            SELECT COUNT(*)::int AS total,
                   COUNT(*) FILTER (WHERE status = 'ACCEPTED')::int AS accepted,
                   COUNT(*) FILTER (WHERE status = 'REJECTED')::int AS rejected,
                   COUNT(*) FILTER (WHERE status = 'PENDING')::int AS pending,
                   COUNT(*) FILTER (WHERE status = 'NO_ACTION')::int AS no_action
              FROM base
            """,
            {"client_id": client_id, "financial_year_id": financial_year_id, "return_period": return_period},
        )
        return {
            "summary": {
                "total": int(summary.get("total") or 0),
                "accepted": int(summary.get("accepted") or 0),
                "rejected": int(summary.get("rejected") or 0),
                "pending": int(summary.get("pending") or 0),
                "noAction": int(summary.get("no_action") or 0),
            },
            "pendingApprovals": _rows(
                db,
                """
                SELECT id, action_status, record_ids, request_notes, requested_at, approval_status, applied_count
                  FROM ims_action_approval_requests
                 WHERE client_id = :client_id
                   AND financial_year_id = :financial_year_id
                   AND approval_status = 'PENDING'
                 ORDER BY requested_at DESC, id DESC
                 LIMIT 10
                """,
                {"client_id": client_id, "financial_year_id": financial_year_id},
            ),
            "history": _rows(
                db,
                """
                SELECT h.id, h.gstr2b_id, h.previous_action_status, h.new_action_status, h.action_source,
                       h.notes, h.acted_at, COALESCE(u.name, u.email, CONCAT('User #', h.acted_by::text)) AS actor_name
                  FROM ims_action_history h
                  JOIN gstr2b_data g ON g.id = h.gstr2b_id
                  LEFT JOIN users u ON u.id = h.acted_by
                 WHERE h.client_id = :client_id
                   AND h.financial_year_id = :financial_year_id
                   AND g.return_period = :return_period
                 ORDER BY h.acted_at DESC, h.id DESC
                 LIMIT 20
                """,
                {"client_id": client_id, "financial_year_id": financial_year_id, "return_period": return_period},
            ),
            "portalEvidence": _rows(
                db,
                """
                SELECT id, action_type, severity, entity_type, entity_ids, details, created_at
                  FROM gst_activity_log
                 WHERE client_id = :client_id
                   AND financial_year_id = :financial_year_id
                   AND module_key = 'ims'
                 ORDER BY created_at DESC, id DESC
                 LIMIT 20
                """,
                {"client_id": client_id, "financial_year_id": financial_year_id},
            ),
        }

    return _try_select(
        {
            "unavailable": True,
            "summary": {"total": 0, "accepted": 0, "rejected": 0, "pending": 0, "noAction": 0},
            "pendingApprovals": [],
            "history": [],
            "portalEvidence": [],
        },
        query,
    )


def _gstr3b_filing(db: Session, client_id: int, financial_year_id: int, return_period: str) -> dict[str, Any]:
    def query() -> dict[str, Any]:
        row = _single_row(
            db,
            """
            SELECT id, filing_status, filing_date, arn, is_frozen, updated_at
              FROM gstr3b_data
             WHERE client_id = :client_id
               AND financial_year_id = :financial_year_id
               AND return_period = :return_period
             ORDER BY updated_at DESC NULLS LAST, id DESC
             LIMIT 1
            """,
            {"client_id": client_id, "financial_year_id": financial_year_id, "return_period": return_period},
        )
        filed = bool(row and (str(row.get("filing_status") or "").lower() == "filed" or row.get("filing_date") or row.get("arn")))
        return {
            "exists": bool(row),
            "filed": filed,
            "filingStatus": row.get("filing_status") or "Not Filed",
            "filingDate": row.get("filing_date"),
            "arn": row.get("arn") or "",
            "isFrozen": bool(row.get("is_frozen")),
            "updatedAt": row.get("updated_at"),
        }

    return _try_select(
        {"unavailable": True, "exists": False, "filed": False, "filingStatus": "Unavailable", "filingDate": None, "arn": "", "isFrozen": False, "updatedAt": None},
        query,
    )


def _ledger_readiness(db: Session, client_id: int, financial_year_id: int, return_period: str) -> list[dict[str, Any]]:
    ledgers = (
        {"key": "credit", "label": "Credit Ledger", "table": "credit_ledger"},
        {"key": "cash", "label": "Cash Ledger", "table": "cash_ledger"},
        {"key": "liability", "label": "Liability Ledger", "table": "liability_ledger"},
    )
    rows = []
    for ledger in ledgers:
        rows.append(
            _try_select(
                {"key": ledger["key"], "label": ledger["label"], "count": 0, "frozenCount": 0, "unavailable": True},
                lambda ledger=ledger: {
                    "key": ledger["key"],
                    "label": ledger["label"],
                    **_single_row(
                        db,
                        f"""
                        SELECT COUNT(*)::int AS count,
                               COUNT(*) FILTER (WHERE COALESCE(is_frozen, false) = true)::int AS "frozenCount"
                          FROM {ledger["table"]}
                         WHERE client_id = :client_id
                           AND financial_year_id = :financial_year_id
                           AND {_ledger_period_expr("tax_period")} = :return_period
                        """,
                        {"client_id": client_id, "financial_year_id": financial_year_id, "return_period": return_period},
                    ),
                },
            )
        )
    return rows


def _notice_readiness(db: Session, client_id: int, financial_year_id: int, return_period: str) -> dict[str, Any]:
    def query() -> dict[str, Any]:
        exists = _single_row(db, "SELECT to_regclass('public.gst_notices') AS table_name", {})
        if not exists.get("table_name"):
            return {"configured": False, "open": 0, "rows": []}
        rows = _rows(
            db,
            """
            SELECT id, notice_type, status, due_date, created_at
              FROM gst_notices
             WHERE client_id = :client_id
               AND (financial_year_id = :financial_year_id OR financial_year_id IS NULL)
               AND (return_period = :return_period OR return_period IS NULL)
               AND LOWER(COALESCE(status, 'open')) NOT IN ('closed', 'resolved')
             ORDER BY due_date NULLS LAST, created_at DESC
             LIMIT 25
            """,
            {"client_id": client_id, "financial_year_id": financial_year_id, "return_period": return_period},
        )
        return {"configured": True, "open": len(rows), "rows": rows}

    return _try_select({"configured": False, "open": 0, "rows": []}, query)


def _build_gstr1a(month_status: dict[str, Any], filing: dict[str, Any], reconciliation: dict[str, Any], data_counts: dict[str, Any]) -> dict[str, Any]:
    outward_pending = sum(
        int((stream.get("summary") or {}).get("pending") or 0)
        for stream in reconciliation.get("streams", [])
        if stream.get("key") in {"sales_gstr1_books", "sales_einvoice_books"}
    )
    count_mismatch = abs(int((data_counts.get("gstr1") or {}).get("count") or 0) - int((data_counts.get("booksSales") or {}).get("count") or 0))
    computed_required = (not filing.get("filed")) and (outward_pending > 0 or count_mismatch > 0)
    required = month_status["gstr1aRequiredOverride"] if isinstance(month_status.get("gstr1aRequiredOverride"), bool) else computed_required
    blockers = (
        [
            {
                "module": "sales",
                "severity": "warning",
                "title": "GSTR-1A amendment check pending",
                "details": "Same-period outward amendments must be reviewed before GSTR-3B filing.",
            }
        ]
        if required and month_status.get("gstr1aStatus") not in {"COMPLETED", "NOT_REQUIRED"}
        else []
    )
    return {
        "required": required,
        "computedRequired": computed_required,
        "status": month_status.get("gstr1aStatus"),
        "notes": month_status.get("gstr1aNotes"),
        "blockers": blockers,
    }


def _build_pmt06(profile: dict[str, Any], return_period: str, pmt06: dict[str, Any]) -> dict[str, Any]:
    quarter_position = _quarter_position(return_period)
    is_qrmp = bool(profile.get("qrmpEnabled") or profile.get("registrationType") == "qrmp" or profile.get("filingFrequency") == "quarterly")
    iff_applicable = bool(is_qrmp and profile.get("iffEnabled") and quarter_position in (profile.get("iffMonths") or []))
    pmt06_required = bool(profile.get("pmt06Required") or (is_qrmp and quarter_position in {1, 2}))
    challan = pmt06 if pmt06.get("id") else {**pmt06, "challanStatus": "PENDING" if pmt06_required else "NOT_REQUIRED"}
    blockers = (
        [
            {
                "module": "pmt06",
                "severity": "warning",
                "title": "PMT-06 challan pending",
                "details": "Monthly tax payment tracking is incomplete for this QRMP period.",
            }
        ]
        if pmt06_required and challan.get("challanStatus") not in {"PAID", "NOT_REQUIRED"}
        else []
    )
    return {
        "isQrmp": is_qrmp,
        "quarterPosition": quarter_position,
        "iffApplicable": iff_applicable,
        "pmt06Required": pmt06_required,
        "challan": challan,
        "blockers": blockers,
    }


def _pending_actions(
    *,
    upload_health: dict[str, Any],
    reconciliation: dict[str, Any],
    ims: dict[str, Any],
    gstr1a: dict[str, Any],
    pmt06: dict[str, Any],
    filing: dict[str, Any],
    month_status: dict[str, Any],
    ledger_readiness: list[dict[str, Any]],
    notice_readiness: dict[str, Any],
) -> list[dict[str, Any]]:
    actions: list[dict[str, Any]] = []
    for item in upload_health.get("missingPeriods") or []:
        actions.append({"module": "uploads", "severity": "warning", "title": f"{item['label']} missing for period", "details": f"Upload or import {item['label']} data before close.", "count": 1})
    for upload in upload_health.get("failedUploads") or []:
        actions.append({"module": "uploads", "severity": "error", "title": f"{upload.get('upload_type')} upload {upload.get('status')}", "details": upload.get("error_message") or upload.get("original_filename") or upload.get("file_name"), "count": 1, "entityId": upload.get("id")})
    for duplicate in upload_health.get("duplicateUploads") or []:
        actions.append({"module": "uploads", "severity": "warning", "title": f"Duplicate {duplicate.get('upload_type')} upload", "details": duplicate.get("filename"), "count": duplicate.get("count")})
    for stream in reconciliation.get("streams") or []:
        pending = int((stream.get("summary") or {}).get("pending") or 0)
        if pending > 0:
            actions.append({"module": "purchases" if "purchase" in stream.get("key", "") or "2b" in stream.get("key", "") else "sales", "severity": "warning", "title": f"{stream.get('label')} pending review", "details": f"{pending} unmatched or unconfirmed item(s).", "count": pending})
    ims_summary = ims.get("summary") or {}
    if int(ims_summary.get("noAction") or 0) > 0 or int(ims_summary.get("pending") or 0) > 0:
        actions.append({"module": "ims", "severity": "warning", "title": "IMS recipient actions pending", "details": f"{ims_summary.get('noAction') or 0} no-action and {ims_summary.get('pending') or 0} pending record(s).", "count": int(ims_summary.get("noAction") or 0) + int(ims_summary.get("pending") or 0)})
    if len(ims.get("pendingApprovals") or []) > 0:
        actions.append({"module": "ims", "severity": "warning", "title": "IMS approval queue pending", "details": f"{len(ims.get('pendingApprovals') or [])} approval request(s) awaiting review.", "count": len(ims.get("pendingApprovals") or [])})
    actions.extend({**blocker, "count": 1} for blocker in gstr1a.get("blockers") or [])
    actions.extend({**blocker, "count": 1} for blocker in pmt06.get("blockers") or [])
    if not filing.get("filed"):
        actions.append({"module": "gstr3b", "severity": "info", "title": "GSTR-3B not filed", "details": "File or update the GSTR-3B status before final close.", "count": 1})
    for ledger in ledger_readiness:
        if not ledger.get("unavailable") and int(ledger.get("count") or 0) == 0:
            actions.append({"module": "ledgers", "severity": "info", "title": f"{ledger.get('label')} not loaded", "details": "Ledger data improves close review and payment validation.", "count": 1})
    if notice_readiness.get("configured") and int(notice_readiness.get("open") or 0) > 0:
        actions.append({"module": "notices", "severity": "warning", "title": "Open notices for review", "details": f"{notice_readiness.get('open')} open notice/intimation item(s).", "count": notice_readiness.get("open")})
    if month_status.get("approvalStatus") != "APPROVED":
        actions.append({"module": "approval", "severity": "info", "title": "Month-close approval pending", "details": "Approve the close after blockers are resolved.", "count": 1})
    return actions


def _readiness(upload_health: dict[str, Any], reconciliation: dict[str, Any], ims: dict[str, Any], gstr1a: dict[str, Any], pmt06: dict[str, Any], filing: dict[str, Any], month_status: dict[str, Any]) -> dict[str, Any]:
    blockers = []
    blockers.extend({"module": "uploads", "severity": "warning", "title": f"{item['label']} missing"} for item in upload_health.get("missingPeriods") or [])
    if upload_health.get("failedUploads"):
        blockers.append({"module": "uploads", "severity": "error", "title": f"{len(upload_health['failedUploads'])} failed upload(s)"})
    pending = int((reconciliation.get("totals") or {}).get("pending") or 0)
    if pending > 0:
        blockers.append({"module": "reconciliation", "severity": "warning", "title": f"{pending} reconciliation item(s)"})
    if ims.get("pendingApprovals"):
        blockers.append({"module": "ims", "severity": "warning", "title": f"{len(ims['pendingApprovals'])} IMS approval(s)"})
    blockers.extend(gstr1a.get("blockers") or [])
    blockers.extend(pmt06.get("blockers") or [])
    hard_blockers = [item for item in blockers if item.get("severity") != "info"]
    base_score = int((upload_health.get("completeness") or {}).get("percent") or 0)
    penalty = min(70, len(hard_blockers) * 12 + pending * 2 + len(ims.get("pendingApprovals") or []) * 8)
    score = max(0, min(100, base_score - penalty + (10 if month_status.get("approvalStatus") == "APPROVED" else 0)))
    return {
        "score": score,
        "status": "FROZEN" if month_status.get("isFrozen") else "FILED" if filing.get("filed") else "READY_FOR_REVIEW" if not hard_blockers else "BLOCKED",
        "blockers": blockers,
    }


def _month_events(db: Session, client_id: int, financial_year_id: int, return_period: str) -> list[dict[str, Any]]:
    return _try_select(
        [],
        lambda: _rows(
            db,
            """
            SELECT e.*, COALESCE(u.name, u.email, CONCAT('User #', e.created_by::text)) AS actor_name
              FROM gst_month_close_events e
              LEFT JOIN users u ON u.id = e.created_by
             WHERE e.client_id = :client_id
               AND e.financial_year_id = :financial_year_id
               AND e.return_period = :return_period
             ORDER BY e.created_at DESC, e.id DESC
             LIMIT 50
            """,
            {"client_id": client_id, "financial_year_id": financial_year_id, "return_period": return_period},
        ),
    )


def _month_close_data(db: Session, client_id: int, financial_year_id: int, return_period: str) -> dict[str, Any]:
    profile = _month_profile(db, client_id)
    month_status = _month_status(db, client_id, financial_year_id, return_period)
    pmt06_row = _month_pmt06(db, client_id, financial_year_id, return_period)
    data_counts = _month_data_counts(db, client_id, financial_year_id, return_period)
    uploads = _month_uploads(db, client_id, financial_year_id, return_period)
    upload_health = _upload_health(uploads, data_counts)
    reconciliation = _month_reconciliation(db, client_id, financial_year_id, return_period, data_counts)
    ims = _month_ims(db, client_id, financial_year_id, return_period)
    filing = _gstr3b_filing(db, client_id, financial_year_id, return_period)
    ledger_readiness = _ledger_readiness(db, client_id, financial_year_id, return_period)
    notice_readiness = _notice_readiness(db, client_id, financial_year_id, return_period)
    gstr1a = _build_gstr1a(month_status, filing, reconciliation, data_counts)
    pmt06 = _build_pmt06(profile, return_period, pmt06_row)
    readiness = _readiness(upload_health, reconciliation, ims, gstr1a, pmt06, filing, month_status)
    return {
        "period": {"returnPeriod": return_period, "label": _format_period(return_period), "financialYearId": financial_year_id},
        "profile": profile,
        "status": month_status,
        "dataCounts": data_counts,
        "uploads": uploads,
        "uploadHealth": upload_health,
        "reconciliation": reconciliation,
        "ims": ims,
        "gstr1a": gstr1a,
        "pmt06": pmt06,
        "filing": filing,
        "readiness": readiness,
        "pendingActions": _pending_actions(
            upload_health=upload_health,
            reconciliation=reconciliation,
            ims=ims,
            gstr1a=gstr1a,
            pmt06=pmt06,
            filing=filing,
            month_status=month_status,
            ledger_readiness=ledger_readiness,
            notice_readiness=notice_readiness,
        ),
        "ledgerReadiness": ledger_readiness,
        "noticeReadiness": notice_readiness,
        "events": _month_events(db, client_id, financial_year_id, return_period),
    }


def _log_month_event(
    db: Session,
    *,
    client_id: int,
    financial_year_id: int | None,
    return_period: str | None,
    event_type: str,
    severity: str = "info",
    details: dict[str, Any] | None = None,
    actor_id: int | None = None,
) -> None:
    details = details or {}
    for sql, params in (
        (
            """
            INSERT INTO gst_month_close_events (client_id, financial_year_id, return_period, event_type, severity, details, created_by)
            VALUES (:client_id, :financial_year_id, :return_period, :event_type, :severity, CAST(:details AS jsonb), :actor_id)
            """,
            {
                "client_id": client_id,
                "financial_year_id": financial_year_id,
                "return_period": return_period,
                "event_type": event_type,
                "severity": severity,
                "details": _json_dumps(details),
                "actor_id": actor_id,
            },
        ),
        (
            """
            INSERT INTO gst_activity_log (
              client_id, financial_year_id, module_key, action_type, severity, entity_type, entity_ids, details, created_by
            ) VALUES (
              :client_id, :financial_year_id, 'month_close', :event_type, :severity, 'return_period',
              CAST(:entity_ids AS jsonb), CAST(:details AS jsonb), :actor_id
            )
            """,
            {
                "client_id": client_id,
                "financial_year_id": financial_year_id,
                "event_type": event_type,
                "severity": severity,
                "entity_ids": _json_dumps([return_period] if return_period else []),
                "details": _json_dumps(details),
                "actor_id": actor_id,
            },
        ),
    ):
        try:
            db.execute(text(sql), params)
            db.commit()
        except Exception:
            db.rollback()


def _review_workbook_response(data: dict[str, Any], filename: str) -> StreamingResponse:
    try:
        from openpyxl import Workbook
    except ImportError as exc:
        raise HTTPException(status_code=status.HTTP_500_INTERNAL_SERVER_ERROR, detail=f"openpyxl unavailable: {exc}") from exc
    workbook = Workbook()
    workbook.remove(workbook.active)

    def add_sheet(name: str, rows: list[list[Any]]) -> None:
        sheet = workbook.create_sheet(name[:31])
        for row in rows:
            sheet.append([_export_scalar(item) for item in row])

    add_sheet(
        "Summary",
        [
            ["Period", data["period"]["label"]],
            ["Readiness", data["readiness"]["status"]],
            ["Readiness Score", data["readiness"]["score"]],
            ["Approval", data["status"]["approvalStatus"]],
            ["Frozen", "Yes" if data["status"]["isFrozen"] else "No"],
            ["GSTR-1A Required", "Yes" if data["gstr1a"]["required"] else "No"],
            ["GSTR-1A Status", data["gstr1a"]["status"]],
            ["PMT-06 Required", "Yes" if data["pmt06"]["pmt06Required"] else "No"],
            ["PMT-06 Status", data["pmt06"]["challan"]["challanStatus"]],
        ],
    )
    add_sheet(
        "Pending Actions",
        [["Module", "Severity", "Title", "Details", "Count"]]
        + [[item.get("module"), item.get("severity"), item.get("title"), item.get("details"), item.get("count") or 1] for item in data.get("pendingActions") or []],
    )
    add_sheet(
        "Upload Health",
        [["Type", "Status", "File", "Success", "Failed", "Created At"]]
        + [
            [row.get("upload_type"), row.get("status"), row.get("original_filename") or row.get("file_name"), row.get("records_success") or 0, row.get("records_failed") or 0, row.get("created_at")]
            for row in (data.get("uploads") or {}).get("rows", [])
        ],
    )
    add_sheet(
        "Reconciliation",
        [["Stream", "Total", "Exact", "Fuzzy", "Manual", "Pending", "Unmatched", "Tolerance"]]
        + [
            [
                stream.get("label"),
                (stream.get("summary") or {}).get("total"),
                (stream.get("summary") or {}).get("exact"),
                (stream.get("summary") or {}).get("fuzzy"),
                (stream.get("summary") or {}).get("manual"),
                (stream.get("summary") or {}).get("pending"),
                (stream.get("summary") or {}).get("unmatched"),
                stream.get("tolerance"),
            ]
            for stream in (data.get("reconciliation") or {}).get("streams", [])
        ],
    )
    add_sheet(
        "IMS",
        [
            ["Metric", "Count"],
            ["Total", data["ims"]["summary"]["total"]],
            ["Accepted", data["ims"]["summary"]["accepted"]],
            ["Rejected", data["ims"]["summary"]["rejected"]],
            ["Pending", data["ims"]["summary"]["pending"]],
            ["No Action", data["ims"]["summary"]["noAction"]],
            ["Pending Approvals", len(data["ims"].get("pendingApprovals") or [])],
        ],
    )
    add_sheet(
        "Sign-off",
        [
            ["Prepared By", ""],
            ["Reviewed By", ""],
            ["Approved By", data["status"].get("approvedBy") or ""],
            ["Approved At", data["status"].get("approvedAt") or ""],
            ["Freeze Status", "Frozen" if data["status"].get("isFrozen") else "Open"],
            ["Notes", data["status"].get("approvalNotes") or data["status"].get("freezeNotes") or ""],
        ],
    )
    output = io.BytesIO()
    workbook.save(output)
    output.seek(0)
    return StreamingResponse(
        output,
        media_type="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
        headers={"Content-Disposition": f'attachment; filename="{_safe_filename(filename, "gst-review-pack.xlsx")}"'},
    )


def _review_html(data: dict[str, Any]) -> str:
    pending_rows = "".join(
        f"<tr><td>{html.escape(str(item.get('module') or ''))}</td><td>{html.escape(str(item.get('severity') or ''))}</td><td>{html.escape(str(item.get('title') or ''))}</td><td>{html.escape(str(item.get('details') or ''))}</td><td>{html.escape(str(item.get('count') or 1))}</td></tr>"
        for item in data.get("pendingActions") or []
    )
    recon_rows = "".join(
        f"<tr><td>{html.escape(str(stream.get('label') or ''))}</td><td>{(stream.get('summary') or {}).get('total') or 0}</td><td>{(stream.get('summary') or {}).get('exact') or 0}</td><td>{(stream.get('summary') or {}).get('fuzzy') or 0}</td><td>{(stream.get('summary') or {}).get('manual') or 0}</td><td>{(stream.get('summary') or {}).get('pending') or 0}</td></tr>"
        for stream in (data.get("reconciliation") or {}).get("streams", [])
    )
    return f"""<!doctype html>
<html>
<head>
  <meta charset="utf-8" />
  <title>GST Review Pack - {html.escape(str(data["period"]["label"]))}</title>
  <style>
    body {{ font-family: Arial, sans-serif; margin: 32px; color: #111827; }}
    h1, h2 {{ margin: 0 0 12px; }}
    h2 {{ margin-top: 28px; font-size: 18px; }}
    table {{ border-collapse: collapse; width: 100%; margin-top: 8px; }}
    th, td {{ border: 1px solid #d1d5db; padding: 8px; font-size: 12px; text-align: left; }}
    th {{ background: #f3f4f6; }}
    .grid {{ display: grid; grid-template-columns: repeat(3, 1fr); gap: 12px; margin: 16px 0; }}
    .box {{ border: 1px solid #d1d5db; padding: 12px; }}
    .label {{ color: #6b7280; font-size: 11px; text-transform: uppercase; }}
    .value {{ font-weight: 700; font-size: 18px; margin-top: 4px; }}
    @media print {{ body {{ margin: 16px; }} button {{ display: none; }} }}
  </style>
</head>
<body>
  <button onclick="window.print()">Print / Save as PDF</button>
  <h1>GST Month Close Review Pack</h1>
  <p>{html.escape(str(data["period"]["label"]))}</p>
  <div class="grid">
    <div class="box"><div class="label">Readiness</div><div class="value">{html.escape(str(data["readiness"]["status"]))} ({data["readiness"]["score"]})</div></div>
    <div class="box"><div class="label">Approval</div><div class="value">{html.escape(str(data["status"]["approvalStatus"]))}</div></div>
    <div class="box"><div class="label">Freeze</div><div class="value">{"Frozen" if data["status"]["isFrozen"] else "Open"}</div></div>
  </div>
  <h2>Pending Actions</h2>
  <table><thead><tr><th>Module</th><th>Severity</th><th>Title</th><th>Details</th><th>Count</th></tr></thead><tbody>{pending_rows or '<tr><td colspan="5">No pending actions.</td></tr>'}</tbody></table>
  <h2>Reconciliation</h2>
  <table><thead><tr><th>Stream</th><th>Total</th><th>Exact</th><th>Fuzzy</th><th>Manual</th><th>Pending</th></tr></thead><tbody>{recon_rows}</tbody></table>
  <h2>Sign-off</h2>
  <table><tbody>
    <tr><th>Prepared By</th><td></td></tr>
    <tr><th>Reviewed By</th><td></td></tr>
    <tr><th>Approved By</th><td>{html.escape(str(data["status"].get("approvedBy") or ""))}</td></tr>
    <tr><th>Approved At</th><td>{html.escape(str(data["status"].get("approvedAt") or ""))}</td></tr>
    <tr><th>Notes</th><td>{html.escape(str(data["status"].get("approvalNotes") or data["status"].get("freezeNotes") or ""))}</td></tr>
  </tbody></table>
</body>
</html>"""


@router.get("/month-close/{client_id}/period/{return_period}")
async def gst_month_close_period(
    client_id: int,
    return_period: str,
    request: Request,
    db: Session = Depends(get_db),
    user: LocalAuthUser = Depends(get_current_user),
) -> dict[str, Any]:
    financial_year_id = _parse_positive_int(request.query_params.get("financialYearId") or request.query_params.get("financial_year_id"))
    period = _require_month_close_period(return_period)
    if not financial_year_id:
        raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail="clientId, financialYearId, and MMYYYY returnPeriod are required.")
    workspace, _company = _resolve_company(db, request, user, client_id)
    _financial_year_context(db, workspace_id=int(workspace.id), client_id=client_id, financial_year_id=financial_year_id)
    return {"success": True, "data": _month_close_data(db, client_id, financial_year_id, period)}


@router.put("/month-close/{client_id}/profile")
async def gst_month_close_profile(
    client_id: int,
    payload: dict[str, Any],
    request: Request,
    db: Session = Depends(get_db),
    user: LocalAuthUser = Depends(get_current_user),
) -> dict[str, Any]:
    _resolve_company(db, request, user, client_id)
    actor_id = int(user.id) if getattr(user, "id", None) else None
    registration_type = _lower_enum((payload or {}).get("registrationType"), REGISTRATION_TYPES, "regular")
    qrmp_enabled = _bool_value((payload or {}).get("qrmpEnabled")) or registration_type == "qrmp"
    filing_frequency = "quarterly" if qrmp_enabled else _lower_enum((payload or {}).get("filingFrequency"), FILING_FREQUENCIES, "monthly")
    iff_enabled = _bool_value((payload or {}).get("iffEnabled"))
    iff_months = [int(value) for value in _as_array((payload or {}).get("iffMonths")) if int(value) in {1, 2}] or [1, 2]
    pmt06_required = _bool_value((payload or {}).get("pmt06Required")) or qrmp_enabled
    notes = _clean_text((payload or {}).get("notes"), 2000) or None
    row = db.execute(
        text(
            """
            INSERT INTO gst_client_compliance_profiles (
              client_id, registration_type, filing_frequency, qrmp_enabled, iff_enabled, iff_months,
              pmt06_required, notes, created_by, updated_by, updated_at
            ) VALUES (
              :client_id, :registration_type, :filing_frequency, :qrmp_enabled, :iff_enabled, CAST(:iff_months AS INTEGER[]),
              :pmt06_required, :notes, :actor_id, :actor_id, CURRENT_TIMESTAMP
            )
            ON CONFLICT (client_id)
            DO UPDATE SET
              registration_type = EXCLUDED.registration_type,
              filing_frequency = EXCLUDED.filing_frequency,
              qrmp_enabled = EXCLUDED.qrmp_enabled,
              iff_enabled = EXCLUDED.iff_enabled,
              iff_months = EXCLUDED.iff_months,
              pmt06_required = EXCLUDED.pmt06_required,
              notes = EXCLUDED.notes,
              updated_by = EXCLUDED.updated_by,
              updated_at = CURRENT_TIMESTAMP
            RETURNING *
            """
        ),
        {
            "client_id": client_id,
            "registration_type": registration_type,
            "filing_frequency": filing_frequency,
            "qrmp_enabled": qrmp_enabled,
            "iff_enabled": iff_enabled,
            "iff_months": iff_months,
            "pmt06_required": pmt06_required,
            "notes": notes,
            "actor_id": actor_id,
        },
    ).mappings().first()
    db.commit()
    _log_month_event(
        db,
        client_id=client_id,
        financial_year_id=None,
        return_period=None,
        event_type="profile_updated",
        details={"registrationType": registration_type, "filingFrequency": filing_frequency, "qrmpEnabled": qrmp_enabled, "iffEnabled": iff_enabled, "iffMonths": iff_months, "pmt06Required": pmt06_required},
        actor_id=actor_id,
    )
    return {"success": True, "data": {"profile": _profile_from_row(_row_dict(row) if row else {})}}


@router.put("/month-close/{client_id}/period/{return_period}/gstr1a")
async def gst_month_close_gstr1a(
    client_id: int,
    return_period: str,
    payload: dict[str, Any],
    request: Request,
    db: Session = Depends(get_db),
    user: LocalAuthUser = Depends(get_current_user),
) -> dict[str, Any]:
    financial_year_id = _parse_positive_int((payload or {}).get("financialYearId") or request.query_params.get("financialYearId"))
    period = _require_month_close_period(return_period)
    if not financial_year_id:
        raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail="clientId, financialYearId, and returnPeriod are required.")
    workspace, _company = _resolve_company(db, request, user, client_id)
    _financial_year_context(db, workspace_id=int(workspace.id), client_id=client_id, financial_year_id=financial_year_id)
    actor_id = int(user.id) if getattr(user, "id", None) else None
    required_override = (payload or {}).get("requiredOverride") if isinstance((payload or {}).get("requiredOverride"), bool) else None
    gstr1a_status = _enum((payload or {}).get("status"), GSTR1A_STATUSES, "NOT_REVIEWED")
    notes = _clean_text((payload or {}).get("notes"), 2000) or None
    row = db.execute(
        text(
            """
            INSERT INTO gst_month_close_status (
              client_id, financial_year_id, return_period, gstr1a_status, gstr1a_notes,
              gstr1a_required_override, updated_by, updated_at
            ) VALUES (
              :client_id, :financial_year_id, :return_period, :gstr1a_status, :notes,
              :required_override, :actor_id, CURRENT_TIMESTAMP
            )
            ON CONFLICT (client_id, financial_year_id, return_period)
            DO UPDATE SET
              gstr1a_status = EXCLUDED.gstr1a_status,
              gstr1a_notes = EXCLUDED.gstr1a_notes,
              gstr1a_required_override = EXCLUDED.gstr1a_required_override,
              updated_by = EXCLUDED.updated_by,
              updated_at = CURRENT_TIMESTAMP
            RETURNING *
            """
        ),
        {"client_id": client_id, "financial_year_id": financial_year_id, "return_period": period, "gstr1a_status": gstr1a_status, "notes": notes, "required_override": required_override, "actor_id": actor_id},
    ).mappings().first()
    db.commit()
    _log_month_event(db, client_id=client_id, financial_year_id=financial_year_id, return_period=period, event_type="gstr1a_status_updated", details={"gstr1aStatus": gstr1a_status, "requiredOverride": required_override, "notes": notes}, actor_id=actor_id)
    return {"success": True, "data": {"status": _status_from_row(_row_dict(row) if row else {})}}


@router.put("/month-close/{client_id}/period/{return_period}/pmt06")
async def gst_month_close_pmt06(
    client_id: int,
    return_period: str,
    payload: dict[str, Any],
    request: Request,
    db: Session = Depends(get_db),
    user: LocalAuthUser = Depends(get_current_user),
) -> dict[str, Any]:
    financial_year_id = _parse_positive_int((payload or {}).get("financialYearId") or request.query_params.get("financialYearId"))
    period = _require_month_close_period(return_period)
    if not financial_year_id:
        raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail="clientId, financialYearId, and returnPeriod are required.")
    workspace, _company = _resolve_company(db, request, user, client_id)
    _financial_year_context(db, workspace_id=int(workspace.id), client_id=client_id, financial_year_id=financial_year_id)
    actor_id = int(user.id) if getattr(user, "id", None) else None
    challan_status = _enum((payload or {}).get("challanStatus"), PMT06_STATUSES, "PENDING")
    challan_date = _parse_date_value((payload or {}).get("challanDate"))
    challan_ref = _clean_text((payload or {}).get("challanRef"), 80) or None
    amount = _number((payload or {}).get("amount"))
    notes = _clean_text((payload or {}).get("notes"), 2000) or None
    row = db.execute(
        text(
            """
            INSERT INTO gst_pmt06_challans (
              client_id, financial_year_id, return_period, challan_status, challan_date,
              challan_ref, amount, notes, created_by, updated_by, updated_at
            ) VALUES (
              :client_id, :financial_year_id, :return_period, :challan_status, :challan_date,
              :challan_ref, :amount, :notes, :actor_id, :actor_id, CURRENT_TIMESTAMP
            )
            ON CONFLICT (client_id, financial_year_id, return_period)
            DO UPDATE SET
              challan_status = EXCLUDED.challan_status,
              challan_date = EXCLUDED.challan_date,
              challan_ref = EXCLUDED.challan_ref,
              amount = EXCLUDED.amount,
              notes = EXCLUDED.notes,
              updated_by = EXCLUDED.updated_by,
              updated_at = CURRENT_TIMESTAMP
            RETURNING *
            """
        ),
        {"client_id": client_id, "financial_year_id": financial_year_id, "return_period": period, "challan_status": challan_status, "challan_date": challan_date, "challan_ref": challan_ref, "amount": amount, "notes": notes, "actor_id": actor_id},
    ).mappings().first()
    db.commit()
    _log_month_event(db, client_id=client_id, financial_year_id=financial_year_id, return_period=period, event_type="pmt06_updated", details={"challanStatus": challan_status, "challanDate": challan_date, "challanRef": challan_ref, "amount": amount}, actor_id=actor_id)
    return {"success": True, "data": {"pmt06": _pmt06_from_row(_row_dict(row) if row else {})}}


@router.post("/month-close/{client_id}/period/{return_period}/approval")
async def gst_month_close_approval(
    client_id: int,
    return_period: str,
    payload: dict[str, Any],
    request: Request,
    db: Session = Depends(get_db),
    user: LocalAuthUser = Depends(get_current_user),
) -> dict[str, Any]:
    financial_year_id = _parse_positive_int((payload or {}).get("financialYearId") or request.query_params.get("financialYearId"))
    period = _require_month_close_period(return_period)
    action = str((payload or {}).get("action") or "").strip().upper()
    if not financial_year_id:
        raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail="clientId, financialYearId, and returnPeriod are required.")
    if action not in {"APPROVE", "REOPEN"}:
        raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail="action must be APPROVE or REOPEN.")
    workspace, _company = _resolve_company(db, request, user, client_id)
    _financial_year_context(db, workspace_id=int(workspace.id), client_id=client_id, financial_year_id=financial_year_id)
    actor_id = int(user.id) if getattr(user, "id", None) else None
    next_status = "APPROVED" if action == "APPROVE" else "REOPENED"
    notes = _clean_text((payload or {}).get("notes"), 2000) or None
    row = db.execute(
        text(
            """
            INSERT INTO gst_month_close_status (
              client_id, financial_year_id, return_period, approval_status, approved_by,
              approved_at, approval_notes, updated_by, updated_at
            ) VALUES (
              :client_id, :financial_year_id, :return_period, :approval_status, :actor_id,
              CASE WHEN :approval_status = 'APPROVED' THEN CURRENT_TIMESTAMP ELSE NULL END, :notes, :actor_id, CURRENT_TIMESTAMP
            )
            ON CONFLICT (client_id, financial_year_id, return_period)
            DO UPDATE SET
              approval_status = EXCLUDED.approval_status,
              approved_by = EXCLUDED.approved_by,
              approved_at = CASE WHEN EXCLUDED.approval_status = 'APPROVED' THEN CURRENT_TIMESTAMP ELSE NULL END,
              approval_notes = EXCLUDED.approval_notes,
              updated_by = EXCLUDED.updated_by,
              updated_at = CURRENT_TIMESTAMP
            RETURNING *
            """
        ),
        {"client_id": client_id, "financial_year_id": financial_year_id, "return_period": period, "approval_status": next_status, "actor_id": actor_id, "notes": notes},
    ).mappings().first()
    db.commit()
    _log_month_event(db, client_id=client_id, financial_year_id=financial_year_id, return_period=period, event_type="month_close_approved" if action == "APPROVE" else "month_close_reopened", details={"notes": notes}, actor_id=actor_id)
    return {"success": True, "data": {"status": _status_from_row(_row_dict(row) if row else {})}}


@router.post("/month-close/{client_id}/period/{return_period}/freeze")
async def gst_month_close_freeze(
    client_id: int,
    return_period: str,
    payload: dict[str, Any],
    request: Request,
    db: Session = Depends(get_db),
    user: LocalAuthUser = Depends(get_current_user),
) -> dict[str, Any]:
    financial_year_id = _parse_positive_int((payload or {}).get("financialYearId") or request.query_params.get("financialYearId"))
    period = _require_month_close_period(return_period)
    if not financial_year_id:
        raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail="clientId, financialYearId, and returnPeriod are required.")
    workspace, _company = _resolve_company(db, request, user, client_id)
    _financial_year_context(db, workspace_id=int(workspace.id), client_id=client_id, financial_year_id=financial_year_id)
    actor_id = int(user.id) if getattr(user, "id", None) else None
    freeze = _bool_value((payload or {}).get("freeze"))
    notes = _clean_text((payload or {}).get("notes"), 2000) or None
    row = db.execute(
        text(
            """
            INSERT INTO gst_month_close_status (
              client_id, financial_year_id, return_period, is_frozen, frozen_by, frozen_at,
              freeze_notes, updated_by, updated_at
            ) VALUES (
              :client_id, :financial_year_id, :return_period, :freeze, :actor_id,
              CASE WHEN :freeze THEN CURRENT_TIMESTAMP ELSE NULL END, :notes, :actor_id, CURRENT_TIMESTAMP
            )
            ON CONFLICT (client_id, financial_year_id, return_period)
            DO UPDATE SET
              is_frozen = EXCLUDED.is_frozen,
              frozen_by = CASE WHEN EXCLUDED.is_frozen THEN EXCLUDED.frozen_by ELSE NULL END,
              frozen_at = CASE WHEN EXCLUDED.is_frozen THEN CURRENT_TIMESTAMP ELSE NULL END,
              freeze_notes = EXCLUDED.freeze_notes,
              updated_by = EXCLUDED.updated_by,
              updated_at = CURRENT_TIMESTAMP
            RETURNING *
            """
        ),
        {"client_id": client_id, "financial_year_id": financial_year_id, "return_period": period, "freeze": freeze, "actor_id": actor_id, "notes": notes},
    ).mappings().first()
    db.commit()
    _log_month_event(db, client_id=client_id, financial_year_id=financial_year_id, return_period=period, event_type="month_close_frozen" if freeze else "month_close_unfrozen", details={"notes": notes}, actor_id=actor_id)
    return {"success": True, "data": {"status": _status_from_row(_row_dict(row) if row else {})}}


@router.post("/month-close/{client_id}/uploads/{upload_id}/rollback-request")
async def gst_month_close_rollback_request(
    client_id: int,
    upload_id: int,
    payload: dict[str, Any] | None,
    request: Request,
    db: Session = Depends(get_db),
    user: LocalAuthUser = Depends(get_current_user),
) -> dict[str, Any]:
    _resolve_company(db, request, user, client_id)
    payload = payload or {}
    financial_year_id = _parse_positive_int(payload.get("financialYearId") or request.query_params.get("financialYearId"))
    return_period = _normalize_return_period(payload.get("returnPeriod") or request.query_params.get("returnPeriod"))
    actor_id = int(user.id) if getattr(user, "id", None) else None
    reason = _clean_text(payload.get("reason"), 1000) or None
    row = db.execute(
        text(
            """
            UPDATE uploads
               SET status = 'rollback_requested',
                   error_message = COALESCE(:reason, error_message)
             WHERE id = :upload_id
               AND client_id = :client_id
             RETURNING id, upload_type, file_name, original_filename, status
            """
        ),
        {"upload_id": upload_id, "client_id": client_id, "reason": reason},
    ).mappings().first()
    if not row:
        db.rollback()
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Upload not found.")
    db.commit()
    upload = _row_dict(row)
    _log_month_event(db, client_id=client_id, financial_year_id=financial_year_id, return_period=return_period, event_type="upload_rollback_requested", severity="warning", details={"uploadId": upload_id, "reason": reason, "upload": upload}, actor_id=actor_id)
    return {"success": True, "data": {"upload": upload}}


@router.get("/month-close/{client_id}/period/{return_period}/review-pack.xlsx")
async def gst_month_close_review_pack_xlsx(
    client_id: int,
    return_period: str,
    request: Request,
    db: Session = Depends(get_db),
    user: LocalAuthUser = Depends(get_current_user),
) -> StreamingResponse:
    financial_year_id = _parse_positive_int(request.query_params.get("financialYearId") or request.query_params.get("financial_year_id"))
    period = _require_month_close_period(return_period)
    if not financial_year_id:
        raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail="clientId, financialYearId, and returnPeriod are required.")
    workspace, _company = _resolve_company(db, request, user, client_id)
    _financial_year_context(db, workspace_id=int(workspace.id), client_id=client_id, financial_year_id=financial_year_id)
    return _review_workbook_response(_month_close_data(db, client_id, financial_year_id, period), f"gst-review-pack-{period}.xlsx")


@router.get("/month-close/{client_id}/period/{return_period}/review-pack.html")
async def gst_month_close_review_pack_html(
    client_id: int,
    return_period: str,
    request: Request,
    db: Session = Depends(get_db),
    user: LocalAuthUser = Depends(get_current_user),
) -> Response:
    financial_year_id = _parse_positive_int(request.query_params.get("financialYearId") or request.query_params.get("financial_year_id"))
    period = _require_month_close_period(return_period)
    if not financial_year_id:
        return Response("clientId, financialYearId, and returnPeriod are required.", status_code=status.HTTP_400_BAD_REQUEST)
    workspace, _company = _resolve_company(db, request, user, client_id)
    _financial_year_context(db, workspace_id=int(workspace.id), client_id=client_id, financial_year_id=financial_year_id)
    return Response(_review_html(_month_close_data(db, client_id, financial_year_id, period)), media_type="text/html; charset=utf-8")
