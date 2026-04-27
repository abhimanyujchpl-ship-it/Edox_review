import { Router } from "express";
import multer from "multer";
import path from "path";
import fs from "fs";
import { z } from "zod";
import { prisma } from "../lib/prisma.js";
import { requireAuth } from "../middleware/auth.js";
import { requireCompany } from "../middleware/company.js";
import { requireRole } from "../middleware/rbac.js";
import { CompanyRole, UploadSourceType, UploadStatus } from "@prisma/client";
import { env } from "../config/env.js";
import { parseAndInsertRows } from "../services/uploadParser.js";
import { asyncHandler } from "../utils/asyncHandler.js";

export const uploadsRouter = Router();

function ensureDir(dir: string) {
  if (!fs.existsSync(dir)) fs.mkdirSync(dir, { recursive: true });
}

const storage = multer.diskStorage({
  destination: (_req, _file, cb) => {
    const dir = path.resolve(env.UPLOAD_DIR);
    ensureDir(dir);
    cb(null, dir);
  },
  filename: (_req, file, cb) => {
    const safe = file.originalname.replace(/[^\w.\-]+/g, "_");
    cb(null, `${Date.now()}_${safe}`);
  }
});

const upload = multer({
  storage,
  limits: { fileSize: 25 * 1024 * 1024 }
});

uploadsRouter.get(
  "/",
  requireAuth,
  requireCompany,
  asyncHandler(async (req, res) => {
  const company = (req as any).company as { companyId: string };
  const batches = await prisma.uploadBatch.findMany({
    where: { companyId: company.companyId },
    orderBy: { createdAt: "desc" },
    take: 50
  });
  res.json({ batches });
  })
);

async function handleUpload(req: any, res: any, sourceType: UploadSourceType) {
  const user = req.user as { id: string };
  const company = req.company as { companyId: string };
  if (!req.file) return res.status(400).json({ error: "FILE_REQUIRED" });

  const batch = await prisma.uploadBatch.create({
    data: {
      companyId: company.companyId,
      userId: user.id,
      sourceType,
      filename: req.file.originalname,
      status: UploadStatus.PROCESSING
    }
  });

  try {
    const { inserted, total } = await parseAndInsertRows({
      sourceType,
      companyId: company.companyId,
      uploadBatchId: batch.id,
      filePath: req.file.path
    });

    const updated = await prisma.uploadBatch.update({
      where: { id: batch.id },
      data: { status: UploadStatus.COMPLETED, rowsTotal: total, rowsInserted: inserted }
    });

    await prisma.auditLog.create({
      data: {
        companyId: company.companyId,
        userId: user.id,
        action: "UPLOAD_COMPLETED",
        entityType: "UploadBatch",
        entityId: batch.id,
        meta: { sourceType, filename: req.file.originalname, total, inserted }
      }
    });

    return res.status(201).json({ batch: updated });
  } catch (e) {
    const message = e instanceof Error ? e.message : "Upload failed";
    await prisma.uploadBatch.update({ where: { id: batch.id }, data: { status: UploadStatus.FAILED, errorMessage: message } });
    await prisma.auditLog.create({
      data: {
        companyId: company.companyId,
        userId: user.id,
        action: "UPLOAD_FAILED",
        entityType: "UploadBatch",
        entityId: batch.id,
        meta: { sourceType, filename: req.file.originalname, error: message }
      }
    });
    return res.status(400).json({ error: "UPLOAD_FAILED", message });
  }
}

uploadsRouter.post(
  "/books",
  requireAuth,
  requireCompany,
  requireRole(CompanyRole.ACCOUNTANT),
  upload.single("file"),
  asyncHandler(async (req, res) => handleUpload(req as any, res as any, UploadSourceType.BOOKS))
);

uploadsRouter.post(
  "/form26as",
  requireAuth,
  requireCompany,
  requireRole(CompanyRole.ACCOUNTANT),
  upload.single("file"),
  asyncHandler(async (req, res) => handleUpload(req as any, res as any, UploadSourceType.FORM26AS))
);

uploadsRouter.post(
  "/tracesConso",
  requireAuth,
  requireCompany,
  requireRole(CompanyRole.ACCOUNTANT),
  upload.single("file"),
  asyncHandler(async (req, res) => handleUpload(req as any, res as any, "TRACES_CONSO" as any))
);

uploadsRouter.post(
  "/challans",
  requireAuth,
  requireCompany,
  requireRole(CompanyRole.ACCOUNTANT),
  upload.single("file"),
  asyncHandler(async (req, res) => handleUpload(req as any, res as any, "CHALLANS" as any))
);

uploadsRouter.post(
  "/tdsPayable",
  requireAuth,
  requireCompany,
  requireRole(CompanyRole.ACCOUNTANT),
  upload.single("file"),
  asyncHandler(async (req, res) => handleUpload(req as any, res as any, "TDS_PAYABLE" as any))
);

uploadsRouter.post(
  "/applicabilityMaster",
  requireAuth,
  requireCompany,
  requireRole(CompanyRole.ACCOUNTANT),
  upload.single("file"),
  asyncHandler(async (req, res) => handleUpload(req as any, res as any, "APPLICABILITY_MASTER" as any))
);

uploadsRouter.post(
  "/lowerDeduction",
  requireAuth,
  requireCompany,
  requireRole(CompanyRole.ACCOUNTANT),
  upload.single("file"),
  asyncHandler(async (req, res) => handleUpload(req as any, res as any, "LOWER_DEDUCTION" as any))
);

uploadsRouter.delete(
  "/batch/:id",
  requireAuth,
  requireCompany,
  requireRole(CompanyRole.ADMIN),
  asyncHandler(async (req, res) => {
  const user = (req as any).user as { id: string };
  const company = (req as any).company as { companyId: string };
  const schema = z.object({ id: z.string().uuid() });
  const { id } = schema.parse(req.params);

  const batch = await prisma.uploadBatch.findFirst({ where: { id, companyId: company.companyId } });
  if (!batch) return res.status(404).json({ error: "NOT_FOUND" });

  await prisma.uploadBatch.delete({ where: { id } });
  await prisma.auditLog.create({
    data: { companyId: company.companyId, userId: user.id, action: "UPLOAD_DELETED", entityType: "UploadBatch", entityId: id }
  });
  res.json({ ok: true });
  })
);
