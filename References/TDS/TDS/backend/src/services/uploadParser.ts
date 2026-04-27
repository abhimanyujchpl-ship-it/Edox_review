import fs from "fs";
import path from "path";
import ExcelJS from "exceljs";
import { parse as parseCsv } from "csv-parse";
import { UploadSourceType, Prisma } from "@prisma/client";
import { prisma } from "../lib/prisma.js";
import { normalizePan, normalizeSection, normalizeTan, toNumber } from "../utils/normalize.js";
import { normalizePeriodKey, toDateOrNull } from "../utils/period.js";

export type UploadParseArgs = {
  sourceType: UploadSourceType;
  companyId: string;
  uploadBatchId: string;
  filePath: string;
};

type CanonicalRow = {
  pan?: string | null;
  tan?: string | null;
  deductorName?: string | null;
  section?: string | null;
  amountPaid?: string | null;
  tdsDeducted?: string | null;
  tdsDeposited?: string | null;
  txnDate?: Date | null;
  periodKey?: string | null;
  challanNo?: string | null;
  bsrCode?: string | null;
  challanDate?: Date | null;
  creditDate?: Date | null;
  minorHead?: string | null;
  interest?: string | null;
  fee?: string | null;
  otherAmount?: string | null;
  totalAmount?: string | null;
  verificationResult?: string | null;
  interestAllocatedQ?: string | null;
  otherAllocatedQ?: string | null;
  voucherNo?: string | null;
  vendorName?: string | null;
  ratePercent?: string | null;
  thresholdAmount?: string | null;
  noPanRatePercent?: string | null;
  effectiveFrom?: Date | null;
  effectiveTo?: Date | null;
  certificateNo?: string | null;
  notes?: string | null;
  rawRow: any;
};

function toMoneyString(n: number): string {
  return (Math.round(n * 100) / 100).toFixed(2);
}

function guessField(row: Record<string, any>, keys: string[]) {
  for (const key of keys) {
    const v = row[key];
    if (v !== undefined && v !== null && String(v).trim() !== "") return v;
  }
  const map = new Map(Object.keys(row).map((k) => [k.toLowerCase(), k]));
  for (const key of keys) {
    const actual = map.get(key.toLowerCase());
    if (actual) {
      const v = row[actual];
      if (v !== undefined && v !== null && String(v).trim() !== "") return v;
    }
  }
  return undefined;
}

