import fs from "node:fs/promises";
import type { Request, Response } from "express";

import { downloadsService } from "../services/downloads.service.js";
import { parsePositiveInt } from "../utils/params.js";
import { successResponse } from "../utils/response.js";

function auth(req: Request) {
  if (!req.authContext) throw new Error("Auth context missing");
  return req.authContext;
}

export const downloadsController = {
  async list(req: Request, res: Response) {
    const data = await downloadsService.list(auth(req));
    res.status(200).json(successResponse(data));
  },

  async getLink(req: Request, res: Response) {
    const outputId = parsePositiveInt(req.params.id, "Download ID");
    const data = await downloadsService.getDownloadLink(auth(req), outputId);
    res.status(200).json(successResponse({ url: data.url }));
  },

  async streamRaw(req: Request, res: Response) {
    const outputId = parsePositiveInt(req.params.id, "Download ID");
    const data = await downloadsService.getDownloadLink(auth(req), outputId);
    const stat = await fs.stat(data.filePath);
    res.setHeader("Content-Length", String(stat.size));
    res.sendFile(data.filePath);
  },
};

