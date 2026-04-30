import { Router } from "express";
import { Prisma } from "@prisma/client";
import { z } from "zod";
import { prisma } from "../lib/prisma.js";
import { requireAuth } from "../middleware/auth.js";
import { requireCompany } from "../middleware/company.js";
import { asyncHandler } from "../utils/asyncHandler.js";

export const tdsInsightsRouter = Router();

type JsonObject = Record<string, unknown>;

function toNumber(value: unknown) {
  if (value instanceof Prisma.Decimal) return Number(value);
  const n = Number(value);
  return Number.isFinite(n) ? n : 0;
}

function norm(value: string | null | undefined) {
  const v = String(value ?? "").trim().toUpperCase();
  return v || "UNKNOWN";
}

function inferSectionFromName(name: string) {
  const x = name.toLowerCase();
  if (x.includes("salary")) return ["192"];
  if (x.includes("rent")) return ["194I"];
  if (x.includes("professional") || x.includes("consult")) return ["194J", "194C"];
  if (x.includes("contract")) return ["194C", "194J"];
  if (x.includes("interest")) return ["194A"];
  if (x.includes("commission") || x.includes("broker")) return ["194H"];
  return ["194C"];
}

tdsInsightsRouter.get(
  "/section-mapping",
  requireAuth,
  requireCompany,
  asyncHandler(async (req, res) => {
    const company = (req as any).company as { companyId: string };
    const rows = await prisma.booksTds.findMany({
      where: { companyId: company.companyId },
      orderBy: { createdAt: "desc" },
      take: 500,
      select: { id: true, pan: true, deductorName: true, section: true, amountPaid: true, tdsDeducted: true, rawRow: true }
    });

    const overrides = await prisma.auditLog.findMany({
      where: { companyId: company.companyId, action: "TDS_SECTION_MAPPING_OVERRIDE" },
      orderBy: { createdAt: "desc" },
      take: 1000
    });
    const overrideById = new Map<string, string>();
    for (const item of overrides) {
      const meta = (item.meta ?? {}) as JsonObject;
      const txnId = String(meta.txnId ?? "");
      const section = String(meta.section ?? "");
      if (txnId && section && !overrideById.has(txnId)) overrideById.set(txnId, section);
    }

    const mappedRows = rows.map((row) => {
      const raw = (row.rawRow ?? {}) as JsonObject;
      const expenseCategory = String(raw.expenseCategory ?? raw.category ?? row.deductorName ?? "").trim();
      const suggestedSections = inferSectionFromName(expenseCategory);
      const overrideSection = overrideById.get(row.id) ?? null;
      return {
        txnId: row.id,
        pan: row.pan,
        vendorName: row.deductorName,
        expenseCategory,
        amountPaid: toNumber(row.amountPaid),
        tdsDeducted: toNumber(row.tdsDeducted),
        sectionDetected: row.section,
        suggestedSections,
        finalSection: overrideSection ?? row.section ?? suggestedSections[0],
        multiSectionCandidate: suggestedSections.length > 1
      };
    });

    const taggedCount = mappedRows.filter((row) => !!row.finalSection).length;

    res.json({
      summary: {
        totalTransactions: mappedRows.length,
        taggedTransactions: taggedCount,
        untaggedTransactions: mappedRows.length - taggedCount
      },
      rows: mappedRows
    });
  })
);

tdsInsightsRouter.post(
  "/section-mapping/override",
  requireAuth,
  requireCompany,
  asyncHandler(async (req, res) => {
    const user = (req as any).user as { userId: string };
    const company = (req as any).company as { companyId: string };
    const body = z.object({ txnId: z.string().min(1), section: z.string().min(1) }).parse(req.body);
    await prisma.auditLog.create({
      data: {
        companyId: company.companyId,
        userId: user.userId,
        action: "TDS_SECTION_MAPPING_OVERRIDE",
        entityType: "BooksTds",
        entityId: body.txnId,
        meta: { txnId: body.txnId, section: body.section }
      }
    });
    res.json({ ok: true });
  })
);

