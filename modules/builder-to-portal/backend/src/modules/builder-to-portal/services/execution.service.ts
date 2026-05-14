import { workflowRunner } from "../../../automation/core/workflow-runner.js";
import { ERROR_CODES } from "../constants/errorCodes.js";
import type { AuthContext } from "../dto/authContext.js";
import { portalsRepository } from "../repositories/portals.repository.js";
import { runsRepository } from "../repositories/runs.repository.js";
import { selectorsRepository } from "../repositories/selectors.repository.js";
import { workflowsRepository } from "../repositories/workflows.repository.js";
import { AppError } from "../utils/appError.js";
import {
  isGovernmentPortal,
  requiresManualInterventionByDefault,
  shouldDefaultToVisibleBrowser,
} from "../utils/portalCompliance.js";

type ComplianceConsent = {
  authorized_access_confirmed?: boolean;
  portal_terms_accepted?: boolean;
  manual_challenge_acknowledged?: boolean;
  note?: string;
};

export const executionService = {
  async runWorkflow(
    auth: AuthContext,
    workflowId: number,
    payload: {
      runtime_inputs?: Record<string, string>;
      credentials?: { username?: string; password?: string };
      headless_mode?: boolean;
      debug_mode?: boolean;
      manual_intervention_mode?: boolean;
      compliance_consent?: ComplianceConsent;
    }
  ) {
    const workflow = await workflowsRepository.findById(workflowId);
    if (!workflow) {
      throw new AppError("Workflow not found.", {
        statusCode: 404,
        errorCode: ERROR_CODES.WORKFLOW_NOT_FOUND,
      });
    }
    const portal = await portalsRepository.findById(workflow.portal_id, auth.licenseId, auth.companyId);
    if (!portal) {
      throw new AppError("Portal out of scope.", {
        statusCode: 403,
        errorCode: ERROR_CODES.UNAUTHORIZED,
      });
    }
    const steps = await workflowsRepository.listSteps(workflow.id);
    const selectorIds = steps
      .map((step) => step.selector_id)
      .filter((id): id is number => typeof id === "number" && id > 0);
    const selectors = await selectorsRepository.findManyByIds(selectorIds);
    const governmentPortal = isGovernmentPortal(portal);
    const requireVisible = shouldDefaultToVisibleBrowser(portal);
    const manualInterventionMode =
      payload.manual_intervention_mode ?? requiresManualInterventionByDefault(portal);
    let headlessMode = payload.headless_mode ?? portal.headless_default;

    if (requireVisible && headlessMode) {
      headlessMode = false;
    }

    if (governmentPortal) {
      const consent = payload.compliance_consent;
      const hasConsent =
        consent?.authorized_access_confirmed === true &&
        consent?.portal_terms_accepted === true &&
        consent?.manual_challenge_acknowledged === true;
      if (!hasConsent) {
        throw new AppError(
          "Compliance consent is required for government portals. Confirm authorized access, portal terms, and manual challenge handling.",
          {
            statusCode: 400,
            errorCode: ERROR_CODES.VALIDATION_ERROR,
          }
        );
      }
    }

    const runtimeInputs = {
      ...(payload.runtime_inputs || {}),
      __manual_intervention_mode: String(manualInterventionMode),
      __compliance_authorized_access_confirmed: String(
        payload.compliance_consent?.authorized_access_confirmed === true
      ),
      __compliance_portal_terms_accepted: String(
        payload.compliance_consent?.portal_terms_accepted === true
      ),
      __compliance_manual_challenge_acknowledged: String(
        payload.compliance_consent?.manual_challenge_acknowledged === true
      ),
      __compliance_note: payload.compliance_consent?.note || "",
      __effective_headless_mode: String(headlessMode),
      __portal_is_government: String(governmentPortal),
    };

    const run = await runsRepository.createRun({
      workflow_id: workflow.id,
      portal_id: workflow.portal_id,
      user_id: auth.userId,
      company_id: auth.companyId,
      license_id: auth.licenseId,
      status: "queued",
      runtime_inputs: runtimeInputs,
    });

    void workflowRunner
      .run({
        runId: run.id,
        portal,
        workflow,
        steps,
        selectors,
        userContext: {
          userId: auth.userId,
          licenseId: auth.licenseId,
          companyId: auth.companyId,
        },
        runtimeInputs,
        credentials: payload.credentials,
        companyContext: {},
        headless: headlessMode,
        debugMode: payload.debug_mode ?? false,
        manualInterventionMode,
      })
      .catch(async (error) => {
        await runsRepository.insertLog({
          run_id: run.id,
          step_id: null,
          level: "error",
          message: error instanceof Error ? error.message : "Runner failure",
        });
        await runsRepository.updateRunStatus(run.id, {
          status: "failed",
          completed_at: new Date().toISOString(),
          error_message: error instanceof Error ? error.message : "Runner failure",
        });
      });

    return run;
  },

  async cancelRun(auth: AuthContext, runId: number) {
    const run = await runsRepository.findRun(runId);
    if (!run || run.license_id !== auth.licenseId) {
      throw new AppError("Run not found.", {
        statusCode: 404,
        errorCode: ERROR_CODES.RESOURCE_NOT_FOUND,
      });
    }
    workflowRunner.requestCancel(runId);
    await runsRepository.insertLog({
      run_id: runId,
      step_id: null,
      level: "warn",
      message: "Cancellation requested.",
    });
    return { success: true };
  },

  async continueRun(auth: AuthContext, runId: number) {
    const run = await runsRepository.findRun(runId);
    if (!run || run.license_id !== auth.licenseId) {
      throw new AppError("Run not found.", {
        statusCode: 404,
        errorCode: ERROR_CODES.RESOURCE_NOT_FOUND,
      });
    }
    if (run.status !== "running" && run.status !== "queued") {
      throw new AppError("Only active runs can be continued.", {
        statusCode: 400,
        errorCode: ERROR_CODES.VALIDATION_ERROR,
      });
    }
    workflowRunner.requestManualContinue(runId);
    await runsRepository.insertLog({
      run_id: runId,
      step_id: null,
      level: "info",
      message: "Manual continuation signal received from user.",
    });
    return { success: true };
  },

  async listRuns(auth: AuthContext) {
    return runsRepository.listRuns(auth.licenseId);
  },

  async getRun(auth: AuthContext, runId: number) {
    const run = await runsRepository.findRun(runId);
    if (!run || run.license_id !== auth.licenseId) {
      throw new AppError("Run not found.", {
        statusCode: 404,
        errorCode: ERROR_CODES.RESOURCE_NOT_FOUND,
      });
    }
    const workflow = await workflowsRepository.findById(run.workflow_id);
    const steps = workflow ? await workflowsRepository.listSteps(workflow.id) : [];
    return { run, workflow, steps };
  },

  async listLogs(auth: AuthContext, runId: number) {
    await this.getRun(auth, runId);
    return runsRepository.listLogs(runId);
  },

  async listOutputs(auth: AuthContext, runId: number) {
    await this.getRun(auth, runId);
    return runsRepository.listOutputs(runId);
  },
};
