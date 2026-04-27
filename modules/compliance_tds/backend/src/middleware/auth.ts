import jwt from "jsonwebtoken";
import { env } from "../config/env.js";
import { prisma } from "../lib/prisma.js";
import { gatewayUserProfile, isTrustedGatewayRequest } from "./trustedGateway.js";

export type AuthUser = { id: string; email: string };

declare global {
  // eslint-disable-next-line no-var
  var __authUser: AuthUser | undefined;
}

async function resolveTrustedGatewayUser(req: import("express").Request): Promise<AuthUser> {
  const profile = gatewayUserProfile(req);
  const user = await prisma.user.upsert({
    where: { email: profile.email },
    update: {
      isActive: true,
      ...(profile.name ? { name: profile.name } : {})
    },
    create: {
      email: profile.email,
      name: profile.name,
      passwordHash: "gateway-auth",
      isActive: true
    },
    select: { id: true, email: true }
  });
  return user;
}

export async function requireAuth(req: import("express").Request, res: import("express").Response, next: import("express").NextFunction) {
  if (isTrustedGatewayRequest(req)) {
    try {
      const user = await resolveTrustedGatewayUser(req);
      (req as any).user = user;
      (req as any).trustedGateway = true;
      return next();
    } catch (error) {
      // eslint-disable-next-line no-console
      console.error("Trusted gateway auth error:", error);
      return res.status(401).json({ error: "UNAUTHORIZED", message: "Trusted gateway authentication failed" });
    }
  }

  const header = req.headers.authorization;
  if (!header?.startsWith("Bearer ")) {
    return res.status(401).json({ error: "UNAUTHORIZED", message: "Missing or invalid Authorization header" });
  }

  const token = header.slice("Bearer ".length);
  try {
    const payload = jwt.verify(token, env.JWT_SECRET) as { sub: string };
    const userId = payload.sub;
    const user = await prisma.user.findFirst({ where: { id: userId, isActive: true }, select: { id: true, email: true } });

    if (!user) {
      return res.status(401).json({ error: "UNAUTHORIZED", message: "User not found or inactive" });
    }

    (req as any).user = user;
    return next();
  } catch (jwtError) {
    const isExpired = jwtError instanceof Error && jwtError.name === "TokenExpiredError";
    return res.status(401).json({
      error: "UNAUTHORIZED",
      message: isExpired ? "Session expired. Please log in again." : "Invalid token"
    });
  }
}
