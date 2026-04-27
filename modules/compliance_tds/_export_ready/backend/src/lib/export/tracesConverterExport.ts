import ExcelJS from "exceljs";
import type { ParsedTdsResult } from "../parser/tracesTdsParser.js";

function autoWidthFromRows(rows: Record<string, unknown>[], key: string, header: string) {
  const maxCell = rows.reduce((max, row) => {
    const text = String(row[key] ?? "");
    return Math.max(max, text.length);
  }, header.length);
  return Math.min(Math.max(maxCell + 2, 12), 40);
}

function styleHeader(sheet: ExcelJS.Worksheet) {
  const header = sheet.getRow(1);
  header.height = 24;
  header.font = { bold: true, color: { argb: "FFFFFFFF" } };
  header.fill = { type: "pattern", pattern: "solid", fgColor: { argb: "FF123B6D" } };
  header.alignment = { horizontal: "center", vertical: "middle", wrapText: true };
  sheet.views = [{ state: "frozen", ySplit: 1 }];
}

function tableBorders(sheet: ExcelJS.Worksheet) {
  sheet.eachRow((row, rowNo) => {
    row.eachCell((cell) => {
      cell.border = {
        top: { style: "thin" },
        left: { style: "thin" },
        right: { style: "thin" },
        bottom: { style: "thin" }
      };
      if (rowNo > 1) cell.alignment = { vertical: "middle" };
    });
  });
  sheet.autoFilter = {
    from: "A1",
    to: `${sheet.getColumn(sheet.columnCount).letter}${sheet.rowCount}`
  };
}

