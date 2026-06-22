import { after, mock, test } from "node:test";
import assert from "node:assert/strict";
import http from "node:http";

process.env.DATABASE_URL = "postgresql://tracker_test:tracker_test@127.0.0.1:1/tracker_test";
process.env.TRACKER_GATEWAY_TOKEN = "test-gateway-token";

const { createTrackerApp } = await import("../src/app.js");
const { pool } = await import("../src/config/db.js");

const ENTITY_ID = "11111111-1111-4111-8111-111111111111";
const ASSET_ID = "22222222-2222-4222-8222-222222222222";
const AUTH_HEADERS = {
  Authorization: "Bearer test-session-token",
  "x-license-id": "101",
  "x-platform-gateway-token": "test-gateway-token"
};

function fixedAssetRow() {
  return {
    id: ASSET_ID,
    entity_id: ENTITY_ID,
    asset_no: "A-1",
    asset_code: "FA-001",
    vendor_code: "vendor 1",
    vendor_name: "Vendor One",
    vendor_code_mode: "AUTO",
    category: "Plant",
    asset_category_id: "",
    sub_category: "Machinery",
    schedule_iii_name: "Schedule PPE",
    description: "Cutting machine",
    account_date: "2026-01-01",
    capitalised_date: "2026-01-01",
    uploaded_by: "sai",
    upload_mode: "MANUAL",
    location_id: "loc-1",
    location: "Bengaluru",
    cost_centre_id: "cc-1",
    cost_centre_name: "Factory",
    person_in_charge: "Sai",
    supplier_name: "Vendor One",
    invoice_number: "INV-1",
    invoice_date: "2026-01-01",
    taxable_amount: "1000.00",
    gst_amount: "180.00",
    invoice_value: "1180.00",
    depreciable_base: "WITH_GST",
    cost: "1000.00",
    gst: "180.00",
    total_value: "1180.00",
    capitalisation_date: "2026-01-01",
    purchase_date: "2026-01-01",
    useful_life_months: 60,
    useful_life: "5",
    residual_value: "50.00",
    residual_rate_percent: "5",
    depreciation_rate: "19",
    accumulated_depreciation: "0",
    net_value: "1000",
    status: "Active",
    gst_claimed: true,
    depreciation_method: "SLM",
    disposal_date: null,
    sale_date: null,
    sale_value: "0",
    is_asset_sold: false,
    depreciation_end_date: "2030-12-31",
    asset_condition: "Good",
    asset_ledger_name: "Plant Ledger",
    remarks: "Ready",
    assigned_to: "Sai",
    notes: "Checked",
    attachments: [{ id: "att-1", file_url: "https://example.test/file.pdf" }],
    created_at: "2026-01-01T00:00:00Z",
    updated_at: "2026-01-02T00:00:00Z"
  };
}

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

