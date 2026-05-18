import { ERROR_CODES } from "../constants/errorCodes.js";
import type { AuthContext } from "../dto/authContext.js";
import { selectorsRepository } from "../repositories/selectors.repository.js";
import { portalsRepository } from "../repositories/portals.repository.js";
import { workflowsRepository } from "../repositories/workflows.repository.js";
import { AppError } from "../utils/appError.js";

type PortalCreateInput = {
  name: string;
  code: string;
  description?: string | null;
  base_url: string;
  login_url?: string | null;
  login_required: boolean;
  captcha_required: boolean;
  otp_required: boolean;
  default_timeout_ms: number;
  headless_default: boolean;
  is_active: boolean;
  company_id?: number | null;
  license_id?: number;
};

export const portalsService = {
  async list(auth: AuthContext) {
    return portalsRepository.list(auth.licenseId, auth.companyId);
  },

  async getById(auth: AuthContext, portalId: number) {
    const portal = await portalsRepository.findById(portalId, auth.licenseId, auth.companyId);
    if (!portal) {
      throw new AppError("Portal not found.", {
        statusCode: 404,
        errorCode: ERROR_CODES.RESOURCE_NOT_FOUND,
      });
    }
    return portal;
  },

  async create(auth: AuthContext, payload: PortalCreateInput) {
    return portalsRepository.create({
      ...payload,
      license_id: auth.licenseId,
      created_by: auth.userId,
      description: payload.description ?? null,
      login_url: payload.login_url ?? null,
      company_id: payload.company_id ?? auth.companyId,
    });
  },

  async update(auth: AuthContext, portalId: number, payload: Partial<Parameters<typeof portalsRepository.update>[1]>) {
    await this.getById(auth, portalId);
    return portalsRepository.update(portalId, payload);
  },

  async remove(auth: AuthContext, portalId: number) {
    await this.getById(auth, portalId);
    await portalsRepository.remove(portalId);
    return { success: true };
  },

  async exportConfig(auth: AuthContext, portalId: number) {
    const portal = await this.getById(auth, portalId);
    const selectors = await selectorsRepository.listByPortal(portalId);
    const workflows = await workflowsRepository.listByPortal(portalId);
    return {
      portal,
      selectors,
      workflows,
    };
  },
};
