import { ERROR_CODES } from "../constants/errorCodes.js";
import type { AuthContext } from "../dto/authContext.js";
import { portalsRepository } from "../repositories/portals.repository.js";
import { workflowsRepository, type WorkflowStepPayload } from "../repositories/workflows.repository.js";
import { AppError } from "../utils/appError.js";

type WorkflowCreateInput = {
  portal_id: number;
  name: string;
  code: string;
  description: string | null;
  is_active: boolean;
  steps: WorkflowStepPayload[];
};

async function assertPortalScope(auth: AuthContext, portalId: number) {
  const portal = await portalsRepository.findById(portalId, auth.licenseId, auth.companyId);
  if (!portal) {
    throw new AppError("Portal not found.", {
      statusCode: 404,
      errorCode: ERROR_CODES.RESOURCE_NOT_FOUND,
      details: { portalId },
    });
  }
  return portal;
}

export const workflowsService = {
  async list(auth: AuthContext, portalId: number) {
    await assertPortalScope(auth, portalId);
    return workflowsRepository.listByPortal(portalId);
  },

  async get(auth: AuthContext, workflowId: number) {
    const workflow = await workflowsRepository.findById(workflowId);
    if (!workflow) {
      throw new AppError("Workflow not found.", {
        statusCode: 404,
        errorCode: ERROR_CODES.WORKFLOW_NOT_FOUND,
      });
    }
    await assertPortalScope(auth, workflow.portal_id);
    const steps = await workflowsRepository.listSteps(workflowId);
    return { workflow, steps };
  },

  async create(auth: AuthContext, payload: WorkflowCreateInput) {
    await assertPortalScope(auth, payload.portal_id);
    return workflowsRepository.create(
      {
        portal_id: payload.portal_id,
        name: payload.name,
        code: payload.code,
        description: payload.description,
        is_active: payload.is_active,
        created_by: auth.userId,
      },
      payload.steps
    );
  },

  async update(
    auth: AuthContext,
    workflowId: number,
    payload: Partial<{
      portal_id: number;
      name: string;
      code: string;
      description: string | null;
      is_active: boolean;
      steps: WorkflowStepPayload[];
    }>
  ) {
    const existing = await workflowsRepository.findById(workflowId);
    if (!existing) {
      throw new AppError("Workflow not found.", {
        statusCode: 404,
        errorCode: ERROR_CODES.WORKFLOW_NOT_FOUND,
      });
    }
    await assertPortalScope(auth, existing.portal_id);
    const steps = payload.steps ?? (await workflowsRepository.listSteps(workflowId)).map((step) => ({
      step_order: step.step_order,
      step_name: step.step_name,
      action_type: step.action_type,
      selector_id: step.selector_id,
      url: step.url,
      value_source: step.value_source,
      fixed_value: step.fixed_value,
      runtime_input_key: step.runtime_input_key,
      wait_before_ms: step.wait_before_ms,
      wait_after_ms: step.wait_after_ms,
      timeout_ms: step.timeout_ms,
      retry_count: step.retry_count,
      continue_on_failure: step.continue_on_failure,
      screenshot_on_failure: step.screenshot_on_failure,
      validation_rule: step.validation_rule,
      step_config: step.step_config,
      notes: step.notes,
    }));
    return workflowsRepository.update(
      workflowId,
      {
        name: payload.name,
        code: payload.code,
        description: payload.description,
        is_active: payload.is_active,
      },
      steps
    );
  },

  async remove(auth: AuthContext, workflowId: number) {
    const workflow = await workflowsRepository.findById(workflowId);
    if (!workflow) {
      throw new AppError("Workflow not found.", {
        statusCode: 404,
        errorCode: ERROR_CODES.WORKFLOW_NOT_FOUND,
      });
    }
    await assertPortalScope(auth, workflow.portal_id);
    await workflowsRepository.remove(workflowId);
    return { success: true };
  },

  async duplicate(auth: AuthContext, workflowId: number) {
    const workflow = await workflowsRepository.findById(workflowId);
    if (!workflow) {
      throw new AppError("Workflow not found.", {
        statusCode: 404,
        errorCode: ERROR_CODES.WORKFLOW_NOT_FOUND,
      });
    }
    await assertPortalScope(auth, workflow.portal_id);
    return workflowsRepository.duplicate(workflowId, auth.userId);
  },

  async import(auth: AuthContext, payload: { portal_id: number; definition: WorkflowCreateInput }) {
    await assertPortalScope(auth, payload.portal_id);
    return this.create(auth, {
      ...payload.definition,
      portal_id: payload.portal_id,
    });
  },

  async export(auth: AuthContext, workflowId: number) {
    return this.get(auth, workflowId);
  },
};
