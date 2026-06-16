import { Router } from "express";

import { createMasterCrudRouter } from "./masterCrudRouter.js";
import { LEAVE_MANAGEMENT_MASTER_DEFINITIONS } from "../services/masterDefinitions.js";

const router = Router();

router.use(createMasterCrudRouter(LEAVE_MANAGEMENT_MASTER_DEFINITIONS));

export default router;
