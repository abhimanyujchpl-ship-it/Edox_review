import { randomBytes } from "crypto";
import bcrypt from "bcryptjs";
import { Router } from "express";
import { z } from "zod";
import { prisma } from "../lib/prisma.js";
import { requireAuth } from "../middleware/auth.js";
import { requireCompany } from "../middleware/company.js";
import { requireRole } from "../middleware/rbac.js";
import { CompanyRole } from "@prisma/client";
import { asyncHandler } from "../utils/asyncHandler.js";

export const adminRouter = Router();

const prismaAny = prisma as any;

function inviteToken() {
  return randomBytes(24).toString("hex");
}

adminRouter.get(
  "/workspaces",
  requireAuth,
  asyncHandler(async (req, res) => {
    const user = (req as any).user as { id: string };
    const workspaces = await prismaAny.workspace.findMany({
      where: { memberships: { some: { userId: user.id } } },
      include: { clients: true }
    });
    res.json({ workspaces });
  })
);

adminRouter.post(
  "/workspaces",
  requireAuth,
  asyncHandler(async (req, res) => {
    const user = (req as any).user as { id: string };
    const schema = z.object({
      name: z.string().min(2),
      clientName: z.string().min(2).optional()
    });
    const input = schema.parse(req.body ?? {});
    const workspaceName = input.name.trim();
    const firstClientName = input.clientName?.trim() || `${workspaceName} Client`;

    // Check if workspace with this name already exists
    const existingWorkspace = await prismaAny.workspace.findUnique({
      where: { name: workspaceName }
    });
    
    if (existingWorkspace) {
      return res.status(409).json({ 
        error: "WORKSPACE_ALREADY_EXISTS", 
        message: `A workspace named "${workspaceName}" already exists. Please use a different name.` 
      });
    }

    try {
      const workspace = await prismaAny.workspace.create({
        data: {
          name: workspaceName,
          clients: {
            create: [{ name: firstClientName }]
          }
        },
        include: { clients: true }
      });

      await prismaAny.companyMembership.create({
        data: {
          userId: user.id,
          workspaceId: workspace.id,
          companyId: workspace.clients[0].id,
          role: CompanyRole.ADMIN
        }
      });

      res.status(201).json({ workspace });
    } catch (error) {
      console.error("Workspace creation error:", error);
      const errorMessage = error instanceof Error ? error.message : "Failed to create workspace";
      res.status(400).json({ 
        error: "WORKSPACE_CREATION_FAILED", 
        message: errorMessage 
      });
    }
  })
);

adminRouter.post(
  "/workspaces/:workspaceId/clients",
  requireAuth,
  asyncHandler(async (req, res) => {
    const user = (req as any).user as { id: string };
    const paramsSchema = z.object({ workspaceId: z.string().uuid() });
    const { workspaceId } = paramsSchema.parse(req.params);
    const bodySchema = z.object({ name: z.string().min(2) });
    const input = bodySchema.parse(req.body ?? {});

    const workspace = await prismaAny.workspace.findFirst({ where: { id: workspaceId }, select: { id: true } });
    if (!workspace) return res.status(404).json({ error: "WORKSPACE_NOT_FOUND" });

    const adminMembership = await prismaAny.companyMembership.findFirst({
      where: { userId: user.id, workspaceId, role: CompanyRole.ADMIN },
      select: { id: true }
    });
    if (!adminMembership) return res.status(403).json({ error: "FORBIDDEN", message: "Workspace admin required" });

    const client = await prismaAny.company.create({ data: { workspaceId, name: input.name } });
    await prismaAny.companyMembership.create({
      data: {
        userId: user.id,
        workspaceId,
        companyId: client.id,
        role: CompanyRole.ADMIN
      }
    });
    res.status(201).json({ client });
  })
);

adminRouter.get(
  "/users",
  requireAuth,
  requireCompany,
  asyncHandler(async (req, res) => {
    const company = (req as any).company as { workspaceId: string; companyId: string };
    const schema = z.object({
      search: z.string().optional(),
      status: z.enum(["active", "inactive"]).optional(),
      role: z.nativeEnum(CompanyRole).optional()
    });
    const q = schema.parse(req.query);

    const userFilter: any = {};
    if (q.status) userFilter.isActive = q.status === "active";
    if (q.search) {
      userFilter.OR = [
        { email: { contains: q.search, mode: "insensitive" } },
        { name: { contains: q.search, mode: "insensitive" } }
      ];
    }

    const memberships = await prismaAny.companyMembership.findMany({
      where: {
        workspaceId: company.workspaceId,
        companyId: company.companyId,
        ...(q.role ? { role: q.role } : {}),
        ...(Object.keys(userFilter).length ? { user: userFilter } : {})
      },
      include: { user: true, workspace: true, company: true },
      orderBy: { createdAt: "desc" }
    });

    res.json({
      users: memberships.map((m: any) => ({
        id: m.user.id,
        email: m.user.email,
        name: m.user.name,
        isActive: m.user.isActive,
        workspaceId: m.workspaceId,
        workspaceName: m.workspace?.name,
        clientId: m.companyId,
        clientName: m.company?.name,
        role: m.role
      }))
    });
  })
);

