"""Adjustment Entries API — Non-destructive journal adjustments."""

from datetime import date, datetime
import csv
import io
from collections import OrderedDict
from typing import Any, List, Optional
from fastapi import APIRouter, Depends, HTTPException, Query, UploadFile, File
from pydantic import BaseModel
from sqlalchemy.orm import Session
from sqlalchemy import func

from app.core.database import get_db
from app.core.security import get_current_user
from app.models.adjustment import AdjustmentEntry, AdjustmentLine, AdjustmentLog
from app.models.masters import LedgerMaster
from app.modules.finance_reporting.services.financial_basis import (
    DEFAULT_FINANCIAL_BASIS,
    normalize_financial_basis,
)

router = APIRouter(prefix="/api/adjustments", tags=["Adjustments"])


# ── Schemas ───────────────────────────────────────────────────────────────────

class AdjLineIn(BaseModel):
    ledger_name: str
    ledger_id: Optional[int] = None
    amount: float
    is_debit: bool
    narration: Optional[str] = None
    cost_centre: Optional[str] = None

class AdjCreateRequest(BaseModel):
    company_id: int
    financial_basis: str = DEFAULT_FINANCIAL_BASIS
    period_id: Optional[int] = None
    entry_date: date
    narration: Optional[str] = None
    lines: List[AdjLineIn]
    tags: Optional[list] = None

class AdjUpdateRequest(BaseModel):
    narration: Optional[str] = None
    entry_date: Optional[date] = None
    lines: Optional[List[AdjLineIn]] = None
    tags: Optional[list] = None

class AdjLineOut(BaseModel):
    id: int
    ledger_name: str
    ledger_id: Optional[int] = None
    amount: float
    is_debit: bool
    narration: Optional[str] = None
    cost_centre: Optional[str] = None
    class Config:
        from_attributes = True

class AdjOut(BaseModel):
    id: int
    company_id: int
    financial_basis: str
    period_id: Optional[int] = None
    entry_number: str
    entry_date: date
    narration: Optional[str] = None
    total_amount: float
    status: str
    version: int
    created_by: Optional[str] = None
    tags: Optional[list] = None
    class Config:
        from_attributes = True


# ── Endpoints ─────────────────────────────────────────────────────────────────

def _normalize_adjustment_lines(db: Session, company_id: int, lines: List[AdjLineIn]) -> List[dict]:
    """Validate and resolve ledger IDs/names for adjustment lines."""
    normalized: List[dict] = []
    for idx, line_data in enumerate(lines):
        line_no = idx + 1
        ledger_name = (line_data.ledger_name or "").strip()
        amount = float(line_data.amount or 0)

        if not ledger_name:
            raise HTTPException(400, f"Line {line_no}: ledger name is required")
        if amount <= 0:
            raise HTTPException(400, f"Line {line_no}: amount must be greater than 0")

        ledger = None
        if line_data.ledger_id:
            ledger = (
                db.query(LedgerMaster)
                .filter(
                    LedgerMaster.id == line_data.ledger_id,
                    LedgerMaster.company_id == company_id,
                )
                .first()
            )
            if not ledger:
                raise HTTPException(400, f"Line {line_no}: ledger_id {line_data.ledger_id} is invalid for this company")
        else:
            ledger = (
                db.query(LedgerMaster)
                .filter(
                    LedgerMaster.company_id == company_id,
                    func.lower(func.trim(LedgerMaster.name)) == ledger_name.lower(),
                )
                .first()
            )
            if not ledger:
                raise HTTPException(400, f"Line {line_no}: ledger '{ledger_name}' was not found in ledger master")

        normalized.append({
            "ledger_name": ledger.name,
            "ledger_id": int(ledger.id),
            "amount": amount,
            "is_debit": bool(line_data.is_debit),
            "narration": line_data.narration,
            "cost_centre": line_data.cost_centre,
        })
    return normalized


def _normalize_header_name(value: object) -> str:
    text = str(value or "").strip().lower()
    return "".join(ch for ch in text if ch.isalnum())


HEADER_ALIASES: dict[str, set[str]] = {
    "entry_ref": {"entryref", "entrynumber", "entryno", "voucherref", "voucher", "journalref"},
    "entry_date": {"entrydate", "date", "voucherdate", "journaldate"},
    "narration": {"narration", "description", "entrynarration"},
    "ledger_name": {"ledgername", "ledger", "account", "particulars"},
    "type": {"type", "drcr", "debitcredit", "debitorcredit"},
    "amount": {"amount", "lineamount", "value"},
    "dr_amount": {"dramount", "debitamount", "dr"},
    "cr_amount": {"cramount", "creditamount", "cr"},
    "line_narration": {"linenarration", "linecomment", "linenote"},
    "cost_centre": {"costcentre", "costcenter", "costcentrecode", "costcentercode"},
}


