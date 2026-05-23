import process from "process";
import { exportAisOrTis } from "../services/portal/aisDownload.service.js";

async function readStdinJson() {
  const chunks = [];
  for await (const chunk of process.stdin) {
    chunks.push(chunk);
  }
  const raw = Buffer.concat(chunks).toString("utf8").trim();
  if (!raw) return {};
  return JSON.parse(raw);
}

function emit(event = {}) {
  process.stdout.write(`${JSON.stringify(event)}\n`);
}

async function main() {
  try {
    const payload = await readStdinJson();
    const onProgress = (progress) => emit({ type: "progress", ...progress });
    const result = await exportAisOrTis({ ...payload, onProgress });
    emit({ type: "final", ...result });
    process.exit(result?.success ? 0 : 2);
  } catch (error) {
    emit({
      type: "final",
      success: false,
      status: "failed",
      error: String(error?.message || error || "Unhandled AIS export failure"),
      code: String(error?.code || "AIS_CLI_ERROR"),
    });
    process.exit(1);
  }
}

void main();
