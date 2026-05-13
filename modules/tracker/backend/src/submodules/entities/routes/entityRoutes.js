import { Router } from "express";
import {
  createEntityController,
  deleteEntityController,
  listEntitiesController,
  updateEntityController
} from "../controllers/entityController.js";

const router = Router();

router.get("/", listEntitiesController);
router.post("/", createEntityController);
router.put("/:id", updateEntityController);
router.delete("/:id", deleteEntityController);

export default router;