tdsInsightsRouter.get(
  "/ledger-reconciliation",
  requireAuth,
  requireCompany,
  asyncHandler(async (req, res) => {
    const company = (req as any).company as { companyId: string };
    const rows = await prisma.tdsPayableLedger.findMany({
      where: { companyId: company.companyId },
      orderBy: { createdAt: "desc" },
      take: 800,
      select: { id: true, voucherNo: true, vendorName: true, pan: true, section: true, amountPaid: true, tdsPayable: true, txnDate: true, rawRow: true }
    });

    const classified = rows.map((row) => {
      const raw = (row.rawRow ?? {}) as JsonObject;
      const narration = String(raw.narration ?? raw.type ?? row.voucherNo ?? "").toLowerCase();
      let entryType: "Deduction" | "Payment" | "Transfer" | "Opening/Closing";
      if (narration.includes("transfer")) entryType = "Transfer";
      else if (narration.includes("opening") || narration.includes("closing")) entryType = "Opening/Closing";
      else if (narration.includes("payment") || narration.includes("challan")) entryType = "Payment";
      else entryType = "Deduction";
      return {
        id: row.id,
        entryType,
        voucherNo: row.voucherNo,
        vendorName: row.vendorName,
        pan: row.pan,
        section: row.section,
        amountPaid: toNumber(row.amountPaid),
        tdsPayable: toNumber(row.tdsPayable),
        txnDate: row.txnDate
      };
    });

    const totals = classified.reduce(
      (acc, row) => {
        acc[row.entryType] += row.tdsPayable;
        acc.total += row.tdsPayable;
        return acc;
      },
      { Deduction: 0, Payment: 0, Transfer: 0, "Opening/Closing": 0, total: 0 } as Record<string, number>
    );

    res.json({ summary: totals, rows: classified });
  })
);

tdsInsightsRouter.get(
  "/reports",
  requireAuth,
  requireCompany,
  asyncHandler(async (req, res) => {
    const company = (req as any).company as { companyId: string };
    const [books, traces, challans] = await Promise.all([
      prisma.booksTds.findMany({
        where: { companyId: company.companyId },
        take: 3000,
        select: { pan: true, deductorName: true, section: true, amountPaid: true, tdsDeducted: true }
      }),
      prisma.tracesConsoTds.findMany({
        where: { companyId: company.companyId },
        take: 3000,
        select: { pan: true, section: true, tdsDeducted: true, challanNo: true }
      }),
      prisma.challan.findMany({
        where: { companyId: company.companyId },
        take: 3000,
        select: { challanNo: true, totalAmount: true }
      })
    ]);

    const vendorMap = new Map<string, { vendorName: string; tds: number; amount: number }>();
    const panMap = new Map<string, { tds: number; amount: number }>();
    const sectionMap = new Map<string, { tds: number; amount: number }>();

    for (const row of books) {
      const pan = norm(row.pan);
      const vendor = row.deductorName?.trim() || "UNKNOWN";
      const section = norm(row.section);
      const tds = toNumber(row.tdsDeducted);
      const amount = toNumber(row.amountPaid);

      const v = vendorMap.get(vendor) ?? { vendorName: vendor, tds: 0, amount: 0 };
      v.tds += tds; v.amount += amount; vendorMap.set(vendor, v);

      const p = panMap.get(pan) ?? { tds: 0, amount: 0 };
      p.tds += tds; p.amount += amount; panMap.set(pan, p);

      const s = sectionMap.get(section) ?? { tds: 0, amount: 0 };
      s.tds += tds; s.amount += amount; sectionMap.set(section, s);
    }

    const challanUtil = new Map<string, { totalAmount: number; utilized: number }>();
    for (const row of challans) {
      const k = row.challanNo || "UNKNOWN";
      challanUtil.set(k, { totalAmount: toNumber(row.totalAmount), utilized: 0 });
    }
    for (const row of traces) {
      const k = row.challanNo || "UNKNOWN";
      const curr = challanUtil.get(k) ?? { totalAmount: 0, utilized: 0 };
      curr.utilized += toNumber(row.tdsDeducted);
      challanUtil.set(k, curr);
    }

    const challanRows = Array.from(challanUtil.entries()).map(([challanNo, v]) => ({
      challanNo,
      amountPaid: v.totalAmount,
      amountUtilized: v.utilized,
      remainingBalance: Math.max(0, Math.round((v.totalAmount - v.utilized) * 100) / 100)
    }));

    res.json({
      vendorWise: Array.from(vendorMap.values()).sort((a, b) => b.tds - a.tds).slice(0, 200),
      panWise: Array.from(panMap.entries()).map(([pan, v]) => ({ pan, ...v })).sort((a, b) => b.tds - a.tds).slice(0, 200),
      sectionWise: Array.from(sectionMap.entries()).map(([section, v]) => ({ section, ...v })).sort((a, b) => b.tds - a.tds),
      challanUtilization: challanRows.sort((a, b) => b.remainingBalance - a.remainingBalance),
      unutilizedChallans: challanRows.filter((row) => row.remainingBalance > 0)
    });
  })
);

