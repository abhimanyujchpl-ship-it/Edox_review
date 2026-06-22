import { randomUUID } from "node:crypto";
import { pool } from "../../config/db.js";

function dateToYmd(value) {
  if (!value) return "";
  // pg DATE can come as string or Date depending on parser configuration
  if (typeof value === "string") return value.slice(0, 10);
  if (value instanceof Date && !Number.isNaN(value.getTime())) {
    // Use local calendar date to avoid UTC day-shift from toISOString()
    const y = value.getFullYear();
    const m = String(value.getMonth() + 1).padStart(2, "0");
    const d = String(value.getDate()).padStart(2, "0");
    return `${y}-${m}-${d}`;
  }
  return String(value).slice(0, 10);
}

function mapRow(row) {
  return {
    id: row.id,
    entity_id: row.entity_id || "",
    partyName: row.party_name,
    address: row.address,
    location: row.location,
    agreementDate: dateToYmd(row.agreement_date),
    startDate: dateToYmd(row.start_date),
    endDate: dateToYmd(row.end_date),
    deposit: Number(row.deposit || 0),
    rentPerMonth: Number(row.rent_per_month || 0),
    incrementPercent: Number(row.increment_percent || 0),
    attachments: Array.isArray(row.attachments) ? row.attachments : [],
    createdAt: row.created_at,
    updatedAt: row.updated_at
  };
}

export async function listRentRecords(entityId) {
  const { rows } = await pool.query(
    `SELECT *
     FROM tracker_rents
     WHERE entity_id = $1
     ORDER BY updated_at DESC, created_at DESC`
    ,
    [entityId]
  );
  return rows.map(mapRow);
}

export async function findRentRecordById(id, entityId) {
  const { rows } = await pool.query(
    `SELECT *
     FROM tracker_rents
     WHERE id = $1
       AND entity_id = $2
     LIMIT 1`,
    [id, entityId]
  );
  return rows[0] ? mapRow(rows[0]) : null;
}

export async function createRentRecord(payload, entityId) {
  const id = randomUUID();
  const { rows } = await pool.query(
    `INSERT INTO tracker_rents (
      id, entity_id, party_name, address, location, agreement_date, start_date, end_date,
      deposit, rent_per_month, increment_percent, attachments
    ) VALUES (
      $1, $2, $3, $4, $5, $6::date, $7::date, $8::date,
      $9, $10, $11, $12::jsonb
    )
    RETURNING *`,
    [
      id,
      entityId,
      payload.partyName,
      payload.address,
      payload.location,
      payload.agreementDate,
      payload.startDate,
      payload.endDate,
      payload.deposit,
      payload.rentPerMonth,
      payload.incrementPercent,
      JSON.stringify(payload.attachments || [])
    ]
  );
  return mapRow(rows[0]);
}

export async function updateRentRecord(id, patch, entityId) {
  const existing = await findRentRecordById(id, entityId);
  if (!existing) return null;

  const next = {
    ...existing,
    ...patch,
    attachments: patch.attachments ?? existing.attachments ?? []
  };

  const { rows } = await pool.query(
    `UPDATE tracker_rents
     SET
       party_name = $2,
       address = $3,
       location = $4,
       agreement_date = $5::date,
       start_date = $6::date,
       end_date = $7::date,
       deposit = $8,
       rent_per_month = $9,
       increment_percent = $10,
       attachments = $11::jsonb,
       updated_at = NOW()
     WHERE id = $1
       AND entity_id = $12
     RETURNING *`,
    [
      id,
      next.partyName,
      next.address,
      next.location,
      next.agreementDate,
      next.startDate,
      next.endDate,
      next.deposit,
      next.rentPerMonth,
      next.incrementPercent,
      JSON.stringify(next.attachments || []),
      entityId
    ]
  );

  return rows[0] ? mapRow(rows[0]) : null;
}

export async function deleteRentRecord(id, entityId) {
  const result = await pool.query(
    "DELETE FROM tracker_rents WHERE id = $1 AND entity_id = $2",
    [id, entityId]
  );
  return (result.rowCount || 0) > 0;
}