function canonicalizeBySource(sourceType: UploadSourceType, raw: Record<string, any>): CanonicalRow {
  if ((sourceType as any) === "CHALLANS") {
    const challanNo = String(guessField(raw, ["Challan No", "ChallanNo", "Challan Number", "Challan", "Challan Serial No"]) ?? "").trim();
    const bsrCode = String(guessField(raw, ["BSR Code", "BSR", "BSRCode", "Bank Branch Code"]) ?? "").trim() || null;
    const challanDate = toDateOrNull(guessField(raw, ["Challan Date", "Date", "Deposit Date", "Date of Challan"])) ?? null;
    const section = String(guessField(raw, ["Section", "Sec", "TDS Section"]) ?? "").trim() || null;
    const taxDeposited = toMoneyString(toNumber(guessField(raw, ["Income Tax", "Tax Deposited", "Deposited - Tax", "Tax", "Amount"])) ?? 0);
    const interest = toMoneyString(toNumber(guessField(raw, ["Interest", "Interest Amount"])) ?? 0);
    const fee = toMoneyString(toNumber(guessField(raw, ["Surcharge", "Fee", "Late Fee"])) ?? 0);
    const otherAmount = toMoneyString(toNumber(guessField(raw, ["Education Cess", "Other Amount", "Others", "Other"])) ?? 0);
    const totalAmount = toMoneyString(toNumber(guessField(raw, ["Total Amount", "Total Amount Deposited", "Total"])) ?? 0);
    const verificationResult = String(guessField(raw, ["Challan Verification Result", "Verification Result", "Status"]) ?? "").trim() || null;
    const interestAllocatedQ = String(guessField(raw, ["Interest Allocated to Quarter", "Interest Quarter", "Interest Q"]) ?? "").trim() || null;
    const otherAllocatedQ = String(guessField(raw, ["Other Allocated to Quarter", "Other Quarter", "Other Q"]) ?? "").trim() || null;
    const quarterValue = guessField(raw, ["Quarter", "Qtr", "Period", "FY Quarter"]);
    const periodKey = normalizePeriodKey({ date: challanDate, quarterText: quarterValue });
    return { 
      challanNo, 
      bsrCode, 
      challanDate, 
      section, 
      amountPaid: taxDeposited, 
      interest, 
      fee, 
      otherAmount, 
      totalAmount, 
      verificationResult, 
      interestAllocatedQ, 
      otherAllocatedQ, 
      periodKey, 
      rawRow: raw 
    };
  }

  if ((sourceType as any) === "APPLICABILITY_MASTER") {
    const section = normalizeSection(guessField(raw, ["Section", "Sec", "TDS Section", "Section Code", "SecCode"]));
    const ratePercent = toMoneyString(toNumber(guessField(raw, ["Rate %", "Rate", "TDS Rate", "RatePercent"])) ?? 0);
    const thresholdAmountRaw = guessField(raw, ["Threshold", "Threshold Amount", "ThresholdAmount"]);
    const thresholdAmount = thresholdAmountRaw === undefined ? null : toMoneyString(toNumber(thresholdAmountRaw));
    const noPanRatePercentRaw = guessField(raw, ["No PAN Rate %", "NoPanRate", "Higher Rate", "NoPanRatePercent"]);
    const noPanRatePercent = noPanRatePercentRaw === undefined ? null : toMoneyString(toNumber(noPanRatePercentRaw));
    const effectiveFrom = toDateOrNull(guessField(raw, ["Effective From", "From Date", "Start Date"])) ?? null;
    const effectiveTo = toDateOrNull(guessField(raw, ["Effective To", "To Date", "End Date"])) ?? null;
    const notes = String(guessField(raw, ["Notes", "Remark", "Remarks"]) ?? "").trim() || null;
    return { section, ratePercent, thresholdAmount, noPanRatePercent, effectiveFrom, effectiveTo, notes, rawRow: raw };
  }

  if ((sourceType as any) === "LOWER_DEDUCTION") {
    const pan = normalizePan(guessField(raw, ["PAN", "Deductee PAN", "PAN of Deductee", "DeducteePAN", "Deductee_PAN"]));
    const section = normalizeSection(guessField(raw, ["Section", "Sec", "TDS Section", "Section Code", "SecCode"])) || null;
    const ratePercent = toMoneyString(toNumber(guessField(raw, ["Lower Rate %", "Rate %", "Rate", "TDS Rate", "RatePercent"])) ?? 0);
    const certificateNo = String(guessField(raw, ["Certificate No", "Cert No", "Certificate"]) ?? "").trim() || null;
    const effectiveFrom = toDateOrNull(guessField(raw, ["Effective From", "From Date", "Start Date"])) ?? null;
    const effectiveTo = toDateOrNull(guessField(raw, ["Effective To", "To Date", "End Date"])) ?? null;
    return { pan, section, ratePercent, certificateNo, effectiveFrom, effectiveTo, rawRow: raw };
  }

  if ((sourceType as any) === "TDS_PAYABLE") {
    const vendorName = String(guessField(raw, ["Vendor", "Vendor Name", "Party", "Name"]) ?? "").trim() || null;
    const pan = normalizePan(guessField(raw, ["PAN", "Vendor PAN", "Deductee PAN", "PAN of Deductee"])) || null;
    const section = normalizeSection(guessField(raw, ["Section", "Sec", "TDS Section"])) || null;
    const voucherNo = String(guessField(raw, ["Voucher", "Voucher No", "Doc No", "Invoice No"]) ?? "").trim() || null;
    const amountPaid = toMoneyString(toNumber(guessField(raw, ["Amount Paid", "Amount", "Taxable Amount"])) ?? 0);
    const tdsPayable = toMoneyString(toNumber(guessField(raw, ["TDS Payable", "TDS", "Tax Amount"])) ?? 0);
    const txnDate = toDateOrNull(guessField(raw, ["Date", "Txn Date", "Posting Date"])) ?? null;
    const quarterValue = guessField(raw, ["Quarter", "Qtr", "Period", "FY Quarter"]);
    const periodKey = normalizePeriodKey({ date: txnDate, quarterText: quarterValue });
    return { vendorName, pan, section, voucherNo, amountPaid, tdsDeducted: tdsPayable, txnDate, periodKey, rawRow: raw };
  }

  // BOOKS, FORM26AS, TRACES_CONSO
  const pan = normalizePan(guessField(raw, ["PAN", "Deductee PAN", "PAN of Deductee", "DeducteePAN", "Deductee_PAN"]));
  const tan = normalizeTan(guessField(raw, ["TAN", "Deductor TAN", "TAN of Deductor", "DeductorTAN", "Deductor_TAN"]));
  const deductorName = String(guessField(raw, ["Deductor Name", "Name", "Deductor", "DeductorName"]) ?? "").trim() || null;
  const section = normalizeSection(guessField(raw, ["Section", "Sec", "TDS Section", "Section Code", "SecCode"]));
  const amountPaid = toMoneyString(toNumber(guessField(raw, ["Amount Paid", "Amount", "Payment Amount", "AmountPaid", "Amt Paid"])));
  const tdsDeducted = toMoneyString(toNumber(guessField(raw, ["TDS Deducted", "Tax Deducted", "TDS", "TDSDeducted"])));
  const tdsDepositedRaw = guessField(raw, ["TDS Deposited", "Tax Deposited", "TDSDeposited"]);
  const tdsDeposited = tdsDepositedRaw === undefined ? null : toMoneyString(toNumber(tdsDepositedRaw));
  const creditDate = toDateOrNull(guessField(raw, ["Credit Date", "Deduction Date", "Date"])) ?? null;
  const txnDate = toDateOrNull(guessField(raw, ["Txn Date", "Transaction Date", "Date", "Deduction Date"])) ?? null;
  const quarterValue = guessField(raw, ["Quarter", "Qtr", "Quarter/Date", "Period", "FY Quarter"]);
  const periodKey = normalizePeriodKey({ date: txnDate ?? creditDate, quarterText: quarterValue });
  const challanNo = String(guessField(raw, ["Challan No", "ChallanNo", "Challan Number", "Challan"]) ?? "").trim() || null;
  const bsrCode = String(guessField(raw, ["BSR Code", "BSR", "BSRCode"]) ?? "").trim() || null;
  const challanDate = toDateOrNull(guessField(raw, ["Challan Date", "Deposit Date"])) ?? null;

  return {
    pan,
    tan,
    deductorName,
    section,
    amountPaid,
    tdsDeducted,
    tdsDeposited,
    txnDate,
    creditDate,
    periodKey,
    challanNo,
    bsrCode,
    challanDate,
    rawRow: raw
  };
}

