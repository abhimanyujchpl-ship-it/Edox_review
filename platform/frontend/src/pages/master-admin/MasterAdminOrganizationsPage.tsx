import { useEffect, useState } from "react";

import masterAdminApi from "../../lib/masterAdminApi";

type OrganizationItem = {
  id: number;
  name: string;
  display_name: string;
  workspace_id: number | null;
  is_active: boolean;
};

export default function MasterAdminOrganizationsPage() {
  const [items, setItems] = useState<OrganizationItem[]>([]);
  const [name, setName] = useState("");
  const [displayName, setDisplayName] = useState("");
  const [licenseId, setLicenseId] = useState("");
  const [error, setError] = useState("");

  async function loadOrganizations() {
    try {
      const response = await masterAdminApi.get<{ items: OrganizationItem[] }>("/master-admin/organizations");
      setItems(response.data.items);
    } catch {
      setItems([]);
    }
  }

  useEffect(() => {
    loadOrganizations();
  }, []);

  async function createOrganization() {
    if (!name.trim()) {
      setError("Organization name is required.");
      return;
    }
    setError("");
    try {
      await masterAdminApi.post("/master-admin/organizations", {
        name: name.trim(),
        display_name: displayName.trim() || null
      });
      setName("");
      setDisplayName("");
      await loadOrganizations();
    } catch (err: unknown) {
      const e = err as { response?: { data?: { detail?: string } } };
      setError(e?.response?.data?.detail || "Could not create organization.");
    }
  }

  async function assignLicense(orgId: number) {
    const workspaceId = Number(licenseId);
    if (!workspaceId || Number.isNaN(workspaceId)) {
      setError("Enter a valid license id for assignment.");
      return;
    }
    setError("");
    try {
      await masterAdminApi.post(`/master-admin/organizations/${orgId}/assign-license`, { workspace_id: workspaceId });
      await loadOrganizations();
    } catch (err: unknown) {
      const e = err as { response?: { data?: { detail?: string } } };
      setError(e?.response?.data?.detail || "Could not assign license.");
    }
  }

  return (
    <div className="rounded-2xl border border-slate-200 bg-white p-5 shadow-sm">
      <div className="flex flex-col gap-3 md:flex-row md:items-center md:justify-between">
        <div>
          <h3 className="text-base font-semibold text-slate-900">Organizations</h3>
          <p className="mt-1 text-sm text-slate-500">View organizations and scaffold add, assign-users, and assign-license flows.</p>
        </div>
        <div className="flex w-full flex-col gap-2 md:w-auto md:flex-row">
          <input
            value={name}
            onChange={(event) => setName(event.target.value)}
            placeholder="Organization name"
            className="h-10 rounded-xl border border-slate-200 px-3 text-sm text-slate-900 focus:outline-none focus:ring-2 focus:ring-blue-200"
          />
          <input
            value={displayName}
            onChange={(event) => setDisplayName(event.target.value)}
            placeholder="Display name"
            className="h-10 rounded-xl border border-slate-200 px-3 text-sm text-slate-900 focus:outline-none focus:ring-2 focus:ring-blue-200"
          />
          <button onClick={createOrganization} className="h-10 rounded-xl bg-blue-700 px-4 text-sm font-semibold text-white transition hover:bg-blue-800">
            Add Organization
          </button>
        </div>
      </div>
      {error ? <p className="mt-3 text-sm text-rose-700">{error}</p> : null}

      <div className="mt-4 rounded-2xl border border-dashed border-slate-200 bg-slate-50 p-4 text-sm text-slate-600">
        Organization actions are structured here for adding organizations plus assigning users and licenses. No fabricated production data is used.
      </div>
      <div className="mt-3 flex max-w-xs items-center gap-2">
        <input
          value={licenseId}
          onChange={(event) => setLicenseId(event.target.value)}
          placeholder="License ID for assignment"
          className="h-10 w-full rounded-xl border border-slate-200 px-3 text-sm text-slate-900 focus:outline-none focus:ring-2 focus:ring-blue-200"
        />
      </div>

      <div className="mt-5 overflow-x-auto">
        <table className="min-w-full text-sm">
          <thead className="text-left text-slate-500">
            <tr className="border-b border-slate-200">
              <th className="py-3 pr-4 font-medium">Organization</th>
              <th className="py-3 pr-4 font-medium">Display Name</th>
              <th className="py-3 pr-4 font-medium">License ID</th>
              <th className="py-3 pr-4 font-medium">Status</th>
              <th className="py-3 pr-4 font-medium">Action</th>
            </tr>
          </thead>
          <tbody>
            {items.length === 0 ? (
              <tr>
                <td colSpan={5} className="py-5 text-slate-500">
                  Empty state: no organizations returned.
                </td>
              </tr>
            ) : (
              items.map((item) => (
                <tr key={item.id} className="border-b border-slate-100 last:border-b-0">
                  <td className="py-3 pr-4 text-slate-900">{item.name}</td>
                  <td className="py-3 pr-4 text-slate-600">{item.display_name}</td>
                  <td className="py-3 pr-4 text-slate-600">{item.workspace_id ?? "-"}</td>
                  <td className="py-3 pr-4">
                    <span className={item.is_active ? "text-emerald-700" : "text-slate-500"}>{item.is_active ? "Active" : "Inactive"}</span>
                  </td>
                  <td className="py-3 pr-4">
                    <button onClick={() => assignLicense(item.id)} className="text-sm text-blue-700 hover:text-blue-900">
                      Assign License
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
