"""
Lower / No Deduction Certificate Management Module
Unified module for managing Lower Deduction and No Deduction certificates
"""

from datetime import datetime
from typing import Any, Literal
from fastapi import APIRouter, Depends, File, HTTPException, UploadFile
from fastapi.responses import StreamingResponse
from pydantic import BaseModel, Field
from sqlalchemy import Integer, String, DateTime, JSON, Text
from sqlalchemy.orm import Mapped, Session, mapped_column
from openpyxl import Workbook, load_workbook
from io import BytesIO
import re

from app.core.database import Base, get_db
from app.core.security import LocalAuthUser, get_current_user

router = APIRouter(prefix="/api/compliance/tds/lower-no-deduction", tags=["TDS - Lower/No Deduction"])

PAN_REGEX = re.compile(r"^[A-Z]{5}[0-9]{4}[A-Z]$")
FY_REGEX = re.compile(r"^\d{4}-\d{2}$")


class LowerNoDeductionCertificate(Base):
    """Unified table for Lower and No Deduction certificates"""
    __tablename__ = "compliance_tds_lower_no_deduction"

    id: Mapped[int] = mapped_column(Integer, primary_key=True, index=True)
    entity_id: Mapped[int] = mapped_column(Integer, index=True, nullable=False)
    deductee_id: Mapped[int | None] = mapped_column(Integer, index=True)
    deductee_name: Mapped[str] = mapped_column(String(180), nullable=False)
    pan: Mapped[str] = mapped_column(String(16), index=True, nullable=False)
    financial_year: Mapped[str] = mapped_column(String(16), index=True, nullable=False)
    certificate_number: Mapped[str] = mapped_column(String(128), index=True, nullable=False)
    certificate_type: Mapped[str] = mapped_column(String(32), nullable=False, default="lower")  # lower or no_deduction
    validation_status: Mapped[str] = mapped_column(String(32), nullable=False, default="pending")  # pending, valid, invalid
    validity_status: Mapped[str] = mapped_column(String(32), nullable=False, default="unknown")  # active, expired, unknown
    remarks: Mapped[str | None] = mapped_column(Text)
    metadata: Mapped[dict[str, Any]] = mapped_column(JSON, default=dict, nullable=False)
    created_by: Mapped[str] = mapped_column(String(120), default="system", nullable=False)
    updated_by: Mapped[str] = mapped_column(String(120), default="system", nullable=False)
    created_at: Mapped[datetime] = mapped_column(DateTime, default=datetime.utcnow, nullable=False)
    updated_at: Mapped[datetime] = mapped_column(DateTime, default=datetime.utcnow, onupdate=datetime.utcnow, nullable=False)


class CertificateInput(BaseModel):
    deductee_name: str = Field(min_length=1, max_length=180)
    pan: str = Field(min_length=10, max_length=10)
    financial_year: str = Field(min_length=7, max_length=7)
    certificate_number: str = Field(min_length=1, max_length=128)
    certificate_type: Literal["lower", "no_deduction"] = "lower"
    validation_status: Literal["pending", "valid", "invalid"] = "pending"
    remarks: str | None = None


class CertificateSaveRequest(BaseModel):
    entity_id: int
    certificates: list[CertificateInput] = Field(default_factory=list)


class CertificateValidateRequest(BaseModel):
    entity_id: int
    certificates: list[dict[str, Any]] = Field(default_factory=list)


def _normalize_pan(value: Any) -> str:
    return str(value or "").strip().upper()


def _is_valid_pan(value: str) -> bool:
    return bool(PAN_REGEX.match(value))


def _is_valid_fy(value: str) -> bool:
    return bool(FY_REGEX.match(value))


def _user_actor(user: LocalAuthUser) -> str:
    return str(
        getattr(user, "email", None)
        or getattr(user, "username", None)
        or getattr(user, "user_id", None)
        or "system"
    )


def _derive_validity_status(financial_year: str) -> str:
    """Derive validity status based on financial year"""
    try:
        current_year = datetime.now().year
        fy_start = int(financial_year.split("-")[0])
        fy_end = fy_start + 1
        
        if current_year >= fy_start and current_year <= fy_end:
            return "active"
        elif current_year > fy_end:
            return "expired"
        else:
            return "unknown"
    except Exception:
        return "unknown"


