import { useState } from "react";
import { Loader2, RefreshCw } from "lucide-react";
import { refreshTracesCaptcha, submitTracesLogin, triggerTracesLogin } from "../../services/tracesApi";
import { useTracesSessionStatus } from "../../components/traces/useTracesSessionStatus";
import { useSelectedCompanyId } from "../../components/traces/useSelectedCompanyId";
import { useTracesToast } from "../../components/traces/useTracesToast";
import { useTracesModuleContext } from "../../components/traces/TracesModuleContext";

export default function TracesDashboardPage() {
  const currentEntityId = useSelectedCompanyId();
  const [tanNumber, setTanNumber] = useState("");
  const [password, setPassword] = useState("");
  const [captchaValue, setCaptchaValue] = useState("");
  const [captchaImage, setCaptchaImage] = useState("");
  const [loading, setLoading] = useState(false);
  const [loginLoading, setLoginLoading] = useState(false);
  const [captchaLoading, setCaptchaLoading] = useState(false);
  const [message, setMessage] = useState("");
  const [error, setError] = useState("");
  const { isTraceActive, refreshStatus } = useTracesSessionStatus(currentEntityId);
  const { showSuccess, showError } = useTracesToast();
  const tracesModule = useTracesModuleContext();

  async function handleOpenTracesLogin() {
    const selectedEntityId = currentEntityId;
    if (!selectedEntityId) {
      setError("Please select an entity before proceeding.");
      setMessage("");
      showError("Please select an entity before proceeding.");
      return;
    }

    setLoading(true);
    setError("");
    setMessage("");
    setCaptchaImage("");
    setCaptchaValue("");

    try {
      const result = await (tracesModule?.runOperation(() => triggerTracesLogin()) || triggerTracesLogin());
      if (!result?.captchaImage) {
        throw new Error("Failed to load CAPTCHA image.");
      }
      setCaptchaImage(result.captchaImage);
      setMessage("TRACES login opened. Enter TAN, password, and CAPTCHA to continue.");
      showSuccess("TRACES login opened successfully.");
      if (tracesModule) {
        await tracesModule.refreshStatus(selectedEntityId);
      } else {
        await refreshStatus();
      }
    } catch (requestError: any) {
      const apiMessage = requestError?.response?.data?.message || requestError?.response?.data?.detail;
      setError(apiMessage || requestError?.message || "Failed to open TRACES login.");
      showError("Failed to open TRACES login.");
      await refreshStatus();
    } finally {
      setLoading(false);
    }
  }

  async function handleRefreshCaptcha() {
    setCaptchaLoading(true);
    setError("");
    try {
      const result = await refreshTracesCaptcha();
      if (!result?.captchaImage) {
        throw new Error("Failed to load CAPTCHA image.");
      }
      setCaptchaImage(result.captchaImage);
      setCaptchaValue("");
      showSuccess("CAPTCHA refreshed successfully.");
    } catch (requestError: any) {
      const apiMessage = requestError?.response?.data?.message || requestError?.response?.data?.detail;
      setError(apiMessage || "Failed to refresh CAPTCHA.");
      showError("Failed to refresh CAPTCHA.");
    } finally {
      setCaptchaLoading(false);
    }
  }

  async function handleSubmitLogin() {
    const cleanedTan = tanNumber.trim().toUpperCase();
    if (!cleanedTan || !password || !captchaValue.trim()) {
      const validationMessage = "TAN, password, and CAPTCHA are required.";
      setError(validationMessage);
      showError(validationMessage);
      return;
    }

    setLoginLoading(true);
    setError("");
    setMessage("");
    try {
      const result = await (tracesModule?.runOperation(() => submitTracesLogin({
        tanNumber: cleanedTan,
        password,
        captchaValue: captchaValue.trim(),
      })) || submitTracesLogin({ tanNumber: cleanedTan, password, captchaValue: captchaValue.trim() }));
      const successMessage = result?.previousSessionHandled
        ? "Previous session continued successfully."
        : "TRACES login successful.";
      setMessage(successMessage);
      showSuccess(successMessage);
      setPassword("");
      setCaptchaValue("");
      await (tracesModule?.refreshStatus(currentEntityId) || refreshStatus());
    } catch (requestError: any) {
      const apiMessage = requestError?.response?.data?.detail || requestError?.response?.data?.message || requestError?.message || "";
      const isCaptchaError = String(apiMessage).toLowerCase().includes("captcha");
      const isPreviousSessionError = String(apiMessage).toLowerCase().includes("continue previous traces session");
      const nextMessage = isCaptchaError
        ? "Invalid CAPTCHA. Please try again."
        : isPreviousSessionError
          ? "Failed to continue previous TRACES session."
          : "TRACES login failed.";
      setError(nextMessage);
      if (isCaptchaError) {
        setCaptchaValue("");
      }
      showError(nextMessage);
      await refreshStatus();
    } finally {
      setLoginLoading(false);
    }
  }

  return (
    <section className="bg-white border border-slate-200 rounded-2xl p-5 max-w-3xl">
      <div className="flex items-start justify-between gap-3">
        <div>
          <h1 className="text-lg font-semibold text-slate-900">Traces Dashboard</h1>
          <p className="text-sm text-slate-500 mt-1">Open TRACES login, then enter TAN, password, and CAPTCHA here.</p>
        </div>
        <span className={`inline-flex items-center rounded-full px-3 py-1 text-xs font-semibold ${isTraceActive ? "bg-emerald-100 text-emerald-700" : "bg-red-100 text-red-700"}`}>
          {isTraceActive ? "Active" : "Inactive"}
        </span>
      </div>

      <div className="mt-5 space-y-2">
        <label htmlFor="tan-number" className="text-sm font-medium text-slate-700">
          Enter TAN Number
        </label>
        <input
          id="tan-number"
          type="text"
          placeholder="Enter TAN Number"
          value={tanNumber}
          onChange={(event) => setTanNumber(event.target.value)}
          className="w-full h-11 rounded-lg border border-slate-300 px-3 text-sm text-slate-800 focus:outline-none focus:ring-2 focus:ring-blue-400/50"
        />
      </div>

      <button
        type="button"
        onClick={handleOpenTracesLogin}
        disabled={loading}
        className="mt-4 h-10 px-4 rounded-lg border border-blue-500 bg-white text-slate-900 text-sm font-medium hover:-translate-y-0.5 hover:text-white hover:bg-blue-600 transition-all disabled:opacity-60 disabled:cursor-not-allowed inline-flex items-center gap-2"
      >
        {loading ? <Loader2 className="w-4 h-4 animate-spin" /> : null}
        {loading ? "Opening TRACES Login..." : "Open TRACES Login"}
      </button>

      <div className="mt-5 grid grid-cols-1 md:grid-cols-2 gap-4">
        <label htmlFor="traces-password" className="space-y-2 text-sm font-medium text-slate-700">
          <span>Password</span>
          <input
            id="traces-password"
            type="password"
            placeholder="Enter TRACES password"
            value={password}
            onChange={(event) => setPassword(event.target.value)}
            className="w-full h-11 rounded-lg border border-slate-300 px-3 text-sm text-slate-800 focus:outline-none focus:ring-2 focus:ring-blue-400/50"
          />
        </label>

        <label htmlFor="traces-captcha" className="space-y-2 text-sm font-medium text-slate-700">
          <span>CAPTCHA</span>
          <input
            id="traces-captcha"
            type="text"
            placeholder="Enter CAPTCHA"
            value={captchaValue}
            onChange={(event) => setCaptchaValue(event.target.value)}
            className="w-full h-11 rounded-lg border border-slate-300 px-3 text-sm text-slate-800 focus:outline-none focus:ring-2 focus:ring-blue-400/50"
          />
        </label>
      </div>

      <div className="mt-4 rounded-xl border border-slate-200 bg-slate-50 p-3">
        {captchaImage ? (
          <img src={captchaImage} alt="TRACES CAPTCHA" className="h-[75px] max-w-full object-contain bg-white border border-slate-200" />
        ) : (
          <div className="h-[75px] flex items-center text-sm text-slate-500">CAPTCHA image will appear here.</div>
        )}
      </div>

      <div className="mt-4 flex flex-wrap items-center gap-3">
        <button
          type="button"
          onClick={handleRefreshCaptcha}
          disabled={captchaLoading || !captchaImage}
          className="h-10 px-4 rounded-lg border border-slate-300 bg-white text-slate-900 text-sm font-medium hover:bg-slate-100 transition disabled:opacity-60 disabled:cursor-not-allowed inline-flex items-center gap-2"
        >
          {captchaLoading ? <Loader2 className="w-4 h-4 animate-spin" /> : <RefreshCw className="w-4 h-4" />}
          Refresh CAPTCHA
        </button>
        <button
          type="button"
          onClick={handleSubmitLogin}
          disabled={loginLoading || !captchaImage}
          className="h-10 px-4 rounded-lg bg-blue-600 text-white text-sm font-medium hover:bg-blue-700 transition disabled:opacity-60 disabled:cursor-not-allowed inline-flex items-center gap-2"
        >
          {loginLoading ? <Loader2 className="w-4 h-4 animate-spin" /> : null}
          Login
        </button>
      </div>

      {message ? <p className="mt-3 text-sm text-emerald-700">{message}</p> : null}
      {error ? <p className="mt-3 text-sm text-red-600">{error}</p> : null}
    </section>
  );
}
