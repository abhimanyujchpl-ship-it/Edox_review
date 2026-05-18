import type { SessionRecord } from "../dto/models.js";
import { query } from "./builderDb.js";

export type SessionCreatePayload = {
  user_id: number;
  portal_id: number;
  company_id: number | null;
  license_id: number;
  status: SessionRecord["status"];
  current_url: string | null;
  current_state: string | null;
  browser_context_key: string;
};

export const sessionsRepository = {
  async create(payload: SessionCreatePayload): Promise<SessionRecord> {
    const result = await query<SessionRecord>(
      `
      INSERT INTO builder_sessions (
        user_id, portal_id, company_id, license_id, status, current_url, current_state, browser_context_key
      ) VALUES ($1,$2,$3,$4,$5,$6,$7,$8)
      RETURNING *
      `,
      [
        payload.user_id,
        payload.portal_id,
        payload.company_id,
        payload.license_id,
        payload.status,
        payload.current_url,
        payload.current_state,
        payload.browser_context_key,
      ]
    );
    return result.rows[0];
  },

  async list(licenseId: number): Promise<SessionRecord[]> {
    const result = await query<SessionRecord>(
      "SELECT * FROM builder_sessions WHERE license_id = $1 ORDER BY last_activity_at DESC, id DESC LIMIT 500",
      [licenseId]
    );
    return result.rows;
  },

  async updateState(sessionId: number, payload: { status?: SessionRecord["status"]; current_url?: string | null; current_state?: string | null }) {
    await query(
      `
      UPDATE builder_sessions
      SET
        status = COALESCE($2, status),
        current_url = COALESCE($3, current_url),
        current_state = COALESCE($4, current_state),
        last_activity_at = NOW()
      WHERE id = $1
      `,
      [sessionId, payload.status ?? null, payload.current_url ?? null, payload.current_state ?? null]
    );
  },

  async close(sessionId: number): Promise<void> {
    await query(
      `
      UPDATE builder_sessions
      SET status = 'closed', closed_at = NOW(), last_activity_at = NOW()
      WHERE id = $1
      `,
      [sessionId]
    );
  },

  async findById(sessionId: number): Promise<SessionRecord | null> {
    const result = await query<SessionRecord>(
      "SELECT * FROM builder_sessions WHERE id = $1 LIMIT 1",
      [sessionId]
    );
    return result.rows[0] || null;
  },
};

