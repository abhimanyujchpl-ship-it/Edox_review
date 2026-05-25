import { getAdapter } from "./modules/registry.js";

export class JobRunner {
  constructor({ config, api, logger }) {
    this.config = config;
    this.api = api;
    this.logger = logger;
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

    await this.api.updateJob(jobId, {
      state: "starting",
      message: `Starting ${moduleKey}:${job.action || "unknown"} on local browser agent.`,
      module: moduleKey,
      action: job.action,
    });

    const startedAt = Date.now();
    const result = await adapter.run({
      config: this.config,
      api: this.api,
      logger: this.logger,
      job,
    });
    return {
      ...result,
      duration_ms: Date.now() - startedAt,
    };
  }
}
