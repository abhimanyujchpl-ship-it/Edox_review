import { useEffect, useState } from "react";

import BuilderPageHero from "../components/common/BuilderPageHero";
import PanelCard from "../components/common/PanelCard";

const STORAGE_KEY = "builder_to_portal_settings";

type BuilderSettings = {
  allowInternalUrls: boolean;
  maxConcurrentRuns: number;
  maxOpenSessions: number;
  defaultExecutionTimeoutMs: number;
  autoCloseIdleSessionsMinutes: number;
};

const DEFAULT_SETTINGS: BuilderSettings = {
  allowInternalUrls: false,
  maxConcurrentRuns: 3,
  maxOpenSessions: 5,
  defaultExecutionTimeoutMs: 300000,
  autoCloseIdleSessionsMinutes: 20,
};

export default function BuilderSettingsPage() {
  const [settings, setSettings] = useState<BuilderSettings>(DEFAULT_SETTINGS);
  const [savedAt, setSavedAt] = useState<string | null>(null);

  useEffect(() => {
    const raw = localStorage.getItem(STORAGE_KEY);
    if (!raw) return;
    try {
      const parsed = JSON.parse(raw) as BuilderSettings;
      setSettings({ ...DEFAULT_SETTINGS, ...parsed });
    } catch {
      setSettings(DEFAULT_SETTINGS);
    }
  }, []);

  function persist() {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(settings));
    setSavedAt(new Date().toLocaleTimeString("en-IN"));
  }

  return (
    <div className="max-w-5xl space-y-5">
      <BuilderPageHero
        title="Builder Settings"
        description="Configure execution guardrails, concurrency ceilings, and session controls to keep automation runs stable and secure."
        chips={["Runtime Limits", "Security Defaults"]}
      />

      <PanelCard title="Execution Controls" subtitle="Global controls for run behavior">
        <div className="grid gap-3 md:grid-cols-2">
          <label className="space-y-1.5">
            <span className="block text-sm font-semibold text-slate-700">Max Concurrent Runs</span>
            <input
              type="number"
              min={1}
              value={settings.maxConcurrentRuns}
              onChange={(event) =>
                setSettings((prev) => ({ ...prev, maxConcurrentRuns: Number(event.target.value) }))
              }
              className="h-10 w-full rounded-xl border border-slate-200 bg-slate-50 px-3 text-sm text-slate-700 transition focus:border-sky-400 focus:bg-white focus:outline-none focus:ring-4 focus:ring-sky-100"
            />
          </label>
          <label className="space-y-1.5">
            <span className="block text-sm font-semibold text-slate-700">Max Open Sessions</span>
            <input
              type="number"
              min={1}
              value={settings.maxOpenSessions}
              onChange={(event) =>
                setSettings((prev) => ({ ...prev, maxOpenSessions: Number(event.target.value) }))
              }
              className="h-10 w-full rounded-xl border border-slate-200 bg-slate-50 px-3 text-sm text-slate-700 transition focus:border-sky-400 focus:bg-white focus:outline-none focus:ring-4 focus:ring-sky-100"
            />
          </label>
          <label className="space-y-1.5">
            <span className="block text-sm font-semibold text-slate-700">Default Timeout (ms)</span>
            <input
              type="number"
              min={1000}
              value={settings.defaultExecutionTimeoutMs}
              onChange={(event) =>
                setSettings((prev) => ({ ...prev, defaultExecutionTimeoutMs: Number(event.target.value) }))
              }
              className="h-10 w-full rounded-xl border border-slate-200 bg-slate-50 px-3 text-sm text-slate-700 transition focus:border-sky-400 focus:bg-white focus:outline-none focus:ring-4 focus:ring-sky-100"
            />
          </label>
          <label className="space-y-1.5">
            <span className="block text-sm font-semibold text-slate-700">Idle Session Auto Close (minutes)</span>
            <input
              type="number"
              min={1}
              value={settings.autoCloseIdleSessionsMinutes}
              onChange={(event) =>
                setSettings((prev) => ({
                  ...prev,
                  autoCloseIdleSessionsMinutes: Number(event.target.value),
                }))
              }
              className="h-10 w-full rounded-xl border border-slate-200 bg-slate-50 px-3 text-sm text-slate-700 transition focus:border-sky-400 focus:bg-white focus:outline-none focus:ring-4 focus:ring-sky-100"
            />
          </label>
        </div>
        <label className="mt-4 flex items-center gap-2 rounded-xl border border-slate-200 bg-slate-50 px-3 py-2.5 text-sm text-slate-700">
          <input
            type="checkbox"
            checked={settings.allowInternalUrls}
            onChange={(event) => setSettings((prev) => ({ ...prev, allowInternalUrls: event.target.checked }))}
          />
          Allow localhost / internal network URLs (admin only)
        </label>

        <div className="mt-3 flex items-center gap-2">
          <button
            type="button"
            onClick={persist}
            className="h-10 rounded-xl bg-slate-900 px-4 text-sm font-semibold text-white transition hover:bg-slate-800"
          >
            Save Settings
          </button>
          {savedAt ? <span className="text-sm text-slate-500">Saved at {savedAt}</span> : null}
        </div>
      </PanelCard>
    </div>
  );
}
