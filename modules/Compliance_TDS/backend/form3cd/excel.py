from __future__ import annotations

from io import BytesIO
from typing import Any

from openpyxl import Workbook
from openpyxl.styles import Alignment, Border, Font, PatternFill, Side
from openpyxl.utils import get_column_letter


TITLE_FONT = Font(name="Calibri", size=13, bold=True, color="1E3A8A")
SECTION_FONT = Font(name="Calibri", size=11, bold=True, color="1E3A8A")
HEADER_FONT = Font(name="Calibri", size=10, bold=True, color="1E3A8A")
CELL_FONT = Font(name="Calibri", size=10, color="1F2937")
THIN_BORDER = Border(
    left=Side(style="thin", color="D1D5DB"),
    right=Side(style="thin", color="D1D5DB"),
    top=Side(style="thin", color="D1D5DB"),
    bottom=Side(style="thin", color="D1D5DB"),
)
HEADER_FILL = PatternFill("solid", fgColor="E8EEF9")
EXCEPTION_FILL = PatternFill("solid", fgColor="FDECEC")
RECONCILED_FILL = PatternFill("solid", fgColor="EAF8ED")


def _set_col_widths(ws: Any, widths: list[float]) -> None:
    for index, width in enumerate(widths, start=1):
        ws.column_dimensions[get_column_letter(index)].width = width


def _base_cell_style(cell: Any) -> None:
    cell.font = CELL_FONT
    cell.alignment = Alignment(vertical="center", horizontal="left", wrap_text=True)
    cell.border = THIN_BORDER


def _header_cell_style(cell: Any) -> None:
    cell.font = HEADER_FONT
    cell.alignment = Alignment(vertical="center", horizontal="center", wrap_text=True)
    cell.fill = HEADER_FILL
    cell.border = THIN_BORDER


def _title_row(ws: Any, row: int, text: str, col_count: int) -> None:
    ws.merge_cells(start_row=row, start_column=1, end_row=row, end_column=col_count)
    cell = ws.cell(row=row, column=1, value=text)
    cell.font = TITLE_FONT
    cell.alignment = Alignment(vertical="center", horizontal="left")


def _section_row(ws: Any, row: int, text: str, col_count: int) -> None:
    ws.merge_cells(start_row=row, start_column=1, end_row=row, end_column=col_count)
    cell = ws.cell(row=row, column=1, value=text)
    cell.font = SECTION_FONT
    cell.alignment = Alignment(vertical="center", horizontal="left")
    cell.fill = PatternFill("solid", fgColor="F1F5F9")
    for col in range(1, col_count + 1):
        ws.cell(row=row, column=col).border = THIN_BORDER


def _write_headers(ws: Any, row: int, headers: list[str]) -> None:
    for idx, label in enumerate(headers, start=1):
        cell = ws.cell(row=row, column=idx, value=label)
        _header_cell_style(cell)


def _write_row(ws: Any, row: int, values: list[Any], tone: str = "normal") -> None:
    for idx, value in enumerate(values, start=1):
        cell = ws.cell(row=row, column=idx, value=value)
        _base_cell_style(cell)
        if tone == "exception":
            cell.fill = EXCEPTION_FILL
        elif tone == "reconciled":
            cell.fill = RECONCILED_FILL


def _to_yes_no(value: Any) -> str:
    return "Yes" if bool(value) else "No"


def _safe_num(value: Any) -> float:
    try:
        return round(float(value or 0), 2)
    except (TypeError, ValueError):
        return 0.0


