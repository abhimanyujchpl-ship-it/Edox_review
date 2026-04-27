import { Router } from "express";
import { z } from "zod";
import { Prisma } from "@prisma/client";
import { prisma } from "../lib/prisma.js";
import { requireAuth } from "../middleware/auth.js";
import { requireCompany } from "../middleware/company.js";
import { asyncHandler } from "../utils/asyncHandler.js";
import { generateTdsAiRuleDraft } from "../services/tdsAiService.js";

export const tdsRouter = Router();
const DEDUCTION_DATA_ACTION = "TDS_TEMPLATE_DEDUCTION_DETAILS";

const recoSourceSchema = z.enum(["BOOKS", "FORM26AS", "TRACES_CONSO", "TDS_PAYABLE"]);
type RecoSource = z.infer<typeof recoSourceSchema>;

type RecoRow = {
  pan: string;
  deducteeName: string;
  amount: number;
  tds: number;
};

type JsonObject = Record<string, unknown>;

function withinEffectiveWindow(rule: { effectiveFrom: Date | null; effectiveTo: Date | null }, d: Date | null) {
  if (!d) return true;
  if (rule.effectiveFrom && d < rule.effectiveFrom) return false;
  if (rule.effectiveTo && d > rule.effectiveTo) return false;
  return true;
}

function parseDecimal(v: unknown): number {
  if (v instanceof Prisma.Decimal) return Number(v);
  const n = Number(v);
  return Number.isFinite(n) ? n : 0;
}

function normalizePanKey(value: string | null | undefined) {
  const normalized = String(value ?? "")
    .trim()
    .toUpperCase();
  return normalized || "PAN_MISSING";
}

function roundMoney(value: number) {
  return Math.round(value * 100) / 100;
}

function asJsonObject(value: unknown): JsonObject | null {
  if (value && typeof value === "object" && !Array.isArray(value)) return value as JsonObject;
  return null;
}

function asJsonArray(value: unknown): unknown[] {
  return Array.isArray(value) ? value : [];
}

function asString(value: unknown): string {
  if (value == null) return "";
  return String(value).trim();
}

function asNumber(value: unknown): number {
  const n = Number(value);
  return Number.isFinite(n) ? n : 0;
}

function asAmountNumber(value: unknown): number {
  if (value == null) return 0;
  const cleaned = String(value).replace(/[^0-9.-]/g, "");
  const n = Number(cleaned);
  return Number.isFinite(n) ? n : 0;
}

function firstNonBlankValue(row: JsonObject, keys: string[]): string {
  for (const key of keys) {
    const value = asString(row[key]);
    if (value) return value;
  }
  return "";
}

function mapRecoByPan(rows: RecoRow[]) {
  const map = new Map<string, { deducteeName: string; amount: number; tds: number; rowCount: number }>();
  for (const row of rows) {
    const key = normalizePanKey(row.pan);
    const prev = map.get(key) ?? { deducteeName: "", amount: 0, tds: 0, rowCount: 0 };
    if (!prev.deducteeName && row.deducteeName) prev.deducteeName = row.deducteeName;
    prev.amount += row.amount;
    prev.tds += row.tds;
    prev.rowCount += 1;
    map.set(key, prev);
  }
  return map;
}

