import { useEffect, useMemo, useState, type Dispatch, type SetStateAction } from "react";

import { useMasterAdminAuth } from "../../contexts/MasterAdminAuthContext";
import masterAdminApi from "../../lib/masterAdminApi";

type UserItem = {
  id: number;
  username: string;
  email: string;
  full_name: string;
  role: string;
  is_active: boolean;
  permissions: string[];
  modules?: string[];
  effective_permissions?: string[];
  effective_modules?: string[];
};

type UserDetails = {
  id: number;
  username: string;
  email: string;
  full_name: string;
  phone: string | null;
  role: string;
  is_active: boolean;
  permissions: string[];
  modules: string[];
  effective_permissions?: string[];
  effective_modules?: string[];
};

type PermissionItem = {
  code: string;
  module: string;
  action: string;
};

type EditableUser = {
  username: string;
  email: string;
  full_name: string;
  phone: string;
  role: string;
  is_active: boolean;
  password: string;
};

const MATRIX_ACTIONS = ["view", "open", "create", "edit", "delete", "export", "import", "approve", "reject", "configure", "run_workflow", "close_period"];

function friendlyModule(name: string) {
  return name.replace(/_/g, " ").replace(/\b\w/g, (m: string) => m.toUpperCase());
}

function toModuleSummary(permissions: string[]) {
  const modules = Array.from(new Set((permissions || []).map((p) => p.split(".")[0])));
  return modules.map((m) => friendlyModule(m)).join(", ");
}

function toApiError(error: unknown, fallback: string) {
  const detail = (error as { response?: { data?: { detail?: string } } })?.response?.data?.detail;
  return detail || fallback;
}

