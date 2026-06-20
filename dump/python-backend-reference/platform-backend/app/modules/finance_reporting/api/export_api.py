"""Export & Presentation API â€” Excel, PDF, multi-format exports."""

import io
from datetime import date
from typing import Optional
from fastapi import APIRouter, Depends, Query, HTTPException
from fastapi.responses import StreamingResponse
from sqlalchemy.orm import Session

from app.core.database import get_db
from app.core.security import get_current_user

router = APIRouter(prefix="/api/export", tags=["Export"])


# â”€â”€ Display Format Helpers â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€

DISPLAY_FORMATS = {
    "full": {"divisor": 1, "suffix": "", "label": "Full Amount"},
    "thousands": {"divisor": 1_000, "suffix": "K", "label": "In Thousands"},
    "lakhs": {"divisor": 1_00_000, "suffix": "L", "label": "In Lakhs"},
    "millions": {"divisor": 1_000_000, "suffix": "M", "label": "In Millions"},
    "crores": {"divisor": 1_00_00_000, "suffix": "Cr", "label": "In Crores"},
}


def _format_amount(amount: float, display_format: str = "full", decimals: int = 2) -> str:
    """Format amount based on display format."""
    fmt = DISPLAY_FORMATS.get(display_format, DISPLAY_FORMATS["full"])
    value = amount / fmt["divisor"]
    formatted = f"{value:,.{decimals}f}"
    if fmt["suffix"]:
        formatted += f" {fmt['suffix']}"
    return formatted


@router.get("/formats")
def get_display_formats():
    """Get available display formats."""
    return DISPLAY_FORMATS


# â”€â”€ Excel Export â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€

@router.get("/trial-balance/excel")
def export_trial_balance_excel(
    company_id: int = Query(...),
    as_of_date: date = Query(...),
    period_start: date = Query(...),
    period_end: date = Query(...),
    display_format: str = Query("full"),
    decimals: int = Query(2),
    db: Session = Depends(get_db),
    current_user=Depends(get_current_user),
):
    """Export trial balance to Excel."""
    import openpyxl
    from openpyxl.styles import Font, Alignment, Border, Side, PatternFill
    from app.modules.finance_reporting.services.trial_balance_engine import generate_trial_balance

    tb = generate_trial_balance(db, company_id, as_of_date, period_start, period_end)
    fmt = DISPLAY_FORMATS.get(display_format, DISPLAY_FORMATS["full"])
    divisor = fmt["divisor"]

    wb = openpyxl.Workbook()
    ws = wb.active
    ws.title = "Trial Balance"

    # Header styles
    header_font = Font(bold=True, size=12)
    subheader_font = Font(bold=True, size=10)
    header_fill = PatternFill(start_color="4472C4", end_color="4472C4", fill_type="solid")
    header_font_white = Font(bold=True, size=10, color="FFFFFF")
    thin_border = Border(
        left=Side(style="thin"), right=Side(style="thin"),
        top=Side(style="thin"), bottom=Side(style="thin"),
    )

    # Title
    ws.merge_cells("A1:F1")
    ws["A1"] = f"Trial Balance as at {as_of_date}"
    ws["A1"].font = header_font
    ws["A1"].alignment = Alignment(horizontal="center")

    ws.merge_cells("A2:F2")
    ws["A2"] = f"Period: {period_start} to {period_end}"
    ws["A2"].alignment = Alignment(horizontal="center")

    if display_format != "full":
        ws.merge_cells("A3:F3")
        ws["A3"] = f"(Amounts in {fmt['label']})"
        ws["A3"].alignment = Alignment(horizontal="center")
        ws["A3"].font = Font(italic=True)

    # Column headers
    row = 5
    headers = ["Ledger Name", "Group", "Opening Balance", "Debit", "Credit", "Closing Balance"]
    for col, h in enumerate(headers, 1):
        cell = ws.cell(row=row, column=col, value=h)
        cell.font = header_font_white
        cell.fill = header_fill
        cell.border = thin_border
        cell.alignment = Alignment(horizontal="center")

    # Data rows
    for item in tb.get("ledgers", []):
        row += 1
        ws.cell(row=row, column=1, value=item["ledger_name"]).border = thin_border
        ws.cell(row=row, column=2, value=item.get("group", "")).border = thin_border
        for col_idx, key in enumerate(["opening_balance", "total_debit", "total_credit", "closing_balance"], 3):
            cell = ws.cell(row=row, column=col_idx, value=round(item.get(key, 0) / divisor, decimals))
            cell.number_format = f'#,##0.{"0" * decimals}'
            cell.border = thin_border
            cell.alignment = Alignment(horizontal="right")

    # Totals row
    row += 1
    totals = tb.get("totals", {})
    ws.cell(row=row, column=1, value="TOTAL").font = Font(bold=True)
    ws.cell(row=row, column=1).border = thin_border
    ws.cell(row=row, column=2, value="").border = thin_border
    for col_idx, key in enumerate(["opening", "debit", "credit", "closing"], 3):
        cell = ws.cell(row=row, column=col_idx, value=round(totals.get(key, 0) / divisor, decimals))
        cell.number_format = f'#,##0.{"0" * decimals}'
        cell.font = Font(bold=True)
        cell.border = thin_border

    # Auto-width columns
    for col in ws.columns:
        max_len = max(len(str(cell.value or "")) for cell in col)
        ws.column_dimensions[col[0].column_letter].width = min(max_len + 3, 40)

    output = io.BytesIO()
    wb.save(output)
    output.seek(0)

    return StreamingResponse(
        output,
        media_type="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
        headers={"Content-Disposition": f"attachment; filename=trial_balance_{as_of_date}.xlsx"},
    )


