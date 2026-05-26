import readline from "node:readline/promises";
import process from "node:process";
import { normalizeApiBase } from "./config.js";

const LOCAL_DEFAULT_TOKEN = "change-me-agent-token";

function isPlaceholderApiBase(value) {
  return String(value || "").includes("your-edox-domain.com");
}

function clean(value) {
  return String(value || "").trim();
}

function displayDefault(value) {
  const text = clean(value);
  return text ? ` [${text}]` : "";
}

async function promptText(rl, label, fallback = "") {
  const answer = await rl.question(`${label}${displayDefault(fallback)}: `);
  return clean(answer) || clean(fallback);
}

async function promptSecret(rl, label, fallback = "") {
  const suffix = fallback ? " [saved/default]" : "";
  const answer = await rl.question(`${label}${suffix}: `);
  return clean(answer) || clean(fallback);
}

function applyStoredConfig(config, state) {
  if (!config.apiBaseFromEnv && state.api_base_url && !isPlaceholderApiBase(state.api_base_url)) {
    config.apiBase = normalizeApiBase(state.api_base_url);
  }
  if (!config.agentTokenFromEnv && state.agent_token) {
    config.agentToken = clean(state.agent_token);
  }
  if (!config.pairingCodeFromEnv && state.pairing_code) {
    config.pairingCode = clean(state.pairing_code);
  }
}

export async function resolveAgentConfiguration({ config, stateStore, state, logger, force = false, interactive = true }) {
  applyStoredConfig(config, state || {});

  const hasApiBase = Boolean(clean(config.apiBase)) && !isPlaceholderApiBase(config.apiBase);
  const hasAuth = Boolean(clean(config.agentToken) || clean(config.pairingCode));
  const needsPrompt = force || !hasApiBase || !hasAuth;
  if (!needsPrompt) {
    return { configured: true, prompted: false };
  }

  if (!interactive || !process.stdin.isTTY || !process.stdout.isTTY) {
    if (!hasAuth) {
      logger.warn("Browser agent token is not configured. Set EDOX_AGENT_TOKEN or run the agent once in an interactive terminal.");
    }
    return { configured: hasApiBase && hasAuth, prompted: false };
  }

  console.log("");
  console.log("Edox Browser Automation Agent setup");
  console.log("Enter the platform API base URL and agent token. These values are saved locally for future launches.");
  console.log("");

  const rl = readline.createInterface({ input: process.stdin, output: process.stdout });
  try {
    const apiBase = normalizeApiBase(
      await promptText(rl, "Edox API base URL", hasApiBase ? config.apiBase : "http://127.0.0.1:8016/api")
    );
    const token = await promptSecret(rl, "Agent token", clean(config.agentToken) || LOCAL_DEFAULT_TOKEN);
    const pairingCode = token ? "" : await promptSecret(rl, "Pairing code", clean(config.pairingCode));

    config.apiBase = apiBase;
    config.agentToken = token;
    config.pairingCode = pairingCode;

    await stateStore.merge({
      api_base_url: apiBase,
      agent_token: token,
      pairing_code: pairingCode,
      configured_at: new Date().toISOString(),
    });
    logger.info("Browser agent configuration saved", { api_base: apiBase, work_dir: config.workDir });
    return { configured: Boolean(apiBase && (token || pairingCode)), prompted: true };
  } finally {
    rl.close();
  }
}
