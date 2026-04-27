import { Router } from "express";
import multer from "multer";
import { z } from "zod";
import { prisma } from "../lib/prisma.js";
import { requireAuth } from "../middleware/auth.js";
import { requireCompany } from "../middleware/company.js";
import { asyncHandler } from "../utils/asyncHandler.js";
import { parseTracesTdsText } from "../lib/parser/tracesTdsParser.js";
import { toTracesWorkbookBuffer, toTracesDeducteeCsv } from "../lib/export/tracesConverterExport.js";

export const tracesConverterRouter = Router();

const upload = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: 20 * 1024 * 1024 }
});

function looksBinary(buffer: Buffer) {
  const sample = buffer.subarray(0, Math.min(buffer.length, 4096));
  if (!sample.length) return false;
  let suspicious = 0;
  for (let i = 0; i < sample.length; i += 1) {
    const value = sample[i];
    if (value === 0) return true;
    if (value < 7 || (value > 13 && value < 32)) suspicious += 1;
  }
  return suspicious / sample.length > 0.18;
}

const parsedPayloadSchema = z.object({
  fileHeader: z.any().nullable(),
  deductor: z.any().nullable(),
  challans: z.array(z.any()),
  deductees: z.array(z.any()),
  warnings: z.array(z.any()),
  summary: z.object({
    deductorName: z.string().nullable(),
    tan: z.string().nullable(),
    pan: z.string().nullable(),
    financialYear: z.string().nullable(),
    assessmentYear: z.string().nullable(),
    returnType: z.string().nullable(),
    quarter: z.string().nullable(),
    totalChallans: z.number(),
    totalDeductees: z.number(),
    totalTds: z.number()
  })
});

const savePayloadSchema = z.object({
  financialYear: z.string().regex(/^\d{4}-\d{2}$/),
  assessmentYear: z.string().regex(/^\d{4}-\d{2}$/),
  quarter: z.enum(["Q1", "Q2", "Q3", "Q4"]),
  returnType: z.enum(["24Q", "26Q", "27Q", "27EQ"]),
  sourceFileName: z.string().optional().nullable(),
  mode: z.enum(["overwrite", "append"]).optional(),
  parsed: parsedPayloadSchema
});

function mergeParsedResults(existing: any, incoming: any) {
  const prev = parsedPayloadSchema.parse(existing);
  const next = parsedPayloadSchema.parse(incoming);

  const challans = [...prev.challans, ...next.challans].map((row, index) => ({ ...row, recordNo: index + 1 }));
  const deductees = [...prev.deductees, ...next.deductees].map((row, index) => ({ ...row, recordNo: index + 1 }));
  const warnings = [...prev.warnings, ...next.warnings];

  return {
    ...next,
    challans,
    deductees,
    warnings,
    summary: {
      ...next.summary,
      totalChallans: challans.length,
      totalDeductees: deductees.length,
      totalTds: challans.reduce((sum, row) => sum + Number(row.totalAmount ?? 0), 0)
    }
  };
}

function metadataMismatches(parsed: any, meta: { financialYear: string; assessmentYear: string; quarter: string; returnType: string }) {
  const summary = parsed?.summary ?? {};
  const mismatches: string[] = [];
  if (summary.financialYear && summary.financialYear !== meta.financialYear) mismatches.push(`Financial Year mismatch: file has ${summary.financialYear} but selected ${meta.financialYear}`);
  if (summary.assessmentYear && summary.assessmentYear !== meta.assessmentYear) mismatches.push(`Assessment Year mismatch: file has ${summary.assessmentYear} but selected ${meta.assessmentYear}`);
  if (summary.quarter && summary.quarter !== meta.quarter) mismatches.push(`Quarter mismatch: file has ${summary.quarter} but selected ${meta.quarter}`);
  if (summary.returnType && summary.returnType !== meta.returnType) mismatches.push(`Return type mismatch: file has ${summary.returnType} but selected ${meta.returnType}`);
  return mismatches;
}

function quarterSortKey(quarter: string) {
  return ({ Q1: 1, Q2: 2, Q3: 3, Q4: 4 } as Record<string, number>)[quarter] ?? 99;
}

function mergeManyParsedResults(records: Array<{ parsedData: unknown }>) {
  const parsedRecords = records.map((record) => parsedPayloadSchema.parse(record.parsedData));
  if (!parsedRecords.length) return null;
  const merged = parsedRecords.reduce((acc, parsed) => mergeParsedResults(acc, parsed));
  return {
    ...merged,
    summary: {
      ...merged.summary,
      quarter: "ALL"
    }
  };
}

tracesConverterRouter.post(
  "/parse",
  requireAuth,
  requireCompany,
  upload.single("file"),
  asyncHandler(async (req, res) => {
    const file = req.file;
    if (!file) return res.status(400).json({ error: "FILE_REQUIRED", message: "Please upload a .tds file." });
    const extension = file.originalname.split(".").pop()?.toLowerCase() ?? "";
    if (!["tds", "txt"].includes(extension)) {
      return res.status(400).json({ error: "UNSUPPORTED_FILE", message: "Only .tds or .txt files are supported." });
    }

    if (looksBinary(file.buffer)) {
      return res.status(400).json({
        error: "UNSUPPORTED_FILE",
        message: "The uploaded file looks binary or compressed. Please upload a readable TRACES .tds text file."
      });
    }

    const content = file.buffer.toString("utf8");
    const parsed = parseTracesTdsText(content);
    res.json({ parsed, filename: file.originalname });
  })
);

