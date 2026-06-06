import {
  addAsset as addAssetService,
  addGroup as addGroupService,
  addItem as addItemService,
  addVendor as addVendorService,
  addLocation as addLocationService,
  addCostCentre as addCostCentreService,
  addUsefulLife as addUsefulLifeService,
  addAssetAttachment as addAssetAttachmentService,
  deleteAssetById,
  getAllAssets,
  getAssetByCode,
  getFixedAssetTestPayload,
  getGroups as getGroupsService,
  importAssets as importAssetsService,
  exportAssets as exportAssetsService,
  getFixedAssetTemplateColumns,
  getItems as getItemsService,
  getVendors as getVendorsService,
  getLocations as getLocationsService,
  getCostCentres as getCostCentresService,
  getAssetTrackerStatus as getAssetTrackerStatusService,
  getAssetTrackerHistory as getAssetTrackerHistoryService,
  updateAssetTrackerStatus as updateAssetTrackerStatusService,
  getUsefulLives as getUsefulLivesService,
  updateUsefulLife as updateUsefulLifeService,
  deleteUsefulLife as deleteUsefulLifeService,
  updateGroup as updateGroupService,
  deleteGroup as deleteGroupService,
  updateItem as updateItemService,
  deleteItem as deleteItemService,
  updateAssetById
} from "../services/fixedAssetService.js";
import {
  generateAllDepreciationSchedules,
  generateDepreciationSchedule
} from "../services/depreciationService.js";
import {
  generateMonthlyFAR,
  generateScheduleIIIReport
} from "../services/reportService.js";
import { requireEntityId } from "../../common/entity-context.js";

function sendError(res, error) {
  const status = Number(error?.status || 500);
  res.status(status).json({
    success: false,
    message: error?.message || "Internal server error"
  });
}

function readMethod(query) {
  return String(query?.method || "SLM").toUpperCase() === "WDV" ? "WDV" : "SLM";
}

function buildAssetActor(req, defaultMode = "MANUAL") {
  return {
    uploadedBy: String(
      req?.trackerAuth?.userId
      || req?.trackerAuth?.username
      || req?.trackerAuth?.email
      || "system"
    ).trim(),
    uploadMode: String(defaultMode || "MANUAL").trim().toUpperCase() === "UPLOAD" ? "UPLOAD" : "MANUAL"
  };
}

export function getFixedAssetTestController(_req, res) {
  res.status(200).json(getFixedAssetTestPayload());
}

export async function addAsset(req, res) {
  try {
    const entityId = requireEntityId(req, { fromQuery: true, fromBody: true });
    const savedAsset = await addAssetService(req.body || {}, entityId, buildAssetActor(req, "MANUAL"));
    res.status(201).json({
      message: "Asset added successfully",
      data: savedAsset
    });
  } catch (error) {
    sendError(res, error);
  }
}

export async function importAssets(req, res) {
  try {
    const entityId = requireEntityId(req, { fromQuery: true, fromBody: true });
    const rows = Array.isArray(req.body?.rows) ? req.body.rows : [];
    const mode = req.body?.mode || "overwrite_insert";

    if (!rows.length) {
      res.status(400).json({
        success: false,
        message: "No rows provided for import."
      });
      return;
    }

    const result = await importAssetsService(rows, mode, entityId, buildAssetActor(req, "UPLOAD"));
    res.status(200).json({
      success: true,
      ...result
    });
  } catch (error) {
    sendError(res, error);
  }
}

export async function importAssetsV2(req, res) {
  return importAssets(req, res);
}

export async function getAssets(req, res) {
  try {
    const entityId = requireEntityId(req, { fromQuery: true, fromBody: false });
    const assets = await getAllAssets(entityId, { method: readMethod(req.query) });
    res.status(200).json(assets);
  } catch (error) {
    sendError(res, error);
  }
}

export async function exportAssets(req, res) {
  try {
    const entityId = requireEntityId(req, { fromQuery: true, fromBody: false });
    const data = await exportAssetsService(entityId, {
      search: req.query.search,
      category: req.query.category,
      status: req.query.status
    }, { method: readMethod(req.query) });
    res.status(200).json({ success: true, data });
  } catch (error) {
    sendError(res, error);
  }
}

export function getFixedAssetsTemplate(_req, res) {
  res.status(200).json({
    success: true,
    columns: getFixedAssetTemplateColumns()
  });
}

export async function updateAsset(req, res) {
  try {
    const entityId = requireEntityId(req, { fromQuery: true, fromBody: true });
    const updated = await updateAssetById(req.params.id, req.body || {}, entityId);
    if (!updated) {
      res.status(404).json({ success: false, message: "Asset not found" });
      return;
    }
    res.status(200).json({ success: true, data: updated });
  } catch (error) {
    sendError(res, error);
  }
}

export async function deleteAsset(req, res) {
  try {
    const entityId = requireEntityId(req, { fromQuery: true, fromBody: false });
    const deleted = await deleteAssetById(req.params.id, entityId);
    if (!deleted) {
      res.status(404).json({ success: false, message: "Asset not found" });
      return;
    }
    res.status(200).json({ success: true, message: "Asset deleted" });
  } catch (error) {
    sendError(res, error);
  }
}