async function fetchRecoSourceRows(args: {
  source: RecoSource;
  companyId: string;
  fromDate: Date | null;
  toDate: Date | null;
  financialYear?: string;
  assessmentYear?: string;
  quarter?: "ALL" | "Q1" | "Q2" | "Q3" | "Q4";
  returnType?: string;
}) {
  const { source, companyId, fromDate, toDate, financialYear, assessmentYear, quarter, returnType } = args;
  const prismaAny = prisma as any;
  const fyFromAy = assessmentYear ? deriveFinancialYearFromAssessmentYear(assessmentYear) : null;
  const fy = financialYear || fyFromAy || null;
  const periodFilters: Record<string, unknown> = {};
  if (fy && quarter && quarter !== "ALL") {
    periodFilters.periodKey = `FY${fy}-${quarter}`;
  } else if (fy) {
    periodFilters.periodKey = { startsWith: `FY${fy}-` };
  } else if (quarter && quarter !== "ALL") {
    periodFilters.OR = [{ periodKey: { endsWith: `-${quarter}` } }, { periodKey: quarter }];
  }

  if (source === "BOOKS") {
    const savedDeduction = await prisma.auditLog.findFirst({
      where: { companyId, action: DEDUCTION_DATA_ACTION },
      orderBy: { createdAt: "desc" },
      select: { meta: true }
    });

    const savedRows = asJsonArray(asJsonObject(savedDeduction?.meta)?.["rows"]);
    if (savedRows.length) {
      const mappedRows: RecoRow[] = [];
      for (const item of savedRows) {
        const row = asJsonObject(item);
        if (!row) continue;
        const pan = firstNonBlankValue(row, ["PAN", "Pan"]);
        const deducteeName = firstNonBlankValue(row, ["Deductee name", "Deductee Name", "Deductee name / Employee name"]);
        const amount = asAmountNumber(
          firstNonBlankValue(row, ["Total Invoice value", "TOTAL Invoice value", "Total", "Taxable amount", "Taxable Amount"])
        );
        const tds = asAmountNumber(
          firstNonBlankValue(row, ["TDS Amount", "TDS amount considered for filing", "TDS amount calculated"])
        );
        const rowQuarter = firstNonBlankValue(row, ["Quarter", "Email Quarter"]).toUpperCase();
        const rowFy = firstNonBlankValue(row, ["FY (FILING)", "FY", "Filing FY"]).trim();
        if (quarter && quarter !== "ALL" && rowQuarter && rowQuarter !== quarter) continue;
        if (financialYear && rowFy && rowFy !== financialYear) continue;
        if (returnType && returnType !== "ALL") {
          const rowSection = firstNonBlankValue(row, ["Section No", "Section"]).trim();
          const is24Q = ["192", "192A", "193", "194B", "194BB", "194C", "194D"].some(s => rowSection.startsWith(s));
          // For now skip returnType filter on BOOKS (no reliable mapping); include all unless a strict match can be made
        }
        mappedRows.push({ pan, deducteeName, amount, tds });
      }
      return mappedRows;
    }

    // Fallback to legacy BOOKS upload table if no saved deduction-details DB rows exist.
    const rows = await prisma.booksTds.findMany({
      where: {
        companyId,
        ...(fromDate || toDate
          ? {
              txnDate: { gte: fromDate ?? undefined, lte: toDate ?? undefined }
            }
          : {})
        ,
        ...periodFilters
      },
      select: { pan: true, deductorName: true, amountPaid: true, tdsDeducted: true }
    });
    return rows.map((row) => ({ pan: row.pan, deducteeName: row.deductorName ?? "", amount: parseDecimal(row.amountPaid), tds: parseDecimal(row.tdsDeducted) })) satisfies RecoRow[];
  }

  if (source === "FORM26AS") {
    const rows = await prisma.form26asTds.findMany({
      where: {
        companyId,
        ...(fromDate || toDate
          ? {
              creditDate: { gte: fromDate ?? undefined, lte: toDate ?? undefined }
            }
          : {})
        ,
        ...periodFilters
      },
      select: { pan: true, deductorName: true, amountPaid: true, tdsDeducted: true }
    });
    return rows.map((row) => ({ pan: row.pan, deducteeName: row.deductorName ?? "", amount: parseDecimal(row.amountPaid), tds: parseDecimal(row.tdsDeducted) })) satisfies RecoRow[];
  }

  if (source === "TRACES_CONSO") {
    const tracesWhere: Record<string, unknown> = { companyId };
    if (financialYear) tracesWhere.financialYear = financialYear;
    if (assessmentYear) tracesWhere.assessmentYear = assessmentYear;
    if (quarter && quarter !== "ALL") tracesWhere.quarter = quarter;

    const tracesSaved = prismaAny.tracesConversion?.findMany
      ? ((await prismaAny.tracesConversion.findMany({
          where: tracesWhere,
          select: { parsedData: true }
        })) as Array<{ parsedData: unknown }>)
      : [];

    if (tracesSaved.length) {
      const mappedRows: RecoRow[] = [];
      for (const record of tracesSaved) {
        const parsed = asJsonObject(record.parsedData);
        const deductees = asJsonArray(parsed?.deductees);
        for (const row of deductees) {
          const item = asJsonObject(row);
          if (!item) continue;
          const pan = asString(item.pan);
          const deducteeName = asString(item.deducteeName);
          const amount = asNumber(item["totalPaymentAmount"] || item["amountPaid"] || 0);
          const tds = asNumber(item["tdsAmount"] || item["totalTaxPaid"] || 0);
          mappedRows.push({ pan, deducteeName, amount, tds });
        }
      }
      return mappedRows;
    }

    // Fallback to legacy TRACES_CONSO upload table if no saved TRACES conversion data exists.
    const rows = prismaAny.tracesConsoTds?.findMany
      ? ((await prismaAny.tracesConsoTds.findMany({
          where: {
            companyId,
            ...(fromDate || toDate
              ? {
                  creditDate: { gte: fromDate ?? undefined, lte: toDate ?? undefined }
                }
              : {})
            ,
            ...periodFilters
          },
          select: { pan: true, deductorName: true, amountPaid: true, tdsDeducted: true }
        })) as Array<{ pan: string; deductorName: string | null; amountPaid: unknown; tdsDeducted: unknown }>)
      : [];
    return rows.map((row) => ({ pan: row.pan, deducteeName: row.deductorName ?? "", amount: parseDecimal(row.amountPaid), tds: parseDecimal(row.tdsDeducted) })) satisfies RecoRow[];
  }

  const rows = prismaAny.tdsPayableLedger?.findMany
    ? ((await prismaAny.tdsPayableLedger.findMany({
        where: {
          companyId,
          ...(fromDate || toDate
            ? {
                txnDate: { gte: fromDate ?? undefined, lte: toDate ?? undefined }
              }
            : {})
          ,
          ...periodFilters
        },
        select: { pan: true, vendorName: true, amountPaid: true, tdsPayable: true }
      })) as Array<{ pan: string | null; vendorName: string | null; amountPaid: unknown; tdsPayable: unknown }>)
    : [];

  return rows.map((row) => ({ pan: row.pan ?? "", deducteeName: row.vendorName ?? "", amount: parseDecimal(row.amountPaid), tds: parseDecimal(row.tdsPayable) })) satisfies RecoRow[];
}

