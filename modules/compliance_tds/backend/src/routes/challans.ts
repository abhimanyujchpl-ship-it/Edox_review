import { Router } from "express";
import { randomUUID } from "crypto";
import fs from "fs";
import multer from "multer";
import path from "path";
import { z } from "zod";
import { prisma } from "../lib/prisma.js";
import { requireAuth } from "../middleware/auth.js";
import { requireCompany } from "../middleware/company.js";
import { requireRole } from "../middleware/rbac.js";
import { CompanyRole, Prisma, UploadSourceType, UploadStatus } from "@prisma/client";
import { asyncHandler } from "../utils/asyncHandler.js";
import { normalizePeriodKey, toDateOrNull } from "../utils/period.js";
import ExcelJS from "exceljs";
import { env } from "../config/env.js";
import { parseAndInsertRows } from "../services/uploadParser.js";
import {
  downloadChallanFileViaPlaywright,
  downloadPortalPaymentHistoryChallanViaPlaywright,
  fetchPortalPaymentHistoryViaPlaywright
} from "../services/challanPortalAutomation.js";

export const challansRouter = Router();

function ensureUploadDir(dir: string) {
  if (!fs.existsSync(dir)) fs.mkdirSync(dir, { recursive: true });
}

const storage = multer.diskStorage({
  destination: (_req, _file, cb) => {
    const dir = path.resolve(env.UPLOAD_DIR);
    ensureUploadDir(dir);
    cb(null, dir);
  },
  filename: (_req, file, cb) => {
    const safe = file.originalname.replace(/[^\w.\-]+/g, "_");
    cb(null, `${Date.now()}_${safe}`);
  }
});

const upload = multer({
  storage,
  limits: { fileSize: 25 * 1024 * 1024 }
});

function moneyCell(value: unknown) {
  return value ? parseFloat(String(value)) : 0;
}

function addWorkbookStyling(sheet: ExcelJS.Worksheet) {
  sheet.views = [{ state: "frozen", ySplit: 1 }];
  const headerRow = sheet.getRow(1);
  headerRow.height = 24;
  headerRow.font = { bold: true, color: { argb: "FFFFFFFF" } };
  headerRow.fill = {
    type: "pattern",
    pattern: "solid",
    fgColor: { argb: "FF123B6D" }
  };
  headerRow.alignment = { vertical: "middle", horizontal: "center", wrapText: true };
  sheet.eachRow((row, rowNumber) => {
    row.eachCell((cell) => {
      cell.border = {
        top: { style: "thin" },
        left: { style: "thin" },
        bottom: { style: "thin" },
        right: { style: "thin" }
      };
      if (rowNumber > 1) cell.alignment = { vertical: "middle", wrapText: true };
    });
  });
  sheet.autoFilter = {
    from: "A1",
    to: `${sheet.getColumn(sheet.columnCount).letter}${sheet.rowCount}`
  };
}

function buildChallanColumns() {
  return [
    { header: "Challan Serial No", key: "challanNo", width: 20 },
    { header: "Date of Challan", key: "challanDate", width: 15 },
    { header: "BSR Code", key: "bsrCode", width: 15 },
    { header: "Income Tax", key: "taxDeposited", width: 15 },
    { header: "Surcharge", key: "fee", width: 15 },
    { header: "Education Cess", key: "otherAmount", width: 16 },
    { header: "Interest", key: "interest", width: 15 },
    { header: "Others", key: "others", width: 14 },
    { header: "Total Amount", key: "totalAmount", width: 18 },
    { header: "Section", key: "section", width: 12 },
    { header: "Verification Result", key: "verificationResult", width: 22 },
    { header: "Interest Allocated to Quarter", key: "interestAllocatedQ", width: 25 },
    { header: "Other Allocated to Quarter", key: "otherAllocatedQ", width: 25 }
  ];
}

function applyIndianNumberFormatting(sheet: ExcelJS.Worksheet) {
  const numberColumns = ["D", "E", "F", "G", "H", "I"];
  numberColumns.forEach((column) => {
    sheet.getColumn(column).numFmt = "#,##,##0";
  });
}

function fileExtFromName(filename: string): ".csv" | ".xlsx" | ".xls" | null {
  const ext = path.extname(filename || "").toLowerCase();
  if (ext === ".csv" || ext === ".xlsx" || ext === ".xls") return ext;
  return null;
}

function fileExtFromContentType(contentType: string | null): ".csv" | ".xlsx" | ".xls" | null {
  if (!contentType) return null;
  const normalized = contentType.toLowerCase();
  if (normalized.includes("text/csv")) return ".csv";
  if (normalized.includes("application/vnd.ms-excel")) return ".xls";
  if (normalized.includes("application/vnd.openxmlformats-officedocument.spreadsheetml.sheet")) return ".xlsx";
  return null;
}

function normalizePortalValue(value: unknown): string | null {
  if (typeof value !== "string") return null;
  const normalized = value.replace(/\s+/g, " ").trim();
  return normalized || null;
}

