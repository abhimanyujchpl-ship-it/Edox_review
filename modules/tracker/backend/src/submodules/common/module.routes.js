import { Router } from "express";
import { createModuleRepository } from "./module.repository.js";
import { createModuleService } from "./module.service.js";

function sendError(res, error) {
  const status = Number(error?.status || 500);
  res.status(status).json({
    detail: error?.message || "Internal server error",
    details: Array.isArray(error?.details) ? error.details : undefined
  });
}

function parseBody(req) {
  const body = req.body || {};
  if (typeof body === "object" && !Array.isArray(body)) return body;
  return {};
}

export function createModuleRouter({ moduleKey, moduleLabel }) {
  const repository = createModuleRepository(moduleKey);
  const service = createModuleService(moduleKey, moduleLabel, repository);
  const router = Router();

  router.get("/", async (_req, res) => {
    try {
      res.status(200).json(await service.listModule());
    } catch (error) {
      sendError(res, error);
    }
  });

  router.post("/import/preview", async (req, res) => {
    try {
      res.status(200).json(await service.previewRows(req.body || {}));
    } catch (error) {
      sendError(res, error);
    }
  });

  router.post("/import", async (req, res) => {
    try {
      res.status(200).json(await service.importRows(req.body || {}));
    } catch (error) {
      sendError(res, error);
    }
  });

  router.get("/upload-batches", async (_req, res) => {
    try {
      res.status(200).json(await service.listUploadBatches());
    } catch (error) {
      sendError(res, error);
    }
  });

  router.get("/upload-batches/:id", async (req, res) => {
    try {
      res.status(200).json(await service.getUploadBatchById(req.params.id));
    } catch (error) {
      sendError(res, error);
    }
  });

  router.delete("/upload-batches/:id", async (req, res) => {
    try {
      res.status(200).json(await service.deleteUploadBatch(req.params.id));
    } catch (error) {
      sendError(res, error);
    }
  });

  router.get("/:id", async (req, res) => {
    try {
      res.status(200).json(await service.getModuleById(req.params.id));
    } catch (error) {
      sendError(res, error);
    }
  });

  router.post("/", async (req, res) => {
    try {
      res.status(201).json(await service.createModule(parseBody(req)));
    } catch (error) {
      sendError(res, error);
    }
  });

  router.put("/:id", async (req, res) => {
    try {
      res.status(200).json(await service.updateModule(req.params.id, parseBody(req)));
    } catch (error) {
      sendError(res, error);
    }
  });

  router.delete("/:id", async (req, res) => {
    try {
      res.status(200).json(await service.deleteModule(req.params.id));
    } catch (error) {
      sendError(res, error);
    }
  });

  router.post("/:id/attachments", async (req, res) => {
    try {
      res.status(200).json(await service.addAttachment(req.params.id, req.body || {}));
    } catch (error) {
      sendError(res, error);
    }
  });

  return router;
}
