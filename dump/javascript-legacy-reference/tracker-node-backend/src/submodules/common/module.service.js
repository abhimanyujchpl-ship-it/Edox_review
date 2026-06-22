import { randomUUID } from "node:crypto";
import { createUploadBatchRepository } from "./upload-batch.repository.js";

const RENEWAL_STATUS = {
  PENDING: "Renewal Pending",
  ACTIVE: "Active",
  UPCOMING: "Upcoming"
};

const MODULE_RULES = {
  insurance: {
    required: ["policyNumber", "partyName", "premium", "startDate", "endDate"],
    importKey: (row) => String(row.policyNumber || "").trim().toLowerCase(),
    amount: (row) => Number(row.premium || 0)
  },
  "prepaid-expenses": {
    required: ["partyName", "invoiceNumber", "amount", "startDate", "endDate"],
    importKey: (row) => `${String(row.invoiceNumber || "").trim().toLowerCase()}|${String(row.partyName || "").trim().toLowerCase()}`,
    amount: (row) => Number(row.amount || 0)
  },
  loans: {
    required: ["lenderName", "loanAccountNumber", "loanType", "startDate", "endDate", "initialAmountTaken", "closingBalance", "interestRate", "emiAmount"],
    importKey: (row) => String(row.loanAccountNumber || "").trim().toLowerCase(),
    amount: (row) => Number(row.closingBalance || 0)
  },
  investments: {
    required: ["investmentParticulars", "typeOfInvestment", "valueOfInvestment", "startDate", "endDate", "ledgerBooks"],
    importKey: (row) => `${String(row.investmentParticulars || "").trim().toLowerCase()}|${String(row.dateOfInvestment || row.startDate || "").trim()}|${String(row.typeOfInvestment || "").trim().toLowerCase()}`,
    amount: (row) => Number(row.valueOfInvestment || 0)
  },
  deposits: {
    required: ["partyName", "addressOfParty", "typeOfDeposit", "startDate", "endDate", "depositAmount", "depositLedgerBooks", "depositPaidDate"],
    importKey: (row) => `${String(row.partyName || "").trim().toLowerCase()}|${String(row.agreementDate || row.startDate || "").trim()}|${String(row.typeOfDeposit || "").trim().toLowerCase()}`,
    amount: (row) => Number(row.depositAmount || 0)
  },
  "share-capital": {
    required: ["shareholderName", "typeOfShares", "transactionType", "startDate", "endDate", "issuePricePerShare", "premiumPricePerShare", "numberOfShares", "totalValueOfShares", "ledgerBooks"],
    importKey: (row) => `${String(row.shareholderName || "").trim().toLowerCase()}|${String(row.dateOfTransaction || "").trim()}|${String(row.typeOfShares || "").trim().toLowerCase()}`,
    amount: (row) => Number(row.totalValueOfShares || 0)
  },
  provisions: {
    required: ["provisionName", "typeOfProvision", "startDate", "endDate", "ledgerBooks"],
    importKey: (row) => `${String(row.provisionName || "").trim().toLowerCase()}|${String(row.typeOfProvision || "").trim().toLowerCase()}`,
    amount: (row) => Number(row.totalProvisionValue || 0)
  }
};

