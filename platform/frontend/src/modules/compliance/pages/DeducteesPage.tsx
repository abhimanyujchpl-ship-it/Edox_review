import { useEffect, useMemo, useState } from "react";

import { useToast } from "../../../contexts/ToastContext";
import api from "../../../lib/api";

type PersonMaster = {
  id: string;
  name: string;
  isSystem: boolean;
  isActive: boolean;
};

function toErrorMessage(error: unknown): string {
  const detail = (error as { response?: { data?: { detail?: string; message?: string } } })?.response?.data;
  return detail?.detail || detail?.message || "Request failed.";
}

export default function DeducteesPage() {
  const toast = useToast();
  const [items, setItems] = useState<PersonMaster[]>([]);
  const [loading, setLoading] = useState(true);
  const [query, setQuery] = useState("");
  const [newName, setNewName] = useState("");
  const [saving, setSaving] = useState(false);
  const [editingId, setEditingId] = useState<string | null>(null);
  const [editingName, setEditingName] = useState("");
  const [error, setError] = useState("");

  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase();
    if (!q) return items;
    return items.filter((item) => item.name.toLowerCase().includes(q));
  }, [items, query]);

  async function loadPersons() {
    setLoading(true);
    setError("");
    try {
      const response = await api.get<{ persons: PersonMaster[] }>("/compliance/tds/master/persons");
      setItems(response.data?.persons || []);
    } catch (err: unknown) {
      setItems([]);
      setError(toErrorMessage(err));
    } finally {
      setLoading(false);
    }
  }

  useEffect(() => {
    loadPersons();
  }, []);

  async function addPerson() {
    const name = newName.trim();
    if (!name || saving) return;
    setSaving(true);
    try {
      await api.post("/compliance/tds/master/persons", { name });
      setNewName("");
      toast.success("Deductee added.");
      await loadPersons();
    } catch (err: unknown) {
      toast.error(toErrorMessage(err));
    } finally {
      setSaving(false);
    }
  }

  async function saveEdit(item: PersonMaster) {
    const name = editingName.trim();
    if (!name || saving) return;
    setSaving(true);
    try {
      await api.patch(`/compliance/tds/master/persons/${item.id}`, {
        name,
        isActive: item.isActive,
      });
      setEditingId(null);
      setEditingName("");
      toast.success("Deductee updated.");
      await loadPersons();
    } catch (err: unknown) {
      toast.error(toErrorMessage(err));
    } finally {
      setSaving(false);
    }
  }

  async function toggleActive(item: PersonMaster) {
    if (saving) return;
    setSaving(true);
    try {
      await api.patch(`/compliance/tds/master/persons/${item.id}`, {
        name: item.name,
        isActive: !item.isActive,
      });
      toast.success(!item.isActive ? "Deductee activated." : "Deductee deactivated.");
      await loadPersons();
    } catch (err: unknown) {
      toast.error(toErrorMessage(err));
    } finally {
      setSaving(false);
    }
  }

  async function deleteItem(item: PersonMaster) {
    if (item.isSystem) {
      toast.warning("System master cannot be deleted.");
      return;
    }
    const confirmed = window.confirm(`Delete "${item.name}"?`);
    if (!confirmed || saving) return;
    setSaving(true);
    try {
      await api.delete(`/compliance/tds/master/persons/${item.id}`);
      toast.success("Deductee deleted.");
      await loadPersons();
    } catch (err: unknown) {
      toast.error(toErrorMessage(err));
    } finally {
      setSaving(false);
    }
  }

  return (
    <div className="space-y-4 max-w-6xl">
      <div className="bg-white border border-slate-200 rounded-xl p-5">
        <h1 className="text-xl font-bold text-slate-900">Deductees</h1>
        <p className="text-sm text-slate-600 mt-1">Manage deductee master list from the TDS module.</p>
      </div>

      {error && (
        <div className="bg-red-50 border border-red-200 rounded-lg px-3 py-2 text-xs text-red-700">
          {error}
        </div>
      )}

      <div className="bg-white border border-slate-200 rounded-xl p-5 space-y-3">
        <div className="grid sm:grid-cols-[1fr_auto] gap-3">
          <input
            value={newName}
            onChange={(event) => setNewName(event.target.value)}
            placeholder="New deductee name"
            className="h-9 rounded-lg border border-slate-200 px-3 text-sm"
          />
          <button
            onClick={addPerson}
            disabled={!newName.trim() || saving}
            className="h-9 px-4 rounded-lg bg-primary-600 text-white text-sm font-medium hover:bg-primary-700 transition disabled:opacity-60 disabled:cursor-not-allowed"
          >
            {saving ? "Saving..." : "Add Deductee"}
          </button>
        </div>

        <input
          value={query}
          onChange={(event) => setQuery(event.target.value)}
          placeholder="Search deductees"
          className="h-9 w-full rounded-lg border border-slate-200 px-3 text-sm"
        />
      </div>

      <div className="bg-white border border-slate-200 rounded-xl overflow-hidden">
        <table className="w-full text-sm">
          <thead className="bg-slate-50 text-slate-600">
            <tr>
              <th className="text-left px-4 py-2.5 font-semibold">Name</th>
              <th className="text-left px-4 py-2.5 font-semibold">Source</th>
              <th className="text-left px-4 py-2.5 font-semibold">Status</th>
              <th className="text-right px-4 py-2.5 font-semibold">Action</th>
            </tr>
          </thead>
          <tbody>
            {loading ? (
              <tr>
                <td colSpan={4} className="px-4 py-10 text-center text-slate-400">
                  Loading deductees...
                </td>
              </tr>
            ) : filtered.length === 0 ? (
              <tr>
                <td colSpan={4} className="px-4 py-10 text-center text-slate-400">
                  No deductees found.
                </td>
              </tr>
            ) : (
              filtered.map((item) => (
                <tr key={item.id} className="border-t border-slate-100">
                  <td className="px-4 py-2.5 text-slate-800">
                    {editingId === item.id ? (
                      <input
                        value={editingName}
                        onChange={(event) => setEditingName(event.target.value)}
                        className="h-8 w-full max-w-sm rounded-lg border border-slate-200 px-2 text-sm"
                      />
                    ) : (
                      item.name
                    )}
                  </td>
                  <td className="px-4 py-2.5 text-slate-600">{item.isSystem ? "System" : "User"}</td>
                  <td className="px-4 py-2.5">
                    <span
                      className={`inline-flex px-2 py-0.5 rounded-full text-xs font-medium ${
                        item.isActive ? "bg-emerald-50 text-emerald-700" : "bg-slate-100 text-slate-500"
                      }`}
                    >
                      {item.isActive ? "Active" : "Inactive"}
                    </span>
                  </td>
                  <td className="px-4 py-2.5 text-right">
                    <div className="inline-flex items-center gap-2">
                      {editingId === item.id ? (
                        <>
                          <button
                            onClick={() => saveEdit(item)}
                            disabled={!editingName.trim() || saving}
                            className="h-8 px-3 rounded-lg bg-primary-600 text-white text-xs font-medium hover:bg-primary-700 disabled:opacity-60"
                          >
                            Save
                          </button>
                          <button
                            onClick={() => {
                              setEditingId(null);
                              setEditingName("");
                            }}
                            className="h-8 px-3 rounded-lg border border-slate-200 text-xs font-medium hover:bg-slate-50"
                          >
                            Cancel
                          </button>
                        </>
                      ) : (
                        <>
                          <button
                            onClick={() => {
                              setEditingId(item.id);
                              setEditingName(item.name);
                            }}
                            className="h-8 px-3 rounded-lg border border-slate-200 text-xs font-medium hover:bg-slate-50"
                          >
                            Edit
                          </button>
                          <button
                            onClick={() => toggleActive(item)}
                            disabled={saving}
                            className="h-8 px-3 rounded-lg border border-slate-200 text-xs font-medium hover:bg-slate-50 disabled:opacity-60"
                          >
                            {item.isActive ? "Deactivate" : "Activate"}
                          </button>
                          <button
                            onClick={() => deleteItem(item)}
                            disabled={item.isSystem || saving}
                            className="h-8 px-3 rounded-lg border border-red-200 text-red-600 text-xs font-medium hover:bg-red-50 disabled:opacity-40 disabled:cursor-not-allowed"
                          >
                            Delete
                          </button>
                        </>
                      )}
                    </div>
                  </td>
                </tr>
              ))
            )}
          </tbody>
        </table>
      </div>
    </div>
  );
}
