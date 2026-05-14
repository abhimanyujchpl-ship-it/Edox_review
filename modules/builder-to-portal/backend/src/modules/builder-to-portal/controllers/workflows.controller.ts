import type { Request, Response } from "express";

import { workflowsService } from "../services/workflows.service.js";
import { parsePositiveInt } from "../utils/params.js";
import { successResponse } from "../utils/response.js";
import { workflowSchema } from "../validators/builderSchemas.js";
import { validateOrThrow } from "../validators/validate.js";

function auth(req: Request) {
  if (!req.authContext) throw new Error("Auth context missing");
  return req.authContext;
}

export const workflowsController = {
  async listByPortal(req: Request, res: Response) {
    const portalId = parsePositiveInt(req.params.portalId, "Portal ID");
    const data = await workflowsService.list(auth(req), portalId);
    res.status(200).json(successResponse(data));
  },

  async get(req: Request, res: Response) {
    const workflowId = parsePositiveInt(req.params.id, "Workflow ID");
    const data = await workflowsService.get(auth(req), workflowId);
    res.status(200).json(successResponse(data));
  },

  async create(req: Request, res: Response) {
    const payload = validateOrThrow(workflowSchema, req.body);
    const data = await workflowsService.create(auth(req), payload);
    res.status(201).json(successResponse(data));
  },

  async update(req: Request, res: Response) {
    const workflowId = parsePositiveInt(req.params.id, "Workflow ID");
    const payload = validateOrThrow(workflowSchema.partial(), req.body);
    const data = await workflowsService.update(auth(req), workflowId, payload);
    res.status(200).json(successResponse(data));
  },

  async remove(req: Request, res: Response) {
    const workflowId = parsePositiveInt(req.params.id, "Workflow ID");
    const data = await workflowsService.remove(auth(req), workflowId);
    res.status(200).json(successResponse(data));
  },

  async duplicate(req: Request, res: Response) {
    const workflowId = parsePositiveInt(req.params.id, "Workflow ID");
    const data = await workflowsService.duplicate(auth(req), workflowId);
    res.status(200).json(successResponse(data));
  },

  async import(req: Request, res: Response) {
    const payload = validateOrThrow(workflowSchema, req.body?.definition || req.body);
    const portalId = parsePositiveInt(String(req.body?.portal_id || payload.portal_id), "Portal ID");
    const data = await workflowsService.import(auth(req), {
      portal_id: portalId,
      definition: payload,
    });
    res.status(201).json(successResponse(data));
  },

  async export(req: Request, res: Response) {
    const workflowId = parsePositiveInt(req.params.id, "Workflow ID");
    const data = await workflowsService.export(auth(req), workflowId);
    res.status(200).json(successResponse(data));
  },
};
