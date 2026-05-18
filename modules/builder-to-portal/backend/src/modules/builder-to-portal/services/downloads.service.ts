import path from "node:path";

import { env } from "../../../config/env.js";
import type { AuthContext } from "../dto/authContext.js";
import { runsRepository } from "../repositories/runs.repository.js";
import { AppError } from "../utils/appError.js";
import { ERROR_CODES } from "../constants/errorCodes.js";

function normalizePath(filePath: string): string {
  return path.resolve(filePath);
}

export const downloadsService = {
  async list(auth: AuthContext) {
    return runsRepository.listDownloads(auth.licenseId);
  },

  async getDownloadLink(auth: AuthContext, outputId: number) {
    const output = await runsRepository.findDownloadById(outputId, auth.licenseId);
    if (!output || !output.file_path) {
      throw new AppError("Download not found.", {
        statusCode: 404,
        errorCode: ERROR_CODES.RESOURCE_NOT_FOUND,
      });
    }
    const normalized = normalizePath(output.file_path);
    if (!normalized.startsWith(normalizePath(env.outputRoot))) {
      throw new AppError("Invalid download path.", {
        statusCode: 400,
        errorCode: ERROR_CODES.VALIDATION_ERROR,
      });
    }
    return {
      url: `/api/builder/downloads/${outputId}/raw`,
      filePath: normalized,
    };
  },
};
