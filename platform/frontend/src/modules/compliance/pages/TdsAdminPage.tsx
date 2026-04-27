import { useEffect, useState } from "react";

import { useToast } from "../../../contexts/ToastContext";
import api from "../../../lib/api";
import { toErrorMessage } from "../lib/tdsHelpers";

type Profile = {
  id: string;
  email: string;
  name: string | null;
  isActive: boolean;
};

type UserRow = {
  id: string;
  email: string;
  name: string | null;
  role: "ADMIN" | "ACCOUNTANT" | "VIEWER";
  isActive: boolean;
};

export default function TdsAdminPage() {
  const toast = useToast();
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [profile, setProfile] = useState<Profile | null>(null);
  const [profileName, setProfileName] = useState("");
  const [users, setUsers] = useState<UserRow[]>([]);
  const [saving, setSaving] = useState(false);
  const [inviteEmail, setInviteEmail] = useState("");
  const [inviteName, setInviteName] = useState("");
  const [inviteRole, setInviteRole] = useState<"ADMIN" | "ACCOUNTANT" | "VIEWER">("VIEWER");

  async function loadData() {
    setLoading(true);
    setError("");
    try {
      const [profileRes, usersRes] = await Promise.all([
        api.get<{ profile: Profile }>("/compliance/tds/admin/profile"),
        api.get<{ users: UserRow[] }>("/compliance/tds/admin/users"),
      ]);
      const p = profileRes.data?.profile || null;
      setProfile(p);
      setProfileName(p?.name || "");
      setUsers(usersRes.data?.users || []);
    } catch (err: unknown) {
      setProfile(null);
      setUsers([]);
      setError(toErrorMessage(err, "Failed to load admin data."));
    } finally {
      setLoading(false);
    }
  }

  useEffect(() => {
    loadData();
  }, []);

  async function saveProfile() {
    if (!profile || saving) return;
    setSaving(true);
    try {
      await api.patch("/compliance/tds/admin/profile", {
        name: profileName.trim() || undefined,
      });
      toast.success("Profile updated.");
      await loadData();
    } catch (err: unknown) {
      toast.error(toErrorMessage(err, "Failed to update profile."));
    } finally {
      setSaving(false);
    }
  }

  async function inviteUser() {
    if (!inviteEmail.trim() || saving) return;
    setSaving(true);
    try {
      await api.post("/compliance/tds/admin/users", {
        email: inviteEmail.trim(),
        name: inviteName.trim() || undefined,
        role: inviteRole,
        inviteOnly: true,
      });
      toast.success("User invited.");
      setInviteEmail("");
      setInviteName("");
      setInviteRole("VIEWER");
      await loadData();
    } catch (err: unknown) {
      toast.error(toErrorMessage(err, "Failed to invite user."));
    } finally {
      setSaving(false);
    }
  }

  async function toggleUserActive(user: UserRow) {
    if (saving) return;
    setSaving(true);
    try {
      await api.patch(`/compliance/tds/admin/users/${user.id}`, {
        isActive: !user.isActive,
      });
      toast.success(!user.isActive ? "User activated." : "User deactivated.");
      await loadData();
    } catch (err: unknown) {
      toast.error(toErrorMessage(err, "Failed to update user."));
    } finally {
      setSaving(false);
    }
  }

  return (
    <div className="space-y-4 max-w-7xl">
      <div className="bg-white border border-slate-200 rounded-xl p-5">
        <h1 className="text-xl font-bold text-slate-900">Administration</h1>
        <p className="text-sm text-slate-600 mt-1">User administration and profile configuration from TDS sidecar.</p>
      </div>

      {error && <div className="bg-red-50 border border-red-200 rounded-lg px-3 py-2 text-xs text-red-700">{error}</div>}

      <section className="bg-white border border-slate-200 rounded-xl p-4 space-y-3">
        <h2 className="text-sm font-semibold text-slate-900">Profile</h2>
        {loading ? (
          <p className="text-sm text-slate-400">Loading profile...</p>
        ) : profile ? (
          <div className="grid md:grid-cols-4 gap-3 items-end">
            <div>
              <label className="block text-[11px] text-slate-500 mb-1">Email</label>
              <div className="h-9 px-3 rounded-lg border border-slate-200 bg-slate-50 text-sm text-slate-700 flex items-center">{profile.email}</div>
            </div>
            <div>
              <label className="block text-[11px] text-slate-500 mb-1">Name</label>
              <input value={profileName} onChange={(e) => setProfileName(e.target.value)} className="h-9 w-full px-3 rounded-lg border border-slate-200 text-sm" />
            </div>
            <div>
              <label className="block text-[11px] text-slate-500 mb-1">Status</label>
              <div className="h-9 px-3 rounded-lg border border-slate-200 bg-slate-50 text-sm text-slate-700 flex items-center">{profile.isActive ? "Active" : "Inactive"}</div>
            </div>
            <button onClick={saveProfile} disabled={saving} className="h-9 px-4 rounded-lg bg-primary-600 text-white text-sm font-medium hover:bg-primary-700 disabled:opacity-60">
              Save Profile
            </button>
          </div>
        ) : (
          <p className="text-sm text-slate-400">Profile not available.</p>
        )}
      </section>

      <section className="bg-white border border-slate-200 rounded-xl p-4 space-y-3">
        <h2 className="text-sm font-semibold text-slate-900">Invite User</h2>
        <div className="grid md:grid-cols-4 gap-2 items-end">
          <input value={inviteEmail} onChange={(e) => setInviteEmail(e.target.value)} placeholder="Email" className="h-9 px-3 rounded-lg border border-slate-200 text-sm" />
          <input value={inviteName} onChange={(e) => setInviteName(e.target.value)} placeholder="Name (optional)" className="h-9 px-3 rounded-lg border border-slate-200 text-sm" />
          <select value={inviteRole} onChange={(e) => setInviteRole(e.target.value as "ADMIN" | "ACCOUNTANT" | "VIEWER")} className="h-9 px-3 rounded-lg border border-slate-200 text-sm">
            <option value="VIEWER">VIEWER</option>
            <option value="ACCOUNTANT">ACCOUNTANT</option>
            <option value="ADMIN">ADMIN</option>
          </select>
          <button onClick={inviteUser} disabled={!inviteEmail.trim() || saving} className="h-9 px-4 rounded-lg border border-slate-200 text-sm hover:bg-slate-50 disabled:opacity-60">
            Invite
          </button>
        </div>
      </section>

      <section className="bg-white border border-slate-200 rounded-xl overflow-hidden">
        <div className="px-4 py-3 border-b border-slate-100 text-sm font-semibold text-slate-900">Users</div>
        <table className="w-full text-sm">
          <thead className="bg-slate-50 text-slate-600">
            <tr>
              <th className="text-left px-4 py-2.5 font-semibold">Name</th>
              <th className="text-left px-4 py-2.5 font-semibold">Email</th>
              <th className="text-left px-4 py-2.5 font-semibold">Role</th>
              <th className="text-left px-4 py-2.5 font-semibold">Status</th>
              <th className="text-right px-4 py-2.5 font-semibold">Action</th>
            </tr>
          </thead>
          <tbody>
            {loading ? (
              <tr><td colSpan={5} className="px-4 py-10 text-center text-slate-400">Loading users...</td></tr>
            ) : users.length === 0 ? (
              <tr><td colSpan={5} className="px-4 py-10 text-center text-slate-400">No users found.</td></tr>
            ) : (
              users.map((user) => (
                <tr key={user.id} className="border-t border-slate-100">
                  <td className="px-4 py-2.5 text-slate-700">{user.name || "-"}</td>
                  <td className="px-4 py-2.5 text-slate-700">{user.email}</td>
                  <td className="px-4 py-2.5 text-slate-700">{user.role}</td>
                  <td className="px-4 py-2.5 text-slate-700">{user.isActive ? "Active" : "Inactive"}</td>
                  <td className="px-4 py-2.5 text-right">
                    <button onClick={() => toggleUserActive(user)} disabled={saving} className="h-8 px-3 rounded-lg border border-slate-200 text-xs font-medium text-slate-700 hover:bg-slate-50 disabled:opacity-60">
                      {user.isActive ? "Deactivate" : "Activate"}
                    </button>
                  </td>
                </tr>
              ))
            )}
          </tbody>
        </table>
      </section>
    </div>
  );
}

