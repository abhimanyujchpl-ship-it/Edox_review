import type { Request, Response } from "express";

import { sessionsService } from "../services/sessions.service.js";
import { parsePositiveInt } from "../utils/params.js";
import { successResponse } from "../utils/response.js";

function auth(req: Request) {
  if (!req.authContext) throw new Error("Auth context missing");
  return req.authContext;
}

export const sessionsController = {
  async list(req: Request, res: Response) {
    const data = await sessionsService.list(auth(req));
    res.status(200).json(successResponse(data));
  },

  async close(req: Request, res: Response) {
    const sessionId = parsePositiveInt(req.params.sessionId, "Session ID");
    const data = await sessionsService.close(auth(req), sessionId);
    res.status(200).json(successResponse(data));
  },
};

