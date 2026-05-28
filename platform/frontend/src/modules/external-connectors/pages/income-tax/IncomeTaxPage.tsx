import { useCallback, useEffect, useRef, useState } from "react";
import { useSelectedCompanyId } from "../../components/traces/useSelectedCompanyId";
import {
  continueEpayTaxSelection,
  download26As,
  deleteFile,
  downloadFile,
  getJob,
  openEpayTaxDashboard,
  startAisExport,
  startItrBulkDownload,
  viewFile,
  type IncomeTaxForm26AsOption,
  type IncomeTaxWorkflowType,
  type IncomeTaxEpayTaxOption,
  type IncomeTaxJobItem,
} from "./api/incomeTaxApi";
import { useIncomeTaxSessionStatus } from "./hooks/useIncomeTaxSessionStatus";
import { useIncomeTaxFiles } from "./hooks/useIncomeTaxFiles";
import { useIncomeTaxFiledReturns } from "./hooks/useIncomeTaxFiledReturns";
import { useIncomeTaxJobs } from "./hooks/useIncomeTaxJobs";
import IncomeTaxTabs, { type IncomeTaxTabKey } from "./components/IncomeTaxTabs";
import ItrDownloadsPanel, { type ItrDocumentKind, type ItrYearResult } from "./components/ItrDownloadsPanel";
import Form26ASPanel from "./components/Form26ASPanel";
import AisTisPanel from "./components/AisTisPanel";
import EpayTaxPanel from "./components/EpayTaxPanel";
import FiledFormsPanel from "./components/FiledFormsPanel";
import SavedFilesPanel from "./components/SavedFilesPanel";
import InactiveOfflineFilesTable from "./components/InactiveOfflineFilesTable";
import AutomationJobsPanel from "./components/AutomationJobsPanel";
import IncomeTaxConfirmDialog from "./components/IncomeTaxConfirmDialog";
import TracesToast from "../../components/traces/TracesToast";
import { useTracesToast } from "../../components/traces/useTracesToast";

const INACTIVE_SESSION_MESSAGE = "Income Tax session is inactive. Please login using Income TAX Session Manager.";
const SESSION_BUSY_MESSAGE = "Income Tax session is currently busy. Please wait for the running process to finish.";
const FORM26AS_LARGE_ON_DEMAND_CODE = "FORM26AS_LARGE_ON_DEMAND_REQUIRED";
const FORM26AS_LARGE_ON_DEMAND_MESSAGE = "This Form 26AS is too large to download directly. Please login to TRACES and submit an on-demand Text download request.";

function isFinalStatus(status: string) {
  const normalized = String(status || "").toLowerCase();
  return normalized === "completed" || normalized === "failed" || normalized === "cancelled";
}

function isSessionUsable(status: string) {
  const normalized = String(status || "").toLowerCase();
  return normalized === "active";
}

function downloadBlob(fileName: string, blob: Blob) {
  const objectUrl = URL.createObjectURL(blob);
  const anchor = document.createElement("a");
  anchor.href = objectUrl;
  anchor.download = fileName;
  document.body.appendChild(anchor);
  anchor.click();
  anchor.remove();
  URL.revokeObjectURL(objectUrl);
}

function escapeHtml(value: string) {
  return String(value || "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;");
}

