import { useEffect, useState } from "react";
import { Loader2, RefreshCw } from "lucide-react";
import {
  refreshTracesCaptcha,
  resendTaxpayerLoginOtp,
  sendTaxpayerLoginOtp,
  submitTaxpayerLoginOtp,
  submitTracesLogin,
  triggerTracesLogin,
  type TaxpayerOtpMode,
  type TracesSessionType,
} from "../../services/tracesApi";
import { useTracesSessionStatus } from "../../components/traces/useTracesSessionStatus";
import { useSelectedCompanyId } from "../../components/traces/useSelectedCompanyId";
import { useTracesToast } from "../../components/traces/useTracesToast";
import { useTracesModuleContext } from "../../components/traces/TracesModuleContext";

type LoginState = {
  identifier: string;
  password: string;
  captchaValue: string;
  captchaImage: string;
  loading: boolean;
  loginLoading: boolean;
  captchaLoading: boolean;
  message: string;
  error: string;
};

type ProfileVerificationPrompt = {
  kind: TracesSessionType;
  title: string;
  message: string;
  variant?: "warning" | "error";
};

type TaxpayerOtpState = {
  open: boolean;
  step: "mode" | "otp";
  mode: TaxpayerOtpMode | null;
  otp: string;
  loading: boolean;
  resendLoading: boolean;
  resendCooldownSeconds: number;
  error: string;
  message: string;
};

type LoginCardConfig = {
  kind: TracesSessionType;
  title: string;
  description: string;
  identifierLabel: string;
  identifierPlaceholder: string;
  identifierKey: "tanNumber" | "panNumber";
  validationLabel: string;
};

const loginConfigs: Record<TracesSessionType, LoginCardConfig> = {
  deductor: {
    kind: "deductor",
    title: "Deductor (TAN) Login",
    description: "Open TRACES login, then enter TAN, password, and CAPTCHA here.",
    identifierLabel: "Enter TAN Number",
    identifierPlaceholder: "Enter TAN Number",
    identifierKey: "tanNumber",
    validationLabel: "TAN",
  },
  taxpayer: {
    kind: "taxpayer",
    title: "Tax Payer Login",
    description: "Open TRACES login, then enter PAN, password, and CAPTCHA here.",
    identifierLabel: "Enter PAN Number",
    identifierPlaceholder: "Enter PAN Number",
    identifierKey: "panNumber",
    validationLabel: "PAN",
  },
};

function createLoginState(): LoginState {
  return {
    identifier: "",
    password: "",
    captchaValue: "",
    captchaImage: "",
    loading: false,
    loginLoading: false,
    captchaLoading: false,
    message: "",
    error: "",
  };
}

function createTaxpayerOtpState(): TaxpayerOtpState {
  return {
    open: false,
    step: "mode",
    mode: null,
    otp: "",
    loading: false,
    resendLoading: false,
    resendCooldownSeconds: 0,
    error: "",
    message: "",
  };
}

function statusBadgeClass(active: boolean) {
  return active ? "bg-emerald-100 text-emerald-700" : "bg-red-100 text-red-700";
}

function normalizeProfileVerificationMessage(raw: unknown) {
  const clean = String(raw || "").replace(/\s+/g, " ").trim();
  if (clean) {
    return clean;
  }
  return "Go to original TRACES website and verify & update your profile before continuing.";
}

function normalizeTaxpayerProfileAlertMessage(raw: unknown) {
  const clean = String(raw || "").trim();
  if (clean) {
    return clean;
  }
  return "Alert : Kindly ‘Verify and Update Profile’ information to ensure that you’re able to login to TRACES Portal and to avoid any inconvenience.\n\nGo to TRACES original portal and verify your profile with OTP to continue in future.";
}

function normalizeTaxpayerProfileAlertMessageSafe(raw: unknown) {
  const clean = String(raw || "").trim();
  if (clean) {
    return clean;
  }
  return "Alert : Kindly 'Verify and Update Profile' information to ensure that you're able to login to TRACES Portal and to avoid any inconvenience.\n\nGo to TRACES original portal and verify your profile with OTP to continue in future.";
}

