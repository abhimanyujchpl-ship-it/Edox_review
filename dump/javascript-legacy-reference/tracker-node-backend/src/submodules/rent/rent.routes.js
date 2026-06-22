import { Router } from "express";
import {
  addRentAttachmentController,
  createRentController,
  deleteRentController,
  getRentController,
  getRentUploadBatchByIdController,
  importRentController,
  listRentUploadBatchesController,
  previewRentImportController,
  listRentController,
  deleteRentUploadBatchController,
  updateRentController
} from "./rent.controller.js";

const router = Router();

router.get("/", listRentController);
router.post("/import/preview", previewRentImportController);
router.post("/import", importRentController);
router.get("/upload-batches", listRentUploadBatchesController);
router.get("/upload-batches/:id", getRentUploadBatchByIdController);
router.delete("/upload-batches/:id", deleteRentUploadBatchController);
router.get("/:id", getRentController);
router.post("/", createRentController);
router.put("/:id", updateRentController);
router.delete("/:id", deleteRentController);
router.post("/:id/attachments", addRentAttachmentController);

export default router;