test("validation tb mock returns trial-balance status for an entity", async (t) => {
  installPoolQueryMock(t, (text, params) => {
    if (text.includes("SUM(rent_per_month)")) {
      assert.deepEqual(params, [ENTITY_ID]);
      return { rows: [{ total: "24000.00" }, { total: "1200.00" }] };
    }
    if (text.includes("SUM(deposit)")) {
      assert.deepEqual(params, [ENTITY_ID]);
      return { rows: [{ total: "5000.00" }, { total: "1200.00" }] };
    }
    return null;
  });

  const response = await requestJson(trackerApp(), `/api/validation/tb-mock?entity_id=${ENTITY_ID}`, {
    headers: AUTH_HEADERS
  });

  assert.equal(response.status, 200);
  assert.equal(response.json.status, "unbalanced");
  assert.deepEqual(response.json.totals, { debit: 25200, credit: 6200, difference: 19000 });
  assert.equal(response.json.note, "Phase 3 structure for trial-balance validation.");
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

test("fixed-assets read routes return asset, report, and status payloads", async (t) => {
  const asset = fixedAssetRow();
  installPoolQueryMock(t, (text, params) => {
    if (text.includes("SELECT * FROM fixed_assets") && text.includes("LOWER(asset_code)")) {
      assert.deepEqual(params, [ENTITY_ID, "fa-001"]);
      return { rows: [asset] };
    }
    if (text.includes("SELECT * FROM fixed_assets") && text.includes("ORDER BY updated_at DESC")) {
      assert.deepEqual(params, [ENTITY_ID]);
      return { rows: [asset] };
    }
    return null;
  });

  const assets = await requestJson(trackerApp(), `/api/fixed-assets/assets?entity_id=${ENTITY_ID}`, {
    headers: AUTH_HEADERS
  });
  const assetDepreciation = await requestJson(trackerApp(), `/api/fixed-assets/assets/FA-001/depreciation?entity_id=${ENTITY_ID}`, {
    headers: AUTH_HEADERS
  });
  const monthlyFar = await requestJson(trackerApp(), `/api/fixed-assets/reports/monthly-far?entity_id=${ENTITY_ID}&month=1&year=2026`, {
    headers: AUTH_HEADERS
  });
  const scheduleIII = await requestJson(trackerApp(), `/api/fixed-assets/reports/schedule-iii?entity_id=${ENTITY_ID}`, {
    headers: AUTH_HEADERS
  });
  const trackerStatus = await requestJson(trackerApp(), `/api/fixed-assets/tracker-status?entity_id=${ENTITY_ID}&status=Active`, {
    headers: AUTH_HEADERS
  });

  assert.equal(assets.status, 200, JSON.stringify(assets.json));
  assert.equal(assets.json[0].assetCode, "FA-001");
  assert.equal(assets.json[0].depreciableValue, 1000);
  assert.equal(assets.json[0].depreciationEndDate, "2030-12-31");

  assert.equal(assetDepreciation.status, 200, JSON.stringify(assetDepreciation.json));
  assert.equal(assetDepreciation.json.data[0].financialYear, "2025-26");

  assert.equal(monthlyFar.status, 200, JSON.stringify(monthlyFar.json));
  assert.equal(monthlyFar.json.data[0].additionsDuringMonth, 1000);

  assert.equal(scheduleIII.status, 200, JSON.stringify(scheduleIII.json));
  assert.equal(scheduleIII.json.data[0].scheduleIIIName, "Schedule PPE");

  assert.equal(trackerStatus.status, 200, JSON.stringify(trackerStatus.json));
  assert.equal(trackerStatus.json.data[0].assetCondition, "Good");
});

test("fixed-assets master mutation routes return expected payload shapes", async (t) => {
  installPoolQueryMock(t, (text, params) => {
    if (text.includes("CREATE TABLE IF NOT EXISTS fixed_asset_useful_life_master")) {
      return { rows: [] };
    }
    if (text.includes("INSERT INTO fixed_asset_useful_life_master")) {
      assert.equal(params[1], ENTITY_ID);
      assert.equal(params[2], "Plant - Machinery");
      return {
        rows: [{
          id: "life-1",
          name: "Plant - Machinery",
          useful_life_years: "5",
          depreciation_rate: "19"
        }]
      };
    }
    if (text.includes("FROM fixed_asset_class_master") && text.includes("LOWER(class_name)")) {
      return { rows: [] };
    }
    if (text.includes("INSERT INTO fixed_asset_class_master")) {
      assert.equal(params[1], ENTITY_ID);
      assert.equal(params[2], "Plant");
      return {
        rows: [{
          id: "class-1",
          class_name: "Plant"
        }]
      };
    }
    if (text.includes("INSERT INTO fixed_asset_group_master")) {
      assert.equal(params[1], ENTITY_ID);
      assert.equal(params[2], "class-1");
      assert.equal(params[3], "Machinery");
      return {
        rows: [{
          id: "item-1",
          class_id: "class-1",
          group_name: "Machinery",
          status: "Active"
        }]
      };
    }
    if (text.includes("SELECT class_name FROM fixed_asset_class_master")) {
      return { rows: [{ class_name: "Plant" }] };
    }
    return null;
  });

  const usefulLife = await requestJson(trackerApp(), `/api/fixed-assets/masters/useful-life?entity_id=${ENTITY_ID}`, {
    method: "POST",
    headers: AUTH_HEADERS,
    body: {
      name: "Plant - Machinery",
      usefulLife: 5,
      depreciationRate: 19
    }
  });
  const group = await requestJson(trackerApp(), `/api/fixed-assets/masters/groups?entity_id=${ENTITY_ID}`, {
    method: "POST",
    headers: AUTH_HEADERS,
    body: {
      groupName: "Plant"
    }
  });
  const item = await requestJson(trackerApp(), `/api/fixed-assets/masters/items?entity_id=${ENTITY_ID}`, {
    method: "POST",
    headers: AUTH_HEADERS,
    body: {
      groupId: "class-1",
      itemName: "Machinery",
      status: "Active"
    }
  });

  assert.equal(usefulLife.status, 201, JSON.stringify(usefulLife.json));
  assert.equal(usefulLife.json.message, "Useful life added successfully");
  assert.equal(usefulLife.json.data.usefulLife, 5);

  assert.equal(group.status, 201, JSON.stringify(group.json));
  assert.equal(group.json.message, "Group added successfully");
  assert.equal(group.json.data.groupName, "Plant");

  assert.equal(item.status, 201, JSON.stringify(item.json));
  assert.equal(item.json.message, "Item added successfully");
  assert.equal(item.json.data.itemName, "Machinery");
  assert.equal(item.json.data.groupName, "Plant");
});

test("fixed-assets delete, attachment, and tracker status writes return expected payloads", async (t) => {
  const asset = fixedAssetRow();
  const attachedAsset = {
    ...asset,
    attachments: [
      ...asset.attachments,
      { id: "att-2", filename: "status.pdf", file_url: "data:application/pdf;base64,abc" }
    ]
  };
  const statusAsset = {
    ...asset,
    status: "Under Repair",
    asset_condition: "Average",
    location: "Mysuru",
    assigned_to: "Ravi",
    notes: "Service scheduled"
  };

  installPoolQueryMock(t, (text, params) => {
    if (text.includes("DELETE FROM fixed_assets WHERE entity_id = $1 AND id = $2")) {
      assert.deepEqual(params, [ENTITY_ID, ASSET_ID]);
      return { rowCount: 1, rows: [] };
    }
    if (text.includes("SELECT * FROM fixed_assets WHERE entity_id = $1 AND id = $2 LIMIT 1")) {
      assert.deepEqual(params, [ENTITY_ID, ASSET_ID]);
      return { rows: [asset] };
    }
    if (text.includes("SET attachments = $3::jsonb")) {
      assert.equal(params[0], ENTITY_ID);
      assert.equal(params[1], ASSET_ID);
      const attachments = JSON.parse(params[2]);
      assert.equal(attachments.at(-1).filename, "status.pdf");
      assert.equal(attachments.at(-1).file_url, "data:application/pdf;base64,abc");
      return { rows: [attachedAsset] };
    }
    if (text.includes("SELECT 1 FROM fixed_assets") && text.includes("LOWER(asset_no)")) {
      return { rows: [] };
    }
    if (text.includes("FROM information_schema.columns") && text.includes("gst_claimed")) {
      return { rows: [{ count: 6 }] };
    }
    if (text.includes("FROM information_schema.columns") && text.includes("asset_condition")) {
      return { rows: [{ count: 4 }] };
    }
    if (text.includes("UPDATE fixed_assets") && text.includes("asset_condition = $31")) {
      assert.equal(params[0], ENTITY_ID);
      assert.equal(params[1], ASSET_ID);
      assert.equal(params[8], "Mysuru");
      assert.equal(params[23], "Under Repair");
      assert.equal(params[30], "Average");
      assert.equal(params[31], "Ravi");
      assert.equal(params[32], "Service scheduled");
      return { rows: [statusAsset] };
    }
    if (text.includes("INSERT INTO fixed_asset_status_history")) {
      assert.equal(params[1], ASSET_ID);
      assert.equal(params[2], ENTITY_ID);
      assert.equal(params[3], "Active");
      assert.equal(params[4], "Under Repair");
      assert.equal(params[5], "Good");
      assert.equal(params[6], "Average");
      assert.equal(params[7], "Service scheduled");
      assert.equal(params[8], "sai");
      return { rows: [] };
    }
    return null;
  });

  const deleted = await requestJson(trackerApp(), `/api/fixed-assets/assets/${ASSET_ID}?entity_id=${ENTITY_ID}`, {
    method: "DELETE",
    headers: AUTH_HEADERS
  });
  const attachment = await requestJson(trackerApp(), `/api/fixed-assets/assets/${ASSET_ID}/attachments?entity_id=${ENTITY_ID}`, {
    method: "POST",
    headers: AUTH_HEADERS,
    body: {
      filename: "status.pdf",
      fileUrl: "data:application/pdf;base64,abc"
    }
  });
  const statusUpdate = await requestJson(trackerApp(), `/api/fixed-assets/tracker-status/${ASSET_ID}?entity_id=${ENTITY_ID}`, {
    method: "PUT",
    headers: AUTH_HEADERS,
    body: {
      status: "Under Repair",
      assetCondition: "Average",
      location: "Mysuru",
      assignedTo: "Ravi",
      notes: "Service scheduled"
    }
  });

  assert.equal(deleted.status, 200, JSON.stringify(deleted.json));
  assert.deepEqual(deleted.json, { success: true, message: "Asset deleted" });

  assert.equal(attachment.status, 200, JSON.stringify(attachment.json));
  assert.equal(attachment.json.data.attachments.at(-1).filename, "status.pdf");

  assert.equal(statusUpdate.status, 200, JSON.stringify(statusUpdate.json));
  assert.equal(statusUpdate.json.data.status, "Under Repair");
  assert.equal(statusUpdate.json.data.assetCondition, "Average");
  assert.equal(statusUpdate.json.data.assignedTo, "Ravi");
});
