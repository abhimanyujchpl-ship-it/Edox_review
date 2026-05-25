import { Download } from "lucide-react";

type BrowserAutomationAgentDownloadProps = {
  compact?: boolean;
  className?: string;
};

const DEFAULT_DOWNLOAD_URL = "/api/automation-agent/download";

export default function BrowserAutomationAgentDownload({
  compact = false,
  className = "",
}: BrowserAutomationAgentDownloadProps) {
  const configuredUrl = String(import.meta.env.VITE_BROWSER_AUTOMATION_AGENT_DOWNLOAD_URL || "").trim();
  const href = configuredUrl || DEFAULT_DOWNLOAD_URL;

  return (
    <a
      href={href}
      download
      title="Download Browser Automation Agent"
      className={[
        "inline-flex h-8 shrink-0 items-center justify-center gap-1.5 rounded-lg border border-slate-200 bg-white px-2.5 text-xs font-medium text-slate-700 transition hover:bg-slate-50",
        className,
      ]
        .filter(Boolean)
        .join(" ")}
    >
      <Download className="h-3.5 w-3.5" aria-hidden="true" />
      <span>{compact ? "Agent" : "Browser Agent"}</span>
    </a>
  );
}
