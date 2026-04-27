import { Router } from "express";
import { z } from "zod";
import { prisma } from "../lib/prisma.js";
import { requireAuth } from "../middleware/auth.js";
import { requireCompany } from "../middleware/company.js";
import { requireRole } from "../middleware/rbac.js";
import { CompanyRole, ReconStatus } from "@prisma/client";
import { asyncHandler } from "../utils/asyncHandler.js";

export const resultsRouter = Router();

resultsRouter.get(
  "/runs",
  requireAuth,
  requireCompany,
  asyncHandler(async (req, res) => {
  const company = (req as any).company as { companyId: string };
  const runs = await prisma.reconciliationRun.findMany({
    where: { companyId: company.companyId },
    orderBy: { createdAt: "desc" },
    take: 25
  });
  res.json({ runs });
  })
);

resultsRouter.get(
  "/:runId/summary",
  requireAuth,
  requireCompany,
  asyncHandler(async (req, res) => {
  const company = (req as any).company as { companyId: string };
  const schema = z.object({ runId: z.string().uuid() });
  const { runId } = schema.parse(req.params);

  const run = await prisma.reconciliationRun.findFirst({ where: { id: runId, companyId: company.companyId } });
  if (!run) return res.status(404).json({ error: "NOT_FOUND" });

  const grouped = await prisma.reconciliationResult.groupBy({
    by: ["status"],
    where: { runId },
    _count: { _all: true }
  });

  res.json({
    run,
    counts: Object.fromEntries(grouped.map((g) => [g.status, g._count._all]))
  });
  })
);

resultsRouter.get(
  "/:runId",
  requireAuth,
  requireCompany,
  asyncHandler(async (req, res) => {
  const company = (req as any).company as { companyId: string };
  const schema = z.object({ runId: z.string().uuid() });
  const { runId } = schema.parse(req.params);

  const querySchema = z.object({
    status: z.nativeEnum(ReconStatus).optional(),
    resolved: z.enum(["true", "false"]).optional(),
    page: z.coerce.number().min(1).default(1),
    pageSize: z.coerce.number().min(10).max(200).default(50),
    section: z.string().optional(),
    pan: z.string().optional(),
    tan: z.string().optional(),
    periodKey: z.string().optional()
  });
  const q = querySchema.parse(req.query);

  const run = await prisma.reconciliationRun.findFirst({ where: { id: runId, companyId: company.companyId } });
  if (!run) return res.status(404).json({ error: "NOT_FOUND" });

  const where: any = { runId };
  if (q.status) where.status = q.status;
  if (q.resolved) where.resolved = q.resolved === "true";

  if (q.section || q.pan || q.tan || q.periodKey) {
    where.OR = [
      q.section ? { books: { section: { equals: q.section, mode: "insensitive" } } } : undefined,
      q.section ? { form26as: { section: { equals: q.section, mode: "insensitive" } } } : undefined,
      q.pan ? { books: { pan: { equals: q.pan, mode: "insensitive" } } } : undefined,
      q.pan ? { form26as: { pan: { equals: q.pan, mode: "insensitive" } } } : undefined,
      q.tan ? { books: { tan: { equals: q.tan, mode: "insensitive" } } } : undefined,
      q.tan ? { form26as: { tan: { equals: q.tan, mode: "insensitive" } } } : undefined,
      q.periodKey ? { books: { periodKey: { equals: q.periodKey, mode: "insensitive" } } } : undefined,
      q.periodKey ? { form26as: { periodKey: { equals: q.periodKey, mode: "insensitive" } } } : undefined
    ].filter(Boolean);
  }

  const skip = (q.page - 1) * q.pageSize;
  const [total, items] = await Promise.all([
    prisma.reconciliationResult.count({ where }),
    prisma.reconciliationResult.findMany({
      where,
      orderBy: { createdAt: "desc" },
      skip,
      take: q.pageSize,
      include: { books: true, form26as: true }
    })
  ]);

  res.json({ total, page: q.page, pageSize: q.pageSize, items });
  })
);

resultsRouter.post(
  "/:resultId/resolve",
  requireAuth,
  requireCompany,
  requireRole(CompanyRole.ACCOUNTANT),
  asyncHandler(async (req, res) => {
    const user = (req as any).user as { id: string };
    const company = (req as any).company as { companyId: string };
    const schema = z.object({ resultId: z.string().uuid() });
    const { resultId } = schema.parse(req.params);

    const bodySchema = z.object({
      resolved: z.boolean().default(true),
      comment: z.string().max(2000).optional(),
      followUpRequired: z.boolean().default(false)
    });
    const input = bodySchema.parse(req.body ?? {});

    const existing = await prisma.reconciliationResult.findFirst({
      where: { id: resultId, run: { companyId: company.companyId } },
      select: { id: true }
    });
    if (!existing) return res.status(404).json({ error: "NOT_FOUND" });

    const updated = await prisma.reconciliationResult.update({
      where: { id: resultId },
      data: {
        resolved: input.resolved,
        resolvedById: input.resolved ? user.id : null,
        resolvedAt: input.resolved ? new Date() : null,
        comment: input.comment ?? null,
        followUpRequired: input.followUpRequired
      }
    });

    await prisma.auditLog.create({
      data: {
        companyId: company.companyId,
        userId: user.id,
        action: "RESULT_RESOLUTION_UPDATED",
        entityType: "ReconciliationResult",
        entityId: resultId,
        meta: input
      }
    });

    res.json({ result: updated });
  })
);