function buildPortalSourceKey(row: {
  cin: string | null;
  bankReferenceNumber: string | null;
  assessmentYear: string | null;
  paymentType: string | null;
  amountText: string | null;
  paymentDateTimeText: string | null;
}) {
  return [
    normalizePortalValue(row.cin) ?? "",
    normalizePortalValue(row.bankReferenceNumber) ?? "",
    normalizePortalValue(row.assessmentYear) ?? "",
    normalizePortalValue(row.paymentType) ?? "",
    normalizePortalValue(row.amountText) ?? "",
    normalizePortalValue(row.paymentDateTimeText) ?? ""
  ]
    .join("|")
    .toUpperCase();
}

type PortalHistoryDbRow = {
  id: string;
  companyId: string;
  financialYear: string;
  sourceKey: string;
  cin: string | null;
  bankReferenceNumber: string | null;
  assessmentYear: string | null;
  paymentType: string | null;
  amount: Prisma.Decimal | null;
  paymentDateTime: Date | null;
  paymentDateTimeText: string | null;
  actionAvailable: boolean;
  updatedAt: Date;
};

function describePortalHistoryError(error: unknown) {
  const message = error instanceof Error ? error.message : "Portal payment history operation failed.";
  const normalized = message.toLowerCase();
  if (normalized.includes("portalpaymenthistory") && (normalized.includes("does not exist") || normalized.includes("relation"))) {
    return {
      status: 500,
      code: "PORTAL_HISTORY_TABLE_MISSING",
      message: "Portal payment history table is missing. Run backend Prisma migration, then retry sync."
    };
  }
  return {
    status: 400,
    code: "PORTAL_HISTORY_OPERATION_FAILED",
    message
  };
}

let portalHistoryTableReady = false;
async function ensurePortalPaymentHistoryTable() {
  if (portalHistoryTableReady) return;
  await prisma.$executeRawUnsafe(`
    CREATE TABLE IF NOT EXISTS "PortalPaymentHistory" (
      "id" TEXT NOT NULL,
      "companyId" TEXT NOT NULL,
      "financialYear" TEXT NOT NULL,
      "sourceKey" TEXT NOT NULL,
      "cin" TEXT,
      "bankReferenceNumber" TEXT,
      "assessmentYear" TEXT,
      "paymentType" TEXT,
      "amount" DECIMAL(15,2),
      "paymentDateTime" TIMESTAMP(3),
      "paymentDateTimeText" TEXT,
      "actionAvailable" BOOLEAN NOT NULL DEFAULT true,
      "rawRow" JSONB,
      "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
      "updatedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
      CONSTRAINT "PortalPaymentHistory_pkey" PRIMARY KEY ("id")
    );
  `);
  await prisma.$executeRawUnsafe(`
    CREATE UNIQUE INDEX IF NOT EXISTS "PortalPaymentHistory_companyId_financialYear_sourceKey_key"
    ON "PortalPaymentHistory" ("companyId", "financialYear", "sourceKey");
  `);
  await prisma.$executeRawUnsafe(`
    CREATE INDEX IF NOT EXISTS "PortalPaymentHistory_companyId_financialYear_paymentDateTime_idx"
    ON "PortalPaymentHistory" ("companyId", "financialYear", "paymentDateTime");
  `);
  await prisma.$executeRawUnsafe(`
    DO $$
    BEGIN
      IF NOT EXISTS (
        SELECT 1
        FROM pg_constraint
        WHERE conname = 'PortalPaymentHistory_companyId_fkey'
      ) THEN
        ALTER TABLE "PortalPaymentHistory"
        ADD CONSTRAINT "PortalPaymentHistory_companyId_fkey"
        FOREIGN KEY ("companyId") REFERENCES "Company"("id") ON DELETE CASCADE ON UPDATE CASCADE;
      END IF;
    END $$;
  `);
  portalHistoryTableReady = true;
}

async function processChallanImportFile(args: {
  companyId: string;
  userId: string;
  filePath: string;
  filename: string;
  successAction: string;
  failureAction: string;
  extraMeta?: Record<string, unknown>;
}) {
  const batch = await prisma.uploadBatch.create({
    data: {
      companyId: args.companyId,
      userId: args.userId,
      sourceType: UploadSourceType.CHALLANS,
      filename: args.filename,
      status: UploadStatus.PROCESSING
    }
  });

  try {
    const { inserted, total } = await parseAndInsertRows({
      sourceType: UploadSourceType.CHALLANS,
      companyId: args.companyId,
      uploadBatchId: batch.id,
      filePath: args.filePath
    });

    const updated = await prisma.uploadBatch.update({
      where: { id: batch.id },
      data: {
        status: UploadStatus.COMPLETED,
        rowsTotal: total,
        rowsInserted: inserted
      }
    });

    await prisma.auditLog.create({
      data: {
        companyId: args.companyId,
        userId: args.userId,
        action: args.successAction,
        entityType: "UploadBatch",
        entityId: batch.id,
        meta: {
          sourceType: "CHALLANS",
          filename: args.filename,
          total,
          inserted,
          ...(args.extraMeta ?? {})
        }
      }
    });

    return { batch: updated, total, inserted };
  } catch (e) {
    const message = e instanceof Error ? e.message : "Import failed";
    await prisma.uploadBatch.update({
      where: { id: batch.id },
      data: {
        status: UploadStatus.FAILED,
        errorMessage: message
      }
    });
    await prisma.auditLog.create({
      data: {
        companyId: args.companyId,
        userId: args.userId,
        action: args.failureAction,
        entityType: "UploadBatch",
        entityId: batch.id,
        meta: {
          sourceType: "CHALLANS",
          filename: args.filename,
          error: message,
          ...(args.extraMeta ?? {})
        }
      }
    });
    throw new Error(message);
  }
}