def _sheet_clause34(ws: Any, data: dict[str, Any], financial_year: str, assessment_year: str) -> None:
    ws.title = "Clause 34"
    _set_col_widths(ws, [34, 14, 12, 20, 16, 14, 16, 12, 16, 12, 16])
    _title_row(ws, 1, f"Clause 34 - TDS/TCS Reporting | FY: {financial_year} | AY: {assessment_year}", 11)

    _section_row(ws, 3, "A. TDS Summary", 11)
    ws.merge_cells("G4:H4")
    ws.merge_cells("I4:J4")
    headers_top = [
        "Deductor / Branch / Division",
        "TAN",
        "TDS Section",
        "Nature of Payment",
        "Total Payments of Specified Nature",
        "Sum Liable to TDS",
        "TDS at Specified Rate",
        "",
        "TDS at Lower Rate",
        "",
        "TDS Deducted but Not Deposited",
    ]
    headers_bottom = ["", "", "", "", "", "", "Sum Liable", "TDS", "Sum Liable", "TDS", ""]
    _write_headers(ws, 4, headers_top)
    _write_headers(ws, 5, headers_bottom)

    row_cursor = 6
    for row in data.get("tds_summary_rows") or []:
        _write_row(
            ws,
            row_cursor,
            [
                row.get("deductor_branch_division", ""),
                row.get("tan", ""),
                row.get("tds_section", ""),
                row.get("nature_of_payment", ""),
                _safe_num(row.get("total_payments_specified_nature")),
                _safe_num(row.get("sum_liable_to_tds")),
                _safe_num(row.get("specified_rate_sum_liable")),
                _safe_num(row.get("specified_rate_tds")),
                _safe_num(row.get("lower_rate_sum_liable")),
                _safe_num(row.get("lower_rate_tds")),
                _safe_num(row.get("tds_deducted_not_deposited")),
            ],
        )
        row_cursor += 1

    totals = data.get("totals") or {}
    _write_row(
        ws,
        row_cursor,
        [
            "TOTAL",
            "",
            "",
            "",
            _safe_num((totals.get("tds_summary") or {}).get("total_payments_specified_nature")),
            _safe_num((totals.get("tds_summary") or {}).get("sum_liable_to_tds")),
            _safe_num((totals.get("tds_summary") or {}).get("specified_rate_sum_liable")),
            _safe_num((totals.get("tds_summary") or {}).get("specified_rate_tds")),
            _safe_num((totals.get("tds_summary") or {}).get("lower_rate_sum_liable")),
            _safe_num((totals.get("tds_summary") or {}).get("lower_rate_tds")),
            _safe_num((totals.get("tds_summary") or {}).get("tds_deducted_not_deposited")),
        ],
        tone="reconciled",
    )
    ws.cell(row=row_cursor, column=1).font = SECTION_FONT
    row_cursor += 2

    _section_row(ws, row_cursor, "B. Whether TCS is Applicable?", 11)
    _write_row(ws, row_cursor + 1, ["TCS Applicable", _to_yes_no(data.get("tcs_applicable")), "", "", "", "", "", "", "", "", ""])
    row_cursor += 3

    _section_row(ws, row_cursor, "C. TDS/TCS Return Details", 11)
    _write_headers(
        ws,
        row_cursor + 1,
        [
            "Deductor/Branch/Division/Collector",
            "TAN",
            "Form No.",
            "Quarter",
            "Due Date",
            "Date of Filing",
            "If Return is Inaccurate, Details",
            "Return Accurate?",
            "",
            "",
            "",
        ],
    )
    row_cursor += 2

    for row in data.get("return_detail_rows") or []:
        tone = "exception" if not bool(row.get("return_accurate")) else "normal"
        _write_row(
            ws,
            row_cursor,
            [
                row.get("deductor_branch_division_collector", ""),
                row.get("tan", ""),
                row.get("form_no", ""),
                row.get("quarter", ""),
                row.get("due_date", ""),
                row.get("date_of_filing", ""),
                row.get("inaccurate_details", ""),
                _to_yes_no(row.get("return_accurate")),
                "",
                "",
                "",
            ],
            tone=tone,
        )
        row_cursor += 1

    row_cursor += 1
    _section_row(ws, row_cursor, "D. Whether There is Interest Liability u/s 201(1A)?", 11)
    _write_row(ws, row_cursor + 1, ["Interest Liability u/s 201(1A)", _to_yes_no(data.get("interest_liability")), "", "", "", "", "", "", "", "", ""])
    ws.freeze_panes = "A6"


