import os from "node:os";
import { listCapabilities, listModuleKeys } from "./modules/registry.js";
import { JobRunner } from "./runner.js";

function isVisibleJob(job) {
  if (!job) return false;
  if (job.requires_user === true || job.requiresUser === true) return true;
  if (job.headless === false) return true;
  return false;
}

function errorPayload(error) {
  return {
    code: String(error?.code || "AGENT_JOB_FAILED"),
    message: String(error?.message || error || "Browser automation job failed."),
    details: error?.details || null,
  };
}

export class JobLoop {
  constructor({ config, api, stateStore, logger }) {
    this.config = config;
    this.api = api;
    this.stateStore = stateStore;
    this.logger = logger;
    this.runner = new JobRunner({ config, api, logger });
    this.running = new Map();
    this.stopped = false;
  }

  capabilities() {
    return {
      visible_concurrency: this.config.visibleConcurrency,
      headless_concurrency: this.config.headlessConcurrency,
      modules: listCapabilities(),
    };
  }

  machine() {
    return {
      hostname: os.hostname(),
      platform: process.platform,
      arch: process.arch,
      release: os.release(),
    };
  }

  capacity() {
    let visible = 0;
    let headless = 0;
    for (const item of this.running.values()) {
      if (item.visible) visible += 1;
      else headless += 1;
    }
    return {
      visible: Math.max(0, this.config.visibleConcurrency - visible),
      headless: Math.max(0, this.config.headlessConcurrency - headless),
    };
  }

  async register() {
    const response = await this.api.register({
      agent_id: this.config.agentId,
      version: this.config.version,
      machine: this.machine(),
      pairing_code: this.config.pairingCode || undefined,
      capabilities: this.capabilities(),
    });
    if (response?.agent_token) {
      this.api.setAgentToken(response.agent_token);
      await this.stateStore.merge({ agent_token: response.agent_token });
    }
    if (response?.poll_interval_ms) {
      this.config.pollIntervalMs = Number(response.poll_interval_ms) || this.config.pollIntervalMs;
    }
    return response;
  }

  async heartbeat() {
    return this.api.heartbeat({
      agent_id: this.config.agentId,
      version: this.config.version,
      machine: this.machine(),
      capabilities: this.capabilities(),
      running_jobs: Array.from(this.running.keys()),
      capacity: this.capacity(),
    });
  }

  async pollOnce() {
    const capacity = this.capacity();
    if (capacity.visible <= 0 && capacity.headless <= 0) {
      return;
    }

    const response = await this.api.nextJob({
      agent_id: this.config.agentId,
      capacity,
      modules: listModuleKeys(),
    });
    const job = response?.job || null;
    if (!job) return;

    const visible = isVisibleJob(job);
    if ((visible && capacity.visible <= 0) || (!visible && capacity.headless <= 0)) {
      this.logger.warn("Backend assigned job without local capacity; leaving it unstarted", { job_id: job.id });
      return;
    }

    const promise = this.runJob(job, visible);
    this.running.set(String(job.id), { promise, visible, startedAt: Date.now() });
    promise.finally(() => this.running.delete(String(job.id)));
  }

  async runJob(job, visible) {
    const jobId = String(job.id);
    this.logger.info("Job accepted", { job_id: jobId, module: job.module, action: job.action, visible });
    try {
      const result = await this.runner.run(job);
      await this.api.completeJob(jobId, {
        state: "completed",
        result,
      });
      this.logger.info("Job completed", { job_id: jobId });
    } catch (error) {
      const failed = errorPayload(error);
      await this.api.failJob(jobId, failed).catch((reportError) => {
        this.logger.warn("Could not report job failure", { job_id: jobId, error: reportError.message });
      });
      this.logger.error("Job failed", { job_id: jobId, ...failed });
    }
  }

  async start({ once = false } = {}) {
    this.logger.info("Browser automation agent starting", {
      agent_id: this.config.agentId,
      api_base: this.config.apiBase,
      work_dir: this.config.workDir,
    });
    await this.register().catch((error) => {
      this.logger.warn("Agent registration failed; polling may still work after backend endpoints are added", {
        error: error.message,
      });
    });
    await this.heartbeat().catch((error) => {
      this.logger.warn("Initial heartbeat failed", { error: error.message });
    });

    do {
      await this.pollOnce().catch((error) => {
        this.logger.warn("Job poll failed", { error: error.message });
      });
      if (once) break;
      await new Promise((resolve) => setTimeout(resolve, this.config.pollIntervalMs));
    } while (!this.stopped);
  }

  stop() {
    this.stopped = true;
  }
}
