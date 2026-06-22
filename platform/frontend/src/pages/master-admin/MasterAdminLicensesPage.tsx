import { useEffect, useState } from "react";

import masterAdminApi from "../../lib/masterAdminApi";

type LicenseItem = {
  id: number;
  business_license_id?: number | null;
  license_name: string;
  owner_username: string | null;
  is_active: boolean;
  plan_name?: string | null;
  max_collaborators?: number;
  expiry_date?: string | null;
};

function toApiError(error: unknown, fallback: string) {
  const detail = (error as { response?: { data?: { detail?: string } } })?.response?.data?.detail;
  return detail || fallback;
}

export default function MasterAdminLicensesPage() {
  const [items, setItems] = useState<LicenseItem[]>([]);
  const [licenseName, setLicenseName] = useState("");
  const [ownerUsername, setOwnerUsername] = useState("");
  const [error, setError] = useState("");
  const [saving, setSaving] = useState(false);

  async function loadLicenses() {
    try {
      const response = await masterAdminApi.get<{ items: LicenseItem[] }>("/master-admin/licenses");
      setItems(response.data.items);
      setError("");
    } catch (err: unknown) {
      setItems([]);
      setError(toApiError(err, "Could not load licenses."));
    }
  }

  useEffect(() => {
    loadLicenses();
  }, []);

  async function createLicense() {
    if (!licenseName.trim() || !ownerUsername.trim()) {
      setError("License name and owner username are required.");
      return;
    }
    setSaving(true);
    setError("");
    try {
      await masterAdminApi.post("/master-admin/licenses", {
        license_name: licenseName.trim(),
        owner_username: ownerUsername.trim() || null,
        is_active: true
      });
      setLicenseName("");
      setOwnerUsername("");
      await loadLicenses();
    } catch (err: unknown) {
      setError(toApiError(err, "Server error, please try again."));
    } finally {
      setSaving(false);
    }
  }

  async function toggleLicense(item: LicenseItem) {
    try {
      await masterAdminApi.patch(`/master-admin/licenses/${item.id}`, { is_active: !item.is_active });
      await loadLicenses();
    } catch (err: unknown) {
      setError(toApiError(err, "Could not update license status."));
    }
  }

  return (
    <div className="rounded-2xl border border-slate-200 bg-white p-5 shadow-sm">
      <div className="flex flex-col gap-3 md:flex-row md:items-center md:justify-between">
        <div>
          <h3 className="text-base font-semibold text-slate-900">Licenses</h3>
          <p className="mt-1 text-sm text-slate-500">View licenses, owners, expiry, and status.</p>
        </div>
        <div className="flex w-full flex-col gap-2 md:w-auto md:flex-row">
          <input
            value={licenseName}
            onChange={(event) => setLicenseName(event.target.value)}
            placeholder="License name"
            className="h-10 rounded-xl border border-slate-200 px-3 text-sm text-slate-900 focus:outline-none focus:ring-2 focus:ring-blue-200"
          />
          <input
            value={ownerUsername}
            onChange={(event) => setOwnerUsername(event.target.value)}
            placeholder="Owner username"
            className="h-10 rounded-xl border border-slate-200 px-3 text-sm text-slate-900 focus:outline-none focus:ring-2 focus:ring-blue-200"
          />
          <button
            disabled={saving}
            onClick={createLicense}
            className="h-10 rounded-xl bg-blue-700 px-4 text-sm font-semibold text-white transition hover:bg-blue-800 disabled:opacity-60"
          >
            {saving ? "Saving..." : "Create License"}
          </button>
        </div>
      </div>

      {error ? <p className="mt-3 text-sm text-rose-700">{error}</p> : null}

      <div className="mt-5 overflow-x-auto">
        <table className="min-w-full text-sm">
          <thead className="text-left text-slate-500">
            <tr className="border-b border-slate-200">
              <th className="py-3 pr-4 font-medium">License</th>
              <th className="py-3 pr-4 font-medium">Owner</th>
              <th className="py-3 pr-4 font-medium">Plan</th>
              <th className="py-3 pr-4 font-medium">Expiry</th>
              <th className="py-3 pr-4 font-medium">Status</th>
              <th className="py-3 pr-4 font-medium">Action</th>
            </tr>
          </thead>
          <tbody>
            {items.length === 0 ? (
              <tr>
                <td colSpan={6} className="py-5 text-slate-500">
                  Empty state: no licenses returned.
                </td>
              </tr>
            ) : (
              items.map((item) => (
                <tr key={item.id} className="border-b border-slate-100 last:border-b-0">
                  <td className="py-3 pr-4 text-slate-900">{item.license_name}</td>
                  <td className="py-3 pr-4 text-slate-600">{item.owner_username || "-"}</td>
                  <td className="py-3 pr-4 text-slate-600">{item.plan_name || "-"}</td>
                  <td className="py-3 pr-4 text-slate-600">{item.expiry_date ? item.expiry_date.slice(0, 10) : "-"}</td>
                  <td className="py-3 pr-4">
                    <span className={item.is_active ? "text-emerald-700" : "text-slate-500"}>{item.is_active ? "Active" : "Inactive"}</span>
                  </td>
                  <td className="py-3 pr-4">
                    <button onClick={() => toggleLicense(item)} className="text-sm text-blue-700 hover:text-blue-900">
                      {item.is_active ? "Mark Inactive" : "Mark Active"}
                    </button>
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
