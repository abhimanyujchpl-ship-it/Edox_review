import { Router } from "express";
import { asyncHandler } from "../utils/asyncHandler.js";

export const authRouter = Router();

authRouter.post(
  "/login",
  asyncHandler(async (_req, res) => {
    return res.status(410).json({ error: "LOGIN_DISABLED", message: "Login is disabled for TDS." });
  })
);

authRouter.get(
  "/me",
  asyncHandler(async (req, res) => {
    const user = (req as any).user as { id: string; email: string } | undefined;
    return res.json({ user: user ?? { id: "tds-public", email: "tds@local", name: "TDS User" } });
  })
);
