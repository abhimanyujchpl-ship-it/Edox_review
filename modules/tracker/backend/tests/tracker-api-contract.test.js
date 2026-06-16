import { after, mock, test } from "node:test";
import assert from "node:assert/strict";
import http from "node:http";

process.env.DATABASE_URL = "postgresql://tracker_test:tracker_test@127.0.0.1:1/tracker_test";
process.env.TRACKER_GATEWAY_TOKEN = "test-gateway-token";

const { createTrackerApp } = await import("../src/app.js");
const { pool } = await import("../src/config/db.js");

const ENTITY_ID = "11111111-1111-4111-8111-111111111111";
const AUTH_HEADERS = {
  Authorization: "Bearer test-session-token",
  "x-license-id": "101",
  "x-platform-gateway-token": "test-gateway-token"
};

after(async () => {
  await pool.end().catch(() => {});
});

function compactSql(sql) {
  return String(sql || "").replace(/\s+/g, " ").trim();
}

function installPoolQueryMock(t, handler = () => null) {
  const calls = [];
  const queryMock = mock.method(pool, "query", async (sql, params = []) => {
    const text = compactSql(sql);
    calls.push({ text, params });

    if (text.includes("FROM user_sessions")) {
      return {
        rowCount: 1,
        rows: [{
          user_id: 7,
          username: "sai",
          email: "sai@example.com",
          role: "admin",
          is_active: true
        }]
      };
    }

    if (text.includes("FROM workspace_user_access")) {
      return {
        rowCount: 1,
        rows: [{
          license_id: 101,
          license_name: "Test License",
          owner_username: "sai"
        }]
      };
    }

    if (text.includes("FROM tracker_entities") && text.includes("license_id = ANY")) {
      return { rowCount: 1, rows: [{ ok: 1 }] };
    }

    const custom = handler(text, params);
    if (custom) return custom;

    throw new Error(`Unexpected tracker test query: ${text}`);
  });

  t.after(() => queryMock.mock.restore());
  return calls;
}

async function requestJson(app, path, options = {}) {
  const server = http.createServer(app);
  await new Promise((resolve, reject) => {
    server.once("error", reject);
    server.listen(0, "127.0.0.1", resolve);
  });

  const address = server.address();
  const baseUrl = `http://127.0.0.1:${address.port}`;
  try {
    const headers = { ...(options.headers || {}) };
    const init = {
      method: options.method || "GET",
      headers
    };
    if (Object.prototype.hasOwnProperty.call(options, "body")) {
      init.body = JSON.stringify(options.body);
      init.headers = {
        "content-type": "application/json",
        ...headers
      };
    }

    const response = await fetch(`${baseUrl}${path}`, init);
    const text = await response.text();
    const json = text ? JSON.parse(text) : null;
    return {
      status: response.status,
      headers: response.headers,
      json,
      text
    };
  } finally {
    await new Promise((resolve, reject) => {
      server.close((error) => (error ? reject(error) : resolve()));
    });
  }
}

function trackerApp() {
  return createTrackerApp({ port: 5201, gatewayToken: "test-gateway-token" });
}

test("health is public while non-health routes require the platform gateway token", async () => {
  const app = trackerApp();

  const health = await requestJson(app, "/api/health");
  assert.equal(health.status, 200);
  assert.deepEqual(health.json, { status: "ok", module: "tracker", port: 5201 });

  const blocked = await requestJson(app, "/api/entities");
  assert.equal(blocked.status, 401);
  assert.deepEqual(blocked.json, { detail: "Unauthorized gateway token" });
});

