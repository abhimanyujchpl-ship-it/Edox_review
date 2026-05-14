import type { Page } from "playwright";

import { env } from "../../config/env.js";
import { ERROR_CODES } from "../../modules/builder-to-portal/constants/errorCodes.js";
import type {
  PortalRecord,
  SelectorRecord,
  WorkflowRecord,
  WorkflowStepRecord,
} from "../../modules/builder-to-portal/dto/models.js";
import { runsRepository } from "../../modules/builder-to-portal/repositories/runs.repository.js";
import { sessionsRepository } from "../../modules/builder-to-portal/repositories/sessions.repository.js";
import {
  detectManualChallenge,
  detectSessionIssue,
} from "../../modules/builder-to-portal/utils/portalCompliance.js";
import { AppError } from "../../modules/builder-to-portal/utils/appError.js";
import { actionRegistry } from "../actions/actionRegistry.js";
import type { RuntimeContext } from "../shared/types.js";
import { closeAutomationSession, openAutomationSession } from "./session-manager.js";
import { resolveStepSelector } from "./selector-engine.js";
import { captureFailureScreenshot } from "./screenshot-manager.js";
import { resolveStepValue } from "./variable-engine.js";
import { validateStepResult } from "../validations/stepValidation.js";

type RunRequest = {
  runId: number;
  portal: PortalRecord;
  workflow: WorkflowRecord;
  steps: WorkflowStepRecord[];
  selectors: SelectorRecord[];
  userContext: {
    userId: number;
    licenseId: number;
    companyId: number | null;
  };
  runtimeInputs: Record<string, string>;
  credentials?: { username?: string; password?: string };
  companyContext?: { pan?: string; tan?: string; gstin?: string };
  headless: boolean;
  debugMode: boolean;
  manualInterventionMode: boolean;
};

function normalizeErrorMessage(error: unknown): string {
  if (error instanceof AppError) return error.message;
  if (error instanceof Error) return error.message;
  return "Execution failed.";
}

function clamp(value: number, min: number, max: number): number {
  return Math.min(max, Math.max(min, value));
}

class WorkflowRunner {
  private activeRuns = new Set<number>();
  private cancelSignals = new Set<number>();
  private manualContinueSignals = new Set<number>();

  requestCancel(runId: number): void {
    this.cancelSignals.add(runId);
  }

  requestManualContinue(runId: number): void {
    this.manualContinueSignals.add(runId);
  }

  private consumeManualContinueSignal(runId: number): boolean {
    if (!this.manualContinueSignals.has(runId)) return false;
    this.manualContinueSignals.delete(runId);
    return true;
  }

  private isCancelRequested(runId: number): boolean {
    return this.cancelSignals.has(runId);
  }

  isRunning(runId: number): boolean {
    return this.activeRuns.has(runId);
  }

  private async captureSessionSnapshot(page: Page): Promise<{
    url: string;
    title: string;
    bodyText: string;
  }> {
    const url = page.url() || "";
    const title = await page.title().catch(() => "");
    const bodyText = await page
      .locator("body")
      .innerText({ timeout: 2000 })
      .catch(() => "");
    return { url, title, bodyText: bodyText.slice(0, 10000) };
  }

  private async validateSessionState(input: {
    runId: number;
    stepId: number | null;
    page: Page;
    manualInterventionMode: boolean;
    allowLoginPage: boolean;
  }): Promise<void> {
    const snapshot = await this.captureSessionSnapshot(input.page);
    const issue = detectSessionIssue(snapshot);
    if (issue) {
      if (issue.code === "login_required" && input.allowLoginPage) {
        await runsRepository.insertLog({
          run_id: input.runId,
          step_id: input.stepId,
          level: "debug",
          message: "Login page detected during authentication steps.",
          details: {
            session_issue: issue.code,
            current_url: snapshot.url,
          },
        });
      } else {
        await runsRepository.insertLog({
          run_id: input.runId,
          step_id: input.stepId,
          level: issue.code === "login_required" ? "warn" : "error",
          message: issue.message,
          details: {
            session_issue: issue.code,
            current_url: snapshot.url,
            page_title: snapshot.title,
          },
        });
        throw new AppError(issue.message, {
          statusCode: 400,
          errorCode: ERROR_CODES.EXECUTION_FAILED,
          details: { session_issue: issue.code, stepId: input.stepId },
        });
      }
    }

    if (input.manualInterventionMode) {
      const challenge = detectManualChallenge(snapshot);
      if (challenge) {
        await runsRepository.insertLog({
          run_id: input.runId,
          step_id: input.stepId,
          level: "warn",
          message: challenge.message,
          details: {
            challenge: challenge.code,
            next_action: "Complete challenge manually, then click Continue automation.",
          },
        });
      }
    }
  }

  private computeRetryBackoff(step: WorkflowStepRecord, attempt: number): number {
    const configuredBase = Number(step.step_config?.retry_backoff_ms || 1000);
    const baseMs = Number.isFinite(configuredBase) ? clamp(configuredBase, 500, 30000) : 1000;
    const multiplier = Math.pow(2, attempt);
    return clamp(baseMs * multiplier, 500, 60000);
  }

