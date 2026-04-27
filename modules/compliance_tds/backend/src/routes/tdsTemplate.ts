import { Router } from "express";
import { z } from "zod";
import { prisma } from "../lib/prisma.js";
import { requireAuth } from "../middleware/auth.js";
import { requireCompany } from "../middleware/company.js";
import { asyncHandler } from "../utils/asyncHandler.js";

export const tdsTemplateRouter = Router();
const DEDUCTION_DATA_ACTION = "TDS_TEMPLATE_DEDUCTION_DETAILS";

const saveSchema = z.object({
  mode: z.enum(["overwrite", "append"]).optional(),
  sourceFileName: z.string().trim().max(300).optional().nullable(),
  approval: z
    .object({
      approved: z.boolean().optional(),
      notes: z.string().trim().max(2000).optional().nullable()
    })
    .optional(),
  rows: z.array(z.record(z.any())).max(200000)
});

const REQUIRED_COLUMNS = [
  "Deductee name",
  "PAN",
  "Section No",
  "Accounted Date",
  "Voucher Ref no",
  "Expense Head",
  "Invoice date",
  "Invoice number",
  "Taxable amount",
  "GST",
  "Others",
  "Total Invoice value",
  "TDS Rate",
  "TDS Amount",
  "Quarter"
] as const;

const FULL_TEMPLATE_COLUMNS = [
  "Sl no.",
  "Deductee name",
  "PAN",
  "Section",
  "Salary month, if applicable",
  "Accounted date",
  "Voucher ref no. of expense accrual, if any",
  "Ledger name (expense head in accounting software)",
  "Invoice date",
  "Invoice Number",
  "Taxable amount",
  "GST",
  "Others",
  "Total",
  "TDS rate",
  "Challan",
  "TDS amount calculated",
  "Round off (with reviewer approval)",
  "Super admin approval for higher deduction",
  "TDS amount considered for filing",
  "Date of Credit in Books / payment date (Whichever is earlier) for TDS filing",
  "Due Date",
  "Payment date",
  "Delay in Months",
  "Interest to be charged",
  "Section code as per challan",
  "Payment date as per challan check",
  "Salary unique id",
  "Remarks, if any",
  "Quarter",
  "Email Quarter",
  "Filing status",
  "Form type",
  "Email sent"
] as const;

const COLUMN_ALIASES: Record<(typeof REQUIRED_COLUMNS)[number], string[]> = {
  "Deductee name": ["Deductee name", "Deductee Name", "Deductee name / Employee name"],
  PAN: ["PAN", "Pan"],
  "Section No": ["Section No", "Section", "Section code as per challan"],
  "Accounted Date": ["Accounted Date", "Accounted date"],
  "Voucher Ref no": ["Voucher Ref no", "Voucher REf no", "Voucher ref no. of expense accrual, if any"],
  "Expense Head": ["Expense Head", "Ledger name (expense head in accounting software)"],
  "Invoice date": ["Invoice date", "Invoice Date"],
  "Invoice number": ["Invoice number", "INvoice number", "Invoice Number"],
  "Taxable amount": ["Taxable amount", "Taxable Amount"],
  GST: ["GST", "Gst"],
  Others: ["Others", "oTHERS"],
  "Total Invoice value": ["Total Invoice value", "TOTAL Invoice value", "Total"],
  "TDS Rate": ["TDS Rate", "TDS rate"],
  "TDS Amount": ["TDS Amount", "TDS amount considered for filing", "TDS amount calculated"],
  Quarter: ["Quarter", "Email Quarter"]
};

function normKey(value: string) {
  return value.toLowerCase().replace(/[^a-z0-9]+/g, " ").trim();
}

function normalizeValue(value: unknown) {
  if (value === null || value === undefined) return "";
  if (typeof value === "string") return value.trim();
  if (typeof value === "number" || typeof value === "boolean") return String(value);
  return String(value);
}

function normalizeRows(rows: Array<Record<string, unknown>>) {
  return rows.map((row) => {
    const baseColumns = Array.from(new Set<string>([...REQUIRED_COLUMNS, ...FULL_TEMPLATE_COLUMNS]));
    const output: Record<string, string> = Object.fromEntries(baseColumns.map((column) => [column, ""]));
    const entries = Object.entries(row).map(([key, value]) => [normKey(String(key ?? "")), normalizeValue(value)] as const);
    const requiredNormKeys = new Set<string>();
    for (const column of REQUIRED_COLUMNS) {
      requiredNormKeys.add(normKey(column));
      for (const alias of COLUMN_ALIASES[column] ?? [column]) requiredNormKeys.add(normKey(alias));
    }

    for (const column of REQUIRED_COLUMNS) {
      const aliases = (COLUMN_ALIASES[column] ?? [column]).map(normKey);
      const match = entries.find(([key]) => aliases.includes(key));
      output[column] = match?.[1] ?? "";
    }

    for (const [rawKey, rawValue] of Object.entries(row)) {
      const key = String(rawKey ?? "").trim();
      if (!key) continue;
      const keyNorm = normKey(key);
      if (requiredNormKeys.has(keyNorm)) continue;
      output[key] = normalizeValue(rawValue);
    }

    return output;
  }).filter((row) => Object.values(row).some((value) => value !== ""));
}

