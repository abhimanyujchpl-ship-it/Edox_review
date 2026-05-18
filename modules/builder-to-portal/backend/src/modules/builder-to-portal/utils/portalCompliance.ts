type PortalShape = {
  name: string;
  code: string;
  base_url: string;
  login_url: string | null;
  captcha_required: boolean;
  otp_required: boolean;
};

type SessionSnapshot = {
  url: string;
  title: string;
  bodyText: string;
};

export type SessionIssue = {
  code: "permission_denied" | "session_expired" | "login_required";
  message: string;
};

const GOVT_HOST_PATTERNS = [
  /\.gov(\.|$)/i,
  /\.nic\.in(\.|$)/i,
  /incometax\.gov\.in/i,
  /tdscpc\.gov\.in/i,
  /gst\.gov\.in/i,
];

const GOVT_KEYWORDS = [
  "government",
  "govt",
  "income tax",
  "traces",
  "gst",
  "ministry",
  "department",
];

const OTP_MARKERS = [
  "one time password",
  "otp",
  "verification code",
  "enter code",
  "authenticator",
];

const CAPTCHA_MARKERS = [
  "captcha",
  "i'm not a robot",
  "i am not a robot",
  "enter the characters",
];

const SESSION_EXPIRED_MARKERS = [
  "session expired",
  "page expiry",
  "page expired",
  "login again",
  "timed out",
  "timeout",
];

const PERMISSION_DENIED_MARKERS = [
  "permission denied",
  "access denied",
  "forbidden",
  "unauthorized access",
];

const LOGIN_MARKERS = [
  "/login",
  "/signin",
  "#/login",
  "sign in",
  "log in",
  "login",
];

function safeUrlHost(rawUrl: string): string {
  try {
    return new URL(rawUrl).hostname.toLowerCase();
  } catch {
    return "";
  }
}

function normalizeText(value: string | null | undefined): string {
  return String(value || "").toLowerCase();
}

function containsAny(haystack: string, needles: string[]): boolean {
  return needles.some((needle) => haystack.includes(needle));
}

export function isGovernmentPortal(portal: PortalShape): boolean {
  const urlCandidates = [portal.base_url, portal.login_url || ""];
  const hasGovDomain = urlCandidates.some((candidate) => {
    const host = safeUrlHost(candidate);
    if (!host) return false;
    return GOVT_HOST_PATTERNS.some((pattern) => pattern.test(host));
  });
  if (hasGovDomain) return true;

  const combined = normalizeText(`${portal.name} ${portal.code} ${portal.base_url} ${portal.login_url || ""}`);
  return containsAny(combined, GOVT_KEYWORDS);
}

export function detectManualChallenge(snapshot: SessionSnapshot): {
  code: "captcha_required" | "otp_required";
  message: string;
} | null {
  const combined = normalizeText(`${snapshot.url} ${snapshot.title} ${snapshot.bodyText}`);
  if (containsAny(combined, CAPTCHA_MARKERS)) {
    return {
      code: "captcha_required",
      message: "Captcha challenge detected. Complete captcha manually and continue automation.",
    };
  }
  if (containsAny(combined, OTP_MARKERS)) {
    return {
      code: "otp_required",
      message: "OTP/verification challenge detected. Complete it manually and continue automation.",
    };
  }
  return null;
}

export function detectSessionIssue(snapshot: SessionSnapshot): SessionIssue | null {
  const combined = normalizeText(`${snapshot.url} ${snapshot.title} ${snapshot.bodyText}`);

  if (containsAny(combined, PERMISSION_DENIED_MARKERS)) {
    return {
      code: "permission_denied",
      message: "Portal access denied by remote security checks.",
    };
  }
  if (containsAny(combined, SESSION_EXPIRED_MARKERS)) {
    return {
      code: "session_expired",
      message: "Portal session appears expired. Login again and resume.",
    };
  }

  const loginByUrl = LOGIN_MARKERS.some((token) => normalizeText(snapshot.url).includes(token));
  const loginByText = containsAny(combined, ["login", "sign in", "user id", "username", "password"]);
  if (loginByUrl && loginByText) {
    return {
      code: "login_required",
      message: "Portal returned to login page. Re-authentication is required.",
    };
  }
  return null;
}

export function shouldDefaultToVisibleBrowser(portal: PortalShape): boolean {
  return isGovernmentPortal(portal);
}

export function requiresManualInterventionByDefault(portal: PortalShape): boolean {
  return isGovernmentPortal(portal) || portal.captcha_required || portal.otp_required;
}