def _validate_certificate_input(data: dict[str, Any], deductee_master: dict[str, Any]) -> tuple[bool, list[str]]:
    """Validate certificate input data"""
    errors = []
    
    # Validate deductee name
    name = str(data.get("deductee_name") or "").strip()
    if not name:
        errors.append("Deductee name is required")
    
    # Validate PAN
    pan = _normalize_pan(data.get("pan"))
    if not pan:
        errors.append("PAN is required")
    elif not _is_valid_pan(pan):
        errors.append("Invalid PAN format")
    elif pan not in deductee_master:
        errors.append("Deductee not found in master")
    
    # Validate Financial Year
    fy = str(data.get("financial_year") or "").strip()
    if not fy:
        errors.append("Financial year is required")
    elif not _is_valid_fy(fy):
        errors.append("Invalid financial year format (expected: YYYY-YY)")
    
    # Validate Certificate Number
    cert_no = str(data.get("certificate_number") or "").strip()
    if not cert_no:
        errors.append("Certificate number is required")
    
    return len(errors) == 0, errors


@router.get("/list")
def list_certificates(
    entity_id: int,
    company_id: int,
    financial_year: str | None = None,
    validation_status: str | None = None,
    certificate_type: str | None = None,
    db: Session = Depends(get_db),
    _: LocalAuthUser = Depends(get_current_user),
) -> dict[str, Any]:
    """List all certificates for an entity with optional filters"""
    query = db.query(LowerNoDeductionCertificate).filter(
        LowerNoDeductionCertificate.entity_id == entity_id
    )
    
    if financial_year:
        query = query.filter(LowerNoDeductionCertificate.financial_year == financial_year)
    if validation_status:
        query = query.filter(LowerNoDeductionCertificate.validation_status == validation_status)
    if certificate_type:
        query = query.filter(LowerNoDeductionCertificate.certificate_type == certificate_type)
    
    rows = query.order_by(LowerNoDeductionCertificate.updated_at.desc()).all()
    
    return {
        "entity_id": entity_id,
        "count": len(rows),
        "rows": [
            {
                "id": row.id,
                "deductee_name": row.deductee_name,
                "pan": row.pan,
                "financial_year": row.financial_year,
                "certificate_number": row.certificate_number,
                "certificate_type": row.certificate_type,
                "validation_status": row.validation_status,
                "validity_status": row.validity_status,
                "remarks": row.remarks,
                "created_at": row.created_at.isoformat() if row.created_at else None,
                "updated_at": row.updated_at.isoformat() if row.updated_at else None,
            }
            for row in rows
        ],
    }


@router.post("/save")
def save_certificates(
    req: CertificateSaveRequest,
    company_id: int,
    db: Session = Depends(get_db),
    user: LocalAuthUser = Depends(get_current_user),
) -> dict[str, Any]:
    """Save certificates (create or update)"""
    actor = _user_actor(user)
    
    # Load deductee master for validation
    from .tds_module import _list_records
    deductee_rows = _list_records(db, req.entity_id, "deductee_master")
    deductee_master = {
        _normalize_pan((row.payload or {}).get("pan")): {
            "id": row.id,
            "name": (row.payload or {}).get("name") or (row.payload or {}).get("deductee_name"),
        }
        for row in deductee_rows
    }
    
    created = 0
    updated = 0
    errors = []
    
    for cert_data in req.certificates:
        try:
            pan = _normalize_pan(cert_data.pan)
            
            # Validate
            is_valid, validation_errors = _validate_certificate_input(
                cert_data.model_dump(),
                deductee_master
            )
            
            if not is_valid:
                errors.append({
                    "pan": pan,
                    "certificate_number": cert_data.certificate_number,
                    "errors": validation_errors
                })
                continue
            
            # Check for duplicate
            existing = db.query(LowerNoDeductionCertificate).filter(
                LowerNoDeductionCertificate.entity_id == req.entity_id,
                LowerNoDeductionCertificate.pan == pan,
                LowerNoDeductionCertificate.financial_year == cert_data.financial_year,
                LowerNoDeductionCertificate.certificate_number == cert_data.certificate_number,
            ).first()
            
            deductee_info = deductee_master.get(pan, {})
            validity_status = _derive_validity_status(cert_data.financial_year)
            
            if existing:
                # Update
                existing.deductee_name = cert_data.deductee_name
                existing.certificate_type = cert_data.certificate_type
                existing.validation_status = cert_data.validation_status
                existing.validity_status = validity_status
                existing.remarks = cert_data.remarks
                existing.updated_by = actor
                existing.updated_at = datetime.utcnow()
                updated += 1
            else:
                # Create
                new_cert = LowerNoDeductionCertificate(
                    entity_id=req.entity_id,
                    deductee_id=deductee_info.get("id"),
                    deductee_name=cert_data.deductee_name,
                    pan=pan,
                    financial_year=cert_data.financial_year,
                    certificate_number=cert_data.certificate_number,
                    certificate_type=cert_data.certificate_type,
                    validation_status=cert_data.validation_status,
                    validity_status=validity_status,
                    remarks=cert_data.remarks,
                    created_by=actor,
                    updated_by=actor,
                )
                db.add(new_cert)
                created += 1
        
        except Exception as e:
            errors.append({
                "pan": cert_data.pan,
                "certificate_number": cert_data.certificate_number,
                "errors": [str(e)]
            })
    
    if errors:
        db.rollback()
        return {
            "success": False,
            "created": 0,
            "updated": 0,
            "errors": errors
        }
    
    db.commit()
    return {
        "success": True,
        "created": created,
        "updated": updated,
        "errors": []
    }


