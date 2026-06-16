import { Router } from "express";

import { createMasterCrudRouter } from "./masterCrudRouter.js";
import { ATTENDANCE_MANAGEMENT_MASTER_DEFINITIONS } from "../services/masterDefinitions.js";

const router = Router();

router.use(createMasterCrudRouter(ATTENDANCE_MANAGEMENT_MASTER_DEFINITIONS));

export default router;