function escapeHtmlAttribute(value: string) {
  return escapeHtml(value).replace(/"/g, "&quot;");
}

function getBlobViewerMarkup(objectUrl: string, mimeType: string, fileName: string) {
  const type = String(mimeType || "").toLowerCase();
  const safeFileName = escapeHtml(fileName || "Income Tax Document");
  const safeMimeType = escapeHtml(mimeType || "application/octet-stream");
  const safeUrl = escapeHtmlAttribute(objectUrl);

  if (type.startsWith("image/")) {
    return `
      <main class="image-viewer">
        <img src="${safeUrl}" alt="${safeFileName}" />
      </main>
    `;
  }

  if (type.startsWith("text/") || type.includes("json") || type.includes("xml")) {
    return `
      <main class="frame-viewer">
        <iframe title="${safeFileName}" src="${safeUrl}"></iframe>
      </main>
    `;
  }

  return `
    <main class="frame-viewer">
      <iframe title="${safeFileName}" src="${safeUrl}"></iframe>
    </main>
  `;
}

function buildBlobViewerHtml(objectUrl: string, mimeType: string, fileName: string) {
  const safeFileName = escapeHtml(fileName || "Income Tax Document");
  const safeMimeType = escapeHtml(mimeType || "application/octet-stream");
  const viewerMarkup = getBlobViewerMarkup(objectUrl, mimeType, fileName);
  return `<!doctype html>
<html lang="en">
  <head>
    <meta charset="utf-8" />
    <meta name="viewport" content="width=device-width, initial-scale=1" />
    <title>${safeFileName}</title>
    <style>
      :root {
        color-scheme: light;
      }
      html, body {
        margin: 0;
        padding: 0;
        width: 100%;
        height: 100%;
        font-family: "Segoe UI", Tahoma, sans-serif;
        background: #f8fafc;
        color: #0f172a;
      }
      .header {
        box-sizing: border-box;
        height: 48px;
        border-bottom: 1px solid #e2e8f0;
        background: #ffffff;
        display: flex;
        align-items: center;
        justify-content: space-between;
        padding: 0 14px;
        gap: 10px;
      }
      .name {
        font-size: 13px;
        font-weight: 600;
        overflow: hidden;
        text-overflow: ellipsis;
        white-space: nowrap;
      }
      .meta {
        font-size: 12px;
        color: #64748b;
        flex: 0 0 auto;
      }
      .frame-viewer, .image-viewer {
        width: 100%;
        height: calc(100% - 48px);
        box-sizing: border-box;
      }
      iframe {
        border: 0;
        width: 100%;
        height: 100%;
        background: #ffffff;
      }
      .image-viewer {
        display: flex;
        align-items: center;
        justify-content: center;
        padding: 10px;
      }
      img {
        max-width: 100%;
        max-height: 100%;
        object-fit: contain;
        border: 1px solid #e2e8f0;
        border-radius: 8px;
        background: #ffffff;
      }
    </style>
  </head>
  <body>
    <header class="header">
      <div class="name">${safeFileName}</div>
      <div class="meta">${safeMimeType}</div>
    </header>
    ${viewerMarkup}
  </body>
</html>`;
}

const STATIC_FORM26AS_ASSESSMENT_YEAR_OPTIONS: IncomeTaxForm26AsOption[] = [
  { value: "2026", label: "2026-27" },
  { value: "2025", label: "2025-26" },
  { value: "2024", label: "2024-25" },
  { value: "2023", label: "2023-24" },
  { value: "2022", label: "2022-23" },
  { value: "2021", label: "2021-22" },
  { value: "2020", label: "2020-21" },
  { value: "2019", label: "2019-20" },
  { value: "2018", label: "2018-19" },
  { value: "2017", label: "2017-18" },
  { value: "2016", label: "2016-17" },
  { value: "2015", label: "2015-16" },
  { value: "2014", label: "2014-15" },
  { value: "2013", label: "2013-14" },
  { value: "2012", label: "2012-13" },
  { value: "2011", label: "2011-12" },
  { value: "2010", label: "2010-11" },
  { value: "2009", label: "2009-10" },
];

const STATIC_FORM26AS_VIEW_TYPE_OPTIONS: IncomeTaxForm26AsOption[] = [
  { value: "HTML", label: "HTML" },
  { value: "TEXT", label: "Text" },
];

const STATIC_ITR_ASSESSMENT_YEARS = [
  "A.Y. 2025-26",
  "A.Y. 2024-25",
  "A.Y. 2023-24",
  "A.Y. 2022-23",
  "A.Y. 2021-22",
  "A.Y. 2020-21",
  "A.Y. 2019-20",
  "A.Y. 2018-19",
  "A.Y. 2017-18",
  "A.Y. 2016-17",
  "A.Y. 2015-16",
  "A.Y. 2014-15",
  "A.Y. 2013-14",
  "A.Y. 2012-13",
  "A.Y. 2011-12",
  "A.Y. 2010-11",
  "A.Y. 2009-10",
];

function extractApiError(error: any, fallback: string) {
  return String(error?.response?.data?.error || error?.response?.data?.detail || error?.message || fallback);
}

function extractApiCode(error: any) {
  return String(error?.response?.data?.code || "");
}

function normalizeItrRequestDocumentKind(value: ItrDocumentKind | string): ItrDocumentKind {
  const token = String(value || "").trim().toLowerCase();
  if (token === "form" || token === "receipt-form" || token === "itr-form") return "form";
  if (token === "receipt" || token === "acknowledgement") return "receipt";
  if (token === "json" || token === "xml") return "json";
  if (token === "intimation" || token === "intimation-order") return "intimation";
  return "receipt";
}

function compactAssessmentYearLabel(value: string) {
  const match = String(value || "").match(/(20\d{2})\s*-\s*(\d{2})/);
  if (!match) return String(value || "").trim();
  return `${match[1]}-${match[2]}`;
}

function isForm26AsFileRecord(file: { category?: string; source?: string } | null | undefined) {
  const token = String(file?.category || file?.source || "").trim().toLowerCase();
  if (!token) return false;
  return token === "form26as"
    || token === "26as"
    || token === "form-26as"
    || token === "form_26as";
}

function isZipLikeFileRecord(file: {
  fileName?: string;
  originalFileName?: string;
  storedFileName?: string;
  mimeType?: string;
  documentType?: string;
} | null | undefined) {
  const fileName = String(file?.originalFileName || file?.fileName || file?.storedFileName || "").trim().toLowerCase();
  const mimeType = String(file?.mimeType || "").trim().toLowerCase();
  const documentType = String(file?.documentType || "").trim().toLowerCase();
  return fileName.endsWith(".zip")
    || mimeType.includes("application/zip")
    || documentType === "zip";
}

function mapProgressStepToYearStatus(step: string): string {
  const token = String(step || "").trim().toLowerCase();
  if (!token) return "queued";
  if (token === "queued") return "queued";
  if (token === "opening_efile_menu" || token === "opening_income_tax_returns_menu" || token === "opening_view_filed_forms") {
    return "navigating";
  }
  if (token === "reading_filed_returns" || token === "searching_assessment_year" || token === "expanding_view_more") {
    return "searching";
  }
  if (token === "matched_assessment_year") return "matched";
  if (token === "clicking_download_button" || token === "capturing_download") return "downloading";
  if (token === "saving_file" || token === "downloaded" || token === "completed") return "saved";
  if (token === "failed") return "failed";
  return token;
}

function isDownloadedResultStatus(status: string) {
  const normalized = String(status || "").trim().toLowerCase();
  return normalized === "downloaded"
    || normalized === "saved"
    || normalized === "completed";
}

function collectDownloadedFileIdsFromJob(job: IncomeTaxJobItem): string[] {
  const result = (job.result || {}) as Record<string, any>;
  const collected = new Set<string>();

  const topLevelFileId = String(result?.fileId || result?.file?.fileId || result?.id || result?.file?.id || "").trim();
  if (topLevelFileId) {
    collected.add(topLevelFileId);
  }

  const rows = Array.isArray(result?.results)
    ? result.results
    : (Array.isArray(result?.years) ? result.years : []);

  for (const row of rows) {
    const rowFileId = String(row?.fileId || row?.file?.fileId || row?.id || row?.file?.id || "").trim();
    if (!rowFileId) continue;
    const rowStatus = String(row?.status || "").trim().toLowerCase();
    if (isDownloadedResultStatus(rowStatus) || row?.file) {
      collected.add(rowFileId);
    }
  }

  return Array.from(collected);
}

function delay(ms: number) {
  return new Promise((resolve) => window.setTimeout(resolve, ms));
}

function buildJobSuccessToast(job: IncomeTaxJobItem) {
  if (job.type === "itr_download" || job.type === "itr_bulk_download") {
    return "ITR download completed successfully.";
  }
  if (job.type === "form26as_export_pdf") {
    return "Form 26AS export completed successfully.";
  }
  if (job.type === "ais_export") {
    return "AIS / TIS export completed successfully.";
  }
  return "Income Tax job completed successfully.";
}

function buildJobFailureToast(job: IncomeTaxJobItem) {
  const detail = String(job.error || "").trim();
  if (detail) return detail;
  if (job.type === "itr_download" || job.type === "itr_bulk_download") {
    return "ITR download failed.";
  }
  if (job.type === "form26as_export_pdf") {
    return "Form 26AS export failed.";
  }
  if (job.type === "ais_export") {
    return "AIS / TIS export failed.";
  }
  return "Income Tax job failed.";
}

function parseItrYearResults(job: IncomeTaxJobItem): ItrYearResult[] {
  const result = (job.result || {}) as Record<string, any>;
  const directResults = Array.isArray(result.results) ? result.results : [];
  const yearRows = directResults.length > 0
    ? directResults
    : (Array.isArray(result.years) ? result.years : []);

  return yearRows.map((row: any) => {
    const assessmentYear = String(row?.assessmentYear || "").trim();
    const status = mapProgressStepToYearStatus(String(row?.status || ""));
    const rawMessage = String(row?.message || row?.error || "").trim();
    const compactYear = compactAssessmentYearLabel(assessmentYear);
    const notFoundMessage = compactYear
      ? `No record found for assessment year ${compactYear}`
      : "No record found for selected assessment year";

    return {
      assessmentYear,
      documentKind: String(row?.documentKind || result.documentKind || "").trim(),
      status,
      message: status === "not_found" ? notFoundMessage : (rawMessage || null),
      code: String(row?.code || "").trim() || null,
      fileId: String(row?.fileId || row?.file?.fileId || row?.id || row?.file?.id || "").trim() || null,
      fileName: String(row?.fileName || row?.file?.fileName || "").trim() || null,
    };
  });
}

type IncomeTaxPageProps = {
  workflowType: IncomeTaxWorkflowType;
};

export default function IncomeTaxPage({ workflowType }: IncomeTaxPageProps) {
  const entityId = useSelectedCompanyId();
  const years = STATIC_ITR_ASSESSMENT_YEARS;
  const yearsLoading = false;
  const { files, loading: filesLoading, refreshFiles } = useIncomeTaxFiles();
  const {
    groupedRows: filedReturnGroups,
    allRows: filedReturnRows,
    loading: filedReturnsLoading,
    refreshFiledReturns,
  } = useIncomeTaxFiledReturns();
  const { jobs, loading: jobsLoading, refreshJobs } = useIncomeTaxJobs();
  const { toast, showSuccess, showError, dismissToast } = useTracesToast(5000);

  const [activeTab, setActiveTab] = useState<IncomeTaxTabKey>("itr");
  const [selectedItrYears, setSelectedItrYears] = useState<string[]>([]);
  const [itrDocumentKind, setItrDocumentKind] = useState<ItrDocumentKind>("receipt");
  const [form26asYear, setForm26asYear] = useState("");
  const [form26asAssessmentYearOptions, setForm26asAssessmentYearOptions] = useState<IncomeTaxForm26AsOption[]>(STATIC_FORM26AS_ASSESSMENT_YEAR_OPTIONS);
  const [form26asViewTypeOptions, setForm26asViewTypeOptions] = useState<IncomeTaxForm26AsOption[]>(STATIC_FORM26AS_VIEW_TYPE_OPTIONS);
  const [form26asViewAs, setForm26asViewAs] = useState<"HTML" | "TEXT">("HTML");
  const [aisFinancialYear, setAisFinancialYear] = useState("F.Y. 2024-25");
  const [aisDocumentType, setAisDocumentType] = useState<"AIS" | "TIS">("AIS");
  const [filedFormsApplicableAct, setFiledFormsApplicableAct] = useState("");

  const [actionLoading, setActionLoading] = useState<"itr" | "epay_tax" | "form26as" | "ais" | null>(null);
  const {
    status: sessionStatus,
    sessionTimeLabel: portalSessionTime,
    refreshSessionStatus,
    patchSessionStatus,
  } = useIncomeTaxSessionStatus(entityId, workflowType);

  const [itrMessage, setItrMessage] = useState("");
  const [itrError, setItrError] = useState("");
  const [itrYearResults, setItrYearResults] = useState<ItrYearResult[]>([]);
  const [form26asStep, setForm26asStep] = useState("");
  const [form26asError, setForm26asError] = useState("");
  const [aisStep, setAisStep] = useState("");
  const [aisError, setAisError] = useState("");
  const [epayStep, setEpayStep] = useState("");
  const [epayError, setEpayError] = useState("");
  const [epayHeading, setEpayHeading] = useState("Select Applicable Income Tax Act");
  const [epayOptions, setEpayOptions] = useState<IncomeTaxEpayTaxOption[]>([]);
  const [selectedEpayActCode, setSelectedEpayActCode] = useState("");
  const [epayRowsRefreshToken, setEpayRowsRefreshToken] = useState(0);
  const [globalPortalNotice, setGlobalPortalNotice] = useState("");

  const [activeJobIds, setActiveJobIds] = useState<string[]>([]);
  const [downloadConfirmFileId, setDownloadConfirmFileId] = useState("");
  const [form26asLargeModal, setForm26asLargeModal] = useState<{ title: string; message: string; buttonText: string } | null>(null);
  const [deleteFileId, setDeleteFileId] = useState("");
  const [viewingFileId, setViewingFileId] = useState("");
  const [downloadingFileId, setDownloadingFileId] = useState("");
  const [deletingFileId, setDeletingFileId] = useState("");
  const autoDownloadedFileIdsRef = useRef<Set<string>>(new Set());
  const completedJobToastKeysRef = useRef<Set<string>>(new Set());
  const epayAutoOpenAttemptAtRef = useRef<number>(0);

  useEffect(() => {
    if (!entityId) return;
    void refreshFiles(entityId, workflowType);
    void refreshFiledReturns(entityId, workflowType);
    void refreshJobs(entityId, workflowType);
  }, [entityId, refreshFiles, refreshFiledReturns, refreshJobs, workflowType]);

  useEffect(() => {
    setDownloadConfirmFileId("");
    setDeleteFileId("");
    setViewingFileId("");
    setDownloadingFileId("");
    setDeletingFileId("");
    setForm26asAssessmentYearOptions(STATIC_FORM26AS_ASSESSMENT_YEAR_OPTIONS);
    setForm26asViewTypeOptions(STATIC_FORM26AS_VIEW_TYPE_OPTIONS);
    setForm26asYear("");
    setForm26asViewAs("HTML");
    setForm26asStep("");
    setForm26asError("");
    setForm26asLargeModal(null);
  }, [entityId, workflowType]);

  const syncSessionStatus = useCallback(async () => {
    if (!entityId) {
      setGlobalPortalNotice(INACTIVE_SESSION_MESSAGE);
      return;
    }
    try {
      const data = await refreshSessionStatus();
      const nextStatus = String(data?.status || "inactive").toLowerCase();
      if (nextStatus === "waiting_for_user") {
        setGlobalPortalNotice("Portal is waiting for manual CAPTCHA/OTP completion in visible browser.");
      } else if (nextStatus === "busy") {
        setGlobalPortalNotice(SESSION_BUSY_MESSAGE);
      } else if (nextStatus === "inactive" || nextStatus === "expired" || nextStatus === "failed") {
        setGlobalPortalNotice(INACTIVE_SESSION_MESSAGE);
      } else if (nextStatus === "active") {
        setGlobalPortalNotice("");
      }
    } catch {
      // Keep the last known valid state on transient fetch failures.
    }
  }, [entityId, refreshSessionStatus]);

  useEffect(() => {
    if (!entityId) return;
    let cancelled = false;
    const runInitialSync = async () => {
      if (cancelled) return;
      await syncSessionStatus();
    };
    const onSessionUpdated = () => void runInitialSync();
    window.addEventListener("income-tax-session-updated", onSessionUpdated as EventListener);
    void runInitialSync();
    return () => {
      cancelled = true;
      window.removeEventListener("income-tax-session-updated", onSessionUpdated as EventListener);
    };
  }, [entityId, syncSessionStatus]);

  useEffect(() => {
    const nextStatus = String(sessionStatus || "").toLowerCase();
    if (nextStatus === "waiting_for_user") {
      setGlobalPortalNotice("Portal is waiting for manual CAPTCHA/OTP completion in visible browser.");
      return;
    }
    if (nextStatus === "busy") {
      setGlobalPortalNotice(SESSION_BUSY_MESSAGE);
      return;
    }
    if (nextStatus === "inactive" || nextStatus === "expired" || nextStatus === "failed") {
      setGlobalPortalNotice(INACTIVE_SESSION_MESSAGE);
      return;
    }
    if (nextStatus === "active") {
      setGlobalPortalNotice("");
    }
  }, [sessionStatus]);

  useEffect(() => {
    autoDownloadedFileIdsRef.current.clear();
    completedJobToastKeysRef.current.clear();
    epayAutoOpenAttemptAtRef.current = 0;
  }, [entityId, workflowType]);

  useEffect(() => {
    if (!entityId || activeJobIds.length === 0) return;
    const timer = window.setInterval(async () => {
      try {
        await Promise.all([
          refreshJobs(entityId, workflowType),
          refreshFiles(entityId, workflowType),
          refreshFiledReturns(entityId, workflowType),
        ]);

        const nextActive: string[] = [];
        let anyCompleted = false;
        const autoDownloadRetryQueue = new Set<string>();
        for (const jobId of activeJobIds) {
          const jobResponse = await getJob(jobId, entityId, workflowType).catch(() => null);
          const job = (jobResponse?.job || null) as IncomeTaxJobItem | null;
          if (!job) continue;
          const status = String(job.status || "").toLowerCase();
          const step = String(job.progressStep || "");
          if (status === "waiting_for_user") {
            setGlobalPortalNotice("Portal is waiting for manual CAPTCHA/OTP completion in visible browser.");
          }
          if (!isFinalStatus(status)) {
            nextActive.push(jobId);
          } else {
            anyCompleted = true;
            const terminalToastKey = `${jobId}:${status}:${String(job.error || "").trim()}`;
            if (!completedJobToastKeysRef.current.has(terminalToastKey)) {
              completedJobToastKeysRef.current.add(terminalToastKey);
              if (status === "completed") {
                showSuccess(buildJobSuccessToast(job));
              } else {
                showError(buildJobFailureToast(job));
              }
            }
          }

          if (job.type === "form26as_export_pdf") {
            if (step) setForm26asStep(step);
            if (status === "failed") setForm26asError(job.error || "Form 26AS export failed");
            if (status === "completed") setForm26asStep("Saved");
          }
          if (job.type === "ais_export") {
            if (step) setAisStep(step);
            if (status === "failed") setAisError(job.error || "AIS/TIS export failed");
            if (status === "completed") setAisStep("Saved");
          }
          if (job.type === "itr_download" || job.type === "itr_bulk_download") {
            const parsedYearResults = parseItrYearResults(job);
            if (parsedYearResults.length > 0) {
              setItrYearResults(parsedYearResults);
            }
            if (status === "completed") {
              setItrMessage("ITR download process completed.");
              setItrError("");
            }
            if (status === "failed") {
              setItrError(job.error || "ITR download failed");
            }
            if (!isFinalStatus(status)) {
              const stepStatus = mapProgressStepToYearStatus(step);
              if (stepStatus && selectedItrYears.length > 0) {
                const targetYear = parsedYearResults[0]?.assessmentYear || selectedItrYears[0];
                setItrYearResults((current) => {
                  if (current.length === 0) {
                    return selectedItrYears.map((year) => ({
                      assessmentYear: year,
                      documentKind: normalizeItrRequestDocumentKind(itrDocumentKind),
                      status: year === targetYear ? stepStatus : "queued",
                    }));
                  }
                  return current.map((row) => {
                    if (!targetYear || row.assessmentYear === targetYear) {
                      return { ...row, status: stepStatus };
                    }
                    return row;
                  });
                });
              }
            }
          }

          if (status === "completed") {
            const downloadedFileIds = collectDownloadedFileIdsFromJob(job);
            for (const fileId of downloadedFileIds) {
              if (!fileId || autoDownloadedFileIdsRef.current.has(fileId)) continue;
              autoDownloadedFileIdsRef.current.add(fileId);
              try {
                const { blob, fileName } = await downloadFile(fileId, entityId, workflowType);
                downloadBlob(fileName, blob);
              } catch {
                autoDownloadedFileIdsRef.current.delete(fileId);
                autoDownloadRetryQueue.add(fileId);
              }
            }
          }
        }
        if (autoDownloadRetryQueue.size > 0) {
          await delay(1200);
          await Promise.all([
            refreshFiles(entityId, workflowType),
            refreshFiledReturns(entityId, workflowType),
          ]);
          for (const fileId of autoDownloadRetryQueue.values()) {
            if (!fileId || autoDownloadedFileIdsRef.current.has(fileId)) continue;
            autoDownloadedFileIdsRef.current.add(fileId);
            try {
              const { blob, fileName } = await downloadFile(fileId, entityId, workflowType);
              downloadBlob(fileName, blob);
            } catch {
              autoDownloadedFileIdsRef.current.delete(fileId);
            }
          }
        }
        setActiveJobIds(nextActive);
        if (anyCompleted) {
          await syncSessionStatus();
        }
      } catch {
        // Keep polling loop resilient.
      }
    }, 4000);
    return () => window.clearInterval(timer);
  }, [
    entityId,
    activeJobIds,
    refreshFiles,
    refreshFiledReturns,
    refreshJobs,
    selectedItrYears,
    itrDocumentKind,
    syncSessionStatus,
    workflowType,
  ]);

  function ensureSessionActiveForActions(): "active" | "busy" | "inactive" {
    const normalized = String(sessionStatus || "").toLowerCase();
    if (normalized === "busy") {
      setGlobalPortalNotice(SESSION_BUSY_MESSAGE);
      return "busy";
    }
    if (isSessionUsable(normalized)) return "active";
    setGlobalPortalNotice(INACTIVE_SESSION_MESSAGE);
    return "inactive";
  }

  function isSessionExpiredErrorSignal(code: string, detail: string) {
    const codeToken = String(code || "").trim().toUpperCase();
    const detailToken = String(detail || "").toLowerCase();
    return codeToken === "SESSION_EXPIRED"
      || detailToken.includes("session expired")
      || detailToken.includes("session has expired")
      || detailToken.includes("sessionexpire");
  }

  async function syncSessionStateFromActionError(code: string, detail: string) {
    const codeToken = String(code || "").trim().toUpperCase();
    const detailToken = String(detail || "").toLowerCase();

    if (isSessionExpiredErrorSignal(codeToken, detailToken)) {
      setGlobalPortalNotice(INACTIVE_SESSION_MESSAGE);
      patchSessionStatus({
        status: "expired",
        hasValidSession: false,
        sessionActive: false,
        sessionId: null,
        sessionStartedAt: null,
        sessionTimeLabel: "--:--",
        baseSessionTimeSeconds: 0,
      });
      await syncSessionStatus();
      return;
    }

    if (codeToken === "SESSION_REQUIRED" || codeToken === "SESSION_INACTIVE" || detailToken.includes("session is inactive")) {
      setGlobalPortalNotice(INACTIVE_SESSION_MESSAGE);
      patchSessionStatus({
        status: "inactive",
        hasValidSession: false,
        sessionActive: false,
        sessionId: null,
        sessionStartedAt: null,
        sessionTimeLabel: "--:--",
        baseSessionTimeSeconds: 0,
      });
      await syncSessionStatus();
      return;
    }

    if (codeToken === "SESSION_BUSY") {
      setGlobalPortalNotice(SESSION_BUSY_MESSAGE);
      await syncSessionStatus();
      return;
    }

    if (codeToken === "WAITING_FOR_USER") {
      setGlobalPortalNotice("Portal is waiting for manual CAPTCHA/OTP completion in visible browser.");
      await syncSessionStatus();
    }
  }

  async function handleOpenEpayTax() {
    if (!entityId) {
      const detail = "Please select company and try again.";
      setEpayError(detail);
      showError(detail);
      return;
    }
    const sessionGate = ensureSessionActiveForActions();
    if (sessionGate !== "active") {
      const detail = sessionGate === "busy" ? SESSION_BUSY_MESSAGE : INACTIVE_SESSION_MESSAGE;
      setEpayError(detail);
      showError(detail);
      return;
    }

    setActionLoading("epay_tax");
    setEpayError("");
    setEpayStep("opening_efile_menu");
    try {
      const data = await openEpayTaxDashboard({
        company_id: entityId,
        workflowType,
      });
      const steps = Array.isArray((data as any)?.steps) ? (data as any).steps : [];
      const lastStep = String(steps[steps.length - 1]?.step || "completed").trim() || "completed";
      const heading = String((data as any)?.content?.heading || "Select Applicable Income Tax Act").trim();
      const options = Array.isArray((data as any)?.content?.options) ? (data as any).content.options : [];
      setEpayHeading(heading || "Select Applicable Income Tax Act");
      setEpayOptions(options);
      const selectedOption = options.find((item: any) => Boolean(item?.selected));
      const defaultActCode = String(selectedOption?.actCode || options[0]?.actCode || "").trim();
      setSelectedEpayActCode(defaultActCode);
      setEpayStep(lastStep);
      showSuccess("E-Pay Tax page is ready. Select applicable act and continue.");
      await syncSessionStatus();
    } catch (error: any) {
      const detail = extractApiError(error, "Failed to open E-Pay Tax page.");
      const code = extractApiCode(error);
      await syncSessionStateFromActionError(code, detail);
      setEpayError(detail);
      showError(detail);
    } finally {
      setActionLoading(null);
    }
  }

  async function handleContinueEpayTax() {
    if (!entityId) {
      const detail = "Please select company and try again.";
      setEpayError(detail);
      showError(detail);
      return;
    }
    const sessionGate = ensureSessionActiveForActions();
    if (sessionGate !== "active") {
      const detail = sessionGate === "busy" ? SESSION_BUSY_MESSAGE : INACTIVE_SESSION_MESSAGE;
      setEpayError(detail);
      showError(detail);
      return;
    }

    const selectedActCode = String(selectedEpayActCode || "").trim();
    if (!selectedActCode) {
      const detail = "Please select applicable Income Tax Act.";
      setEpayError(detail);
      showError(detail);
      return;
    }

    const selectedOption = epayOptions.find((option) => String(option?.actCode || "").trim() === selectedActCode) || null;
    setActionLoading("epay_tax");
    setEpayError("");
    setEpayStep("selecting_income_tax_act");
    try {
      const data = await continueEpayTaxSelection({
        company_id: entityId,
        workflowType,
        selectedActCode,
        selectedInputId: String(selectedOption?.inputId || "").trim() || undefined,
        selectedTitle: String(selectedOption?.title || "").trim() || undefined,
      });
      const steps = Array.isArray((data as any)?.steps) ? (data as any).steps : [];
      const lastStep = String(steps[steps.length - 1]?.step || "completed").trim() || "completed";
      const rowsPersisted = Number((data as any)?.tableSync?.rowsPersisted || 0);
      setEpayStep(lastStep);
      setEpayRowsRefreshToken((current) => current + 1);
      showSuccess(rowsPersisted > 0
        ? `Portal act selection synced and ${rowsPersisted} row(s) stored.`
        : "Portal act selection synced and Continue clicked.");
      await syncSessionStatus();
    } catch (error: any) {
      const detail = extractApiError(error, "Failed to continue e-Pay Tax flow.");
      const code = extractApiCode(error);
      await syncSessionStateFromActionError(code, detail);
      setEpayError(detail);
      showError(detail);
    } finally {
      setActionLoading(null);
    }
  }

  function handleTabChange(tab: IncomeTaxTabKey) {
    setActiveTab(tab);
    if (tab !== "epay_tax") {
      setEpayError("");
      setEpayStep("");
    }
  }

  async function handleRunItr() {
    if (!entityId) {
      const detail = "Please select company and try again.";
      setItrError(detail);
      showError(detail);
      return;
    }
    const sessionGate = ensureSessionActiveForActions();
    if (sessionGate !== "active") {
      const detail = sessionGate === "busy" ? SESSION_BUSY_MESSAGE : INACTIVE_SESSION_MESSAGE;
      setItrError(detail);
      showError(detail);
      return;
    }
    if (selectedItrYears.length === 0) {
      const detail = "Please select at least one assessment year.";
      setItrError(detail);
      showError(detail);
      return;
    }

    setActionLoading("itr");
    setItrError("");
    setItrMessage("");
    const normalizedDocumentKind = normalizeItrRequestDocumentKind(itrDocumentKind);
    setItrYearResults(selectedItrYears.map((year) => ({
      assessmentYear: year,
      documentKind: normalizedDocumentKind,
      status: "queued",
      message: "Queued",
    })));
    try {
      const data = await startItrBulkDownload({
        company_id: entityId,
        workflowType,
        assessmentYears: selectedItrYears,
        documentKind: normalizedDocumentKind,
      });
      const jobId = String(data?.jobId || "");
      if (jobId) setActiveJobIds((current) => Array.from(new Set([...current, jobId])));
      const startMessage = `ITR fetch started${jobId ? ` (${jobId})` : ""}.`;
      setItrMessage(startMessage);
      showSuccess(startMessage);
      await Promise.all([
        refreshJobs(entityId, workflowType),
        refreshFiles(entityId, workflowType),
        refreshFiledReturns(entityId, workflowType),
      ]);
      await syncSessionStatus();
    } catch (error: any) {
      const detail = extractApiError(error, "Failed to start ITR automation.");
      const code = extractApiCode(error);
      await syncSessionStateFromActionError(code, detail);
      setItrError(detail);
      showError(detail);
      setItrYearResults((current) => current.map((row) => ({ ...row, status: "failed", message: detail })));
    } finally {
      setActionLoading(null);
    }
  }

  async function handleRun26As() {
    if (!entityId) {
      const detail = "Please select company and try again.";
      setForm26asError(detail);
      showError(detail);
      return;
    }
    const sessionGate = ensureSessionActiveForActions();
    if (sessionGate !== "active") {
      const detail = sessionGate === "busy" ? SESSION_BUSY_MESSAGE : INACTIVE_SESSION_MESSAGE;
      setForm26asError(detail);
      showError(detail);
      return;
    }
    if (!form26asYear) {
      const detail = "Please select assessment year.";
      setForm26asError(detail);
      showError(detail);
      return;
    }
    if (!form26asViewTypeOptions.some((option) => option.value === form26asViewAs)) {
      const detail = "Please select a valid View As option.";
      setForm26asError(detail);
      showError(detail);
      return;
    }

    const selectedYearOption = form26asAssessmentYearOptions.find((option) => option.value === form26asYear) || null;
    if (!selectedYearOption) {
      const detail = "Selected assessment year is not available. Please refresh Form 26AS options.";
      setForm26asError(detail);
      showError(detail);
      return;
    }

    setActionLoading("form26as");
    setForm26asError("");
    setForm26asStep("Downloading");
    try {
      await download26As({
        company_id: entityId,
        workflowType,
        assessmentYearValue: selectedYearOption.value,
        assessmentYearLabel: selectedYearOption.label,
        viewType: form26asViewAs,
      });
      setForm26asStep("Saved");
      showSuccess("Form 26AS downloaded and saved successfully.");
      await Promise.all([
        refreshFiles(entityId, workflowType),
        refreshFiledReturns(entityId, workflowType),
      ]);
      await syncSessionStatus();
    } catch (error: any) {
      const detail = extractApiError(error, "Failed to download Form 26AS.");
      const code = extractApiCode(error);
      if (code === FORM26AS_LARGE_ON_DEMAND_CODE) {
        const modalData = (error as any)?.response?.data?.data?.modal || {};
        const message = String(modalData?.message || FORM26AS_LARGE_ON_DEMAND_MESSAGE);
        setForm26asLargeModal({
          title: String(modalData?.title || "Large Form 26AS Request"),
          message,
          buttonText: String(modalData?.buttonText || "OK"),
        });
        setForm26asError("");
        setForm26asStep("");
        await syncSessionStatus();
        return;
      }
      await syncSessionStateFromActionError(code, detail);
      setForm26asError(detail);
      showError(detail);
      setForm26asStep("");
    } finally {
      setActionLoading(null);
    }
  }

  async function handleRunAis() {
    if (!entityId) {
      const detail = "Please select company and try again.";
      setAisError(detail);
      showError(detail);
      return;
    }
    const sessionGate = ensureSessionActiveForActions();
    if (sessionGate !== "active") {
      const detail = sessionGate === "busy" ? SESSION_BUSY_MESSAGE : INACTIVE_SESSION_MESSAGE;
      setAisError(detail);
      showError(detail);
      return;
    }
    if (!aisFinancialYear) {
      const detail = "Please select financial year.";
      setAisError(detail);
      showError(detail);
      return;
    }

    setActionLoading("ais");
    setAisError("");
    setAisStep("Queued");
    try {
      const data = await startAisExport({
        company_id: entityId,
        workflowType,
        financialYear: aisFinancialYear,
        documentType: aisDocumentType,
      });
      const jobId = String(data?.jobId || "");
      if (jobId) setActiveJobIds((current) => Array.from(new Set([...current, jobId])));
      showSuccess(`AIS / TIS export started${jobId ? ` (${jobId})` : ""}.`);
      await refreshJobs(entityId, workflowType);
      await syncSessionStatus();
    } catch (error: any) {
      const detail = extractApiError(error, "Failed to start AIS/TIS export.");
      const code = extractApiCode(error);
      await syncSessionStateFromActionError(code, detail);
      setAisError(detail);
      showError(detail);
    } finally {
      setActionLoading(null);
    }
  }

  async function handleViewFile(fileId: string) {
    if (!entityId || !fileId) return;
    const targetFile = files.find((item) => String(item.fileId || item.id || "") === String(fileId));
    if (isForm26AsFileRecord(targetFile) && isZipLikeFileRecord(targetFile)) {
      showError("This ZIP file cannot be opened in your browser; please download it to access the contents.");
      return;
    }
    setViewingFileId(fileId);
    let previewWindow: Window | null = null;
    let objectUrl = "";
    try {
      previewWindow = window.open("about:blank", "_blank");
      if (!previewWindow) {
        throw new Error("Popup blocked by browser. Please allow popups for this site.");
      }
      previewWindow.document.title = "Loading document...";
      previewWindow.document.body.innerHTML = "<p style=\"font-family:'Segoe UI',Tahoma,sans-serif;padding:14px;color:#334155;\">Loading document...</p>";
      const { blob, mimeType, fileName } = await viewFile(fileId, entityId, workflowType);
      objectUrl = URL.createObjectURL(blob);
      const html = buildBlobViewerHtml(objectUrl, mimeType, fileName);
      previewWindow.document.open();
      previewWindow.document.write(html);
      previewWindow.document.close();
      showSuccess("Document opened in browser.");
    } catch (error: any) {
      if (previewWindow && !previewWindow.closed) {
        previewWindow.close();
      }
      const detail = extractApiError(error, "Unable to view this file.");
      showError(detail);
    } finally {
      if (objectUrl) {
        window.setTimeout(() => URL.revokeObjectURL(objectUrl), 120_000);
      }
      setViewingFileId((current) => (current === fileId ? "" : current));
    }
  }

  async function handleDownloadFile(fileId: string) {
    if (!fileId) return;
    setDownloadConfirmFileId(fileId);
  }

  async function confirmDownloadFile() {
    if (!entityId || !downloadConfirmFileId) {
      setDownloadConfirmFileId("");
      return;
    }
    const targetFileId = downloadConfirmFileId;
    setDownloadingFileId(targetFileId);
    try {
      const { blob, fileName } = await downloadFile(targetFileId, entityId, workflowType);
      downloadBlob(fileName, blob);
      setDownloadConfirmFileId("");
      showSuccess("File downloaded successfully.");
      await Promise.all([
        refreshFiles(entityId, workflowType),
        refreshFiledReturns(entityId, workflowType),
      ]);
    } catch (error: any) {
      const detail = extractApiError(error, "Unable to download this file.");
      showError(detail);
    } finally {
      setDownloadingFileId((current) => (current === targetFileId ? "" : current));
    }
  }

  async function confirmDeleteFile() {
    if (!entityId || !deleteFileId) {
      setDeleteFileId("");
      return;
    }
    const targetFileId = deleteFileId;
    setDeletingFileId(targetFileId);
    try {
      await deleteFile(targetFileId, entityId, workflowType);
      setDeleteFileId("");
      showSuccess("File deleted successfully.");
      await Promise.all([
        refreshFiles(entityId, workflowType),
        refreshFiledReturns(entityId, workflowType),
      ]);
    } catch (error: any) {
      const detail = extractApiError(error, "Unable to delete this file.");
      showError(detail);
    } finally {
      setDeletingFileId((current) => (current === targetFileId ? "" : current));
    }
  }

  const form26asFiles = files.filter((file) => isForm26AsFileRecord(file));

  return (
    <section className="space-y-4">
      <TracesToast toast={toast} onClose={dismissToast} />
      <IncomeTaxTabs activeTab={activeTab} onChange={handleTabChange} />

      {globalPortalNotice && globalPortalNotice !== INACTIVE_SESSION_MESSAGE ? (
        <div className="rounded-xl border border-amber-200 bg-amber-50 px-4 py-3 text-sm text-amber-800">
          {globalPortalNotice}
        </div>
      ) : null}

      {activeTab === "itr" ? (
        <ItrDownloadsPanel
          years={years}
          selectedYears={selectedItrYears}
          documentKind={itrDocumentKind}
          loadingYears={yearsLoading}
          loading={actionLoading === "itr"}
          sessionStatus={sessionStatus}
          sessionTime={portalSessionTime}
          message={itrMessage}
          error={itrError}
          yearResults={itrYearResults}
          onSelectedYearsChange={setSelectedItrYears}
          onDocumentKindChange={setItrDocumentKind}
          onRun={() => void handleRunItr()}
        />
      ) : null}

      {activeTab === "epay_tax" ? (
        <EpayTaxPanel
          entityId={entityId}
          workflowType={workflowType}
          loading={actionLoading === "epay_tax"}
          sessionStatus={sessionStatus}
          sessionTime={portalSessionTime}
          step={epayStep}
          error={epayError}
          heading={epayHeading}
          options={epayOptions}
          selectedActCode={selectedEpayActCode}
          refreshToken={epayRowsRefreshToken}
          onSelectedActCodeChange={setSelectedEpayActCode}
          onContinue={() => void handleContinueEpayTax()}
          onNotifySuccess={showSuccess}
          onNotifyError={showError}
        />
      ) : null}

      {activeTab === "form26as" ? (
        <Form26ASPanel
          assessmentYearOptions={form26asAssessmentYearOptions}
          viewTypeOptions={form26asViewTypeOptions}
          assessmentYearValue={form26asYear}
          viewAs={form26asViewAs}
          files={form26asFiles}
          loading={actionLoading === "form26as"}
          preparing={false}
          sessionStatus={sessionStatus}
          sessionTime={portalSessionTime}
          step={form26asStep}
          error={form26asError}
          viewLoadingFileId={viewingFileId}
          downloadLoadingFileId={downloadingFileId}
          deleteLoadingFileId={deletingFileId}
          onAssessmentYearChange={setForm26asYear}
          onViewAsChange={(value) => setForm26asViewAs(value)}
          onDownload={() => void handleRun26As()}
          onView={(fileId) => void handleViewFile(fileId)}
          onFileDownload={(fileId) => void handleDownloadFile(fileId)}
          onDelete={(fileId) => setDeleteFileId(fileId)}
        />
      ) : null}

      {activeTab === "ais" ? (
        <AisTisPanel
          financialYear={aisFinancialYear}
          documentType={aisDocumentType}
          loading={actionLoading === "ais"}
          sessionStatus={sessionStatus}
          sessionTime={portalSessionTime}
          step={aisStep}
          error={aisError}
          onFinancialYearChange={setAisFinancialYear}
          onDocumentTypeChange={setAisDocumentType}
          onExport={() => void handleRunAis()}
        />
      ) : null}

      {activeTab === "filed_forms" ? (
        <FiledFormsPanel
          entityId={entityId}
          workflowType={workflowType}
          selectedApplicableAct={filedFormsApplicableAct}
          sessionStatus={sessionStatus}
          sessionTime={portalSessionTime}
          onApplicableActChange={setFiledFormsApplicableAct}
          onNotifySuccess={showSuccess}
          onNotifyError={showError}
        />
      ) : null}

      {activeTab === "itr" ? (
        <InactiveOfflineFilesTable
          groupedRows={filedReturnGroups}
          allRows={filedReturnRows}
          loading={filedReturnsLoading}
          sessionStatus={sessionStatus}
          viewLoadingFileId={viewingFileId}
          downloadLoadingFileId={downloadingFileId}
          deleteLoadingFileId={deletingFileId}
          onView={(fileId) => void handleViewFile(fileId)}
          onDownload={(fileId) => void handleDownloadFile(fileId)}
          onDelete={(fileId) => setDeleteFileId(fileId)}
        />
      ) : null}

      {activeTab === "files" ? (
        <SavedFilesPanel
          files={files}
          loading={filesLoading}
          sessionStatus={sessionStatus}
          sessionTime={portalSessionTime}
          viewLoadingFileId={viewingFileId}
          downloadLoadingFileId={downloadingFileId}
          deleteLoadingFileId={deletingFileId}
          onView={(fileId) => void handleViewFile(fileId)}
          onDownload={(fileId) => void handleDownloadFile(fileId)}
          onDelete={(fileId) => setDeleteFileId(fileId)}
        />
      ) : null}

      {activeTab === "jobs" ? (
        <AutomationJobsPanel
          jobs={jobs}
          loading={jobsLoading}
          sessionStatus={sessionStatus}
          sessionTime={portalSessionTime}
          onOpenFile={(fileId) => void handleDownloadFile(fileId)}
        />
      ) : null}

      {form26asLargeModal ? (
        <div className="fixed inset-0 z-50 bg-slate-900/45 flex items-center justify-center p-4">
          <div className="w-full max-w-md rounded-2xl bg-white border border-slate-200 shadow-xl p-5">
            <h3 className="text-base font-semibold text-slate-900">{form26asLargeModal.title}</h3>
            <p className="mt-2 text-sm text-slate-700">{form26asLargeModal.message}</p>
            <div className="mt-5 flex justify-end">
              <button
                type="button"
                onClick={() => setForm26asLargeModal(null)}
                className="h-10 px-4 rounded-lg bg-blue-600 text-white hover:bg-blue-700"
              >
                {form26asLargeModal.buttonText || "OK"}
              </button>
            </div>
          </div>
        </div>
      ) : null}

      <IncomeTaxConfirmDialog
        open={Boolean(downloadConfirmFileId)}
        title="Download File"
        description="Do you want to download this file to local storage?"
        confirmLabel="Download"
        intent="primary"
        loading={Boolean(downloadConfirmFileId && downloadingFileId && downloadConfirmFileId === downloadingFileId)}
        onCancel={() => setDownloadConfirmFileId("")}
        onConfirm={() => void confirmDownloadFile()}
      />

      <IncomeTaxConfirmDialog
        open={Boolean(deleteFileId)}
        title="Delete File"
        description="Are you sure you want to delete this saved file?"
        confirmLabel="Delete"
        intent="danger"
        loading={Boolean(deleteFileId && deletingFileId && deleteFileId === deletingFileId)}
        onCancel={() => setDeleteFileId("")}
        onConfirm={() => void confirmDeleteFile()}
      />
    </section>
  );
}
