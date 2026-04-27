import { z } from "zod";

export type TdsFileHeader = {
  recordNo: number;
  fileType: string | null;
  fileVersion: string | null;
  financialYear: string | null;
  assessmentYear: string | null;
  returnType: string | null;
  quarter: string | null;
  raw: string[];
};

export type TdsDeductor = {
  recordNo: number;
  deductorName: string | null;
  address: string | null;
  tan: string | null;
  pan: string | null;
  email: string | null;
  mobile: string | null;
  financialYear: string | null;
  assessmentYear: string | null;
  returnType: string | null;
  quarter: string | null;
  raw: string[];
};

export type TdsChallan = {
  recordNo: number;
  challanKey: string;
  challanNo: string | null;
  bsrCode: string | null;
  depositDate: string | null;
  totalTds: number;
  interest: number;
  lateFee: number;
  section: string | null;
  deducteeCount: number;
  raw: string[];
};

export type TdsDeductee = {
  recordNo: number;
  challanKey: string;
  challanLink: string;
  challanNo: string | null;
  challanDate: string | null;
  quarter: string | null;
  deducteeName: string | null;
  pan: string | null;
  section: string | null;
  paymentDate: string | null;
  deductionDate: string | null;
  amountPaid: number;
  totalPaymentAmount: number;
  tdsAmount: number;
  rate: number | null;
  raw: string[];
};

export type TdsParseWarning = {
  rowNo: number;
  message: string;
  recordType: string | null;
};

export type TdsSummary = {
  deductorName: string | null;
  tan: string | null;
  pan: string | null;
  financialYear: string | null;
  assessmentYear: string | null;
  returnType: string | null;
  quarter: string | null;
  totalChallans: number;
  totalDeductees: number;
  totalTds: number;
};

export type ParsedTdsResult = {
  fileHeader: TdsFileHeader | null;
  deductor: TdsDeductor | null;
  challans: TdsChallan[];
  deductees: TdsDeductee[];
  warnings: TdsParseWarning[];
  summary: TdsSummary;
};

const PAN_REGEX = /^[A-Z]{5}[0-9]{4}[A-Z]$/;
const TAN_REGEX = /^[A-Z]{4}[0-9]{5}[A-Z]$/;
const EMAIL_REGEX = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
const MOBILE_REGEX = /^(?:\+91[\s-]?)?[6-9](?:[\s-]?\d){9}$/;
const DATE_REGEX = /^[0-3][0-9][0-1][0-9][0-9]{4}$/;
const FY_REGEX = /([0-9]{4})-?([0-9]{2,4})/;
const SECTION_REGEX = /^[0-9]{3}[A-Z]{0,2}$/;

function blankToNull(value: string | undefined) {
  const normalized = (value ?? "").trim();
  return normalized ? normalized : null;
}

export function safeField(fields: string[], idx: number) {
  return blankToNull(fields[idx]);
}

export function parseRecordType(fields: string[]) {
  const fromSecond = (fields[1] ?? "").trim().toUpperCase();
  if (fromSecond === "FH" || fromSecond === "BH" || fromSecond === "CD" || fromSecond === "DD") return fromSecond;
  const fromFirst = (fields[0] ?? "").trim().toUpperCase();
  if (fromFirst === "FH" || fromFirst === "BH" || fromFirst === "CD" || fromFirst === "DD") return fromFirst;
  return null;
}

export function parseAmount(raw: string | null) {
  if (!raw) return 0;
  const normalized = raw.replace(/,/g, "").replace(/[^\d.-]/g, "");
  if (!normalized || normalized === "." || normalized === "-" || normalized === "-.") return 0;
  const value = Number(normalized);
  if (!Number.isFinite(value)) return 0;
  return value;
}

export function parseDate(raw: string | null) {
  if (!raw) return null;
  const cleaned = raw.replace(/[^\d]/g, "");
  if (!DATE_REGEX.test(cleaned)) return null;
  const dd = cleaned.slice(0, 2);
  const mm = cleaned.slice(2, 4);
  const yyyy = cleaned.slice(4, 8);
  return `${dd}-${mm}-${yyyy}`;
}

function findFirstByRegex(fields: string[], regex: RegExp) {
  const hit = fields.find((field) => regex.test((field ?? "").trim().toUpperCase()));
  return blankToNull(hit);
}

function findFirstFieldIndex(fields: string[], regex: RegExp) {
  return fields.findIndex((field) => regex.test((field ?? "").trim().toUpperCase()));
}

function findFirstField(fields: string[], regex: RegExp) {
  return blankToNull(fields[findFirstFieldIndex(fields, regex)]);
}

