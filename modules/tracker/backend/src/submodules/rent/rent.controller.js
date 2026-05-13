import {
  addRentAttachment,
  createRent,
  deleteRent,
  getRentById,
  getRentUploadBatchById,
  importRentRows,
  listRentUploadBatches,
  previewRentRows,
  listRent,
  deleteRentUploadBatch,
  updateRent
} from "./rent.service.js";
import { requireEntityId } from "../common/entity-context.js";

function sendError(res, error) {
  const status = Number(error?.status || 500);
  res.status(status).json({
    detail: error?.message || "Internal server error",
    details: Array.isArray(error?.details) ? error.details : undefined
  });
}

function parseRentBody(req) {
  const body = req.body || {};
  if (typeof body === "object" && !Array.isArray(body)) {
    return body;
  }
  return {};
}

export async function listRentController(_req, res) {
  try {
    const entityId = requireEntityId(_req, { fromQuery: true, fromBody: false });
    const data = await listRent(entityId);
    res.status(200).json(data);
  } catch (error) {
    sendError(res, error);
  }
}

export async function getRentController(req, res) {
  try {
    const entityId = requireEntityId(req, { fromQuery: true, fromBody: false });
    const data = await getRentById(req.params.id, entityId);
    res.status(200).json(data);
  } catch (error) {
    sendError(res, error);
  }
}

export async function createRentController(req, res) {
  try {
    const entityId = requireEntityId(req, { fromQuery: true, fromBody: true });
    const payload = parseRentBody(req);
    const data = await createRent(payload, entityId);
    res.status(201).json(data);
  } catch (error) {
    sendError(res, error);
  }
}

export async function updateRentController(req, res) {
  try {
    const entityId = requireEntityId(req, { fromQuery: true, fromBody: true });
    const payload = parseRentBody(req);
    const data = await updateRent(req.params.id, payload, entityId);
    res.status(200).json(data);
  } catch (error) {
    sendError(res, error);
  }
}

export async function deleteRentController(req, res) {
  try {
    const entityId = requireEntityId(req, { fromQuery: true, fromBody: false });
    const data = await deleteRent(req.params.id, entityId);
    res.status(200).json(data);
  } catch (error) {
    sendError(res, error);
  }
}

export async function importRentController(req, res) {
  try {
    const entityId = requireEntityId(req, { fromQuery: true, fromBody: true });
    const data = await importRentRows(req.body || {}, entityId);
    res.status(200).json(data);
  } catch (error) {
    sendError(res, error);
  }
}

export async function previewRentImportController(req, res) {
  try {
    const entityId = requireEntityId(req, { fromQuery: true, fromBody: true });
    const data = await previewRentRows(req.body || {}, entityId);
    res.status(200).json(data);
  } catch (error) {
    sendError(res, error);
  }
}

export async function addRentAttachmentController(req, res) {
  try {
    const entityId = requireEntityId(req, { fromQuery: true, fromBody: true });
    const data = await addRentAttachment(req.params.id, req.body || {}, entityId);
    res.status(200).json(data);
  } catch (error) {
    sendError(res, error);
  }
}

export async function listRentUploadBatchesController(_req, res) {
  try {
    const entityId = requireEntityId(_req, { fromQuery: true, fromBody: false });
    const data = await listRentUploadBatches(entityId);
    res.status(200).json(data);
  } catch (error) {
    sendError(res, error);
  }
}

export async function getRentUploadBatchByIdController(req, res) {
  try {
    const entityId = requireEntityId(req, { fromQuery: true, fromBody: false });
    const data = await getRentUploadBatchById(req.params.id, entityId);
    res.status(200).json(data);
  } catch (error) {
    sendError(res, error);
  }
}

export async function deleteRentUploadBatchController(req, res) {
  try {
    const entityId = requireEntityId(req, { fromQuery: true, fromBody: false });
    const data = await deleteRentUploadBatch(req.params.id, entityId);
    res.status(200).json(data);
  } catch (error) {
    sendError(res, error);
  }
}
