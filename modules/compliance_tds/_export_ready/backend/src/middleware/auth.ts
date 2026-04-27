import jwt from "jsonwebtoken";
import { env } from "../config/env.js";
import { prisma } from "../lib/prisma.js";

export type AuthUser = { id: string; email: string };

declare global {
  // eslint-disable-next-line no-var
  var __authUser: AuthUser | undefined;
}

export async function requireAuth(req: import("express").Request, res: import("express").Response, next: import("express").NextFunction) {
  try {
    const header = req.headers.authorization;
    console.log("Auth header present:", !!header);
    
    if (!header?.startsWith("Bearer ")) {
      console.warn("Missing or invalid Bearer token format");
      return res.status(401).json({ error: "UNAUTHORIZED", message: "Missing or invalid Authorization header" });
    }

    const token = header.slice("Bearer ".length);
    console.log("Token received, length:", token.length);
    
    try {
      const payload = jwt.verify(token, env.JWT_SECRET) as { sub: string };
      console.log("Token verified, userId:", payload.sub);
      
      const userId = payload.sub;
      const user = await prisma.user.findFirst({ where: { id: userId, isActive: true }, select: { id: true, email: true } });
      
      if (!user) {
        console.warn("User not found or inactive:", userId);
        return res.status(401).json({ error: "UNAUTHORIZED", message: "User not found or inactive" });
      }
      
      console.log("Auth successful for user:", user.email);
      (req as any).user = user;
      next();
    } catch (jwtError) {
      const isExpired = jwtError instanceof Error && jwtError.name === "TokenExpiredError";
      console.error("JWT verification failed:", jwtError instanceof Error ? jwtError.message : "Unknown error");
      return res.status(401).json({
        error: "UNAUTHORIZED",
        message: isExpired ? "Session expired. Please log in again." : "Invalid token"
      });
    }
  } catch (error) {
    console.error("Auth middleware error:", error);
    return res.status(401).json({ error: "UNAUTHORIZED", message: "Authentication failed" });
  }
}
