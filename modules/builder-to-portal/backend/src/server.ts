import cors from "cors";
import express from "express";

import { closeDbPool, verifyDbConnection } from "./config/db.js";
import { env } from "./config/env.js";
import { browserManager } from "./automation/core/browser-manager.js";
import { ensureBuilderSchema } from "./modules/builder-to-portal/repositories/builderDb.js";
import { builderRouter } from "./modules/builder-to-portal/routes/builder.routes.js";
import { errorMiddleware } from "./modules/builder-to-portal/middleware/errorMiddleware.js";
import "./modules/builder-to-portal/dto/authContext.js";

async function startServer() {
  await verifyDbConnection();
  await ensureBuilderSchema();

  const app = express();
  app.use(cors());
  app.use(express.json({ limit: "10mb" }));
  app.use(express.urlencoded({ extended: true }));

  app.get("/api/health", (_req, res) => {
    res.status(200).json({
      status: "ok",
      service: "builder-to-portal",
      port: env.port,
    });
  });

  app.use("/api/builder", builderRouter);
  app.use(errorMiddleware);

  const server = app.listen(env.port, env.host, () => {
    console.log(`Builder-to-Portal backend running at http://${env.host}:${env.port}`);
  });

  const shutdown = async () => {
    console.log("Shutting down builder-to-portal backend...");
    server.close();
    await browserManager.shutdown();
    await closeDbPool();
    process.exit(0);
  };

  process.on("SIGINT", () => {
    void shutdown();
  });
  process.on("SIGTERM", () => {
    void shutdown();
  });
}

startServer().catch((error) => {
  console.error("Failed to start builder-to-portal backend:", error);
  process.exit(1);
});

