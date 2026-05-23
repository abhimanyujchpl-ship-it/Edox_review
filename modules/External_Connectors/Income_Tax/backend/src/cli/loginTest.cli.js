import process from "process";
import { runPortalLoginTest } from "../services/portal/portalLogin.service.js";

async function readStdinJson() {
  const chunks = [];
  for await (const chunk of process.stdin) {
    chunks.push(chunk);
  }
  const raw = Buffer.concat(chunks).toString("utf8").trim();
  if (!raw) return {};
  return JSON.parse(raw);
}

async function main() {
  try {
    const payload = await readStdinJson();
    const result = await runPortalLoginTest(payload || {});
    process.stdout.write(`${JSON.stringify(result)}\n`);
    if (result?.success) {
      process.exit(0);
      return;
    }
    process.exit(2);
  } catch (error) {
    const failed = {
      success: false,
      status: "failed",
      dashboardReached: false,
      steps: [],
      diagnostics: null,
      error: String(error?.message || error || "Unhandled login-test failure"),
      code: String(error?.code || "LOGIN_TEST_CLI_ERROR"),
    };
    process.stdout.write(`${JSON.stringify(failed)}\n`);
    process.exit(1);
  }
}

void main();