def _sheet_clause21b(ws: Any, data: dict[str, Any], financial_year: str, assessment_year: str) -> None:
    ws.title = "Clause 21b"
    _set_col_widths(ws, [28, 14, 14, 12, 14, 10, 18, 22, 14, 14, 12, 16])
    _title_row(ws, 1, f"Clause 21(b) - Disallowance u/s 40(a) | FY: {financial_year} | AY: {assessment_year}", 12)

    headers = [
        "Deductee Name",
        "Date of Payment",
        "Expense Amount",
        "TDS Done, If Any",
        "TDS Deposited, If Any",
        "TDS Section",
        "Nature of Payment",
        "Address",
        "City",
        "State",
        "PIN / ZIP Code",
        "PAN / Aadhaar",
    ]
    row_cursor = 3
    subsection_map = data.get("subsections") or {}
    ordered_sections = [
        ("40(a)(ia)", "40(a)(ia) - Resident in India"),
        ("40(a)(ib)", "40(a)(ib) - Equalisation Levy"),
        ("40(a)(i)", "40(a)(i) - Payment to Non-Resident"),
        ("40(a)(iii)", "40(a)(iii) - Salary paid outside India or to Non-Resident"),
    ]
    for key, label in ordered_sections:
        _section_row(ws, row_cursor, label, 12)
        _write_headers(ws, row_cursor + 1, headers)
        row_cursor += 2
        section_rows = subsection_map.get(key) or []
        for row in section_rows:
            tone = "exception" if str(row.get("exception_type") or "").strip() else "normal"
            _write_row(
                ws,
                row_cursor,
                [
                    row.get("deductee_name", ""),
                    row.get("date_of_payment", ""),
                    _safe_num(row.get("expense_amount")),
                    _safe_num(row.get("tds_done_if_any")),
                    _safe_num(row.get("tds_deposited_if_any")),
                    row.get("tds_section", ""),
                    row.get("nature_of_payment", ""),
                    row.get("address", ""),
                    row.get("city", ""),
                    row.get("state", ""),
                    row.get("pin_zip_code", ""),
                    row.get("pan_aadhaar", ""),
                ],
                tone=tone,
            )
            row_cursor += 1
        subtotal = ((data.get("totals") or {}).get(key) or {}).get("expense_amount", 0)
        _write_row(ws, row_cursor, [f"Subtotal ({key})", "", _safe_num(subtotal), "", "", "", "", "", "", "", "", ""], tone="reconciled")
        ws.cell(row=row_cursor, column=1).font = SECTION_FONT
        row_cursor += 2
    ws.freeze_panes = "A5"


def _sheet_clause26(ws: Any, data: dict[str, Any], financial_year: str, assessment_year: str) -> None:
    ws.title = "Clause 26"
    _set_col_widths(ws, [24, 14, 14, 16, 14, 14, 12, 12, 16])
    _title_row(ws, 1, f"Clause 26 - Section 43B Reporting | FY: {financial_year} | AY: {assessment_year}", 9)
    _write_headers(
        ws,
        3,
        [
            "Nature of Liability",
            "Opening Balance",
            "Incurred During Year",
            "Paid On/Before Due Date",
            "Paid After Due Date",
            "Unpaid as on Year End",
            "Allowable",
            "Disallowable",
            "Relevant Section",
        ],
    )
    row_cursor = 4
    for row in data.get("rows") or []:
        _write_row(
            ws,
            row_cursor,
            [
                row.get("nature_of_liability", ""),
                _safe_num(row.get("opening_balance")),
                _safe_num(row.get("incurred_during_year")),
                _safe_num(row.get("paid_on_or_before_due_date")),
                _safe_num(row.get("paid_after_due_date")),
                _safe_num(row.get("unpaid_as_on_year_end")),
                _safe_num(row.get("allowable")),
                _safe_num(row.get("disallowable")),
                row.get("relevant_section", ""),
            ],
            tone="exception" if _safe_num(row.get("disallowable")) > 0 else "normal",
        )
        row_cursor += 1

    totals = data.get("totals") or {}
    _write_row(
        ws,
        row_cursor,
        [
            "TOTAL",
            _safe_num(totals.get("opening_balance")),
            _safe_num(totals.get("incurred_during_year")),
            _safe_num(totals.get("paid_on_or_before_due_date")),
            _safe_num(totals.get("paid_after_due_date")),
            _safe_num(totals.get("unpaid_as_on_year_end")),
            _safe_num(totals.get("allowable")),
            _safe_num(totals.get("disallowable")),
            "",
        ],
        tone="reconciled",
    )
    ws.cell(row=row_cursor, column=1).font = SECTION_FONT
    ws.freeze_panes = "A4"


