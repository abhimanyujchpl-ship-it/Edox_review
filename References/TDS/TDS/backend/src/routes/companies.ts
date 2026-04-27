import { Router } from "express";
import { z } from "zod";
import { prisma } from "../lib/prisma.js";
import { requireAuth } from "../middleware/auth.js";
import { requireCompany } from "../middleware/company.js";
import { requireRole } from "../middleware/rbac.js";
import { CompanyRole } from "@prisma/client";
import { asyncHandler } from "../utils/asyncHandler.js";

export const companiesRouter = Router();

companiesRouter.get(
  "/",
  requireAuth,
  asyncHandler(async (req, res) => {
  const user = (req as any).user as { id: string };
  const memberships = await prisma.companyMembership.findMany({
    where: { userId: user.id },
    select: { companyId: true, role: true, company: { select: { name: true } } },
    orderBy: { createdAt: "asc" }
  });
  res.json({ companies: memberships.map((m) => ({ id: m.companyId, name: m.company.name, role: m.role })) });
  })
);

companiesRouter.post(
  "/",
  requireAuth,
  asyncHandler(async (req, res) => {
  const user = (req as any).user as { id: string };
  const schema = z.object({ workspaceId: z.string().uuid(), name: z.string().min(2) });
  const input = schema.parse(req.body);

  const workspace = await prisma.workspace.findFirst({ where: { id: input.workspaceId }, select: { id: true } });
  if (!workspace) return res.status(404).json({ error: "WORKSPACE_NOT_FOUND" });

  const company = await prisma.company.create({ data: { workspaceId: input.workspaceId, name: input.name } });
  await prisma.companyMembership.create({
    data: { userId: user.id, workspaceId: input.workspaceId, companyId: company.id, role: CompanyRole.ADMIN }
  });
  await prisma.auditLog.create({ data: { companyId: company.id, userId: user.id, action: "COMPANY_CREATED", entityType: "Company", entityId: company.id } });
  res.status(201).json({ company });
  })
);

companiesRouter.post(
  "/members",
  requireAuth,
  requireCompany,
  requireRole(CompanyRole.ADMIN),
  asyncHandler(async (req, res) => {
    const user = (req as any).user as { id: string };
    const company = (req as any).company as { companyId: string; workspaceId: string };
    const schema = z.object({
      email: z.string().email(),
      role: z.nativeEnum(CompanyRole)
    });
    const input = schema.parse(req.body);

    const memberUser = await prisma.user.findUnique({ where: { email: input.email }, select: { id: true } });
    if (!memberUser) return res.status(404).json({ error: "USER_NOT_FOUND" });

    const companyRecord = await prisma.company.findFirst({
      where: { id: company.companyId, workspaceId: company.workspaceId },
      select: { id: true, workspaceId: true }
    });
    if (!companyRecord) return res.status(404).json({ error: "COMPANY_NOT_FOUND" });

    const membership = await prisma.companyMembership.upsert({
      where: {
        userId_workspaceId_companyId: {
          userId: memberUser.id,
          workspaceId: company.workspaceId,
          companyId: company.companyId
        }
      },
      update: { role: input.role },
      create: {
        userId: memberUser.id,
        workspaceId: company.workspaceId,
        companyId: company.companyId,
        role: input.role
      }
    });

    await prisma.auditLog.create({
      data: {
        companyId: company.companyId,
        userId: user.id,
        action: "COMPANY_MEMBER_UPSERT",
        entityType: "CompanyMembership",
        entityId: membership.id,
        meta: { memberEmail: input.email, role: input.role }
      }
    });

    res.json({ membership });
  })
);
