import { useEffect, useMemo, useState, type ReactNode } from "react";
import { CheckCircle2, Cloud, KeyRound, RefreshCw, Save, ShieldCheck, TestTube2 } from "lucide-react";

import { useToast } from "../../../contexts/ToastContext";
import api from "../../../lib/api";

const SELECTED_COMPANY_KEY = "selected_company_id";
const SELECTED_ENTITY_GSTIN_META_KEY = "selected_entity_gstin_meta";
const SELECTED_ENTITY_GSTIN_EVENT = "selected-entity-gstin-id-change";
const DEFAULT_SANDBOX_URL = "https://apisandbox.whitebooks.in";

type SelectedEntityGstinMeta = {
  id: number;
  entity_id: number;
  gstin: string;
};

type WhiteBooksCredential = {
  company_id: number;
  entity_gstin_id: number;
  gstin: string;
  api_gstin: string;
  gstin_override?: string | null;
  state_cd?: string | null;
  base_url?: string | null;
  email?: string | null;
  client_id?: string | null;
  gst_username?: string | null;
  ip_address?: string | null;
  token_status?: string | null;
  last_otp_at?: string | null;
  last_auth_at?: string | null;
  last_gstr2b_test_at?: string | null;
  last_gstr2b_request_id?: string | null;
  has_client_secret: boolean;
  has_txn: boolean;
};

type WhiteBooksActionResponse = {
  ok: boolean;
  message: string;
  status_cd?: string | null;
  status_desc?: string | null;
  txn_saved: boolean;
  int_tran_id?: string | null;
  response_preview?: unknown;
};

type CredentialForm = {
  base_url: string;
  email: string;
  gstin_override: string;
  client_id: string;
  client_secret: string;
  gst_username: string;
  ip_address: string;
  clear_client_secret: boolean;
};

function readSelectedCompanyId(): number | null {
  const raw = localStorage.getItem(SELECTED_COMPANY_KEY);
  const parsed = Number(raw);
  return Number.isInteger(parsed) && parsed > 0 ? parsed : null;
}