@router.get("/financials/excel")
def export_financials_excel(
    period_id: int = Query(...),
    report_type: str = Query("balance_sheet"),  # balance_sheet / profit_loss / cash_flow
    standard: str = Query("schedule_iii"),  # schedule_iii / ind_as
    display_format: str = Query("lakhs"),
    decimals: int = Query(2),
    db: Session = Depends(get_db),
    current_user=Depends(get_current_user),
):
    """Export financial statements to Excel."""
    import openpyxl
    from openpyxl.styles import Font, Alignment, Border, Side, PatternFill

    from app.modules.finance_reporting.services.financial_engine import compute_financials, normalize_financial_standard
    try:
        standard_key = normalize_financial_standard(standard)
    except ValueError as e:
        raise HTTPException(400, str(e))

    data = compute_financials(db, period_id, standard=standard_key)

    if not data:
        raise HTTPException(400, "No financial data available")

    fmt = DISPLAY_FORMATS.get(display_format, DISPLAY_FORMATS["full"])
    divisor = fmt["divisor"]

    wb = openpyxl.Workbook()
    ws = wb.active

    report_titles = {
        "balance_sheet": "Balance Sheet",
        "profit_loss": "Statement of Profit and Loss",
        "cash_flow": "Cash Flow Statement",
    }
    ws.title = report_titles.get(report_type, "Financials")

    header_font = Font(bold=True, size=12)
    section_font = Font(bold=True, size=10)
    amount_align = Alignment(horizontal="right")
    thin_border = Border(
        left=Side(style="thin"), right=Side(style="thin"),
        top=Side(style="thin"), bottom=Side(style="thin"),
    )

    row = 1
    ws.merge_cells(f"A{row}:D{row}")
    ws[f"A{row}"] = ws.title
    ws[f"A{row}"].font = header_font
    ws[f"A{row}"].alignment = Alignment(horizontal="center")

    row += 1
    if display_format != "full":
        ws.merge_cells(f"A{row}:D{row}")
        ws[f"A{row}"] = f"(Amounts in {fmt['label']})"
        ws[f"A{row}"].alignment = Alignment(horizontal="center")
        ws[f"A{row}"].font = Font(italic=True)

    row += 2

    # Extract relevant section from data
    report_data = data.get(report_type, data.get("balance_sheet", {}))
    if isinstance(report_data, dict):
        for section_name, items in report_data.items():
            ws.cell(row=row, column=1, value=section_name).font = section_font
            row += 1
            if isinstance(items, list):
                for item in items:
                    if isinstance(item, dict):
                        ws.cell(row=row, column=1, value=item.get("label", item.get("name", "")))
                        amount = item.get("amount", item.get("value", 0))
                        cell = ws.cell(row=row, column=3, value=round(float(amount or 0) / divisor, decimals))
                        cell.number_format = f'#,##0.{"0" * decimals}'
                        cell.alignment = amount_align
                        row += 1
            row += 1

    # Auto-width
    for col in ws.columns:
        max_len = max(len(str(cell.value or "")) for cell in col)
        ws.column_dimensions[col[0].column_letter].width = min(max_len + 3, 50)

    output = io.BytesIO()
    wb.save(output)
    output.seek(0)

    return StreamingResponse(
        output,
        media_type="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
        headers={"Content-Disposition": f"attachment; filename={report_type}_{period_id}.xlsx"},
    )