async function fetchPortalChallanFile(args: {
  financialYear: string;
  username: string;
  password: string;
  portalUrl?: string;
  showBrowser?: boolean;
}) {
  if (env.CHALLAN_PORTAL_AUTOMATION_MODE === "playwright") {
    return downloadChallanFileViaPlaywright({
      loginUrl: args.portalUrl || env.CHALLAN_PORTAL_LOGIN_URL,
      userId: args.username,
      password: args.password,
      financialYear: args.financialYear,
      headless: args.showBrowser ? false : env.CHALLAN_PORTAL_HEADLESS === "true",
      timeoutMs: env.CHALLAN_PORTAL_TIMEOUT_MS
    });
  }

  if (!env.CHALLAN_PORTAL_BRIDGE_URL) {
    throw new Error("Portal bridge is not configured. Set CHALLAN_PORTAL_BRIDGE_URL in backend env.");
  }

  const bridgeHeaders: Record<string, string> = {
    "Content-Type": "application/json"
  };
  if (env.CHALLAN_PORTAL_BRIDGE_TOKEN) {
    bridgeHeaders.Authorization = `Bearer ${env.CHALLAN_PORTAL_BRIDGE_TOKEN}`;
  }

  const bridgeRes = await fetch(env.CHALLAN_PORTAL_BRIDGE_URL, {
    method: "POST",
    headers: bridgeHeaders,
    body: JSON.stringify({
      financialYear: args.financialYear,
      username: args.username,
      password: args.password,
      portalUrl: args.portalUrl
    })
  });

  if (!bridgeRes.ok) {
    let details = `Bridge request failed (${bridgeRes.status})`;
    try {
      const json = await bridgeRes.json() as { message?: unknown };
      details = typeof json.message === "string" ? json.message : details;
    } catch {
      // Keep generic error message.
    }
    throw new Error(details);
  }

  const contentType = bridgeRes.headers.get("content-type");
  if (contentType?.includes("application/json")) {
    const payload = await bridgeRes.json() as {
      filename?: string;
      fileBase64?: string;
      mimeType?: string;
      downloadUrl?: string;
    };

    if (payload.fileBase64) {
      const buffer = Buffer.from(payload.fileBase64, "base64");
      const ext = fileExtFromName(payload.filename || "") || fileExtFromContentType(payload.mimeType ?? null) || ".xlsx";
      return {
        buffer,
        filename: payload.filename || `challan_${args.financialYear}${ext}`
      };
    }

    if (payload.downloadUrl) {
      const fileRes = await fetch(payload.downloadUrl);
      if (!fileRes.ok) throw new Error(`Failed to download challan file (${fileRes.status})`);
      const arrayBuffer = await fileRes.arrayBuffer();
      const buffer = Buffer.from(arrayBuffer);
      const ext = fileExtFromName(payload.filename || "") || fileExtFromContentType(fileRes.headers.get("content-type")) || ".xlsx";
      return {
        buffer,
        filename: payload.filename || `challan_${args.financialYear}${ext}`
      };
    }

    throw new Error("Bridge response missing file content.");
  }

  const arrayBuffer = await bridgeRes.arrayBuffer();
  const buffer = Buffer.from(arrayBuffer);
  const ext = fileExtFromContentType(contentType) || ".xlsx";
  return {
    buffer,
    filename: `challan_${args.financialYear}${ext}`
  };
}

async function fetchPortalPaymentHistory(args: {
  financialYear: string;
  username: string;
  password: string;
  portalUrl?: string;
  showBrowser?: boolean;
}) {
  if (env.CHALLAN_PORTAL_AUTOMATION_MODE !== "playwright") {
    throw new Error("Portal payment history sync is currently supported only in playwright automation mode.");
  }

  return fetchPortalPaymentHistoryViaPlaywright({
    loginUrl: args.portalUrl || env.CHALLAN_PORTAL_LOGIN_URL,
    userId: args.username,
    password: args.password,
    financialYear: args.financialYear,
    headless: args.showBrowser ? false : env.CHALLAN_PORTAL_HEADLESS === "true",
    timeoutMs: env.CHALLAN_PORTAL_TIMEOUT_MS
  });
}

