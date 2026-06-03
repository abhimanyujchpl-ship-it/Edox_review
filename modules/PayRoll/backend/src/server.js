import "dotenv/config";
import cors from "cors";
import express from "express";

import { closeDbPool, verifyDbConnection } from "./config/db.js";
import { env } from "./config/env.js";
import { ensurePayrollSchema } from "./config/schema.js";
import payrollRoutes from "./routes/payrollRoutes.js";

const app = express();

app.use(cors());
app.use(express.json({ limit: "5mb" }));
app.use(express.urlencoded({ extended: true }));

app.get("/api/health", (_req, res) => {
  res.json({ status: "ok", service: "payroll", port: env.port });
});

app.use("/api", (req, res, next) => {
  if (req.path === "/health") {
    next();
    return;
  }

  const token = String(req.header("x-platform-gateway-token") || "").trim();
  if (!token || token !== env.gatewayToken) {
    res.status(401).json({ detail: "Unauthorized gateway token" });
    return;
  }

  next();
});

app.use("/api/payroll", payrollRoutes);

app.use((error, _req, res, _next) => {
  const status = Number(error?.status || 500);
  const detail = error instanceof Error ? error.message : "Internal server error";
  res.status(status).json({ detail });
});

async function start() {
  await verifyDbConnection();
  await ensurePayrollSchema();

  const server = app.listen(env.port, env.host, () => {
    console.log(`Payroll backend running at http://${env.host}:${env.port}`);
  });

  const shutdown = async () => {
    server.close();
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

start().catch((error) => {
  console.error("Failed to start payroll backend:", error);
  process.exit(1);
});