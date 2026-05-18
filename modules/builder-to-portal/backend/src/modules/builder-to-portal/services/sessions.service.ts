import { browserManager } from "../../../automation/core/browser-manager.js";
import type { AuthContext } from "../dto/authContext.js";
import { sessionsRepository } from "../repositories/sessions.repository.js";
import { AppError } from "../utils/appError.js";
import { ERROR_CODES } from "../constants/errorCodes.js";

export const sessionsService = {
  async list(auth: AuthContext) {
    return sessionsRepository.list(auth.licenseId);
  },

  async close(auth: AuthContext, sessionId: number) {
    const session = await sessionsRepository.findById(sessionId);
    if (!session || session.license_id !== auth.licenseId) {
      throw new AppError("Session not found.", {
        statusCode: 404,
        errorCode: ERROR_CODES.RESOURCE_NOT_FOUND,
      });
    }
    await sessionsRepository.close(sessionId);
    await browserManager.closeContext(session.browser_context_key);
    return { success: true };
  },
};

