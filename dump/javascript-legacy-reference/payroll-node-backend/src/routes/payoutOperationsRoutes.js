import { Router } from "express";

import { createOperationCrudRouter } from "./operationCrudRouter.js";
import { PAYOUT_OPERATION_DEFINITIONS } from "../services/operationDefinitions.js";

const router = Router();

router.use(createOperationCrudRouter(PAYOUT_OPERATION_DEFINITIONS));

export default router;
