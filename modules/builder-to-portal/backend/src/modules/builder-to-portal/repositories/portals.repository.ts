import type { PortalRecord } from "../dto/models.js";
import { query } from "./builderDb.js";

export type PortalPayload = {
  license_id: number;
  company_id: number | null;
  name: string;
  code: string;
  description: string | null;
  base_url: string;
  login_url: string | null;
  login_required: boolean;
  captcha_required: boolean;
  otp_required: boolean;
  default_timeout_ms: number;
  headless_default: boolean;
  is_active: boolean;
  created_by: number;
};

export const portalsRepository = {
  async list(licenseId: number, companyId: number | null): Promise<PortalRecord[]> {
    const result = await query<PortalRecord>(
      `
      SELECT *
      FROM builder_portals
      WHERE license_id = $1
        AND ($2::bigint IS NULL OR company_id IS NULL OR company_id = $2)
      ORDER BY updated_at DESC, id DESC
      `,
      [licenseId, companyId]
    );
    return result.rows;
  },

  async findById(id: number, licenseId: number, companyId: number | null): Promise<PortalRecord | null> {
    const result = await query<PortalRecord>(
      `
      SELECT *
      FROM builder_portals
      WHERE id = $1
        AND license_id = $2
        AND ($3::bigint IS NULL OR company_id IS NULL OR company_id = $3)
      LIMIT 1
      `,
      [id, licenseId, companyId]
    );
    return result.rows[0] || null;
  },

  async create(payload: PortalPayload): Promise<PortalRecord> {
    const result = await query<PortalRecord>(
      `
      INSERT INTO builder_portals (
        license_id, company_id, name, code, description, base_url, login_url,
        login_required, captcha_required, otp_required, default_timeout_ms,
        headless_default, is_active, created_by
      ) VALUES (
        $1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14
      )
      RETURNING *
      `,
      [
        payload.license_id,
        payload.company_id,
        payload.name,
        payload.code,
        payload.description,
        payload.base_url,
        payload.login_url,
        payload.login_required,
        payload.captcha_required,
        payload.otp_required,
        payload.default_timeout_ms,
        payload.headless_default,
        payload.is_active,
        payload.created_by,
      ]
    );
    return result.rows[0];
  },

  async update(id: number, payload: Partial<PortalPayload>): Promise<PortalRecord> {
    const result = await query<PortalRecord>(
      `
      UPDATE builder_portals
      SET
        company_id = COALESCE($2, company_id),
        name = COALESCE($3, name),
        code = COALESCE($4, code),
        description = COALESCE($5, description),
        base_url = COALESCE($6, base_url),
        login_url = COALESCE($7, login_url),
        login_required = COALESCE($8, login_required),
        captcha_required = COALESCE($9, captcha_required),
        otp_required = COALESCE($10, otp_required),
        default_timeout_ms = COALESCE($11, default_timeout_ms),
        headless_default = COALESCE($12, headless_default),
        is_active = COALESCE($13, is_active),
        updated_at = NOW()
      WHERE id = $1
      RETURNING *
      `,
      [
        id,
        payload.company_id ?? null,
        payload.name ?? null,
        payload.code ?? null,
        payload.description ?? null,
        payload.base_url ?? null,
        payload.login_url ?? null,
        payload.login_required ?? null,
        payload.captcha_required ?? null,
        payload.otp_required ?? null,
        payload.default_timeout_ms ?? null,
        payload.headless_default ?? null,
        payload.is_active ?? null,
      ]
    );
    return result.rows[0];
  },

  async remove(id: number): Promise<void> {
    await query("DELETE FROM builder_portals WHERE id = $1", [id]);
  },
};

