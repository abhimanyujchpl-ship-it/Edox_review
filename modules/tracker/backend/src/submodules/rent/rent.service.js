import {
  createRentRecord,
  deleteRentRecord,
  findRentRecordById,
  listRentRecords,
  updateRentRecord
} from "./rent.repository.js";
import { randomUUID } from "node:crypto";
import { createUploadBatchRepository } from "../common/upload-batch.repository.js";

const uploadBatchRepository = createUploadBatchRepository("rent");

const RENEWAL_STATUS = {
  PENDING: "Renewal Pending",
  ACTIVE: "Active",
  UPCOMING: "Upcoming"
};

function parseDate(value) {
  if (!value) return null;
  const normalized = normalizeDateInput(value);
  const d = new Date(`${String(normalized).slice(0, 10)}T00:00:00`);
  return Number.isNaN(d.getTime()) ? null : d;
}

function deriveRenewalStatus(startDate, endDate) {
  const start = parseDate(startDate);
  const end = parseDate(endDate);
  if (!start || !end) return RENEWAL_STATUS.PENDING;
  const now = new Date();
  const today = new Date(now.getFullYear(), now.getMonth(), now.getDate());
  if (today < start) return RENEWAL_STATUS.UPCOMING;
  if (today > end) return RENEWAL_STATUS.PENDING;
  return RENEWAL_STATUS.ACTIVE;
}

function toNumber(value, fallback = 0) {
  const n = Number(value);
  return Number.isFinite(n) ? n : fallback;
}

function normalizeString(value) {
  return (value || "").toString().trim();
}

function normalizeDateInput(value) {
  const raw = normalizeString(value);
  if (!raw) return "";

  // Already ISO-ish
  if (/^\d{4}-\d{2}-\d{2}$/.test(raw)) return raw;

  // DD-MM-YYYY or DD/MM/YYYY
  let m = raw.match(/^(\d{2})[-/](\d{2})[-/](\d{4})$/);
  if (m) {
    const dd = m[1];
    const mm = m[2];
    const yyyy = m[3];
    return `${yyyy}-${mm}-${dd}`;
  }

  // DD-MM-YY or DD/MM/YY -> assume 20YY
  m = raw.match(/^(\d{2})[-/](\d{2})[-/](\d{2})$/);
  if (m) {
    const dd = m[1];
    const mm = m[2];
    const yy = m[3];
    return `20${yy}-${mm}-${dd}`;
  }

  // Fallback (lets native parser try later via parseDate)
  return raw;
}

function canonicalDateKey(value) {
  const normalized = normalizeDateInput(value);
  const parsed = parseDate(normalized);
  if (!parsed) return "";
  const y = parsed.getFullYear();
  const m = String(parsed.getMonth() + 1).padStart(2, "0");
  const d = String(parsed.getDate()).padStart(2, "0");
  return `${y}-${m}-${d}`;
}

function canonicalTextKey(value) {
  return normalizeString(value).replace(/\s+/g, " ").toLowerCase();
}

function buildCompositeKey(partyName, startDate, endDate) {
  return `${canonicalTextKey(partyName)}|${canonicalDateKey(startDate)}|${canonicalDateKey(endDate)}`;
}

function pickField(row, candidates) {
  const keyMap = new Map();
  Object.keys(row || {}).forEach((key) => {
    const normalized = key.toLowerCase().replace(/[^a-z0-9]/g, "");
    keyMap.set(normalized, key);
  });

  for (const candidate of candidates) {
    const normalized = candidate.toLowerCase().replace(/[^a-z0-9]/g, "");
    const actualKey = keyMap.get(normalized);
    if (actualKey && row[actualKey] !== undefined && row[actualKey] !== null && String(row[actualKey]).trim() !== "") {
      return row[actualKey];
    }
  }

  return "";
}