adminRouter.post(
  "/users",
  requireAuth,
  requireCompany,
  requireRole(CompanyRole.ADMIN),
  asyncHandler(async (req, res) => {
    const company = (req as any).company as { workspaceId: string; companyId: string };
    const user = (req as any).user as { id: string };
    const schema = z.object({
      email: z.string().email(),
      name: z.string().optional(),
      role: z.nativeEnum(CompanyRole).default(CompanyRole.VIEWER),
      inviteOnly: z.boolean().default(true)
    });
    const input = schema.parse(req.body ?? {});

    const token = inviteToken();
    const existing = await prismaAny.user.findUnique({ where: { email: input.email } });
    let targetUser = existing;

    if (!existing) {
      const tempHash = await bcrypt.hash(token, 10);
      targetUser = await prismaAny.user.create({
        data: {
          email: input.email,
          name: input.name ?? null,
          passwordHash: tempHash,
          isActive: !input.inviteOnly
        }
      });
    } else if (input.name) {
      targetUser = await prismaAny.user.update({ where: { id: existing.id }, data: { name: input.name } });
    }

    const invitation = await prismaAny.userInvitation.create({
      data: {
        email: input.email,
        workspaceId: company.workspaceId,
        companyId: company.companyId,
        role: input.role,
        token,
        status: "PENDING",
        expiresAt: new Date(Date.now() + 1000 * 60 * 60 * 24 * 7)
      }
    });

    await prismaAny.companyMembership.upsert({
      where: {
        userId_workspaceId_companyId: {
          userId: targetUser.id,
          workspaceId: company.workspaceId,
          companyId: company.companyId
        }
      },
      update: { role: input.role },
      create: {
        userId: targetUser.id,
        workspaceId: company.workspaceId,
        companyId: company.companyId,
        role: input.role
      }
    });

    await prismaAny.auditLog.create({
      data: {
        companyId: company.companyId,
        userId: user.id,
        action: "USER_INVITED",
        entityType: "UserInvitation",
        entityId: invitation.id,
        meta: { email: input.email, role: input.role, inviteOnly: input.inviteOnly }
      }
    });

    res.status(201).json({ invitation, user: targetUser, inviteLink: `/invite/${token}` });
  })
);

adminRouter.patch(
  "/users/:userId",
  requireAuth,
  requireCompany,
  requireRole(CompanyRole.ADMIN),
  asyncHandler(async (req, res) => {
    const params = z.object({ userId: z.string().uuid() }).parse(req.params);
    const body = z.object({
      name: z.string().optional(),
      email: z.string().email().optional(),
      isActive: z.boolean().optional()
    }).parse(req.body ?? {});

    const updated = await prismaAny.user.update({
      where: { id: params.userId },
      data: body
    });
    res.json({ user: updated });
  })
);

adminRouter.delete(
  "/users/:userId",
  requireAuth,
  requireCompany,
  requireRole(CompanyRole.ADMIN),
  asyncHandler(async (req, res) => {
    const params = z.object({ userId: z.string().uuid() }).parse(req.params);
    await prismaAny.user.delete({ where: { id: params.userId } });
    res.json({ ok: true });
  })
);

adminRouter.get(
  "/profile",
  requireAuth,
  asyncHandler(async (req, res) => {
    const user = (req as any).user as { id: string };
    const profile = await prismaAny.user.findUnique({
      where: { id: user.id },
      select: { id: true, email: true, name: true, createdAt: true, updatedAt: true, isActive: true }
    });
    const prefs = await prismaAny.userPreference.findUnique({ where: { userId: user.id } });
    res.json({ profile, preferences: prefs });
  })
);

adminRouter.patch(
  "/profile",
  requireAuth,
  asyncHandler(async (req, res) => {
    const user = (req as any).user as { id: string };
    const body = z.object({
      name: z.string().optional(),
      email: z.string().email().optional()
    }).parse(req.body ?? {});
    const updated = await prismaAny.user.update({ where: { id: user.id }, data: body });
    res.json({ user: updated });
  })
);

adminRouter.patch(
  "/settings",
  requireAuth,
  asyncHandler(async (req, res) => {
    const user = (req as any).user as { id: string };
    const body = z.object({
      theme: z.string().optional(),
      sidebarCollapsed: z.boolean().optional(),
      emailNotifications: z.boolean().optional(),
      timezone: z.string().optional()
    }).parse(req.body ?? {});

    const prefs = await prismaAny.userPreference.upsert({
      where: { userId: user.id },
      update: body,
      create: { userId: user.id, ...body }
    });
    res.json({ preferences: prefs });
  })
);