@router.post("/validate")
def validate_certificates(
    req: CertificateValidateRequest,
    company_id: int,
    db: Session = Depends(get_db),
    _: LocalAuthUser = Depends(get_current_user),
) -> dict[str, Any]:
    """Validate certificates before saving"""
    # Load deductee master
    from .tds_module import _list_records
    deductee_rows = _list_records(db, req.entity_id, "deductee_master")
    deductee_master = {
        _normalize_pan((row.payload or {}).get("pan")): {
            "id": row.id,
            "name": (row.payload or {}).get("name") or (row.payload or {}).get("deductee_name"),
        }
        for row in deductee_rows
    }
    
    valid_rows = []
    invalid_rows = []
    
    for idx, cert_data in enumerate(req.certificates, start=1):
        is_valid, validation_errors = _validate_certificate_input(cert_data, deductee_master)
        
        if is_valid:
            valid_rows.append({
                "row_number": idx,
                "status": "valid",
                **cert_data
            })
        else:
            invalid_rows.append({
                "row_number": idx,
                "status": "invalid",
                "errors": validation_errors,
                **cert_data
            })
    
    return {
        "entity_id": req.entity_id,
        "total_rows": len(req.certificates),
        "valid_rows": len(valid_rows),
        "invalid_rows": len(invalid_rows),
        "valid": valid_rows,
        "invalid": invalid_rows,
    }


@router.get("/export-template")
def export_template(
    entity_id: int,
    company_id: int,
    db: Session = Depends(get_db),
    _: LocalAuthUser = Depends(get_current_user),
) -> StreamingResponse:
    """Export Excel template with deductee master data prefilled"""
    # Load deductee master
    from .tds_module import _list_records
    deductee_rows = _list_records(db, entity_id, "deductee_master")
    
    wb = Workbook()
    ws = wb.active
    ws.title = "Lower No Deduction"
    
    # Headers
    headers = ["Deductee Name", "PAN", "Financial Year", "Certificate Number"]
    ws.append(headers)
    
    # Prefill deductee data (name and PAN only, FY and Cert No are empty)
    for row in deductee_rows:
        payload = row.payload or {}
        name = payload.get("name") or payload.get("deductee_name") or ""
        pan = _normalize_pan(payload.get("pan"))
        
        if name and pan:
            ws.append([name, pan, "", ""])  # FY and Cert No are empty
    
    # Style headers
    for cell in ws[1]:
        cell.font = cell.font.copy(bold=True)
    
    stream = BytesIO()
    wb.save(stream)
    stream.seek(0)
    
    return StreamingResponse(
        stream,
        media_type="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
        headers={"Content-Disposition": "attachment; filename=lower_no_deduction_template.xlsx"}
    )


