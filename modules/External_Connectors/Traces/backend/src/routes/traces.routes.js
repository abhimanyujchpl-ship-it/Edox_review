import { Router } from "express";
import { fetchDownloads, fetchStatements, openLogin } from "../controllers/traces.controller.js";

const router = Router();

router.post("/open-login", async (req, res) => {
  const entityId = String(req.body?.entityId || "").trim();
  const tanNumber = String(req.body?.tanNumber || "").trim().toUpperCase();
  if (!entityId) return res.status(400).json({ success: false, message: "entityId is required" });
  const result = await openLogin(entityId, tanNumber);
  return res.json({ success: true, ...result });
});

router.post("/fetch-rows", async (req, res) => {
  const entityId = String(req.body?.entityId || "").trim();
  if (!entityId) return res.status(400).json({ success: false, message: "entityId is required" });
  const result = await fetchDownloads(entityId, req.body?.filters || { mode: "viewAll" });
  return res.status(result.success ? 200 : 400).json(result);
});

router.post("/statement-status", async (req, res) => {
  const entityId = String(req.body?.entityId || "").trim();
  if (!entityId) return res.status(400).json({ success: false, message: "entityId is required" });
  const result = await fetchStatements(entityId, req.body?.filters || {});
  return res.status(result.success ? 200 : 400).json(result);
});

export default router;