function extractFinancialYear(fields: string[]) {
  return formatPeriodCode(safeField(fields, 16));
}

function extractQuarter(fields: string[]) {
  const directQuarter = safeField(fields, 17)?.trim().toUpperCase();
  if (directQuarter === "Q1" || directQuarter === "Q2" || directQuarter === "Q3" || directQuarter === "Q4") return directQuarter;
  const embedded = safeField(fields, 4)?.trim().toUpperCase().match(/Q([1-4])$/);
  return embedded ? `Q${embedded[1]}` : null;
}

function extractAssessmentYear(fields: string[]) {
  return formatPeriodCode(safeField(fields, 15));
}

function extractReturnType(fields: string[]) {
  const direct = safeField(fields, 4)?.trim().toUpperCase();
  if (direct && /^(24Q|26Q|27Q|27EQ)$/.test(direct)) return direct;
  for (const field of fields) {
    const value = (field ?? "").trim().toUpperCase();
    if (/^(24Q|26Q|27Q|27EQ)$/.test(value)) return value;
  }
  return null;
}

function formatPeriodCode(raw: string | null) {
  if (!raw) return null;
  const normalized = raw.trim().replace(/[^0-9]/g, "");
  if (!/^[0-9]{6}$/.test(normalized)) return null;
  const start = normalized.slice(0, 4);
  const end = normalized.slice(4, 6);
  return `${start}-${end}`;
}

function parseChallan(fields: string[], rowNo: number, fallbackCounter: number): TdsChallan {
  const preferredAmounts = [safeField(fields, 8), safeField(fields, 9), safeField(fields, 10)].map(parseAmount);
  const knownAmounts = fields
    .map((f) => parseAmount(blankToNull(f)))
    .filter((n) => Number.isFinite(n) && n > 0);

  const totalTds = preferredAmounts[0] || knownAmounts[0] || 0;
  const interest = preferredAmounts[1] || knownAmounts[1] || 0;
  const lateFee = preferredAmounts[2] || knownAmounts[2] || 0;

  const challanNo = safeField(fields, 5) ?? findFirstByRegex(fields, /^[0-9]{4,}$/);
  const bsrCode = safeField(fields, 2) ?? findFirstByRegex(fields, /^[0-9]{7}$/);
  const depositDate = parseDate(safeField(fields, 3)) ?? parseDate(findFirstByRegex(fields, DATE_REGEX));
  const section = safeField(fields, 7) ?? findFirstByRegex(fields, SECTION_REGEX);
  const challanKey = `${challanNo ?? "CH"}-${bsrCode ?? "BSR"}-${rowNo}-${fallbackCounter}`;

  return {
    recordNo: rowNo,
    challanKey,
    challanNo,
    bsrCode,
    depositDate,
    totalTds,
    interest,
    lateFee,
    section,
    deducteeCount: 0,
    raw: fields
  };
}

function parseDeductor(fields: string[], rowNo: number): TdsDeductor {
  const tanIndex = findFirstFieldIndex(fields, TAN_REGEX);
  const panIndex = findFirstFieldIndex(fields, PAN_REGEX);
  const emailIndex = findFirstFieldIndex(fields, EMAIL_REGEX);
  const mobileIndex = findFirstFieldIndex(fields, MOBILE_REGEX);
  const returnType = extractReturnType(fields);
  const ay = extractAssessmentYear(fields);
  const fy = extractFinancialYear(fields);
  const q = extractQuarter(fields);

  const markerIndexes = [tanIndex, panIndex, emailIndex, mobileIndex, 15, 16, 17]
    .filter((idx) => idx > 0);
  const cutoff = markerIndexes.length ? Math.min(...markerIndexes) : fields.length;
  const body = fields.slice(2, cutoff).map((field) => field.trim()).filter(Boolean);
  const deductorName = body[0] ?? safeField(fields, 3) ?? safeField(fields, 4);
  const addressParts = body.slice(1).filter((part) => !TAN_REGEX.test(part.toUpperCase()) && !PAN_REGEX.test(part.toUpperCase()) && !EMAIL_REGEX.test(part) && !MOBILE_REGEX.test(part.replace(/\s+/g, "")));
  const address = addressParts.length ? addressParts.join(", ") : safeField(fields, 4) ?? safeField(fields, 5);

  return {
    recordNo: rowNo,
    deductorName,
    address,
    tan: safeField(fields, tanIndex) ?? findFirstField(fields, TAN_REGEX),
    pan: safeField(fields, panIndex) ?? findFirstField(fields, PAN_REGEX),
    email: safeField(fields, emailIndex) ?? findFirstField(fields, EMAIL_REGEX),
    mobile: safeField(fields, mobileIndex) ?? findFirstField(fields, MOBILE_REGEX),
    financialYear: fy,
    assessmentYear: ay,
    returnType,
    quarter: q,
    raw: fields
  };
}

