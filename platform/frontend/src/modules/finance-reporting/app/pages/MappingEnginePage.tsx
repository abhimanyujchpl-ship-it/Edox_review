// @ts-nocheck
import { useState, useEffect, useCallback } from "react";
import { ChevronRight, Copy, Eye, GitBranch, Layers, Target, Trash2, Workflow } from "lucide-react";

import LedgerMappingTab from "../components/LedgerMappingTab";
import { useCompany } from "../contexts/CompanyContext";
import api from "../lib/api";

type MappingTab = "ledger" | "templates";

export default function MappingEnginePage() {
  const { selectedCompanyId } = useCompany();

  const [activeTab, setActiveTab] = useState<MappingTab>("ledger");
  const [templates, setTemplates] = useState<any[]>([]);
  const [loading, setLoading] = useState(false);
  const [selectedTemplate, setSelectedTemplate] = useState<any>(null);
  const [preview, setPreview] = useState<any>(null);
  const [showPreview, setShowPreview] = useState(false);
  const [standardFilter, setStandardFilter] = useState("");

  const fetchTemplates = useCallback(async () => {
    if (!selectedCompanyId || activeTab !== "templates") return;
    setLoading(true);
    try {
      const { data } = await api.get("/mapping/templates", {
        params: { company_id: selectedCompanyId, standard: standardFilter || undefined },
      });
      setTemplates(data);
    } catch (e) {
      console.error(e);
    } finally {
      setLoading(false);
    }
  }, [activeTab, selectedCompanyId, standardFilter]);

  useEffect(() => {
    if (activeTab === "templates") fetchTemplates();
  }, [activeTab, fetchTemplates]);

  const cloneTemplate = async (id: number) => {
    try {
      await api.post(`/mapping/templates/${id}/clone`, null, { params: { company_id: selectedCompanyId } });
      fetchTemplates();
    } catch (e) {
      console.error(e);
    }
  };

  const deleteTemplate = async (id: number) => {
    if (!confirm("Delete this template?")) return;
    try {
      await api.delete(`/mapping/templates/${id}`);
      fetchTemplates();
    } catch (e) {
      console.error(e);
    }
  };

  const loadPreview = async (templateId: number) => {
    try {
      const { data } = await api.get("/mapping/preview", {
        params: { template_id: templateId, company_id: selectedCompanyId },
      });
      setPreview(data);
      setShowPreview(true);
    } catch (e) {
      console.error(e);
    }
  };

  return (
    <div className="space-y-5 max-w-6xl mx-auto">
      <div className="flex items-center justify-between gap-3">
        <div>
          <h1 className="text-lg font-bold text-slate-800">Financial Mapping</h1>
          <p className="text-xs text-slate-500">Ledger mapping for AS/Ind AS and reusable mapping templates.</p>
        </div>
      </div>

      <div className="bg-white border border-slate-200 rounded-xl p-2 flex flex-wrap gap-2">
        <button
          onClick={() => setActiveTab("ledger")}
          className={`h-9 px-3 rounded-lg text-xs font-semibold transition flex items-center gap-1.5 ${
            activeTab === "ledger" ? "bg-slate-900 text-white" : "bg-slate-100 text-slate-600 hover:bg-slate-200"
          }`}
        >
          <GitBranch className="w-3.5 h-3.5" />
          Ledger Mapping
        </button>
        <button
          onClick={() => setActiveTab("templates")}
          className={`h-9 px-3 rounded-lg text-xs font-semibold transition flex items-center gap-1.5 ${
            activeTab === "templates"
              ? "bg-slate-900 text-white"
              : "bg-slate-100 text-slate-600 hover:bg-slate-200"
          }`}
        >
          <Workflow className="w-3.5 h-3.5" />
          Template Engine
        </button>
      </div>

      {activeTab === "ledger" && (
        <div className="space-y-3">
          <div className="bg-white border border-slate-200 rounded-xl p-3">
            <p className="text-sm font-semibold text-slate-800">Ledger Mapping Workspace</p>
            <p className="text-xs text-slate-500">Use Framework switch inside the table for Schedule III / Ind AS.</p>
          </div>

          <LedgerMappingTab periodId={null} />
        </div>
      )}

      {activeTab === "templates" && (
        <>
          <div className="flex items-center gap-2">
            {["", "ind_as", "as", "custom"].map((s) => (
              <button
                key={s}
                onClick={() => setStandardFilter(s)}
                className={`px-3 py-1 text-xs rounded-lg border ${
                  standardFilter === s
                    ? "bg-teal-50 border-teal-300 text-teal-700"
                    : "border-slate-200 text-slate-600 hover:bg-slate-50"
                }`}
              >
                {s === "" ? "All" : s === "ind_as" ? "Ind AS" : s === "as" ? "AS" : "Custom"}
              </button>
            ))}
          </div>

          <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
            {loading ? (
              <div className="col-span-2 text-center py-8 text-slate-400 text-sm">Loading...</div>
            ) : templates.length === 0 ? (
              <div className="col-span-2 text-center py-16 bg-white rounded-xl border border-slate-200">
                <Layers className="w-10 h-10 text-slate-300 mx-auto mb-3" />
                <p className="text-sm font-medium text-slate-600">No mapping templates yet</p>
                <p className="text-xs text-slate-400 mt-1 mb-4">
                  Create a custom template or seed the default Ind AS / AS templates
                </p>
                <div className="flex items-center justify-center gap-2">
                  <button
                    onClick={async () => {
                      try {
                        await api.post("/mapping/seed-defaults", null, { params: { company_id: selectedCompanyId } });
                        fetchTemplates();
                      } catch (e) {
                        console.error(e);
                      }
                    }}
                    className="px-4 py-2 text-xs font-medium rounded-lg bg-teal-600 text-white hover:bg-teal-700"
                  >
                    Seed Default Templates
                  </button>
                </div>
              </div>
            ) : (
              templates.map((t) => (
                <div key={t.id} className="bg-white rounded-xl border border-slate-200 p-4 hover:border-slate-300 transition">
                  <div className="flex items-start justify-between">
                    <div className="flex items-start gap-3">
                      <div className={`p-2 rounded-lg ${t.is_system ? "bg-blue-50" : "bg-slate-50"}`}>
                        <Layers className={`w-4 h-4 ${t.is_system ? "text-blue-600" : "text-slate-500"}`} />
                      </div>
                      <div>
                        <h3 className="text-sm font-medium text-slate-800">{t.name}</h3>
                        <p className="text-xs text-slate-500 mt-0.5">
                          {t.standard === "ind_as" ? "Ind AS" : t.standard === "as" ? "AS" : "Custom"}
                          {t.is_system && (
                            <span className="ml-1 px-1.5 py-0.5 bg-blue-100 text-blue-600 rounded text-[10px]">System</span>
                          )}
                        </p>
                      </div>
                    </div>
                    <span className="text-xs text-slate-400 bg-slate-50 px-2 py-0.5 rounded">{t.rule_count} rules</span>
                  </div>
                  <div className="flex items-center gap-2 mt-3 pt-3 border-t border-slate-100">
                    <button onClick={() => loadPreview(t.id)} className="flex items-center gap-1 text-xs text-teal-600 hover:text-teal-700">
                      <Eye className="w-3 h-3" /> Preview
                    </button>
                    <button
                      onClick={() => {
                        api.get(`/mapping/templates/${t.id}`).then((r) => setSelectedTemplate(r.data));
                      }}
                      className="flex items-center gap-1 text-xs text-slate-600 hover:text-slate-700"
                    >
                      <ChevronRight className="w-3 h-3" /> Details
                    </button>
                    <button onClick={() => cloneTemplate(t.id)} className="flex items-center gap-1 text-xs text-violet-600 hover:text-violet-700">
                      <Copy className="w-3 h-3" /> Clone
                    </button>
                    {!t.is_system && (
                      <button onClick={() => deleteTemplate(t.id)} className="flex items-center gap-1 text-xs text-red-600 hover:text-red-700 ml-auto">
                        <Trash2 className="w-3 h-3" /> Delete
                      </button>
                    )}
                  </div>
                </div>
              ))
            )}
          </div>
        </>
      )}

      {showPreview && preview && (
        <div className="fixed inset-0 bg-black/40 flex items-center justify-center z-50" onClick={() => setShowPreview(false)}>
          <div
            className="bg-white rounded-2xl shadow-xl w-full max-w-3xl mx-4 max-h-[80vh] overflow-auto"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="px-6 py-4 border-b border-slate-200 flex items-center justify-between">
              <div>
                <h2 className="text-base font-bold text-slate-800">Mapping Preview</h2>
                <p className="text-xs text-slate-500">
                  {preview.mapped_count} mapped, {preview.unmapped_count} unmapped ({preview.coverage_pct}% coverage)
                </p>
              </div>
              <div
                className={`text-sm font-bold ${
                  preview.coverage_pct >= 90 ? "text-green-600" : preview.coverage_pct >= 70 ? "text-amber-600" : "text-red-600"
                }`}
              >
                {preview.coverage_pct}%
              </div>
            </div>
            <div className="p-6 space-y-4">
              <div className="h-2 bg-slate-100 rounded-full overflow-hidden">
                <div
                  className={`h-full rounded-full ${
                    preview.coverage_pct >= 90 ? "bg-green-500" : preview.coverage_pct >= 70 ? "bg-amber-500" : "bg-red-500"
                  }`}
                  style={{ width: `${preview.coverage_pct}%` }}
                />
              </div>

              {preview.unmapped?.length > 0 && (
                <div>
                  <h3 className="text-xs font-medium text-red-600 mb-2">Unmapped Ledgers ({preview.unmapped.length})</h3>
                  <div className="max-h-40 overflow-auto border border-red-100 rounded-lg">
                    <table className="w-full text-xs">
                      <thead className="bg-red-50 sticky top-0">
                        <tr>
                          <th className="text-left px-3 py-1">Ledger</th>
                          <th className="text-left px-3 py-1">Group</th>
                          <th className="text-right px-3 py-1">Balance</th>
                        </tr>
                      </thead>
                      <tbody>
                        {preview.unmapped.map((l: any, i: number) => (
                          <tr key={i} className="border-t border-red-50">
                            <td className="px-3 py-1">{l.ledger_name}</td>
                            <td className="px-3 py-1 text-slate-500">{l.group}</td>
                            <td className="text-right px-3 py-1">INR {Number(l.closing_balance).toLocaleString("en-IN")}</td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                </div>
              )}

              {preview.mapped?.length > 0 && (
                <div>
                  <h3 className="text-xs font-medium text-green-600 mb-2">Mapped Ledgers ({preview.mapped.length})</h3>
                  <div className="max-h-60 overflow-auto border border-green-100 rounded-lg">
                    <table className="w-full text-xs">
                      <thead className="bg-green-50 sticky top-0">
                        <tr>
                          <th className="text-left px-3 py-1">Ledger</th>
                          <th className="text-left px-3 py-1">Target</th>
                          <th className="text-left px-3 py-1">Note</th>
                          <th className="text-right px-3 py-1">Balance</th>
                        </tr>
                      </thead>
                      <tbody>
                        {preview.mapped.map((l: any, i: number) => (
                          <tr key={i} className="border-t border-green-50">
                            <td className="px-3 py-1">{l.ledger_name}</td>
                            <td className="px-3 py-1 text-slate-500">{l.target_statement}</td>
                            <td className="px-3 py-1">
                              <Target className="inline w-3 h-3 mr-1 text-teal-500" />
                              {l.target_note_ref}
                            </td>
                            <td className="text-right px-3 py-1">INR {Number(l.closing_balance).toLocaleString("en-IN")}</td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                </div>
              )}
            </div>
            <div className="px-6 py-3 border-t border-slate-200 flex justify-end">
              <button onClick={() => setShowPreview(false)} className="px-4 py-1.5 text-xs font-medium text-slate-600 border border-slate-200 rounded-lg hover:bg-slate-50">
                Close
              </button>
            </div>
          </div>
        </div>
      )}

      {selectedTemplate && (
        <div className="fixed inset-0 bg-black/40 flex items-center justify-center z-50" onClick={() => setSelectedTemplate(null)}>
          <div
            className="bg-white rounded-2xl shadow-xl w-full max-w-3xl mx-4 max-h-[80vh] overflow-auto"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="px-6 py-4 border-b border-slate-200">
              <h2 className="text-base font-bold text-slate-800">{selectedTemplate.name}</h2>
              <p className="text-xs text-slate-500">{selectedTemplate.standard} | {selectedTemplate.rules?.length || 0} rules</p>
            </div>
            <div className="p-6">
              <table className="w-full text-xs">
                <thead className="bg-slate-50">
                  <tr>
                    <th className="text-left px-3 py-2">Source</th>
                    <th className="text-left px-3 py-2">Value</th>
                    <th className="text-left px-3 py-2">Target</th>
                    <th className="text-left px-3 py-2">Note</th>
                    <th className="text-center px-3 py-2">Priority</th>
                  </tr>
                </thead>
                <tbody>
                  {(selectedTemplate.rules || []).map((r: any) => (
                    <tr key={r.id} className="border-t border-slate-100">
                      <td className="px-3 py-1.5 text-slate-500">{r.source_type}</td>
                      <td className="px-3 py-1.5 font-medium">{r.source_value}</td>
                      <td className="px-3 py-1.5 text-slate-500">{r.target_statement}</td>
                      <td className="px-3 py-1.5">
                        <span className="bg-teal-50 text-teal-700 px-1.5 py-0.5 rounded text-[10px]">{r.target_note_ref}</span>
                      </td>
                      <td className="text-center px-3 py-1.5 text-slate-400">{r.priority}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
            <div className="px-6 py-3 border-t border-slate-200 flex justify-end">
              <button onClick={() => setSelectedTemplate(null)} className="px-4 py-1.5 text-xs font-medium text-slate-600 border border-slate-200 rounded-lg hover:bg-slate-50">
                Close
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
