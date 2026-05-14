import type { Request, Response } from "express";

import { portalsService } from "../services/portals.service.js";
import { parsePositiveInt } from "../utils/params.js";
import { successResponse } from "../utils/response.js";
import { portalSchema } from "../validators/builderSchemas.js";
import { validateOrThrow } from "../validators/validate.js";

function auth(req: Request) {
  if (!req.authContext) throw new Error("Auth context missing");
  return req.authContext;
}

export const portalsController = {
  async list(req: Request, res: Response) {
    const data = await portalsService.list(auth(req));
    res.status(200).json(successResponse(data));
  },

  async get(req: Request, res: Response) {
    const portalId = parsePositiveInt(req.params.id, "Portal ID");
    const data = await portalsService.getById(auth(req), portalId);
    res.status(200).json(successResponse(data));
  },

  async create(req: Request, res: Response) {
    const payload = validateOrThrow(portalSchema, req.body);
    const data = await portalsService.create(auth(req), payload);
    res.status(201).json(successResponse(data));
  },

  async update(req: Request, res: Response) {
    const portalId = parsePositiveInt(req.params.id, "Portal ID");
    const payload = validateOrThrow(portalSchema.partial(), req.body);
    const data = await portalsService.update(auth(req), portalId, payload);
    res.status(200).json(successResponse(data));
  },

  async remove(req: Request, res: Response) {
    const portalId = parsePositiveInt(req.params.id, "Portal ID");
    const data = await portalsService.remove(auth(req), portalId);
    res.status(200).json(successResponse(data));
  },

  async export(req: Request, res: Response) {
    const portalId = parsePositiveInt(req.params.id, "Portal ID");
    const data = await portalsService.exportConfig(auth(req), portalId);
    res.status(200).json(successResponse(data));
  },
};

