import type { Request, Response } from "express";

import { selectorsService } from "../services/selectors.service.js";
import { parsePositiveInt } from "../utils/params.js";
import { successResponse } from "../utils/response.js";
import { selectorGenerateSchema, selectorSchema, selectorTestSchema } from "../validators/builderSchemas.js";
import { validateOrThrow } from "../validators/validate.js";

function auth(req: Request) {
  if (!req.authContext) throw new Error("Auth context missing");
  return req.authContext;
}

export const selectorsController = {
  async listByPortal(req: Request, res: Response) {
    const portalId = parsePositiveInt(req.params.portalId, "Portal ID");
    const data = await selectorsService.list(auth(req), portalId);
    res.status(200).json(successResponse(data));
  },

  async create(req: Request, res: Response) {
    const payload = validateOrThrow(selectorSchema, req.body);
    const data = await selectorsService.create(auth(req), payload);
    res.status(201).json(successResponse(data));
  },

  async update(req: Request, res: Response) {
    const selectorId = parsePositiveInt(req.params.id, "Selector ID");
    const payload = validateOrThrow(selectorSchema.partial(), req.body);
    const data = await selectorsService.update(auth(req), selectorId, {
      ...payload,
      selector_value: payload.selected_selector,
    });
    res.status(200).json(successResponse(data));
  },

  async remove(req: Request, res: Response) {
    const selectorId = parsePositiveInt(req.params.id, "Selector ID");
    const data = await selectorsService.remove(auth(req), selectorId);
    res.status(200).json(successResponse(data));
  },

  async generate(req: Request, res: Response) {
    const payload = validateOrThrow(selectorGenerateSchema, req.body);
    const data = selectorsService.generate({ outer_html: payload.outer_html });
    res.status(200).json(successResponse(data));
  },

  async test(req: Request, res: Response) {
    const payload = validateOrThrow(selectorTestSchema, req.body);
    const data = await selectorsService.testSelector(auth(req), payload);
    res.status(200).json(successResponse(data));
  },
};
