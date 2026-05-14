from __future__ import annotations

import csv
from io import BytesIO, StringIO
from typing import Any

from openpyxl import Workbook, load_workbook

from .constants import ENTITY_DEFINITIONS


def build_template_workbook(entity_name: str, sample: bool = False) -> bytes:
    definition = ENTITY_DEFINITIONS[entity_name]
    wb = Workbook()
    ws = wb.active
    ws.title = definition.entity
    ws.append(definition.fields)

    if sample:
        sample_row: dict[str, Any] = definition.default_row()
        for field in definition.fields:
            if field in definition.required:
                if field.endswith("_date") or field.startswith("date_"):
                    sample_row[field] = "2025-04-01"
                elif "amount" in field or "rate" in field or "salary" in field or "deduction" in field:
                    sample_row[field] = 1000
                else:
                    sample_row[field] = f"sample_{field}"
            elif field == "pan":
                sample_row[field] = "ABCDE1234F"
            elif field == "tan":
                sample_row[field] = "ABCD12345E"
            elif field == "quarter":
                sample_row[field] = "Q1"
        ws.append([sample_row.get(field, "") for field in definition.fields])

    bio = BytesIO()
    wb.save(bio)
    return bio.getvalue()


def parse_excel_rows(file_bytes: bytes) -> list[dict[str, Any]]:
    wb = load_workbook(filename=BytesIO(file_bytes), data_only=True)
    ws = wb.active
    rows = list(ws.iter_rows(values_only=True))
    if not rows:
        return []
    headers = [str(cell or "").strip() for cell in rows[0]]
    parsed: list[dict[str, Any]] = []
    for row_idx, row in enumerate(rows[1:], start=2):
        if all(cell is None or str(cell).strip() == "" for cell in row):
            continue
        record = {headers[i]: row[i] if i < len(row) else "" for i in range(len(headers))}
        record["__row_number"] = row_idx
        parsed.append(record)
    return parsed


def export_rows_xlsx(fields: list[str], rows: list[dict[str, Any]]) -> bytes:
    wb = Workbook()
    ws = wb.active
    ws.title = "Data"
    ws.append(fields)
    for row in rows:
        ws.append([row.get(field, "") for field in fields])
    bio = BytesIO()
    wb.save(bio)
    return bio.getvalue()


def export_rows_csv(fields: list[str], rows: list[dict[str, Any]]) -> bytes:
    sio = StringIO()
    writer = csv.DictWriter(sio, fieldnames=fields, extrasaction="ignore")
    writer.writeheader()
    for row in rows:
        writer.writerow({field: row.get(field, "") for field in fields})
    return sio.getvalue().encode("utf-8")


def _escape_pdf_text(value: str) -> str:
    return value.replace("\\", "\\\\").replace("(", "\\(").replace(")", "\\)")


def build_simple_pdf(title: str, lines: list[str]) -> bytes:
    page_lines = [title, ""] + lines
    content_lines = ["BT", "/F1 10 Tf", "50 780 Td", "14 TL"]
    for idx, line in enumerate(page_lines):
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