function calcTotalRentAmount({ startDate, endDate, rentPerMonth, incrementPercent }) {
  const start = parseDate(startDate);
  const end = parseDate(endDate);
  if (!start || !end || end < start) return 0;

  const months = Math.max(
    1,
    (end.getFullYear() - start.getFullYear()) * 12 + (end.getMonth() - start.getMonth()) + 1
  );

  let monthly = toNumber(rentPerMonth);
  const increment = toNumber(incrementPercent);
  let total = 0;

  for (let i = 1; i <= months; i += 1) {
    if (i > 1 && (i - 1) % 12 === 0) {
      monthly += (monthly * increment) / 100;
    }
    total += monthly;
  }

  return Number(total.toFixed(2));
}

function validatePayload(payload, partial = false) {
  const required = [
    "partyName",
    "address",
    "location",
    "agreementDate",
    "startDate",
    "endDate",
    "deposit",
    "rentPerMonth",
    "incrementPercent"
  ];

  const missing = !partial
    ? required.filter((key) => normalizeString(payload[key]) === "")
    : [];

  if (missing.length) {
    const err = new Error(`Missing required fields: ${missing.join(", ")}`);
    err.status = 400;
    throw err;
  }

  if (payload.startDate && payload.endDate) {
    const start = parseDate(payload.startDate);
    const end = parseDate(payload.endDate);
    if (!start || !end || end < start) {
      const err = new Error("End date must be greater than or equal to start date");
      err.status = 400;
      throw err;
    }
  }
}

function normalizeRecordInput(input, { partial = false } = {}) {
  validatePayload(input, partial);

  const normalized = {
    partyName: normalizeString(input.partyName),
    address: normalizeString(input.address),
    location: normalizeString(input.location),
    agreementDate: normalizeDateInput(input.agreementDate),
    startDate: normalizeDateInput(input.startDate),
    endDate: normalizeDateInput(input.endDate),
    deposit: toNumber(input.deposit),
    rentPerMonth: toNumber(input.rentPerMonth),
    incrementPercent: toNumber(input.incrementPercent)
  };

  if (partial) {
    const out = {};
    Object.keys(input).forEach((key) => {
      if (Object.prototype.hasOwnProperty.call(normalized, key)) {
        out[key] = normalized[key];
      }
    });
    return out;
  }

  return normalized;
}

function decorate(record) {
  return {
    ...record,
    renewalStatus: deriveRenewalStatus(record.startDate, record.endDate),
    totalRentAmount: calcTotalRentAmount(record)
  };
}

export async function listRent(entityId) {
  const rows = await listRentRecords(entityId);
  return rows.map(decorate);
}

export async function getRentById(id, entityId) {
  const row = await findRentRecordById(id, entityId);
  if (!row) {
    const err = new Error("Rent record not found");
    err.status = 404;
    throw err;
  }
  return decorate(row);
}

export async function createRent(input, entityId) {
  const normalized = normalizeRecordInput(input, { partial: false });
  const created = await createRentRecord(normalized, entityId);
  return decorate(created);
}

export async function updateRent(id, patch, entityId) {
  const existing = await findRentRecordById(id, entityId);
  if (!existing) {
    const err = new Error("Rent record not found");
    err.status = 404;
    throw err;
  }

  const normalizedPatch = normalizeRecordInput(patch, { partial: true });
  const updated = await updateRentRecord(id, normalizedPatch, entityId);
  return decorate(updated);
}

export async function deleteRent(id, entityId) {
  const ok = await deleteRentRecord(id, entityId);
  if (!ok) {
    const err = new Error("Rent record not found");
    err.status = 404;
    throw err;
  }
  return { message: "Rent record deleted" };
}

