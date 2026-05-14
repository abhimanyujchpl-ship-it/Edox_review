import { test } from "node:test";
import assert from "node:assert/strict";

import {
  detectManualChallenge,
  detectSessionIssue,
  isGovernmentPortal,
} from "../modules/builder-to-portal/utils/portalCompliance.js";

test("government portal detection matches incometax/traces domains", () => {
  const result = isGovernmentPortal({
    name: "TRACES Portal",
    code: "traces",
    base_url: "https://www.tdscpc.gov.in",
    login_url: "https://eportal.incometax.gov.in/iec/foservices/#/login",
    captcha_required: true,
    otp_required: true,
  });
  assert.equal(result, true);
});

test("session issue detection flags permission denied page", () => {
  const issue = detectSessionIssue({
    url: "https://eportal.incometax.gov.in/iec/foservices/#/login",
    title: "e-Filing Home",
    bodyText: "Permission Denied!!",
  });
  assert.equal(issue?.code, "permission_denied");
});

test("manual challenge detection detects captcha and otp markers", () => {
  const captcha = detectManualChallenge({
    url: "https://example.gov.in/login",
    title: "Login",
    bodyText: "Please solve captcha before login",
  });
  assert.equal(captcha?.code, "captcha_required");

  const otp = detectManualChallenge({
    url: "https://example.gov.in/verify",
    title: "Verify OTP",
    bodyText: "Enter one time password sent to mobile",
  });
  assert.equal(otp?.code, "otp_required");
});