function TracesLoginCard({
  config,
  state,
  isActive,
  onChange,
  onOpen,
  onRefreshCaptcha,
  onSubmit,
}: {
  config: LoginCardConfig;
  state: LoginState;
  isActive: boolean;
  onChange: (patch: Partial<LoginState>) => void;
  onOpen: () => void;
  onRefreshCaptcha: () => void;
  onSubmit: () => void;
}) {
  const idPrefix = `traces-${config.kind}`;

  return (
    <section className="w-full min-w-0 bg-white border border-slate-200 rounded-2xl p-5">
      <div className="flex items-start justify-between gap-3">
        <div>
          <h2 className="text-lg font-semibold text-slate-900">{config.title}</h2>
          <p className="text-sm text-slate-500 mt-1">{config.description}</p>
        </div>
        <span className={`inline-flex items-center rounded-full px-3 py-1 text-xs font-semibold ${statusBadgeClass(isActive)}`}>
          {isActive ? "Active" : "Inactive"}
        </span>
      </div>

      <div className="mt-5 space-y-2">
        <label htmlFor={`${idPrefix}-identifier`} className="text-sm font-medium text-slate-700">
          {config.identifierLabel}
        </label>
        <input
          id={`${idPrefix}-identifier`}
          type="text"
          placeholder={config.identifierPlaceholder}
          value={state.identifier}
          onChange={(event) => onChange({ identifier: event.target.value })}
          className="w-full h-11 rounded-lg border border-slate-300 px-3 text-sm text-slate-800 focus:outline-none focus:ring-2 focus:ring-blue-400/50"
        />
      </div>

      <button
        type="button"
        onClick={onOpen}
        disabled={state.loading}
        className="mt-4 h-10 px-4 rounded-lg border border-blue-500 bg-white text-slate-900 text-sm font-medium hover:-translate-y-0.5 hover:text-white hover:bg-blue-600 transition-all disabled:opacity-60 disabled:cursor-not-allowed inline-flex items-center gap-2"
      >
        {state.loading ? <Loader2 className="w-4 h-4 animate-spin" /> : null}
        {state.loading ? "Opening TRACES Login..." : "Open TRACES Login"}
      </button>

      <div className="mt-5 grid grid-cols-1 md:grid-cols-2 gap-4">
        <label htmlFor={`${idPrefix}-password`} className="space-y-2 text-sm font-medium text-slate-700">
          <span>Password</span>
          <input
            id={`${idPrefix}-password`}
            type="password"
            placeholder="Enter TRACES password"
            value={state.password}
            onChange={(event) => onChange({ password: event.target.value })}
            className="w-full h-11 rounded-lg border border-slate-300 px-3 text-sm text-slate-800 focus:outline-none focus:ring-2 focus:ring-blue-400/50"
          />
        </label>

        <label htmlFor={`${idPrefix}-captcha`} className="space-y-2 text-sm font-medium text-slate-700">
          <span>CAPTCHA</span>
          <input
            id={`${idPrefix}-captcha`}
            type="text"
            placeholder="Enter CAPTCHA"
            value={state.captchaValue}
            onChange={(event) => onChange({ captchaValue: event.target.value })}
            className="w-full h-11 rounded-lg border border-slate-300 px-3 text-sm text-slate-800 focus:outline-none focus:ring-2 focus:ring-blue-400/50"
          />
        </label>
      </div>

      <div className="mt-4 rounded-xl border border-slate-200 bg-slate-50 p-3">
        {state.captchaImage ? (
          <img src={state.captchaImage} alt={`${config.title} CAPTCHA`} className="h-[75px] max-w-full object-contain bg-white border border-slate-200" />
        ) : (
          <div className="h-[75px] flex items-center text-sm text-slate-500">CAPTCHA image will appear here.</div>
        )}
      </div>

      <div className="mt-4 flex flex-wrap items-center gap-3">
        <button
          type="button"
          onClick={onRefreshCaptcha}
          disabled={state.captchaLoading || !state.captchaImage}
          className="h-10 px-4 rounded-lg border border-slate-300 bg-white text-slate-900 text-sm font-medium hover:bg-slate-100 transition disabled:opacity-60 disabled:cursor-not-allowed inline-flex items-center gap-2"
        >
          {state.captchaLoading ? <Loader2 className="w-4 h-4 animate-spin" /> : <RefreshCw className="w-4 h-4" />}
          Refresh CAPTCHA
        </button>
        <button
          type="button"
          onClick={onSubmit}
          disabled={state.loginLoading || !state.captchaImage}
          className="h-10 px-4 rounded-lg bg-blue-600 text-white text-sm font-medium hover:bg-blue-700 transition disabled:opacity-60 disabled:cursor-not-allowed inline-flex items-center gap-2"
        >
          {state.loginLoading ? <Loader2 className="w-4 h-4 animate-spin" /> : null}
          Login
        </button>
      </div>

      {state.message ? <p className="mt-3 text-sm text-emerald-700">{state.message}</p> : null}
      {state.error ? <p className="mt-3 text-sm text-red-600">{state.error}</p> : null}
    </section>
  );
}

