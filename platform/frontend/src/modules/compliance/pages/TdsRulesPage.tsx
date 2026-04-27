import { useEffect, useMemo, useState } from "react";

import { useToast } from "../../../contexts/ToastContext";
import api from "../../../lib/api";
import { toErrorMessage } from "../lib/tdsHelpers";

type PersonMaster = {
  id: string;
  name: string;
  isSystem: boolean;
  isActive: boolean;
};

type NatureEntry = {
  id: string;
  name: string;
  keywords: string[];
};

type AiResponse = {
  assistantMessage?: string;
  analysisSummary?: string;
  warnings?: string[];
  ruleDrafts?: Array<{ ruleType?: string; extractedLegalMeaning?: string; confidence?: number }>;
};

function parseKeywords(value: string): string[] {
  return value
    .split(",")
    .map((item) => item.trim())
    .filter(Boolean);
}

export default function TdsRulesPage() {
  const toast = useToast();
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [persons, setPersons] = useState<PersonMaster[]>([]);
  const [natureEntries, setNatureEntries] = useState<NatureEntry[]>([]);
  const [personName, setPersonName] = useState("");
  const [natureName, setNatureName] = useState("");
  const [natureKeywords, setNatureKeywords] = useState("");
  const [saving, setSaving] = useState(false);
  const [aiPrompt, setAiPrompt] = useState("");
  const [aiLoading, setAiLoading] = useState(false);
  const [aiResponse, setAiResponse] = useState<AiResponse | null>(null);

  const sortedPersons = useMemo(
    () =>
      [...persons].sort((a, b) => {
        if (a.isSystem !== b.isSystem) return a.isSystem ? -1 : 1;
        return a.name.localeCompare(b.name);
      }),
    [persons]
  );

  async function loadData() {
    setLoading(true);
    setError("");
    try {
      const [personRes, natureRes] = await Promise.all([
        api.get<{ persons: PersonMaster[] }>("/compliance/tds/master/persons"),
        api.get<{ entries: NatureEntry[] }>("/compliance/tds/master/nature-of-transaction"),
      ]);
      setPersons(personRes.data?.persons || []);
      setNatureEntries(natureRes.data?.entries || []);
    } catch (err: unknown) {
      setPersons([]);
      setNatureEntries([]);
      setError(toErrorMessage(err, "Failed to load rules master data."));
    } finally {
      setLoading(false);
    }
  }

  useEffect(() => {
    loadData();
  }, []);

  async function addPerson() {
    const name = personName.trim();
    if (!name || saving) return;
    setSaving(true);
    try {
      await api.post("/compliance/tds/master/persons", { name });
      setPersonName("");
      toast.success("Person master added.");
      await loadData();
    } catch (err: unknown) {
      toast.error(toErrorMessage(err, "Failed to add person master."));
    } finally {
      setSaving(false);
    }
  }

  async function deletePerson(person: PersonMaster) {
    if (person.isSystem || saving) return;
    const confirmed = window.confirm(`Delete "${person.name}"?`);
    if (!confirmed) return;
    setSaving(true);
    try {
      await api.delete(`/compliance/tds/master/persons/${person.id}`);
      toast.success("Person master deleted.");
      await loadData();
    } catch (err: unknown) {
      toast.error(toErrorMessage(err, "Failed to delete person master."));
    } finally {
      setSaving(false);
    }
  }

  async function addNatureEntry() {
    const name = natureName.trim();
    const keywords = parseKeywords(natureKeywords);
    if (!name || keywords.length === 0 || saving) return;
    setSaving(true);
    try {
      await api.post("/compliance/tds/master/nature-of-transaction", { name, keywords });
      setNatureName("");
      setNatureKeywords("");
      toast.success("Nature entry added.");
      await loadData();
    } catch (err: unknown) {
      toast.error(toErrorMessage(err, "Failed to add nature entry."));
    } finally {
      setSaving(false);
    }
  }

  async function deleteNatureEntry(entry: NatureEntry) {
    if (saving) return;
    const confirmed = window.confirm(`Delete "${entry.name}"?`);
    if (!confirmed) return;
    setSaving(true);
    try {
      await api.delete(`/compliance/tds/master/nature-of-transaction/${entry.id}`);
      toast.success("Nature entry deleted.");
      await loadData();
    } catch (err: unknown) {
      toast.error(toErrorMessage(err, "Failed to delete nature entry."));
    } finally {
      setSaving(false);
    }
  }

  async function runAiDraft() {
    const message = aiPrompt.trim();
    if (!message || aiLoading) return;
    setAiLoading(true);
    try {
      const response = await api.post<AiResponse>("/compliance/tds/tds/ai/chat", {
        message,
        sources: [],
        chatHistory: [],
      });
      setAiResponse(response.data || null);
    } catch (err: unknown) {
      toast.error(toErrorMessage(err, "AI draft request failed."));
    } finally {
      setAiLoading(false);
    }
  }

  return (
    <div className="space-y-4 max-w-7xl">
      <div className="bg-white border border-slate-200 rounded-xl p-5">
        <h1 className="text-xl font-bold text-slate-900">TDS Rules</h1>
        <p className="text-sm text-slate-600 mt-1">Person masters, nature mappings, and AI rule draft helper.</p>
      </div>

      {error && <div className="bg-red-50 border border-red-200 rounded-lg px-3 py-2 text-xs text-red-700">{error}</div>}

      <div className="grid lg:grid-cols-2 gap-4">
        <section className="bg-white border border-slate-200 rounded-xl p-4 space-y-3">
          <h2 className="text-sm font-semibold text-slate-900">Person Masters</h2>
          <div className="flex gap-2">
            <input value={personName} onChange={(e) => setPersonName(e.target.value)} placeholder="Add person master" className="h-9 flex-1 px-3 rounded-lg border border-slate-200 text-sm" />
            <button onClick={addPerson} disabled={!personName.trim() || saving} className="h-9 px-4 rounded-lg bg-primary-600 text-white text-sm font-medium hover:bg-primary-700 disabled:opacity-60">
              Add
            </button>
          </div>
          <div className="border border-slate-200 rounded-lg overflow-hidden">
            <table className="w-full text-sm">
              <thead className="bg-slate-50 text-slate-600">
                <tr>
                  <th className="text-left px-3 py-2 font-semibold">Name</th>
                  <th className="text-left px-3 py-2 font-semibold">Source</th>
                  <th className="text-right px-3 py-2 font-semibold">Action</th>
                </tr>
              </thead>
              <tbody>
                {loading ? (
                  <tr><td colSpan={3} className="px-3 py-8 text-center text-slate-400">Loading...</td></tr>
                ) : sortedPersons.length === 0 ? (
                  <tr><td colSpan={3} className="px-3 py-8 text-center text-slate-400">No entries.</td></tr>
                ) : (
                  sortedPersons.map((item) => (
                    <tr key={item.id} className="border-t border-slate-100">
                      <td className="px-3 py-2.5 text-slate-800">{item.name}</td>
                      <td className="px-3 py-2.5 text-slate-600">{item.isSystem ? "System" : "User"}</td>
                      <td className="px-3 py-2.5 text-right">
                        <button onClick={() => deletePerson(item)} disabled={item.isSystem || saving} className="h-8 px-3 rounded-lg border border-red-200 text-red-600 text-xs hover:bg-red-50 disabled:opacity-40">
                          Delete
                        </button>
                      </td>
                    </tr>
                  ))
                )}
              </tbody>
            </table>
          </div>
        </section>

        <section className="bg-white border border-slate-200 rounded-xl p-4 space-y-3">
          <h2 className="text-sm font-semibold text-slate-900">Nature Of Transaction</h2>
          <div className="grid gap-2">
            <input value={natureName} onChange={(e) => setNatureName(e.target.value)} placeholder="Nature name" className="h-9 px-3 rounded-lg border border-slate-200 text-sm" />
            <input
              value={natureKeywords}
              onChange={(e) => setNatureKeywords(e.target.value)}
              placeholder="Keywords (comma separated)"
              className="h-9 px-3 rounded-lg border border-slate-200 text-sm"
            />
            <button
              onClick={addNatureEntry}
              disabled={!natureName.trim() || parseKeywords(natureKeywords).length === 0 || saving}
              className="h-9 px-4 rounded-lg bg-primary-600 text-white text-sm font-medium hover:bg-primary-700 disabled:opacity-60"
            >
              Add Entry
            </button>
          </div>
          <div className="space-y-2 max-h-[280px] overflow-auto">
            {loading ? (
              <div className="text-sm text-slate-400">Loading...</div>
            ) : natureEntries.length === 0 ? (
              <div className="text-sm text-slate-400">No entries.</div>
            ) : (
              natureEntries.map((entry) => (
                <div key={entry.id} className="border border-slate-200 rounded-lg p-3">
                  <div className="flex items-center justify-between gap-2">
                    <p className="text-sm font-medium text-slate-800">{entry.name}</p>
                    <button onClick={() => deleteNatureEntry(entry)} className="text-xs text-red-600 hover:underline">
                      Delete
                    </button>
                  </div>
                  <p className="text-xs text-slate-500 mt-1">{entry.keywords.join(", ") || "-"}</p>
                </div>
              ))
            )}
          </div>
        </section>
      </div>

      <section className="bg-white border border-slate-200 rounded-xl p-4 space-y-3">
        <h2 className="text-sm font-semibold text-slate-900">AI Draft Assistant</h2>
        <div className="flex gap-2">
          <textarea
            value={aiPrompt}
            onChange={(e) => setAiPrompt(e.target.value)}
            rows={3}
            placeholder="Ask AI to draft TDS rule interpretation..."
            className="flex-1 rounded-lg border border-slate-200 px-3 py-2 text-sm"
          />
          <button
            onClick={runAiDraft}
            disabled={!aiPrompt.trim() || aiLoading}
            className="h-9 px-4 rounded-lg bg-primary-600 text-white text-sm font-medium hover:bg-primary-700 disabled:opacity-60 self-end"
          >
            {aiLoading ? "Running..." : "Run AI"}
          </button>
        </div>

        {aiResponse && (
          <div className="border border-slate-200 rounded-lg p-3 space-y-2">
            <p className="text-xs font-semibold text-slate-500 uppercase tracking-wide">Assistant Message</p>
            <p className="text-sm text-slate-700">{aiResponse.assistantMessage || "-"}</p>
            {aiResponse.analysisSummary && <p className="text-xs text-slate-500">{aiResponse.analysisSummary}</p>}
            <p className="text-xs text-slate-600">Drafts: {aiResponse.ruleDrafts?.length || 0}</p>
            {(aiResponse.warnings || []).length > 0 && (
              <ul className="text-xs text-amber-700 list-disc ml-4">
                {(aiResponse.warnings || []).map((warning) => (
                  <li key={warning}>{warning}</li>
                ))}
              </ul>
            )}
          </div>
        )}
      </section>
    </div>
  );
}

