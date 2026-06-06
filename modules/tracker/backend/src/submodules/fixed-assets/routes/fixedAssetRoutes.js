import { Router } from "express";
import {
  addAsset,
  addGroup,
  addItem,
  addVendor,
  addLocation,
  addCostCentre,
  addAssetAttachment,
  addUsefulLife,
  deleteAsset,
  exportAssets,
  importAssets,
  importAssetsV2,
  getAssetDepreciation,
  getAssetTrackerStatus,
  getAssetTrackerStatusHistory,
  getAssets,
  getDepreciationSchedule,
  getFixedAssetsTemplate,
  getFixedAssetTestController,
  getGroups,
  getItems,
  getVendors,
  getLocations,
  getCostCentres,
  getMonthlyFARReport,
  getScheduleIIIReport,
  getUsefulLives,
  removeGroup,
  removeItem,
  removeUsefulLife,
  updateGroup as updateGroupMaster,
  updateItem as updateItemMaster,
  updateUsefulLife,
  putAssetTrackerStatus,
  updateAsset
} from "../controllers/fixedAssetController.js";

const router = Router();

router.get("/test", getFixedAssetTestController);
router.post("/assets", addAsset);
router.post("/assets/import", importAssets);
router.post("/import", importAssetsV2);
router.get("/assets", getAssets);
router.get("/export", exportAssets);
router.get("/template", getFixedAssetsTemplate);
router.put("/assets/:id", updateAsset);
router.delete("/assets/:id", deleteAsset);
router.post("/assets/:id/attachments", addAssetAttachment);
router.get("/assets/:assetCode/depreciation", getAssetDepreciation);
router.get("/depreciation-schedule", getDepreciationSchedule);
router.get("/reports/monthly-far", getMonthlyFARReport);
router.get("/reports/schedule-iii", getScheduleIIIReport);
router.get("/tracker-status", getAssetTrackerStatus);
router.put("/tracker-status/:assetId", putAssetTrackerStatus);
router.get("/tracker-status/:assetId/history", getAssetTrackerStatusHistory);
router.post("/masters/useful-life", addUsefulLife);
router.get("/masters/useful-life", getUsefulLives);
router.put("/masters/useful-life/:id", updateUsefulLife);
router.delete("/masters/useful-life/:id", removeUsefulLife);
router.post("/masters/groups", addGroup);
router.get("/masters/groups", getGroups);
router.put("/masters/groups/:id", updateGroupMaster);
router.delete("/masters/groups/:id", removeGroup);
router.post("/masters/items", addItem);
router.get("/masters/items", getItems);
router.put("/masters/items/:id", updateItemMaster);
router.delete("/masters/items/:id", removeItem);
router.post("/masters/vendors", addVendor);
router.get("/masters/vendors", getVendors);
router.post("/masters/locations", addLocation);
router.get("/masters/locations", getLocations);
router.post("/masters/cost-centres", addCostCentre);
router.get("/masters/cost-centres", getCostCentres);

export default router;