def _canonical_header_map(headers: List[object]) -> dict[str, int]:
    normalized: dict[str, int] = {}
    for idx, raw in enumerate(headers):
        key = _normalize_header_name(raw)
        if key:
            normalized[key] = idx

    mapped: dict[str, int] = {}
    for canonical, aliases in HEADER_ALIASES.items():
        for alias in aliases:
            if alias in normalized:
                mapped[canonical] = normalized[alias]
                break
    return mapped


def _read_import_rows(content: bytes, filename: str) -> tuple[List[object], List[List[object]]]:
    lower_name = (filename or "").lower()
    if lower_name.endswith(".xlsx"):
        import openpyxl

        try:
            wb = openpyxl.load_workbook(io.BytesIO(content), data_only=True, read_only=True)
        except Exception:
            raise HTTPException(400, "Invalid workbook. Please upload a valid .xlsx file.")
        ws = wb.active
        rows = list(ws.iter_rows(values_only=True))
        if not rows:
            return [], []
        headers = list(rows[0] or [])
        data_rows: List[List[object]] = []
        for raw in rows[1:]:
            row_list = list(raw or [])
            if len(row_list) < len(headers):
                row_list.extend([None] * (len(headers) - len(row_list)))
            data_rows.append(row_list[:len(headers)])
        return headers, data_rows

    if lower_name.endswith(".csv"):
        try:
            text = content.decode("utf-8-sig")
        except UnicodeDecodeError:
            text = content.decode("latin-1")
        reader = csv.reader(io.StringIO(text))
        rows = list(reader)
        if not rows:
            return [], []
        headers = [str(c or "").strip() for c in rows[0]]
        data_rows = []
        for raw in rows[1:]:
            row_list = list(raw)
            if len(row_list) < len(headers):
                row_list.extend([""] * (len(headers) - len(row_list)))
            data_rows.append(row_list[:len(headers)])
        return headers, data_rows

    raise HTTPException(400, "Unsupported file type. Please upload .xlsx or .csv.")


def _is_blank(value: object) -> bool:
    return value is None or str(value).strip() == ""


def _parse_import_date(value: object, row_no: int) -> date:
    if isinstance(value, datetime):
        return value.date()
    if isinstance(value, date):
        return value
    text = str(value or "").strip()
    if not text:
        raise HTTPException(400, f"Row {row_no}: entry_date is required.")
    for fmt in ("%Y-%m-%d", "%d-%m-%Y", "%d/%m/%Y", "%Y/%m/%d", "%d.%m.%Y", "%d-%b-%Y", "%d %b %Y"):
        try:
            return datetime.strptime(text, fmt).date()
        except ValueError:
            continue
    raise HTTPException(400, f"Row {row_no}: invalid entry_date '{text}'.")


def _parse_import_amount(value: object, row_no: int, field_name: str) -> float:
    if _is_blank(value):
        return 0.0
    text = str(value).replace(",", "").strip()
    try:
        return float(text)
    except ValueError:
        raise HTTPException(400, f"Row {row_no}: invalid {field_name} '{value}'.")


def _parse_import_type(value: object, row_no: int) -> bool:
    text = str(value or "").strip().lower()
    if text in {"dr", "debit", "d"}:
        return True
    if text in {"cr", "credit", "c"}:
        return False
    raise HTTPException(400, f"Row {row_no}: type must be Dr or Cr.")