export async function importRentRows(body = {}, entityId) {
  const rows = Array.isArray(body.rows) ? body.rows : [];
  const mode = String(body.mode || "overwrite_insert").toLowerCase();
  const meta = body.meta && typeof body.meta === "object" ? body.meta : {};

  if (!rows.length) {
    const err = new Error("rows must be a non-empty array");
    err.status = 400;
    throw err;
  }

  const current = await listRentRecords(entityId);
  const byComposite = new Map(
    current.map((r) => [buildCompositeKey(r.partyName, r.startDate, r.endDate), r])
  );

  let inserted = 0;
  let updated = 0;
  let skipped = 0;
  let duplicateRows = 0;
  const errors = [];

  for (let i = 0; i < rows.length; i += 1) {
    const row = rows[i];
    try {
      const normalizedInput = normalizeRecordInput(
        {
          partyName: pickField(row, ["partyName", "party name", "name"]),
          address: pickField(row, ["address"]),
          location: pickField(row, ["location", "site", "branch"]),
          agreementDate: pickField(row, ["agreementDate", "agreement date", "agreement_dt", "agreement", "agreemen"]),
          startDate: pickField(row, ["startDate", "start date", "from date", "from"]),
          endDate: pickField(row, ["endDate", "end date", "to date", "to"]),
          deposit: pickField(row, ["deposit", "security deposit"]),
          rentPerMonth: pickField(row, ["rentPerMonth", "rent per month", "monthly rent", "rent"]),
          incrementPercent: pickField(row, ["incrementPercent", "increment percent", "increment %", "increment"])
        },
        { partial: false }
      );

      const key = buildCompositeKey(normalizedInput.partyName, normalizedInput.startDate, normalizedInput.endDate);
        const existing = byComposite.get(key);

      if (!existing && mode === "update_only") {
        skipped += 1;
        continue;
      }

      if (existing && mode === "insert_only") {
        skipped += 1;
        duplicateRows += 1;
        continue;
      }

      if (existing) {
        await updateRentRecord(existing.id, normalizedInput, entityId);
        updated += 1;
      } else {
        const created = await createRentRecord(normalizedInput, entityId);
        byComposite.set(key, created);
        inserted += 1;
      }
    } catch (error) {
      skipped += 1;
      errors.push({
        rowNumber: i + 2,
        message: error instanceof Error ? error.message : "Invalid row"
      });
    }
  }

  if (inserted === 0 && updated === 0 && errors.length > 0) {
    const err = new Error(`Import failed. First row error (row ${errors[0].rowNumber}): ${errors[0].message}`);
    err.status = 400;
    err.details = errors.slice(0, 20);
    throw err;
  }

  const failedRows = errors.length;
  const successRows = inserted + updated;
  const status = failedRows === 0 ? "Completed" : successRows === 0 ? "Failed" : "Partially Completed";
  let batchId = "";
  try {
    const batch = await uploadBatchRepository.createBatch({
      fileName: String(meta.fileName || ""),
      fileType: String(meta.fileType || ""),
      fileSize: Number(meta.fileSize || 0),
      moduleName: "Rent",
      uploadedBy: String(meta.uploadedBy || ""),
      totalRows: rows.length,
      successRows,
      failedRows,
      duplicateRows,
      skippedRows: skipped,
      status,
      errorSummary: failedRows ? `${failedRows} rows failed validation/import.` : "",
      validationStatus: failedRows ? "Has Errors" : "Validated",
      sourceRows: rows,
      failedRowDetails: errors,
      resultSummary: { inserted, updated, skipped, duplicateRows, mode }
    }, entityId);
    batchId = batch.id;
  } catch {
    // Do not fail imports if batch-history table is not available yet.
  }

  return {
    mode,
    inserted,
    updated,
    skipped,
    duplicateRows,
    total: rows.length,
    errors,
    batchId
  };
}

export async function listRentUploadBatches(entityId) {
  return uploadBatchRepository.listBatches(entityId);
}

export async function getRentUploadBatchById(id, entityId) {
  const batch = await uploadBatchRepository.getBatch(id, entityId);
  if (!batch) {
    const err = new Error("Upload batch not found");
    err.status = 404;
    throw err;
  }
  return batch;
}

