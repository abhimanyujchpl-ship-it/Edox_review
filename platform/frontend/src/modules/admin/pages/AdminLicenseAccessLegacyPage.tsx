import { useEffect, useMemo, useState, type ReactNode } from "react";
import { Plus, RefreshCw, Trash2, UserCog, X } from "lucide-react";

import api from "../../../lib/api";
import { useToast } from "../../../contexts/ToastContext";

type LicenseRow = {
  id: number;
  license_name: string;
  owner_username: string | null;
  is_active: boolean;
  user_count: number;
};

type UserRow = {
  id: number;
  username: string;
  email: string;
  full_name: string;
  phone: string | null;
  role: string;
  is_active: boolean;
  assigned_license_ids: number[];
};

type SnapshotResponse = {
  licenses: LicenseRow[];
  users: UserRow[];
};

export default function AdminLicenseAccessLegacyPage() {
  const toast = useToast();
  const [licenses, setLicenses] = useState<LicenseRow[]>([]);
  const [users, setUsers] = useState<UserRow[]>([]);
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState("");
  const [showAssignModal, setShowAssignModal] = useState(false);
  const [assignEmail, setAssignEmail] = useState("");
  const [selectedLicenseId, setSelectedLicenseId] = useState<number | "">("");

  const licenseById = useMemo(() => {
    return new Map(licenses.map((item) => [item.id, item]));
  }, [licenses]);

  const sortedUsers = useMemo(() => {
    return [...users].sort((a, b) => {
      if (a.assigned_license_ids.length === b.assigned_license_ids.length) {
        return a.full_name.localeCompare(b.full_name);
      }
      return b.assigned_license_ids.length - a.assigned_license_ids.length;
    });
  }, [users]);

  async function loadData() {
    setLoading(true);
    setError("");
    try {
      const response = await api.get<SnapshotResponse>("/admin/license-access");
      setLicenses(response.data?.licenses || []);
      setUsers((response.data?.users || []).filter((item) => (item.assigned_license_ids || []).length > 0));
    } catch (err: any) {
      const detail = err?.response?.data?.detail || "Failed to load license access.";
      setError(detail);
      setLicenses([]);
      setUsers([]);
    } finally {
      setLoading(false);
    }
  }

  useEffect(() => {
    loadData();
  }, []);

  function openAssignModal() {
    setAssignEmail("");
    setSelectedLicenseId(licenses.find((item) => item.is_active)?.id || licenses[0]?.id || "");
    setShowAssignModal(true);
  }

  async function assignAccess() {
    if (!assignEmail.trim() || !selectedLicenseId) {
      toast.error("Enter user email and select license.");
      return;
    }

    setSaving(true);
    try {
      await api.post("/admin/license-access/assign", {
        user_email: assignEmail.trim(),
        license_id: selectedLicenseId,
      });
      await loadData();
      setShowAssignModal(false);
      setAssignEmail("");
      toast.success("License access assigned.");
    } catch (err: any) {
      const detail = err?.response?.data?.detail || "Failed to assign access.";
      toast.error(detail);
    } finally {
      setSaving(false);
    }
  }

  async function removeAccess(userId: number, licenseId: number) {
    const confirmed = window.confirm("Remove this license access?");
    if (!confirmed) return;

    try {
      await api.delete(`/admin/license-access/${licenseId}/users/${userId}`);
      await loadData();
      toast.success("License access removed.");
    } catch (err: any) {
      const detail = err?.response?.data?.detail || "Failed to remove access.";
      toast.error(detail);
    }
  }

  return (
    <div className="space-y-4 max-w-7xl">
      <div className="flex items-center gap-2">
        <UserCog className="w-5 h-5 text-slate-700" />
        <h1 className="text-xl font-bold text-slate-900">License Access</h1>
      </div>

      {error ? (
        <div className="bg-red-50 border border-red-200 rounded-lg px-3 py-2 text-xs text-red-700">{error}</div>
      ) : null}

      <div className="bg-white rounded-xl border border-slate-200 p-4">
        <div className="flex flex-wrap items-center gap-2">
          <button
            onClick={openAssignModal}
            disabled={licenses.length === 0}
            className="h-9 px-4 rounded-lg bg-primary-600 text-white text-xs font-medium hover:bg-primary-700 transition flex items-center gap-1.5 disabled:opacity-50"
          >
            <Plus className="w-3.5 h-3.5" />
            Assign License Access
          </button>
          <button
            onClick={loadData}
            className="h-9 px-3 rounded-lg border border-slate-200 text-xs text-slate-600 hover:bg-slate-50 transition flex items-center gap-1.5"
          >
            <RefreshCw className="w-3.5 h-3.5" />
            Refresh
          </button>
          <div className="ml-auto text-[11px] text-slate-500">
            {users.length} users currently assigned to your licenses
          </div>
        </div>
      </div>

      <div className="bg-white rounded-xl border border-slate-200 overflow-hidden">
        <div className="px-4 py-3 border-b border-slate-100 flex items-center justify-between">
          <h3 className="text-sm font-semibold text-slate-800">User-License Mapping</h3>
          <span className="text-[11px] text-slate-500">{licenses.length} licenses</span>
        </div>

        {loading ? (
          <div className="p-6 text-center text-xs text-slate-400">Loading...</div>
        ) : sortedUsers.length === 0 ? (
          <div className="p-6 text-center text-xs text-slate-400">No users assigned yet.</div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-xs">
              <thead>
                <tr className="bg-slate-50 text-slate-500">
                  <th className="text-left py-2 px-3 font-semibold">User</th>
                  <th className="text-left py-2 px-3 font-semibold">Username</th>
                  <th className="text-left py-2 px-3 font-semibold">Role</th>
                  <th className="text-left py-2 px-3 font-semibold">Licenses</th>
                </tr>
              </thead>
              <tbody>
                {sortedUsers.map((user) => (
                  <tr key={user.id} className="border-b border-slate-50 hover:bg-slate-50/70">
                    <td className="py-2 px-3">
                      <div className="font-medium text-slate-800">{user.full_name}</div>
                      <div className="text-[11px] text-slate-500">{user.email}</div>
                    </td>
                    <td className="py-2 px-3 text-slate-600">{user.username}</td>
                    <td className="py-2 px-3 text-slate-600">{user.role}</td>
                    <td className="py-2 px-3">
                      {user.assigned_license_ids.length === 0 ? (
                        <span className="inline-flex items-center rounded-full bg-amber-50 text-amber-700 px-2 py-0.5 text-[10px] font-medium">
                          No access
                        </span>
                      ) : (
                        <div className="flex flex-wrap gap-1.5">
                          {user.assigned_license_ids.map((licenseId) => {
                            const license = licenseById.get(licenseId);
                            return (
                              <span
                                key={`${user.id}-${licenseId}`}
                                className="inline-flex items-center gap-1 rounded-full bg-emerald-50 text-emerald-700 px-2 py-0.5 text-[10px] font-medium"
                              >
                                {license?.license_name || `License #${licenseId}`}
                                <button
                                  onClick={() => removeAccess(user.id, licenseId)}
                                  className="rounded-full hover:bg-emerald-100 p-0.5"
                                  title="Remove access"
                                >
                                  <Trash2 className="w-3 h-3" />
                                </button>
                              </span>
                            );
                          })}
                        </div>
                      )}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </div>

      {showAssignModal && (
        <div className="fixed inset-0 z-50 bg-slate-900/40 flex items-center justify-center p-4">
          <div className="w-full max-w-md bg-white rounded-xl border border-slate-200 shadow-xl">
            <div className="px-4 py-3 border-b border-slate-100 flex items-center justify-between">
              <h3 className="text-sm font-semibold text-slate-800">Assign License Access</h3>
              <button onClick={() => setShowAssignModal(false)} className="p-1 rounded-lg hover:bg-slate-100">
                <X className="w-4 h-4 text-slate-500" />
              </button>
            </div>
            <div className="p-4 space-y-3">
              <Field label="User Email">
                <input
                  type="email"
                  value={assignEmail}
                  onChange={(event) => setAssignEmail(event.target.value)}
                  placeholder="Enter registered user email"
                  className={inputClass}
                />
                <p className="mt-1 text-[10px] text-slate-500">Only registered users can be added.</p>
              </Field>
              <Field label="License">
                <select
                  value={selectedLicenseId}
                  onChange={(event) => setSelectedLicenseId(event.target.value ? Number(event.target.value) : "")}
                  className={inputClass}
                >
                  <option value="">Select license</option>
                  {licenses.map((license) => (
                    <option key={license.id} value={license.id} disabled={!license.is_active}>
                      {license.license_name}
                    </option>
                  ))}
                </select>
              </Field>
            </div>
            <div className="px-4 py-3 border-t border-slate-100 flex items-center justify-end gap-2">
              <button
                onClick={() => setShowAssignModal(false)}
                className="h-9 px-3 rounded-lg border border-slate-200 text-xs text-slate-600 hover:bg-slate-50"
              >
                Cancel
              </button>
              <button
                onClick={assignAccess}
                disabled={saving}
                className="h-9 px-3 rounded-lg bg-primary-600 text-white text-xs hover:bg-primary-700 disabled:opacity-50"
              >
                {saving ? "Assigning..." : "Assign"}
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}

function Field({ label, children }: { label: string; children: ReactNode }) {
  return (
    <div>
      <label className="block text-[10px] font-medium text-slate-500 mb-1">{label}</label>
      {children}
    </div>
  );
}

const inputClass =
  "w-full h-9 px-3 rounded-lg border border-slate-200 text-xs focus:outline-none focus:ring-2 focus:ring-primary-500";
