import readline from "readline";
import process from "process";
import {
  closeIncomeTaxSession,
  downloadFiledFormsDetailsDocumentFromSession,
  continueEpayTaxFromSession,
  downloadEpayPaymentHistoryFromSession,
  filedFormsViewAllFromSession,
  getRequiredActiveIncomeTaxSession,
  getIncomeTaxSessionInactiveMessage,
  refreshIncomeTaxSession,
  getIncomeTaxSessionStatus,
  listAssessmentYearsFromSession,
  openEpayTaxFromSession,
  runAisExportWithSession,
  runForm26AsDownloadWithSession,
  runForm26AsPrepareWithSession,
  runForm26AsExportWithSession,
  runItrBulkDownloadWithSession,
  runItrDownloadWithSession,
  syncEpayTaxFromSession,
  syncFiledFormsFromSession,
  startIncomeTaxSession,
} from "../services/portal/incomeTaxSessionManager.service.js";

function emit(payload = {}) {
  process.stdout.write(`${JSON.stringify(payload)}\n`);
}

async function emitProgress(requestId, progress = {}) {
  emit({
    type: "progress",
    requestId,
    ...progress,
  });
}

async function runCommand(command = {}) {
  const requestId = String(command.requestId || "");
  const action = String(command.action || "").trim().toLowerCase();
  const payload = command.payload && typeof command.payload === "object" ? command.payload : {};

  const onProgress = async (progress) => emitProgress(requestId, progress);

  if (action === "ping") {
    return {
      success: true,
      status: "ok",
      data: { message: "pong" },
    };
  }

  if (action === "start_session") {
    const result = await startIncomeTaxSession({
      ...payload,
      onProgress,
    });
    return result;
  }

  if (action === "session_login") {
    return startIncomeTaxSession({
      ...payload,
      onProgress,
    });
  }

  if (action === "get_session_status") {
    return getIncomeTaxSessionStatus(payload);
  }

  if (action === "session_status") {
    return getIncomeTaxSessionStatus(payload);
  }

  if (action === "session_assessment_years" || action === "list_assessment_years") {
    return listAssessmentYearsFromSession({
      ...payload,
      onProgress,
    });
  }

  if (action === "close_session") {
    return closeIncomeTaxSession(payload);
  }

  if (action === "session_logout") {
    return closeIncomeTaxSession(payload);
  }

  if (action === "refresh_session" || action === "session_refresh") {
    return refreshIncomeTaxSession(payload);
  }

  if (action === "session_required_probe") {
    const session = await getRequiredActiveIncomeTaxSession(payload);
    return {
      success: true,
      status: "active",
      session: session?.session || null,
    };
  }

  if (action === "itr_download") {
    return runItrDownloadWithSession({
      ...payload,
      onProgress,
    });
  }

  if (action === "itr_bulk_download") {
    return runItrBulkDownloadWithSession({
      ...payload,
      onProgress,
    });
  }

  if (action === "form26as_export") {
    return runForm26AsExportWithSession({
      ...payload,
      onProgress,
    });
  }

  if (action === "form26as_prepare") {
    return runForm26AsPrepareWithSession({
      ...payload,
      onProgress,
    });
  }

  if (action === "form26as_download") {
    return runForm26AsDownloadWithSession({
      ...payload,
      onProgress,
    });
  }

  if (action === "ais_export") {
    return runAisExportWithSession({
      ...payload,
      onProgress,
    });
  }

  if (action === "epay_tax_open") {
    return openEpayTaxFromSession({
      ...payload,
      onProgress,
    });
  }

  if (action === "epay_tax_continue") {
    return continueEpayTaxFromSession({
      ...payload,
      onProgress,
    });
  }

  if (action === "epay_tax_sync") {
    return syncEpayTaxFromSession({
      ...payload,
      onProgress,
    });
  }

  if (action === "epay_tax_payment_history_download") {
    return downloadEpayPaymentHistoryFromSession({
      ...payload,
      onProgress,
    });
  }

  if (action === "filed_forms_sync") {
    return syncFiledFormsFromSession({
      ...payload,
      onProgress,
    });
  }

  if (action === "filed_forms_view_all") {
    return filedFormsViewAllFromSession({
      ...payload,
      onProgress,
    });
  }

  if (action === "filed_forms_details_download") {
    return downloadFiledFormsDetailsDocumentFromSession({
      ...payload,
      onProgress,
    });
  }

  return {
    success: false,
    status: "failed",
    code: "UNKNOWN_ACTION",
    error: `Unknown action '${action || "empty"}'`,
    message: getIncomeTaxSessionInactiveMessage(),
  };
}

async function main() {
  const rl = readline.createInterface({
    input: process.stdin,
    crlfDelay: Infinity,
  });

  for await (const line of rl) {
    const raw = String(line || "").trim();
    if (!raw) continue;

    let command = {};
    let requestId = "";
    try {
      command = JSON.parse(raw);
      requestId = String(command?.requestId || "");
    } catch (error) {
      emit({
        type: "final",
        requestId,
        success: false,
        status: "failed",
        code: "INVALID_JSON",
        error: String(error?.message || "Invalid JSON input"),
      });
      continue;
    }

    try {
      const result = await runCommand(command);
      emit({
        type: "final",
        requestId,
        ...result,
      });
    } catch (error) {
      emit({
        type: "final",
        requestId,
        success: false,
        status: "failed",
        code: String(error?.code || "SESSION_MANAGER_ERROR"),
        error: String(error?.message || error || "Session manager command failed"),
      });
    }
  }
}

void main();
