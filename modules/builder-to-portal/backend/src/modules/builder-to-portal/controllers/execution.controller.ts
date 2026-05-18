import type { Request, Response } from "express";

import { executionService } from "../services/execution.service.js";
import { parsePositiveInt } from "../utils/params.js";
import { successResponse } from "../utils/response.js";
import { runWorkflowSchema } from "../validators/builderSchemas.js";
import { validateOrThrow } from "../validators/validate.js";

function auth(req: Request) {
  if (!req.authContext) throw new Error("Auth context missing");
  return req.authContext;
}

export const executionController = {
  async run(req: Request, res: Response) {
    const workflowId = parsePositiveInt(req.params.id, "Workflow ID");
    const payload = validateOrThrow(runWorkflowSchema, req.body || {});
    const data = await executionService.runWorkflow(auth(req), workflowId, payload);
    res.status(200).json(successResponse(data));
  },

  async cancel(req: Request, res: Response) {
    const runId = parsePositiveInt(req.params.runId, "Run ID");
    const data = await executionService.cancelRun(auth(req), runId);
    res.status(200).json(successResponse(data));
  },

  async continue(req: Request, res: Response) {
    const runId = parsePositiveInt(req.params.runId, "Run ID");
    const data = await executionService.continueRun(auth(req), runId);
    res.status(200).json(successResponse(data));
  },

  async list(req: Request, res: Response) {
    const data = await executionService.listRuns(auth(req));
    res.status(200).json(successResponse(data));
  },

  async get(req: Request, res: Response) {
    const runId = parsePositiveInt(req.params.runId, "Run ID");
    const data = await executionService.getRun(auth(req), runId);
    res.status(200).json(successResponse(data));
  },

  async logs(req: Request, res: Response) {
    const runId = parsePositiveInt(req.params.runId, "Run ID");
    const data = await executionService.listLogs(auth(req), runId);
    res.status(200).json(successResponse(data));
  },

  async outputs(req: Request, res: Response) {
    const runId = parsePositiveInt(req.params.runId, "Run ID");
    const data = await executionService.listOutputs(auth(req), runId);
    res.status(200).json(successResponse(data));
  },
};
