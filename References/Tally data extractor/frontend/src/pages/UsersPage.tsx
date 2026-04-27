import { useEffect, useState } from 'react';
import api from '../lib/api';
import { useAuth } from '../contexts/AuthContext';
import { Plus, Edit2, Trash2, Save, X } from 'lucide-react';
import { useToast } from '../contexts/ToastContext';

const ROLES = ['super_admin', 'admin', 'operator', 'viewer'];

export default function UsersPage() {
  const { user: me } = useAuth();
  const toast = useToast();
  const [users, setUsers] = useState<any[]>([]);
  const [showForm, setShowForm] = useState(false);
  const [editing, setEditing] = useState<any>(null);
  const [form, setForm] = useState({ username: '', email: '', full_name: '', password: '', role: 'viewer' });

  const load = () => api.get('/auth/users').then(r => setUsers(r.data));
  useEffect(() => { load(); }, []);

  const resetForm = () => {
    setForm({ username: '', email: '', full_name: '', password: '', role: 'viewer' });
    setEditing(null);
    setShowForm(false);
  };

  const save = async () => {
    try {
      if (editing) {
        await api.put(`/auth/users/${editing.id}`, { email: form.email, full_name: form.full_name, role: form.role });
      } else {
        await api.post('/auth/users', form);
      }
      resetForm();
      load();
    } catch (e: any) {
      toast.error(e.response?.data?.detail || 'Failed to save');
    }
  };

  const del = async (id: number) => {
    if (!confirm('Delete this user?')) return;
    try {
      await api.delete(`/auth/users/${id}`);
      load();
    } catch (e: any) {
      toast.error(e.response?.data?.detail || 'Failed to delete');
    }
  };

  const roleColor: Record<string, string> = {
    super_admin: 'bg-red-50 text-red-700', admin: 'bg-violet-50 text-violet-700',
    operator: 'bg-blue-50 text-blue-700', viewer: 'bg-slate-100 text-slate-600',
  };

  return (
    <div className="space-y-4 max-w-4xl">
      <div className="flex items-center justify-between">
        <h1 className="text-xl font-bold text-slate-900">User Management</h1>
        <button onClick={() => { resetForm(); setShowForm(true); }}
          className="h-9 px-4 rounded-lg bg-primary-600 text-white text-xs font-medium hover:bg-primary-700 transition flex items-center gap-1.5">
          <Plus className="w-3.5 h-3.5" /> Add User
        </button>
      </div>

      {showForm && (
        <div className="bg-white rounded-xl border border-slate-200 p-4">
          <div className="flex justify-between mb-3">
            <h3 className="text-sm font-semibold text-slate-800">{editing ? 'Edit User' : 'New User'}</h3>
            <button onClick={resetForm}><X className="w-4 h-4 text-slate-400" /></button>
          </div>
          <div className="grid sm:grid-cols-2 gap-3">
            <div>
              <label className="block text-[10px] font-medium text-slate-500 mb-1">Username</label>
              <input type="text" value={form.username} onChange={e => setForm({ ...form, username: e.target.value })}
                disabled={!!editing} className="w-full h-9 px-3 rounded-lg border border-slate-200 text-xs focus:outline-none focus:ring-2 focus:ring-primary-500 disabled:bg-slate-50" />
            </div>
            <div>
              <label className="block text-[10px] font-medium text-slate-500 mb-1">Email</label>
              <input type="email" value={form.email} onChange={e => setForm({ ...form, email: e.target.value })}
                className="w-full h-9 px-3 rounded-lg border border-slate-200 text-xs focus:outline-none focus:ring-2 focus:ring-primary-500" />
            </div>
            <div>
              <label className="block text-[10px] font-medium text-slate-500 mb-1">Full Name</label>
              <input type="text" value={form.full_name} onChange={e => setForm({ ...form, full_name: e.target.value })}
                className="w-full h-9 px-3 rounded-lg border border-slate-200 text-xs focus:outline-none focus:ring-2 focus:ring-primary-500" />
            </div>
            {!editing && (
              <div>
                <label className="block text-[10px] font-medium text-slate-500 mb-1">Password</label>
                <input type="password" value={form.password} onChange={e => setForm({ ...form, password: e.target.value })}
                  className="w-full h-9 px-3 rounded-lg border border-slate-200 text-xs focus:outline-none focus:ring-2 focus:ring-primary-500" />
              </div>
            )}
            <div>
              <label className="block text-[10px] font-medium text-slate-500 mb-1">Role</label>
              <select value={form.role} onChange={e => setForm({ ...form, role: e.target.value })}
                className="w-full h-9 px-3 rounded-lg border border-slate-200 text-xs bg-white focus:outline-none focus:ring-2 focus:ring-primary-500">
                {ROLES.map(r => <option key={r} value={r}>{r.replace('_', ' ')}</option>)}
              </select>
            </div>
          </div>
          <div className="mt-4 flex gap-2">
            <button onClick={save} className="h-9 px-5 rounded-lg bg-primary-600 text-white text-xs font-medium hover:bg-primary-700 transition flex items-center gap-1.5">
              <Save className="w-3.5 h-3.5" /> {editing ? 'Update' : 'Create'}
            </button>
            <button onClick={resetForm} className="h-9 px-4 rounded-lg border border-slate-200 text-xs hover:bg-slate-50 transition">Cancel</button>
          </div>
        </div>
      )}

      <div className="grid gap-2">
        {users.map(u => (
          <div key={u.id} className="bg-white rounded-xl border border-slate-200 p-3 flex items-center justify-between hover:shadow-sm transition-shadow">
            <div className="flex items-center gap-3">
              <div className="w-9 h-9 rounded-full bg-primary-100 text-primary-700 flex items-center justify-center text-sm font-bold">
                {u.full_name?.charAt(0).toUpperCase()}
              </div>
              <div>
                <div className="flex items-center gap-2">
                  <span className="text-sm font-semibold text-slate-800">{u.full_name}</span>
                  <span className={`px-2 py-0.5 rounded-full text-[10px] font-bold capitalize ${roleColor[u.role] || ''}`}>
                    {u.role.replace('_', ' ')}
                  </span>
                  {!u.is_active && <span className="px-2 py-0.5 rounded-full bg-red-50 text-red-600 text-[10px] font-bold">Inactive</span>}
                </div>
                <p className="text-[10px] text-slate-400 mt-0.5">{u.username} &bull; {u.email}</p>
              </div>
            </div>
            <div className="flex gap-1">
              <button onClick={() => { setForm(u); setEditing(u); setShowForm(true); }}
                className="p-1.5 rounded-lg hover:bg-slate-100 text-slate-400 hover:text-primary-500 transition">
                <Edit2 className="w-3.5 h-3.5" />
              </button>
              {u.id !== me?.id && (
                <button onClick={() => del(u.id)}
                  className="p-1.5 rounded-lg hover:bg-red-50 text-slate-400 hover:text-red-500 transition">
                  <Trash2 className="w-3.5 h-3.5" />
                </button>
              )}
            </div>
          </div>
        ))}
      </div>
    </div>
  );
}