export async function addAssetAttachment(req, res) {
  try {
    const entityId = requireEntityId(req, { fromQuery: true, fromBody: true });
    const fileUrl = String(req.body?.fileUrl || req.body?.file_url || "").trim();
    if (!fileUrl) {
      res.status(400).json({ success: false, message: "fileUrl is required" });
      return;
    }
    const updated = await addAssetAttachmentService(req.params.id, {
      filename: req.body?.filename,
      fileUrl
    }, entityId);
    if (!updated) {
      res.status(404).json({ success: false, message: "Asset not found" });
      return;
    }
    res.status(200).json({ success: true, data: updated });
  } catch (error) {
    sendError(res, error);
  }
}

export async function getAssetDepreciation(req, res) {
  try {
    const entityId = requireEntityId(req, { fromQuery: true, fromBody: false });
    const assetCode = req.params.assetCode || "";
    const asset = await getAssetByCode(assetCode, entityId, { method: readMethod(req.query) });
    if (!asset) {
      res.status(404).json({
        success: false,
        message: "Asset not found"
      });
      return;
    }

    res.status(200).json({
      success: true,
      data: generateDepreciationSchedule(asset)
    });
  } catch (error) {
    sendError(res, error);
  }
}

export async function getDepreciationSchedule(req, res) {
  try {
    const entityId = requireEntityId(req, { fromQuery: true, fromBody: false });
    const assets = await getAllAssets(entityId, { method: readMethod(req.query) });
    res.status(200).json({
      success: true,
      data: generateAllDepreciationSchedules(assets)
    });
  } catch (error) {
    sendError(res, error);
  }
}

export async function getMonthlyFARReport(req, res) {
  try {
    const entityId = requireEntityId(req, { fromQuery: true, fromBody: false });
    const month = Number(req.query.month);
    const year = Number(req.query.year);

    if (!Number.isInteger(month) || month < 1 || month > 12 || !Number.isInteger(year) || year < 1900) {
      res.status(400).json({
        success: false,
        message: "Valid month (1-12) and year are required."
      });
      return;
    }

    const assets = await getAllAssets(entityId, { method: readMethod(req.query) });
    res.status(200).json({
      success: true,
      data: generateMonthlyFAR(month, year, assets)
    });
  } catch (error) {
    sendError(res, error);
  }
}

export async function getScheduleIIIReport(req, res) {
  try {
    const entityId = requireEntityId(req, { fromQuery: true, fromBody: false });
    const assets = await getAllAssets(entityId, { method: readMethod(req.query) });
    res.status(200).json({
      success: true,
      data: generateScheduleIIIReport(assets)
    });
  } catch (error) {
    sendError(res, error);
  }
}

export async function getAssetTrackerStatus(req, res) {
  try {
    const entityId = requireEntityId(req, { fromQuery: true, fromBody: false });
    const data = await getAssetTrackerStatusService(entityId, {
      status: req.query.status,
      category: req.query.category,
      location: req.query.location,
      condition: req.query.condition,
      assignedTo: req.query.assignedTo
    }, { method: readMethod(req.query) });
    res.status(200).json({ success: true, data });
  } catch (error) {
    sendError(res, error);
  }
}

export async function putAssetTrackerStatus(req, res) {
  try {
    const entityId = requireEntityId(req, { fromQuery: true, fromBody: true });
    const updated = await updateAssetTrackerStatusService(
      req.params.assetId,
      req.body || {},
      entityId,
      req?.trackerAuth?.username || req?.trackerAuth?.email || "system"
    );
    if (!updated) {
      res.status(404).json({ success: false, message: "Asset not found" });
      return;
    }
    res.status(200).json({ success: true, data: updated });
  } catch (error) {
    sendError(res, error);
  }
}

export async function getAssetTrackerStatusHistory(req, res) {
  try {
    const entityId = requireEntityId(req, { fromQuery: true, fromBody: false });
    const data = await getAssetTrackerHistoryService(req.params.assetId, entityId);
    res.status(200).json({ success: true, data });
  } catch (error) {
    sendError(res, error);
  }
}

export async function addUsefulLife(req, res) {
  try {
    const entityId = requireEntityId(req, { fromQuery: true, fromBody: true });
    const saved = await addUsefulLifeService(req.body || {}, entityId);
    res.status(201).json({
      message: "Useful life added successfully",
      data: saved
    });
  } catch (error) {
    sendError(res, error);
  }
}

export async function getUsefulLives(req, res) {
  try {
    const entityId = requireEntityId(req, { fromQuery: true, fromBody: false });
    res.status(200).json(await getUsefulLivesService(entityId));
  } catch (error) {
    sendError(res, error);
  }
}

