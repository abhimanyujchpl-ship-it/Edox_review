import "dotenv/config";
import express from "express";
import cors from "cors";
import rentRouter from "./submodules/rent/rent.routes.js";
import fixedAssetRouter from "./submodules/fixed-assets/routes/fixedAssetRoutes.js";
import entityRouter from "./submodules/entities/routes/entityRoutes.js";
import { createModuleRouter } from "./submodules/common/module.routes.js";
import { verifyDbConnection } from "./config/db.js";
import { ensureRentSchema } from "./submodules/rent/rent.schema.js";
import { pool } from "./config/db.js";
import {
  assertEntityAccess,
  createEntityAccessMiddleware,
  requireEntityId
} from "./submodules/common/entity-context.js";
import { requireTrackerAuthContext } from "./submodules/common/tracker-auth.js";

const app = express();
const port = Number(process.env.PORT || 5201);
const gatewayToken = process.env.TRACKER_GATEWAY_TOKEN || "change-me-tracker-gateway-token";
const MODULES = [
  { key: "rent", table: "tracker_rents", summaryKey: "rent", label: "Rent" },
  { key: "insurance", table: "tracker_insurance", summaryKey: "insurance", label: "Insurance" },
  { key: "prepaid-expenses", table: "tracker_prepaid_expenses", summaryKey: "prepaidExpenses", label: "Prepaid Expenses" },
  { key: "loans", table: "tracker_loans", summaryKey: "loans", label: "Loans" },
  { key: "investments", table: "tracker_investments", summaryKey: "investments", label: "Investments" },
  { key: "deposits", table: "tracker_deposits", summaryKey: "deposits", label: "Deposits" },
  { key: "share-capital", table: "tracker_share_capital", summaryKey: "shareCapital", label: "Share Capital" },
  { key: "provisions", table: "tracker_provisions", summaryKey: "provisions", label: "Provisions" }
];

app.use(cors());
app.use(express.json({ limit: "5mb" }));
app.use(express.urlencoded({ extended: true }));

app.get("/api/health", (_req, res) => {
  res.json({ status: "ok", module: "tracker", port });
});

app.use("/api", (req, res, next) => {
  if (
    req.path === "/health" ||
    req.path === "/ping" ||
    req.path.startsWith("/dashboard") ||
    req.path.startsWith("/validation") ||
    req.path.startsWith("/entities") ||
    req.path.startsWith("/fixed-assets") ||
    MODULES.some((moduleItem) => req.path.startsWith(`/${moduleItem.key}`))
  ) {
    return next();
  }
  const token = req.header("x-platform-gateway-token");
  if (!token || token !== gatewayToken) {
    return res.status(401).json({ detail: "Unauthorized gateway token" });
  }
  next();
});

app.get("/api/ping", (_req, res) => {
  res.json({ message: "Tracker backend reachable via platform proxy." });
});

const requireEntityAccess = createEntityAccessMiddleware({ fromQuery: true, fromBody: true });
const requireEntityAccessExceptFixedAssetTest = (req, res, next) => {
  if (req.path === "/test") {
    next();
    return;
  }
  requireEntityAccess(req, res, next);
};

app.use("/api/rent", requireTrackerAuthContext, requireEntityAccess, rentRouter);
app.use("/api/fixed-assets", requireTrackerAuthContext, requireEntityAccessExceptFixedAssetTest, fixedAssetRouter);
app.use("/api/entities", requireTrackerAuthContext, entityRouter);
MODULES.filter((moduleItem) => moduleItem.key !== "rent").forEach((moduleItem) => {
  app.use(
    `/api/${moduleItem.key}`,
    requireTrackerAuthContext,
    requireEntityAccess,
    createModuleRouter({ moduleKey: moduleItem.key, moduleLabel: moduleItem.label })
  );
});

