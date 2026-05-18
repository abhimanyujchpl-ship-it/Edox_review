import { useEffect, useState } from "react";

import masterAdminApi from "../../lib/masterAdminApi";

type SettingsData = {
  permissions: string[];
  tenant_group_count: number;
};

export default function MasterAdminSettingsPage() {
  const [data, setData] = useState<SettingsData | null>(null);

  useEffect(() => {
    masterAdminApi
      .get<SettingsData>("/master-admin/settings")
      .then((response) => setData(response.data))
      .catch(() => setData(null));
  }, []);

  return (
    <div className="rounded-2xl border border-slate-200 bg-white p-5 shadow-sm">
      <h3 className="text-base font-semibold text-slate-900">Settings</h3>
      <p className="mt-1 text-sm text-slate-500">Permission scope and platform-level operational placeholders for Master Admin.</p>

      <div className="mt-5 grid gap-3 md:grid-cols-2">
        {(data?.permissions || []).map((permission) => (
          <div key={permission} className="rounded-xl border border-slate-200 bg-slate-50 px-4 py-3 text-sm text-slate-700">
            {permission}
          </div>
        ))}
      </div>

      <div className="mt-5 rounded-2xl border border-dashed border-slate-200 bg-slate-50 p-4 text-sm text-slate-600">
        Tenant groups: {data?.tenant_group_count ?? 0}. This space can be extended for audit settings, internal flags, and platform controls.
      </div>
    </div>
  );
}