function resolvePortalAuth(input: { username?: string; password?: string; portalUrl?: string }) {
  const username = input.username?.trim() || env.IT_USER_ID?.trim() || "";
  const password = input.password || env.IT_PASSWORD || "";
  const portalUrl = input.portalUrl || env.IT_LOGIN_URL || env.CHALLAN_PORTAL_LOGIN_URL;

  if (!username) {
    throw new Error("Portal username is required. Provide it in request or set IT_USER_ID in backend .env.");
  }
  if (!password) {
    throw new Error("Portal password is required. Provide it in request or set IT_PASSWORD in backend .env.");
  }

  return { username, password, portalUrl };
}

function resolveFinancialYear(input?: string) {
  return input || env.IT_FINANCIAL_YEAR || `${new Date().getFullYear()}-${String(new Date().getFullYear() + 1).slice(-2)}`;
}

async function syncPortalPaymentHistoryToDb(args: {
  companyId: string;
  financialYear: string;
  rows: Array<{
    cin: string | null;
    bankReferenceNumber: string | null;
    assessmentYear: string | null;
    paymentType: string | null;
    amountText: string | null;
    amount: number | null;
    paymentDateTimeIso: string | null;
    paymentDateTimeText: string | null;
    actionAvailable: boolean;
  }>;
}) {
  await ensurePortalPaymentHistoryTable();
  let upserted = 0;
  for (const row of args.rows) {
    const sourceKey = buildPortalSourceKey({
      cin: row.cin,
      bankReferenceNumber: row.bankReferenceNumber,
      assessmentYear: row.assessmentYear,
      paymentType: row.paymentType,
      amountText: row.amountText,
      paymentDateTimeText: row.paymentDateTimeText
    });
    if (!sourceKey) continue;

    const amountValue = typeof row.amount === "number" && Number.isFinite(row.amount) ? row.amount : null;
    const paymentDateTime = row.paymentDateTimeIso ? toDateOrNull(row.paymentDateTimeIso) : null;

    await prisma.$executeRaw(
      Prisma.sql`
        INSERT INTO "PortalPaymentHistory" (
          "id",
          "companyId",
          "financialYear",
          "sourceKey",
          "cin",
          "bankReferenceNumber",
          "assessmentYear",
          "paymentType",
          "amount",
          "paymentDateTime",
          "paymentDateTimeText",
          "actionAvailable",
          "rawRow",
          "createdAt",
          "updatedAt"
        ) VALUES (
          ${randomUUID()},
          ${args.companyId},
          ${args.financialYear},
          ${sourceKey},
          ${normalizePortalValue(row.cin)},
          ${normalizePortalValue(row.bankReferenceNumber)},
          ${normalizePortalValue(row.assessmentYear)},
          ${normalizePortalValue(row.paymentType)},
          ${amountValue == null ? null : String(amountValue)},
          ${paymentDateTime},
          ${normalizePortalValue(row.paymentDateTimeText)},
          ${row.actionAvailable},
          ${row as unknown as Prisma.JsonObject},
          NOW(),
          NOW()
        )
        ON CONFLICT ("companyId", "financialYear", "sourceKey")
        DO UPDATE SET
          "cin" = EXCLUDED."cin",
          "bankReferenceNumber" = EXCLUDED."bankReferenceNumber",
          "assessmentYear" = EXCLUDED."assessmentYear",
          "paymentType" = EXCLUDED."paymentType",
          "amount" = EXCLUDED."amount",
          "paymentDateTime" = EXCLUDED."paymentDateTime",
          "paymentDateTimeText" = EXCLUDED."paymentDateTimeText",
          "actionAvailable" = EXCLUDED."actionAvailable",
          "rawRow" = EXCLUDED."rawRow",
          "updatedAt" = NOW()
      `
    );
    upserted += 1;
  }

  return { totalRows: args.rows.length, upserted };
}

challansRouter.get(
  "/",
  requireAuth,
  requireCompany,
  asyncHandler(async (req, res) => {
    const company = (req as any).company as { companyId: string };
    const schema = z.object({
      page: z.coerce.number().int().min(1).default(1),
      limit: z.coerce.number().int().min(1).max(100).default(50),
      search: z.string().optional(),
      challanNo: z.string().optional(),
      section: z.string().optional(),
      bsrCode: z.string().optional(),
      verificationResult: z.string().optional()
    });
    const { page, limit, search, challanNo, section, bsrCode, verificationResult } = schema.parse(req.query);
    const skip = (page - 1) * limit;

    const where: any = { companyId: company.companyId };
    if (search) {
      where.OR = [
        { challanNo: { contains: search, mode: "insensitive" } },
        { bsrCode: { contains: search, mode: "insensitive" } },
        { section: { contains: search, mode: "insensitive" } }
      ];
    }
    if (challanNo) where.challanNo = { contains: challanNo, mode: "insensitive" };
    if (section) where.section = { contains: section, mode: "insensitive" };
    if (bsrCode) where.bsrCode = { contains: bsrCode, mode: "insensitive" };
    if (verificationResult) where.verificationResult = { contains: verificationResult, mode: "insensitive" };

    const [challans, total] = await Promise.all([
      prisma.challan.findMany({ where, skip, take: limit, orderBy: { challanDate: "desc" } }),
      prisma.challan.count({ where })
    ]);

    res.json({ challans, total, page, limit });
  })
);

