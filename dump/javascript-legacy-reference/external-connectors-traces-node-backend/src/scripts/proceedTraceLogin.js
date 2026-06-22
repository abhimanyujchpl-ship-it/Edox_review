import { startTracesLoginAutomation } from "../services/playwright/tracesPlaywrightService.js";

const tanNumber = (process.argv[2] || "").trim();

if (!tanNumber) {
  console.error("[traces] TAN number is required");
  process.exit(1);
}

try {
  await startTracesLoginAutomation(tanNumber);
  console.log("[traces] Automation started successfully");
} catch (error) {
  console.error("[traces] Automation failed", error?.message || error);
  process.exit(1);
}