export default function MasterAdminUsersPage() {
  const { user: currentUser } = useMasterAdminAuth();
  const [users, setUsers] = useState<UserItem[]>([]);
  const [catalog, setCatalog] = useState<PermissionItem[]>([]);
  const [search, setSearch] = useState("");
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const [selectedUserId, setSelectedUserId] = useState<number | null>(null);
  const [selectedPermissions, setSelectedPermissions] = useState<Set<string>>(new Set());
  const [selectedUserDetails, setSelectedUserDetails] = useState<UserDetails | null>(null);
  const [editableUser, setEditableUser] = useState<EditableUser>({
    username: "",
    email: "",
    full_name: "",
    phone: "",
    role: "USER",
    is_active: true,
    password: "",
  });

  const [newUser, setNewUser] = useState({
    username: "",
    email: "",
    full_name: "",
    password: "",
    confirmPassword: "",
    role: "USER",
    is_active: true,
  });
  const [newUserPermissions, setNewUserPermissions] = useState<Set<string>>(new Set());
  const [saving, setSaving] = useState(false);

  const selectedUser = useMemo(() => users.find((u) => u.id === selectedUserId) || null, [users, selectedUserId]);
  const isEditingSelf = Boolean(currentUser && selectedUserId === currentUser.id);

  const moduleMap = useMemo(() => {
    const map = new Map<string, Set<string>>();
    for (const item of catalog) {
      if (!map.has(item.module)) map.set(item.module, new Set());
      map.get(item.module)?.add(item.action);
    }
    return Array.from(map.entries()).sort((a, b) => a[0].localeCompare(b[0]));
  }, [catalog]);

  async function loadUsers() {
    const response = await masterAdminApi.get<{ items: UserItem[] }>("/master-admin/users", {
      params: { search: search || undefined },
    });
    setUsers(response.data.items || []);
  }

  async function loadCatalog() {
    const response = await masterAdminApi.get<{ items: PermissionItem[] }>("/master-admin/permissions");
    setCatalog(response.data.items || []);
  }

  async function loadUserDetails(userId: number) {
    const response = await masterAdminApi.get<UserDetails>(`/master-admin/users/${userId}`);
    const details = response.data;
    setSelectedUserDetails(details);
    setSelectedPermissions(new Set(details.permissions || []));
    setEditableUser({
      username: details.username || "",
      email: details.email || "",
      full_name: details.full_name || "",
      phone: details.phone || "",
      role: details.role || "USER",
      is_active: Boolean(details.is_active),
      password: "",
    });
  }

  useEffect(() => {
    Promise.all([loadUsers(), loadCatalog()]).catch((err) => setError(toApiError(err, "Could not load data.")));
  }, []);

  useEffect(() => {
    const t = setTimeout(() => loadUsers().catch((err) => setError(toApiError(err, "Could not load users."))), 250);
    return () => clearTimeout(t);
  }, [search]);

  useEffect(() => {
    if (!selectedUserId) {
      setSelectedUserDetails(null);
      setSelectedPermissions(new Set());
      return;
    }
    loadUserDetails(selectedUserId).catch((err) => setError(toApiError(err, "Could not load user details.")));
  }, [selectedUserId]);

  function togglePermission(setter: Dispatch<SetStateAction<Set<string>>>, code: string, checked: boolean) {
    setter((prev) => {
      const next = new Set(prev);
      if (checked) next.add(code);
      else next.delete(code);
      return next;
    });
  }

  function applyModuleToggle(setter: Dispatch<SetStateAction<Set<string>>>, module: string, on: boolean) {
    const codes = catalog.filter((c) => c.module === module).map((c) => c.code);
    setter((prev) => {
      const next = new Set(prev);
      for (const code of codes) {
        if (on) next.add(code);
        else next.delete(code);
      }
      return next;
    });
  }

  function applyAllToggle(setter: Dispatch<SetStateAction<Set<string>>>, on: boolean) {
    const all = catalog.map((c) => c.code);
    setter(() => (on ? new Set(all) : new Set()));
  }

  async function createUser() {
    if (newUser.password !== newUser.confirmPassword) {
      setError("Password and confirm password do not match.");
      return;
    }
    setSaving(true);
    setError("");
    try {
      await masterAdminApi.post("/master-admin/users", {
        username: newUser.username,
        email: newUser.email,
        full_name: newUser.full_name,
        password: newUser.password,
        role: newUser.role,
        is_active: newUser.is_active,
        permissions: Array.from(newUserPermissions),
      });
      setNotice("User created.");
      setNewUser({ username: "", email: "", full_name: "", password: "", confirmPassword: "", role: "USER", is_active: true });
      setNewUserPermissions(new Set());
      await loadUsers();
    } catch (err) {
      setError(toApiError(err, "Could not create user."));
    } finally {
      setSaving(false);
    }
  }

  async function saveUserDetails() {
    if (!selectedUserId) return;
    setSaving(true);
    setError("");
    try {
      const payload: Record<string, unknown> = {
        username: editableUser.username,
        email: editableUser.email,
        full_name: editableUser.full_name,
        phone: editableUser.phone || null,
        role: isEditingSelf ? "MASTER_ADMIN" : editableUser.role,
        is_active: isEditingSelf ? true : editableUser.is_active,
      };
      if (editableUser.password.trim()) {
        payload.password = editableUser.password.trim();
      }
      await masterAdminApi.patch(`/master-admin/users/${selectedUserId}`, payload);
      setNotice("User details updated.");
      setEditableUser((prev) => ({ ...prev, password: "" }));
      await Promise.all([loadUsers(), loadUserDetails(selectedUserId)]);
    } catch (err) {
      setError(toApiError(err, "Could not update user details."));
    } finally {
      setSaving(false);
    }
  }

  async function saveUserPermissions() {
    if (!selectedUserId) return;
    setSaving(true);
    setError("");
    try {
      await masterAdminApi.put(`/master-admin/users/${selectedUserId}/permissions`, {
        permissions: Array.from(selectedPermissions),
      });
      setNotice("Permissions updated.");
      await Promise.all([loadUsers(), loadUserDetails(selectedUserId)]);
    } catch (err) {
      setError(toApiError(err, "Could not update permissions."));
    } finally {
      setSaving(false);
    }
  }

  async function toggleStatus(user: UserItem) {
    if (currentUser?.id === user.id && user.is_active) {
      setError("You cannot disable your own Master Admin account.");
      return;
    }
    try {
      await masterAdminApi.post(`/master-admin/users/${user.id}/status`, { is_active: !user.is_active });
      await loadUsers();
      if (selectedUserId === user.id) {
        await loadUserDetails(user.id);
      }
      setNotice("User status updated.");
    } catch (err) {
      setError(toApiError(err, "Could not update user status."));
    }
  }

  async function deleteUser(user: UserItem) {
    if (currentUser?.id === user.id) {
      setError("You cannot delete your own Master Admin account.");
      return;
    }
    if (!window.confirm(`Delete user ${user.email}? This deactivates account access.`)) return;
    try {
      await masterAdminApi.delete(`/master-admin/users/${user.id}`);
      if (selectedUserId === user.id) {
        setSelectedUserId(null);
      }
      await loadUsers();
      setNotice("User deleted.");
    } catch (err) {
      setError(toApiError(err, "Could not delete user."));
    }
  }

  return (
    <div className="space-y-5">
      <div className="rounded-2xl border border-slate-200 bg-white p-5 shadow-sm">
        <h3 className="text-base font-semibold text-slate-900">Create User</h3>
        <div className="mt-3 grid gap-3 md:grid-cols-3">
          <input value={newUser.full_name} onChange={(e) => setNewUser((p) => ({ ...p, full_name: e.target.value }))} placeholder="Name" className="h-10 rounded-xl border border-slate-200 px-3 text-sm" />
          <input value={newUser.username} onChange={(e) => setNewUser((p) => ({ ...p, username: e.target.value }))} placeholder="Username" className="h-10 rounded-xl border border-slate-200 px-3 text-sm" />
          <input value={newUser.email} onChange={(e) => setNewUser((p) => ({ ...p, email: e.target.value }))} placeholder="Email" className="h-10 rounded-xl border border-slate-200 px-3 text-sm" />
          <input type="password" value={newUser.password} onChange={(e) => setNewUser((p) => ({ ...p, password: e.target.value }))} placeholder="Password" className="h-10 rounded-xl border border-slate-200 px-3 text-sm" />
          <input type="password" value={newUser.confirmPassword} onChange={(e) => setNewUser((p) => ({ ...p, confirmPassword: e.target.value }))} placeholder="Confirm Password" className="h-10 rounded-xl border border-slate-200 px-3 text-sm" />
          <div className="flex gap-2">
            <select value={newUser.role} onChange={(e) => setNewUser((p) => ({ ...p, role: e.target.value }))} className="h-10 rounded-xl border border-slate-200 px-3 text-sm w-full">
              <option value="USER">USER</option>
              <option value="ADMIN">ADMIN</option>
              <option value="MASTER_ADMIN">MASTER_ADMIN</option>
            </select>
            <label className="text-xs flex items-center gap-1"><input type="checkbox" checked={newUser.is_active} onChange={(e) => setNewUser((p) => ({ ...p, is_active: e.target.checked }))} />Active</label>
          </div>
        </div>
        <div className="mt-4 flex gap-2">
          <button onClick={() => applyAllToggle(setNewUserPermissions, true)} className="h-8 rounded-lg border border-slate-200 px-3 text-xs">Select all permissions</button>
          <button onClick={() => applyAllToggle(setNewUserPermissions, false)} className="h-8 rounded-lg border border-slate-200 px-3 text-xs">Clear all permissions</button>
        </div>
        <div className="mt-3 overflow-x-auto">
          <table className="min-w-full text-xs border border-slate-200">
            <thead className="bg-slate-50">
              <tr>
                <th className="border-b px-2 py-2 text-left">Module</th>
                {MATRIX_ACTIONS.map((action) => <th key={action} className="border-b px-2 py-2 text-left">{action}</th>)}
                <th className="border-b px-2 py-2 text-left">Quick</th>
              </tr>
            </thead>
            <tbody>
              {moduleMap.map(([module, actions]) => (
                <tr key={module}>
                  <td className="border-b px-2 py-2 font-medium">{friendlyModule(module)}</td>
                  {MATRIX_ACTIONS.map((action) => {
                    const code = `${module}.${action}`;
                    if (!actions.has(action)) return <td key={action} className="border-b px-2 py-2 text-slate-300">-</td>;
                    return <td key={action} className="border-b px-2 py-2"><input type="checkbox" checked={newUserPermissions.has(code)} onChange={(e) => togglePermission(setNewUserPermissions, code, e.target.checked)} /></td>;
                  })}
                  <td className="border-b px-2 py-2">
                    <button className="mr-2 text-blue-700" onClick={() => applyModuleToggle(setNewUserPermissions, module, true)}>All</button>
                    <button className="text-slate-700" onClick={() => applyModuleToggle(setNewUserPermissions, module, false)}>Clear</button>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
        <button disabled={saving} onClick={createUser} className="mt-4 h-10 rounded-xl bg-slate-900 px-4 text-sm font-semibold text-white disabled:opacity-60">Create User</button>
      </div>

      <div className="rounded-2xl border border-slate-200 bg-white p-5 shadow-sm">
        <div className="flex items-center justify-between">
          <h3 className="text-base font-semibold text-slate-900">Users</h3>
          <input value={search} onChange={(e) => setSearch(e.target.value)} placeholder="Search users" className="h-10 rounded-xl border border-slate-200 px-3 text-sm" />
        </div>
        {error ? <p className="mt-3 text-sm text-rose-700">{error}</p> : null}
        {notice ? <p className="mt-3 text-sm text-emerald-700">{notice}</p> : null}
        <div className="mt-4 overflow-x-auto">
          <table className="min-w-full text-sm">
            <thead><tr className="border-b"><th className="py-2 text-left">Name</th><th className="py-2 text-left">Email</th><th className="py-2 text-left">Status</th><th className="py-2 text-left">Assigned Modules</th><th className="py-2 text-left">Actions</th></tr></thead>
            <tbody>
              {users.map((user) => (
                <tr key={user.id} className="border-b">
                  <td className="py-2">{user.full_name}</td>
                  <td className="py-2">{user.email}</td>
                  <td className="py-2">{user.is_active ? "Active" : "Disabled"}</td>
                  <td className="py-2">{toModuleSummary(user.effective_permissions?.length ? user.effective_permissions : user.permissions)}</td>
                  <td className="py-2">
                    <div className="flex flex-wrap gap-3 text-sm">
                      <button onClick={() => setSelectedUserId(user.id)} className="text-blue-700">View/Edit</button>
                      <button
                        onClick={() => toggleStatus(user)}
                        disabled={currentUser?.id === user.id && user.is_active}
                        className="text-slate-700 disabled:cursor-not-allowed disabled:text-slate-400"
                      >
                        {user.is_active ? "Disable" : "Enable"}
                      </button>
                      <button
                        onClick={() => deleteUser(user)}
                        disabled={currentUser?.id === user.id}
                        className="text-rose-700 disabled:cursor-not-allowed disabled:text-slate-400"
                      >
                        Delete
                      </button>
                    </div>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </div>

      {selectedUser ? (
        <div className="rounded-2xl border border-slate-200 bg-white p-5 shadow-sm space-y-4">
          <div className="flex items-center justify-between">
            <h3 className="text-base font-semibold text-slate-900">Edit User: {selectedUser.full_name}</h3>
          </div>

          <div className="grid gap-3 md:grid-cols-3">
            <input
              value={editableUser.full_name}
              onChange={(e) => setEditableUser((prev) => ({ ...prev, full_name: e.target.value }))}
              placeholder="Full name"
              className="h-10 rounded-xl border border-slate-200 px-3 text-sm"
            />
            <input
              value={editableUser.username}
              onChange={(e) => setEditableUser((prev) => ({ ...prev, username: e.target.value }))}
              placeholder="Username"
              className="h-10 rounded-xl border border-slate-200 px-3 text-sm"
            />
            <input
              value={editableUser.email}
              onChange={(e) => setEditableUser((prev) => ({ ...prev, email: e.target.value }))}
              placeholder="Email"
              className="h-10 rounded-xl border border-slate-200 px-3 text-sm"
            />
            <input
              value={editableUser.phone}
              onChange={(e) => setEditableUser((prev) => ({ ...prev, phone: e.target.value }))}
              placeholder="Phone"
              className="h-10 rounded-xl border border-slate-200 px-3 text-sm"
            />
            <select
              value={editableUser.role}
              onChange={(e) => setEditableUser((prev) => ({ ...prev, role: e.target.value }))}
              disabled={isEditingSelf}
              className="h-10 rounded-xl border border-slate-200 px-3 text-sm disabled:bg-slate-50 disabled:text-slate-500"
            >
              <option value="USER">USER</option>
              <option value="ADMIN">ADMIN</option>
              <option value="MASTER_ADMIN">MASTER_ADMIN</option>
            </select>
            <input
              type="password"
              value={editableUser.password}
              onChange={(e) => setEditableUser((prev) => ({ ...prev, password: e.target.value }))}
              placeholder="New password (optional)"
              className="h-10 rounded-xl border border-slate-200 px-3 text-sm"
            />
          </div>

          <div className="flex flex-wrap items-center gap-3">
            <label className="text-xs flex items-center gap-1">
              <input
                type="checkbox"
                checked={editableUser.is_active}
                disabled={isEditingSelf}
                onChange={(e) => setEditableUser((prev) => ({ ...prev, is_active: e.target.checked }))}
              />
              Active
            </label>
            <button onClick={saveUserDetails} disabled={saving || !selectedUserDetails} className="h-8 rounded-lg bg-slate-900 px-3 text-xs font-semibold text-white disabled:opacity-60">Save User Details</button>
          </div>

          <div className="flex items-center justify-between">
            <h4 className="text-sm font-semibold text-slate-900">Manage Permissions</h4>
            <div className="flex gap-2">
              <button onClick={() => applyAllToggle(setSelectedPermissions, true)} className="h-8 rounded-lg border border-slate-200 px-3 text-xs">Select all</button>
              <button onClick={() => applyAllToggle(setSelectedPermissions, false)} className="h-8 rounded-lg border border-slate-200 px-3 text-xs">Clear all</button>
              <button onClick={saveUserPermissions} disabled={saving} className="h-8 rounded-lg bg-slate-900 px-3 text-xs font-semibold text-white">Save Permissions</button>
            </div>
          </div>

          <div className="overflow-x-auto">
            <table className="min-w-full text-xs border border-slate-200">
              <thead className="bg-slate-50"><tr><th className="border-b px-2 py-2 text-left">Module</th>{MATRIX_ACTIONS.map((action) => <th key={action} className="border-b px-2 py-2 text-left">{action}</th>)}<th className="border-b px-2 py-2 text-left">Quick</th></tr></thead>
              <tbody>
                {moduleMap.map(([module, actions]) => (
                  <tr key={module}>
                    <td className="border-b px-2 py-2 font-medium">{friendlyModule(module)}</td>
                    {MATRIX_ACTIONS.map((action) => {
                      const code = `${module}.${action}`;
                      if (!actions.has(action)) return <td key={action} className="border-b px-2 py-2 text-slate-300">-</td>;
                      return <td key={action} className="border-b px-2 py-2"><input type="checkbox" checked={selectedPermissions.has(code)} onChange={(e) => togglePermission(setSelectedPermissions, code, e.target.checked)} /></td>;
                    })}
                    <td className="border-b px-2 py-2">
                      <button className="mr-2 text-blue-700" onClick={() => applyModuleToggle(setSelectedPermissions, module, true)}>All</button>
                      <button className="text-slate-700" onClick={() => applyModuleToggle(setSelectedPermissions, module, false)}>Clear</button>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      ) : null}
    </div>
  );
}