function readSelectedGstinMeta(): SelectedEntityGstinMeta | null {
  try {
    const raw = localStorage.getItem(SELECTED_ENTITY_GSTIN_META_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as SelectedEntityGstinMeta;
    if (!parsed || !parsed.id || !parsed.entity_id || !parsed.gstin) return null;
    return parsed;
  } catch {
    return null;
  }
}

function previousReturnPeriod(): string {
  const now = new Date();
  const previous = new Date(now.getFullYear(), now.getMonth() - 1, 1);
  const mm = String(previous.getMonth() + 1).padStart(2, "0");
  return `${mm}${previous.getFullYear()}`;
}

function formatDateTime(value?: string | null): string {
  if (!value) return "-";
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return value;
  return date.toLocaleString();
}

function apiError(error: unknown, fallback: string): string {
  const detail = (error as { response?: { data?: { detail?: unknown } } })?.response?.data?.detail;
  if (typeof detail === "string" && detail.trim()) return detail;
  return fallback;
}

function prettyJson(value: unknown): string {
  if (value == null) return "";
  if (typeof value === "string") return value;
  try {
    return JSON.stringify(value, null, 2);
  } catch {
    return String(value);
  }
}

function statusLabel(value?: string | null): string {
  if (!value) return "Not authenticated";
  if (value === "authenticated") return "Authenticated";
  if (value === "otp_requested") return "OTP requested";
  return value;
}

export default function GstApiSetupPage() {
  const toast = useToast();
  const [selectedCompanyId, setSelectedCompanyId] = useState<number | null>(() => readSelectedCompanyId());
  const [selectedGstinMeta, setSelectedGstinMeta] = useState<SelectedEntityGstinMeta | null>(() =>
    readSelectedGstinMeta()
  );
  const [credential, setCredential] = useState<WhiteBooksCredential | null>(null);
  const [form, setForm] = useState<CredentialForm>({
    base_url: DEFAULT_SANDBOX_URL,
    email: "",
    gstin_override: "",
    client_id: "",
    client_secret: "",
    gst_username: "",
    ip_address: "",
    clear_client_secret: false,
  });
  const [otp, setOtp] = useState("575757");
  const [returnPeriod, setReturnPeriod] = useState(previousReturnPeriod());
  const [fileNumber, setFileNumber] = useState("");
  const [gstr2bRequestId, setGstr2bRequestId] = useState("");
  const [loading, setLoading] = useState(false);
  const [saving, setSaving] = useState(false);
  const [requestingOtp, setRequestingOtp] = useState(false);
  const [authenticating, setAuthenticating] = useState(false);
  const [refreshing, setRefreshing] = useState(false);
  const [testingGstr2b, setTestingGstr2b] = useState(false);
  const [generatingGstr2b, setGeneratingGstr2b] = useState(false);
  const [checkingGstr2bStatus, setCheckingGstr2bStatus] = useState(false);
  const [result, setResult] = useState<WhiteBooksActionResponse | null>(null);

  const selectedReady = Boolean(selectedCompanyId && selectedGstinMeta?.id);
  const masterGstin = credential?.gstin || selectedGstinMeta?.gstin || "";
  const apiGstin = (form.gstin_override || credential?.api_gstin || masterGstin || "").trim().toUpperCase();
  const stateCode = apiGstin.slice(0, 2) || credential?.state_cd || "-";

  const canUseApi = useMemo(
    () =>
      selectedReady &&
      Boolean(form.base_url.trim()) &&
      Boolean(form.email.trim()) &&
      Boolean(form.client_id.trim()) &&
      Boolean(form.gst_username.trim()) &&
      Boolean(form.ip_address.trim()) &&
      (Boolean(form.client_secret.trim()) || Boolean(credential?.has_client_secret)),
    [credential?.has_client_secret, form, selectedReady]
  );

  useEffect(() => {
    const refreshSelection = () => {
      setSelectedCompanyId(readSelectedCompanyId());
      setSelectedGstinMeta(readSelectedGstinMeta());
    };
    const handleEvent = () => refreshSelection();
    const handleStorage = (event: StorageEvent) => {
      if (!event.key || event.key === SELECTED_COMPANY_KEY || event.key === SELECTED_ENTITY_GSTIN_META_KEY) {
        refreshSelection();
      }
    };
    window.addEventListener(SELECTED_ENTITY_GSTIN_EVENT, handleEvent);
    window.addEventListener("storage", handleStorage);
    window.addEventListener("focus", refreshSelection);
    return () => {
      window.removeEventListener(SELECTED_ENTITY_GSTIN_EVENT, handleEvent);
      window.removeEventListener("storage", handleStorage);
      window.removeEventListener("focus", refreshSelection);
    };
  }, []);

  async function loadCredentials() {
    if (!selectedReady) {
      setCredential(null);
      return;
    }
    setLoading(true);
    try {
      const response = await api.get<WhiteBooksCredential>("/compliance/gst/whitebooks/credentials");
      const data = response.data;
      setCredential(data);
      setForm((prev) => ({
        ...prev,
        base_url: data.base_url || DEFAULT_SANDBOX_URL,
        email: data.email || prev.email,
        gstin_override: data.gstin_override || "",
        client_id: data.client_id || prev.client_id,
        client_secret: "",
        gst_username: data.gst_username || prev.gst_username,
        ip_address: data.ip_address || prev.ip_address,
        clear_client_secret: false,
      }));
      setGstr2bRequestId(data.last_gstr2b_request_id || "");
    } catch (error) {
      toast.error(apiError(error, "Failed to load WhiteBooks credentials."));
      setCredential(null);
    } finally {
      setLoading(false);
    }
  }

  useEffect(() => {
    void loadCredentials();
  }, [selectedCompanyId, selectedGstinMeta?.id]);

  async function saveCredentials() {
    if (!selectedReady) {
      toast.warning("Select an entity and GSTIN first.");
      return null;
    }
    setSaving(true);
    try {
      const payload: Record<string, unknown> = {
        base_url: form.base_url.trim(),
        email: form.email.trim(),
        gstin_override: form.gstin_override.trim().toUpperCase(),
        client_id: form.client_id.trim(),
        gst_username: form.gst_username.trim(),
        ip_address: form.ip_address.trim(),
        clear_client_secret: form.clear_client_secret,
      };
      if (form.client_secret.trim()) {
        payload.client_secret = form.client_secret.trim();
      }
      const response = await api.put<WhiteBooksCredential>("/compliance/gst/whitebooks/credentials", payload);
      setCredential(response.data);
      setForm((prev) => ({ ...prev, client_secret: "", clear_client_secret: false }));
      toast.success("WhiteBooks credentials saved.");
      return response.data;
    } catch (error) {
      toast.error(apiError(error, "Failed to save WhiteBooks credentials."));
      return null;
    } finally {
      setSaving(false);
    }
  }

  async function callAction(
    action: "request-otp" | "auth-token" | "refresh-token" | "gstr2b-test" | "gstr2b-generate" | "gstr2b-status",
    payload?: Record<string, unknown>,
  ) {
    if (!canUseApi) {
      toast.warning("Complete and save the WhiteBooks credentials first.");
      return;
    }
    const setters = {
      "request-otp": setRequestingOtp,
      "auth-token": setAuthenticating,
      "refresh-token": setRefreshing,
      "gstr2b-test": setTestingGstr2b,
      "gstr2b-generate": setGeneratingGstr2b,
      "gstr2b-status": setCheckingGstr2bStatus,
    };
    setters[action](true);
    setResult(null);
    try {
      const saved = await saveCredentials();
      if (!saved) return;
      const response = await api.post<WhiteBooksActionResponse>(`/compliance/gst/whitebooks/${action}`, payload || {});
      setResult(response.data);
      if (response.data.int_tran_id) {
        setGstr2bRequestId(response.data.int_tran_id);
      }
      toast.success(response.data.message || "WhiteBooks API request completed.");
      await loadCredentials();
    } catch (error) {
      toast.error(apiError(error, "WhiteBooks API request failed."));
    } finally {
      setters[action](false);
    }
  }

  return (
    <div className="min-h-screen bg-slate-50 p-6">
      <div className="mx-auto max-w-6xl space-y-5">
        <div className="flex flex-col gap-3 md:flex-row md:items-center md:justify-between">
          <div>
            <h1 className="text-2xl font-semibold text-slate-900">GST API Setup</h1>
            <p className="mt-1 text-sm text-slate-600">
              Configure WhiteBooks sandbox credentials for the selected GSTIN and test authentication safely.
            </p>
          </div>
          <button
            type="button"
            onClick={loadCredentials}
            disabled={loading || !selectedReady}
            className="inline-flex items-center justify-center gap-2 rounded-md border border-slate-300 bg-white px-3 py-2 text-sm font-medium text-slate-700 hover:bg-slate-100 disabled:cursor-not-allowed disabled:opacity-60"
          >
            <RefreshCw className={`h-4 w-4 ${loading ? "animate-spin" : ""}`} />
            Refresh
          </button>
        </div>

        {!selectedReady ? (
          <div className="rounded-md border border-amber-200 bg-amber-50 px-4 py-3 text-sm text-amber-800">
            Select an entity and GSTIN from the top bar before setting up WhiteBooks GST API.
          </div>
        ) : null}

        <div className="grid gap-4 lg:grid-cols-[1.15fr_0.85fr]">
          <section className="rounded-md border border-slate-200 bg-white p-5 shadow-sm">
            <div className="mb-4 flex items-center gap-2">
              <KeyRound className="h-5 w-5 text-slate-700" />
              <h2 className="text-base font-semibold text-slate-900">Credentials</h2>
            </div>

            <div className="grid gap-4 md:grid-cols-2">
              <Field label="Sandbox URL">
                <input
                  value={form.base_url}
                  onChange={(event) => setForm((prev) => ({ ...prev, base_url: event.target.value }))}
                  className="w-full rounded-md border border-slate-300 px-3 py-2 text-sm"
                  placeholder={DEFAULT_SANDBOX_URL}
                />
              </Field>
              <Field label="WhiteBooks Email">
                <input
                  value={form.email}
                  onChange={(event) => setForm((prev) => ({ ...prev, email: event.target.value }))}
                  className="w-full rounded-md border border-slate-300 px-3 py-2 text-sm"
                  placeholder="email used in WhiteBooks developer login"
                />
              </Field>
              <Field label="Client ID">
                <input
                  value={form.client_id}
                  onChange={(event) => setForm((prev) => ({ ...prev, client_id: event.target.value }))}
                  className="w-full rounded-md border border-slate-300 px-3 py-2 text-sm"
                  placeholder="WhiteBooks client id"
                />
              </Field>
              <Field label={credential?.has_client_secret ? "Client Secret ID (leave blank to keep saved)" : "Client Secret ID"}>
                <input
                  type="password"
                  value={form.client_secret}
                  onChange={(event) => setForm((prev) => ({ ...prev, client_secret: event.target.value }))}
                  className="w-full rounded-md border border-slate-300 px-3 py-2 text-sm"
                  placeholder={credential?.has_client_secret ? "Already saved" : "WhiteBooks client secret id"}
                />
              </Field>
              <Field label="GST Username">
                <input
                  value={form.gst_username}
                  onChange={(event) => setForm((prev) => ({ ...prev, gst_username: event.target.value }))}
                  className="w-full rounded-md border border-slate-300 px-3 py-2 text-sm"
                  placeholder="Example: TN_NT2.152384"
                />
              </Field>
              <Field label="IP Address">
                <input
                  value={form.ip_address}
                  onChange={(event) => setForm((prev) => ({ ...prev, ip_address: event.target.value }))}
                  className="w-full rounded-md border border-slate-300 px-3 py-2 text-sm"
                  placeholder="Public IP registered/used for API"
                />
              </Field>
            </div>

            {credential?.has_client_secret ? (
              <label className="mt-4 flex items-center gap-2 text-sm text-slate-700">
                <input
                  type="checkbox"
                  checked={form.clear_client_secret}
                  onChange={(event) =>
                    setForm((prev) => ({ ...prev, clear_client_secret: event.target.checked }))
                  }
                  className="h-4 w-4 rounded border-slate-300"
                />
                Clear saved client secret
              </label>
            ) : null}

            <div className="mt-5 flex flex-wrap gap-2">
              <button
                type="button"
                onClick={saveCredentials}
                disabled={saving || !selectedReady}
                className="inline-flex items-center gap-2 rounded-md bg-slate-900 px-4 py-2 text-sm font-medium text-white hover:bg-slate-800 disabled:cursor-not-allowed disabled:opacity-60"
              >
                <Save className="h-4 w-4" />
                {saving ? "Saving..." : "Save Credentials"}
              </button>
            </div>
          </section>

          <section className="rounded-md border border-slate-200 bg-white p-5 shadow-sm">
            <div className="mb-4 flex items-center gap-2">
              <ShieldCheck className="h-5 w-5 text-slate-700" />
              <h2 className="text-base font-semibold text-slate-900">Selected GSTIN</h2>
            </div>
            <dl className="grid grid-cols-2 gap-x-4 gap-y-3 text-sm">
              <div className="col-span-2">
                <dt className="text-xs font-semibold uppercase tracking-wide text-slate-500">Master GSTIN</dt>
                <dd className="mt-1 break-words font-medium text-slate-900">{masterGstin || "-"}</dd>
              </div>
              <div className="col-span-2">
                <label className="block">
                  <span className="mb-1 block text-xs font-semibold uppercase tracking-wide text-slate-500">
                    API GSTIN
                  </span>
                  <input
                    value={form.gstin_override}
                    onChange={(event) =>
                      setForm((prev) => ({ ...prev, gstin_override: event.target.value.toUpperCase() }))
                    }
                    className="w-full rounded-md border border-slate-300 px-3 py-2 text-sm"
                    placeholder={masterGstin || "GSTIN to use for WhiteBooks API"}
                    maxLength={15}
                  />
                </label>
                <p className="mt-1 text-xs text-slate-500">
                  Leave blank to use the master GSTIN. This temporary value is only for WhiteBooks API calls.
                </p>
              </div>
              <Info label="State Code" value={stateCode} />
              <Info label="Secret" value={credential?.has_client_secret ? "Saved" : "Not saved"} />
              <Info label="Txn" value={credential?.has_txn ? "Saved" : "Not saved"} />
              <Info label="Status" value={statusLabel(credential?.token_status)} />
              <Info label="Last Auth" value={formatDateTime(credential?.last_auth_at)} />
            </dl>
            <div className="mt-4 rounded-md bg-slate-50 px-3 py-2 text-xs text-slate-600">
              Sandbox OTP is normally <span className="font-semibold text-slate-800">575757</span>. The auth token is
              valid for about 6 hours; refresh it before it expires.
            </div>
          </section>
        </div>

        <section className="rounded-md border border-slate-200 bg-white p-5 shadow-sm">
          <div className="mb-4 flex items-center gap-2">
            <Cloud className="h-5 w-5 text-slate-700" />
            <h2 className="text-base font-semibold text-slate-900">Test Flow</h2>
          </div>

          <div className="grid gap-4 lg:grid-cols-3">
            <StepPanel title="1. Request OTP" description="Starts WhiteBooks/GST authentication and stores txn if returned.">
              <button
                type="button"
                onClick={() => callAction("request-otp")}
                disabled={!canUseApi || requestingOtp}
                className="inline-flex w-full items-center justify-center gap-2 rounded-md bg-teal-700 px-3 py-2 text-sm font-medium text-white hover:bg-teal-800 disabled:cursor-not-allowed disabled:opacity-60"
              >
                <CheckCircle2 className="h-4 w-4" />
                {requestingOtp ? "Requesting..." : "Request OTP"}
              </button>
            </StepPanel>

            <StepPanel title="2. Generate Auth Token" description="Use OTP 575757 for sandbox unless WhiteBooks gives another OTP.">
              <div className="flex gap-2">
                <input
                  value={otp}
                  onChange={(event) => setOtp(event.target.value)}
                  className="min-w-0 flex-1 rounded-md border border-slate-300 px-3 py-2 text-sm"
                  placeholder="OTP"
                />
                <button
                  type="button"
                  onClick={() => callAction("auth-token", { otp })}
                  disabled={!canUseApi || authenticating}
                  className="inline-flex items-center gap-2 rounded-md bg-slate-900 px-3 py-2 text-sm font-medium text-white hover:bg-slate-800 disabled:cursor-not-allowed disabled:opacity-60"
                >
                  <KeyRound className="h-4 w-4" />
                  {authenticating ? "Generating..." : "Generate"}
                </button>
              </div>
              <button
                type="button"
                onClick={() => callAction("refresh-token")}
                disabled={!canUseApi || refreshing || !credential?.has_txn}
                className="mt-2 inline-flex w-full items-center justify-center gap-2 rounded-md border border-slate-300 bg-white px-3 py-2 text-sm font-medium text-slate-700 hover:bg-slate-100 disabled:cursor-not-allowed disabled:opacity-60"
              >
                <RefreshCw className={`h-4 w-4 ${refreshing ? "animate-spin" : ""}`} />
                Refresh Token
              </button>
            </StepPanel>

            <StepPanel title="3. GSTR2B" description="Pull first. If GSTN says no 2B exists, generate on demand and check status.">
              <div className="flex gap-2">
                <input
                  value={returnPeriod}
                  onChange={(event) => setReturnPeriod(event.target.value)}
                  className="min-w-0 flex-1 rounded-md border border-slate-300 px-3 py-2 text-sm"
                  placeholder="MMYYYY"
                  maxLength={6}
                />
                <button
                  type="button"
                  onClick={() => callAction("gstr2b-test", { return_period: returnPeriod, file_number: fileNumber || undefined })}
                  disabled={!canUseApi || testingGstr2b || !credential?.has_txn}
                  className="inline-flex items-center gap-2 rounded-md bg-indigo-700 px-3 py-2 text-sm font-medium text-white hover:bg-indigo-800 disabled:cursor-not-allowed disabled:opacity-60"
                >
                  <TestTube2 className="h-4 w-4" />
                  {testingGstr2b ? "Testing..." : "Test"}
                </button>
              </div>
              <input
                value={fileNumber}
                onChange={(event) => setFileNumber(event.target.value)}
                className="mt-2 w-full rounded-md border border-slate-300 px-3 py-2 text-sm"
                placeholder="File number, only if WhiteBooks asks"
              />
              <div className="mt-3 grid grid-cols-2 gap-2">
                <button
                  type="button"
                  onClick={() => callAction("gstr2b-generate", { return_period: returnPeriod })}
                  disabled={!canUseApi || generatingGstr2b || !credential?.has_txn}
                  className="inline-flex items-center justify-center gap-2 rounded-md border border-indigo-200 bg-indigo-50 px-3 py-2 text-sm font-medium text-indigo-800 hover:bg-indigo-100 disabled:cursor-not-allowed disabled:opacity-60"
                >
                  <Cloud className="h-4 w-4" />
                  {generatingGstr2b ? "Generating..." : "Generate 2B"}
                </button>
                <button
                  type="button"
                  onClick={() => callAction("gstr2b-status", { int_tran_id: gstr2bRequestId || undefined })}
                  disabled={!canUseApi || checkingGstr2bStatus || !credential?.has_txn || !gstr2bRequestId}
                  className="inline-flex items-center justify-center gap-2 rounded-md border border-slate-300 bg-white px-3 py-2 text-sm font-medium text-slate-700 hover:bg-slate-100 disabled:cursor-not-allowed disabled:opacity-60"
                >
                  <RefreshCw className={`h-4 w-4 ${checkingGstr2bStatus ? "animate-spin" : ""}`} />
                  Check Status
                </button>
              </div>
              <input
                value={gstr2bRequestId}
                onChange={(event) => setGstr2bRequestId(event.target.value)}
                className="mt-2 w-full rounded-md border border-slate-300 px-3 py-2 text-sm"
                placeholder="2B request ID will appear after Generate 2B"
              />
            </StepPanel>
          </div>
        </section>

        {result ? (
          <section className="rounded-md border border-slate-200 bg-white p-5 shadow-sm">
            <div className="mb-3 flex flex-wrap items-center gap-3">
              <h2 className="text-base font-semibold text-slate-900">Last API Result</h2>
              {result.status_cd ? (
                <span className="rounded bg-slate-100 px-2 py-1 text-xs font-medium text-slate-700">
                  Status: {result.status_cd}
                </span>
              ) : null}
              {result.txn_saved ? (
                <span className="rounded bg-emerald-50 px-2 py-1 text-xs font-medium text-emerald-700">Txn saved</span>
              ) : null}
            </div>
            <p className="mb-3 text-sm text-slate-700">{result.message}</p>
            <pre className="max-h-96 overflow-auto rounded-md bg-slate-950 p-4 text-xs text-slate-100">
              {prettyJson(result.response_preview)}
            </pre>
          </section>
        ) : null}
      </div>
    </div>
  );
}

function Field({ label, children }: { label: string; children: ReactNode }) {
  return (
    <label className="block">
      <span className="mb-1 block text-xs font-semibold uppercase tracking-wide text-slate-500">{label}</span>
      {children}
    </label>
  );
}

function Info({ label, value }: { label: string; value: string }) {
  return (
    <div>
      <dt className="text-xs font-semibold uppercase tracking-wide text-slate-500">{label}</dt>
      <dd className="mt-1 break-words font-medium text-slate-900">{value}</dd>
    </div>
  );
}

function StepPanel({
  title,
  description,
  children,
}: {
  title: string;
  description: string;
  children: ReactNode;
}) {
  return (
    <div className="rounded-md border border-slate-200 bg-slate-50 p-4">
      <h3 className="text-sm font-semibold text-slate-900">{title}</h3>
      <p className="mb-3 mt-1 min-h-10 text-sm text-slate-600">{description}</p>
      {children}
    </div>
  );
}