def _parse_import_line(raw: dict[str, object], row_no: int) -> dict[str, Any]:
    entry_date = _parse_import_date(raw.get("entry_date"), row_no)
    ledger_name = str(raw.get("ledger_name") or "").strip()
    if not ledger_name:
        raise HTTPException(400, f"Row {row_no}: ledger_name is required.")

    entry_ref = str(raw.get("entry_ref") or "").strip()
    narration = str(raw.get("narration") or "").strip() or None
    line_narration = str(raw.get("line_narration") or "").strip() or None
    cost_centre = str(raw.get("cost_centre") or "").strip() or None

    amount_is_supplied = not _is_blank(raw.get("amount")) or not _is_blank(raw.get("type"))
    if amount_is_supplied:
        amount = _parse_import_amount(raw.get("amount"), row_no, "amount")
        is_debit = _parse_import_type(raw.get("type"), row_no)
        if amount <= 0:
            raise HTTPException(400, f"Row {row_no}: amount must be greater than 0.")
    else:
        dr_amount = _parse_import_amount(raw.get("dr_amount"), row_no, "dr_amount")
        cr_amount = _parse_import_amount(raw.get("cr_amount"), row_no, "cr_amount")
        if dr_amount > 0 and cr_amount > 0:
            raise HTTPException(400, f"Row {row_no}: provide only one of Dr Amount or Cr Amount.")
        if dr_amount <= 0 and cr_amount <= 0:
            raise HTTPException(400, f"Row {row_no}: one of Dr Amount or Cr Amount must be greater than 0.")
        is_debit = dr_amount > 0
        amount = dr_amount if dr_amount > 0 else cr_amount

    auto_ref = f"AUTO|{entry_date.isoformat()}|{(narration or '').strip().lower()}"
    return {
        "entry_ref": entry_ref or auto_ref,
        "entry_date": entry_date,
        "narration": narration,
        "line": AdjLineIn(
            ledger_name=ledger_name,
            amount=amount,
            is_debit=is_debit,
            narration=line_narration,
            cost_centre=cost_centre,
        ),
    }


@router.get("/list", response_model=List[AdjOut])
def list_adjustments(
    company_id: int = Query(...),
    financial_basis: str = Query(DEFAULT_FINANCIAL_BASIS),
    period_id: Optional[int] = None,
    status: Optional[str] = None,
    db: Session = Depends(get_db),
    current_user=Depends(get_current_user),
):
    """List adjustment entries for a company."""
    try:
        basis_key = normalize_financial_basis(financial_basis)
    except ValueError as exc:
        raise HTTPException(400, str(exc))
    q = db.query(AdjustmentEntry).filter(
        AdjustmentEntry.company_id == company_id,
        AdjustmentEntry.financial_basis == basis_key,
    )
    if period_id:
        q = q.filter(AdjustmentEntry.period_id == period_id)
    if status:
        q = q.filter(AdjustmentEntry.status == status)
    return q.order_by(AdjustmentEntry.entry_date.desc()).all()


@router.post("/create")
def create_adjustment(
    req: AdjCreateRequest,
    db: Session = Depends(get_db),
    current_user=Depends(get_current_user),
):
    """Create a new adjustment entry with debit/credit lines."""
    try:
        basis_key = normalize_financial_basis(req.financial_basis)
    except ValueError as exc:
        raise HTTPException(400, str(exc))
    if len(req.lines) < 2:
        raise HTTPException(400, "At least 2 lines required (debit and credit)")

    normalized_lines = _normalize_adjustment_lines(db, req.company_id, req.lines)
    total_debit = sum(l["amount"] for l in normalized_lines if l["is_debit"])
    total_credit = sum(l["amount"] for l in normalized_lines if not l["is_debit"])
    if abs(total_debit - total_credit) > 0.01:
        raise HTTPException(400, f"Debits ({total_debit:,.2f}) must equal credits ({total_credit:,.2f})")

    # Generate entry number
    count = (
        db.query(func.count(AdjustmentEntry.id))
        .filter(
            AdjustmentEntry.company_id == req.company_id,
            AdjustmentEntry.financial_basis == basis_key,
        )
        .scalar() or 0
    )
    entry_number = f"ADJ-{count + 1:04d}"

    entry = AdjustmentEntry(
        company_id=req.company_id,
        financial_basis=basis_key,
        period_id=req.period_id,
        entry_number=entry_number,
        entry_date=req.entry_date,
        narration=req.narration,
        total_amount=total_debit,
        status="draft",
        created_by=current_user.username if current_user else None,
        tags=req.tags,
    )
    db.add(entry)
    db.flush()

    for line_data in normalized_lines:
        line = AdjustmentLine(
            adjustment_id=entry.id,
            ledger_name=line_data["ledger_name"],
            ledger_id=line_data["ledger_id"],
            amount=line_data["amount"],
            is_debit=line_data["is_debit"],
            narration=line_data["narration"],
            cost_centre=line_data["cost_centre"],
        )
        db.add(line)

    # Log creation
    log = AdjustmentLog(
        adjustment_id=entry.id,
        action="created",
        performed_by=current_user.username if current_user else None,
        new_data={"lines": normalized_lines},
    )
    db.add(log)
    db.commit()
    db.refresh(entry)

    return {
        "id": entry.id,
        "entry_number": entry.entry_number,
        "total_amount": float(entry.total_amount),
        "status": entry.status,
        "financial_basis": entry.financial_basis,
    }