test("entities list is license-scoped and returns management capability header", async (t) => {
  const calls = installPoolQueryMock(t, (text, params) => {
    if (text.includes("FROM tracker_entities") && text.includes("WHERE license_id = $1")) {
      assert.deepEqual(params, [101]);
      return {
        rowCount: 1,
        rows: [{
          id: ENTITY_ID,
          license_id: 101,
          entity_name: "Example Entity",
          entity_code: "EX",
          financial_year: "2025-26",
          status: "active",
          created_by: 7,
          created_at: "2026-01-01T00:00:00Z",
          updated_at: "2026-01-02T00:00:00Z"
        }]
      };
    }
    return null;
  });

  const response = await requestJson(trackerApp(), "/api/entities?status=all", {
    headers: AUTH_HEADERS
  });

  assert.equal(response.status, 200);
  assert.equal(response.headers.get("x-entity-can-manage"), "true");
  assert.equal(response.json.length, 1);
  assert.equal(response.json[0].id, ENTITY_ID);
  assert.equal(response.json[0].license_id, 101);
  assert.equal(response.json[0].entity_name, "Example Entity");
  assert.ok(calls.some((call) => call.text.includes("FROM user_sessions")));
  assert.ok(calls.some((call) => call.text.includes("FROM workspace_user_access")));
});

test("dashboard returns per-module summary and sorted activity for an entity", async (t) => {
  installPoolQueryMock(t, (text, params) => {
    if (text.includes("COUNT(*)::int AS records") && text.includes("FROM tracker_rents")) {
      assert.deepEqual(params, [ENTITY_ID]);
      return { rows: [{ records: 2, pending: 1, value: "24000.00" }] };
    }
    if (text.includes("COUNT(*)::int AS records") && text.includes("FROM tracker_module_records")) {
      return {
        rows: [{
          records: params[0] === "insurance" ? 1 : 0,
          pending: 0,
          value: params[0] === "insurance" ? "1200.00" : "0"
        }]
      };
    }
    if (text.includes("activity_time") && text.includes("FROM tracker_rents")) {
      return {
        rows: [{
          activity_time: "2026-03-01T10:00:00Z",
          module_type: "rent",
          action: "Rent record created",
          title: "Rent Party"
        }]
      };
    }
    if (text.includes("activity_time") && text.includes("FROM tracker_module_records")) {
      return {
        rows: params[0] === "insurance"
          ? [{
              activity_time: "2026-03-02T10:00:00Z",
              module_type: "insurance",
              action: "Insurance record created",
              title: "POL-1"
            }]
          : []
      };
    }
    return null;
  });

  const response = await requestJson(trackerApp(), `/api/dashboard?entity_id=${ENTITY_ID}`, {
    headers: AUTH_HEADERS
  });

  assert.equal(response.status, 200);
  assert.deepEqual(response.json.summary.rent, {
    records: 2,
    pending: 1,
    amount: 24000
  });
  assert.deepEqual(response.json.summary.insurance, {
    records: 1,
    pending: 0,
    amount: 1200
  });
  assert.equal(response.json.activity[0].module_type, "insurance");
  assert.equal(response.json.activity[1].module_type, "rent");
});

test("rent create validates entity access and returns decorated rent payload", async (t) => {
  installPoolQueryMock(t, (text, params) => {
    if (text.includes("INSERT INTO tracker_rents")) {
      assert.equal(params[1], ENTITY_ID);
      return {
        rows: [{
          id: params[0],
          entity_id: ENTITY_ID,
          party_name: params[2],
          address: params[3],
          location: params[4],
          agreement_date: params[5],
          start_date: params[6],
          end_date: params[7],
          deposit: params[8],
          rent_per_month: params[9],
          increment_percent: params[10],
          attachments: [],
          created_at: "2026-01-01T00:00:00Z",
          updated_at: "2026-01-01T00:00:00Z"
        }]
      };
    }
    return null;
  });

  const response = await requestJson(trackerApp(), `/api/rent?entity_id=${ENTITY_ID}`, {
    method: "POST",
    headers: AUTH_HEADERS,
    body: {
      partyName: "Warehouse Owner",
      address: "Industrial Estate",
      location: "Bengaluru",
      agreementDate: "2026-01-01",
      startDate: "2026-01-01",
      endDate: "2026-12-31",
      deposit: 5000,
      rentPerMonth: 1000,
      incrementPercent: "0"
    }
  });

  assert.equal(response.status, 201, JSON.stringify(response.json));
  assert.equal(response.json.entity_id, ENTITY_ID);
  assert.equal(response.json.partyName, "Warehouse Owner");
  assert.equal(response.json.totalRentAmount, 12000);
});