challansRouter.get(
  "/export/template",
  requireAuth,
  requireCompany,
  asyncHandler(async (_req, res) => {
    const workbook = new ExcelJS.Workbook();
    const sheet = workbook.addWorksheet("Challan Template");

    sheet.columns = buildChallanColumns();
    applyIndianNumberFormatting(sheet);

    sheet.addRow({
      challanNo: "12345",
      challanDate: "2024-01-15",
      taxDeposited: 50000,
      bsrCode: "0123456",
      fee: 500,
      otherAmount: 200,
      interest: 300,
      others: 0,
      totalAmount: 51000,
      section: "194C",
      verificationResult: "Verified",
      interestAllocatedQ: "Q4-2024",
      otherAllocatedQ: "Q4-2024"
    });
    addWorkbookStyling(sheet);

    res.setHeader("Content-Type", "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet");
    res.setHeader("Content-Disposition", "attachment; filename=Challan_Template.xlsx");
    await workbook.xlsx.write(res);
    res.end();
  })
);

challansRouter.get(
  "/export/data",
  requireAuth,
  requireCompany,
  asyncHandler(async (req, res) => {
    const company = (req as any).company as { companyId: string };
    const challans = await prisma.challan.findMany({
      where: { companyId: company.companyId },
      orderBy: { challanDate: "desc" }
    });

    const workbook = new ExcelJS.Workbook();
    const sheet = workbook.addWorksheet("Challan Data");
    sheet.columns = buildChallanColumns();
    applyIndianNumberFormatting(sheet);

    challans.forEach((challan) => {
      sheet.addRow({
        challanNo: challan.challanNo,
        challanDate: challan.challanDate ? new Date(challan.challanDate).toISOString().split('T')[0] : "",
        taxDeposited: moneyCell(challan.taxDeposited),
        fee: moneyCell(challan.fee),
        otherAmount: moneyCell(challan.otherAmount),
        interest: moneyCell(challan.interest),
        others: 0,
        totalAmount: moneyCell(challan.totalAmount),
        bsrCode: challan.bsrCode || "",
        section: challan.section || "",
        verificationResult: challan.verificationResult || "",
        interestAllocatedQ: challan.interestAllocatedQ || "",
        otherAllocatedQ: challan.otherAllocatedQ || ""
      });
    });
    addWorkbookStyling(sheet);

    res.setHeader("Content-Type", "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet");
    res.setHeader("Content-Disposition", `attachment; filename=Challan_Data_${new Date().toISOString().split('T')[0]}.xlsx`);
    await workbook.xlsx.write(res);
    res.end();
  })
);

challansRouter.get(
  "/portal/payment-history",
  requireAuth,
  requireCompany,
  asyncHandler(async (req, res) => {
    const company = (req as any).company as { companyId: string };
    const schema = z.object({
      financialYear: z.string().regex(/^\d{4}-\d{2}$/)
    });
    const { financialYear } = schema.parse(req.query);

    try {
      await ensurePortalPaymentHistoryTable();
      const rows = await prisma.$queryRaw<PortalHistoryDbRow[]>(
        Prisma.sql`
          SELECT
            "id",
            "companyId",
            "financialYear",
            "sourceKey",
            "cin",
            "bankReferenceNumber",
            "assessmentYear",
            "paymentType",
            "amount",
            "paymentDateTime",
            "paymentDateTimeText",
            "actionAvailable",
            "updatedAt"
          FROM "PortalPaymentHistory"
          WHERE "companyId" = ${company.companyId}
            AND "financialYear" = ${financialYear}
          ORDER BY "paymentDateTime" DESC NULLS LAST, "updatedAt" DESC
        `
      );
      res.json({ rows, total: rows.length, financialYear });
    } catch (error) {
      const mapped = describePortalHistoryError(error);
      res.status(mapped.status).json({ error: mapped.code, message: mapped.message });
    }
  })
);