function parseDate(value) {
  if (!value) return null;
  const d = new Date(`${String(value).slice(0, 10)}T00:00:00`);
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

function isIsoDate(value) {
  return /^\d{4}-\d{2}-\d{2}$/.test(String(value || "").trim());
}

function normalizeDate(value) {
  const raw = String(value || "").trim();
  if (!raw) return "";
  if (isIsoDate(raw)) return raw;
  const m = raw.match(/^(\d{1,2})[\/.\-](\d{1,2})[\/.\-](\d{2,4})$/);
  if (m) {
    const dd = m[1].padStart(2, "0");
    const mm = m[2].padStart(2, "0");
    const yy = m[3].length === 2 ? `20${m[3]}` : m[3];
    return `${yy}-${mm}-${dd}`;
  }
  const parsed = new Date(raw);
  if (!Number.isNaN(parsed.getTime())) {
    const y = parsed.getFullYear();
    const mm = String(parsed.getMonth() + 1).padStart(2, "0");
    const dd = String(parsed.getDate()).padStart(2, "0");
    return `${y}-${mm}-${dd}`;
  }
  return raw;
}

function normalizeRow(row) {
  const out = { ...(row || {}) };
  if (out.startDate) out.startDate = normalizeDate(out.startDate);
  if (out.endDate) out.endDate = normalizeDate(out.endDate);
  if (out.agreementDate) out.agreementDate = normalizeDate(out.agreementDate);
  if (out.dateOfInvestment) out.dateOfInvestment = normalizeDate(out.dateOfInvestment);
  if (out.depositPaidDate) out.depositPaidDate = normalizeDate(out.depositPaidDate);
  if (out.dateOfTransaction) out.dateOfTransaction = normalizeDate(out.dateOfTransaction);
  if (out.monthlyProvisionTable && !Array.isArray(out.monthlyProvisionTable)) {
    try {
      const parsed = JSON.parse(String(out.monthlyProvisionTable));
      out.monthlyProvisionTable = Array.isArray(parsed) ? parsed : [];
    } catch {
      out.monthlyProvisionTable = [];
    }
  }
  return out;
}

function validateRow(moduleKey, row) {
  const rules = MODULE_RULES[moduleKey];
  const missing = rules.required.filter((key) => String(row[key] ?? "").trim() === "");
  if (missing.length) return { valid: false, reason: "Missing required fields" };
  if (row.startDate && !isIsoDate(row.startDate)) return { valid: false, reason: "Invalid date format" };
  if (row.endDate && !isIsoDate(row.endDate)) return { valid: false, reason: "Invalid date format" };
  if (moduleKey === "provisions") {
    if (!Array.isArray(row.monthlyProvisionTable)) return { valid: false, reason: "Invalid monthly provision table" };
  }
  return { valid: true, reason: "" };
}

function decorate(row) {
  return {
    ...row,
    renewalStatus: deriveRenewalStatus(row.startDate, row.endDate)
  };
}

export function createModuleService(moduleKey, moduleLabel, repository) {
  const uploadBatchRepository = createUploadBatchRepository(moduleKey);
  async function listModule(entityId) {
    const rows = await repository.listRecords(entityId);
    return rows.map(decorate);
  }

  async function getModuleById(id, entityId) {
    const row = await repository.findRecordById(id, entityId);
    if (!row) {
      const err = new Error(`${moduleLabel} record not found`);
      err.status = 404;
      throw err;
    }
    return decorate(row);
  }

  async function createModule(input, entityId) {
    const normalized = normalizeRow(input);
    const validity = validateRow(moduleKey, normalized);
    if (!validity.valid) {
      const err = new Error(validity.reason);
      err.status = 400;
      throw err;
    }
    const rules = MODULE_RULES[moduleKey];
    const created = await repository.createRecord({
      entityId,
      importKey: rules.importKey(normalized) || randomUUID(),
      startDate: normalized.startDate || "",
      endDate: normalized.endDate || "",
      amount: rules.amount(normalized),
      data: normalized,
      attachments: normalized.attachments || []
    });
    return decorate(created);
  }

  async function updateModule(id, patch, entityId) {
    const existing = await repository.findRecordById(id, entityId);
    if (!existing) {
      const err = new Error(`${moduleLabel} record not found`);
      err.status = 404;
      throw err;
    }
    const next = normalizeRow({ ...existing, ...patch, attachments: patch.attachments ?? existing.attachments });
    const validity = validateRow(moduleKey, next);
    if (!validity.valid) {
      const err = new Error(validity.reason);
      err.status = 400;
      throw err;
    }
    const rules = MODULE_RULES[moduleKey];
    const updated = await repository.updateRecord(id, entityId, {
      importKey: rules.importKey(next) || existing.id,
      startDate: next.startDate || "",
      endDate: next.endDate || "",
      amount: rules.amount(next),
      data: next,
      attachments: next.attachments || []
    });
    return decorate(updated);
  }

  async function deleteModule(id, entityId) {
    const ok = await repository.deleteRecord(id, entityId);
    if (!ok) {
      const err = new Error(`${moduleLabel} record not found`);
      err.status = 404;
      throw err;
    }
    return { message: `${moduleLabel} record deleted` };
  }

  async function previewRows(body = {}, entityId) {
    const rows = Array.isArray(body.rows) ? body.rows : [];
    if (!rows.length) {
      const err = new Error("rows must be a non-empty array");
      err.status = 400;
      throw err;
    }
    const existingRows = await repository.listRecords(entityId);
    const rules = MODULE_RULES[moduleKey];
    const existingKeys = new Set(existingRows.map((r) => rules.importKey(r)));
    const output = rows.map((raw, idx) => {
      const row = normalizeRow(raw);
      const validity = validateRow(moduleKey, row);
      const key = rules.importKey(row);
      const exists = existingKeys.has(key);
      return {
        rowNumber: idx + 2,
        status: !validity.valid ? "invalid" : exists ? "existing" : "new",
        reason: validity.valid ? "" : validity.reason,
        data: row
      };
    });
    return { total: rows.length, rows: output };
  }

  async function importRows(body = {}, entityId) {
    const rows = Array.isArray(body.rows) ? body.rows : [];
    const mode = String(body.mode || "overwrite_insert");
    const meta = body.meta && typeof body.meta === "object" ? body.meta : {};
    if (!rows.length) {
      const err = new Error("rows must be a non-empty array");
      err.status = 400;
      throw err;
    }
    const rules = MODULE_RULES[moduleKey];
    let inserted = 0;
    let updated = 0;
    let skipped = 0;
    let duplicateRows = 0;
    const errors = [];
    for (let i = 0; i < rows.length; i += 1) {
      try {
        const row = normalizeRow(rows[i]);
        const validity = validateRow(moduleKey, row);
        if (!validity.valid) throw new Error(validity.reason);
        const key = rules.importKey(row);
        const existing = await repository.findRecordByImportKey(key, entityId);
        if (mode === "insert_only" && existing) {
          skipped += 1;
          duplicateRows += 1;
          continue;
        }
        if (mode === "update_only" && !existing) {
          skipped += 1;
          continue;
        }
        if (existing) {
          await updateModule(existing.id, row, entityId);
          updated += 1;
        } else {
          await createModule(row, entityId);
          inserted += 1;
        }
      } catch (error) {
        skipped += 1;
        errors.push({ rowNumber: i + 2, message: error instanceof Error ? error.message : "Invalid row" });
      }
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
        moduleName: moduleLabel,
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
    return { mode, inserted, updated, skipped, duplicateRows, total: rows.length, errors, batchId };
  }

  async function listUploadBatches(entityId) {
    return uploadBatchRepository.listBatches(entityId);
  }

  async function getUploadBatchById(id, entityId) {
    const batch = await uploadBatchRepository.getBatch(id, entityId);
    if (!batch) {
      const err = new Error("Upload batch not found");
      err.status = 404;
      throw err;
    }
    return batch;
  }

  async function deleteUploadBatch(id, entityId) {
    const ok = await uploadBatchRepository.deleteBatch(id, entityId);
    if (!ok) {
      const err = new Error("Upload batch not found");
      err.status = 404;
      throw err;
    }
    return { message: "Upload batch deleted" };
  }

  async function addAttachment(id, body = {}, entityId) {
    const existing = await repository.findRecordById(id, entityId);
    if (!existing) {
      const err = new Error(`${moduleLabel} record not found`);
      err.status = 404;
      throw err;
    }
    const url = String(body.fileUrl || body.file_url || body.url || "").trim();
    if (!url) {
      const err = new Error("fileUrl is required for attachment");
      err.status = 400;
      throw err;
    }
    const filename = String(body.filename || body.name || "attachment");
    const nextAttachments = Array.isArray(existing.attachments) ? [...existing.attachments] : [];
    nextAttachments.push({ id: randomUUID(), filename, file_url: url });
    return updateModule(id, { ...existing, attachments: nextAttachments }, entityId);
  }

  return { listModule, getModuleById, createModule, updateModule, deleteModule, previewRows, importRows, addAttachment, listUploadBatches, getUploadBatchById, deleteUploadBatch };
}