function calcExpected(args: {
  amountPaid: number;
  pan: string;
  section: string;
  txnDate: Date | null;
  rules: Array<{
    section: string;
    ratePercent: Prisma.Decimal;
    thresholdAmount: Prisma.Decimal | null;
    noPanRatePercent: Prisma.Decimal | null;
    effectiveFrom: Date | null;
    effectiveTo: Date | null;
  }>;
  certs: Array<{
    pan: string;
    section: string | null;
    ratePercent: Prisma.Decimal;
    effectiveFrom: Date | null;
    effectiveTo: Date | null;
  }>;
}) {
  const normalizedPan = (args.pan ?? "").trim().toUpperCase();

  const cert = args.certs.find((c) => {
    if (c.pan.toUpperCase() !== normalizedPan) return false;
    if (c.section && c.section.toUpperCase() !== args.section.toUpperCase()) return false;
    return withinEffectiveWindow({ effectiveFrom: c.effectiveFrom, effectiveTo: c.effectiveTo }, args.txnDate);
  });

  const rule =
    args.rules
      .filter((r) => r.section.toUpperCase() === args.section.toUpperCase())
      .filter((r) => withinEffectiveWindow({ effectiveFrom: r.effectiveFrom, effectiveTo: r.effectiveTo }, args.txnDate))
      .sort((a, b) => (b.effectiveFrom?.getTime() ?? 0) - (a.effectiveFrom?.getTime() ?? 0))[0] ??
    null;

  if (!rule && !cert) return { expected: 0, noRule: true, used: "NONE" as const };

  const threshold = rule?.thresholdAmount ? parseDecimal(rule.thresholdAmount) : 0;
  if (threshold && args.amountPaid < threshold) return { expected: 0, noRule: false, used: "THRESHOLD" as const };

  const ratePercent = cert ? parseDecimal(cert.ratePercent) : parseDecimal(rule?.ratePercent);
  const noPanRatePercent = rule?.noPanRatePercent ? parseDecimal(rule.noPanRatePercent) : null;

  const panMissing = !normalizedPan || normalizedPan === "NA" || normalizedPan === "N/A";
  const finalRate = panMissing && noPanRatePercent !== null ? noPanRatePercent : ratePercent;
  const expected = Math.round(args.amountPaid * (finalRate / 100) * 100) / 100;

  return { expected, noRule: false, used: cert ? ("LOWER_DEDUCTION" as const) : ("MASTER" as const), panMissing };
}

