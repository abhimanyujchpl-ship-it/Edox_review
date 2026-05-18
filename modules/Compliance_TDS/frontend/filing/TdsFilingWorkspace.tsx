import { useEffect, useMemo, useRef, useState } from "react";
import { tdsFilingApi } from "./api";
import { tdsApi } from "../lib/api";
import { FILING_TABS, FINANCIAL_YEAR_OPTIONS, FORM_TYPES, QUARTERS, RETURN_TYPES } from "./constants";
import type { DashboardResponse, FilingManifest, FilingSetup } from "./types";
import DashboardPanel from "./components/DashboardPanel";
import EntityManagerPanel from "./components/EntityManagerPanel";
import ValidationPanel from "./components/ValidationPanel";
import GenerationPanel from "./components/GenerationPanel";
import CorrectionPanel from "./components/CorrectionPanel";
import ReportsPanel from "./components/ReportsPanel";
import FormsPanel from "./components/FormsPanel";
import StatusBadge from "./components/StatusBadge";
import "./tds-filing.css";

const defaultSetupForm = {
  filing_id: "",
  financial_year: "2025-26",
  quarter: "Q1",
  form_type: "24Q" as "24Q" | "26Q",
  return_type: "Original" as "Original" | "Correction",
  token_number: "",
  previous_token_number: "",
  correction_sequence: 0,
};

const PAN_REGEX = /^[A-Z]{5}[0-9]{4}[A-Z]$/;
const TAN_REGEX = /^[A-Z]{4}[0-9]{5}[A-Z]$/;

function pickFirst(payload: Record<string, unknown>, keys: string[], fallback = ""): string {
  for (const key of keys) {
    const value = payload?.[key];
    if (value !== undefined && value !== null) {
      const text = String(value).trim();
      if (text) return text;
    }
  }
  return fallback;
}

function selectedEntityIdFromStorage(): number | undefined {
  if (typeof window === "undefined") return undefined;
  const value = Number(window.localStorage.getItem("selected_company_id") || "0");
  return Number.isFinite(value) && value > 0 ? value : undefined;
}

