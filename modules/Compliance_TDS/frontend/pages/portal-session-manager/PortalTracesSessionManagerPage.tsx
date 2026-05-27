import { useState } from "react";
import { Loader2, RefreshCw } from "lucide-react";
import {
  refreshTracesCaptcha,
  submitTracesLogin,
  triggerTracesLogin,
} from "../../../../../platform/frontend/src/modules/external-connectors/services/tracesApi";
import { useSelectedCompanyId } from "../../../../../platform/frontend/src/modules/external-connectors/components/traces/useSelectedCompanyId";
import { useTracesSessionStatus } from "../../../../../platform/frontend/src/modules/external-connectors/components/traces/useTracesSessionStatus";
import { useTracesToast } from "../../../../../platform/frontend/src/modules/external-connectors/components/traces/useTracesToast";
import { useTracesModuleContext } from "../../../../../platform/frontend/src/modules/external-connectors/components/traces/TracesModuleContext";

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

function statusBadgeClass(active: boolean) {
  return active ? "bg-emerald-100 text-emerald-700" : "bg-red-100 text-red-700";
}

function resolveCaptchaImageSrc(captchaImage: string) {
  const value = String(captchaImage || "").trim();
  if (!value) return "";
  return value.startsWith("data:image") ? value : `data:image/png;base64,${value}`;
}

