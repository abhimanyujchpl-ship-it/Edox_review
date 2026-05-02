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
    const data = await listRent();
    res.status(200).json(data);
  } catch (error) {
    sendError(res, error);
  }
}

export async function getRentController(req, res) {
  try {
    const data = await getRentById(req.params.id);
    res.status(200).json(data);
  } catch (error) {
    sendError(res, error);
  }
}

export async function createRentController(req, res) {
  try {
    const payload = parseRentBody(req);
    const data = await createRent(payload);
    res.status(201).json(data);
  } catch (error) {
    sendError(res, error);
  }
}

export async function updateRentController(req, res) {
  try {
    const payload = parseRentBody(req);
    const data = await updateRent(req.params.id, payload);
    res.status(200).json(data);
  } catch (error) {
    sendError(res, error);
  }
}

export async function deleteRentController(req, res) {
  try {
    const data = await deleteRent(req.params.id);
    res.status(200).json(data);
  } catch (error) {
    sendError(res, error);
  }
}

export async function importRentController(req, res) {
  try {
    const data = await importRentRows(req.body || {});
    res.status(200).json(data);
  } catch (error) {
    sendError(res, error);
  }
}

export async function previewRentImportController(req, res) {
  try {
    const data = await previewRentRows(req.body || {});
    res.status(200).json(data);
  } catch (error) {
    sendError(res, error);
  }
}

export async function addRentAttachmentController(req, res) {
  try {
    const data = await addRentAttachment(req.params.id, req.body || {});
    res.status(200).json(data);
  } catch (error) {
    sendError(res, error);
  }
}

export async function listRentUploadBatchesController(_req, res) {
  try {
    const data = await listRentUploadBatches();
    res.status(200).json(data);
  } catch (error) {
    sendError(res, error);
  }
}

export async function getRentUploadBatchByIdController(req, res) {
  try {
    const data = await getRentUploadBatchById(req.params.id);
    res.status(200).json(data);
  } catch (error) {
    sendError(res, error);
  }
}

export async function deleteRentUploadBatchController(req, res) {
  try {
    const data = await deleteRentUploadBatch(req.params.id);
    res.status(200).json(data);
  } catch (error) {
    sendError(res, error);
  }
}