tdsInsightsRouter.get(
  "/approvals",
  requireAuth,
  requireCompany,
  asyncHandler(async (req, res) => {
    const company = (req as any).company as { companyId: string };
    const saved = await prisma.auditLog.findFirst({
      where: { companyId: company.companyId, action: "TDS_APPROVALS_LOCKED" },
      orderBy: { createdAt: "desc" },
      select: { createdAt: true, meta: true }
    });
    res.json({ lockedApproval: saved ?? null });
  })
);

tdsInsightsRouter.post(
  "/approvals/lock",
  requireAuth,
  requireCompany,
  asyncHandler(async (req, res) => {
    const user = (req as any).user as { userId: string };
    const company = (req as any).company as { companyId: string };
    const body = z.object({ selections: z.array(z.object({ pan: z.string(), source: z.enum(["BOOKS", "CALCULATED"]) })).max(10000) }).parse(req.body);
    await prisma.auditLog.create({
      data: {
        companyId: company.companyId,
        userId: user.userId,
        action: "TDS_APPROVALS_LOCKED",
        entityType: "TDS_APPROVAL",
        meta: { lockedAt: new Date().toISOString(), selections: body.selections }
      }
    });
    res.json({ ok: true });
  })
);

tdsInsightsRouter.get(
  "/adjustments",
  requireAuth,
  requireCompany,
  asyncHandler(async (req, res) => {
    const company = (req as any).company as { companyId: string };
    const latest = await prisma.auditLog.findFirst({
      where: { companyId: company.companyId, action: "TDS_ADJUSTMENT_PLAN" },
      orderBy: { createdAt: "desc" },
      select: { createdAt: true, meta: true }
    });
    res.json({ plan: latest ?? null });
  })
);

tdsInsightsRouter.post(
  "/adjustments",
  requireAuth,
  requireCompany,
  asyncHandler(async (req, res) => {
    const user = (req as any).user as { userId: string };
    const company = (req as any).company as { companyId: string };
    const body = z.object({
      rows: z.array(z.object({ quarter: z.enum(["Q1", "Q2", "Q3", "Q4"]), description: z.string().min(1), amount: z.number() })).max(200)
    }).parse(req.body);
    const total = body.rows.reduce((sum, row) => sum + row.amount, 0);
    if (Math.abs(total) > 0.005) return res.status(400).json({ message: "Adjustment total must be zero." });
    await prisma.auditLog.create({
      data: {
        companyId: company.companyId,
        userId: user.userId,
        action: "TDS_ADJUSTMENT_PLAN",
        entityType: "TDS_ADJUSTMENT",
        meta: { rows: body.rows, total }
      }
    });
    res.json({ ok: true });
  })
);
