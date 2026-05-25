import fs from "node:fs/promises";
import { ApiClient } from "./apiClient.js";
import { config } from "./config.js";
import { JobLoop } from "./jobLoop.js";
import { logger } from "./logger.js";
import { StateStore } from "./stateStore.js";
import { listCapabilities } from "./modules/registry.js";

const args = new Set(process.argv.slice(2));

async function main() {
  if (args.has("--dry-run")) {
    logger.info("Dry run configuration", {
      agent_id: config.agentId,
      api_base: config.apiBase,
      work_dir: config.workDir,
      capabilities: listCapabilities(),
    });
    return;
  }

  await fs.mkdir(config.workDir, { recursive: true });
  const stateStore = new StateStore(config.workDir);
  const state = await stateStore.read();
  if (!config.agentToken && state.agent_token) {
    config.agentToken = String(state.agent_token);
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