function validateRow(sourceType: UploadSourceType, row: CanonicalRow): string | null {
  if ((sourceType as any) === "CHALLANS") {
    if (!row.challanNo) return "Challan No missing";
    return null;
  }
  if ((sourceType as any) === "APPLICABILITY_MASTER") {
    if (!row.section) return "Section missing";
    if (!row.ratePercent) return "Rate missing";
    return null;
  }
  if ((sourceType as any) === "LOWER_DEDUCTION") {
    if (!row.pan) return "PAN missing";
    if (!row.ratePercent) return "Rate missing";
    return null;
  }
  if ((sourceType as any) === "TDS_PAYABLE") {
    if (!row.section) return "Section missing";
    return null;
  }
  // BOOKS / FORM26AS / TRACES_CONSO
  if (!row.pan) return "PAN missing";
  if (!row.tan) return "TAN missing";
  if (!row.section) return "Section missing";
  return null;
}

export async function parseAndInsertRows(args: UploadParseArgs): Promise<{ total: number; inserted: number }> {
  const ext = path.extname(args.filePath).toLowerCase();
  if (ext === ".csv") return parseCsvAndInsert(args);
  if (ext === ".xlsx" || ext === ".xls") return parseXlsxAndInsert(args);
  throw new Error("Unsupported file type. Upload CSV or XLSX.");
}