@router.post("/import")
async def import_adjustments(
    company_id: int = Query(...),
    financial_basis: str = Query(DEFAULT_FINANCIAL_BASIS),
    period_id: Optional[int] = Query(None),
    file: UploadFile = File(...),
    db: Session = Depends(get_db),
    current_user=Depends(get_current_user),
):
    """Bulk import adjustment entries from .xlsx or .csv file."""
    try:
        basis_key = normalize_financial_basis(financial_basis)
    except ValueError as exc:
        raise HTTPException(400, str(exc))
    filename = file.filename or ""
    content = await file.read()
    if not content:
        raise HTTPException(400, "Uploaded file is empty.")

    headers, data_rows = _read_import_rows(content, filename)
    if not headers:
        raise HTTPException(400, "Uploaded file has no rows.")

    header_map = _canonical_header_map(headers)
    required = ["entry_date", "ledger_name"]
    missing = [field for field in required if field not in header_map]
    if missing:
        raise HTTPException(400, f"Missing required column(s): {', '.join(missing)}")

    has_type_amount = "type" in header_map and "amount" in header_map
    has_dr_cr = "dr_amount" in header_map or "cr_amount" in header_map
    if not has_type_amount and not has_dr_cr:
        raise HTTPException(
            400,
            "Provide either [type + amount] columns or [dr_amount / cr_amount] columns.",
        )

    grouped: "OrderedDict[str, dict[str, Any]]" = OrderedDict()
    rows_processed = 0

    for row_no, row in enumerate(data_rows, start=2):
        raw = {key: (row[idx] if idx < len(row) else None) for key, idx in header_map.items()}
        if all(_is_blank(v) for v in raw.values()):
            continue

        parsed = _parse_import_line(raw, row_no)
        rows_processed += 1
        ref = parsed["entry_ref"]
        group = grouped.get(ref)
        if group is None:
            grouped[ref] = {
                "entry_ref": ref,
                "entry_date": parsed["entry_date"],
                "narration": parsed["narration"],
                "lines": [parsed["line"]],
            }
            continue

        if group["entry_date"] != parsed["entry_date"]:
            raise HTTPException(400, f"Row {row_no}: entry_ref '{ref}' contains multiple dates.")

        parsed_narration = parsed["narration"]
        group_narration = group["narration"]
        if parsed_narration and not group_narration:
            group["narration"] = parsed_narration
        elif parsed_narration and group_narration and parsed_narration != group_narration:
            raise HTTPException(400, f"Row {row_no}: entry_ref '{ref}' contains multiple narrations.")

        group["lines"].append(parsed["line"])

    if rows_processed == 0:
        raise HTTPException(400, "No adjustment rows found in uploaded file.")

    next_sequence = (
        db.query(func.count(AdjustmentEntry.id))
        .filter(
            AdjustmentEntry.company_id == company_id,
            AdjustmentEntry.financial_basis == basis_key,
        )
        .scalar() or 0
    ) + 1

    created_entries: list[dict[str, Any]] = []
    for entry_ref, group in grouped.items():
        lines: List[AdjLineIn] = group["lines"]
        if len(lines) < 2:
            raise HTTPException(400, f"Entry '{entry_ref}' must contain at least 2 lines.")

        normalized_lines = _normalize_adjustment_lines(db, company_id, lines)
        total_debit = sum(l["amount"] for l in normalized_lines if l["is_debit"])
        total_credit = sum(l["amount"] for l in normalized_lines if not l["is_debit"])
        if abs(total_debit - total_credit) > 0.01:
            raise HTTPException(
                400,
                f"Entry '{entry_ref}' is not balanced: Dr {total_debit:,.2f} vs Cr {total_credit:,.2f}.",
            )

        entry_number = f"ADJ-{next_sequence:04d}"
        next_sequence += 1
        entry = AdjustmentEntry(
            company_id=company_id,
            financial_basis=basis_key,
            period_id=period_id,
            entry_number=entry_number,
            entry_date=group["entry_date"],
            narration=group["narration"],
            total_amount=total_debit,
            status="draft",
            created_by=current_user.username if current_user else None,
        )
        db.add(entry)
        db.flush()

        for line_data in normalized_lines:
            db.add(
                AdjustmentLine(
                    adjustment_id=entry.id,
                    ledger_name=line_data["ledger_name"],
                    ledger_id=line_data["ledger_id"],
                    amount=line_data["amount"],
                    is_debit=line_data["is_debit"],
                    narration=line_data["narration"],
                    cost_centre=line_data["cost_centre"],
                )
            )

        db.add(
            AdjustmentLog(
                adjustment_id=entry.id,
                action="imported",
                performed_by=current_user.username if current_user else None,
                new_data={"entry_ref": entry_ref, "lines": normalized_lines},
            )
        )

        created_entries.append(
            {
                "id": entry.id,
                "entry_number": entry.entry_number,
                "entry_date": str(entry.entry_date),
                "total_amount": float(entry.total_amount or 0),
                "lines": len(normalized_lines),
            }
        )

    db.commit()
    return {
        "financial_basis": basis_key,
        "rows_processed": rows_processed,
        "groups_processed": len(grouped),
        "created": len(created_entries),
        "entries": created_entries,
    }

