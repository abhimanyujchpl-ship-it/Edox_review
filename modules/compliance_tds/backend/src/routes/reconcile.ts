import { Router } from "express";
import { z } from "zod";
import { prisma } from "../lib/prisma.js";
import { requireAuth } from "../middleware/auth.js";
import { requireCompany } from "../middleware/company.js";
import { requireRole } from "../middleware/rbac.js";
import { CompanyRole, ReconciliationRunStatus } from "@prisma/client";
import { asyncHandler } from "../utils/asyncHandler.js";

export const reconcileRouter = Router();

reconcileRouter.post(
  "/",
  requireAuth,
  requireCompany,
  requireRole(CompanyRole.ACCOUNTANT),
  asyncHandler(async (req, res) => {
  const user = (req as any).user as { id: string };
  const company = (req as any).company as { companyId: string };

  const schema = z.object({
    toleranceRupees: z.number().min(0).max(100).default(10),
    fromDate: z.string().optional(),
    toDate: z.string().optional()
  });
  const input = schema.parse(req.body ?? {});

  const fromDate = input.fromDate ? new Date(input.fromDate) : null;
  const toDate = input.toDate ? new Date(input.toDate) : null;

  const run = await prisma.reconciliationRun.create({
    data: {
      companyId: company.companyId,
      createdById: user.id,
      status: ReconciliationRunStatus.QUEUED,
      tolerancePaise: Math.round(input.toleranceRupees * 100),
      fromDate: fromDate ?? undefined,
      toDate: toDate ?? undefined
    }
  });

  await prisma.auditLog.create({
    data: {
      companyId: company.companyId,
      userId: user.id,
      action: "RECON_QUEUED",
      entityType: "ReconciliationRun",
      entityId: run.id,
      meta: input
    }
  });

  res.status(201).json({ run });
  })
);

reconcileRouter.get(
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