async function parseCsvAndInsert(args: UploadParseArgs): Promise<{ total: number; inserted: number }> {
  const fileStream = fs.createReadStream(args.filePath);
  const parser = fileStream.pipe(
    parseCsv({
      columns: true,
      bom: true,
      skip_empty_lines: true,
      relax_column_count: true,
      trim: true
    })
  );

  const chunkSize = 1000;
  let total = 0;
  let inserted = 0;
  let batch: CanonicalRow[] = [];

  for await (const record of parser) {
    total += 1;
    const canon = canonicalizeBySource(args.sourceType, record as Record<string, any>);
    if (validateRow(args.sourceType, canon)) continue;
    batch.push(canon);
    if (batch.length >= chunkSize) {
      inserted += await insertCanonicalRows(args, batch);
      batch = [];
    }
  }

  if (batch.length) inserted += await insertCanonicalRows(args, batch);
  return { total, inserted };
}

async function parseXlsxAndInsert(args: UploadParseArgs): Promise<{ total: number; inserted: number }> {
  const workbook = new ExcelJS.Workbook();
  await workbook.xlsx.readFile(args.filePath);
  const sheet = workbook.worksheets[0];
  if (!sheet) throw new Error("No worksheet found");

  const headerRow = sheet.getRow(1);
  const headers: string[] = [];
  headerRow.eachCell((cell, colNumber) => {
    headers[colNumber - 1] = String(cell.value ?? "").trim();
  });

  const chunkSize = 1000;
  let total = 0;
  let inserted = 0;
  let batch: CanonicalRow[] = [];

  for (let r = 2; r <= sheet.rowCount; r++) {
    const row = sheet.getRow(r);
    const raw: Record<string, any> = {};
    row.eachCell({ includeEmpty: true }, (cell, colNumber) => {
      const key = headers[colNumber - 1] || `col_${colNumber}`;
      raw[key] = cell.value;
    });
    total += 1;
    const canon = canonicalizeBySource(args.sourceType, raw);
    if (validateRow(args.sourceType, canon)) continue;
    batch.push(canon);
    if (batch.length >= chunkSize) {
      inserted += await insertCanonicalRows(args, batch);
      batch = [];
    }
  }

  if (batch.length) inserted += await insertCanonicalRows(args, batch);
  return { total, inserted };
}

