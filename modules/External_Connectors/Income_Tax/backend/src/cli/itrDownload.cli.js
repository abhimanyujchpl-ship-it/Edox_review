import process from "process";
import { bulkDownloadItrDocuments, downloadItrDocument } from "../services/portal/itrDownload.service.js";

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

function modeFromPayload(payload = {}) {
  const explicitMode = String(payload.mode || "").trim().toLowerCase();
  if (explicitMode === "bulk") return "bulk";
  const years = Array.isArray(payload.assessmentYears) ? payload.assessmentYears.filter(Boolean) : [];
  return years.length > 1 ? "bulk" : "single";
}

async function main() {
  try {
    const payload = await readStdinJson();
    const mode = modeFromPayload(payload);

    const onProgress = (progress) => {
      emit({ type: "progress", ...progress });
    };

    const result = mode === "bulk"
      ? await bulkDownloadItrDocuments({ ...payload, onProgress })
      : await downloadItrDocument({ ...payload, onProgress });

    emit({ type: "final", ...result });
    process.exit(result?.success ? 0 : 2);
  } catch (error) {
    emit({
      type: "final",
      success: false,
      status: "failed",
      error: String(error?.message || error || "Unhandled ITR CLI failure"),
      code: String(error?.code || "ITR_CLI_ERROR"),
    });
    process.exit(1);
  }
}

void main();