function summarizeComparisons(items: Array<{ expected: number; actual: number; noRule: boolean; panMissing?: boolean }>, toleranceRupees: number) {
  let rows = 0;
  let totalActual = 0;
  let totalExpected = 0;
  let noRuleRows = 0;
  let missingPanRows = 0;
  let withinToleranceRows = 0;
  let overDeductRows = 0;
  let underDeductRows = 0;

  for (const it of items) {
    rows += 1;
    totalActual += it.actual;
    totalExpected += it.expected;
    if (it.noRule) noRuleRows += 1;
    if (it.panMissing) missingPanRows += 1;

    const diff = Math.round((it.actual - it.expected) * 100) / 100;
    if (Math.abs(diff) <= toleranceRupees) withinToleranceRows += 1;
    else if (diff > 0) overDeductRows += 1;
    else underDeductRows += 1;
  }

  const variance = Math.round((totalActual - totalExpected) * 100) / 100;
  const matchPct = rows ? Math.round((withinToleranceRows / rows) * 1000) / 10 : 0;

  return {
    rows,
    totalActual: Math.round(totalActual * 100) / 100,
    totalExpected: Math.round(totalExpected * 100) / 100,
    variance,
    noRuleRows,
    missingPanRows,
    withinToleranceRows,
    overDeductRows,
    underDeductRows,
    matchPct
  };
}

function deriveAssessmentYearFromFinancialYear(financialYear: string) {
  const m = String(financialYear).trim().match(/^(\d{4})-(\d{2})$/);
  if (!m) return null;
  const start = Number(m[1]);
  if (!Number.isFinite(start)) return null;
  const ayStart = start + 1;
  return `${ayStart}-${String((ayStart + 1) % 100).padStart(2, "0")}`;
}

function deriveFinancialYearFromAssessmentYear(assessmentYear: string) {
  const m = String(assessmentYear).trim().match(/^(\d{4})-(\d{2})$/);
  if (!m) return null;
  const ayStart = Number(m[1]);
  if (!Number.isFinite(ayStart)) return null;
  const fyStart = ayStart - 1;
  return `${fyStart}-${String(ayStart % 100).padStart(2, "0")}`;
}