tracesConverterRouter.post(
  "/export/xlsx",
  requireAuth,
  requireCompany,
  asyncHandler(async (req, res) => {
    const parsed = parsedPayloadSchema.parse(req.body);
    const buffer = await toTracesWorkbookBuffer(parsed as any);
    const today = new Date().toISOString().slice(0, 10);
    res.setHeader("Content-Type", "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet");
    res.setHeader("Content-Disposition", `attachment; filename=tds-converted-${today}.xlsx`);
    res.send(Buffer.from(buffer));
  })
);

tracesConverterRouter.post(
  "/export/csv",
  requireAuth,
  requireCompany,
  asyncHandler(async (req, res) => {
    const parsed = parsedPayloadSchema.parse(req.body);
    const csv = toTracesDeducteeCsv(parsed as any);
    const today = new Date().toISOString().slice(0, 10);
    res.setHeader("Content-Type", "text/csv; charset=utf-8");
    res.setHeader("Content-Disposition", `attachment; filename=tds-converted-${today}.csv`);
    res.send(csv);
  })
);

tracesConverterRouter.get(
  "/saved/latest",
  requireAuth,
  requireCompany,
  asyncHandler(async (req, res) => {
    const company = (req as any).company as { companyId: string };
    const schema = z.object({
      financialYear: z.string().optional(),
      assessmentYear: z.string().optional(),
      quarter: z.enum(["Q1", "Q2", "Q3", "Q4", "ALL"]).optional(),
      returnType: z.string().optional()
    });
    const query = schema.parse(req.query);
    const where: any = { companyId: company.companyId };
    if (query.financialYear) where.financialYear = query.financialYear;
    if (query.assessmentYear) where.assessmentYear = query.assessmentYear;
    if (query.returnType) where.returnType = query.returnType;

    if (query.quarter === "ALL") {
      const records = await prisma.tracesConversion.findMany({
        where,
        orderBy: [{ quarter: "asc" }, { updatedAt: "asc" }]
      });
      const ordered = [...records].sort((a, b) => quarterSortKey(a.quarter) - quarterSortKey(b.quarter));
      const parsedData = mergeManyParsedResults(ordered as any);
      if (!parsedData) return res.json({ record: null, records: [] });
      return res.json({
        record: {
          id: `merged-${company.companyId}-${query.financialYear ?? "any"}-${query.returnType ?? "any"}-ALL`,
          companyId: company.companyId,
          sourceFileName: "Consolidated saved records",
          financialYear: query.financialYear ?? null,
          assessmentYear: query.assessmentYear ?? null,
          quarter: "ALL",
          returnType: query.returnType ?? null,
          parsedData
        },
        records
      });
    }

    if (query.quarter) where.quarter = query.quarter;
    const record = await prisma.tracesConversion.findFirst({ where, orderBy: { updatedAt: "desc" } });
    res.json({ record, records: record ? [record] : [] });
  })
);

tracesConverterRouter.post(
  "/saved",
  requireAuth,
  requireCompany,
  asyncHandler(async (req, res) => {
    const user = (req as any).user as { id: string };
    const company = (req as any).company as { companyId: string };
    const body = savePayloadSchema.parse(req.body);
    const mismatches = metadataMismatches(body.parsed, body);
    if (mismatches.length) {
      return res.status(400).json({ error: "METADATA_MISMATCH", message: mismatches.join(" | "), mismatches });
    }

    const existing = await prisma.tracesConversion.findUnique({
      where: {
        companyId_financialYear_assessmentYear_quarter_returnType: {
          companyId: company.companyId,
          financialYear: body.financialYear,
          assessmentYear: body.assessmentYear,
          quarter: body.quarter,
          returnType: body.returnType
        }
      }
    });

    if (existing && !body.mode) {
      return res.status(409).json({
        error: "DUPLICATE",
        message: "A saved TRACES dataset already exists for this client and period.",
        existing
      });
    }

    const payload = body.mode === "append" && existing ? mergeParsedResults(existing.parsedData, body.parsed) : body.parsed;

    const record = existing
      ? await prisma.tracesConversion.update({
          where: { id: existing.id },
          data: {
            savedByUserId: user.id,
            sourceFileName: body.sourceFileName || existing.sourceFileName,
            parsedData: payload
          }
        })
      : await prisma.tracesConversion.create({
          data: {
            companyId: company.companyId,
            savedByUserId: user.id,
            sourceFileName: body.sourceFileName || null,
            financialYear: body.financialYear,
            assessmentYear: body.assessmentYear,
            quarter: body.quarter,
            returnType: body.returnType,
            parsedData: payload
          }
        });

    res.status(existing ? 200 : 201).json({ record, mode: existing ? body.mode ?? "overwrite" : "create" });
  })
);
