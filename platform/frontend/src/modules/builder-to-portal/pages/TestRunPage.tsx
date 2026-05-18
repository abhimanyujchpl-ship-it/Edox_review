import { useEffect, useMemo, useState } from "react";
import { PauseCircle, PlayCircle, StopCircle } from "lucide-react";

import { useToast } from "../../../contexts/ToastContext";
import { builderToPortalApi } from "../api/builderToPortalApi";
import { RUN_STATUS_META } from "../constants/builderCatalog";
import BuilderPageHero from "../components/common/BuilderPageHero";
import PanelCard from "../components/common/PanelCard";
import StatusBadge from "../components/common/StatusBadge";
import RunTimeline from "../components/runtime/RunTimeline";
import type { BuilderOutput, BuilderPortal, BuilderWorkflow, BuilderWorkflowRun } from "../types/builderTypes";
import { formatDurationMs } from "../utils/formatters";

type RuntimeFormState = {
  runtimeInputsJson: string;
  username: string;
  password: string;
  headlessMode: boolean;
  debugMode: boolean;
  manualInterventionMode: boolean;
  consentAuthorizedAccess: boolean;
  consentPortalTerms: boolean;
  consentManualChallenge: boolean;
  consentNote: string;
};

const INITIAL_RUNTIME_STATE: RuntimeFormState = {
  runtimeInputsJson: "{\n  \"assessment_year\": \"2025-26\"\n}",
  username: "",
  password: "",
  headlessMode: true,
  debugMode: false,
  manualInterventionMode: false,
  consentAuthorizedAccess: false,
  consentPortalTerms: false,
  consentManualChallenge: false,
  consentNote: "",
};

function isLikelyGovernmentPortal(portal: BuilderPortal | null): boolean {
  if (!portal) return false;
  const combined = `${portal.name} ${portal.code} ${portal.base_url} ${portal.login_url || ""}`.toLowerCase();
  return (
    combined.includes(".gov") ||
    combined.includes(".nic.in") ||
    combined.includes("incometax.gov.in") ||
    combined.includes("tdscpc.gov.in") ||
    combined.includes("government") ||
    combined.includes("govt") ||
    combined.includes("traces")
  );
}