tdsRouter.get(
  "/reco/pan-difference",
  requireAuth,
  requireCompany,
  asyncHandler(async (req, res) => {
    const company = (req as any).company as { companyId: string };

    const qSchema = z.object({
      leftSource: recoSourceSchema.default("BOOKS"),
      rightSource: recoSourceSchema.default("TRACES_CONSO"),
      fromDate: z.string().optional(),
      toDate: z.string().optional(),
      financialYear: z.string().regex(/^\d{4}-\d{2}$/).optional(),
      assessmentYear: z.string().regex(/^\d{4}-\d{2}$/).optional(),
      quarter: z.enum(["ALL", "Q1", "Q2", "Q3", "Q4"]).optional(),
      returnType: z.enum(["ALL", "24Q", "26Q", "27Q", "27EQ"]).optional(),
      limit: z.coerce.number().int().min(1).max(2000).default(500)
    });
    const q = qSchema.parse(req.query);

    const fromDate = q.fromDate ? new Date(q.fromDate) : null;
    const toDate = q.toDate ? new Date(q.toDate) : null;
    const derivedAyFromFy = q.financialYear ? deriveAssessmentYearFromFinancialYear(q.financialYear) : null;
    if (q.financialYear && q.assessmentYear && derivedAyFromFy && derivedAyFromFy !== q.assessmentYear) {
      return res.status(400).json({ message: `Financial Year ${q.financialYear} does not match Assessment Year ${q.assessmentYear}.` });
    }

    const [leftRows, rightRows] = await Promise.all([
      fetchRecoSourceRows({
        source: q.leftSource,
        companyId: company.companyId,
        fromDate,
        toDate,
        financialYear: q.financialYear,
        assessmentYear: q.assessmentYear,
        quarter: q.quarter,
        returnType: q.returnType
      }),
      fetchRecoSourceRows({
        source: q.rightSource,
        companyId: company.companyId,
        fromDate,
        toDate,
        financialYear: q.financialYear,
        assessmentYear: q.assessmentYear,
        quarter: q.quarter,
        returnType: q.returnType
      })
    ]);

    const leftByPan = mapRecoByPan(leftRows);
    const rightByPan = mapRecoByPan(rightRows);
    const allPans = new Set<string>([...leftByPan.keys(), ...rightByPan.keys()]);

    const rows = Array.from(allPans).map((pan) => {
      const left = leftByPan.get(pan) ?? { deducteeName: "", amount: 0, tds: 0, rowCount: 0 };
      const right = rightByPan.get(pan) ?? { deducteeName: "", amount: 0, tds: 0, rowCount: 0 };
      const differenceAmount = roundMoney(left.amount - right.amount);
      const differenceTds = roundMoney(left.tds - right.tds);
      return {
        pan,
        deducteeName: left.deducteeName || right.deducteeName || "",
        leftTotalAmount: roundMoney(left.amount),
        leftTotalTds: roundMoney(left.tds),
        rightTotalAmount: roundMoney(right.amount),
        rightTotalTds: roundMoney(right.tds),
        differenceAmount,
        differenceTds,
        leftRows: left.rowCount,
        rightRows: right.rowCount
      };
    });

    rows.sort((a, b) => Math.abs(b.differenceTds) - Math.abs(a.differenceTds) || Math.abs(b.differenceAmount) - Math.abs(a.differenceAmount));
    const limitedRows = rows.slice(0, q.limit);

    const leftTotalAmount = roundMoney(rows.reduce((sum, row) => sum + row.leftTotalAmount, 0));
    const rightTotalAmount = roundMoney(rows.reduce((sum, row) => sum + row.rightTotalAmount, 0));
    const differenceAmountTotal = roundMoney(leftTotalAmount - rightTotalAmount);
    const leftTotalTds = roundMoney(rows.reduce((sum, row) => sum + row.leftTotalTds, 0));
    const rightTotalTds = roundMoney(rows.reduce((sum, row) => sum + row.rightTotalTds, 0));
    const differenceTdsTotal = roundMoney(leftTotalTds - rightTotalTds);
    const positiveCount = rows.filter((row) => row.differenceTds > 0).length;
    const negativeCount = rows.filter((row) => row.differenceTds < 0).length;
    const zeroCount = rows.length - positiveCount - negativeCount;

    res.json({
      filters: {
        leftSource: q.leftSource,
        rightSource: q.rightSource,
        fromDate: q.fromDate ?? null,
        toDate: q.toDate ?? null,
        financialYear: q.financialYear ?? null,
        assessmentYear: q.assessmentYear ?? derivedAyFromFy ?? null,
        quarter: q.quarter ?? "ALL"
      },
      summary: {
        panCount: rows.length,
        leftTotalAmount,
        rightTotalAmount,
        differenceAmountTotal,
        leftTotalTds,
        rightTotalTds,
        differenceTdsTotal,
        positiveCount,
        negativeCount,
        zeroCount
      },
      rows: limitedRows
    });
  })
);