@router.get("/{adj_id}")
def get_adjustment(
    adj_id: int,
    db: Session = Depends(get_db),
    current_user=Depends(get_current_user),
):
    """Get adjustment entry with all lines."""
    entry = db.query(AdjustmentEntry).filter(AdjustmentEntry.id == adj_id).first()
    if not entry:
        raise HTTPException(404, "Adjustment not found")

    lines = db.query(AdjustmentLine).filter(AdjustmentLine.adjustment_id == adj_id).all()

    return {
        "id": entry.id,
        "company_id": entry.company_id,
        "financial_basis": entry.financial_basis,
        "period_id": entry.period_id,
        "entry_number": entry.entry_number,
        "entry_date": str(entry.entry_date),
        "narration": entry.narration,
        "total_amount": float(entry.total_amount or 0),
        "status": entry.status,
        "version": entry.version,
        "created_by": entry.created_by,
        "approved_by": entry.approved_by,
        "tags": entry.tags,
        "lines": [
            {
                "id": l.id,
                "ledger_name": l.ledger_name,
                "ledger_id": l.ledger_id,
                "amount": float(l.amount),
                "is_debit": l.is_debit,
                "narration": l.narration,
                "cost_centre": l.cost_centre,
            }
            for l in lines
        ],
    }


@router.put("/{adj_id}")
def update_adjustment(
    adj_id: int,
    req: AdjUpdateRequest,
    db: Session = Depends(get_db),
    current_user=Depends(get_current_user),
):
    """Update a draft adjustment entry."""
    entry = db.query(AdjustmentEntry).filter(AdjustmentEntry.id == adj_id).first()
    if not entry:
        raise HTTPException(404, "Adjustment not found")
    if entry.status != "draft":
        raise HTTPException(400, "Only draft adjustments can be edited")

    old_data = {"narration": entry.narration, "entry_date": str(entry.entry_date)}

    if req.narration is not None:
        entry.narration = req.narration
    if req.entry_date is not None:
        entry.entry_date = req.entry_date
    if req.tags is not None:
        entry.tags = req.tags

    if req.lines is not None:
        normalized_lines = _normalize_adjustment_lines(db, entry.company_id, req.lines)
        total_debit = sum(l["amount"] for l in normalized_lines if l["is_debit"])
        total_credit = sum(l["amount"] for l in normalized_lines if not l["is_debit"])
        if abs(total_debit - total_credit) > 0.01:
            raise HTTPException(400, "Debits must equal credits")

        # Replace lines
        db.query(AdjustmentLine).filter(AdjustmentLine.adjustment_id == adj_id).delete()
        for line_data in normalized_lines:
            line = AdjustmentLine(
                adjustment_id=adj_id,
                ledger_name=line_data["ledger_name"],
                ledger_id=line_data["ledger_id"],
                amount=line_data["amount"],
                is_debit=line_data["is_debit"],
                narration=line_data["narration"],
                cost_centre=line_data["cost_centre"],
            )
            db.add(line)
        entry.total_amount = total_debit

    entry.version += 1

    log = AdjustmentLog(
        adjustment_id=adj_id,
        action="updated",
        performed_by=current_user.username if current_user else None,
        old_data=old_data,
    )
    db.add(log)
    db.commit()

    return {"detail": "Updated", "version": entry.version}


