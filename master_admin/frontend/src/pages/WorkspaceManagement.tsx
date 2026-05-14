import { FormEvent, useEffect, useState } from "react";
import axios from "axios";

import { MaCard, MaEmpty, MaModal, MaSkeletonTable } from "../components/master-admin/MaUi";
import { useMaToast } from "../components/master-admin/MaToast";
import { api } from "../lib/api";

export function WorkspaceManagement() {
  const { show } = useMaToast();
  const [rows, setRows] = useState<any[]>([]);
  const [users, setUsers] = useState<any[]>([]);
  const [loading, setLoading] = useState(true);
  const [open, setOpen] = useState(false);
  const [assignOpen, setAssignOpen] = useState(false);
  const [form, setForm] = useState({ workspace_name: "", owner_user_id: "" });
  const [assign, setAssign] = useState({ workspace_id: "", user_id: "" });

  const load = async () => {
    setLoading(true);
    try {
      const [w, u] = await Promise.all([api.get("/master-admin/workspaces"), api.get("/master-admin/users")]);
      setRows(w.data || []);
      setUsers(u.data || []);
    } catch (error) {
      const msg = axios.isAxiosError(error) ? (error.response?.data?.message || error.response?.data?.detail || error.message) : "Failed to load workspace data";
      show(typeof msg === "string" ? msg : "Failed to load workspace data", "error");
    } finally { setLoading(false); }
  };

  useEffect(() => { load(); }, []);

  const createWorkspace = async (e: FormEvent) => {
    e.preventDefault();
    try {
      await api.post("/master-admin/workspaces", { workspace_name: form.workspace_name, owner_user_id: form.owner_user_id ? Number(form.owner_user_id) : undefined });
      show("Workspace created", "success");
      setOpen(false);
      await load();
    } catch (error) {
      const msg = axios.isAxiosError(error) ? (error.response?.data?.message || error.response?.data?.detail || error.message) : "Failed to create workspace";
      show(typeof msg === "string" ? msg : "Failed to create workspace", "error");
    }
  };

  const addUser = async (e: FormEvent) => {
    e.preventDefault();
    try {
      await api.post(`/master-admin/workspaces/${assign.workspace_id}/users`, { user_id: Number(assign.user_id) });
      show("User assigned", "success");
      setAssignOpen(false);
      await load();
    } catch (error) {
      const msg = axios.isAxiosError(error) ? (error.response?.data?.message || error.response?.data?.detail || error.message) : "Failed to assign user";
      show(typeof msg === "string" ? msg : "Failed to assign user", "error");
    }
  };

  return (
    <section className="page">
      <h1 className="page-title">Workspace Management</h1>
      <p className="page-subtitle">Control workspace ownership, membership, and collaborator limits.</p>

      <MaCard
        title="Workspaces"
        actions={<div className="ma-actions-row"><button className="btn-secondary" onClick={() => setAssignOpen(true)}>Add User</button><button onClick={() => setOpen(true)}>Create Workspace</button></div>}
      >
        {loading ? <MaSkeletonTable /> : rows.length === 0 ? <MaEmpty title="No workspaces found" description="Create a workspace to begin assignment." /> : (
          <div className="table-wrap"><table><thead><tr><th>Workspace</th><th>Owner</th><th>Status</th><th>Active Collaborators</th></tr></thead><tbody>{rows.map((r) => <tr key={r.id}><td>{r.workspace_name}</td><td>{r.owner_username || "-"}</td><td><span className={`badge ${r.is_active ? "active" : "inactive"}`}>{r.is_active ? "Active" : "Disabled"}</span></td><td>{r.member_count}</td></tr>)}</tbody></table></div>
        )}
      </MaCard>

      <MaModal open={open} title="Create Workspace" onClose={() => setOpen(false)}>
        <form onSubmit={createWorkspace} className="grid-form">
          <div className="form-field"><label className="field-label">Workspace Name</label><input onChange={(e) => setForm({ ...form, workspace_name: e.target.value })} required /></div>
          <div className="form-field"><label className="field-label">Owner User</label><select onChange={(e) => setForm({ ...form, owner_user_id: e.target.value })}><option value="">Select owner</option>{users.map((u) => <option key={u.id} value={u.id}>{u.full_name} ({u.email})</option>)}</select></div>
          <div className="ma-actions-row ma-span-2"><button className="btn-secondary" type="button" onClick={() => setOpen(false)}>Cancel</button><button type="submit">Create Workspace</button></div>
        </form>
      </MaModal>

      <MaModal open={assignOpen} title="Add User to Workspace" onClose={() => setAssignOpen(false)}>
        <form onSubmit={addUser} className="grid-form">
          <div className="form-field"><label className="field-label">Workspace</label><select onChange={(e) => setAssign({ ...assign, workspace_id: e.target.value })}><option value="">Select workspace</option>{rows.map((w) => <option key={w.id} value={w.id}>{w.workspace_name}</option>)}</select></div>
          <div className="form-field"><label className="field-label">User</label><select onChange={(e) => setAssign({ ...assign, user_id: e.target.value })}><option value="">Select user</option>{users.map((u) => <option key={u.id} value={u.id}>{u.full_name} ({u.email})</option>)}</select></div>
          <div className="ma-actions-row ma-span-2"><button className="btn-secondary" type="button" onClick={() => setAssignOpen(false)}>Cancel</button><button type="submit">Assign User</button></div>
        </form>
      </MaModal>
    </section>
  );
}
