import { useEffect, useState } from "react";

import masterAdminApi from "../../lib/masterAdminApi";

type UserItem = {
  id: number;
  username: string;
  email: string;
  role: string;
  is_active: boolean;
};

export default function MasterAdminUsersPage() {
  const [items, setItems] = useState<UserItem[]>([]);
  const [search, setSearch] = useState("");
  const [error, setError] = useState("");

  async function loadUsers() {
    try {
      const response = await masterAdminApi.get<{ items: UserItem[] }>("/master-admin/users", { params: { search: search || undefined } });
      setItems(response.data.items);
    } catch {
      setItems([]);
    }
  }

  useEffect(() => {
    loadUsers();
  }, [search]);

  async function changeRole(userId: number, role: string) {
    try {
      await masterAdminApi.post(`/master-admin/users/${userId}/role`, { role });
      await loadUsers();
    } catch {
      setError("Could not update role.");
    }
  }

  async function toggleStatus(userId: number, isActive: boolean) {
    try {
      await masterAdminApi.post(`/master-admin/users/${userId}/status`, { is_active: !isActive });
      await loadUsers();
    } catch {
      setError("Could not update user status.");
    }
  }

  return (
    <div className="rounded-2xl border border-slate-200 bg-white p-5 shadow-sm">
      <div className="flex flex-col gap-3 md:flex-row md:items-center md:justify-between">
        <div>
          <h3 className="text-base font-semibold text-slate-900">Users</h3>
          <p className="mt-1 text-sm text-slate-500">Search users, adjust status, assign roles, and disable accounts from one workspace.</p>
        </div>
        <input
          value={search}
          onChange={(event) => setSearch(event.target.value)}
          placeholder="Search users"
          className="h-10 rounded-xl border border-slate-200 px-3 text-sm text-slate-900 focus:outline-none focus:ring-2 focus:ring-blue-200 focus:border-blue-500"
        />
      </div>

      <div className="mt-4 rounded-2xl border border-dashed border-slate-200 bg-slate-50 p-4 text-sm text-slate-600">
        Action scaffolding: change user status, assign roles, and disable users. Data shown below is live from the backend when available.
      </div>
      {error ? <p className="mt-3 text-sm text-rose-700">{error}</p> : null}

      <div className="mt-5 overflow-x-auto">
        <table className="min-w-full text-sm">
          <thead className="text-left text-slate-500">
            <tr className="border-b border-slate-200">
              <th className="py-3 pr-4 font-medium">Email</th>
              <th className="py-3 pr-4 font-medium">Username</th>
              <th className="py-3 pr-4 font-medium">Role</th>
              <th className="py-3 pr-4 font-medium">Status</th>
              <th className="py-3 pr-4 font-medium">Actions</th>
            </tr>
          </thead>
          <tbody>
            {items.length === 0 ? (
              <tr>
                <td colSpan={5} className="py-5 text-slate-500">
                  Empty state: no users returned.
                </td>
              </tr>
            ) : (
              items.map((item) => (
                <tr key={item.id} className="border-b border-slate-100 last:border-b-0">
                  <td className="py-3 pr-4 text-slate-900">{item.email}</td>
                  <td className="py-3 pr-4 text-slate-600">{item.username}</td>
                  <td className="py-3 pr-4 text-slate-600">{item.role}</td>
                  <td className="py-3 pr-4">
                    <span className={item.is_active ? "text-emerald-700" : "text-slate-500"}>{item.is_active ? "Active" : "Disabled"}</span>
                  </td>
                  <td className="py-3 pr-4">
                    <div className="flex flex-wrap gap-3">
                      <button onClick={() => toggleStatus(item.id, item.is_active)} className="text-sm text-blue-700 hover:text-blue-900">
                        {item.is_active ? "Disable" : "Enable"}
                      </button>
                      <button onClick={() => changeRole(item.id, "USER")} className="text-sm text-slate-700 hover:text-slate-900">
                        USER
                      </button>
                      <button onClick={() => changeRole(item.id, "ADMIN")} className="text-sm text-slate-700 hover:text-slate-900">
                        ADMIN
                      </button>
                      <button onClick={() => changeRole(item.id, "MASTER_ADMIN")} className="text-sm text-slate-700 hover:text-slate-900">
                        MASTER_ADMIN
                      </button>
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
