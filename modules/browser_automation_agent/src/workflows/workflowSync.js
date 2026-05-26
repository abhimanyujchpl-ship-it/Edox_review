import crypto from "node:crypto";
import fs from "node:fs/promises";
import path from "node:path";
import { pathToFileURL } from "node:url";

function clean(value) {
  return String(value || "").trim();
}

function safePart(value, fallback = "workflow") {
  const text = clean(value) || fallback;
  return text.replace(/[^a-zA-Z0-9_.-]+/g, "_").slice(0, 120) || fallback;
}

function sha256Text(value) {
  return crypto.createHash("sha256").update(String(value), "utf8").digest("hex");
}

async function readTextIfExists(filePath) {
  try {
    return await fs.readFile(filePath, "utf8");
  } catch {
    return null;
  }
}

function workflowSyncError(message, details = {}) {
  const error = new Error(message);
  error.code = "WORKFLOW_SYNC_FAILED";
  error.details = details;
  return error;
}

export class WorkflowSync {
  constructor({ config, api, logger }) {
    this.config = config;
    this.api = api;
    this.logger = logger;
    this.cacheRoot = path.join(config.workDir, "workflows");
  }

  async resolve({ moduleKey, action, bundledAdapter, job }) {
    if (!this.config.workflowSyncEnabled) {
      return {
        adapter: bundledAdapter,
        source: "bundled",
        version: bundledAdapter?.workflowVersion || "bundled",
      };
    }

    let manifest = null;
    try {
      manifest = await this.api.workflowManifest(moduleKey, action, bundledAdapter?.workflowVersion || "");
    } catch (error) {
      this.logger.warn("Workflow manifest check failed; using bundled workflow", {
        module: moduleKey,
        action,
        error: error.message,
      });
      return {
        adapter: bundledAdapter,
        source: "bundled",
        version: bundledAdapter?.workflowVersion || "bundled",
      };
    }

    if (!manifest?.available) {
      return {
        adapter: bundledAdapter,
        source: "bundled",
        version: bundledAdapter?.workflowVersion || "bundled",
      };
    }

    const version = clean(manifest.version);
    const sourceUrl = clean(manifest.source_url);
    const expectedHash = clean(manifest.source_sha256).toLowerCase();
    const entrypoint = safePart(manifest.entrypoint || "workflow.mjs", "workflow.mjs");
    if (!version || !sourceUrl || !expectedHash) {
      throw workflowSyncError("Backend returned an incomplete workflow manifest.", {
        module: moduleKey,
        action,
        manifest,
      });
    }

    const workflowDir = path.join(this.cacheRoot, safePart(moduleKey), safePart(action), safePart(version));
    const workflowPath = path.join(workflowDir, entrypoint);
    let source = await readTextIfExists(workflowPath);
    if (!source || sha256Text(source) !== expectedHash) {
      await this.api.updateJob(job.id, {
        state: "syncing_workflow",
        message: `Downloading ${moduleKey}:${action} workflow ${version}.`,
        module: moduleKey,
        action,
        details: { workflow_version: version },
      });
      source = await this.api.workflowSource(sourceUrl);
      const actualHash = sha256Text(source);
      if (actualHash !== expectedHash) {
        throw workflowSyncError("Downloaded workflow hash does not match backend manifest.", {
          module: moduleKey,
          action,
          version,
          expected_sha256: expectedHash,
          actual_sha256: actualHash,
        });
      }
      await fs.mkdir(workflowDir, { recursive: true });
      await fs.writeFile(workflowPath, source, "utf8");
      await fs.writeFile(
        path.join(workflowDir, "manifest.json"),
        JSON.stringify({ ...manifest, cached_at: new Date().toISOString() }, null, 2),
        "utf8"
      );
      this.logger.info("Workflow synced", { module: moduleKey, action, version });
    }

    const importUrl = `${pathToFileURL(workflowPath).href}?v=${encodeURIComponent(version)}-${expectedHash.slice(0, 12)}`;
    const workflowModule = await import(importUrl);
    if (typeof workflowModule.run !== "function") {
      throw workflowSyncError("Synced workflow does not export run(context).", {
        module: moduleKey,
        action,
        version,
      });
    }

    return {
      adapter: {
        key: moduleKey,
        actions: Array.isArray(manifest.actions) ? manifest.actions : [action],
        workflowVersion: workflowModule.workflowVersion || version,
        run: workflowModule.run,
      },
      source: "synced",
      version,
      sha256: expectedHash,
    };
  }
}