challansRouter.post(
  "/portal/payment-history/sync",
  requireAuth,
  requireCompany,
  requireRole(CompanyRole.ACCOUNTANT),
  asyncHandler(async (req, res) => {
    const user = (req as any).user as { id: string };
    const company = (req as any).company as { companyId: string };
    const schema = z.object({
      financialYear: z.string().regex(/^\d{4}-\d{2}$/).optional(),
      username: z.string().min(1).max(120).optional(),
      password: z.string().min(1).max(256).optional(),
      portalUrl: z.string().url().optional(),
      showBrowser: z.boolean().optional().default(false)
    });
    const raw = schema.parse(req.body);
    const financialYear = resolveFinancialYear(raw.financialYear);
    const auth = resolvePortalAuth(raw);

    try {
      await ensurePortalPaymentHistoryTable();
      const portalRows = await fetchPortalPaymentHistory({
        financialYear,
        username: auth.username,
        password: auth.password,
        portalUrl: auth.portalUrl,
        showBrowser: raw.showBrowser
      });

      const synced = await syncPortalPaymentHistoryToDb({
        companyId: company.companyId,
        financialYear,
        rows: portalRows
      });

      await prisma.auditLog.create({
        data: {
          companyId: company.companyId,
          userId: user.id,
          action: "CHALLAN_PORTAL_HISTORY_SYNCED",
          entityType: "PortalPaymentHistory",
          entityId: `FY-${financialYear}`,
          meta: { financialYear, totalRows: synced.totalRows, upserted: synced.upserted }
        }
      });

      res.status(201).json({
        financialYear,
        ...synced,
        source: "playwright"
      });
    } catch (error) {
      const mapped = describePortalHistoryError(error);
      res.status(mapped.status).json({ error: mapped.code, message: mapped.message });
    }
  })
);

challansRouter.post(
  "/portal/payment-history/:id/download",
  requireAuth,
  requireCompany,
  requireRole(CompanyRole.ACCOUNTANT),
  asyncHandler(async (req, res) => {
    const company = (req as any).company as { companyId: string };
    const schema = z.object({
      id: z.string().uuid()
    });
    const bodySchema = z.object({
      username: z.string().min(1).max(120).optional(),
      password: z.string().min(1).max(256).optional(),
      portalUrl: z.string().url().optional(),
      showBrowser: z.boolean().optional().default(false)
    });
    const { id } = schema.parse(req.params);
    const body = bodySchema.parse(req.body);
    const auth = resolvePortalAuth(body);

    try {
      await ensurePortalPaymentHistoryTable();
      const rows = await prisma.$queryRaw<PortalHistoryDbRow[]>(
        Prisma.sql`
          SELECT
            "id",
            "companyId",
            "financialYear",
            "sourceKey",
            "cin",
            "bankReferenceNumber",
            "assessmentYear",
            "paymentType",
            "amount",
            "paymentDateTime",
            "paymentDateTimeText",
            "actionAvailable",
            "updatedAt"
          FROM "PortalPaymentHistory"
          WHERE "id" = ${id}
            AND "companyId" = ${company.companyId}
          LIMIT 1
        `
      );
      const row = rows[0];
      if (!row) return res.status(404).json({ error: "NOT_FOUND", message: "Payment history row not found." });

      const file = await downloadPortalPaymentHistoryChallanViaPlaywright({
        loginUrl: auth.portalUrl,
        userId: auth.username,
        password: auth.password,
        financialYear: row.financialYear,
        headless: body.showBrowser ? false : env.CHALLAN_PORTAL_HEADLESS === "true",
        timeoutMs: env.CHALLAN_PORTAL_TIMEOUT_MS,
        cin: row.cin,
        bankReferenceNumber: row.bankReferenceNumber
      });

      const downloadName = file.filename || `portal_challan_${row.financialYear}.pdf`;
      res.setHeader("Content-Type", file.mimeType || "application/octet-stream");
      res.setHeader("Content-Disposition", `attachment; filename=\"${downloadName.replace(/\"/g, "")}\"`);
      res.send(file.buffer);
    } catch (error) {
      const mapped = describePortalHistoryError(error);
      res.status(mapped.status).json({ error: mapped.code, message: mapped.message });
    }
  })
);

challansRouter.get(
  "/:id",
  requireAuth,
  requireCompany,
  asyncHandler(async (req, res) => {
    const company = (req as any).company as { companyId: string };
    const schema = z.object({ id: z.string().uuid() });
    const { id } = schema.parse(req.params);

    const challan = await prisma.challan.findFirst({
      where: { id, companyId: company.companyId },
      include: { uploadBatch: true }
    });

    if (!challan) return res.status(404).json({ error: "NOT_FOUND" });
    res.json({ challan });
  })
);

