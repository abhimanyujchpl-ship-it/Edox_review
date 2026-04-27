import { Router } from "express";
import { prisma } from "../lib/prisma.js";
import { requireAuth } from "../middleware/auth.js";
import { requireCompany } from "../middleware/company.js";
import { z } from "zod";
import { asyncHandler } from "../utils/asyncHandler.js";

export const logsRouter = Router();

logsRouter.get(
  "/",
  requireAuth,
  requireCompany,
  asyncHandler(async (req, res) => {
  const company = (req as any).company as { companyId: string };
  const schema = z.object({ take: z.coerce.number().min(1).max(200).default(50) });
  const { take } = schema.parse(req.query);

  const logs = await prisma.auditLog.findMany({
    where: { companyId: company.companyId },
    orderBy: { createdAt: "desc" },
    take
  });
  res.json({ logs });
  })
);