async function insertCanonicalRows(args: UploadParseArgs, rows: CanonicalRow[]): Promise<number> {
  if (!rows.length) return 0;

  const prismaAny = prisma as any;

  if (args.sourceType === UploadSourceType.BOOKS) {
    const data: Prisma.BooksTdsCreateManyInput[] = rows.map((r) => ({
      companyId: args.companyId,
      uploadBatchId: args.uploadBatchId,
      pan: String(r.pan),
      tan: String(r.tan),
      deductorName: r.deductorName ?? null,
      section: String(r.section),
      amountPaid: String(r.amountPaid),
      tdsDeducted: String(r.tdsDeducted),
      tdsDeposited: r.tdsDeposited ?? null,
      txnDate: r.txnDate ?? null,
      periodKey: String(r.periodKey),
      rawRow: r.rawRow
    }));
    const result = await prisma.booksTds.createMany({ data });
    return result.count;
  }

  if (args.sourceType === UploadSourceType.FORM26AS) {
    const data: Prisma.Form26asTdsCreateManyInput[] = rows.map((r) => ({
      companyId: args.companyId,
      uploadBatchId: args.uploadBatchId,
      pan: String(r.pan),
      tan: String(r.tan),
      deductorName: r.deductorName ?? null,
      section: String(r.section),
      amountPaid: String(r.amountPaid),
      tdsDeducted: String(r.tdsDeducted),
      tdsDeposited: r.tdsDeposited ?? null,
      creditDate: r.creditDate ?? r.txnDate ?? null,
      periodKey: String(r.periodKey),
      rawRow: r.rawRow
    }));
    const result = await prisma.form26asTds.createMany({ data });
    return result.count;
  }

  if ((args.sourceType as any) === "TRACES_CONSO") {
    if (!prismaAny.tracesConsoTds?.createMany) throw new Error("Server not updated: run Prisma migrate + generate for TRACES_CONSO support");
    const data: any[] = rows.map((r) => ({
      companyId: args.companyId,
      uploadBatchId: args.uploadBatchId,
      pan: String(r.pan),
      tan: String(r.tan),
      deductorName: r.deductorName ?? null,
      section: String(r.section),
      amountPaid: String(r.amountPaid),
      tdsDeducted: String(r.tdsDeducted),
      challanNo: r.challanNo ?? null,
      bsrCode: r.bsrCode ?? null,
      challanDate: r.challanDate ?? null,
      creditDate: r.creditDate ?? r.txnDate ?? null,
      periodKey: String(r.periodKey),
      rawRow: r.rawRow
    }));
    const result = await prismaAny.tracesConsoTds.createMany({ data });
    return result.count;
  }

  if ((args.sourceType as any) === "CHALLANS") {
    if (!prismaAny.challan?.createMany) throw new Error("Server not updated: run Prisma migrate + generate for CHALLANS support");
    const data: any[] = rows.map((r) => ({
      companyId: args.companyId,
      uploadBatchId: args.uploadBatchId,
      challanNo: String(r.challanNo),
      challanDate: r.challanDate ?? null,
      section: r.section ?? null,
      taxDeposited: String(r.amountPaid),
      interest: r.interest ? String(r.interest) : null,
      fee: r.fee ? String(r.fee) : null,
      otherAmount: r.otherAmount ? String(r.otherAmount) : null,
      totalAmount: r.totalAmount ? String(r.totalAmount) : String(r.amountPaid),
      bsrCode: r.bsrCode ?? null,
      verificationResult: r.verificationResult ?? null,
      interestAllocatedQ: r.interestAllocatedQ ?? null,
      otherAllocatedQ: r.otherAllocatedQ ?? null,
      periodKey: String(r.periodKey),
      rawRow: r.rawRow
    }));
    const result = await prismaAny.challan.createMany({ data });
    return result.count;
  }

  if ((args.sourceType as any) === "TDS_PAYABLE") {
    if (!prismaAny.tdsPayableLedger?.createMany) throw new Error("Server not updated: run Prisma migrate + generate for TDS_PAYABLE support");
    const data: any[] = rows.map((r) => ({
      companyId: args.companyId,
      uploadBatchId: args.uploadBatchId,
      voucherNo: r.voucherNo ?? null,
      vendorName: r.vendorName ?? null,
      pan: r.pan ?? null,
      section: String(r.section),
      amountPaid: String(r.amountPaid),
      tdsPayable: String(r.tdsDeducted),
      txnDate: r.txnDate ?? null,
      periodKey: String(r.periodKey),
      rawRow: r.rawRow
    }));
    const result = await prismaAny.tdsPayableLedger.createMany({ data });
    return result.count;
  }

  if ((args.sourceType as any) === "APPLICABILITY_MASTER") {
    if (!prismaAny.applicabilityMaster?.createMany) throw new Error("Server not updated: run Prisma migrate + generate for APPLICABILITY_MASTER support");
    const data: any[] = rows.map((r) => ({
      companyId: args.companyId,
      uploadBatchId: args.uploadBatchId,
      section: String(r.section),
      ratePercent: String(r.ratePercent),
      thresholdAmount: r.thresholdAmount ? String(r.thresholdAmount) : null,
      noPanRatePercent: r.noPanRatePercent ? String(r.noPanRatePercent) : null,
      effectiveFrom: r.effectiveFrom ?? null,
      effectiveTo: r.effectiveTo ?? null,
      notes: r.notes ?? null,
      rawRow: r.rawRow
    }));
    const result = await prismaAny.applicabilityMaster.createMany({ data });
    return result.count;
  }

  if (!prismaAny.lowerDeductionCertificate?.createMany) throw new Error("Server not updated: run Prisma migrate + generate for LOWER_DEDUCTION support");
  const data: any[] = rows.map((r) => ({
    companyId: args.companyId,
    uploadBatchId: args.uploadBatchId,
    pan: String(r.pan),
    section: r.section ?? null,
    ratePercent: String(r.ratePercent),
    certificateNo: r.certificateNo ?? null,
    effectiveFrom: r.effectiveFrom ?? null,
    effectiveTo: r.effectiveTo ?? null,
    rawRow: r.rawRow
  }));
  const result = await prismaAny.lowerDeductionCertificate.createMany({ data });
  return result.count;
}
