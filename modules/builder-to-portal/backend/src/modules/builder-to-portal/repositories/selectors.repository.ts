import type { SelectorRecord } from "../dto/models.js";
import { query } from "./builderDb.js";

export type SelectorPayload = {
  portal_id: number;
  name: string;
  key: string;
  element_type: string;
  selector_type: string;
  selector_value: string;
  original_html: string | null;
  generated_selector: string | null;
  manual_selector: string | null;
  selected_selector: string;
  detected_attributes: Record<string, unknown>;
  is_required: boolean;
  timeout_ms: number;
  description: string | null;
  created_by: number;
};

export const selectorsRepository = {
  async listByPortal(portalId: number): Promise<SelectorRecord[]> {
    const result = await query<SelectorRecord>(
      "SELECT * FROM builder_selectors WHERE portal_id = $1 ORDER BY updated_at DESC, id DESC",
      [portalId]
    );
    return result.rows;
  },

  async findById(id: number): Promise<SelectorRecord | null> {
    const result = await query<SelectorRecord>(
      "SELECT * FROM builder_selectors WHERE id = $1 LIMIT 1",
      [id]
    );
    return result.rows[0] || null;
  },

  async findManyByIds(ids: number[]): Promise<SelectorRecord[]> {
    if (ids.length === 0) return [];
    const result = await query<SelectorRecord>(
      "SELECT * FROM builder_selectors WHERE id = ANY($1::bigint[])",
      [ids]
    );
    return result.rows;
  },

  async create(payload: SelectorPayload): Promise<SelectorRecord> {
    const result = await query<SelectorRecord>(
      `
      INSERT INTO builder_selectors (
        portal_id, name, key, element_type, selector_type, selector_value, original_html,
        generated_selector, manual_selector, selected_selector, detected_attributes,
        is_required, timeout_ms, description, created_by
      ) VALUES (
        $1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15
      )
      RETURNING *
      `,
      [
        payload.portal_id,
        payload.name,
        payload.key,
        payload.element_type,
        payload.selector_type,
        payload.selector_value,
        payload.original_html,
        payload.generated_selector,
        payload.manual_selector,
        payload.selected_selector,
        payload.detected_attributes,
        payload.is_required,
        payload.timeout_ms,
        payload.description,
        payload.created_by,
      ]
    );
    return result.rows[0];
  },

  async update(id: number, payload: Partial<SelectorPayload>): Promise<SelectorRecord> {
    const result = await query<SelectorRecord>(
      `
      UPDATE builder_selectors
      SET
        name = COALESCE($2, name),
        key = COALESCE($3, key),
        element_type = COALESCE($4, element_type),
        selector_type = COALESCE($5, selector_type),
        selector_value = COALESCE($6, selector_value),
        original_html = COALESCE($7, original_html),
        generated_selector = COALESCE($8, generated_selector),
        manual_selector = COALESCE($9, manual_selector),
        selected_selector = COALESCE($10, selected_selector),
        detected_attributes = COALESCE($11::jsonb, detected_attributes),
        is_required = COALESCE($12, is_required),
        timeout_ms = COALESCE($13, timeout_ms),
        description = COALESCE($14, description),
        updated_at = NOW()
      WHERE id = $1
      RETURNING *
      `,
      [
        id,
        payload.name ?? null,
        payload.key ?? null,
        payload.element_type ?? null,
        payload.selector_type ?? null,
        payload.selector_value ?? null,
        payload.original_html ?? null,
        payload.generated_selector ?? null,
        payload.manual_selector ?? null,
        payload.selected_selector ?? null,
        payload.detected_attributes ? JSON.stringify(payload.detected_attributes) : null,
        payload.is_required ?? null,
        payload.timeout_ms ?? null,
        payload.description ?? null,
      ]
    );
    return result.rows[0];
  },

  async remove(id: number): Promise<void> {
    await query("DELETE FROM builder_selectors WHERE id = $1", [id]);
  },
};

