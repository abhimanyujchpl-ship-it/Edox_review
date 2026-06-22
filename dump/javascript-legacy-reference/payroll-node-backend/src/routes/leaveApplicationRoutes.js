import { Router } from "express";

import { createOperationCrudRouter } from "./operationCrudRouter.js";
import { LEAVE_OPERATION_DEFINITIONS } from "../services/operationDefinitions.js";

const router = Router();

router.use(createOperationCrudRouter(LEAVE_OPERATION_DEFINITIONS));

export default router;