@router.get("/schedules/excel")
def export_schedules_excel(
    company_id: int = Query(...),
    period_id: Optional[int] = None,
    schedule_type: Optional[str] = None,  # fixed_assets / depreciation / borrowings / etc.
    display_format: str = Query("lakhs"),
    decimals: int = Query(2),
    db: Session = Depends(get_db),
    current_user=Depends(get_current_user),
):
    """Export schedules/annexures to Excel."""
    import openpyxl
    from openpyxl.styles import Font, Alignment, PatternFill
    from app.modules.finance_reporting.services.schedule_engine import generate_all_schedules

    schedules = generate_all_schedules(db, company_id, period_id)
    fmt = DISPLAY_FORMATS.get(display_format, DISPLAY_FORMATS["full"])
    divisor = fmt["divisor"]

    wb = openpyxl.Workbook()
    # Remove default sheet
    wb.remove(wb.active)

    if schedule_type:
        schedules = {k: v for k, v in schedules.items() if k == schedule_type}

    for sched_name, sched_data in schedules.items():
        ws = wb.create_sheet(title=sched_name[:31])  # Excel sheet name limit
        columns = sched_data.get("columns", [])
        rows = sched_data.get("rows", [])

        # Header
        header_fill = PatternFill(start_color="4472C4", end_color="4472C4", fill_type="solid")
        header_font = Font(bold=True, color="FFFFFF")

        for col_idx, col_name in enumerate(columns, 1):
            cell = ws.cell(row=1, column=col_idx, value=col_name)
            cell.font = header_font
            cell.fill = header_fill

        for row_idx, row_data in enumerate(rows, 2):
            for col_idx, col_name in enumerate(columns, 1):
                val = row_data.get(col_name, "")
                if isinstance(val, (int, float)):
                    val = round(val / divisor, decimals)
                ws.cell(row=row_idx, column=col_idx, value=val)

        # Auto-width
        for col in ws.columns:
            max_len = max(len(str(cell.value or "")) for cell in col)
            ws.column_dimensions[col[0].column_letter].width = min(max_len + 3, 40)

    if not wb.sheetnames:
        wb.create_sheet("Empty")

    output = io.BytesIO()
    wb.save(output)
    output.seek(0)

    return StreamingResponse(
        output,
        media_type="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
        headers={"Content-Disposition": f"attachment; filename=schedules_{company_id}.xlsx"},
    )


@router.get("/validation/excel")
def export_validation_excel(
    company_id: int = Query(...),
    period_id: Optional[int] = None,
    db: Session = Depends(get_db),
    current_user=Depends(get_current_user),
):
    """Export validation exceptions to Excel."""
    import openpyxl
    from openpyxl.styles import Font, PatternFill
    from app.modules.finance_reporting.services.validation_engine import run_validations as _run_validations

    result = _run_validations(db, company_id, period_id)

    wb = openpyxl.Workbook()
    ws = wb.active
    ws.title = "Validation Report"

    severity_colors = {
        "critical": "FF0000",
        "warning": "FFB900",
        "info": "4472C4",
    }

    row = 1
    ws.cell(row=row, column=1, value="Validation Report").font = Font(bold=True, size=14)
    row += 2

    headers = ["Category", "Severity", "Description", "Details"]
    for col, h in enumerate(headers, 1):
        ws.cell(row=row, column=col, value=h).font = Font(bold=True)
    row += 1

    for category, exceptions in result.get("exceptions", {}).items():
        for exc in exceptions:
            ws.cell(row=row, column=1, value=category)
            severity = exc.get("severity", "info")
            sev_cell = ws.cell(row=row, column=2, value=severity)
            color = severity_colors.get(severity, "4472C4")
            sev_cell.fill = PatternFill(start_color=color, end_color=color, fill_type="solid")
            sev_cell.font = Font(color="FFFFFF", bold=True)
            ws.cell(row=row, column=3, value=exc.get("description", ""))
            ws.cell(row=row, column=4, value=str(exc.get("details", "")))
            row += 1

    for col in ws.columns:
        max_len = max(len(str(cell.value or "")) for cell in col)
        ws.column_dimensions[col[0].column_letter].width = min(max_len + 3, 60)

    output = io.BytesIO()
    wb.save(output)
    output.seek(0)

    return StreamingResponse(
        output,
        media_type="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
        headers={"Content-Disposition": f"attachment; filename=validation_{company_id}.xlsx"},
    )