export async function toTracesWorkbookBuffer(payload: ParsedTdsResult) {
  const workbook = new ExcelJS.Workbook();

  const deductorSheet = workbook.addWorksheet("Deductor");
  const deductorRows = payload.deductor
    ? [{
        recordNo: payload.deductor.recordNo,
        deductorName: payload.deductor.deductorName,
        address: payload.deductor.address,
        tan: payload.deductor.tan,
        pan: payload.deductor.pan,
        email: payload.deductor.email,
        mobile: payload.deductor.mobile,
        financialYear: payload.deductor.financialYear,
        assessmentYear: payload.deductor.assessmentYear,
        returnType: payload.deductor.returnType,
        quarter: payload.deductor.quarter
      }]
    : [];
  const deductorColumns = [
    { header: "Record No", key: "recordNo" },
    { header: "Deductor Name", key: "deductorName" },
    { header: "Address", key: "address" },
    { header: "TAN", key: "tan" },
    { header: "PAN", key: "pan" },
    { header: "Email", key: "email" },
    { header: "Mobile", key: "mobile" },
    { header: "Financial Year / Tax Year", key: "financialYear" },
    { header: "Assessment Year", key: "assessmentYear" },
    { header: "Return Type", key: "returnType" },
    { header: "Quarter", key: "quarter" }
  ];
  deductorSheet.columns = deductorColumns.map((column) => ({
    ...column,
    width: autoWidthFromRows(deductorRows as Record<string, unknown>[], column.key, column.header)
  }));
  deductorRows.forEach((row) => deductorSheet.addRow(row));
  styleHeader(deductorSheet);
  tableBorders(deductorSheet);

  const deducteeSheet = workbook.addWorksheet("Deductees");
  const deducteeRows = payload.deductees.map((row) => ({
    recordNo: row.recordNo,
    challanLink: row.challanLink,
    challanNo: row.challanNo,
    challanDate: row.challanDate,
    deducteeName: row.deducteeName,
    pan: row.pan,
    section: row.section,
    paymentDate: row.paymentDate,
    deductionDate: row.deductionDate,
    amountPaid: row.amountPaid,
    totalPaymentAmount: row.totalPaymentAmount,
    tdsAmount: row.tdsAmount,
    rate: row.rate
  }));
  const deducteeColumns = [
    { header: "Record No", key: "recordNo" },
    { header: "Challan Link", key: "challanLink" },
    { header: "Challan No", key: "challanNo" },
    { header: "Challan Date", key: "challanDate" },
    { header: "Deductee Name", key: "deducteeName" },
    { header: "PAN", key: "pan" },
    { header: "Section", key: "section" },
    { header: "Payment Date", key: "paymentDate" },
    { header: "Deduction Date", key: "deductionDate" },
    { header: "Amount Paid / Credited", key: "amountPaid" },
    { header: "Total Payment Amount", key: "totalPaymentAmount" },
    { header: "TDS Amount", key: "tdsAmount" },
    { header: "Rate", key: "rate" }
  ];
  deducteeSheet.columns = deducteeColumns.map((column) => ({
    ...column,
    width: autoWidthFromRows(deducteeRows as Record<string, unknown>[], column.key, column.header)
  }));
  deducteeRows.forEach((row) => deducteeSheet.addRow(row));
  styleHeader(deducteeSheet);
  tableBorders(deducteeSheet);

  const challanSheet = workbook.addWorksheet("Challans");
  const challanRows = payload.challans.map((row) => ({
    challanNo: row.challanNo,
    bsrCode: row.bsrCode,
    depositDate: row.depositDate,
    totalTds: row.totalTds,
    interest: row.interest,
    lateFee: row.lateFee,
    deducteeCount: row.deducteeCount
  }));
  const challanColumns = [
    { header: "Challan No", key: "challanNo" },
    { header: "BSR Code", key: "bsrCode" },
    { header: "Deposit Date", key: "depositDate" },
    { header: "Total TDS", key: "totalTds" },
    { header: "Interest", key: "interest" },
    { header: "Late Fee", key: "lateFee" },
    { header: "Deductee Count", key: "deducteeCount" }
  ];
  challanSheet.columns = challanColumns.map((column) => ({
    ...column,
    width: autoWidthFromRows(challanRows as Record<string, unknown>[], column.key, column.header)
  }));
  challanRows.forEach((row) => challanSheet.addRow(row));
  ["D", "E", "F", "G"].forEach((column) => {
    challanSheet.getColumn(column).numFmt = "#,##,##0";
  });
  styleHeader(challanSheet);
  tableBorders(challanSheet);

  const summarySheet = workbook.addWorksheet("Summary");
  const summaryRows = [
    { field: "Deductor Name", value: payload.summary.deductorName ?? "-" },
    { field: "TAN", value: payload.summary.tan ?? "-" },
    { field: "PAN", value: payload.summary.pan ?? "-" },
    { field: "Financial Year / Tax Year", value: payload.summary.financialYear ?? "-" },
    { field: "Assessment Year", value: payload.summary.assessmentYear ?? "-" },
    { field: "Return Type", value: payload.summary.returnType ?? "-" },
    { field: "Quarter", value: payload.summary.quarter ?? "-" },
    { field: "Total Challans", value: payload.summary.totalChallans },
    { field: "Total Deductees", value: payload.summary.totalDeductees },
    { field: "Total TDS", value: payload.summary.totalTds }
  ];
  summarySheet.columns = [
    { header: "Field", key: "field", width: 24 },
    { header: "Value", key: "value", width: 24 }
  ];
  summaryRows.forEach((row) => summarySheet.addRow(row));
  styleHeader(summarySheet);
  tableBorders(summarySheet);

  return workbook.xlsx.writeBuffer();
}

export function toTracesDeducteeCsv(payload: ParsedTdsResult) {
  const headers = [
    "Record No",
    "Challan Link",
    "Challan No",
    "Challan Date",
    "Deductee Name",
    "PAN",
    "Section",
    "Payment Date",
    "Deduction Date",
    "Amount Paid / Credited",
    "Total Payment Amount",
    "TDS Amount",
    "Rate"
  ];
  const escapeCsv = (value: unknown) => {
    const text = String(value ?? "");
    if (/[",\r\n]/.test(text)) return `"${text.replace(/"/g, '""')}"`;
    return text;
  };
  const rows = payload.deductees.map((row) =>
    [
      row.recordNo,
      row.challanLink,
      row.challanNo,
      row.challanDate,
      row.deducteeName,
      row.pan,
      row.section,
      row.paymentDate,
      row.deductionDate,
      row.amountPaid,
      row.totalPaymentAmount,
      row.tdsAmount,
      row.rate
    ].map(escapeCsv).join(",")
  );
  return `${headers.map(escapeCsv).join(",")}\r\n${rows.join("\r\n")}`;
}