def build_form3cd_workbook(payload: dict[str, Any], financial_year: str, assessment_year: str) -> bytes:
    wb = Workbook()
    ws34 = wb.active
    _sheet_clause34(ws34, payload.get("clause34") or {}, financial_year, assessment_year)
    _sheet_clause21b(wb.create_sheet("Clause 21b"), payload.get("clause21b") or {}, financial_year, assessment_year)
    _sheet_clause26(wb.create_sheet("Clause 26"), payload.get("clause26") or {}, financial_year, assessment_year)
    stream = BytesIO()
    wb.save(stream)
    return stream.getvalue()


def _escape_pdf_text(value: str) -> str:
    return value.replace("\\", "\\\\").replace("(", "\\(").replace(")", "\\)")


def build_form3cd_pdf(payload: dict[str, Any], financial_year: str, assessment_year: str) -> bytes:
    clause21_subsections = ((payload.get("clause21b") or {}).get("subsections") or {})
    lines = [
        f"Form 3CD Reporting | FY: {financial_year} | AY: {assessment_year}",
        "",
        "Clause 34:",
        f"  TDS Summary rows: {len((payload.get('clause34') or {}).get('tds_summary_rows') or [])}",
        f"  Return detail rows: {len((payload.get('clause34') or {}).get('return_detail_rows') or [])}",
        f"  TCS applicable: {_to_yes_no((payload.get('clause34') or {}).get('tcs_applicable'))}",
        f"  Interest liability u/s 201(1A): {_to_yes_no((payload.get('clause34') or {}).get('interest_liability'))}",
        "",
        "Clause 21(b):",
        f"  40(a)(ia) rows: {len(clause21_subsections.get('40(a)(ia)') or [])}",
        f"  40(a)(ib) rows: {len(clause21_subsections.get('40(a)(ib)') or [])}",
        f"  40(a)(i) rows: {len(clause21_subsections.get('40(a)(i)') or [])}",
        f"  40(a)(iii) rows: {len(clause21_subsections.get('40(a)(iii)') or [])}",
        "",
        "Clause 26:",
        f"  Liability rows: {len((payload.get('clause26') or {}).get('rows') or [])}",
        f"  Disallowable total: {_safe_num(((payload.get('clause26') or {}).get('totals') or {}).get('disallowable'))}",
    ]

    content_lines = ["BT", "/F1 10 Tf", "50 780 Td", "14 TL"]
    for idx, line in enumerate(lines):
        escaped = _escape_pdf_text(str(line))
        if idx == 0:
            content_lines.append(f"({escaped}) Tj")
        else:
            content_lines.append("T*")
            content_lines.append(f"({escaped}) Tj")
    content_lines.append("ET")
    content = "\n".join(content_lines).encode("latin-1", "replace")

    objs: list[bytes] = []
    objs.append(b"1 0 obj << /Type /Catalog /Pages 2 0 R >> endobj\n")
    objs.append(b"2 0 obj << /Type /Pages /Kids [3 0 R] /Count 1 >> endobj\n")
    objs.append(b"3 0 obj << /Type /Page /Parent 2 0 R /MediaBox [0 0 595 842] /Resources << /Font << /F1 4 0 R >> >> /Contents 5 0 R >> endobj\n")
    objs.append(b"4 0 obj << /Type /Font /Subtype /Type1 /BaseFont /Helvetica >> endobj\n")
    objs.append(b"5 0 obj << /Length " + str(len(content)).encode("ascii") + b" >> stream\n" + content + b"\nendstream endobj\n")

    output = bytearray(b"%PDF-1.4\n")
    offsets = [0]
    for obj in objs:
        offsets.append(len(output))
        output.extend(obj)

    xref_pos = len(output)
    output.extend(f"xref\n0 {len(objs)+1}\n".encode("ascii"))
    output.extend(b"0000000000 65535 f \n")
    for off in offsets[1:]:
        output.extend(f"{off:010d} 00000 n \n".encode("ascii"))
    output.extend(
        (
            f"trailer << /Size {len(objs)+1} /Root 1 0 R >>\n"
            f"startxref\n{xref_pos}\n%%EOF"
        ).encode("ascii")
    )
    return bytes(output)