function parseDeductee(fields: string[], rowNo: number, currentChallan: TdsChallan): TdsDeductee {
  const knownAmounts = fields
    .map((f) => parseAmount(blankToNull(f)))
    .filter((n) => Number.isFinite(n) && n > 0);

  const amountPaid = parseAmount(safeField(fields, 9)) || knownAmounts[0] || 0;
  const tdsAmount = parseAmount(safeField(fields, 10)) || knownAmounts[1] || 0;
  const rate = parseAmount(safeField(fields, 11)) || null;

  return {
    recordNo: rowNo,
    challanKey: currentChallan.challanKey,
    challanLink: currentChallan.challanKey,
    challanNo: currentChallan.challanNo,
    challanDate: currentChallan.depositDate,
    quarter: null,
    deducteeName: safeField(fields, 3) ?? safeField(fields, 4),
    pan: safeField(fields, 5) ?? findFirstByRegex(fields, PAN_REGEX),
    section: safeField(fields, 6) ?? currentChallan.section ?? findFirstByRegex(fields, SECTION_REGEX),
    paymentDate: parseDate(safeField(fields, 7)) ?? parseDate(findFirstByRegex(fields, DATE_REGEX)),
    deductionDate: parseDate(safeField(fields, 8)),
    amountPaid,
    totalPaymentAmount: amountPaid,
    tdsAmount,
    rate,
    raw: fields
  };
}

export function parseTracesTdsText(content: string): ParsedTdsResult {
  const textSchema = z.string().min(1, "Uploaded .tds content is empty");
  const text = textSchema.parse(content).replace(/\r\n/g, "\n").replace(/\r/g, "\n");
  const lines = text.split("\n");

  let fileHeader: TdsFileHeader | null = null;
  let deductor: TdsDeductor | null = null;
  let currentChallan: TdsChallan | null = null;
  let challanCounter = 0;

  const challans: TdsChallan[] = [];
  const deductees: TdsDeductee[] = [];
  const warnings: TdsParseWarning[] = [];

  for (let i = 0; i < lines.length; i += 1) {
    const rowNo = i + 1;
    const line = lines[i];
    if (!line || !line.trim()) continue;

    const fields = line.split("^").map((field) => field.trim());
    const recordType = parseRecordType(fields);
    if (!recordType) {
      warnings.push({ rowNo, message: "Unknown record type", recordType: null });
      continue;
    }

    try {
      if (recordType === "FH") {
        fileHeader = {
          recordNo: rowNo,
          fileType: safeField(fields, 2),
          fileVersion: safeField(fields, 3),
          financialYear: extractFinancialYear(fields),
          assessmentYear: extractAssessmentYear(fields),
          returnType: extractReturnType(fields),
          quarter: extractQuarter(fields),
          raw: fields
        };
        continue;
      }

      if (recordType === "BH") {
        deductor = parseDeductor(fields, rowNo);
        continue;
      }

      if (recordType === "CD") {
        challanCounter += 1;
        const challan = parseChallan(fields, rowNo, challanCounter);
        challans.push(challan);
        currentChallan = challan;
        continue;
      }

      if (recordType === "DD") {
        if (!currentChallan) {
          warnings.push({ rowNo, message: "Deductee row found before challan row; row ignored", recordType });
          continue;
        }
        const deductee = parseDeductee(fields, rowNo, currentChallan);
        deductees.push(deductee);
        currentChallan.deducteeCount += 1;
      }
    } catch (error) {
      const message = error instanceof Error ? error.message : "Malformed row";
      warnings.push({ rowNo, message, recordType });
    }
  }

  const summary: TdsSummary = {
    deductorName: deductor?.deductorName ?? null,
    tan: deductor?.tan ?? null,
    pan: deductor?.pan ?? null,
    financialYear: deductor?.financialYear ?? fileHeader?.financialYear ?? null,
    assessmentYear: deductor?.assessmentYear ?? fileHeader?.assessmentYear ?? null,
    returnType: deductor?.returnType ?? fileHeader?.returnType ?? null,
    quarter: deductor?.quarter ?? fileHeader?.quarter ?? null,
    totalChallans: challans.length,
    totalDeductees: deductees.length,
    totalTds: deductees.reduce((sum, row) => sum + row.tdsAmount, 0)
  };

  return {
    fileHeader,
    deductor,
    challans,
    deductees,
    warnings,
    summary
  };
}
