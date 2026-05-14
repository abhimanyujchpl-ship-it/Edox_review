import { useEffect, useState } from "react";
import { EmptyState, PageCard, StatusPill } from "../components/Ui";
import { tdsApi } from "../lib/api";

export default function ValidationSystemControlsPage() {
  const [loading, setLoading] = useState(false);
  const [running, setRunning] = useState(false);
  const [error, setError] = useState("");
  const [message, setMessage] = useState("");
  const [module, setModule] = useState("tds");
  const [pan, setPan] = useState("");
  const [vendor, setVendor] = useState("");
  const [section, setSection] = useState("");
  const [status, setStatus] = useState("");
  const [issueType, setIssueType] = useState("");
  const [recordKey, setRecordKey] = useState("");
  const [overrideReason, setOverrideReason] = useState("");
  const [chunkSize, setChunkSize] = useState(500);
  const [performance, setPerformance] = useState<any>(null);
  const [validations, setValidations] = useState<any[]>([]);
  const [audits, setAudits] = useState<any[]>([]);
  const [alerts, setAlerts] = useState<any[]>([]);
  const [rules, setRules] = useState<any[]>([]);
  const [ruleKey, setRuleKey] = useState("");
  const [ledgerKeyword, setLedgerKeyword] = useState("");

  async function load() {
    setLoading(true);
    setError("");
    try {
      const [v, a, al, p, ex] = await Promise.all([
        tdsApi.validationErrors({ module, pan: pan || undefined, vendor: vendor || undefined, section: section || undefined, status: status || undefined, issue_type: issueType || undefined, page_size: 100 }),
        tdsApi.auditLogs({ module, status: status || undefined, page_size: 100 }),
        tdsApi.systemAlerts({ pan: pan || undefined, vendor: vendor || undefined, section: section || undefined, status: status || undefined, page_size: 100 }),
        tdsApi.performanceStatus(),
        tdsApi.exclusionRules(),
      ]);
      setValidations(v?.rows || []);
      setAudits(a?.rows || []);
      setAlerts(al?.rows || []);
      setPerformance(p || {});
      setRules(ex?.rules || []);
    } catch (e: any) {
      setError(e?.response?.data?.detail || "Failed to load system controls");
    } finally {
      setLoading(false);
    }
  }

  useEffect(() => {
    load();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  async function runValidation() {
    setRunning(true);
    setMessage("");
    try {
      const res = await tdsApi.runSystemValidation(module, "processing", []);
      setMessage(`Validation run completed: ${res?.summary?.total_issues || 0} issues found.`);
      await load();
    } catch (e: any) {
      setError(e?.response?.data?.detail || "Validation run failed");
    } finally {
      setRunning(false);
    }
  }

  async function triggerBatch() {
    setRunning(true);
    try {
      await tdsApi.batchCompute(chunkSize, 1, 0);
      setMessage("Batch compute completed.");
      await load();
    } catch (e: any) {
      setError(e?.response?.data?.detail || "Batch compute failed");
    } finally {
      setRunning(false);
    }
  }

  return (
    <div className="space-y-4 animate-fade-up">
      <PageCard showAmountToggle={false} title="Validation & System Controls" subtitle="Validation engine, alerts, audit trail, exclusions, and performance controls" actions={<StatusPill label={loading || running ? "Busy" : "Live"} tone={loading || running ? "amber" : "emerald"} />}>
        {error ? <div className="mb-3 rounded-lg border border-rose-200 bg-rose-50 p-3 text-xs text-rose-700">{typeof error === "string" ? error : JSON.stringify(error)}</div> : null}
        {message ? <div className="mb-3 rounded-lg border border-emerald-200 bg-emerald-50 p-3 text-xs text-emerald-700">{typeof message === "string" ? message : JSON.stringify(message)}</div> : null}
        <div className="grid gap-2 sm:grid-cols-3 lg:grid-cols-7">
          <input value={module} onChange={(e) => setModule(e.target.value)} placeholder="Module" className="rounded-lg border border-slate-300 px-3 py-2 text-xs" />
          <input value={pan} onChange={(e) => setPan(e.target.value.toUpperCase())} placeholder="PAN" className="rounded-lg border border-slate-300 px-3 py-2 text-xs" />
          <input value={vendor} onChange={(e) => setVendor(e.target.value)} placeholder="Vendor" className="rounded-lg border border-slate-300 px-3 py-2 text-xs" />
          <input value={section} onChange={(e) => setSection(e.target.value.toUpperCase())} placeholder="Section" className="rounded-lg border border-slate-300 px-3 py-2 text-xs" />
          <input value={issueType} onChange={(e) => setIssueType(e.target.value)} placeholder="Issue type" className="rounded-lg border border-slate-300 px-3 py-2 text-xs" />
          <select value={status} onChange={(e) => setStatus(e.target.value)} className="rounded-lg border border-slate-300 px-3 py-2 text-xs"><option value="">Any status</option><option value="open">Open</option><option value="resolved">Resolved</option></select>
          <button onClick={load} className="rounded-lg border border-slate-300 bg-white px-3 py-2 text-xs hover:bg-slate-50">Refresh</button>
        </div>
        <div className="mt-3 flex flex-wrap gap-2">
          <button onClick={runValidation} disabled={running} className="rounded-lg bg-slate-900 px-3 py-2 text-xs text-white disabled:opacity-60">Run Validation</button>
          <input type="number" value={chunkSize} onChange={(e) => setChunkSize(Number(e.target.value) || 500)} className="w-24 rounded-lg border border-slate-300 px-3 py-2 text-xs" />
          <button onClick={triggerBatch} disabled={running} className="rounded-lg bg-cyan-700 px-3 py-2 text-xs text-white disabled:opacity-60">Run Batch Compute</button>
        </div>
      </PageCard>

      <PageCard showAmountToggle={false} title="Alert Dashboard" subtitle="Mismatch and validation alert monitoring">
        {!alerts.length ? <EmptyState text="No alerts for current filters." /> : <div className="overflow-auto rounded-xl border border-slate-200"><table className="min-w-full text-xs"><thead><tr className="bg-slate-50 text-left text-slate-500"><th className="px-2 py-2">Type</th><th className="px-2 py-2">Severity</th><th className="px-2 py-2">PAN</th><th className="px-2 py-2">Vendor</th><th className="px-2 py-2">Section</th><th className="px-2 py-2">Message</th><th className="px-2 py-2">Status</th></tr></thead><tbody>{alerts.map((row) => <tr key={row.id} className="border-t border-slate-100"><td className="px-2 py-2">{row.alert_type}</td><td className="px-2 py-2">{row.severity}</td><td className="px-2 py-2">{row.pan || "-"}</td><td className="px-2 py-2">{row.vendor || "-"}</td><td className="px-2 py-2">{row.section || "-"}</td><td className="px-2 py-2">{row.message}</td><td className="px-2 py-2">{row.status}</td></tr>)}</tbody></table></div>}
      </PageCard>

      <div className="grid gap-4 xl:grid-cols-2">
        <PageCard showAmountToggle={false} title="Validation Error Logs" subtitle="Missing PAN, section tagging, duplicates, challan mismatch and related issues">
          {!validations.length ? <EmptyState text="No validation errors found." /> : <div className="overflow-auto rounded-xl border border-slate-200"><table className="min-w-full text-xs"><thead><tr className="bg-slate-50 text-left text-slate-500"><th className="px-2 py-2">Issue</th><th className="px-2 py-2">Record</th><th className="px-2 py-2">PAN</th><th className="px-2 py-2">Vendor</th><th className="px-2 py-2">Section</th><th className="px-2 py-2">Status</th></tr></thead><tbody>{validations.map((row) => <tr key={row.id} className="border-t border-slate-100"><td className="px-2 py-2">{row.issue_type}</td><td className="px-2 py-2">{row.record_key}</td><td className="px-2 py-2">{row.pan || "-"}</td><td className="px-2 py-2">{row.vendor || "-"}</td><td className="px-2 py-2">{row.section || "-"}</td><td className="px-2 py-2">{row.status}</td></tr>)}</tbody></table></div>}
        </PageCard>

        <PageCard showAmountToggle={false} title="Audit Logs" subtitle="Uploads, manual overrides, approvals, and master data changes">
          {!audits.length ? <EmptyState text="No audit events available." /> : <div className="overflow-auto rounded-xl border border-slate-200"><table className="min-w-full text-xs"><thead><tr className="bg-slate-50 text-left text-slate-500"><th className="px-2 py-2">Event</th><th className="px-2 py-2">Module</th><th className="px-2 py-2">Actor</th><th className="px-2 py-2">Entity</th><th className="px-2 py-2">Status</th><th className="px-2 py-2">Time</th></tr></thead><tbody>{audits.map((row) => <tr key={row.id} className="border-t border-slate-100"><td className="px-2 py-2">{row.event_type}</td><td className="px-2 py-2">{row.module}</td><td className="px-2 py-2">{row.actor}</td><td className="px-2 py-2">{row.entity_key}</td><td className="px-2 py-2">{row.status}</td><td className="px-2 py-2">{row.created_at || "-"}</td></tr>)}</tbody></table></div>}
        </PageCard>
      </div>

      <div className="grid gap-4 xl:grid-cols-2">
        <PageCard showAmountToggle={false} title="Exclusion Controls" subtitle="Default non-TDS exclusion rules with manual override support">
          <div className="mb-2 grid gap-2 sm:grid-cols-3">
            <input value={ruleKey} onChange={(e) => setRuleKey(e.target.value)} placeholder="Rule key" className="rounded-lg border border-slate-300 px-3 py-2 text-xs" />
            <input value={ledgerKeyword} onChange={(e) => setLedgerKeyword(e.target.value)} placeholder="Ledger keyword" className="rounded-lg border border-slate-300 px-3 py-2 text-xs" />
            <button onClick={async () => { await tdsApi.saveExclusionRule({ rule_key: ruleKey, ledger_keyword: ledgerKeyword, default_excluded: true, allow_override: true, status: "active" }); setMessage("Exclusion rule saved."); await load(); }} className="rounded-lg border border-slate-300 bg-white px-3 py-2 text-xs hover:bg-slate-50">Save Rule</button>
          </div>
          {!rules.length ? <EmptyState text="No exclusion rules configured yet." /> : <div className="overflow-auto rounded-xl border border-slate-200"><table className="min-w-full text-xs"><thead><tr className="bg-slate-50 text-left text-slate-500"><th className="px-2 py-2">Rule</th><th className="px-2 py-2">Keyword</th><th className="px-2 py-2">Default Excluded</th><th className="px-2 py-2">Allow Override</th><th className="px-2 py-2">Status</th></tr></thead><tbody>{rules.map((row) => <tr key={row.id} className="border-t border-slate-100"><td className="px-2 py-2">{row.rule_key}</td><td className="px-2 py-2">{row.ledger_keyword}</td><td className="px-2 py-2">{row.default_excluded ? "Yes" : "No"}</td><td className="px-2 py-2">{row.allow_override ? "Yes" : "No"}</td><td className="px-2 py-2">{row.status}</td></tr>)}</tbody></table></div>}
        </PageCard>

        <PageCard showAmountToggle={false} title="Override Controls & Performance" subtitle="Manual include of excluded records and batch/system indicators">
          <div className="mb-2 grid gap-2 sm:grid-cols-3">
            <input value={recordKey} onChange={(e) => setRecordKey(e.target.value)} placeholder="Record key" className="rounded-lg border border-slate-300 px-3 py-2 text-xs" />
            <input value={overrideReason} onChange={(e) => setOverrideReason(e.target.value)} placeholder="Override reason" className="rounded-lg border border-slate-300 px-3 py-2 text-xs" />
            <button onClick={async () => { await tdsApi.applyExclusionOverride(recordKey, true, overrideReason || "Manual include requested"); setMessage("Override applied."); await load(); }} className="rounded-lg border border-slate-300 bg-white px-3 py-2 text-xs hover:bg-slate-50">Include Record</button>
          </div>
          <div className="grid gap-2 sm:grid-cols-2">
            <div className="rounded-xl border border-slate-200 bg-slate-50 p-3 text-xs">Transactions: <b>{performance?.dataset?.transactions || 0}</b></div>
            <div className="rounded-xl border border-slate-200 bg-slate-50 p-3 text-xs">Unique PANs: <b>{performance?.dataset?.unique_pans || 0}</b></div>
            <div className="rounded-xl border border-slate-200 bg-slate-50 p-3 text-xs">Avg Batch Duration (ms): <b>{performance?.processing?.avg_duration_ms || 0}</b></div>
            <div className="rounded-xl border border-slate-200 bg-slate-50 p-3 text-xs">System Load: <b>{performance?.processing?.system_load_indicator || "normal"}</b></div>
          </div>
        </PageCard>
      </div>
    </div>
  );
}