export default function PortalTracesSessionManagerPage() {
  const currentEntityId = useSelectedCompanyId();
  const [loginState, setLoginState] = useState<LoginState>(() => createLoginState());
  const deductorStatus = useTracesSessionStatus(currentEntityId, 30000, "deductor");
  const tracesModule = useTracesModuleContext();
  const { showSuccess, showError } = useTracesToast();

  function patchState(patch: Partial<LoginState>) {
    setLoginState((current) => ({ ...current, ...patch }));
  }

  async function refreshStatus() {
    if (tracesModule) {
      await tracesModule.refreshStatus(currentEntityId);
      return;
    }
    await deductorStatus.refreshStatus();
  }

  async function handleOpenTracesLogin() {
    if (!currentEntityId) {
      const validationMessage = "Please select an entity before proceeding.";
      patchState({ error: validationMessage, message: "" });
      showError(validationMessage);
      return;
    }

    patchState({
      loading: true,
      error: "",
      message: "",
      captchaImage: "",
      captchaValue: "",
    });

    try {
      const result = await (tracesModule?.runOperation(() => triggerTracesLogin({ sessionType: "deductor" })) || triggerTracesLogin({ sessionType: "deductor" }));
      if (!result?.captchaImage) {
        throw new Error("Failed to load CAPTCHA image.");
      }
      patchState({
        captchaImage: result.captchaImage,
        message: "TRACES Deductor login opened. Enter TAN, password, and CAPTCHA to continue.",
      });
      showSuccess("TRACES login opened successfully.");
      await refreshStatus();
    } catch (requestError: any) {
      const apiMessage = requestError?.response?.data?.message || requestError?.response?.data?.detail;
      patchState({ error: apiMessage || requestError?.message || "Failed to open TRACES login." });
      showError("Failed to open TRACES login.");
      await refreshStatus();
    } finally {
      patchState({ loading: false });
    }
  }

  async function handleRefreshCaptcha() {
    patchState({ captchaLoading: true, error: "" });
    try {
      const result = await refreshTracesCaptcha("deductor");
      if (!result?.captchaImage) {
        throw new Error("Failed to load CAPTCHA image.");
      }
      patchState({ captchaImage: result.captchaImage, captchaValue: "" });
      showSuccess("CAPTCHA refreshed successfully.");
    } catch (requestError: any) {
      const apiMessage = requestError?.response?.data?.message || requestError?.response?.data?.detail;
      patchState({ error: apiMessage || "Unable to refresh CAPTCHA. Please try again." });
      showError("Unable to refresh CAPTCHA.");
    } finally {
      patchState({ captchaLoading: false });
    }
  }

  async function handleSubmitLogin() {
    const cleanedTan = loginState.identifier.trim().toUpperCase();
    const cleanedCaptcha = loginState.captchaValue.trim();
    if (!cleanedTan || !loginState.password || !cleanedCaptcha) {
      const validationMessage = "TAN, password, and CAPTCHA are required.";
      patchState({ error: validationMessage });
      showError(validationMessage);
      return;
    }

    patchState({ loginLoading: true, error: "", message: "" });
    try {
      const result = await (tracesModule?.runOperation(() => submitTracesLogin({
        sessionType: "deductor",
        tanNumber: cleanedTan,
        password: loginState.password,
        captchaValue: cleanedCaptcha,
      })) || submitTracesLogin({
        sessionType: "deductor",
        tanNumber: cleanedTan,
        password: loginState.password,
        captchaValue: cleanedCaptcha,
      }));

      const successMessage = result?.previousSessionHandled
        ? "Previous session continued successfully."
        : "TRACES login successful.";
      patchState({
        message: successMessage,
        password: "",
        captchaValue: "",
      });
      showSuccess(successMessage);
      await refreshStatus();
    } catch (requestError: any) {
      const apiMessage = requestError?.response?.data?.detail || requestError?.response?.data?.message || requestError?.message || "";
      const isCaptchaError = String(apiMessage).toLowerCase().includes("captcha");
      const isPreviousSessionError = String(apiMessage).toLowerCase().includes("continue previous traces session");
      const nextMessage = isCaptchaError
        ? "Invalid CAPTCHA. Please try again."
        : isPreviousSessionError
          ? "Failed to continue previous TRACES session."
          : "TRACES login failed.";
      patchState({
        error: nextMessage,
        ...(isCaptchaError ? { captchaValue: "" } : {}),
      });
      showError(nextMessage);
      await refreshStatus();
    } finally {
      patchState({ loginLoading: false });
    }
  }

  return (
    <section className="w-full max-w-[980px] space-y-5">
      <div>
        <h1 className="text-lg font-semibold text-slate-900">TRACES Session Manager</h1>
        <p className="text-sm text-slate-500 mt-1">Manage Deductor TRACES session for the selected entity.</p>
      </div>

      <section className="bg-white border border-slate-200 rounded-2xl p-5">
        <div className="flex items-start justify-between gap-3">
          <div>
            <h2 className="text-lg font-semibold text-slate-900">Deductor (TAN) Login</h2>
            <p className="text-sm text-slate-500 mt-1">Open TRACES login, then enter TAN, password, and CAPTCHA here.</p>
          </div>
          <span className={`inline-flex items-center rounded-full px-3 py-1 text-xs font-semibold ${statusBadgeClass(deductorStatus.isTraceActive)}`}>
            {deductorStatus.isTraceActive ? "Active" : "Inactive"}
          </span>
        </div>

        <div className="grid grid-cols-1 md:grid-cols-2 gap-4 mt-5">
          <label className="space-y-2 text-sm font-medium text-slate-700">
            <span>Enter TAN Number</span>
            <input
              type="text"
              value={loginState.identifier}
              onChange={(event) => patchState({ identifier: event.target.value })}
              placeholder="Enter TAN Number"
              className="w-full h-11 rounded-lg border border-slate-300 px-3 text-sm text-slate-800 focus:outline-none focus:ring-2 focus:ring-blue-400/50"
            />
          </label>
          <label className="space-y-2 text-sm font-medium text-slate-700">
            <span>TRACES Password</span>
            <input
              type="password"
              value={loginState.password}
              onChange={(event) => patchState({ password: event.target.value })}
              placeholder="Enter password"
              className="w-full h-11 rounded-lg border border-slate-300 px-3 text-sm text-slate-800 focus:outline-none focus:ring-2 focus:ring-blue-400/50"
            />
          </label>
        </div>

        <div className="mt-4 flex flex-wrap items-center gap-3">
          <button
            type="button"
            onClick={() => void handleOpenTracesLogin()}
            disabled={loginState.loading}
            className="h-10 px-4 rounded-lg bg-blue-600 text-white text-sm font-medium hover:bg-blue-700 disabled:opacity-60 inline-flex items-center gap-2"
          >
            {loginState.loading ? <Loader2 className="w-4 h-4 animate-spin" /> : null}
            {loginState.loading ? "Opening TRACES Login..." : "Open TRACES Login"}
          </button>

          <button
            type="button"
            onClick={() => void handleRefreshCaptcha()}
            disabled={loginState.captchaLoading || !loginState.captchaImage}
            className="h-10 px-4 rounded-lg border border-slate-300 text-slate-700 text-sm font-medium hover:bg-slate-50 disabled:opacity-60 inline-flex items-center gap-2"
          >
            {loginState.captchaLoading ? <Loader2 className="w-4 h-4 animate-spin" /> : <RefreshCw className="w-4 h-4" />}
            Refresh CAPTCHA
          </button>
        </div>

        {loginState.captchaImage ? (
          <div className="mt-5 rounded-xl border border-slate-200 p-4 bg-slate-50">
            <p className="text-sm text-slate-700 font-medium">CAPTCHA</p>
            <img
              src={resolveCaptchaImageSrc(loginState.captchaImage)}
              alt="TRACES CAPTCHA"
              className="mt-3 h-14 rounded border border-slate-300 bg-white"
            />
            <label className="mt-3 block text-sm font-medium text-slate-700">
              Enter CAPTCHA
              <input
                type="text"
                value={loginState.captchaValue}
                onChange={(event) => patchState({ captchaValue: event.target.value })}
                placeholder="Enter CAPTCHA"
                className="mt-2 w-full h-11 rounded-lg border border-slate-300 px-3 text-sm text-slate-800 focus:outline-none focus:ring-2 focus:ring-blue-400/50"
              />
            </label>
            <button
              type="button"
              onClick={() => void handleSubmitLogin()}
              disabled={loginState.loginLoading}
              className="mt-4 h-10 px-4 rounded-lg bg-emerald-600 text-white text-sm font-medium hover:bg-emerald-700 disabled:opacity-60 inline-flex items-center gap-2"
            >
              {loginState.loginLoading ? <Loader2 className="w-4 h-4 animate-spin" /> : null}
              {loginState.loginLoading ? "Logging in..." : "Submit Login"}
            </button>
          </div>
        ) : null}

        {loginState.message ? <p className="mt-4 text-sm text-emerald-700">{loginState.message}</p> : null}
        {loginState.error ? <p className="mt-4 text-sm text-rose-700">{loginState.error}</p> : null}
      </section>
    </section>
  );
}
