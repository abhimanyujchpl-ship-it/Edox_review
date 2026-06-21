import { useState } from "react";
import { Download, Link2 } from "lucide-react";

import { useToast } from "../contexts/ToastContext";
import api from "../lib/api";

type BrowserAutomationAgentDownloadProps = {
  compact?: boolean;
  className?: string;
};

const DEFAULT_DOWNLOAD_URL = "/api/automation-agent/download";

export default function BrowserAutomationAgentDownload({
  compact = false,
  className = "",
}: BrowserAutomationAgentDownloadProps) {
  const toast = useToast();
  const [pairCode, setPairCode] = useState("");
  const [pairing, setPairing] = useState(false);
  const configuredUrl = String(import.meta.env.VITE_BROWSER_AUTOMATION_AGENT_DOWNLOAD_URL || "").trim();
  const href = configuredUrl || DEFAULT_DOWNLOAD_URL;

  async function pairAgent() {
    const normalizedCode = pairCode.trim().toUpperCase().replace(/[\s-]/g, "");
    if (!normalizedCode) return;
    setPairing(true);
    try {
      const response = await api.post("/automation-agent/pair/complete", { pair_code: normalizedCode });
      const agentId = String(response.data?.pairing?.agent_id || "browser agent");
      setPairCode("");
      toast.success(`${agentId} paired successfully.`);
    } catch (error: unknown) {
      const detail =
        (error as { response?: { data?: { detail?: string; message?: string } } })?.response?.data?.detail ||
        (error as { response?: { data?: { detail?: string; message?: string } } })?.response?.data?.message ||
        "Browser agent pairing failed.";
      toast.error(detail);
    } finally {
      setPairing(false);
    }
  }

  return (
    <div className={["flex shrink-0 items-center gap-2", className].filter(Boolean).join(" ")}>
      <a
        href={href}
        download
        title="Download Java Browser Automation Agent"
        className="inline-flex h-8 shrink-0 items-center justify-center gap-1.5 rounded-lg border border-slate-200 bg-white px-2.5 text-xs font-medium text-slate-700 transition hover:bg-slate-50"
      >
        <Download className="h-3.5 w-3.5" aria-hidden="true" />
        <span>{compact ? "Agent" : "Java Agent"}</span>
      </a>
      <input
        value={pairCode}
        onChange={(event) => setPairCode(event.target.value.toUpperCase())}
        onKeyDown={(event) => {
          if (event.key === "Enter") void pairAgent();
        }}
        placeholder="Pair code"
        aria-label="Browser agent pair code"
        maxLength={12}
        className="h-8 w-28 rounded-lg border border-slate-200 bg-white px-2 text-xs font-medium uppercase tracking-normal text-slate-700 outline-none transition placeholder:normal-case placeholder:text-slate-400 focus:border-primary-300 focus:ring-2 focus:ring-primary-100"
      />
      <button
        type="button"
        onClick={() => void pairAgent()}
        disabled={pairing || !pairCode.trim()}
        title="Pair Browser Automation Agent"
        className="inline-flex h-8 shrink-0 items-center justify-center gap-1.5 rounded-lg border border-slate-200 bg-white px-2.5 text-xs font-medium text-slate-700 transition hover:bg-slate-50 disabled:cursor-not-allowed disabled:opacity-50"
      >
        <Link2 className="h-3.5 w-3.5" aria-hidden="true" />
        <span>{pairing ? "Pairing" : "Pair"}</span>
      </button>
    </div>
  );
}
