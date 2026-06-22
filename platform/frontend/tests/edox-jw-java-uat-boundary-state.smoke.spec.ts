import { Buffer } from "node:buffer";
import { expect, test } from "@playwright/test";
import {
  apiFile,
  apiJson,
  apiMultipart,
  expectTextOnRoute,
  expectUsableRoute,
  gstinFromMarker,
  panFromMarker,
  saveGstCredentialsWithStatePreflight,
  setSelectedCompany,
  setupBoundaryContext,
} from "./support/java-uat-boundary-helpers";

test.describe("Java boundary/state UAT", () => {
  test("GST Portal state, boundary, and file workflows", async ({ page, baseURL }) => {
    test.setTimeout(120_000);
    const { runtime, marker, session, company, companyQuery } = await setupBoundaryContext(page, baseURL, "UAT-JAVA-GST");

    runtime.setStep("GST Portal state and boundary writes");
    const gstContext = await apiJson<{ data: { clientId?: number | null; workspaceId?: number } }>(
      page,
      "get",
      `/api/gst-portal/platform/context?${companyQuery}`,
      session,
    );
    expect(gstContext.data.workspaceId, "GST Portal workspace context").toBeGreaterThan(0);

    const gstUsername = `${marker.toLowerCase()}@gst.example`;
    const savedCredentials = await saveGstCredentialsWithStatePreflight(
      page,
      session,
      company.id,
      { username: gstUsername, password: `pwd-${marker}` },
    );
    expect(savedCredentials).toMatchObject({ configured: true, username: gstUsername });

    const credentialsReadback = await apiJson<{ configured: boolean; username: string }>(
      page,
      "get",
      `/api/gst-portal/automation/credentials?${companyQuery}`,
      session,
    );
    expect(credentialsReadback).toMatchObject({ configured: true, username: gstUsername });

    const captchaSession = await apiJson<{ success: boolean; sessionId: string; status: string }>(
      page,
      "post",
      `/api/gst-portal/session/start-captcha?${companyQuery}`,
      session,
      { workflow: "returns", subWorkflow: marker },
    );
    expect(captchaSession.success).toBe(true);
    expect(captchaSession.status).toBe("boundary_pending");
    expect(captchaSession.sessionId).toBeTruthy();

    const automationRun = await apiJson<{ id: string; status: string; boundary: string }>(
      page,
      "post",
      `/api/gst-portal/automation/fetch?${companyQuery}`,
      session,
      {
        action: "fetch_returns",
        financial_year: "2025-26",
        return_type: "GSTR1",
        selected_periods: ["Apr"],
        marker,
      },
    );
    expect(automationRun.status).toBe("boundary_pending");
    expect(automationRun.boundary).toBe("python_collector_agent");

    const paymentVendor = await apiJson<{ success: boolean; vendor: { vendor_id: string; vendor_name: string } }>(
      page,
      "post",
      `/api/gst-portal/payments/module/vendors/quick-create?${companyQuery}`,
      session,
      {
        vendor_name: `${marker} GST Portal Vendor`,
        ledger_name: `${marker} Ledger`,
        gstn_or_pan: panFromMarker(marker),
        email: `${marker.toLowerCase()}@example.test`,
        bank_name: "UAT Bank",
        account_number: "1234567890",
        ifsc: "UTIB0000001",
      },
    );
    expect(paymentVendor.success).toBe(true);
    expect(paymentVendor.vendor.vendor_name).toContain(marker);

    runtime.setStep("GST Portal shared file upload and download");
    const attachmentContent = `JNB Java UAT attachment ${marker}\n`;
    const attachment = await apiMultipart<{ success: boolean; attachment: { attachment_id: string; file_name: string } }>(
      page,
      `/api/gst-portal/payments/module/attachments/upload?${companyQuery}`,
      session,
      {
        file: {
          name: `${marker}.txt`,
          mimeType: "text/plain",
          buffer: Buffer.from(attachmentContent, "utf8"),
        },
        related_field: "uat",
        attachment_type: "General",
        request_id: marker,
      },
    );
    expect(attachment.success).toBe(true);
    expect(attachment.attachment.file_name).toBe(`${marker}.txt`);

    const downloadedAttachment = await apiFile(
      page,
      "get",
      `/api/gst-portal/payments/module/attachments/${encodeURIComponent(attachment.attachment.attachment_id)}/download?${companyQuery}`,
      session,
    );
    expect(downloadedAttachment.body.toString("utf8")).toBe(attachmentContent);
    expect(downloadedAttachment.headers["content-disposition"]).toContain(`${marker}.txt`);

    runtime.assertClean();
  });

  test("Compliance TDS state, file, and boundary workflows", async ({ page, baseURL }) => {
    test.setTimeout(90_000);
    const { runtime, marker, session, entityQuery } = await setupBoundaryContext(page, baseURL, "UAT-JAVA-TDS");

    runtime.setStep("Compliance TDS state, file, and boundary writes");
    const tdsRecordKey = `${marker}-TDS-001`;
    const tdsRecord = await apiJson<{ success: boolean; row: { record_key: string } }>(
      page,
      "post",
      `/api/compliance/tds/records/upsert?${entityQuery}`,
      session,
      {
        record_type: "transaction",
        record_key: tdsRecordKey,
        payload: {
          party_name: `${marker} Deductee`,
          pan: panFromMarker(marker),
          section: "194C",
          tds_amount: 1250,
        },
      },
    );
    expect(tdsRecord).toMatchObject({ success: true, row: { record_key: tdsRecordKey } });

    const tdsCompute = await apiJson<{ success: boolean; rows: Array<{ record_key?: string; tds_amount?: number }> }>(
      page,
      "post",
      `/api/compliance/tds/compute/run?${entityQuery}`,
      session,
      { marker },
    );
    expect(tdsCompute.success).toBe(true);
    expect(tdsCompute.rows.some((row) => row.record_key === tdsRecordKey)).toBe(true);

    const tdsTemplate = await apiFile(page, "get", "/api/compliance/tds/masters/vendor/template?format=csv", session);
    expect(tdsTemplate.headers["content-disposition"]).toContain("compliance-tds-masters-vendor-template.csv");
    expect(tdsTemplate.body.toString("utf8")).toContain("masters/vendor/template");

    const tdsBoundary = await apiJson<{ success: boolean; status: string; boundary: string }>(
      page,
      "post",
      `/api/compliance/tds/deductees/capture-captcha?${entityQuery}`,
      session,
      { pan: panFromMarker(marker) },
    );
    expect(tdsBoundary.success).toBe(false);
    expect(tdsBoundary.status).toBe("boundary_pending");
    expect(tdsBoundary.boundary).toBe("python_browser_automation_agent");

    runtime.assertClean();
  });

  test("External Connectors state, file, and boundary workflows", async ({ page, baseURL }) => {
    test.setTimeout(90_000);
    const { runtime, marker, session, company, entityQuery } = await setupBoundaryContext(page, baseURL, "UAT-JAVA-EXT");

    runtime.setStep("External Connectors state, file, and boundary writes");
    const connectors = await apiJson<Array<{ slug: string; status: string }>>(page, "get", "/api/external-connectors", session);
    expect(connectors.map((item) => item.slug)).toEqual(expect.arrayContaining(["traces", "income_tax", "gst"]));

    const connectorLogMessage = `${marker} connector log`;
    const connectorLog = await apiJson<{ success: boolean; row: { id: string; message: string } }>(
      page,
      "post",
      `/api/external-connectors/logs?${entityQuery}`,
      session,
      { entity_id: company.id, connector: "traces", level: "info", message: connectorLogMessage },
    );
    expect(connectorLog).toMatchObject({ success: true, row: { message: connectorLogMessage } });

    const connectorLogs = await apiJson<{ rows: Array<{ message?: string }> }>(
      page,
      "get",
      `/api/external-connectors/logs?${entityQuery}`,
      session,
    );
    expect(connectorLogs.rows.some((row) => row.message === connectorLogMessage)).toBe(true);

    const tracesRequestNumber = `${marker}-TRACES`;
    await apiJson<{ success: boolean; row: { request_number: string } }>(
      page,
      "post",
      `/api/external-connectors/traces/select-row?${entityQuery}&sessionType=deductor`,
      session,
      {
        row: {
          request_number: tracesRequestNumber,
          status: "Selected",
          file_name: `${marker}-traces.zip`,
          content: Buffer.from(`TRACES cached file ${marker}`, "utf8").toString("base64"),
        },
      },
    );
    const tracesFile = await apiFile(
      page,
      "get",
      `/api/external-connectors/traces/downloads/history/download?${entityQuery}&sessionType=deductor&document_id=${encodeURIComponent(tracesRequestNumber)}`,
      session,
    );
    expect(tracesFile.body.toString("utf8")).toContain(`TRACES cached file ${marker}`);
    expect(tracesFile.headers["content-disposition"]).toContain(`${marker}-traces.zip`);

    const incomeTaxBoundary = await apiJson<{ success: boolean; data: { status: string; boundary: string; jobId: string } }>(
      page,
      "post",
      `/api/external-connectors/income-tax/session/login?${entityQuery}&workflowType=deductor`,
      session,
      { marker },
    );
    expect(incomeTaxBoundary.success).toBe(true);
    expect(incomeTaxBoundary.data.status).toBe("boundary_pending");
    expect(incomeTaxBoundary.data.boundary).toBe("python_browser_automation_agent");
    expect(incomeTaxBoundary.data.jobId).toBeTruthy();

    runtime.assertClean();
  });

  test("KYC state, auth boundary, and frontend route readback", async ({ page, baseURL }) => {
    test.setTimeout(120_000);
    const { runtime, marker, expectedOrigin, session, company } = await setupBoundaryContext(page, baseURL, "UAT-JAVA-KYC");

    runtime.setStep("KYC state writes");
    const kycRegistration = await apiJson<{ id: number; registration_type: string }>(
      page,
      "post",
      "/api/kyc/registrations",
      session,
      {
        entity_id: company.id,
        registration_type: "pan",
        display_name: `${marker} Entity PAN`,
        registration_number: panFromMarker(marker),
        issuing_authority: "Income Tax Department",
        remarks: "Automated Java boundary/state UAT.",
      },
    );
    expect(kycRegistration.id).toBeGreaterThan(0);

    const kycPartyName = `${marker} KYC Vendor`;
    const kycParty = await apiJson<{ id: number; legal_name: string }>(
      page,
      "post",
      "/api/kyc/parties",
      session,
      {
        entity_id: company.id,
        party_type: "vendor",
        legal_name: kycPartyName,
        trade_name: `${marker} Trade`,
        pan: panFromMarker(marker),
        gstin: gstinFromMarker(marker),
        email: `${marker.toLowerCase()}@kyc.example`,
        mobile: "9999999999",
        state: "Karnataka",
        address: "Automated Java boundary/state UAT.",
        is_active: true,
      },
    );
    expect(kycParty).toMatchObject({ legal_name: kycPartyName });

    const kycContactName = `${marker} Contact`;
    const kycContact = await apiJson<{ id: number; name: string }>(
      page,
      "post",
      "/api/kyc/contacts",
      session,
      {
        entity_id: company.id,
        linked_party_id: kycParty.id,
        contact_type: "vendor",
        name: kycContactName,
        designation: "UAT Contact",
        email: `${marker.toLowerCase()}@contact.example`,
        mobile: "9999999999",
      },
    );
    expect(kycContact).toMatchObject({ name: kycContactName });

    const kycParties = await apiJson<Array<{ legal_name?: string }>>(
      page,
      "get",
      `/api/kyc/parties?entity_id=${encodeURIComponent(String(company.id))}&party_type=vendor&search=${encodeURIComponent(marker)}`,
      session,
    );
    expect(kycParties.some((row) => row.legal_name === kycPartyName)).toBe(true);

    runtime.setStep("Negative auth check");
    const deniedResponse = await page.request.get("/api/compliance/tds/health", { failOnStatusCode: false });
    expect([401, 403]).toContain(deniedResponse.status());

    runtime.setStep("Frontend route readback");
    await setSelectedCompany(page, company);
    await expectUsableRoute(page, "/module/gst-portal/dashboard", expectedOrigin);
    await expectUsableRoute(page, "/module/compliance/tds/landing", expectedOrigin);
    await expectUsableRoute(page, "/module/external-connectors/traces/dashboard", expectedOrigin);
    await expectUsableRoute(page, "/module/connectors/sync", expectedOrigin);
    await expectTextOnRoute(page, `/module/kyc/vendors?entity_id=${encodeURIComponent(String(company.id))}`, kycPartyName, expectedOrigin);

    runtime.assertClean();
  });
});