app.get("/api/dashboard", requireTrackerAuthContext, async (req, res) => {
  try {
    const entityId = requireEntityId(req, { fromQuery: true, fromBody: false });
    await assertEntityAccess(req, entityId);
    const summary = {};
    for (const moduleItem of MODULES) {
      const query = moduleItem.key === "rent"
        ? `SELECT
             COUNT(*)::int AS records,
             COUNT(*) FILTER (WHERE CURRENT_DATE < start_date OR CURRENT_DATE > end_date)::int AS pending,
             COALESCE(SUM(rent_per_month), 0)::numeric AS value
           FROM tracker_rents
           WHERE entity_id = $1`
        : `SELECT
             COUNT(*)::int AS records,
             COUNT(*) FILTER (WHERE CURRENT_DATE < start_date OR CURRENT_DATE > end_date)::int AS pending,
             COALESCE(SUM(amount), 0)::numeric AS value
           FROM tracker_module_records
           WHERE module_key = $1
             AND entity_id = $2`;
      const { rows } = moduleItem.key === "rent"
        ? await pool.query(query, [entityId])
        : await pool.query(query, [moduleItem.key, entityId]);
      const row = rows[0] || { records: 0, pending: 0, value: 0 };
      summary[moduleItem.summaryKey] = {
        records: Number(row.records || 0),
        pending: Number(row.pending || 0),
        amount: Number(row.value || 0)
      };
    }

    const activityRows = [];
    for (const moduleItem of MODULES) {
      if (moduleItem.key === "rent") {
        const { rows } = await pool.query(
          `SELECT
             updated_at AS activity_time,
             'rent'::text AS module_type,
             CASE WHEN created_at = updated_at THEN 'Rent record created' ELSE 'Rent record updated' END AS action,
             party_name AS title
           FROM tracker_rents
           WHERE entity_id = $1
           ORDER BY updated_at DESC
           LIMIT 6`,
          [entityId]
        );
        activityRows.push(...rows);
        continue;
      }

      const { rows } = await pool.query(
        `SELECT
           updated_at AS activity_time,
           $1::text AS module_type,
           CASE WHEN created_at = updated_at THEN $2::text ELSE $3::text END AS action,
           COALESCE(
             row_data->>'partyName',
             row_data->>'policyNumber',
             row_data->>'lenderName',
             row_data->>'investmentParticulars',
             row_data->>'shareholderName',
             row_data->>'provisionName',
             data->>'partyName',
             data->>'policyNumber',
             data->>'lenderName',
             data->>'investmentParticulars',
             data->>'shareholderName',
             data->>'provisionName',
             'Record'
           ) AS title
         FROM tracker_module_records
         WHERE module_key = $1
           AND entity_id = $4
         ORDER BY updated_at DESC
         LIMIT 6`,
        [moduleItem.key, `${moduleItem.label} record created`, `${moduleItem.label} record updated`, entityId]
      );
      activityRows.push(...rows);
    }

    const sortedActivity = activityRows
      .sort((a, b) => new Date(b.activity_time || 0).getTime() - new Date(a.activity_time || 0).getTime())
      .slice(0, 12);

    res.json({ summary, activity: sortedActivity });
  } catch (error) {
    const status = Number(error?.status || 500);
    res.status(status).json({ detail: error instanceof Error ? error.message : "Failed to load dashboard" });
  }
});

app.get("/api/validation/tb-mock", requireTrackerAuthContext, async (req, res) => {
  try {
    const entityId = requireEntityId(req, { fromQuery: true, fromBody: false });
    await assertEntityAccess(req, entityId);
    const debitResult = await pool.query(`
      SELECT COALESCE(SUM(rent_per_month), 0)::numeric AS total FROM tracker_rents WHERE entity_id = $1
      UNION ALL
      SELECT COALESCE(SUM(amount), 0)::numeric AS total FROM tracker_module_records WHERE entity_id = $1
    `, [entityId]);
    const creditResult = await pool.query(`
      SELECT COALESCE(SUM(deposit), 0)::numeric AS total FROM tracker_rents WHERE entity_id = $1
      UNION ALL
      SELECT COALESCE(SUM(amount), 0)::numeric AS total FROM tracker_module_records WHERE entity_id = $1
    `, [entityId]);
    const debit = (debitResult.rows || []).reduce((sum, row) => sum + Number(row.total || 0), 0);
    const credit = (creditResult.rows || []).reduce((sum, row) => sum + Number(row.total || 0), 0);
    const difference = Number((debit - credit).toFixed(2));
    res.json({
      status: difference === 0 ? "balanced" : "unbalanced",
      totals: { debit, credit, difference },
      note: "Phase 3 structure for trial-balance validation."
    });
  } catch (error) {
    const status = Number(error?.status || 500);
    res.status(status).json({ detail: error instanceof Error ? error.message : "Failed to load TB mock" });
  }
});

app.use((error, _req, res, _next) => {
  const status = Number(error?.status || 500);
  res.status(status).json({
    detail: error instanceof Error ? error.message : "Internal server error"
  });
});

async function start() {
  await verifyDbConnection();
  await ensureRentSchema();

  app.listen(port, "127.0.0.1", () => {
    console.log(`Tracker backend running at http://127.0.0.1:${port}`);
  });
}

start().catch((error) => {
  console.error("Tracker backend startup failed:", error);
  process.exit(1);
});
