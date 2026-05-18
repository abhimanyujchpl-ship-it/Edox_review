import { Router } from "express";

import { downloadsController } from "../controllers/downloads.controller.js";
import { executionController } from "../controllers/execution.controller.js";
import { portalsController } from "../controllers/portals.controller.js";
import { selectorsController } from "../controllers/selectors.controller.js";
import { sessionsController } from "../controllers/sessions.controller.js";
import { workflowsController } from "../controllers/workflows.controller.js";
import { asyncHandler } from "../middleware/asyncHandler.js";
import { authMiddleware } from "../middleware/authMiddleware.js";

export const builderRouter = Router();

builderRouter.use(authMiddleware);

builderRouter.get("/portals", asyncHandler(portalsController.list));
builderRouter.post("/portals", asyncHandler(portalsController.create));
builderRouter.get("/portals/:id", asyncHandler(portalsController.get));
builderRouter.put("/portals/:id", asyncHandler(portalsController.update));
builderRouter.delete("/portals/:id", asyncHandler(portalsController.remove));
builderRouter.get("/portals/:id/export", asyncHandler(portalsController.export));

builderRouter.get("/portals/:portalId/selectors", asyncHandler(selectorsController.listByPortal));
builderRouter.post("/selectors", asyncHandler(selectorsController.create));
builderRouter.put("/selectors/:id", asyncHandler(selectorsController.update));
builderRouter.delete("/selectors/:id", asyncHandler(selectorsController.remove));
builderRouter.post("/selectors/generate", asyncHandler(selectorsController.generate));
builderRouter.post("/selectors/test", asyncHandler(selectorsController.test));

builderRouter.get("/portals/:portalId/workflows", asyncHandler(workflowsController.listByPortal));
builderRouter.post("/workflows", asyncHandler(workflowsController.create));
builderRouter.post("/workflows/import", asyncHandler(workflowsController.import));
builderRouter.get("/workflows/:id", asyncHandler(workflowsController.get));
builderRouter.put("/workflows/:id", asyncHandler(workflowsController.update));
builderRouter.delete("/workflows/:id", asyncHandler(workflowsController.remove));
builderRouter.post("/workflows/:id/duplicate", asyncHandler(workflowsController.duplicate));
builderRouter.get("/workflows/:id/export", asyncHandler(workflowsController.export));

builderRouter.post("/workflows/:id/run", asyncHandler(executionController.run));
builderRouter.post("/runs/:runId/cancel", asyncHandler(executionController.cancel));
builderRouter.post("/runs/:runId/continue", asyncHandler(executionController.continue));
builderRouter.get("/runs", asyncHandler(executionController.list));
builderRouter.get("/runs/:runId", asyncHandler(executionController.get));
builderRouter.get("/runs/:runId/logs", asyncHandler(executionController.logs));
builderRouter.get("/runs/:runId/outputs", asyncHandler(executionController.outputs));

builderRouter.get("/sessions", asyncHandler(sessionsController.list));
builderRouter.delete("/sessions/:sessionId", asyncHandler(sessionsController.close));

builderRouter.get("/downloads", asyncHandler(downloadsController.list));
builderRouter.get("/downloads/:id/file", asyncHandler(downloadsController.getLink));
builderRouter.get("/downloads/:id/raw", asyncHandler(downloadsController.streamRaw));
