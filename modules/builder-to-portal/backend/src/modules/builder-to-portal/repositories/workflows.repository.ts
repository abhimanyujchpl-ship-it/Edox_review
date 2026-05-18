import type { PoolClient } from "pg";

import { pool } from "../../../config/db.js";
import type { WorkflowRecord, WorkflowStepRecord } from "../dto/models.js";
import { query } from "./builderDb.js";

type WorkflowPayload = {
  portal_id: number;
  name: string;
  code: string;
  description: string | null;
  is_active: boolean;
  created_by: number;
};

export type WorkflowStepPayload = {
  step_order: number;
  step_name: string;
  action_type: string;
  selector_id: number | null;
  url: string | null;
  value_source: string | null;
  fixed_value: string | null;
  runtime_input_key: string | null;
  wait_before_ms: number;
  wait_after_ms: number;
  timeout_ms: number;
  retry_count: number;
  continue_on_failure: boolean;
  screenshot_on_failure: boolean;
  validation_rule: Record<string, unknown> | null;
  step_config: Record<string, unknown>;
  notes: string | null;
};

async function insertSteps(client: PoolClient, workflowId: number, steps: WorkflowStepPayload[]) {
  for (const step of steps) {
    await client.query(
      `
      INSERT INTO builder_workflow_steps (
        workflow_id, step_order, step_name, action_type, selector_id, url, value_source,
        fixed_value, runtime_input_key, wait_before_ms, wait_after_ms, timeout_ms, retry_count,
        continue_on_failure, screenshot_on_failure, validation_rule, step_config, notes
      ) VALUES (
        $1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16::jsonb,$17::jsonb,$18
      )
      `,
      [
        workflowId,
        step.step_order,
        step.step_name,
        step.action_type,
        step.selector_id,
        step.url,
        step.value_source,
        step.fixed_value,
        step.runtime_input_key,
        step.wait_before_ms,
        step.wait_after_ms,
        step.timeout_ms,
        step.retry_count,
        step.continue_on_failure,
        step.screenshot_on_failure,
        JSON.stringify(step.validation_rule || {}),
        JSON.stringify(step.step_config || {}),
        step.notes,
      ]
    );
  }
}

export const workflowsRepository = {
  async listByPortal(portalId: number): Promise<WorkflowRecord[]> {
    const result = await query<WorkflowRecord>(
      "SELECT * FROM builder_workflows WHERE portal_id = $1 ORDER BY updated_at DESC, id DESC",
      [portalId]
    );
    return result.rows;
  },

  async findById(workflowId: number): Promise<WorkflowRecord | null> {
    const result = await query<WorkflowRecord>(
      "SELECT * FROM builder_workflows WHERE id = $1 LIMIT 1",
      [workflowId]
    );
    return result.rows[0] || null;
  },

  async listSteps(workflowId: number): Promise<WorkflowStepRecord[]> {
    const result = await query<WorkflowStepRecord>(
      "SELECT * FROM builder_workflow_steps WHERE workflow_id = $1 ORDER BY step_order ASC",
      [workflowId]
    );
    return result.rows;
  },

  async create(payload: WorkflowPayload, steps: WorkflowStepPayload[]): Promise<WorkflowRecord> {
    const client = await pool.connect();
    try {
      await client.query("BEGIN");
      const workflowResult = await client.query<WorkflowRecord>(
        `
        INSERT INTO builder_workflows (
          portal_id, name, code, description, version, is_active, created_by
        ) VALUES ($1,$2,$3,$4,1,$5,$6)
        RETURNING *
        `,
        [
          payload.portal_id,
          payload.name,
          payload.code,
          payload.description,
          payload.is_active,
          payload.created_by,
        ]
      );
      const workflow = workflowResult.rows[0];
      await insertSteps(client, workflow.id, steps);
      await client.query("COMMIT");
      return workflow;
    } catch (error) {
      await client.query("ROLLBACK");
      throw error;
    } finally {
      client.release();
    }
  },

  async update(workflowId: number, payload: Partial<WorkflowPayload>, steps: WorkflowStepPayload[]): Promise<WorkflowRecord> {
    const client = await pool.connect();
    try {
      await client.query("BEGIN");
      const result = await client.query<WorkflowRecord>(
        `
        UPDATE builder_workflows
        SET
          name = COALESCE($2, name),
          code = COALESCE($3, code),
          description = COALESCE($4, description),
          is_active = COALESCE($5, is_active),
          version = version + 1,
          updated_at = NOW()
        WHERE id = $1
        RETURNING *
        `,
        [
          workflowId,
          payload.name ?? null,
          payload.code ?? null,
          payload.description ?? null,
          payload.is_active ?? null,
        ]
      );
      const workflow = result.rows[0];
      await client.query("DELETE FROM builder_workflow_steps WHERE workflow_id = $1", [workflowId]);
      await insertSteps(client, workflowId, steps);
      await client.query("COMMIT");
      return workflow;
    } catch (error) {
      await client.query("ROLLBACK");
      throw error;
    } finally {
      client.release();
    }
  },

  async remove(workflowId: number): Promise<void> {
    await query("DELETE FROM builder_workflows WHERE id = $1", [workflowId]);
  },

  async duplicate(workflowId: number, createdBy: number): Promise<WorkflowRecord> {
    const source = await this.findById(workflowId);
    if (!source) {
      throw new Error("Source workflow not found");
    }
    const sourceSteps = await this.listSteps(workflowId);
    return this.create(
      {
        portal_id: source.portal_id,
        name: `${source.name} Copy`,
        code: `${source.code}-copy-${Date.now().toString().slice(-4)}`,
        description: source.description,
        is_active: source.is_active,
        created_by: createdBy,
      },
      sourceSteps.map((step) => ({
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
      }))
    );
  },
};