export async function deleteRentUploadBatch(id, entityId) {
  const ok = await uploadBatchRepository.deleteBatch(id, entityId);
  if (!ok) {
    const err = new Error("Upload batch not found");
    err.status = 404;
    throw err;
  }
  return { message: "Upload batch deleted" };
}

export async function previewRentRows(body = {}, entityId) {
  const rows = Array.isArray(body.rows) ? body.rows : [];
  if (!rows.length) {
    const err = new Error("rows must be a non-empty array");
    err.status = 400;
    throw err;
  }

  const current = await listRentRecords(entityId);
  const byComposite = new Set(
    current.map((r) => buildCompositeKey(r.partyName, r.startDate, r.endDate))
  );

  const previewRows = rows.map((row, idx) => {
    try {
      const normalizedInput = normalizeRecordInput(
        {
          partyName: pickField(row, ["partyName", "party name", "name"]),
          address: pickField(row, ["address"]),
          location: pickField(row, ["location", "site", "branch"]),
          agreementDate: pickField(row, ["agreementDate", "agreement date", "agreement_dt", "agreement", "agreemen"]),
          startDate: pickField(row, ["startDate", "start date", "from date", "from"]),
          endDate: pickField(row, ["endDate", "end date", "to date", "to"]),
          deposit: pickField(row, ["deposit", "security deposit"]),
          rentPerMonth: pickField(row, ["rentPerMonth", "rent per month", "monthly rent", "rent"]),
          incrementPercent: pickField(row, ["incrementPercent", "increment percent", "increment %", "increment"])
        },
        { partial: false }
      );
      const key = buildCompositeKey(normalizedInput.partyName, normalizedInput.startDate, normalizedInput.endDate);
      const status = byComposite.has(key) ? "existing" : "new";
      return {
        rowNumber: idx + 2,
        status,
        reason: "",
        data: normalizedInput
      };
    } catch (error) {
      return {
        rowNumber: idx + 2,
        status: "invalid",
        reason: error instanceof Error ? error.message : "Invalid row",
        data: {
          partyName: normalizeString(pickField(row, ["partyName", "party name", "name"])),
          address: normalizeString(pickField(row, ["address"])),
          location: normalizeString(pickField(row, ["location", "site", "branch"])),
          agreementDate: normalizeDateInput(pickField(row, ["agreementDate", "agreement date", "agreement_dt", "agreement", "agreemen"])),
          startDate: normalizeDateInput(pickField(row, ["startDate", "start date", "from date", "from"])),
          endDate: normalizeDateInput(pickField(row, ["endDate", "end date", "to date", "to"])),
          deposit: normalizeString(pickField(row, ["deposit", "security deposit"])),
          rentPerMonth: normalizeString(pickField(row, ["rentPerMonth", "rent per month", "monthly rent", "rent"])),
          incrementPercent: normalizeString(pickField(row, ["incrementPercent", "increment percent", "increment %", "increment"]))
        }
      };
    }
  });

  return { total: rows.length, rows: previewRows };
}

export async function addRentAttachment(id, body = {}, entityId) {
  const existing = await findRentRecordById(id, entityId);
  if (!existing) {
    const err = new Error("Rent record not found");
    err.status = 404;
    throw err;
  }

  const url = normalizeString(body.fileUrl || body.file_url || body.url);
  const filename = normalizeString(body.filename || body.name || "attachment");

  if (!url) {
    const err = new Error("fileUrl is required for attachment");
    err.status = 400;
    throw err;
  }

  const nextAttachments = Array.isArray(existing.attachments) ? [...existing.attachments] : [];
  nextAttachments.push({
    id: randomUUID(),
    filename,
    file_url: url
  });

  const updated = await updateRentRecord(id, { attachments: nextAttachments }, entityId);
  return decorate(updated);
}
