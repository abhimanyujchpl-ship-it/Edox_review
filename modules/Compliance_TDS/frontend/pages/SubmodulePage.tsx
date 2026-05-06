import { useState } from "react";
import { PageCard, EmptyState, StatusPill } from "../components/Ui";
import { useAsyncData } from "../lib/useAsyncData";

type Action = {
  label: string;
  run: (input: string) => Promise<any>;
  placeholder: string;
  seed: string;
};

export default function SubmodulePage({ title, subtitle, loader, action, render }: {
  title: string;
  subtitle: string;
  loader: () => Promise<any>;
  action?: Action;
  render: (data: any) => JSX.Element;
}) {
  const [payload, setPayload] = useState(action?.seed || "");
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState("");
  const { loading, error, data, setData } = useAsyncData(loader, []);

  async function onRun() {
    if (!action) return;
    setBusy(true);
    setMsg("");
    try {
      const res = await action.run(payload);
      setMsg(res?.detail || "Saved");
      const fresh = await loader();
      setData(fresh);
    } catch (e: any) {
      setMsg(e?.response?.data?.detail || "Action failed");
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="space-y-3 animate-fade-up">
      <PageCard title={title} subtitle={subtitle} actions={<StatusPill label={loading ? "Loading" : "Ready"} tone={loading ? "amber" : "emerald"} />}>
        {error ? <div className="mb-3 rounded-lg border border-rose-200 bg-rose-50 p-3 text-xs text-rose-700">{typeof error === "string" ? error : JSON.stringify(error)}</div> : null}
        {msg ? <div className="mb-3 rounded-lg border border-cyan-200 bg-cyan-50 p-3 text-xs text-cyan-700">{msg}</div> : null}
        {action ? (
          <div className="mb-3 space-y-2">
            <textarea value={payload} onChange={(e) => setPayload(e.target.value)} placeholder={action.placeholder} className="min-h-[120px] w-full rounded-xl border border-slate-200 p-3 font-mono text-xs" />
            <button disabled={busy} onClick={onRun} className="rounded-lg bg-slate-900 px-3 py-2 text-xs text-white disabled:opacity-60">{busy ? "Processing..." : action.label}</button>
          </div>
        ) : null}
        {!data ? <EmptyState text="No data available yet." /> : render(data)}
      </PageCard>
    </div>
  );
}