  async run(request: RunRequest): Promise<void> {
    if (this.activeRuns.size >= env.maxConcurrentRuns) {
      throw new AppError("Maximum concurrent workflow run limit reached.", {
        statusCode: 429,
        errorCode: ERROR_CODES.RATE_LIMITED,
        details: { maxConcurrentRuns: env.maxConcurrentRuns },
      });
    }

    this.activeRuns.add(request.runId);
    const startTime = Date.now();
    const selectorMap = new Map(request.selectors.map((selector) => [selector.id, selector]));

const runtime: RuntimeContext = {
      runtimeInputs: { ...request.runtimeInputs, __run_id: String(request.runId) },
      credentials: request.credentials || {},
      company: request.companyContext || {},
      env: process.env,
      previousOutputs: {},
    };

    let sessionRecord: Awaited<ReturnType<typeof openAutomationSession>>["session"] | null = null;
    let sessionRuntime: Awaited<ReturnType<typeof openAutomationSession>>["runtime"] | null = null;
    let runStatus: "success" | "failed" | "cancelled" = "success";
    let errorStepId: number | null = null;
    let errorMessage: string | null = null;
    let authenticationLikelyCompleted = false;

    try {
      await runsRepository.updateRunStatus(request.runId, {
        status: "running",
      });

      const opened = await openAutomationSession({
        userId: request.userContext.userId,
        licenseId: request.userContext.licenseId,
        companyId: request.userContext.companyId,
        portalId: request.workflow.portal_id,
        headless: request.headless,
      });

      sessionRecord = opened.session;
      sessionRuntime = opened.runtime;
      await runsRepository.updateRunStatus(request.runId, {
        status: "running",
        session_id: sessionRecord.id,
      });

      await runsRepository.insertLog({
        run_id: request.runId,
        step_id: null,
        level: "info",
        message: "Run initialized with compliance controls.",
        details: {
          portal: request.portal.name,
          portal_code: request.portal.code,
          manual_intervention_mode: request.manualInterventionMode,
          headless_mode: request.headless,
          user_id: request.userContext.userId,
        },
      });

      await sessionsRepository.updateState(sessionRecord.id, {
        current_url: sessionRuntime.page.url() || null,
        current_state: "running",
      });

      for (const step of request.steps.sort((a, b) => a.step_order - b.step_order)) {
        if (this.isCancelRequested(request.runId)) {
          runStatus = "cancelled";
          await runsRepository.insertLog({
            run_id: request.runId,
            step_id: step.id,
            level: "warn",
            message: "Run cancelled by user request.",
          });
          break;
        }

        const selector = resolveStepSelector(step, selectorMap);
        const resolvedValue = resolveStepValue(step, runtime);

        await sessionsRepository.updateState(sessionRecord.id, {
          current_url: sessionRuntime.page.url() || null,
          current_state: `step_${step.step_order}_start`,
        });

        await this.validateSessionState({
          runId: request.runId,
          stepId: step.id,
          page: sessionRuntime.page,
          manualInterventionMode: request.manualInterventionMode,
          allowLoginPage: !authenticationLikelyCompleted,
        });

        await runsRepository.insertLog({
          run_id: request.runId,
          step_id: step.id,
          level: "info",
          message: `Starting step ${step.step_order}: ${step.step_name}`,
          details: {
            action: step.action_type,
            selector,
            value_source: step.value_source,
          },
        });

        if (step.wait_before_ms > 0) {
          await sessionRuntime.page.waitForTimeout(step.wait_before_ms);
        }

        const actionExecutor = actionRegistry[step.action_type];
        if (!actionExecutor) {
          throw new AppError(`Action "${step.action_type}" is not allowlisted.`, {
            statusCode: 400,
            errorCode: ERROR_CODES.ACTION_NOT_ALLOWED,
            details: { stepId: step.id },
          });
        }

        let actionOutput: Record<string, unknown> | undefined;
        let actionError: unknown = null;

        for (let attempt = 0; attempt <= step.retry_count; attempt += 1) {
          try {
            const actionResult = await actionExecutor({
              workflow: request.workflow,
              step,
              page: sessionRuntime.page,
              frame: sessionRuntime.currentFrame,
              selectorMap,
              resolvedValue,
              runtime,
              session: sessionRuntime,
              control: {
                runId: request.runId,
                isCancelRequested: () => this.isCancelRequested(request.runId),
                consumeManualContinueSignal: () => this.consumeManualContinueSignal(request.runId),
              },
            });
            if (actionResult.switchToFrame !== undefined) {
              sessionRuntime.currentFrame = actionResult.switchToFrame;
            }
            actionOutput = actionResult.output;
            if (actionResult.message) {
              await runsRepository.insertLog({
                run_id: request.runId,
                step_id: step.id,
                level: "debug",
                message: actionResult.message,
              });
            }
            actionError = null;
            break;
          } catch (error) {
            actionError = error;
            await runsRepository.insertLog({
              run_id: request.runId,
              step_id: step.id,
              level: "warn",
              message: `Attempt ${attempt + 1} failed for step ${step.step_name}`,
              details: {
                error: normalizeErrorMessage(error),
                retry: attempt,
              },
            });
            if (attempt < step.retry_count) {
              const backoffMs = this.computeRetryBackoff(step, attempt);
              await runsRepository.insertLog({
                run_id: request.runId,
                step_id: step.id,
                level: "debug",
                message: `Safe retry backoff ${backoffMs} ms before next attempt.`,
              });
              await sessionRuntime.page.waitForTimeout(backoffMs);
              continue;
            }
          }
        }

        if (actionError) {
          let screenshotPath: string | null = null;
          if (step.screenshot_on_failure) {
            try {
              screenshotPath = await captureFailureScreenshot(sessionRuntime.page, request.runId, step.id);
            } catch {
              screenshotPath = null;
            }
          }
          await runsRepository.insertLog({
            run_id: request.runId,
            step_id: step.id,
            level: "error",
            message: normalizeErrorMessage(actionError),
            details: { failed_action: step.action_type },
            screenshot_path: screenshotPath,
          });

          if (!step.continue_on_failure) {
            errorStepId = step.id;
            throw actionError;
          }
        }

        const validationResult = await validateStepResult({
          page: sessionRuntime.page,
          frame: sessionRuntime.currentFrame,
          step,
          selector,
          actionOutput,
        });
        await runsRepository.insertLog({
          run_id: request.runId,
          step_id: step.id,
          level: validationResult.passed ? "info" : "warn",
          message: validationResult.message,
          details: {
            validation_rule: step.validation_rule?.type || "none",
            passed: validationResult.passed,
          },
        });

        if (!validationResult.passed && !step.continue_on_failure) {
          errorStepId = step.id;
          throw new AppError(validationResult.message, {
            statusCode: 400,
            errorCode: ERROR_CODES.EXECUTION_FAILED,
            details: { stepId: step.id },
          });
        }

        if (actionOutput) {
          const outputKey = step.runtime_input_key || `step_${step.step_order}_output`;
          runtime.previousOutputs[outputKey] = actionOutput;

          if (typeof actionOutput.file_path === "string") {
            await runsRepository.insertOutput({
              run_id: request.runId,
              step_id: step.id,
              output_type: "file",
              output_key: outputKey,
              output_value: actionOutput,
              file_path: actionOutput.file_path,
              file_name: typeof actionOutput.file_name === "string" ? actionOutput.file_name : null,
              mime_type: typeof actionOutput.mime_type === "string" ? actionOutput.mime_type : null,
            });
          } else {
            await runsRepository.insertOutput({
              run_id: request.runId,
              step_id: step.id,
              output_type: "json",
              output_key: outputKey,
              output_value: actionOutput,
            });
          }
        }

        if (step.wait_after_ms > 0) {
          await sessionRuntime.page.waitForTimeout(step.wait_after_ms);
        }

        const currentUrlLower = (sessionRuntime.page.url() || "").toLowerCase();
        const isOnLoginPage = currentUrlLower.includes("/login") || currentUrlLower.includes("#/login");
        if (!isOnLoginPage) authenticationLikelyCompleted = true;

        await this.validateSessionState({
          runId: request.runId,
          stepId: step.id,
          page: sessionRuntime.page,
          manualInterventionMode: request.manualInterventionMode,
          allowLoginPage: step.action_type === "open_url",
        });

        await sessionsRepository.updateState(sessionRecord.id, {
          current_url: sessionRuntime.page.url() || null,
          current_state: `step_${step.step_order}_completed`,
        });

        if (step.action_type === "end") break;
      }
    } catch (error) {
      if (runStatus !== "cancelled") {
        runStatus = "failed";
      }
      errorMessage = normalizeErrorMessage(error);
      await runsRepository.insertLog({
        run_id: request.runId,
        step_id: errorStepId,
        level: "error",
        message: errorMessage,
      });
      if (sessionRecord) {
        await sessionsRepository.updateState(sessionRecord.id, {
          status: "error",
          current_url: sessionRuntime?.page.url() || null,
          current_state: "failed",
        });
      }
    } finally {
      const durationMs = Date.now() - startTime;
      await runsRepository.updateRunStatus(request.runId, {
        status: runStatus,
        completed_at: new Date().toISOString(),
        duration_ms: durationMs,
        error_step_id: errorStepId,
        error_message: errorMessage,
      });
      this.activeRuns.delete(request.runId);
      this.cancelSignals.delete(request.runId);
      this.manualContinueSignals.delete(request.runId);
      if (sessionRecord && !request.debugMode) {
        await closeAutomationSession(sessionRecord);
      } else if (sessionRecord) {
        await sessionsRepository.updateState(sessionRecord.id, {
          current_url: sessionRuntime?.page.url() || null,
          current_state: runStatus === "success" ? "completed_debug_session_open" : "debug_session_open",
        });
      }
    }
  }
}

export const workflowRunner = new WorkflowRunner();