export async function addGroup(req, res) {
  try {
    const entityId = requireEntityId(req, { fromQuery: true, fromBody: true });
    const saved = await addGroupService(req.body || {}, entityId);
    res.status(201).json({
      message: "Group added successfully",
      data: saved
    });
  } catch (error) {
    sendError(res, error);
  }
}

export async function getGroups(req, res) {
  try {
    const entityId = requireEntityId(req, { fromQuery: true, fromBody: false });
    res.status(200).json(await getGroupsService(entityId));
  } catch (error) {
    sendError(res, error);
  }
}

export async function addItem(req, res) {
  try {
    const entityId = requireEntityId(req, { fromQuery: true, fromBody: true });
    const saved = await addItemService(req.body || {}, entityId);
    res.status(201).json({
      message: "Item added successfully",
      data: saved
    });
  } catch (error) {
    sendError(res, error);
  }
}

export async function getItems(req, res) {
  try {
    const entityId = requireEntityId(req, { fromQuery: true, fromBody: false });
    res.status(200).json(await getItemsService(entityId));
  } catch (error) {
    sendError(res, error);
  }
}

export async function addVendor(req, res) {
  try {
    const entityId = requireEntityId(req, { fromQuery: true, fromBody: true });
    const saved = await addVendorService(req.body || {}, entityId);
    res.status(201).json({ message: "Vendor added successfully", data: saved });
  } catch (error) {
    sendError(res, error);
  }
}

export async function getVendors(req, res) {
  try {
    const entityId = requireEntityId(req, { fromQuery: true, fromBody: false });
    res.status(200).json(await getVendorsService(entityId));
  } catch (error) {
    sendError(res, error);
  }
}

export async function addLocation(req, res) {
  try {
    const entityId = requireEntityId(req, { fromQuery: true, fromBody: true });
    const saved = await addLocationService(req.body || {}, entityId);
    res.status(201).json({ message: "Location added successfully", data: saved });
  } catch (error) {
    sendError(res, error);
  }
}

export async function getLocations(req, res) {
  try {
    const entityId = requireEntityId(req, { fromQuery: true, fromBody: false });
    res.status(200).json(await getLocationsService(entityId));
  } catch (error) {
    sendError(res, error);
  }
}

export async function addCostCentre(req, res) {
  try {
    const entityId = requireEntityId(req, { fromQuery: true, fromBody: true });
    const saved = await addCostCentreService(req.body || {}, entityId);
    res.status(201).json({ message: "Cost centre added successfully", data: saved });
  } catch (error) {
    sendError(res, error);
  }
}

export async function getCostCentres(req, res) {
  try {
    const entityId = requireEntityId(req, { fromQuery: true, fromBody: false });
    res.status(200).json(await getCostCentresService(entityId));
  } catch (error) {
    sendError(res, error);
  }
}

export async function updateUsefulLife(req, res) {
  try {
    const entityId = requireEntityId(req, { fromQuery: true, fromBody: true });
    const updated = await updateUsefulLifeService(req.params.id, req.body || {}, entityId);
    if (!updated) return res.status(404).json({ success: false, message: "Useful life not found" });
    res.status(200).json({ success: true, data: updated });
  } catch (error) {
    sendError(res, error);
  }
}

export async function removeUsefulLife(req, res) {
  try {
    const entityId = requireEntityId(req, { fromQuery: true, fromBody: false });
    const ok = await deleteUsefulLifeService(req.params.id, entityId);
    if (!ok) return res.status(404).json({ success: false, message: "Useful life not found" });
    res.status(200).json({ success: true });
  } catch (error) {
    sendError(res, error);
  }
}

export async function updateGroup(req, res) {
  try {
    const entityId = requireEntityId(req, { fromQuery: true, fromBody: true });
    const updated = await updateGroupService(req.params.id, req.body || {}, entityId);
    if (!updated) return res.status(404).json({ success: false, message: "Class of assets not found" });
    res.status(200).json({ success: true, data: updated });
  } catch (error) {
    sendError(res, error);
  }
}

export async function removeGroup(req, res) {
  try {
    const entityId = requireEntityId(req, { fromQuery: true, fromBody: false });
    const ok = await deleteGroupService(req.params.id, entityId);
    if (!ok) return res.status(404).json({ success: false, message: "Class of assets not found" });
    res.status(200).json({ success: true });
  } catch (error) {
    sendError(res, error);
  }
}

export async function updateItem(req, res) {
  try {
    const entityId = requireEntityId(req, { fromQuery: true, fromBody: true });
    const updated = await updateItemService(req.params.id, req.body || {}, entityId);
    if (!updated) return res.status(404).json({ success: false, message: "Group of assets not found" });
    res.status(200).json({ success: true, data: updated });
  } catch (error) {
    sendError(res, error);
  }
}

export async function removeItem(req, res) {
  try {
    const entityId = requireEntityId(req, { fromQuery: true, fromBody: false });
    const ok = await deleteItemService(req.params.id, entityId);
    if (!ok) return res.status(404).json({ success: false, message: "Group of assets not found" });
    res.status(200).json({ success: true });
  } catch (error) {
    sendError(res, error);
  }
}
