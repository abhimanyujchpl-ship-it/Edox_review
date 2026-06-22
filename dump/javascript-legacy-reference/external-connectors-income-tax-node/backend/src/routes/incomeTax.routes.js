import { Router } from "express";
import { health } from "../controllers/health.controller.js";
import { getYears, downloadItr, bulkDownloadItr } from "../controllers/itr.controller.js";
import { exportForm26AsPdf, getForm26AsExportStatus, viewForm26As } from "../controllers/form26as.controller.js";
import { exportAis } from "../controllers/ais.controller.js";
import { listSavedFiles, downloadSavedFile, deleteSavedFile } from "../controllers/savedFiles.controller.js";
import { getJobById, listJobs } from "../controllers/jobs.controller.js";
import { refreshCaptcha } from "../controllers/health.controller.js";

const router = Router();

router.get("/health", health);
router.get("/years", getYears);

router.post("/itr/download", downloadItr);
router.post("/itr/bulk-download", bulkDownloadItr);

router.post("/26as/export-pdf", exportForm26AsPdf);
router.get("/26as/export-status/:jobId", getForm26AsExportStatus);
router.post("/26as/view", viewForm26As);

router.post("/ais/export", exportAis);

router.get("/files", listSavedFiles);
router.get("/files/:fileId", downloadSavedFile);
router.delete("/files/:fileId", deleteSavedFile);

router.get("/jobs/:jobId", getJobById);
router.get("/jobs", listJobs);

router.post("/captcha/refresh", refreshCaptcha);

export default router;

