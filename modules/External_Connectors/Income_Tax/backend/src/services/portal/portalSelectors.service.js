import { PORTAL_DASHBOARD_SIGNALS } from "../../utils/constants.js";

export const PORTAL_USER_ID_SELECTORS = [
  "#panAdhaarUserId",
  'input[id*="panAdhaarUserId" i]',
  'input[name="panAdhaarUserId"]',
  'input[name*="userId" i]',
  'input[formcontrolname*="user" i]',
  'input[placeholder="PAN/ Aadhaar/ Other User ID"]',
  'input[placeholder*="Other User ID" i]',
  'input[placeholder*="User ID" i]',
  'input[placeholder*="PAN" i]',
  'input[placeholder*="Aadhaar" i]',
  'input[aria-label*="User ID" i]',
  'input[aria-label*="PAN" i]',
];

export const PORTAL_PASSWORD_SELECTORS = [
  "#loginPasswordField",
  'input[name="loginPasswordField"]',
  'input[name="password"]',
  'input[type="password"]',
  'input[placeholder*="Password"]',
  'input[aria-label*="Password"]',
];

export const PORTAL_CAPTCHA_REFRESH_SELECTORS = [
  'flt-semantics[aria-description*="refresh the captcha" i]',
  'flt-semantics[aria-label*="refresh" i]',
  'flt-semantics[aria-description*="captcha" i]',
  'flt-semantics:has-text("Reset captcha Icon Button")',
  '[aria-description*="refresh the captcha" i]',
  '[aria-description*="captcha" i]',
  '[aria-label*="refresh captcha" i]',
  'button:has-text("Refresh CAPTCHA")',
  '[role="button"]:has-text("Refresh CAPTCHA")',
];

export const PORTAL_LOGIN_SURFACE_SELECTORS = [
  ...PORTAL_USER_ID_SELECTORS,
  ...PORTAL_PASSWORD_SELECTORS,
  'a:has-text("Login")',
  'button:has-text("Login")',
  '[role="button"]:has-text("Login")',
];

export const PORTAL_DASHBOARD_CONTROL_SELECTORS = [
  'a:has-text("Logout")',
  'button:has-text("Logout")',
  'a:has-text("Profile")',
  'button:has-text("Profile")',
  'a:has-text("View Filed Returns")',
  'button:has-text("View Filed Returns")',
  '[aria-label*="logout" i]',
  '[aria-label*="profile" i]',
  '[role="tab"]:has-text("Dashboard")',
];

export const PORTAL_AUTH_ERROR_SELECTORS = [
  '[role="alert"]',
  '[aria-live="assertive"]',
  '[aria-live="polite"]',
  'div.d-flex.flex-row:has-text("Invalid Password")',
  'span:has-text("Invalid Password, Please retry.")',
  'span:has-text("Invalid Password")',
  'div.d-flex.flex-row:has-text("Invalid User ID")',
  'span:has-text("Invalid User ID, Please Retry.")',
  'span:has-text("Invalid User ID")',
  ".alert",
  ".alert-danger",
  ".error",
  ".error-msg",
  ".mat-error",
  ".invalid-feedback",
];

export function getPortalUserIdSelectors() {
  return [...PORTAL_USER_ID_SELECTORS];
}

export function getPortalPasswordSelectors() {
  return [...PORTAL_PASSWORD_SELECTORS];
}

export function getPortalCaptchaRefreshSelectors() {
  return [...PORTAL_CAPTCHA_REFRESH_SELECTORS];
}

export function getPortalLoginSurfaceSelectors() {
  return [...PORTAL_LOGIN_SURFACE_SELECTORS];
}

export function getPortalDashboardSignals() {
  return [...PORTAL_DASHBOARD_SIGNALS];
}

export function getPortalDashboardControlSelectors() {
  return [...PORTAL_DASHBOARD_CONTROL_SELECTORS];
}

export function getPortalAuthErrorSelectors() {
  return [...PORTAL_AUTH_ERROR_SELECTORS];
}

export function getPortalSelectors() {
  return {
    loginUserId: getPortalUserIdSelectors(),
    loginPassword: getPortalPasswordSelectors(),
    loginSubmit: ['button[type="submit"]', 'input[type="submit"]'],
    captcha: ['input[name*="captcha" i]', 'img[src*="captcha" i]'],
    otp: ['input[name*="otp" i]', 'input[id*="otp" i]'],
    filedReturns: ['a:has-text("View Filed Returns")', 'button:has-text("View Filed Returns")'],
    form26as: ['a:has-text("Form 26AS")', 'button:has-text("Form 26AS")'],
    ais: ['a:has-text("AIS")', 'button:has-text("AIS")'],
  };
}
