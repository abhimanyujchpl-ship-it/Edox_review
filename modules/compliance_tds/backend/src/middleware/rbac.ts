import { CompanyRole } from "@prisma/client";

export function requireRole(minRole: CompanyRole) {
  const order: Record<CompanyRole, number> = {
    VIEWER: 1,
    ACCOUNTANT: 2,
    ADMIN: 3
  };

  return (req: import("express").Request, res: import("express").Response, next: import("express").NextFunction) => {
    const ctx = (req as any).company as { role?: CompanyRole } | undefined;
    if (!ctx?.role) return res.status(400).json({ error: "COMPANY_REQUIRED" });
    if (order[ctx.role] < order[minRole]) return res.status(403).json({ error: "FORBIDDEN" });
    next();
  };
}