function TaxpayerOtpDialog({
  state,
  onChange,
  onCancel,
  onSendOtp,
  onSubmitOtp,
  onResendOtp,
}: {
  state: TaxpayerOtpState;
  onChange: (patch: Partial<TaxpayerOtpState>) => void;
  onCancel: () => void;
  onSendOtp: () => void;
  onSubmitOtp: () => void;
  onResendOtp: () => void;
}) {
  useEffect(() => {
    if (!state.open || state.step !== "otp" || state.resendCooldownSeconds <= 0) {
      return;
    }

    const timer = window.setTimeout(() => {
      onChange({ resendCooldownSeconds: Math.max(state.resendCooldownSeconds - 1, 0) });
    }, 1000);

    return () => window.clearTimeout(timer);
  }, [state.open, state.step, state.resendCooldownSeconds, onChange]);

  if (!state.open) return null;

  const isMobile = state.mode === "mobile";
  const resendCooldownSeconds = Math.max(state.resendCooldownSeconds, 0);
  const isResendDisabled = state.resendLoading || resendCooldownSeconds > 0;
  const otpMessage = isMobile
    ? "Please enter the OTP received on your registered mobile number"
    : "Please enter the OTP received on your Registered Email Address";

  return (
    <>
      <div className="fixed inset-0 z-50 bg-slate-900/45 backdrop-blur-[1px] flex items-center justify-center p-4">
        <div className="w-full max-w-md rounded-2xl bg-white border border-slate-200 shadow-xl">
          {state.step === "mode" ? (
            <>
              <div className="px-5 py-4 border-b border-slate-200">
                <h3 className="text-base font-semibold text-slate-900">Select OTP Mode</h3>
                <p className="mt-1 text-sm text-slate-600">Select mode to receive the OTP for logging in as a Tax Payer.</p>
              </div>
              <div className="px-5 py-4 space-y-3">
                <label className="flex items-center gap-3 rounded-lg border border-slate-200 px-3 py-3 text-sm text-slate-800">
                  <input
                    type="radio"
                    name="taxpayer-otp-mode"
                    checked={state.mode === "mobile"}
                    onChange={() => onChange({ mode: "mobile", error: "", message: "" })}
                  />
                  Registered Mobile Number
                </label>
                <label className="flex items-center gap-3 rounded-lg border border-slate-200 px-3 py-3 text-sm text-slate-800">
                  <input
                    type="radio"
                    name="taxpayer-otp-mode"
                    checked={state.mode === "email"}
                    onChange={() => onChange({ mode: "email", error: "", message: "" })}
                  />
                  Registered Email Address
                </label>
                {state.message ? <p className="text-sm text-emerald-700">{state.message}</p> : null}
              </div>
              <div className="px-5 py-4 border-t border-slate-200 flex justify-end gap-3">
                <button
                  type="button"
                  onClick={onCancel}
                  className="h-10 px-4 rounded-lg border border-slate-300 bg-white text-slate-700 text-sm font-medium hover:bg-slate-50"
                >
                  Cancel
                </button>
                <button
                  type="button"
                  onClick={onSendOtp}
                  disabled={!state.mode || state.loading}
                  className="h-10 px-4 rounded-lg bg-blue-600 text-white text-sm font-medium hover:bg-blue-700 disabled:opacity-60 inline-flex items-center gap-2"
                >
                  {state.loading ? <Loader2 className="w-4 h-4 animate-spin" /> : null}
                  Send OTP
                </button>
              </div>
            </>
          ) : (
            <>
              <div className="px-5 py-4 border-b border-slate-200">
                <h3 className="text-base font-semibold text-slate-900">Enter the 6-digit OTP</h3>
                <p className="mt-1 text-sm text-slate-600">{otpMessage}</p>
              </div>
              <div className="px-5 py-4 space-y-3">
                <label htmlFor="taxpayer-otp-input" className="block space-y-2 text-sm font-medium text-slate-700">
                  <span>Enter OTP</span>
                  <input
                    id="taxpayer-otp-input"
                    type="text"
                    inputMode="numeric"
                    maxLength={6}
                    placeholder="Enter OTP here"
                    value={state.otp}
                    onChange={(event) => onChange({
                      otp: event.target.value.replace(/\D/g, "").slice(0, 6),
                      error: "",
                      message: "",
                    })}
                    className="w-full h-11 rounded-lg border border-slate-300 px-3 text-sm text-slate-800 focus:outline-none focus:ring-2 focus:ring-blue-400/50"
                  />
                </label>
                <p className="text-xs text-slate-500">OTP will expire in 10 minutes</p>
                {state.message ? <p className="text-sm text-emerald-700">{state.message}</p> : null}
              </div>
              <div className="px-5 py-4 border-t border-slate-200 flex flex-wrap justify-end gap-3">
                <button
                  type="button"
                  onClick={onCancel}
                  className="h-10 px-4 rounded-lg border border-slate-300 bg-white text-slate-700 text-sm font-medium hover:bg-slate-50"
                >
                  Cancel
                </button>
                <button
                  type="button"
                  onClick={onResendOtp}
                  disabled={isResendDisabled}
                  className="h-10 px-4 rounded-lg border border-slate-300 bg-white text-slate-700 text-sm font-medium hover:bg-slate-50 disabled:opacity-60 inline-flex items-center gap-2"
                >
                  {state.resendLoading ? <Loader2 className="w-4 h-4 animate-spin" /> : null}
                  {resendCooldownSeconds > 0 ? `Resend OTP (${resendCooldownSeconds}s)` : "Resend OTP"}
                </button>
                <button
                  type="button"
                  onClick={onSubmitOtp}
                  disabled={state.loading || state.otp.length !== 6}
                  className="h-10 px-4 rounded-lg bg-blue-600 text-white text-sm font-medium hover:bg-blue-700 disabled:opacity-60 inline-flex items-center gap-2"
                >
                  {state.loading ? <Loader2 className="w-4 h-4 animate-spin" /> : null}
                  Submit
                </button>
              </div>
            </>
          )}
        </div>
      </div>
    </>
  );
}