export default function TestRunPage() {
  const { success, error: showError } = useToast();
  const [portals, setPortals] = useState<BuilderPortal[]>([]);
  const [workflows, setWorkflows] = useState<BuilderWorkflow[]>([]);
  const [selectedPortalId, setSelectedPortalId] = useState<number | null>(null);
  const [selectedWorkflowId, setSelectedWorkflowId] = useState<number | null>(null);
  const [runtimeState, setRuntimeState] = useState<RuntimeFormState>(INITIAL_RUNTIME_STATE);
  const [currentRun, setCurrentRun] = useState<BuilderWorkflowRun | null>(null);
  const [logs, setLogs] = useState<Awaited<ReturnType<typeof builderToPortalApi.listRunLogs>>>([]);
  const [outputs, setOutputs] = useState<BuilderOutput[]>([]);
  const [running, setRunning] = useState(false);

  const selectedPortal = useMemo(
    () => portals.find((portal) => portal.id === selectedPortalId) || null,
    [portals, selectedPortalId]
  );

  const governmentPortal = useMemo(
    () => isLikelyGovernmentPortal(selectedPortal),
    [selectedPortal]
  );

  const manualCheckpointDetected = useMemo(() => {
    if (!running) return false;
    return logs.some((logItem) => {
      const message = String(logItem.message || "").toLowerCase();
      const challenge = String(logItem.details?.challenge || "").toLowerCase();
      return (
        message.includes("continue automation") ||
        message.includes("manual pause") ||
        message.includes("captcha") ||
        message.includes("otp") ||
        challenge === "captcha_required" ||
        challenge === "otp_required"
      );
    });
  }, [logs, running]);

  async function loadPortals() {
    const list = await builderToPortalApi.listPortals();
    setPortals(list);
    if (!selectedPortalId && list[0]) {
      setSelectedPortalId(list[0].id);
    }
  }

  async function loadWorkflows(portalId: number) {
    const list = await builderToPortalApi.listWorkflows(portalId);
    setWorkflows(list);
    if (!selectedWorkflowId && list[0]) setSelectedWorkflowId(list[0].id);
  }

  async function loadRunDetails(runId: number) {
    const [runDetails, runLogs, runOutputs] = await Promise.all([
      builderToPortalApi.getRun(runId),
      builderToPortalApi.listRunLogs(runId),
      builderToPortalApi.listRunOutputs(runId),
    ]);
    setCurrentRun(runDetails.run);
    setLogs(runLogs);
    setOutputs(runOutputs);
    if (runDetails.run.status !== "running" && runDetails.run.status !== "queued") {
      setRunning(false);
    }
  }

  useEffect(() => {
    void (async () => {
      try {
        await loadPortals();
      } catch (loadError) {
        showError(loadError instanceof Error ? loadError.message : "Failed to load portals");
      }
    })();
  }, []);

  useEffect(() => {
    if (!selectedPortalId) return;
    void (async () => {
      try {
        await loadWorkflows(selectedPortalId);
      } catch (loadError) {
        showError(loadError instanceof Error ? loadError.message : "Failed to load workflows");
      }
    })();
  }, [selectedPortalId]);

  useEffect(() => {
    if (!selectedPortal) return;
    if (governmentPortal) {
      setRuntimeState((prev) => ({
        ...prev,
        headlessMode: false,
        manualInterventionMode: true,
      }));
    }
  }, [selectedPortal?.id, governmentPortal]);

  useEffect(() => {
    if (!currentRun || !running) return;
    const timer = window.setInterval(() => {
      void loadRunDetails(currentRun.id);
    }, 2000);
    return () => window.clearInterval(timer);
  }, [currentRun, running]);

  const runStatusMeta = useMemo(() => {
    if (!currentRun) return null;
    return RUN_STATUS_META[currentRun.status] || RUN_STATUS_META.queued;
  }, [currentRun]);

  async function startRun() {
    if (!selectedWorkflowId) {
      showError("Select workflow first.");
      return;
    }

    let runtimeInputs: Record<string, string> = {};
    try {
      runtimeInputs = JSON.parse(runtimeState.runtimeInputsJson) as Record<string, string>;
    } catch {
      showError("Runtime inputs must be valid JSON.");
      return;
    }

    if (
      governmentPortal &&
      (!runtimeState.consentAuthorizedAccess ||
        !runtimeState.consentPortalTerms ||
        !runtimeState.consentManualChallenge)
    ) {
      showError("Government portal run requires all compliance consent checkboxes.");
      return;
    }

    try {
      setRunning(true);
      const run = await builderToPortalApi.runWorkflow(selectedWorkflowId, {
        runtime_inputs: runtimeInputs,
        credentials: {
          username: runtimeState.username || undefined,
          password: runtimeState.password || undefined,
        },
        headless_mode: runtimeState.headlessMode,
        debug_mode: runtimeState.debugMode,
        manual_intervention_mode: runtimeState.manualInterventionMode,
        compliance_consent: {
          authorized_access_confirmed: runtimeState.consentAuthorizedAccess,
          portal_terms_accepted: runtimeState.consentPortalTerms,
          manual_challenge_acknowledged: runtimeState.consentManualChallenge,
          note: runtimeState.consentNote || undefined,
        },
      });
      setCurrentRun(run);
      await loadRunDetails(run.id);
      success(`Run #${run.id} started.`);
    } catch (runError) {
      setRunning(false);
      showError(runError instanceof Error ? runError.message : "Failed to start run");
    }
  }

  async function continueRun() {
    if (!currentRun) return;
    try {
      await builderToPortalApi.continueRun(currentRun.id);
      success("Continue signal sent. Complete portal challenge if pending.");
      await loadRunDetails(currentRun.id);
    } catch (runError) {
      showError(runError instanceof Error ? runError.message : "Failed to continue run");
    }
  }

  async function cancelRun() {
    if (!currentRun) return;
    try {
      await builderToPortalApi.cancelRun(currentRun.id);
      success("Run cancellation requested.");
      await loadRunDetails(currentRun.id);
    } catch (runError) {
      showError(runError instanceof Error ? runError.message : "Failed to cancel run");
    }
  }

  return (
    <div className="max-w-7xl space-y-5">
      <BuilderPageHero
        title="Test Run"
        description="Execute workflows with runtime inputs, pause for manual captcha/OTP, and continue only in the authenticated user session."
        chips={["Live Monitoring", "Manual Intervention", "Audit-Friendly"]}
      />

      <div className="grid gap-4 xl:grid-cols-[410px_minmax(0,1fr)]">
        <PanelCard title="Run Configuration" subtitle="Portal + workflow + runtime context">
          <div className="space-y-3">
            <label className="block space-y-1.5">
              <span className="block text-[11px] font-semibold uppercase tracking-wide text-slate-500">Portal</span>
              <select
                value={selectedPortalId ?? ""}
                onChange={(event) => setSelectedPortalId(event.target.value ? Number(event.target.value) : null)}
                className="h-10 w-full rounded-xl border border-slate-200 bg-slate-50 px-3 text-sm text-slate-700 transition focus:border-sky-400 focus:bg-white focus:outline-none focus:ring-4 focus:ring-sky-100"
              >
                <option value="">Select portal</option>
                {portals.map((portalItem) => (
                  <option key={portalItem.id} value={portalItem.id}>
                    {portalItem.name}
                  </option>
                ))}
              </select>
            </label>

            {governmentPortal ? (
              <p className="rounded-xl border border-amber-200 bg-amber-50 px-3 py-2 text-xs text-amber-800">
                Government portal detected. Visible browser and manual intervention mode are recommended and auto-enabled.
              </p>
            ) : null}

            <label className="block space-y-1.5">
              <span className="block text-[11px] font-semibold uppercase tracking-wide text-slate-500">
                Workflow
              </span>
              <select
                value={selectedWorkflowId ?? ""}
                onChange={(event) => setSelectedWorkflowId(event.target.value ? Number(event.target.value) : null)}
                className="h-10 w-full rounded-xl border border-slate-200 bg-slate-50 px-3 text-sm text-slate-700 transition focus:border-sky-400 focus:bg-white focus:outline-none focus:ring-4 focus:ring-sky-100"
              >
                <option value="">Select workflow</option>
                {workflows.map((workflowItem) => (
                  <option key={workflowItem.id} value={workflowItem.id}>
                    {workflowItem.name}
                  </option>
                ))}
              </select>
            </label>

            <label className="block space-y-1.5">
              <span className="block text-[11px] font-semibold uppercase tracking-wide text-slate-500">
                Runtime Inputs (JSON)
              </span>
              <textarea
                value={runtimeState.runtimeInputsJson}
                onChange={(event) =>
                  setRuntimeState((prev) => ({ ...prev, runtimeInputsJson: event.target.value }))
                }
                className="min-h-[150px] w-full rounded-xl border border-slate-200 bg-slate-50 px-3 py-2.5 font-mono text-sm text-slate-700 transition focus:border-sky-400 focus:bg-white focus:outline-none focus:ring-4 focus:ring-sky-100"
              />
            </label>

            <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
              <label className="block space-y-1.5">
                <span className="block text-[11px] font-semibold uppercase tracking-wide text-slate-500">
                  Username
                </span>
                <input
                  value={runtimeState.username}
                  onChange={(event) => setRuntimeState((prev) => ({ ...prev, username: event.target.value }))}
                  className="h-10 w-full rounded-xl border border-slate-200 bg-slate-50 px-3 text-sm text-slate-700 transition focus:border-sky-400 focus:bg-white focus:outline-none focus:ring-4 focus:ring-sky-100"
                />
              </label>
              <label className="block space-y-1.5">
                <span className="block text-[11px] font-semibold uppercase tracking-wide text-slate-500">
                  Password
                </span>
                <input
                  type="password"
                  value={runtimeState.password}
                  onChange={(event) => setRuntimeState((prev) => ({ ...prev, password: event.target.value }))}
                  className="h-10 w-full rounded-xl border border-slate-200 bg-slate-50 px-3 text-sm text-slate-700 transition focus:border-sky-400 focus:bg-white focus:outline-none focus:ring-4 focus:ring-sky-100"
                />
              </label>
            </div>

            <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
              <label className="flex items-center gap-2 rounded-xl border border-slate-200 bg-slate-50 px-3 py-2.5 text-sm text-slate-700">
                <input
                  type="checkbox"
                  checked={runtimeState.headlessMode}
                  onChange={(event) => setRuntimeState((prev) => ({ ...prev, headlessMode: event.target.checked }))}
                />
                Headless Mode
              </label>
              <label className="flex items-center gap-2 rounded-xl border border-slate-200 bg-slate-50 px-3 py-2.5 text-sm text-slate-700">
                <input
                  type="checkbox"
                  checked={runtimeState.debugMode}
                  onChange={(event) => setRuntimeState((prev) => ({ ...prev, debugMode: event.target.checked }))}
                />
                Debug Mode
              </label>
            </div>

            <label className="flex items-center gap-2 rounded-xl border border-slate-200 bg-slate-50 px-3 py-2.5 text-sm text-slate-700">
              <input
                type="checkbox"
                checked={runtimeState.manualInterventionMode}
                onChange={(event) =>
                  setRuntimeState((prev) => ({ ...prev, manualInterventionMode: event.target.checked }))
                }
              />
              Manual Intervention Mode (captcha/OTP/DSC checkpoints)
            </label>

            <div className="rounded-xl border border-slate-200 bg-slate-50 p-3">
              <p className="text-xs font-semibold uppercase tracking-wide text-slate-600">Compliance Consent</p>
              <div className="mt-2 space-y-2">
                <label className="flex items-center gap-2 text-sm text-slate-700">
                  <input
                    type="checkbox"
                    checked={runtimeState.consentAuthorizedAccess}
                    onChange={(event) =>
                      setRuntimeState((prev) => ({ ...prev, consentAuthorizedAccess: event.target.checked }))
                    }
                  />
                  I am an authorized user for this portal/account.
                </label>
                <label className="flex items-center gap-2 text-sm text-slate-700">
                  <input
                    type="checkbox"
                    checked={runtimeState.consentPortalTerms}
                    onChange={(event) =>
                      setRuntimeState((prev) => ({ ...prev, consentPortalTerms: event.target.checked }))
                    }
                  />
                  I will follow portal terms, rate limits, and download restrictions.
                </label>
                <label className="flex items-center gap-2 text-sm text-slate-700">
                  <input
                    type="checkbox"
                    checked={runtimeState.consentManualChallenge}
                    onChange={(event) =>
                      setRuntimeState((prev) => ({ ...prev, consentManualChallenge: event.target.checked }))
                    }
                  />
                  I will manually complete captcha/OTP/MFA when prompted.
                </label>
                <input
                  value={runtimeState.consentNote}
                  onChange={(event) => setRuntimeState((prev) => ({ ...prev, consentNote: event.target.value }))}
                  placeholder="Optional audit note (ticket ID, reason, etc.)"
                  className="h-10 w-full rounded-xl border border-slate-200 bg-white px-3 text-sm text-slate-700 transition focus:border-sky-400 focus:outline-none focus:ring-4 focus:ring-sky-100"
                />
              </div>
            </div>

            <div className="flex flex-wrap items-center gap-2">
              <button
                type="button"
                onClick={() => void startRun()}
                disabled={running}
                className="inline-flex h-10 items-center gap-1.5 rounded-xl bg-slate-900 px-4 text-sm font-semibold text-white transition hover:bg-slate-800 disabled:opacity-60"
              >
                <PlayCircle className="h-4 w-4" />
                Start Run
              </button>
              <button
                type="button"
                onClick={() => void continueRun()}
                disabled={!running || !currentRun}
                className="inline-flex h-10 items-center gap-1.5 rounded-xl border border-slate-200 bg-white px-4 text-sm font-semibold text-slate-600 transition hover:border-sky-200 hover:bg-sky-50 hover:text-sky-700 disabled:opacity-60"
              >
                <PauseCircle className="h-4 w-4" />
                Continue Automation
              </button>
              <button
                type="button"
                onClick={() => void cancelRun()}
                disabled={!running || !currentRun}
                className="inline-flex h-10 items-center gap-1.5 rounded-xl border border-slate-200 bg-white px-4 text-sm font-semibold text-slate-600 transition hover:border-red-200 hover:bg-red-50 hover:text-red-600 disabled:opacity-60"
              >
                <StopCircle className="h-4 w-4" />
                Cancel
              </button>
            </div>
          </div>
        </PanelCard>

        <div className="space-y-4">
          <PanelCard title="Live Status" subtitle="Current execution state and progress">
            {currentRun ? (
              <div className="space-y-3">
                <div className="flex items-center gap-2">
                  <StatusBadge label={`RUN #${currentRun.id}`} tone="slate" />
                  <StatusBadge label={runStatusMeta?.label || currentRun.status} tone={runStatusMeta?.tone || "slate"} />
                </div>
                <p className="text-sm text-slate-600">
                  Duration: {formatDurationMs(currentRun.duration_ms)}
                </p>
                {manualCheckpointDetected ? (
                  <p className="text-sm text-amber-700">
                    Manual checkpoint detected. Complete portal challenge and click "Continue Automation".
                  </p>
                ) : null}
                {currentRun.error_message ? (
                  <p className="text-sm text-red-600">Error: {currentRun.error_message}</p>
                ) : null}
              </div>
            ) : (
              <p className="text-sm text-slate-500">No run selected.</p>
            )}
          </PanelCard>

          <PanelCard title="Run Timeline" subtitle="Step-by-step logs and retry visibility">
            <RunTimeline logs={logs} />
          </PanelCard>

          <PanelCard title="Extracted Outputs" subtitle="Tables, text, and download payloads">
            <div className="space-y-3">
              {outputs.map((outputItem) => (
                <div key={outputItem.id} className="rounded-xl border border-slate-200 bg-slate-50/60 p-3">
                  <p className="text-sm font-semibold text-slate-800">
                    {outputItem.output_key} ({outputItem.output_type})
                  </p>
                  {outputItem.output_value ? (
                    <pre className="mt-2 overflow-auto rounded-lg border border-slate-200 bg-white p-2.5 text-xs text-slate-700">
                      {JSON.stringify(outputItem.output_value, null, 2)}
                    </pre>
                  ) : (
                    <p className="mt-1 text-sm text-slate-500">No inline value.</p>
                  )}
                </div>
              ))}
              {outputs.length === 0 ? (
                <p className="rounded-xl border border-dashed border-slate-300 bg-slate-50 p-3 text-sm text-slate-500">
                  No outputs captured yet.
                </p>
              ) : null}
            </div>
          </PanelCard>
        </div>
      </div>
    </div>
  );
}