test("generic module create preserves module-specific validation and response mapping", async (t) => {
  installPoolQueryMock(t, (text, params) => {
    if (text.includes("INSERT INTO tracker_module_records")) {
      assert.equal(params[1], ENTITY_ID);
      assert.equal(params[2], "insurance");
      return {
        rows: [{
          id: params[0],
          entity_id: ENTITY_ID,
          module_key: "insurance",
          import_key: params[3],
          start_date: params[4],
          end_date: params[5],
          amount: params[6],
          data: JSON.parse(params[7]),
          row_data: JSON.parse(params[8]),
          attachments: JSON.parse(params[9]),
          created_at: "2026-01-01T00:00:00Z",
          updated_at: "2026-01-01T00:00:00Z"
        }]
      };
    }
    return null;
  });

  const response = await requestJson(trackerApp(), `/api/insurance?entity_id=${ENTITY_ID}`, {
    method: "POST",
    headers: AUTH_HEADERS,
    body: {
      policyNumber: "POL-001",
      partyName: "Insurer Ltd",
      premium: 1200,
      startDate: "2026-01-01",
      endDate: "2026-12-31"
    }
  });

  assert.equal(response.status, 201);
  assert.equal(response.json.entity_id, ENTITY_ID);
  assert.equal(response.json.policyNumber, "POL-001");
  assert.equal(response.json.premium, 1200);
});

test("upload batch route maps persisted audit rows for generic modules", async (t) => {
  installPoolQueryMock(t, (text, params) => {
    if (text.includes("FROM tracker_upload_batches")) {
      assert.deepEqual(params, ["insurance", ENTITY_ID]);
      return {
        rows: [{
          id: "batch-1",
          entity_id: ENTITY_ID,
          module_key: "insurance",
          file_name: "insurance.xlsx",
          file_type: "xlsx",
          file_size: 2048,
          module_name: "Insurance",
          uploaded_by: "sai",
          total_rows: 4,
          success_rows: 3,
          failed_rows: 1,
          duplicate_rows: 0,
          skipped_rows: 1,
          status: "Partially Completed",
          error_summary: "1 rows failed validation/import.",
          validation_status: "Has Errors",
          source_rows: [{ policyNumber: "POL-001" }],
          failed_row_details: [{ rowNumber: 3, message: "Missing required fields" }],
          result_summary: { inserted: 3, updated: 0 },
          created_at: "2026-01-01T00:00:00Z",
          completed_at: "2026-01-01T00:00:01Z"
        }]
      };
    }
    return null;
  });

  const response = await requestJson(trackerApp(), `/api/insurance/upload-batches?entity_id=${ENTITY_ID}`, {
    headers: AUTH_HEADERS
  });

  assert.equal(response.status, 200);
  assert.equal(response.json.length, 1);
  assert.equal(response.json[0].id, "batch-1");
  assert.equal(response.json[0].moduleKey, "insurance");
  assert.equal(response.json[0].successRows, 3);
  assert.equal(response.json[0].failedRowDetails[0].rowNumber, 3);
});

test("fixed-assets test route remains available through authenticated Tracker API", async (t) => {
  installPoolQueryMock(t);

  const response = await requestJson(trackerApp(), "/api/fixed-assets/test", {
    headers: AUTH_HEADERS
  });

  assert.equal(response.status, 200);
  assert.deepEqual(response.json, { message: "Fixed Assets module working" });
});
