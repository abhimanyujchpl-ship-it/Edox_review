import { Router } from "express";
import bcrypt from "bcryptjs";
import jwt from "jsonwebtoken";
import { z } from "zod";
import { prisma } from "../lib/prisma.js";
import { env } from "../config/env.js";
import { requireAuth } from "../middleware/auth.js";
import { asyncHandler } from "../utils/asyncHandler.js";

export const authRouter = Router();

authRouter.post(
  "/login",
  asyncHandler(async (req, res) => {
    try {
      const schema = z.object({
        email: z.string().email(),
        password: z.string().min(1)
      });
      const input = schema.parse(req.body);
      console.log(`Login attempt for: ${input.email}`);

      const user = await prisma.user.findUnique({ 
        where: { email: input.email }, 
        select: { id: true, email: true, passwordHash: true, isActive: true, name: true } 
      });
      
      if (!user) {
        console.warn(`User not found: ${input.email}`);
        return res.status(401).json({ 
          error: "INVALID_CREDENTIALS", 
          message: "Email or password is incorrect" 
        });
      }

      if (!user.isActive) {
        console.warn(`User inactive: ${input.email}`);
        return res.status(401).json({ 
          error: "USER_INACTIVE", 
          message: "This account has been disabled" 
        });
      }

      const ok = await bcrypt.compare(input.password, user.passwordHash);
      if (!ok) {
        console.warn(`Invalid password for: ${input.email}`);
        return res.status(401).json({ 
          error: "INVALID_CREDENTIALS", 
          message: "Email or password is incorrect" 
        });
      }

      const token = jwt.sign({ sub: user.id }, env.JWT_SECRET, { expiresIn: "365d" });
      console.log(`Token generated for: ${user.email}`);

      const prismaAny = prisma as any;
      const memberships = await prismaAny.companyMembership.findMany({
        where: { userId: user.id },
        select: {
          workspaceId: true,
          companyId: true,
          role: true,
          workspace: { select: { name: true, isActive: true } },
          company: { select: { name: true, isActive: true } }
        },
        orderBy: [{ workspace: { name: "asc" } }, { company: { name: "asc" } }]
      });

      console.log(`User ${user.email} has ${memberships.length} memberships`);

      const workspaces = Array.from(
        new Map(
          memberships.map((m: any) => [
            m.workspaceId,
            {
              id: m.workspaceId,
              name: m.workspace.name,
              isActive: m.workspace.isActive,
              clients: [] as Array<{ id: string; name: string; role: string; isActive: boolean }>
            }
          ])
        ).values()
      ) as Array<{
        id: string;
        name: string;
        isActive: boolean;
        clients: Array<{ id: string; name: string; role: string; isActive: boolean }>;
      }>;

      for (const m of memberships as any[]) {
        const workspace = workspaces.find((w) => w.id === m.workspaceId);
        if (!workspace) continue;
        workspace.clients.push({
          id: m.companyId,
          name: m.company.name,
          role: m.role,
          isActive: m.company.isActive
        });
      }

      console.log(`Login successful for ${user.email}. Workspaces: ${workspaces.length}`);

      return res.json({
        token,
        user: { id: user.id, email: user.email, name: user.name },
        workspaces
      });
    } catch (error) {
      console.error("Login error:", error);
      return res.status(400).json({ 
        error: "LOGIN_ERROR", 
        message: error instanceof Error ? error.message : "An unexpected error occurred" 
      });
    }
  })
);

authRouter.get(
  "/me",
  requireAuth,
  asyncHandler(async (req, res) => {
  const user = (req as any).user as { id: string };
  const full = await prisma.user.findUnique({ where: { id: user.id }, select: { id: true, email: true, name: true, createdAt: true } });
  return res.json({ user: full });
  })
);