export default function TdsFilingWorkspace() {
  const [tab, setTab] = useState<(typeof FILING_TABS)[number]["key"]>("dashboard");
  const [manifest, setManifest] = useState<FilingManifest | null>(null);
  const [setups, setSetups] = useState<FilingSetup[]>([]);
  const [activeFilingId, setActiveFilingId] = useState("");
  const [dashboard, setDashboard] = useState<DashboardResponse | null>(null);
  const [setupForm, setSetupForm] = useState(defaultSetupForm);
  const [statusToUpdate, setStatusToUpdate] = useState("Filed");
  const [statusNotes, setStatusNotes] = useState("");
  const [history, setHistory] = useState<{ imports: any[]; exports: any[]; audit: any[] }>({
    imports: [],
    exports: [],
    audit: [],
  });
  const [message, setMessage] = useState<{ type: "success" | "error" | "info"; text: string } | null>(null);
  const [loading, setLoading] = useState(false);
  const [syncingDeductors, setSyncingDeductors] = useState(false);
  const [syncingVendors, setSyncingVendors] = useState(false);
  const [vendorSyncVersion, setVendorSyncVersion] = useState(0);
  const autoVendorSyncByFilingRef = useRef<Record<string, boolean>>({});

  const activeSetup = useMemo(
    () => setups.find((item) => item.filing_id === activeFilingId) || null,
    [setups, activeFilingId],
  );

  async function loadManifest() {
    try {
      const data = await tdsFilingApi.manifest();
      setManifest(data);
      if (data.filing_statuses.length > 0) {
        setStatusToUpdate(data.filing_statuses[Math.min(6, data.filing_statuses.length - 1)]);
      }
    } catch (error: any) {
      setMessage({ type: "error", text: error?.response?.data?.detail || "Unable to load filing manifest" });
    }
  }

  async function loadSetups() {
    try {
      const data = await tdsFilingApi.listSetups();
      const rows = data.rows || [];
      setSetups(rows);
      if (!activeFilingId && rows.length > 0) {
        setActiveFilingId(rows[0].filing_id);
      }
    } catch (error: any) {
      setMessage({ type: "error", text: error?.response?.data?.detail || "Unable to load filing setups" });
    }
  }

  async function loadDashboard(filingId: string) {
    if (!filingId) {
      setDashboard(null);
      return;
    }
    setLoading(true);
    try {
      const data = await tdsFilingApi.dashboard(filingId);
      setDashboard(data);
      const [importsRes, exportsRes, auditRes] = await Promise.all([
        tdsFilingApi.importHistory({ filing_id: filingId }),
        tdsFilingApi.exportHistory({ filing_id: filingId }),
        tdsFilingApi.auditHistory({ filing_id: filingId }),
      ]);
      setHistory({
        imports: importsRes.rows || [],
        exports: exportsRes.rows || [],
        audit: auditRes.rows || [],
      });
    } catch (error: any) {
      setMessage({ type: "error", text: error?.response?.data?.detail || "Unable to load filing dashboard" });
    } finally {
      setLoading(false);
    }
  }

  useEffect(() => {
    loadManifest();
    loadSetups();
  }, []);

  useEffect(() => {
    if (activeFilingId) {
      loadDashboard(activeFilingId);
    }
  }, [activeFilingId]);

  useEffect(() => {
    if (!activeFilingId || tab !== "26q") {
      return;
    }
    if (syncingVendors) {
      return;
    }
    syncVendorsFromDeducteeMaster({ silent: true });
  }, [tab, activeFilingId]);

  async function saveSetup() {
    try {
      await tdsFilingApi.saveSetup(setupForm);
      setMessage({ type: "success", text: "Filing setup saved" });
      setSetupForm(defaultSetupForm);
      loadSetups();
    } catch (error: any) {
      setMessage({ type: "error", text: error?.response?.data?.detail || "Filing setup save failed" });
    }
  }

  async function archiveSetup(filingId: string) {
    if (!confirm(`Archive setup ${filingId}?`)) {
      return;
    }
    try {
      await tdsFilingApi.archiveSetup(filingId);
      setMessage({ type: "success", text: "Filing setup archived" });
      if (activeFilingId === filingId) {
        setActiveFilingId("");
        setDashboard(null);
      }
      loadSetups();
    } catch (error: any) {
      setMessage({ type: "error", text: error?.response?.data?.detail || "Archive failed" });
    }
  }

  async function updateStatus() {
    if (!activeFilingId) {
      setMessage({ type: "info", text: "Select filing setup first" });
      return;
    }
    try {
      await tdsFilingApi.updateStatus(activeFilingId, statusToUpdate, statusNotes);
      setMessage({ type: "success", text: `Status updated to ${statusToUpdate}` });
      setStatusNotes("");
      loadSetups();
      loadDashboard(activeFilingId);
    } catch (error: any) {
      setMessage({ type: "error", text: error?.response?.data?.detail || "Status update failed" });
    }
  }


  async function syncDeductorsFromMaster() {
    if (!activeFilingId) {
      setMessage({ type: "info", text: "Select filing setup first" });
      return;
    }
    setSyncingDeductors(true);
    try {
      const entityId = selectedEntityIdFromStorage();
      const res = await tdsApi.listMaster("deductor", { entity_id: entityId, status: "active" });
      const sourceRows = (res?.rows || []).filter((row: any) => String(row?.status || "").toLowerCase() !== "deleted");
      if (sourceRows.length === 0) {
        setMessage({ type: "info", text: "No active Deductor Master rows found in Masters & Config." });
        return;
      }

      let skippedInvalid = 0;
      const mappedRows = sourceRows
        .map((row: any) => {
          const payload = (row?.payload || {}) as Record<string, unknown>;
          const tan = pickFirst(payload, ["tan", "deductor_tan", "deductorTan"], String(row?.record_key || "")).toUpperCase();
          const pan = pickFirst(payload, ["pan", "deductor_pan"], "").toUpperCase();
          const deductorName = pickFirst(payload, ["deductor_name", "name", "name_as_per_department", "nameAsPerDepartment"]);
          const deductorType = pickFirst(payload, ["deductor_type", "deductorType"]);
          const responsibleName = pickFirst(payload, ["responsible_person_name", "authorized_name", "authorizedName"], "");
          const responsiblePan = pickFirst(payload, ["responsible_person_pan", "authorized_pan"], pan).toUpperCase();

          if (
            !TAN_REGEX.test(tan)
            || !PAN_REGEX.test(pan)
            || !PAN_REGEX.test(responsiblePan)
            || !deductorName
            || !deductorType
            || !responsibleName
          ) {
            skippedInvalid += 1;
            return null;
          }

          return {
            tan,
            pan,
            deductor_name: deductorName,
            deductor_type: deductorType,
            address: pickFirst(payload, ["address"]),
            state: pickFirst(payload, ["state"]),
            pincode: pickFirst(payload, ["pincode", "pin_code", "pinCode"]),
            email: pickFirst(payload, ["email"]),
            mobile: pickFirst(payload, ["mobile", "phone_number", "phoneNumber", "authorized_mobile"]),
            responsible_person_name: responsibleName,
            responsible_person_pan: responsiblePan,
            responsible_person_designation: pickFirst(payload, ["responsible_person_designation", "authorized_designation", "authorizedDesignation"]),
          };
        })
        .filter(Boolean) as Record<string, unknown>[];

      if (mappedRows.length === 0) {
        setMessage({ type: "error", text: "No valid Deductor Master rows found for filing sync." });
        return;
      }

      const result = await tdsFilingApi.bulkSaveEntity("deductors", {
        filing_id: activeFilingId,
        rows: mappedRows,
        replace_existing: true,
      });
      await loadDashboard(activeFilingId);

      const savedRows = Number(result?.saved_rows || 0);
      const errorRows = Number(result?.error_rows || 0);
      const skippedText = skippedInvalid > 0 ? ` Skipped ${skippedInvalid} invalid row(s).` : "";
      const baseText = `Deductor sync complete. Saved ${savedRows} row(s).`;
      const errorText = errorRows > 0 ? ` ${errorRows} row(s) failed filing validation.` : "";
      setMessage({ type: errorRows > 0 ? "info" : "success", text: `${baseText}${errorText}${skippedText}` });
    } catch (error: any) {
      setMessage({ type: "error", text: error?.response?.data?.detail || "Failed to sync deductor master" });
    } finally {
      setSyncingDeductors(false);
    }
  }

  async function syncVendorsFromDeducteeMaster(options?: { silent?: boolean; force?: boolean }) {
    const silent = Boolean(options?.silent);
    const force = Boolean(options?.force);
    if (!activeFilingId) {
      if (!silent) {
        setMessage({ type: "info", text: "Select filing setup first" });
      }
      return;
    }
    if (!force && autoVendorSyncByFilingRef.current[activeFilingId]) {
      return;
    }
    setSyncingVendors(true);
    try {
      const entityId = selectedEntityIdFromStorage();
      const res = await tdsApi.listMaster("deductee", { entity_id: entityId, status: "active" });
      const sourceRows = (res?.rows || []).filter((row: any) => String(row?.status || "").toLowerCase() !== "deleted");
      if (sourceRows.length === 0) {
        autoVendorSyncByFilingRef.current[activeFilingId] = true;
        if (!silent) {
          setMessage({ type: "info", text: "No active Deductee Master rows found in Masters & Config." });
        }
        return;
      }

      let skippedInvalid = 0;
      const mappedRows = sourceRows
        .map((row: any) => {
          const payload = (row?.payload || {}) as Record<string, unknown>;
          const pan = pickFirst(payload, ["pan"], "").toUpperCase();
          const vendorCode = pickFirst(payload, ["vendor_code", "vendor_key", "deductee_id"], String(row?.record_key || "")).toUpperCase();
          const vendorName = pickFirst(payload, ["vendor_name", "name", "deductee_name"]);
          const sectionApplicability = pickFirst(payload, ["section_applicability", "section_code", "default_section"], "194C");
          if (!vendorCode || !vendorName || !PAN_REGEX.test(pan) || !sectionApplicability) {
            skippedInvalid += 1;
            return null;
          }
          return {
            vendor_code: vendorCode,
            vendor_name: vendorName,
            pan,
            address: pickFirst(payload, ["address"]),
            email: pickFirst(payload, ["email"]),
            mobile: pickFirst(payload, ["mobile", "phone_number", "phoneNumber"]),
            residential_status: pickFirst(payload, ["residential_status"], "Resident"),
            section_applicability: sectionApplicability,
            lower_deduction_certificate_details: pickFirst(payload, ["lower_deduction_certificate_details", "lower_deduction_certificate", "certificate_number"]),
          };
        })
        .filter(Boolean) as Record<string, unknown>[];

      if (mappedRows.length === 0) {
        if (!silent) {
          setMessage({ type: "error", text: "No valid Deductee Master rows found for vendor sync." });
        }
        return;
      }

      const result = await tdsFilingApi.bulkSaveEntity("vendors", {
        filing_id: activeFilingId,
        rows: mappedRows,
        replace_existing: true,
      });
      autoVendorSyncByFilingRef.current[activeFilingId] = true;
      setVendorSyncVersion((prev) => prev + 1);
      await loadDashboard(activeFilingId);

      const savedRows = Number(result?.saved_rows || 0);
      const errorRows = Number(result?.error_rows || 0);
      const skippedText = skippedInvalid > 0 ? ` Skipped ${skippedInvalid} invalid row(s).` : "";
      const baseText = `Deductee -> Vendor sync complete. Saved ${savedRows} row(s).`;
      const errorText = errorRows > 0 ? ` ${errorRows} row(s) failed filing validation.` : "";
      if (!silent) {
        setMessage({ type: errorRows > 0 ? "info" : "success", text: `${baseText}${errorText}${skippedText}` });
      }
    } catch (error: any) {
      if (!silent) {
        setMessage({ type: "error", text: error?.response?.data?.detail || "Failed to sync deductee master to vendors" });
      }
    } finally {
      setSyncingVendors(false);
    }
  }
  function renderSetupPanel() {
    return (
      <div className="space-y-3">
        <div className="tds-panel">
          <p className="tds-panel-title">Filing Setup</p>
          <p className="tds-panel-sub">Create, save, load, resume and status-track 24Q/26Q original or correction returns.</p>
          <div className="mt-3 tds-grid cols-3">
            <div>
              <label className="text-[11px] font-semibold text-slate-600">Financial year/Tax year</label>
              <select className="tds-select" value={setupForm.financial_year} onChange={(e) => setSetupForm((prev) => ({ ...prev, financial_year: e.target.value }))}>
                {FINANCIAL_YEAR_OPTIONS.map((item) => <option key={item} value={item}>{item}</option>)}
              </select>
            </div>
            <div>
              <label className="text-[11px] font-semibold text-slate-600">Quarter</label>
              <select className="tds-select" value={setupForm.quarter} onChange={(e) => setSetupForm((prev) => ({ ...prev, quarter: e.target.value as any }))}>
                {QUARTERS.map((item) => <option key={item} value={item}>{item}</option>)}
              </select>
            </div>
            <div>
              <label className="text-[11px] font-semibold text-slate-600">Form Type</label>
              <select className="tds-select" value={setupForm.form_type} onChange={(e) => setSetupForm((prev) => ({ ...prev, form_type: e.target.value as any }))}>
                {FORM_TYPES.map((item) => <option key={item} value={item}>{item}</option>)}
              </select>
            </div>
            <div>
              <label className="text-[11px] font-semibold text-slate-600">Return Type</label>
              <select className="tds-select" value={setupForm.return_type} onChange={(e) => setSetupForm((prev) => ({ ...prev, return_type: e.target.value as any }))}>
                {RETURN_TYPES.map((item) => <option key={item} value={item}>{item}</option>)}
              </select>
            </div>
            <div>
              <label className="text-[11px] font-semibold text-slate-600">Original Token</label>
              <input className="tds-input" value={setupForm.token_number} onChange={(e) => setSetupForm((prev) => ({ ...prev, token_number: e.target.value }))} />
            </div>
            <div>
              <label className="text-[11px] font-semibold text-slate-600">Previous Token</label>
              <input className="tds-input" value={setupForm.previous_token_number} onChange={(e) => setSetupForm((prev) => ({ ...prev, previous_token_number: e.target.value }))} />
            </div>
          </div>
          <div className="mt-3 flex flex-wrap items-center gap-2">
            <button className="tds-btn primary" onClick={saveSetup}>Save Setup</button>
            <button className="tds-btn soft" onClick={syncDeductorsFromMaster} disabled={syncingDeductors}>
              {syncingDeductors ? "Syncing..." : "Sync Deductor from Master"}
            </button>
          </div>
          <p className="mt-2 text-[11px] text-slate-500">Deductor details are sourced from Masters & Config. Dedicated filing deductor section is removed.</p>
        </div>

        <div className="tds-panel">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <p className="tds-panel-title">Filing Setup Registry</p>
            <button className="tds-btn soft" onClick={loadSetups}>Refresh</button>
          </div>
          <div className="tds-table-wrap mt-2">
            <table className="tds-table">
              <thead>
                <tr>
                  <th>Filing ID</th>
                  <th>FY</th>
                  <th>Quarter</th>
                  <th>Form</th>
                  <th>Return</th>
                  <th>Status</th>
                  <th>Actions</th>
                </tr>
              </thead>
              <tbody>
                {setups.length === 0 ? (
                  <tr>
                    <td colSpan={7}>No filing setups yet.</td>
                  </tr>
                ) : (
                  setups.map((item) => (
                    <tr key={item.filing_id}>
                      <td>{item.filing_id}</td>
                      <td>{item.financial_year}</td>
                      <td>{item.quarter}</td>
                      <td>{item.form_type}</td>
                      <td>{item.return_type}</td>
                      <td><StatusBadge label={item.filing_status} /></td>
                      <td>
                        <div className="flex gap-1">
                          <button className="tds-btn soft" onClick={() => setActiveFilingId(item.filing_id)}>Select</button>
                          <button className="tds-btn danger" onClick={() => archiveSetup(item.filing_id)}>Archive</button>
                        </div>
                      </td>
                    </tr>
                  ))
                )}
              </tbody>
            </table>
          </div>
        </div>

        <div className="tds-panel">
          <p className="tds-panel-title">Status Update & History</p>
          <div className="mt-2 tds-grid cols-3">
            <select className="tds-select" value={statusToUpdate} onChange={(e) => setStatusToUpdate(e.target.value)}>
              {(manifest?.filing_statuses || []).map((item) => <option key={item} value={item}>{item}</option>)}
            </select>
            <input className="tds-input" placeholder="Status notes" value={statusNotes} onChange={(e) => setStatusNotes(e.target.value)} />
            <button className="tds-btn primary" onClick={updateStatus}>Update Status</button>
          </div>

          <div className="mt-3 tds-grid cols-2">
            <div className="rounded-xl border border-slate-200 bg-white/85 p-2">
              <p className="text-xs font-bold text-slate-700">Import History</p>
              <div className="tds-table-wrap mt-1">
                <table className="tds-table">
                  <thead><tr><th>Entity</th><th>File</th><th>Status</th></tr></thead>
                  <tbody>
                    {history.imports.slice(0, 12).map((row) => (
                      <tr key={row.id}><td>{row.entity_name}</td><td>{row.file_name}</td><td>{row.status}</td></tr>
                    ))}
                    {history.imports.length === 0 ? <tr><td colSpan={3}>No import history.</td></tr> : null}
                  </tbody>
                </table>
              </div>
            </div>
            <div className="rounded-xl border border-slate-200 bg-white/85 p-2">
              <p className="text-xs font-bold text-slate-700">Export & Audit</p>
              <div className="tds-table-wrap mt-1">
                <table className="tds-table">
                  <thead><tr><th>Module</th><th>Action</th><th>Actor</th></tr></thead>
                  <tbody>
                    {history.audit.slice(0, 12).map((row) => (
                      <tr key={row.id}><td>{row.module}</td><td>{row.action}</td><td>{row.actor}</td></tr>
                    ))}
                    {history.audit.length === 0 ? <tr><td colSpan={3}>No audit logs.</td></tr> : null}
                  </tbody>
                </table>
              </div>
            </div>
          </div>
        </div>
      </div>
    );
  }

  function renderRequirementsPanel() {
    return (
      <div className="tds-panel">
        <p className="tds-panel-title">Requirement Coverage Snapshot</p>
        <p className="tds-panel-sub">Screen-wise, entity-wise, validation, correction, generation, reporting, and edge-case requirements are mapped in module documentation and API manifest.</p>

        <div className="mt-3 tds-grid cols-2">
          <div className="rounded-xl border border-slate-200 bg-white/85 p-3">
            <p className="text-xs font-bold text-slate-700">Validation Rules</p>
            <ul className="mt-2 list-disc pl-4 text-xs text-slate-700">
              {(manifest?.validation_rules || []).slice(0, 16).map((rule) => <li key={rule}>{rule}</li>)}
            </ul>
          </div>
          <div className="rounded-xl border border-slate-200 bg-white/85 p-3">
            <p className="text-xs font-bold text-slate-700">Edge Cases</p>
            <ul className="mt-2 list-disc pl-4 text-xs text-slate-700">
              {(manifest?.edge_cases || []).slice(0, 16).map((rule) => <li key={rule}>{rule}</li>)}
            </ul>
          </div>
        </div>

        <div className="mt-3 tds-grid cols-2">
          <div className="rounded-xl border border-slate-200 bg-white/85 p-3">
            <p className="text-xs font-bold text-slate-700">24Q Workflow</p>
            <ol className="mt-2 list-decimal pl-4 text-xs text-slate-700">
              {(manifest?.workflow?.["24Q"] || []).map((step) => <li key={step}>{step}</li>)}
            </ol>
          </div>
          <div className="rounded-xl border border-slate-200 bg-white/85 p-3">
            <p className="text-xs font-bold text-slate-700">26Q Workflow</p>
            <ol className="mt-2 list-decimal pl-4 text-xs text-slate-700">
              {(manifest?.workflow?.["26Q"] || []).map((step) => <li key={step}>{step}</li>)}
            </ol>
          </div>
        </div>
      </div>
    );
  }

  function renderActiveTab() {
    if (!manifest) {
      return <div className="tds-panel">Loading manifest...</div>;
    }

    if (tab === "dashboard") {
      return <DashboardPanel dashboard={dashboard} />;
    }

    if (tab === "setup") {
      return renderSetupPanel();
    }

    if (!activeFilingId && tab !== "requirements") {
      return <div className="tds-panel">Create/select a filing setup to continue.</div>;
    }


    if (tab === "24q") {
      return (
        <div className="space-y-3">
          <EntityManagerPanel filingId={activeFilingId} entityName="employees" definition={manifest.entities.employees} />
          <EntityManagerPanel filingId={activeFilingId} entityName="salary_details" definition={manifest.entities.salary_details} />
          <EntityManagerPanel filingId={activeFilingId} entityName="investment_declarations" definition={manifest.entities.investment_declarations} />
          <EntityManagerPanel filingId={activeFilingId} entityName="tax_computations" definition={manifest.entities.tax_computations} />
        </div>
      );
    }

    if (tab === "26q") {
      return (
        <div className="space-y-3">
          <div className="tds-panel">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div>
                <p className="tds-panel-title">Deductee Master Sync</p>
                <p className="tds-panel-sub">Auto-sync from Deductee Master runs when this tab opens. Use re-sync to refresh from Masters & Config.</p>
              </div>
              <button className="tds-btn soft" onClick={() => syncVendorsFromDeducteeMaster({ force: true })} disabled={syncingVendors}>
                {syncingVendors ? "Syncing..." : "Re-sync Deductee -> Vendor"}
              </button>
            </div>
          </div>
          <EntityManagerPanel
            key={`vendors-${activeFilingId}-${vendorSyncVersion}`}
            filingId={activeFilingId}
            entityName="vendors"
            definition={manifest.entities.vendors}
          />
          <EntityManagerPanel filingId={activeFilingId} entityName="deductee_transactions" definition={manifest.entities.deductee_transactions} />
          <EntityManagerPanel filingId={activeFilingId} entityName="lower_deduction_certificates" definition={manifest.entities.lower_deduction_certificates} />
        </div>
      );
    }

    if (tab === "challan") {
      return (
        <div className="space-y-3">
          <EntityManagerPanel filingId={activeFilingId} entityName="challans" definition={manifest.entities.challans} />
          <EntityManagerPanel filingId={activeFilingId} entityName="challan_allocations" definition={manifest.entities.challan_allocations} />
        </div>
      );
    }

    if (tab === "validation") {
      return <ValidationPanel filingId={activeFilingId} />;
    }

    if (tab === "generation") {
      return <GenerationPanel filingId={activeFilingId} setup={activeSetup} />;
    }

    if (tab === "correction") {
      return <CorrectionPanel filingId={activeFilingId} />;
    }

    if (tab === "forms") {
      return <FormsPanel filingId={activeFilingId} />;
    }

    if (tab === "reports") {
      return <ReportsPanel filingId={activeFilingId} reportTypes={manifest.report_types || []} />;
    }

    if (tab === "requirements") {
      return renderRequirementsPanel();
    }

    return <div className="tds-panel">Feature tab under construction.</div>;
  }

  return (
    <div className="tds-filing-root animate-fade-up">
      <div className="tds-filing-content">
        <section className="tds-filing-hero">
          <div className="flex flex-wrap items-start justify-between gap-3">
            <div>
              <p className="text-lg font-extrabold text-slate-900">TDS Filing Submodule · Form 24Q & Form 26Q</p>
              <p className="text-xs text-slate-600">
                Complete workflow for prepare, save, load, validate, import/export, return generation, FVU, corrections,
                forms and reports.
              </p>
            </div>
            <div className="flex flex-col items-end gap-1">
              <span className="tds-pill">Active Filing</span>
              <p className="text-xs font-bold text-slate-700">{activeFilingId || "Not selected"}</p>
              {activeSetup ? <StatusBadge label={activeSetup.filing_status} /> : null}
            </div>
          </div>

          {message ? <div className={`tds-alert ${message.type}`}>{message.text}</div> : null}

          <div className="tds-tabs">
            {FILING_TABS.map((item) => (
              <button
                key={item.key}
                className={`tds-tab-btn ${tab === item.key ? "active" : ""}`}
                onClick={() => setTab(item.key)}
              >
                {item.label}
              </button>
            ))}
          </div>
        </section>

        <div className="mt-3">{loading && tab === "dashboard" ? <div className="tds-panel">Loading dashboard...</div> : renderActiveTab()}</div>
      </div>
    </div>
  );
}