tdsTemplateRouter.get(
  "/deduction-details",
  requireAuth,
  requireCompany,
  asyncHandler(async (req, res) => {
    const company = (req as any).company as { companyId: string };
    const fy = typeof req.query.financialYear === "string" ? req.query.financialYear.trim() : "";
    const quarter = typeof req.query.quarter === "string" ? req.query.quarter.trim().toUpperCase() : "ALL";
    const returnType = typeof req.query.returnType === "string" ? req.query.returnType.trim() : "ALL";

    const record = await prisma.auditLog.findFirst({
      where: {
        companyId: company.companyId,
        action: DEDUCTION_DATA_ACTION
      },
      orderBy: { createdAt: "desc" }
    });

    if (!record) {
      return res.json({ record: null, rows: [], rowCount: 0 });
    }

    const meta = (record.meta ?? {}) as Record<string, unknown>;
    const allRows = Array.isArray(meta.rows) ? (meta.rows as Array<Record<string, unknown>>) : [];
    const sourceFileName = typeof meta.sourceFileName === "string" ? meta.sourceFileName : null;

    const rows = allRows.filter((row) => {
      const rowFy = String(row["FY (FILING)"] ?? row["FY"] ?? "").trim();
      const rowQuarter = String(row["Quarter"] ?? row["Email Quarter"] ?? "").trim().toUpperCase();
      if (fy && rowFy && rowFy !== fy) return false;
      if (quarter && quarter !== "ALL" && rowQuarter && rowQuarter !== quarter) return false;
      return true;
    });

    const rowCount = rows.length;
    return res.json({
      record: {
        id: record.id,
        sourceFileName,
        rowCount,
        createdAt: record.createdAt,
        updatedAt: record.createdAt
      },
      rows
    });
  })
);

tdsTemplateRouter.post(
  "/deduction-details/save",
  requireAuth,
  requireCompany,
  asyncHandler(async (req, res) => {
    const user = (req as any).user as { id: string };
    const company = (req as any).company as { companyId: string };
    const body = saveSchema.parse(req.body);
    const incomingRows = normalizeRows(body.rows as Array<Record<string, unknown>>);

    const existing = await prisma.auditLog.findFirst({
      where: {
        companyId: company.companyId,
        action: DEDUCTION_DATA_ACTION
      },
      orderBy: { createdAt: "desc" }
    });

    if (existing && !body.mode) {
      const existingMeta = (existing.meta ?? {}) as Record<string, unknown>;
      const existingRows = Array.isArray(existingMeta.rows) ? (existingMeta.rows as Array<Record<string, string>>) : [];
      return res.status(409).json({
        error: "DUPLICATE",
        message: "Deduction details already exist for this client. Choose overwrite or append.",
        existing: {
          id: existing.id,
          rowCount: existingRows.length,
          updatedAt: existing.createdAt,
          sourceFileName: typeof existingMeta.sourceFileName === "string" ? existingMeta.sourceFileName : null
        }
      });
    }

    const existingMeta = (existing?.meta ?? {}) as Record<string, unknown>;
    const existingRows = existing && Array.isArray(existingMeta.rows) ? (existingMeta.rows as Array<Record<string, string>>) : [];
    const mergedRows = existing && body.mode === "append" ? [...existingRows, ...incomingRows] : incomingRows;

    const record = await prisma.auditLog.create({
      data: {
        companyId: company.companyId,
        userId: user.id,
        action: DEDUCTION_DATA_ACTION,
        entityType: "TDS_TEMPLATE",
        meta: {
          sourceFileName: body.sourceFileName ?? (typeof existingMeta.sourceFileName === "string" ? existingMeta.sourceFileName : null),
          mode: existing ? body.mode ?? "overwrite" : "create",
          approvalNotes: body.approval?.notes ?? null,
          rowCount: mergedRows.length,
          rows: mergedRows
        }
      }
    });

    const savedMeta = (record.meta ?? {}) as Record<string, unknown>;

    return res.status(existing ? 200 : 201).json({
      mode: existing ? body.mode ?? "overwrite" : "create",
      record: {
        id: record.id,
        sourceFileName: typeof savedMeta.sourceFileName === "string" ? savedMeta.sourceFileName : null,
        rowCount: typeof savedMeta.rowCount === "number" ? savedMeta.rowCount : mergedRows.length,
        createdAt: record.createdAt,
        updatedAt: record.createdAt
      }
    });
  })
);