challansRouter.post(
  "/",
  requireAuth,
  requireCompany,
  requireRole(CompanyRole.ACCOUNTANT),
  asyncHandler(async (req, res) => {
    const user = (req as any).user as { id: string };
    const company = (req as any).company as { companyId: string };
    
    const schema = z.object({
      challanNo: z.string().min(1),
      challanDate: z.string().optional().nullable(),
      section: z.string().optional().nullable(),
      taxDeposited: z.string().or(z.number()),
      interest: z.string().or(z.number()).optional().nullable(),
      fee: z.string().or(z.number()).optional().nullable(),
      otherAmount: z.string().or(z.number()).optional().nullable(),
      totalAmount: z.string().or(z.number()),
      bsrCode: z.string().optional().nullable(),
      verificationResult: z.string().optional().nullable(),
      interestAllocatedQ: z.string().optional().nullable(),
      otherAllocatedQ: z.string().optional().nullable()
    });

    const data = schema.parse(req.body);
    const challanDate = toDateOrNull(data.challanDate);
    const periodKey = normalizePeriodKey({ date: challanDate });
    const uploadBatch = await prisma.uploadBatch.create({
      data: {
        companyId: company.companyId,
        userId: user.id,
        sourceType: UploadSourceType.CHALLANS,
        filename: "Manual Challan Entry",
        status: UploadStatus.COMPLETED,
        rowsTotal: 1,
        rowsInserted: 1
      }
    });

    const challan = await prisma.challan.create({
      data: {
        companyId: company.companyId,
        uploadBatchId: uploadBatch.id,
        challanNo: data.challanNo,
        challanDate,
        section: data.section || null,
        taxDeposited: String(data.taxDeposited),
        interest: data.interest ? String(data.interest) : null,
        fee: data.fee ? String(data.fee) : null,
        otherAmount: data.otherAmount ? String(data.otherAmount) : null,
        totalAmount: String(data.totalAmount),
        bsrCode: data.bsrCode || null,
        verificationResult: data.verificationResult || null,
        interestAllocatedQ: data.interestAllocatedQ || null,
        otherAllocatedQ: data.otherAllocatedQ || null,
        periodKey,
        rawRow: data
      }
    });

    await prisma.auditLog.create({
      data: {
        companyId: company.companyId,
        userId: user.id,
        action: "CHALLAN_CREATED",
        entityType: "Challan",
        entityId: challan.id,
        meta: { challanNo: data.challanNo }
      }
    });

    res.status(201).json({ challan });
  })
);

challansRouter.post(
  "/import",
  requireAuth,
  requireCompany,
  requireRole(CompanyRole.ACCOUNTANT),
  upload.single("file"),
  asyncHandler(async (req, res) => {
    const user = (req as any).user as { id: string };
    const company = (req as any).company as { companyId: string };

    if (!req.file) return res.status(400).json({ error: "FILE_REQUIRED" });

    try {
      const result = await processChallanImportFile({
        companyId: company.companyId,
        userId: user.id,
        filePath: req.file.path,
        filename: req.file.originalname,
        successAction: "CHALLAN_IMPORTED",
        failureAction: "CHALLAN_IMPORT_FAILED"
      });
      res.status(201).json(result);
    } catch (e) {
      const message = e instanceof Error ? e.message : "Import failed";
      res.status(400).json({ error: "IMPORT_FAILED", message });
    }
  })
);

challansRouter.post(
  "/portal/auto-import",
  requireAuth,
  requireCompany,
  requireRole(CompanyRole.ACCOUNTANT),
  asyncHandler(async (req, res) => {
    const user = (req as any).user as { id: string };
    const company = (req as any).company as { companyId: string };
    const schema = z.object({
      financialYear: z.string().regex(/^\d{4}-\d{2}$/).optional(),
      username: z.string().min(1).max(120).optional(),
      password: z.string().min(1).max(256).optional(),
      portalUrl: z.string().url().optional(),
      showBrowser: z.boolean().optional().default(false)
    });
    const raw = schema.parse(req.body);
    const financialYear = resolveFinancialYear(raw.financialYear);
    const auth = resolvePortalAuth(raw);

    const uploadDir = path.resolve(env.UPLOAD_DIR);
    ensureUploadDir(uploadDir);
    let tempFilePath: string | null = null;

    try {
      let paymentHistorySync: { totalRows: number; upserted: number } | null = null;
      let paymentHistorySyncError: string | null = null;
      try {
        const portalRows = await fetchPortalPaymentHistory({
          financialYear,
          username: auth.username,
          password: auth.password,
          portalUrl: auth.portalUrl,
          showBrowser: raw.showBrowser
        });
        paymentHistorySync = await syncPortalPaymentHistoryToDb({
          companyId: company.companyId,
          financialYear,
          rows: portalRows
        });
      } catch (historyErr) {
        paymentHistorySyncError = historyErr instanceof Error ? historyErr.message : "Payment history sync failed";
      }

      const portalFile = await fetchPortalChallanFile({
        financialYear,
        username: auth.username,
        password: auth.password,
        portalUrl: auth.portalUrl,
        showBrowser: raw.showBrowser
      });

      const ext = fileExtFromName(portalFile.filename) || ".xlsx";
      const fileName = `portal_challan_${financialYear}_${randomUUID()}${ext}`;
      tempFilePath = path.join(uploadDir, fileName);
      await fs.promises.writeFile(tempFilePath, portalFile.buffer);

      const result = await processChallanImportFile({
        companyId: company.companyId,
        userId: user.id,
        filePath: tempFilePath,
        filename: portalFile.filename,
        successAction: "CHALLAN_PORTAL_IMPORTED",
        failureAction: "CHALLAN_PORTAL_IMPORT_FAILED",
        extraMeta: { financialYear }
      });

      res.status(201).json({
        ...result,
        source: env.CHALLAN_PORTAL_AUTOMATION_MODE === "playwright" ? "playwright" : "portal-bridge",
        financialYear,
        paymentHistorySync,
        paymentHistorySyncError
      });
    } catch (e) {
      const message = e instanceof Error ? e.message : "Portal import failed";
      await prisma.auditLog.create({
        data: {
          companyId: company.companyId,
          userId: user.id,
          action: "CHALLAN_PORTAL_IMPORT_FAILED",
          entityType: "PortalIntegration",
          entityId: `FY-${financialYear}`,
          meta: { financialYear, error: message }
        }
      });
      res.status(400).json({ error: "PORTAL_IMPORT_FAILED", message });
    } finally {
      if (tempFilePath) {
        await fs.promises.rm(tempFilePath, { force: true }).catch(() => undefined);
      }
    }
  })
);