@router.post("/upload")
async def upload_certificates(
    entity_id: int,
    company_id: int,
    file: UploadFile = File(...),
    db: Session = Depends(get_db),
    _: LocalAuthUser = Depends(get_current_user),
) -> dict[str, Any]:
    """Upload and validate Excel file"""
    raw = await file.read()
    
    try:
        wb = load_workbook(filename=BytesIO(raw), read_only=True, data_only=True)
        ws = wb.active
        rows_data = list(ws.iter_rows(values_only=True))
        
        if not rows_data or len(rows_data) < 2:
            raise HTTPException(status_code=400, detail="File is empty or has no data rows")
        
        headers = [str(h or "").strip() for h in rows_data[0]]
        expected_headers = ["Deductee Name", "PAN", "Financial Year", "Certificate Number"]
        
        if headers != expected_headers:
            raise HTTPException(
                status_code=400,
                detail=f"Invalid file structure. Expected headers: {expected_headers}"
            )
        
        # Load deductee master
        from .tds_module import _list_records
        deductee_rows = _list_records(db, entity_id, "deductee_master")
        deductee_master = {
            _normalize_pan((row.payload or {}).get("pan")): {
                "id": row.id,
                "name": (row.payload or {}).get("name") or (row.payload or {}).get("deductee_name"),
            }
            for row in deductee_rows
        }
        
        valid_rows = []
        invalid_rows = []
        
        for idx, row in enumerate(rows_data[1:], start=2):
            if not any(row):  # Skip empty rows
                continue
            
            cert_data = {
                "deductee_name": str(row[0] or "").strip(),
                "pan": _normalize_pan(row[1]),
                "financial_year": str(row[2] or "").strip(),
                "certificate_number": str(row[3] or "").strip(),
            }
            
            is_valid, validation_errors = _validate_certificate_input(cert_data, deductee_master)
            
            if is_valid:
                valid_rows.append({
                    "row_number": idx,
                    "status": "valid",
                    **cert_data
                })
            else:
                invalid_rows.append({
                    "row_number": idx,
                    "status": "invalid",
                    "errors": validation_errors,
                    **cert_data
                })
        
        return {
            "entity_id": entity_id,
            "file_name": file.filename,
            "total_rows": len(valid_rows) + len(invalid_rows),
            "valid_rows": len(valid_rows),
            "invalid_rows": len(invalid_rows),
            "preview_rows": valid_rows + invalid_rows,
            "valid": valid_rows,
            "invalid": invalid_rows,
        }
    
    except Exception as e:
        raise HTTPException(status_code=400, detail=f"File processing error: {str(e)}")


@router.post("/bulk-validate")
def bulk_validate_certificates(
    entity_id: int,
    company_id: int,
    db: Session = Depends(get_db),
    user: LocalAuthUser = Depends(get_current_user),
) -> dict[str, Any]:
    """Bulk validate certificates - mark ready for TRACES validation"""
    actor = _user_actor(user)
    
    # Get all pending certificates with FY and Cert No
    certificates = db.query(LowerNoDeductionCertificate).filter(
        LowerNoDeductionCertificate.entity_id == entity_id,
        LowerNoDeductionCertificate.validation_status == "pending",
        LowerNoDeductionCertificate.financial_year != "",
        LowerNoDeductionCertificate.certificate_number != "",
    ).all()
    
    processed = 0
    for cert in certificates:
        cert.validation_status = "processing"
        cert.remarks = "Ready for TRACES validation"
        cert.updated_by = actor
        cert.updated_at = datetime.utcnow()
        processed += 1
    
    db.commit()
    
    return {
        "success": True,
        "processed": processed,
        "message": f"Marked {processed} certificates for validation",
        "traces_url": "https://traces.tdscpc.gov.in/auth/login/loginScreen"
    }


@router.delete("/delete/{certificate_id}")
def delete_certificate(
    certificate_id: int,
    entity_id: int,
    company_id: int,
    db: Session = Depends(get_db),
    _: LocalAuthUser = Depends(get_current_user),
) -> dict[str, Any]:
    """Delete a certificate"""
    cert = db.query(LowerNoDeductionCertificate).filter(
        LowerNoDeductionCertificate.id == certificate_id,
        LowerNoDeductionCertificate.entity_id == entity_id,
    ).first()
    
    if not cert:
        raise HTTPException(status_code=404, detail="Certificate not found")
    
    db.delete(cert)
    db.commit()
    
    return {"success": True, "message": "Certificate deleted successfully"}
