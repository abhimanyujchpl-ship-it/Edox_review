import fs from "node:fs/promises";
import { ApiClient } from "./apiClient.js";
import { config } from "./config.js";
import { resolveAgentConfiguration } from "./firstRunSetup.js";
import { JobLoop } from "./jobLoop.js";
import { logger } from "./logger.js";
import { StateStore } from "./stateStore.js";
import { listCapabilities } from "./modules/registry.js";

const args = new Set(process.argv.slice(2));

async function main() {
  await fs.mkdir(config.workDir, { recursive: true });
  const stateStore = new StateStore(config.workDir);
  const state = await stateStore.read();
  const setup = await resolveAgentConfiguration({
    config,
    stateStore,
    state,
    logger,
    force: args.has("--configure"),
    interactive: !args.has("--dry-run"),
  });

  if (args.has("--dry-run")) {
    logger.info("Dry run configuration", {
      agent_id: config.agentId,
      api_base: config.apiBase,
      work_dir: config.workDir,
      configured: setup.configured,
      capabilities: listCapabilities(),
    });
    return;
  }

  if (!setup.configured) {
    throw new Error("Browser agent is not configured. Run in an interactive terminal or set EDOX_AGENT_API_BASE and EDOX_AGENT_TOKEN.");
  }

  const api = new ApiClient({
    apiBase: config.apiBase,
    agentId: config.agentId,
    agentToken: config.agentToken,
    requestTimeoutMs: config.requestTimeoutMs,
    logger,
  });
  const loop = new JobLoop({ config, api, stateStore, logger });

  process.on("SIGINT", () => {
    logger.info("Stopping after SIGINT");
    loop.stop();
  });
  process.on("SIGTERM", () => {
    logger.info("Stopping after SIGTERM");
    loop.stop();
  });

  await loop.start({ once: args.has("--once") });
}

main().catch((error) => {
  logger.error("Agent crashed", { error: error.message, stack: error.stack });
  process.exit(1);
});
