import { prisma } from "../lib/prisma.js";
import { CompanyRole } from "@prisma/client";
import { gatewayTenantHeaders, isTrustedGatewayRequest } from "./trustedGateway.js";

export type CompanyContext = {
  workspaceId: string;
  companyId: string;
  role: CompanyRole;
};

export async function requireCompany(req: import("express").Request, res: import("express").Response, next: import("express").NextFunction) {
  const user = (req as any).user as { id: string } | undefined;
  if (!user) return res.status(401).json({ error: "UNAUTHORIZED" });

  if (isTrustedGatewayRequest(req)) {
    const ctx = gatewayTenantHeaders(req);
    if (!ctx.workspaceId || !ctx.companyId) {
      return res.status(400).json({ error: "TENANT_REQUIRED", message: "Send x-workspace-id and x-company-id headers" });
    }

    const prismaAny = prisma as any;
    await prismaAny.workspace.upsert({
      where: { id: ctx.workspaceId },
      update: {
        name: ctx.workspaceName,
        isActive: true
      },
      create: {
        id: ctx.workspaceId,
        name: ctx.workspaceName,
        isActive: true
      }
    });

    await prismaAny.company.upsert({
      where: { id: ctx.companyId },
      update: {
        workspaceId: ctx.workspaceId,
        name: ctx.companyName,
        isActive: true
      },
      create: {
        id: ctx.companyId,
        workspaceId: ctx.workspaceId,
        name: ctx.companyName,
        isActive: true
      }
    });

    (req as any).company = {
      workspaceId: ctx.workspaceId,
      companyId: ctx.companyId,
      role: ctx.role
    } satisfies CompanyContext;
    return next();
  }

  const workspaceId = String(req.headers["x-workspace-id"] ?? "").trim();
  const companyId = String(req.headers["x-company-id"] ?? "").trim();
  if (!workspaceId || !companyId) {
    return res.status(400).json({ error: "TENANT_REQUIRED", message: "Send x-workspace-id and x-company-id headers" });
  }

  const prismaAny = prisma as any;
  const company = await prismaAny.company.findFirst({ where: { id: companyId, workspaceId, isActive: true }, select: { id: true, workspaceId: true } });
  if (!company) return res.status(404).json({ error: "TENANT_NOT_FOUND" });

  const membership = await prismaAny.companyMembership.findUnique({
    where: { userId_workspaceId_companyId: { userId: user.id, workspaceId, companyId } },
    select: { role: true }
  });
  if (!membership) return res.status(403).json({ error: "FORBIDDEN" });

  (req as any).company = { workspaceId, companyId, role: membership.role } satisfies CompanyContext;
  next();
}
