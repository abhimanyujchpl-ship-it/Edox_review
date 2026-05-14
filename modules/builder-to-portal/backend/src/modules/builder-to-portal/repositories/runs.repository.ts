import type {
  ExecutionLogRecord,
  OutputRecord,
  WorkflowRunRecord,
} from "../dto/models.js";
import { query } from "./builderDb.js";

export type RunCreatePayload = {
  workflow_id: number;
  portal_id: number;
  user_id: number;
  company_id: number | null;
  license_id: number;
  status: WorkflowRunRecord["status"];
  runtime_inputs: Record<string, string>;
};

export type LogPayload = {
  run_id: number;
  step_id: number | null;
  level: ExecutionLogRecord["level"];
  message: string;
  details?: Record<string, unknown> | null;
  screenshot_path?: string | null;
};

export type OutputPayload = {
  run_id: number;
  step_id: number | null;
  output_type: string;
  output_key: string;
  output_value?: Record<string, unknown> | null;
  file_path?: string | null;
  file_name?: string | null;
  mime_type?: string | null;
};

export const runsRepository = {
  async createRun(payload: RunCreatePayload): Promise<WorkflowRunRecord> {
    const result = await query<WorkflowRunRecord>(
      `
      INSERT INTO builder_workflow_runs (
        workflow_id, portal_id, user_id, company_id, license_id, status, runtime_inputs
      ) VALUES ($1,$2,$3,$4,$5,$6,$7::jsonb)
      RETURNING *
      `,
      [
        payload.workflow_id,
        payload.portal_id,
        payload.user_id,
        payload.company_id,
        payload.license_id,
        payload.status,
        JSON.stringify(payload.runtime_inputs || {}),
      ]
    );
    return result.rows[0];
  },

  async updateRunStatus(
    runId: number,
    payload: {
      status: WorkflowRunRecord["status"];
      session_id?: number | null;
      completed_at?: string | null;
      duration_ms?: number | null;
      error_step_id?: number | null;
      error_message?: string | null;
    }
  ): Promise<void> {
    await query(
      `
      UPDATE builder_workflow_runs
      SET
        status = COALESCE($2, status),
        session_id = COALESCE($3, session_id),
        completed_at = COALESCE($4, completed_at),
        duration_ms = COALESCE($5, duration_ms),
        error_step_id = COALESCE($6, error_step_id),
        error_message = COALESCE($7, error_message)
      WHERE id = $1
      `,
      [
        runId,
        payload.status,
        payload.session_id ?? null,
        payload.completed_at ?? null,
        payload.duration_ms ?? null,
        payload.error_step_id ?? null,
        payload.error_message ?? null,
      ]
    );
  },

  async findRun(runId: number): Promise<WorkflowRunRecord | null> {
    const result = await query<WorkflowRunRecord>(
      "SELECT * FROM builder_workflow_runs WHERE id = $1 LIMIT 1",
      [runId]
    );
    return result.rows[0] || null;
  },

  async listRuns(licenseId: number): Promise<WorkflowRunRecord[]> {
    const result = await query<WorkflowRunRecord>(
      "SELECT * FROM builder_workflow_runs WHERE license_id = $1 ORDER BY id DESC LIMIT 200",
      [licenseId]
    );
    return result.rows;
  },

  async insertLog(payload: LogPayload): Promise<ExecutionLogRecord> {
    const result = await query<ExecutionLogRecord>(
      `
      INSERT INTO builder_execution_logs (
        run_id, step_id, level, message, details, screenshot_path
      ) VALUES ($1,$2,$3,$4,$5::jsonb,$6)
      RETURNING *
      `,
      [
        payload.run_id,
        payload.step_id,
        payload.level,
        payload.message,
        payload.details ? JSON.stringify(payload.details) : null,
        payload.screenshot_path ?? null,
      ]
    );
    return result.rows[0];
  },

  async listLogs(runId: number): Promise<ExecutionLogRecord[]> {
    const result = await query<ExecutionLogRecord>(
      "SELECT * FROM builder_execution_logs WHERE run_id = $1 ORDER BY id ASC",
      [runId]
    );
    return result.rows;
  },

  async insertOutput(payload: OutputPayload): Promise<OutputRecord> {
    const result = await query<OutputRecord>(
      `
      INSERT INTO builder_outputs (
        run_id, step_id, output_type, output_key, output_value, file_path, file_name, mime_type
      ) VALUES ($1,$2,$3,$4,$5::jsonb,$6,$7,$8)
      RETURNING *
      `,
      [
        payload.run_id,
        payload.step_id,
        payload.output_type,
        payload.output_key,
        payload.output_value ? JSON.stringify(payload.output_value) : null,
        payload.file_path ?? null,
        payload.file_name ?? null,
        payload.mime_type ?? null,
      ]
    );
    return result.rows[0];
  },

  async listOutputs(runId: number): Promise<OutputRecord[]> {
    const result = await query<OutputRecord>(
      "SELECT * FROM builder_outputs WHERE run_id = $1 ORDER BY id ASC",
      [runId]
    );
    return result.rows;
  },

  async listDownloads(licenseId: number): Promise<OutputRecord[]> {
    const result = await query<OutputRecord>(
      `
      SELECT o.*
      FROM builder_outputs o
      JOIN builder_workflow_runs r ON r.id = o.run_id
      WHERE r.license_id = $1
        AND o.file_path IS NOT NULL
      ORDER BY o.id DESC
      LIMIT 500
      `,
      [licenseId]
    );
    return result.rows;
  },

  async findDownloadById(outputId: number, licenseId: number): Promise<OutputRecord | null> {
    const result = await query<OutputRecord>(
      `
      SELECT o.*
      FROM builder_outputs o
      JOIN builder_workflow_runs r ON r.id = o.run_id
      WHERE o.id = $1
        AND r.license_id = $2
      LIMIT 1
      `,
      [outputId, licenseId]
    );
    return result.rows[0] || null;
  },
};
