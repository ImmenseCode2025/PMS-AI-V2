import React, { useEffect, useState } from "react";
import { KeyRound, Lock, RefreshCw, ShieldCheck, Unlock, Users } from "lucide-react";
import { createUser, getRoles, getSites, getUsers, resetUserMfa, resetUserPassword, unlockUser, updateUser } from "../api";

// Must match SITE_SCOPED_ROLES in backend services/auth_service.py (ISO 27001 A.5.15 / A.8.3).
const SITE_SCOPED_ROLES = ["Site Manager", "Monitoring Operator", "Analyst"];
const EMPTY_FORM = { full_name: "", username: "", email: "", password: "", role: "Monitoring Operator", sites: [] };

const parseSiteIds = value => {
  try {
    const parsed = JSON.parse(value || "[]");
    return Array.isArray(parsed) ? parsed.map(Number) : [];
  } catch {
    return [];
  }
};

// Server timestamps are naive UTC.
const isLocked = user => Boolean(user.locked_until && new Date(user.locked_until.endsWith("Z") ? user.locked_until : user.locked_until + "Z") > new Date());

const fieldClass = "w-full rounded-lg border border-slate-700 bg-slate-950 px-3 py-2 text-xs text-white outline-none focus:border-emerald-500";

export default function AccessRoleManagement({ currentUser }) {
  const [users, setUsers] = useState([]);
  const [roles, setRoles] = useState([]);
  const [permissions, setPermissions] = useState({});
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const [form, setForm] = useState(EMPTY_FORM);
  const [sites, setSites] = useState([]);
  const [resetTarget, setResetTarget] = useState(null);
  const [resetPassword, setResetPassword] = useState("");
  const assignableRoles = currentUser?.role === "Super Admin"
    ? roles
    : roles.filter(item => item.role !== "Super Admin");

  const loadAccessData = async () => {
    setLoading(true);
    setError("");
    try {
      const [userData, roleData, siteData] = await Promise.all([getUsers(), getRoles(), getSites().catch(() => [])]);
      setUsers(userData);
      setSites(siteData || []);
      setRoles(roleData.roles || []);
      setPermissions(roleData.permissions_matrix || {});
    } catch (err) {
      setError(err.message || "Could not load access settings.");
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => { loadAccessData(); }, []);

  const handleCreate = async event => {
    event.preventDefault();
    setSaving(true);
    setError("");
    setNotice("");
    try {
      const { sites: siteIds, ...rest } = form;
      const created = await createUser({ ...rest, assigned_site_ids: JSON.stringify(siteIds) });
      setUsers(current => [...current, created]);
      setForm(EMPTY_FORM);
      setNotice("User account created. They must set their own password at first sign-in.");
    } catch (err) {
      setError(err.message || "Could not create the user account.");
    } finally {
      setSaving(false);
    }
  };

  const updateAccess = async (user, changes) => {
    setError("");
    setNotice("");
    try {
      const updated = await updateUser(user.id, changes);
      setUsers(current => current.map(item => item.id === updated.id ? updated : item));
      setNotice("Access updated for " + (updated.full_name || updated.username) + ".");
    } catch (err) {
      setError(err.message || "Could not update user access.");
    }
  };

  const toggleUserSite = (user, siteId) => {
    const current = parseSiteIds(user.assigned_site_ids);
    const next = current.includes(siteId) ? current.filter(id => id !== siteId) : [...current, siteId];
    updateAccess(user, { assigned_site_ids: JSON.stringify(next.sort((a, b) => a - b)) });
  };

  const handleUnlock = async user => {
    setError("");
    setNotice("");
    try {
      await unlockUser(user.id);
      setUsers(current => current.map(item => item.id === user.id ? { ...item, locked_until: null } : item));
      setNotice(`${user.username} unlocked.`);
    } catch (err) {
      setError(err.message || "Could not unlock the account.");
    }
  };

  const handleResetMfa = async user => {
    if (!window.confirm(`Reset two-factor authentication for ${user.username}? They will have to enrol again at next sign-in.`)) return;
    setError("");
    setNotice("");
    try {
      const result = await resetUserMfa(user.id);
      setUsers(current => current.map(item => item.id === user.id ? { ...item, mfa_enabled: false } : item));
      setNotice(result.message);
    } catch (err) {
      setError(err.message || "Could not reset two-factor authentication.");
    }
  };

  const handleResetPassword = async event => {
    event.preventDefault();
    setError("");
    setNotice("");
    try {
      const result = await resetUserPassword(resetTarget.id, resetPassword);
      setUsers(current => current.map(item => item.id === resetTarget.id ? { ...item, locked_until: null, must_change_password: true } : item));
      setNotice(result.message);
      setResetTarget(null);
      setResetPassword("");
    } catch (err) {
      setError(err.message || "Could not reset the password.");
    }
  };

  const siteAccess = user => {
    if (!SITE_SCOPED_ROLES.includes(user.role)) {
      return <span className="text-[11px] text-slate-400">All sites</span>;
    }
    const assigned = parseSiteIds(user.assigned_site_ids);
    return (
      <details className="text-[11px]">
        <summary className={"cursor-pointer select-none " + (assigned.length ? "text-cyan-300" : "text-amber-400")}>
          {assigned.length ? `${assigned.length} site${assigned.length === 1 ? "" : "s"}` : "No sites assigned"}
        </summary>
        <div className="mt-2 space-y-1">
          {sites.map(site => (
            <label key={site.id} className="flex items-center gap-2 text-slate-300">
              <input type="checkbox" checked={assigned.includes(site.id)} onChange={() => toggleUserSite(user, site.id)} />
              {site.name}
            </label>
          ))}
        </div>
      </details>
    );
  };

  const securityActions = user => (
    <div className="flex flex-wrap items-center gap-1.5">
      {isLocked(user) && (
        <button type="button" onClick={() => handleUnlock(user)} className="inline-flex items-center gap-1 rounded-full bg-amber-500/10 px-2.5 py-1 text-[10px] font-bold text-amber-400">
          <Unlock className="h-3 w-3" />Unlock
        </button>
      )}
      {user.id !== currentUser?.id && (
        <button type="button" onClick={() => { setResetTarget(user); setResetPassword(""); }} className="inline-flex items-center gap-1 rounded-full bg-slate-700/60 px-2.5 py-1 text-[10px] font-bold text-slate-300">
          <KeyRound className="h-3 w-3" />Reset password
        </button>
      )}
      {user.mfa_enabled && user.id !== currentUser?.id && (
        <button type="button" onClick={() => handleResetMfa(user)} className="inline-flex items-center gap-1 rounded-full bg-slate-700/60 px-2.5 py-1 text-[10px] font-bold text-slate-300">
          <ShieldCheck className="h-3 w-3" />Reset 2FA
        </button>
      )}
      <span className={"text-[10px] font-semibold " + (user.mfa_enabled ? "text-emerald-400" : "text-slate-500")}>{user.mfa_enabled ? "2FA on" : "2FA off"}</span>
      {user.must_change_password && <span className="inline-flex items-center gap-1 text-[10px] text-slate-500"><Lock className="h-3 w-3" />Temp password</span>}
    </div>
  );

  return (
    <section className="glass-panel space-y-5 rounded-2xl border border-slate-700/60 p-4 sm:p-6">
      <div className="flex flex-wrap items-center justify-between gap-3 border-b border-slate-700/60 pb-4">
        <div className="flex items-center gap-3">
          <span className="rounded-xl bg-emerald-500/10 p-2.5 text-emerald-400"><ShieldCheck className="h-5 w-5" /></span>
          <div>
            <h3 className="text-sm font-bold text-white">User &amp; Access Role Management</h3>
            <p className="mt-1 text-xs text-slate-400">Create accounts, assign access roles, and manage account status.</p>
          </div>
        </div>
        <button type="button" onClick={loadAccessData} disabled={loading} className="inline-flex min-h-10 items-center gap-2 rounded-lg border border-slate-700 px-3 py-2 text-xs font-semibold md:min-h-0 text-slate-300 hover:border-slate-500 disabled:opacity-50">
          <RefreshCw className={"h-3.5 w-3.5 " + (loading ? "animate-spin" : "")} />Refresh
        </button>
      </div>

      {error && <p role="alert" className="rounded-lg border border-rose-500/30 bg-rose-500/10 px-3 py-2 text-xs text-rose-300">{error}</p>}
      {notice && <p role="status" className="rounded-lg border border-emerald-500/30 bg-emerald-500/10 px-3 py-2 text-xs text-emerald-300">{notice}</p>}

      <form onSubmit={handleCreate} className="grid gap-3 rounded-xl border border-slate-700/60 bg-slate-950/30 p-3 sm:p-4 sm:grid-cols-2 xl:grid-cols-3">
        <div className="sm:col-span-2 xl:col-span-3">
          <h4 className="flex items-center gap-2 text-xs font-bold text-slate-200"><Users className="h-4 w-4 text-emerald-400" />Create user account</h4>
        </div>
        <input required autoComplete="name" className={fieldClass} placeholder="Full name" value={form.full_name} onChange={event => setForm({ ...form, full_name: event.target.value })} />
        <input required autoComplete="username" className={fieldClass} placeholder="Username" value={form.username} onChange={event => setForm({ ...form, username: event.target.value })} />
        <input required type="email" autoComplete="email" className={fieldClass} placeholder="Email address" value={form.email} onChange={event => setForm({ ...form, email: event.target.value })} />
        <input required minLength={12} type="password" autoComplete="new-password" className={fieldClass} placeholder="Temporary password (12+ chars, A-z, 0-9, symbol)" value={form.password} onChange={event => setForm({ ...form, password: event.target.value })} />
        <select className={fieldClass} value={form.role} onChange={event => setForm({ ...form, role: event.target.value })}>
          {assignableRoles.map(item => <option key={item.role} value={item.role}>{item.role}</option>)}
        </select>
        {SITE_SCOPED_ROLES.includes(form.role) && (
          <fieldset className="sm:col-span-2 xl:col-span-3">
            <legend className="mb-1 text-[10px] font-semibold uppercase tracking-wider text-slate-500">Sites this user can access</legend>
            <div className="flex flex-wrap gap-3">
              {sites.map(site => (
                <label key={site.id} className="flex items-center gap-1.5 text-xs text-slate-300">
                  <input type="checkbox" checked={form.sites.includes(site.id)} onChange={() => setForm({ ...form, sites: form.sites.includes(site.id) ? form.sites.filter(id => id !== site.id) : [...form.sites, site.id] })} />
                  {site.name}
                </label>
              ))}
            </div>
          </fieldset>
        )}
        <button type="submit" disabled={saving || loading || !roles.length} className="min-h-11 rounded-lg bg-emerald-600 px-4 py-2 text-xs font-bold text-white hover:bg-emerald-500 disabled:opacity-50 md:min-h-0">
          {saving ? "Creating..." : "Create user"}
        </button>
      </form>

      {resetTarget && (
        <form onSubmit={handleResetPassword} className="flex flex-wrap items-center gap-2 rounded-xl border border-amber-500/30 bg-amber-500/5 p-3">
          <span className="text-xs text-slate-300">Temporary password for <strong>{resetTarget.username}</strong>:</span>
          <input required minLength={12} type="password" autoComplete="new-password" className={fieldClass + " max-w-xs"} value={resetPassword} onChange={event => setResetPassword(event.target.value)} placeholder="12+ chars, A-z, 0-9, symbol" />
          <button type="submit" className="rounded-lg bg-amber-600 px-3 py-2 text-xs font-bold text-white hover:bg-amber-500">Set temporary password</button>
          <button type="button" onClick={() => setResetTarget(null)} className="rounded-lg border border-slate-700 px-3 py-2 text-xs text-slate-300">Cancel</button>
        </form>
      )}

      {/* Phones: one card per user account (the table below is md+) */}
      <ul className="space-y-3 md:hidden" aria-label="User accounts">
        {loading ? <li className="rounded-xl border border-slate-700/60 py-8 text-center text-xs text-slate-500">Loading users…</li>
          : users.length ? users.map(user => (
            <li key={user.id} className="space-y-3 rounded-xl border border-slate-700/60 p-3">
              <div className="flex items-start justify-between gap-3">
                <div className="min-w-0">
                  <p className="break-words text-sm font-semibold text-slate-200">{user.full_name}</p>
                  <p className="break-all text-xs text-slate-400">{user.username}</p>
                </div>
                <button type="button" onClick={() => updateAccess(user, { is_active: !user.is_active })} disabled={user.id === currentUser?.id} className={"min-h-9 shrink-0 rounded-full px-3.5 py-1.5 text-[11px] font-bold disabled:opacity-40 " + (user.is_active ? "bg-emerald-500/10 text-emerald-400" : "bg-slate-700 text-slate-300")}>
                  {user.is_active ? "Active" : "Inactive"}
                </button>
              </div>
              <label className="block">
                <span className="mb-1 block text-[10px] font-semibold uppercase tracking-wider text-slate-500">Access role</span>
                <select aria-label={"Access role for " + user.username} className="min-h-9 w-full rounded-lg border border-slate-700 bg-slate-950 px-3 py-1.5 text-xs text-slate-200" value={user.role} onChange={event => updateAccess(user, { role: event.target.value })} disabled={user.id === currentUser?.id}>
                  {assignableRoles.map(item => <option key={item.role} value={item.role}>{item.role}</option>)}
                </select>
              </label>
              <div><span className="mb-1 block text-[10px] font-semibold uppercase tracking-wider text-slate-500">Sites</span>{siteAccess(user)}</div>
              {securityActions(user)}
              <p className="text-[11px] text-slate-400"><span className="font-semibold text-slate-500">Last login: </span>{user.last_login ? new Date(user.last_login).toLocaleString() : "Never"}</p>
            </li>
          )) : <li className="rounded-xl border border-slate-700/60 py-8 text-center text-xs text-slate-500">No user accounts found.</li>}
      </ul>

      <div className="hidden overflow-x-auto rounded-xl border border-slate-700/60 md:block">
        <table className="pms-table w-full min-w-[900px]">
          <thead><tr><th>User</th><th>Username</th><th>Access role</th><th>Sites</th><th>Last login</th><th>Account</th><th>Security</th></tr></thead>
          <tbody>
            {loading ? <tr><td colSpan="7" className="py-8 text-center text-xs text-slate-500">Loading users…</td></tr>
              : users.length ? users.map(user => (
                <tr key={user.id}>
                  <td className="text-xs font-semibold text-slate-200">{user.full_name}</td>
                  <td className="text-xs text-slate-400">{user.username}</td>
                  <td>
                    <select aria-label={"Access role for " + user.username} className="rounded-lg border border-slate-700 bg-slate-950 px-2 py-1.5 text-xs text-slate-200" value={user.role} onChange={event => updateAccess(user, { role: event.target.value })} disabled={user.id === currentUser?.id}>
                      {assignableRoles.map(item => <option key={item.role} value={item.role}>{item.role}</option>)}
                    </select>
                  </td>
                  <td>{siteAccess(user)}</td>
                  <td className="text-xs text-slate-400">{user.last_login ? new Date(user.last_login).toLocaleString() : "Never"}</td>
                  <td>
                    <button type="button" onClick={() => updateAccess(user, { is_active: !user.is_active })} disabled={user.id === currentUser?.id} className={"rounded-full px-2.5 py-1 text-[10px] font-bold disabled:opacity-40 " + (user.is_active ? "bg-emerald-500/10 text-emerald-400" : "bg-slate-700 text-slate-300")}>
                      {user.is_active ? "Active" : "Inactive"}
                    </button>
                  </td>
                  <td>{securityActions(user)}</td>
                </tr>
              )) : <tr><td colSpan="7" className="py-8 text-center text-xs text-slate-500">No user accounts found.</td></tr>}
          </tbody>
        </table>
      </div>

      <div className="space-y-3">
        <h4 className="text-xs font-bold text-slate-200">Role permissions</h4>
        <div className="grid gap-3 md:grid-cols-2 xl:grid-cols-3">
          {roles.map(item => {
            const allowed = Object.entries(permissions[item.role] || {}).filter(([, level]) => level !== "none").map(([module]) => module.replaceAll("_", " "));
            return (
              <div key={item.role} className="rounded-xl border border-slate-700/60 bg-slate-950/30 p-3">
                <h5 className="text-xs font-bold text-slate-100">{item.role}</h5>
                <p className="mt-1 min-h-8 text-[10px] leading-4 text-slate-400">{item.description}</p>
                <p className="mt-2 text-[10px] text-cyan-300">{users.filter(user => user.role === item.role).length} assigned</p>
                <p className="mt-1 text-[10px] capitalize leading-4 text-slate-500">{allowed.join(" · ") || "No module access"}</p>
              </div>
            );
          })}
        </div>
      </div>
    </section>
  );
}
