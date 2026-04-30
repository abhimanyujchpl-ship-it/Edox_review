import express from "express";
import cors from "cors";
import helmet from "helmet";
import morgan from "morgan";
import { env } from "./config/env.js";
import { authRouter } from "./routes/auth.js";
import { companiesRouter } from "./routes/companies.js";
import { uploadsRouter } from "./routes/uploads.js";
import { reconcileRouter } from "./routes/reconcile.js";
import { resultsRouter } from "./routes/results.js";
import { logsRouter } from "./routes/logs.js";
import { tdsRouter } from "./routes/tds.js";
import { adminRouter } from "./routes/admin.js";
import { masterRouter } from "./routes/master.js";
import { challansRouter } from "./routes/challans.js";
import { tallyRouter } from "./routes/tally.js";
import { tracesConverterRouter } from "./routes/tracesConverter.js";
import { tdsTemplateRouter } from "./routes/tdsTemplate.js";
import { tdsInsightsRouter } from "./routes/tdsInsights.js";

export function createApp() {
  const app = express();

  app.use(helmet());
  app.use(
    cors({
      origin: env.CORS_ORIGIN,
      credentials: true
    })
  );
  app.use(express.json({ limit: "25mb" }));
  app.use(morgan("dev"));

  app.get("/health", (_req, res) => res.json({ ok: true }));

  app.use("/api/auth", authRouter);
  app.use("/api/companies", companiesRouter);
  app.use("/api/uploads", uploadsRouter);
  app.use("/api/reconcile", reconcileRouter);
  app.use("/api/results", resultsRouter);
  app.use("/api/tds", tdsRouter);
  app.use("/api/admin", adminRouter);
  app.use("/api/master", masterRouter);
  app.use("/api/challans", challansRouter);
  app.use("/api/traces-converter", tracesConverterRouter);
  app.use("/api/tally", tallyRouter);
  app.use("/api/tds-template", tdsTemplateRouter);
  app.use("/api/tds-insights", tdsInsightsRouter);
  app.use("/api/logs", logsRouter);

  app.use((err: unknown, _req: express.Request, res: express.Response, _next: express.NextFunction) => {
    const message = err instanceof Error ? err.message : "Unknown error";
    // eslint-disable-next-line no-console
    console.error(err);
    res.status(500).json({ error: "INTERNAL_SERVER_ERROR", message });
  });

  return app;
}