tdsRouter.get(
  "/applicable/summary",
  requireAuth,
  requireCompany,
  asyncHandler(async (req, res) => {
  const company = (req as any).company as { companyId: string };
  const prismaAny = prisma as any;

  const qSchema = z.object({
    fromDate: z.string().optional(),
    toDate: z.string().optional(),
    toleranceRupees: z.coerce.number().min(0).max(1000).default(10)
  });
  const q = qSchema.parse(req.query);

  const fromDate = q.fromDate ? new Date(q.fromDate) : null;
  const toDate = q.toDate ? new Date(q.toDate) : null;

  if (!prismaAny.applicabilityMaster || !prismaAny.lowerDeductionCertificate) {
    return res.status(501).json({ error: "PRISMA_CLIENT_OUTDATED", message: "Run Prisma migrate + generate for TDS module tables." });
  }

  const [rules, certs] = await Promise.all([
    prismaAny.applicabilityMaster.findMany({ where: { companyId: company.companyId } }) as Promise<any[]>,
    prismaAny.lowerDeductionCertificate.findMany({ where: { companyId: company.companyId } }) as Promise<any[]>
  ]);

  const books = await prisma.booksTds.findMany({
    where: {
      companyId: company.companyId,
      ...(fromDate || toDate
        ? {
            txnDate: { gte: fromDate ?? undefined, lte: toDate ?? undefined }
          }
        : {})
    },
    select: { id: true, pan: true, section: true, amountPaid: true, tdsDeducted: true, txnDate: true, periodKey: true }
  });

  const conso = prismaAny.tracesConsoTds?.findMany
    ? ((await prismaAny.tracesConsoTds.findMany({
        where: {
          companyId: company.companyId,
          ...(fromDate || toDate
            ? {
                creditDate: { gte: fromDate ?? undefined, lte: toDate ?? undefined }
              }
            : {})
        },
        select: { id: true, pan: true, section: true, amountPaid: true, tdsDeducted: true, creditDate: true, periodKey: true }
      })) as any[])
    : ([] as any[]);

  const booksComparisons = books.map((b) => {
    const expectedCalc = calcExpected({
      amountPaid: parseDecimal(b.amountPaid),
      pan: b.pan,
      section: b.section,
      txnDate: b.txnDate ?? null,
      rules,
      certs
    });
    return {
      expected: expectedCalc.expected,
      actual: parseDecimal(b.tdsDeducted),
      noRule: expectedCalc.noRule,
      panMissing: expectedCalc.panMissing
    };
  });

  const consoComparisons = conso.map((c: any) => {
    const expectedCalc = calcExpected({
      amountPaid: parseDecimal(c.amountPaid),
      pan: c.pan,
      section: c.section,
      txnDate: c.creditDate ?? null,
      rules,
      certs
    });
    return {
      expected: expectedCalc.expected,
      actual: parseDecimal(c.tdsDeducted),
      noRule: expectedCalc.noRule,
      panMissing: expectedCalc.panMissing
    };
  });

  res.json({
    period: { fromDate: q.fromDate ?? null, toDate: q.toDate ?? null, toleranceRupees: q.toleranceRupees },
    books: summarizeComparisons(booksComparisons, q.toleranceRupees),
    conso: summarizeComparisons(consoComparisons, q.toleranceRupees)
  });
  })
);

tdsRouter.post(
  "/ai/chat",
  requireAuth,
  asyncHandler(async (req, res) => {
    const bodySchema = z.object({
      message: z.string().min(1).max(5000),
      sources: z
        .array(
          z
            .object({
              title: z.string().optional(),
              kind: z.string().optional(),
              text: z.string().min(1).max(40000).optional(),
              fileName: z.string().max(256).optional(),
              mimeType: z.string().max(128).optional(),
              base64Data: z.string().min(1).max(20_000_000).optional()
            })
            .refine((s) => Boolean(s.text?.trim() || s.base64Data?.trim()), "Each source must include text or base64Data")
        )
        .max(20)
        .default([]),
      chatHistory: z
        .array(
          z.object({
            role: z.enum(["user", "assistant"]),
            text: z.string().min(1).max(5000)
          })
        )
        .max(40)
        .default([])
    });

    const input = bodySchema.parse(req.body);
    const result = await generateTdsAiRuleDraft({
      message: input.message,
      sources: input.sources,
      chatHistory: input.chatHistory
    });
    return res.json(result);
  })
);