export default function TracesDashboardPage() {
  const currentEntityId = useSelectedCompanyId();
  const [deductorLogin, setDeductorLogin] = useState<LoginState>(() => createLoginState());
  const [taxpayerLogin, setTaxpayerLogin] = useState<LoginState>(() => createLoginState());
  const [taxpayerOtp, setTaxpayerOtp] = useState<TaxpayerOtpState>(() => createTaxpayerOtpState());
  const [profilePrompt, setProfilePrompt] = useState<ProfileVerificationPrompt | null>(null);
  const deductorStatus = useTracesSessionStatus(currentEntityId, 30000, "deductor");
  const taxpayerStatus = useTracesSessionStatus(currentEntityId, 30000, "taxpayer");
  const { showSuccess, showError } = useTracesToast();
  const tracesModule = useTracesModuleContext();

  function getLoginState(kind: TracesSessionType) {
    return kind === "taxpayer" ? taxpayerLogin : deductorLogin;
  }

  function updateLoginState(kind: TracesSessionType, patch: Partial<LoginState>) {
    const setter = kind === "taxpayer" ? setTaxpayerLogin : setDeductorLogin;
    setter((current) => ({ ...current, ...patch }));
  }

  function updateTaxpayerOtp(patch: Partial<TaxpayerOtpState>) {
    setTaxpayerOtp((current) => ({ ...current, ...patch }));
  }

  async function refreshStatusFor(kind: TracesSessionType, selectedEntityId?: string) {
    if (kind === "deductor") {
      if (tracesModule) {
        await tracesModule.refreshStatus(selectedEntityId || currentEntityId);
      } else {
        await deductorStatus.refreshStatus();
      }
      return;
    }
    await taxpayerStatus.refreshStatus();
  }

  async function handleTaxpayerCompletedLogin(result: any) {
    updateLoginState("taxpayer", {
      message: "TAX PAYER login successful.",
      password: "",
      captchaValue: "",
    });
    showSuccess("TAX PAYER login successful.");
    if (result?.hasValidSession || String(result?.status || "").toUpperCase() === "ACTIVE") {
      taxpayerStatus.markActive();
    }
    if (result?.welcomeCompleted) {
      showSuccess("TAX PAYER welcome popup completed.");
    }
    if (result?.taxCreditPageOpened) {
      showSuccess("View/Verify Tax Credit page opened successfully.");
    }
    if (result?.profileVerificationAlert) {
      const profileAlertMessage = normalizeTaxpayerProfileAlertMessageSafe(
        result?.frontendAlertMessage || result?.profileVerificationMessage
      );
      setProfilePrompt({
        kind: "taxpayer",
        title: "TRACES Alert",
        message: profileAlertMessage,
        variant: "warning",
      });
    }
    void refreshStatusFor("taxpayer", currentEntityId);
  }

  async function handleOpenTracesLogin(kind: TracesSessionType) {
    const selectedEntityId = currentEntityId;
    if (!selectedEntityId) {
      const validationMessage = "Please select an entity before proceeding.";
      updateLoginState(kind, { error: validationMessage, message: "" });
      showError(validationMessage);
      return;
    }

    updateLoginState(kind, {
      loading: true,
      error: "",
      message: "",
      captchaImage: "",
      captchaValue: "",
    });

    try {
      const result = await (tracesModule?.runOperation(() => triggerTracesLogin({ sessionType: kind })) || triggerTracesLogin({ sessionType: kind }));
      if (!result?.captchaImage) {
        throw new Error("Failed to load CAPTCHA image.");
      }
      updateLoginState(kind, {
        captchaImage: result.captchaImage,
        message: `TRACES ${loginConfigs[kind].title} opened. Enter ${loginConfigs[kind].validationLabel}, password, and CAPTCHA to continue.`,
      });
      showSuccess("TRACES login opened successfully.");
      await refreshStatusFor(kind, selectedEntityId);
    } catch (requestError: any) {
      const apiMessage = requestError?.response?.data?.message || requestError?.response?.data?.detail;
      updateLoginState(kind, { error: apiMessage || requestError?.message || "Failed to open TRACES login." });
      showError("Failed to open TRACES login.");
      await refreshStatusFor(kind, selectedEntityId);
    } finally {
      updateLoginState(kind, { loading: false });
    }
  }

  async function handleRefreshCaptcha(kind: TracesSessionType) {
    updateLoginState(kind, { captchaLoading: true, error: "" });
    try {
      const result = await refreshTracesCaptcha(kind);
      if (!result?.captchaImage) {
        throw new Error("Failed to load CAPTCHA image.");
      }
      updateLoginState(kind, { captchaImage: result.captchaImage, captchaValue: "" });
      showSuccess("CAPTCHA refreshed successfully.");
    } catch (requestError: any) {
      const apiMessage = requestError?.response?.data?.message || requestError?.response?.data?.detail;
      const fallbackMessage = "Unable to refresh CAPTCHA. Please try again.";
      updateLoginState(kind, { error: apiMessage || fallbackMessage });
      showError(fallbackMessage);
    } finally {
      updateLoginState(kind, { captchaLoading: false });
    }
  }

  async function handleSubmitLogin(kind: TracesSessionType) {
    const config = loginConfigs[kind];
    const state = getLoginState(kind);
    const cleanedIdentifier = state.identifier.trim().toUpperCase();
    const cleanedCaptcha = state.captchaValue.trim();
    if (!cleanedIdentifier || !state.password || !cleanedCaptcha) {
      const validationMessage = `${config.validationLabel}, password, and CAPTCHA are required.`;
      updateLoginState(kind, { error: validationMessage });
      showError(validationMessage);
      return;
    }

    setProfilePrompt(null);
    updateLoginState(kind, { loginLoading: true, error: "", message: "" });
    try {
      const loginPayload = {
        sessionType: kind,
        [config.identifierKey]: cleanedIdentifier,
        password: state.password,
        captchaValue: cleanedCaptcha,
      };
      const result = await (tracesModule?.runOperation(() => submitTracesLogin(loginPayload)) || submitTracesLogin(loginPayload));

      if (kind === "taxpayer" && result?.requiresOtpModeSelection) {
        setTaxpayerOtp({
          ...createTaxpayerOtpState(),
          open: true,
          step: "mode",
          message: "",
        });
        updateLoginState("taxpayer", {
          message: "OTP verification is required to complete TAX PAYER login.",
          error: "",
        });
        return;
      }

      if (result?.requiresProfileVerification || result?.dialogType === "TRACES_PROFILE_UPDATE_REQUIRED") {
        const profileMessage = normalizeProfileVerificationMessage(result?.message);
        setProfilePrompt({
          kind,
          title: String(result?.title || "Profile Verification Required"),
          message: profileMessage,
          variant: "error",
        });
        updateLoginState(kind, {
          message: "Profile verification is required before continuing.",
          password: "",
          captchaValue: "",
        });
        showError("Go to original TRACES website and verify & update your profile.");
        await refreshStatusFor(kind, currentEntityId);
        return;
      }

      const successMessage = kind === "taxpayer"
        ? "TAX PAYER login successful."
        : result?.previousSessionHandled
          ? "Previous session continued successfully."
          : "TRACES login successful.";
      updateLoginState(kind, {
        message: successMessage,
        password: "",
        captchaValue: "",
      });
      showSuccess(successMessage);
      const taxpayerMarkedActive = kind === "taxpayer" && (result?.hasValidSession || String(result?.status || "").toUpperCase() === "ACTIVE");
      if (taxpayerMarkedActive) {
        taxpayerStatus.markActive();
      }
      if (kind === "taxpayer" && result?.welcomeCompleted) {
        showSuccess("TAX PAYER welcome popup completed.");
      }
      if (kind === "taxpayer" && result?.taxCreditPageOpened) {
        showSuccess("View/Verify Tax Credit page opened successfully.");
      }
      if (kind === "taxpayer" && result?.profileVerificationAlert) {
        const profileAlertMessage = normalizeTaxpayerProfileAlertMessageSafe(
          result?.frontendAlertMessage || result?.profileVerificationMessage
        );
        setProfilePrompt({
          kind,
          title: "TRACES Alert",
          message: profileAlertMessage,
          variant: "warning",
        });
      }
      if (taxpayerMarkedActive) {
        void refreshStatusFor(kind, currentEntityId);
      } else {
        await refreshStatusFor(kind, currentEntityId);
      }
    } catch (requestError: any) {
      const apiMessage = requestError?.response?.data?.detail || requestError?.response?.data?.message || requestError?.message || "";
      const profileVerificationRequired = /verify\s*(?:&|and)\s*update profile/i.test(String(apiMessage));
      if (profileVerificationRequired) {
        const profileMessage = normalizeProfileVerificationMessage(apiMessage);
        setProfilePrompt({
          kind,
          title: "Profile Verification Required",
          message: profileMessage,
          variant: "error",
        });
        updateLoginState(kind, {
          error: "Profile verification is required before continuing.",
          password: "",
          captchaValue: "",
        });
        showError("Go to original TRACES website and verify & update your profile.");
        await refreshStatusFor(kind, currentEntityId);
        return;
      }
      const apiMessageText = String(apiMessage || "").toLowerCase();
      const isInvalidPasswordError = apiMessageText.includes("invalid password")
        || apiMessageText.includes("entered password is incorrect");
      const isCaptchaError = apiMessageText.includes("captcha")
        || apiMessageText.includes("verification code entered does not match with image data")
        || apiMessageText.includes("entered incorrect captcha");
      const isPreviousSessionError = String(apiMessage).toLowerCase().includes("continue previous traces session");
      const nextMessage = isInvalidPasswordError
        ? "Entered password is Incorrect"
        : isCaptchaError
        ? "Entered Incorrect Captcha"
        : isPreviousSessionError
          ? "Failed to continue previous TRACES session."
          : "TRACES login failed.";
      updateLoginState(kind, {
        error: nextMessage,
        ...(isCaptchaError ? { captchaValue: "" } : {}),
      });
      showError(nextMessage);
      await refreshStatusFor(kind, currentEntityId);
    } finally {
      updateLoginState(kind, { loginLoading: false });
    }
  }

  function handleCancelTaxpayerOtp() {
    setTaxpayerOtp(createTaxpayerOtpState());
    updateLoginState("taxpayer", { loginLoading: false, message: "", error: "" });
  }

  async function handleSendTaxpayerOtp() {
    if (!taxpayerOtp.mode) return;
    updateTaxpayerOtp({ loading: true, error: "", message: "" });
    try {
      await sendTaxpayerLoginOtp({ otpMode: taxpayerOtp.mode });
      setTaxpayerOtp((current) => ({
        ...current,
        step: "otp",
        otp: "",
        loading: false,
        resendCooldownSeconds: 60,
        error: "",
        message: "",
      }));
    } catch (requestError: any) {
      const apiMessage = requestError?.response?.data?.detail || requestError?.response?.data?.message || requestError?.message;
      updateTaxpayerOtp({
        loading: false,
        error: apiMessage || "Failed to send OTP.",
      });
      showError("Failed to send OTP.");
    }
  }

  async function handleSubmitTaxpayerOtp() {
    const cleanedOtp = taxpayerOtp.otp.replace(/\D/g, "").slice(0, 6);
    if (cleanedOtp.length !== 6) return;
    updateTaxpayerOtp({ loading: true, error: "", message: "" });
    try {
      const result = await submitTaxpayerLoginOtp({ otp: cleanedOtp });
      if (result?.otpInvalid) {
        updateTaxpayerOtp({
          loading: false,
          error: "Entered OTP is Incorrect",
          otp: "",
        });
        return;
      }
      if (!result?.success || result?.requiresOtpSubmit) {
        const retryMessage = result?.message || result?.error || "Failed to submit OTP.";
        updateTaxpayerOtp({
          loading: false,
          error: retryMessage,
          otp: "",
        });
        showError(retryMessage);
        return;
      }
      setTaxpayerOtp(createTaxpayerOtpState());
      await handleTaxpayerCompletedLogin(result);
    } catch (requestError: any) {
      const apiMessage = requestError?.response?.data?.detail || requestError?.response?.data?.message || requestError?.message;
      updateTaxpayerOtp({
        loading: false,
        error: apiMessage || "Failed to submit OTP.",
      });
      showError(apiMessage || "Failed to submit OTP.");
    }
  }

  async function handleResendTaxpayerOtp() {
    if (!taxpayerOtp.mode) return;
    updateTaxpayerOtp({ resendLoading: true, error: "", message: "" });
    try {
      await resendTaxpayerLoginOtp({ otpMode: taxpayerOtp.mode });
      updateTaxpayerOtp({
        resendLoading: false,
        resendCooldownSeconds: 60,
        otp: "",
        message: "OTP resent successfully.",
      });
      showSuccess("OTP resent successfully.");
    } catch (requestError: any) {
      const apiMessage = requestError?.response?.data?.detail || requestError?.response?.data?.message || requestError?.message;
      updateTaxpayerOtp({
        resendLoading: false,
        error: apiMessage || "Failed to resend OTP.",
      });
      showError("Failed to resend OTP.");
    }
  }

  return (
    <section className="w-full max-w-[1500px] space-y-5">
      <div>
        <h1 className="text-lg font-semibold text-slate-900">TRACES Session Manager</h1>
        <p className="text-sm text-slate-500 mt-1">Manage Deductor and Tax Payer TRACES sessions for the selected entity.</p>
      </div>

      <div className="grid grid-cols-1 xl:grid-cols-2 gap-6 items-start">
        <TracesLoginCard
          config={loginConfigs.deductor}
          state={deductorLogin}
          isActive={deductorStatus.isTraceActive}
          onChange={(patch) => updateLoginState("deductor", patch)}
          onOpen={() => void handleOpenTracesLogin("deductor")}
          onRefreshCaptcha={() => void handleRefreshCaptcha("deductor")}
          onSubmit={() => void handleSubmitLogin("deductor")}
        />
        <TracesLoginCard
          config={loginConfigs.taxpayer}
          state={taxpayerLogin}
          isActive={taxpayerStatus.isTraceActive}
          onChange={(patch) => updateLoginState("taxpayer", patch)}
          onOpen={() => void handleOpenTracesLogin("taxpayer")}
          onRefreshCaptcha={() => void handleRefreshCaptcha("taxpayer")}
          onSubmit={() => void handleSubmitLogin("taxpayer")}
        />
      </div>

      <TaxpayerOtpDialog
        state={taxpayerOtp}
        onChange={updateTaxpayerOtp}
        onCancel={handleCancelTaxpayerOtp}
        onSendOtp={() => void handleSendTaxpayerOtp()}
        onSubmitOtp={() => void handleSubmitTaxpayerOtp()}
        onResendOtp={() => void handleResendTaxpayerOtp()}
      />

      {profilePrompt ? (
        <div className="fixed inset-0 z-50 bg-slate-900/45 backdrop-blur-[1px] flex items-center justify-center p-4">
          <div className={`w-full max-w-lg rounded-2xl bg-white shadow-xl ${
            profilePrompt.variant === "warning" ? "border border-amber-300" : "border border-slate-200"
          }`}>
            <div className="px-5 py-4 border-b border-slate-200">
              <h3 className={`text-base font-semibold ${
                profilePrompt.variant === "warning" ? "text-amber-800" : "text-slate-900"
              }`}>
                {profilePrompt.title || "Profile Verification Required"}
              </h3>
            </div>
            <div className="px-5 py-4 space-y-3">
              <p className="text-sm text-slate-700 leading-6 whitespace-pre-line">{profilePrompt.message}</p>
              {profilePrompt.variant !== "warning" ? (
                <p className="text-sm font-medium text-slate-900">
                  Go to original TRACES website and verify &amp; update your profile.
                </p>
              ) : null}
            </div>
            <div className="px-5 py-4 border-t border-slate-200 flex justify-end">
              <button
                type="button"
                onClick={() => setProfilePrompt(null)}
                className="h-10 px-4 rounded-lg bg-blue-600 text-white text-sm font-medium hover:bg-blue-700 transition"
              >
                OK
              </button>
            </div>
          </div>
        </div>
      ) : null}
    </section>
  );
}