@router.put("/{adj_id}/post")
def post_adjustment(
    adj_id: int,
    db: Session = Depends(get_db),
    current_user=Depends(get_current_user),
):
    """Post an adjustment (draft → posted)."""
    entry = db.query(AdjustmentEntry).filter(AdjustmentEntry.id == adj_id).first()
    if not entry:
        raise HTTPException(404, "Adjustment not found")
    if entry.status != "draft":
        raise HTTPException(400, "Only draft adjustments can be posted")

    entry.status = "posted"
    entry.approved_by = current_user.username if current_user else None
    from datetime import datetime, timezone
    entry.approved_at = datetime.now(timezone.utc)

    log = AdjustmentLog(
        adjustment_id=adj_id,
        action="posted",
        performed_by=current_user.username if current_user else None,
    )
    db.add(log)
    db.commit()

    return {"detail": "Adjustment posted", "status": "posted"}


@router.put("/{adj_id}/reverse")
def reverse_adjustment(
    adj_id: int,
    db: Session = Depends(get_db),
    current_user=Depends(get_current_user),
):
    """Reverse a posted adjustment (non-destructive)."""
    entry = db.query(AdjustmentEntry).filter(AdjustmentEntry.id == adj_id).first()
    if not entry:
        raise HTTPException(404, "Adjustment not found")
    if entry.status != "posted":
        raise HTTPException(400, "Only posted adjustments can be reversed")

    entry.status = "reversed"
    entry.reversed_by = current_user.username if current_user else None
    from datetime import datetime, timezone
    entry.reversed_at = datetime.now(timezone.utc)

    log = AdjustmentLog(
        adjustment_id=adj_id,
        action="reversed",
        performed_by=current_user.username if current_user else None,
    )
    db.add(log)
    db.commit()

    return {"detail": "Adjustment reversed", "status": "reversed"}


@router.delete("/{adj_id}")
def delete_adjustment(
    adj_id: int,
    db: Session = Depends(get_db),
    current_user=Depends(get_current_user),
):
    """Delete a draft adjustment entry."""
    entry = db.query(AdjustmentEntry).filter(AdjustmentEntry.id == adj_id).first()
    if not entry:
        raise HTTPException(404, "Adjustment not found")
    if entry.status != "draft":
        raise HTTPException(400, "Only draft adjustments can be deleted")
    db.delete(entry)
    db.commit()
    return {"detail": "Deleted"}


@router.get("/{adj_id}/logs")
def get_adjustment_logs(
    adj_id: int,
    db: Session = Depends(get_db),
    current_user=Depends(get_current_user),
):
    """Get audit logs for an adjustment."""
    logs = (
        db.query(AdjustmentLog)
        .filter(AdjustmentLog.adjustment_id == adj_id)
        .order_by(AdjustmentLog.created_at.desc())
        .all()
    )
    return [
        {
            "id": l.id,
            "action": l.action,
            "performed_by": l.performed_by,
            "notes": l.notes,
            "created_at": str(l.created_at) if l.created_at else None,
        }
        for l in logs
    ]


@router.get("/impact/summary")
def adjustment_impact(
    company_id: int = Query(...),
    financial_basis: str = Query(DEFAULT_FINANCIAL_BASIS),
    period_id: Optional[int] = None,
    db: Session = Depends(get_db),
    current_user=Depends(get_current_user),
):
    """Show original vs adjusted numbers per ledger."""
    try:
        basis_key = normalize_financial_basis(financial_basis)
    except ValueError as exc:
        raise HTTPException(400, str(exc))
    q = (
        db.query(
            AdjustmentLine.ledger_name,
            func.sum(
                func.case(
                    (AdjustmentLine.is_debit == True, AdjustmentLine.amount),
                    else_=0,
                )
            ).label("adj_debit"),
            func.sum(
                func.case(
                    (AdjustmentLine.is_debit == False, AdjustmentLine.amount),
                    else_=0,
                )
            ).label("adj_credit"),
        )
        .join(AdjustmentEntry, AdjustmentLine.adjustment_id == AdjustmentEntry.id)
        .filter(
            AdjustmentEntry.company_id == company_id,
            AdjustmentEntry.financial_basis == basis_key,
            AdjustmentEntry.status == "posted",
        )
    )
    if period_id:
        q = q.filter(AdjustmentEntry.period_id == period_id)

    results = q.group_by(AdjustmentLine.ledger_name).all()

    return [
        {
            "ledger_name": name,
            "adjustment_debit": float(dr or 0),
            "adjustment_credit": float(cr or 0),
            "net_adjustment": float(dr or 0) - float(cr or 0),
        }
        for name, dr, cr in results
    ]


