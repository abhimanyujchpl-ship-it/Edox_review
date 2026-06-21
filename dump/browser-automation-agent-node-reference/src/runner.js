import { getAdapter } from "./modules/registry.js";
import { notWired, openPortalSmoke } from "./modules/commonPortal.js";
import { WorkflowSync } from "./workflows/workflowSync.js";

export class JobRunner {
  constructor({ config, api, logger }) {
    this.config = config;
    this.api = api;
    this.logger = logger;
    this.workflowSync = new WorkflowSync({ config, api, logger });
  }

  async run(job) {
    const jobId = String(job?.id || "").trim();
    if (!jobId) {
      throw Object.assign(new Error("Job id is required."), { code: "INVALID_JOB" });
    }
    const moduleKey = String(job.module || job.module_key || "").trim();
    const adapter = getAdapter(moduleKey);
    if (!adapter) {
      throw Object.assign(new Error(`No local adapter registered for module '${moduleKey}'.`), {
        code: "UNKNOWN_MODULE",
        details: { module: moduleKey },
      });
    }
    const action = String(job.action || "").trim();
    const workflow = await this.workflowSync.resolve({
      moduleKey,
      action,
      bundledAdapter: adapter,
      job,
    });

    await this.api.updateJob(jobId, {
      state: "starting",
      message: `Starting ${moduleKey}:${action || "unknown"} on local browser agent.`,
      module: moduleKey,
      action,
      details: {
        workflow_source: workflow.source,
        workflow_version: workflow.version,
      },
    });

    const startedAt = Date.now();
    const result = await workflow.adapter.run({
      config: this.config,
      api: this.api,
      logger: this.logger,
      job,
      workflow,
      helpers: {
        openPortalSmoke,
        notWired,
      },
    });
    return {
      ...result,
      workflow_source: workflow.source,
      workflow_version: workflow.version,
      duration_ms: Date.now() - startedAt,
    };
  }
}