challansRouter.put(
  "/:id",
  requireAuth,
  requireCompany,
  requireRole(CompanyRole.ACCOUNTANT),
  asyncHandler(async (req, res) => {
    const user = (req as any).user as { id: string };
    const company = (req as any).company as { companyId: string };
    const { id } = z.object({ id: z.string().uuid() }).parse(req.params);

    const existing = await prisma.challan.findFirst({
      where: { id, companyId: company.companyId }
    });
    if (!existing) return res.status(404).json({ error: "NOT_FOUND" });

    const schema = z.object({
      challanNo: z.string().min(1).optional(),
      challanDate: z.string().optional().nullable(),
      section: z.string().optional().nullable(),
      taxDeposited: z.string().or(z.number()).optional(),
      interest: z.string().or(z.number()).optional().nullable(),
      fee: z.string().or(z.number()).optional().nullable(),
      otherAmount: z.string().or(z.number()).optional().nullable(),
      totalAmount: z.string().or(z.number()).optional(),
      bsrCode: z.string().optional().nullable(),
      verificationResult: z.string().optional().nullable(),
      interestAllocatedQ: z.string().optional().nullable(),
      otherAllocatedQ: z.string().optional().nullable()
    });

    const data = schema.parse(req.body);
    const challanDate = data.challanDate !== undefined ? toDateOrNull(data.challanDate) : existing.challanDate;
    const periodKey = normalizePeriodKey({ date: challanDate });

    const challan = await prisma.challan.update({
      where: { id },
      data: {
        ...(data.challanNo && { challanNo: data.challanNo }),
        ...(data.challanDate !== undefined && { challanDate }),
        ...(data.section !== undefined && { section: data.section || null }),
        ...(data.taxDeposited !== undefined && { taxDeposited: String(data.taxDeposited) }),
        ...(data.interest !== undefined && { interest: data.interest ? String(data.interest) : null }),
        ...(data.fee !== undefined && { fee: data.fee ? String(data.fee) : null }),
        ...(data.otherAmount !== undefined && { otherAmount: data.otherAmount ? String(data.otherAmount) : null }),
        ...(data.totalAmount !== undefined && { totalAmount: String(data.totalAmount) }),
        ...(data.bsrCode !== undefined && { bsrCode: data.bsrCode || null }),
        ...(data.verificationResult !== undefined && { verificationResult: data.verificationResult || null }),
        ...(data.interestAllocatedQ !== undefined && { interestAllocatedQ: data.interestAllocatedQ || null }),
        ...(data.otherAllocatedQ !== undefined && { otherAllocatedQ: data.otherAllocatedQ || null }),
        periodKey
      }
    });

    await prisma.auditLog.create({
      data: {
        companyId: company.companyId,
        userId: user.id,
        action: "CHALLAN_UPDATED",
        entityType: "Challan",
        entityId: challan.id,
        meta: { challanNo: challan.challanNo }
      }
    });

    res.json({ challan });
  })
);

challansRouter.delete(
  "/:id",
  requireAuth,
  requireCompany,
  requireRole(CompanyRole.ADMIN),
  asyncHandler(async (req, res) => {
    const user = (req as any).user as { id: string };
    const company = (req as any).company as { companyId: string };
    const { id } = z.object({ id: z.string().uuid() }).parse(req.params);

    const challan = await prisma.challan.findFirst({
      where: { id, companyId: company.companyId }
    });
    if (!challan) return res.status(404).json({ error: "NOT_FOUND" });

    await prisma.challan.delete({ where: { id } });

    await prisma.auditLog.create({
      data: {
        companyId: company.companyId,
        userId: user.id,
        action: "CHALLAN_DELETED",
        entityType: "Challan",
        entityId: id,
        meta: { challanNo: challan.challanNo }
      }
    });

    res.json({ ok: true });
  })
);
