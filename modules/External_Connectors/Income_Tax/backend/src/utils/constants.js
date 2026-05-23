import path from "path";
import { fileURLToPath } from "url";

const CURRENT_FILE = fileURLToPath(import.meta.url);
const CURRENT_DIR = path.dirname(CURRENT_FILE);
const SRC_ROOT = path.resolve(CURRENT_DIR, "..");
const MODULE_ROOT = path.resolve(SRC_ROOT, "..");
const REPO_ROOT = path.resolve(MODULE_ROOT, "..", "..", "..", "..");

export const INCOME_TAX_MODULE_NAME = "income-tax";
export const INCOME_TAX_API_BASE_PATH = "/api/external-connectors/income-tax";

export const PORTAL_HOME_URL = "https://www.incometax.gov.in/iec/foportal/";
export const PORTAL_DIRECT_LOGIN_URL = "https://eportal.incometax.gov.in/iec/foservices/#/login";
export const PORTAL_FILED_RETURNS_URL = "https://eportal.incometax.gov.in/iec/foservices/#/dashboard/itrStatus";
export const PORTAL_EPAY_TAX_DASHBOARD_URL = "https://eportal.incometax.gov.in/iec/foservices/#/dashboard/e-pay-tax/e-pay-tax-dashboard";
export const PORTAL_VIEW_26AS_DIRECT_URLS = [
  "https://eportal.incometax.gov.in/iec/foservices/#/dashboard/e-file/income-tax-returns/view-form-26as",
  "https://eportal.incometax.gov.in/iec/foservices/#/dashboard/e-file/view-form-26as",
  "https://eportal.incometax.gov.in/iec/foservices/#/dashboard/viewForm26AS",
  "https://eportal.incometax.gov.in/iec/foservices/#/dashboard/form26as",
];
export const TRACES_26AS_WINDOW_URL = "https://traces61services.tdscpc.gov.in/serv/tapn/view26ASThrdPrty.xhtml";
export const AIS_HOME_URL = "https://ais.insight.gov.in/complianceportal/ais/home";
export const AIS_DETAILS_URL = "https://ais.insight.gov.in/complianceportal/ais/details/ais-form-26-as";

export const PORTAL_LOGIN_TIMEOUT_MS = 8 * 60 * 1000;
export const PORTAL_NAVIGATION_TIMEOUT_MS = 45 * 1000;
export const PORTAL_OPEN_TIMEOUT_MS = 90 * 1000;
export const PORTAL_USER_CHALLENGE_TIMEOUT_MS = PORTAL_LOGIN_TIMEOUT_MS;
export const PORTAL_CHALLENGE_POLL_MS = 1500;

export const ASSESSMENT_YEAR_CONFIG = {
  latestStartYear: 2025,
  oldestStartYear: 2009,
};

export const DOCUMENT_KINDS = {
  ITR_RECEIPT: "receipt",
  ITR_FORM: "receipt-form",
  ITR_JSON: "json",
  ITR_XML: "xml",
  ITR_INTIMATION: "intimation",
  AIS: "AIS",
  TIS: "TIS",
};

export const ITR_DOCUMENT_KINDS = new Set([
  DOCUMENT_KINDS.ITR_RECEIPT,
  DOCUMENT_KINDS.ITR_FORM,
  DOCUMENT_KINDS.ITR_JSON,
  DOCUMENT_KINDS.ITR_XML,
  DOCUMENT_KINDS.ITR_INTIMATION,
]);

export const FORM26AS_VIEW_TYPES = new Set(["HTML", "TEXT", "PDF"]);
export const AIS_TIS_TYPES = new Set([DOCUMENT_KINDS.AIS, DOCUMENT_KINDS.TIS]);

export const JOB_STATUS = {
  QUEUED: "queued",
  RUNNING: "running",
  WAITING_FOR_USER: "waiting_for_user",
  COMPLETED: "completed",
  FAILED: "failed",
  CANCELLED: "cancelled",
};

export const JOB_STATUS_SET = new Set(Object.values(JOB_STATUS));
export const JOB_TTL_MS = 2 * 60 * 60 * 1000;

export const PORTAL_BROWSER_CONFIG = {
  channel: "msedge",
  headless: false,
  acceptDownloads: true,
  ignoreHTTPSErrors: true,
  args: ["--disable-blink-features=AutomationControlled", "--start-maximized"],
  viewport: { width: 1440, height: 1000 },
};

export const PATHS = {
  repoRoot: REPO_ROOT,
  moduleRoot: MODULE_ROOT,
  srcRoot: SRC_ROOT,
  dataRoot: path.resolve(MODULE_ROOT, "data"),
  downloadsRoot: path.resolve(MODULE_ROOT, "data", "downloads"),
  metadataRoot: path.resolve(MODULE_ROOT, "data", "metadata"),
  diagnosticsRoot: path.resolve(MODULE_ROOT, "data", "diagnostics"),
  tmpRoot: path.resolve(MODULE_ROOT, "data", "tmp"),
  profilesRoot: path.resolve(MODULE_ROOT, "data", "tmp", "profiles"),
  filesMetadataJson: path.resolve(MODULE_ROOT, "data", "metadata", "files.json"),
  loginCliPath: path.resolve(SRC_ROOT, "cli", "loginTest.cli.js"),
  itrCliPath: path.resolve(SRC_ROOT, "cli", "itrDownload.cli.js"),
  form26AsCliPath: path.resolve(SRC_ROOT, "cli", "form26asExport.cli.js"),
  aisCliPath: path.resolve(SRC_ROOT, "cli", "aisExport.cli.js"),
};

export const PORTAL_DASHBOARD_SIGNALS = [
  "dashboard",
  "worklist",
  "view filed returns",
  "logout",
  "profile",
  "sign out",
];

export const SENSITIVE_KEYS = new Set([
  "password",
  "portalpassword",
  "portal_password",
  "pass",
  "secret",
  "token",
  "authorization",
  "otp",
  "captcha",
]);

export const EMPTY_ARRAY = Object.freeze([]);
