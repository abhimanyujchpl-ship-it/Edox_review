import {
  createEntity,
  deactivateEntity,
  listEntities,
  updateEntity
} from "../services/entityService.js";
import { requireEntityManagementPermission } from "../../common/tracker-auth.js";

function sendError(res, error) {
  const status = Number(error?.status || 500);
  res.status(status).json({
    detail: error?.message || "Internal server error",
    details: Array.isArray(error?.details) ? error.details : undefined
  });
}

export async function listEntitiesController(req, res) {
  try {
    const status = req.query?.status;
    const data = await listEntities({
      status,
      licenseId: req?.trackerAuth?.licenseId
    });
    res.setHeader("x-entity-can-manage", req?.trackerAuth?.canManageEntities ? "true" : "false");
    res.status(200).json(data);
  } catch (error) {
    sendError(res, error);
  }
}

export async function createEntityController(req, res) {
  try {
    requireEntityManagementPermission(req);
    const payload = req.body && typeof req.body === "object" ? req.body : {};
    const data = await createEntity(payload, req.trackerAuth);
    res.status(201).json(data);
  } catch (error) {
    sendError(res, error);
  }
}

export async function updateEntityController(req, res) {
  try {
    requireEntityManagementPermission(req);
    const payload = req.body && typeof req.body === "object" ? req.body : {};
    const data = await updateEntity(req.params.id, payload, req.trackerAuth);
    res.status(200).json(data);
  } catch (error) {
    sendError(res, error);
  }
}

export async function deleteEntityController(req, res) {
  try {
    requireEntityManagementPermission(req);
    const data = await deactivateEntity(req.params.id, req.trackerAuth);
    res.status(200).json(data);
  } catch (error) {
    sendError(res, error);
  }
}
