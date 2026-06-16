import { Router } from "express";

import { createOperationCrudRouter } from "./operationCrudRouter.js";
import { APPROVAL_OPERATION_DEFINITIONS } from "../services/operationDefinitions.js";

const router = Router();

router.use(createOperationCrudRouter(APPROVAL_OPERATION_DEFINITIONS));

export default router;
