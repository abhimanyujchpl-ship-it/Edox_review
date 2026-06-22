import { expect, test } from "@playwright/test";
import { apiJson, authHeaders, setupBoundaryContext } from "./support/java-uat-boundary-helpers";

type ApiObject = Record<string, any>;

test.describe("Java sync and automation-agent UAT", () => {
  test("Sync and automation-agent queued boundary workflows", async ({ page, baseURL }) => {
    test.setTimeout(90_000);
    const { runtime, marker, session, company } = await setupBoundaryContext(page, baseURL, "UAT-JAVA-SYNC");

    runtime.setStep("Sync and automation-agent queued boundary writes");
    const collectorAgentId = `${marker}-collector`;
    const pairStart = await apiJson<ApiObject>(
      page,
      "post",
      "/api/sync/collector/pair/start",
      session,
      {
        agent_id: collectorAgentId,
        collector_version: "uat",
        machine_name: "playwright",
      },
    );
    expect(pairStart.status).toBe("pending");
    expect(pairStart.pair_code).toBeTruthy();

    const pairComplete = await apiJson<ApiObject>(
      page,
      "post",
      "/api/sync/collector/pair/complete",
      session,
      {
        pair_code: pairStart.pair_code,
        company_id: company.id,
      },
    );
    expect(pairComplete).toMatchObject({ status: "completed", agent_id: collectorAgentId });

    const pairPoll = await apiJson<ApiObject>(
      page,
      "post",
      "/api/sync/collector/pair/poll",
      session,
      {
        pair_code: pairStart.pair_code,
        agent_id: collectorAgentId,
      },
    );
    expect(pairPoll.status).toBe("paired");
    expect(pairPoll.agent_token).toBeTruthy();

    const syncRun = await apiJson<ApiObject>(
      page,
      "post",
      "/api/sync/trigger",
      session,
      {
        company_id: company.id,
        module: "vouchers",
        sync_type: "manual",
        strategy: "offline_only",
        target_agent_id: collectorAgentId,
      },
    );
    expect(syncRun.status).toBe("queued");
    expect(syncRun.progress_note).toContain("Collector Agent");

    const syncHistory = await apiJson<ApiObject>(
      page,
      "get",
      `/api/sync/history/${encodeURIComponent(String(syncRun.id))}`,
      session,
    );
    expect(syncHistory).toMatchObject({ id: syncRun.id, status: "queued" });

    const automationJob = await apiJson<ApiObject>(
      page,
      "post",
      "/api/automation-agent/jobs",
      session,
      {
        module: "gst",
        action: "smoke_open_portal",
        entity_id: company.id,
        requires_user: true,
        payload: { marker },
      },
    );
    expect(automationJob.job).toMatchObject({ status: "queued", module: "gst", action: "smoke_open_portal" });

    const automationJobReadback = await apiJson<ApiObject>(
      page,
      "get",
      `/api/automation-agent/jobs/${encodeURIComponent(automationJob.job.id)}`,
      session,
    );
    expect(automationJobReadback.job).toMatchObject({ id: automationJob.job.id, status: "queued" });

    const agentDownload = await page.request.head("/api/automation-agent/download", {
      headers: authHeaders(session),
      failOnStatusCode: false,
    });
    expect(agentDownload.ok()).toBe(true);
    expect(agentDownload.headers()["content-disposition"]).toContain("EdoxBrowserAgent");
    expect(agentDownload.headers()["content-length"]).toMatch(/^\d+$/);

    runtime.assertClean();
  });
});
