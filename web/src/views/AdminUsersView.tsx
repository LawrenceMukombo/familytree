import React, { useCallback, useEffect, useState } from 'react';
import type { AdminAuditEvent, AdminTreeOption, AdminUserRecord, TreeRole } from '@shared/types';
import { apiRequest } from '../api/client.ts';
import { useAuth } from '../context/AuthContext.tsx';
import { useTree } from '../context/TreeContext.tsx';

function formatRoleLabel(role: TreeRole): string {
  switch (role) {
    case 'owner':
      return 'Owner';
    case 'admin':
      return 'Co-Admin';
    case 'editor':
      return 'Editor';
    case 'contributor':
      return 'Contributor';
    case 'viewer':
      return 'Viewer';
    case 'youth':
      return 'Youth';
    default:
      return role;
  }
}

export function AdminUsersView() {
  const { user: currentUser } = useAuth();
  const { refreshTrees } = useTree();

  const [users, setUsers] = useState<AdminUserRecord[]>([]);
  const [trees, setTrees] = useState<AdminTreeOption[]>([]);
  const [activeSubTab, setActiveSubTab] = useState<'users' | 'audit'>('users');
  const [search, setSearch] = useState('');
  const [loading, setLoading] = useState(true);
  const [msg, setMsg] = useState<string | null>(null);
  const [err, setErr] = useState<string | null>(null);

  // Full Global Audit Trail state
  const [auditEvents, setAuditEvents] = useState<AdminAuditEvent[]>([]);
  const [auditLoading, setAuditLoading] = useState(false);
  const [auditUserId, setAuditUserId] = useState('');
  const [auditTreeId, setAuditTreeId] = useState('');
  const [auditAction, setAuditAction] = useState('');
  const [auditQuery, setAuditQuery] = useState('');

  // Create user form
  const [showCreate, setShowCreate] = useState(false);
  const [newName, setNewName] = useState('');
  const [newEmail, setNewEmail] = useState('');
  const [newPassword, setNewPassword] = useState('');
  const [newYouth, setNewYouth] = useState(false);
  const [newSysAdmin, setNewSysAdmin] = useState(false);
  const [newTreeId, setNewTreeId] = useState('');
  const [newTreeRole, setNewTreeRole] = useState<TreeRole>('editor');
  const [creating, setCreating] = useState(false);

  // Edit user modal
  const [editingUser, setEditingUser] = useState<AdminUserRecord | null>(null);
  const [editName, setEditName] = useState('');
  const [editEmail, setEditEmail] = useState('');
  const [editYouth, setEditYouth] = useState(false);

  // Reset password modal
  const [resetTarget, setResetTarget] = useState<AdminUserRecord | null>(null);
  const [resetPassword, setResetPassword] = useState('');

  // Assign tree modal
  const [assignTarget, setAssignTarget] = useState<AdminUserRecord | null>(null);
  const [assignTreeId, setAssignTreeId] = useState('');
  const [assignRole, setAssignRole] = useState<TreeRole>('admin');

  const loadDirectory = useCallback(async (query?: string) => {
    setLoading(true);
    setErr(null);
    const q = (query !== undefined ? query : search).trim();
    const url = q ? `/api/admin/users?q=${encodeURIComponent(q)}` : '/api/admin/users';
    const res = await apiRequest<{ users: AdminUserRecord[]; trees: AdminTreeOption[] }>(url);
    if (res.success && res.data) {
      setUsers(res.data.users);
      setTrees(res.data.trees);
    } else {
      setErr(res.message || 'Unable to load users.');
    }
    setLoading(false);
  }, [search]);

  useEffect(() => {
    void loadDirectory('');
  }, [loadDirectory]);

  const loadGlobalAudit = useCallback(
    async (overrides?: { userId?: string; treeId?: string; action?: string; q?: string }) => {
      setAuditLoading(true);
      const uId = overrides?.userId !== undefined ? overrides.userId : auditUserId;
      const tId = overrides?.treeId !== undefined ? overrides.treeId : auditTreeId;
      const act = overrides?.action !== undefined ? overrides.action : auditAction;
      const q = overrides?.q !== undefined ? overrides.q : auditQuery;
      const qs = new URLSearchParams();
      if (uId) qs.set('userId', uId);
      if (tId) qs.set('treeId', tId);
      if (act) qs.set('action', act);
      if (q.trim()) qs.set('q', q.trim());
      const res = await apiRequest<{ events: AdminAuditEvent[] }>(`/api/admin/audit?${qs.toString()}`);
      if (res.success && res.data) {
        setAuditEvents(res.data.events);
      } else {
        setErr(res.message || 'Unable to load audit trail.');
      }
      setAuditLoading(false);
    },
    [auditUserId, auditTreeId, auditAction, auditQuery]
  );

  useEffect(() => {
    if (activeSubTab === 'audit') {
      void loadGlobalAudit();
    }
  }, [activeSubTab, loadGlobalAudit]);

  if (!currentUser?.isSystemAdmin) {
    return (
      <section className="card" style={{ maxWidth: 640, margin: '24px auto' }}>
        <h1 style={{ marginTop: 0 }}>Administrator Access Required</h1>
        <p className="help-text">
          Only System Administrators can view and manage all registered user accounts on this server.
        </p>
      </section>
    );
  }

  const activeCount = users.filter((u) => u.status === 'active').length;
  const adminCount = users.filter((u) => u.isSystemAdmin).length;
  const disabledCount = users.filter((u) => u.status === 'disabled').length;

  return (
    <div>
      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 12, flexWrap: 'wrap', marginBottom: 14 }}>
        <div>
          <h1 style={{ margin: 0, fontSize: '1.45rem' }}>System User Management</h1>
          <p className="help-text" style={{ margin: '4px 0 0 0' }}>
            View and manage all registered accounts, reset forgotten passwords, assign family trees &amp; Co-Admin roles, or suspend access. All actions are audited.
          </p>
        </div>
        <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
          <button
            type="button"
            className={`btn btn-sm ${activeSubTab === 'users' ? 'btn-primary' : ''}`}
            onClick={() => setActiveSubTab('users')}
          >
            Users ({users.length})
          </button>
          <button
            type="button"
            className={`btn btn-sm ${activeSubTab === 'audit' ? 'btn-primary' : ''}`}
            onClick={() => setActiveSubTab('audit')}
          >
            Full Audit Trail
          </button>
          <button
            type="button"
            className="btn btn-sm"
            onClick={() => (activeSubTab === 'users' ? void loadDirectory() : void loadGlobalAudit())}
          >
            Refresh
          </button>
          {activeSubTab === 'users' && (
            <button type="button" className="btn btn-primary btn-sm" onClick={() => setShowCreate((v) => !v)}>
              {showCreate ? 'Close New User Form' : '+ Create New User'}
            </button>
          )}
        </div>
      </div>

      {msg && <div className="banner banner-success" role="status">{msg}</div>}
      {err && <div className="banner banner-error" role="alert">{err}</div>}

      {/* KPI Summary Strip */}
      <div className="grid-2" style={{ gridTemplateColumns: 'repeat(auto-fit, minmax(150px, 1fr))', marginBottom: 14 }}>
        <div className="card">
          <div className="help-text">Total Accounts</div>
          <div style={{ fontSize: '1.5rem', fontWeight: 700 }}>{users.length}</div>
        </div>
        <div className="card">
          <div className="help-text">Active Users</div>
          <div style={{ fontSize: '1.5rem', fontWeight: 700, color: 'var(--primary)' }}>{activeCount}</div>
        </div>
        <div className="card">
          <div className="help-text">System Admins</div>
          <div style={{ fontSize: '1.5rem', fontWeight: 700 }}>{adminCount}</div>
        </div>
        <div className="card">
          <div className="help-text">Disabled Accounts</div>
          <div style={{ fontSize: '1.5rem', fontWeight: 700, color: disabledCount > 0 ? 'var(--danger)' : undefined }}>
            {disabledCount}
          </div>
        </div>
        <div className="card">
          <div className="help-text">Family Trees</div>
          <div style={{ fontSize: '1.5rem', fontWeight: 700 }}>{trees.length}</div>
        </div>
      </div>

      {/* Create New User Form */}
      {showCreate && (
        <section className="card" style={{ marginBottom: 14, background: 'var(--surface-alt)' }}>
          <h2 style={{ marginTop: 0, fontSize: '1.15rem' }}>Create a User Account Directly</h2>
          <p className="help-text" style={{ marginTop: 0 }}>
            Great for onboarding family members directly — you can optionally assign them straight into a family tree with permanent access.
          </p>
          <form
            onSubmit={async (e) => {
              e.preventDefault();
              setErr(null);
              setMsg(null);
              setCreating(true);
              try {
                const res = await apiRequest('/api/admin/users', {
                  method: 'POST',
                  body: {
                    displayName: newName,
                    email: newEmail,
                    password: newPassword,
                    isYouthAccount: newYouth,
                    isSystemAdmin: newSysAdmin,
                    treeId: newTreeId || undefined,
                    treeRole: newTreeId ? newTreeRole : undefined,
                  },
                });
                if (res.success) {
                  setMsg(res.message);
                  setNewName('');
                  setNewEmail('');
                  setNewPassword('');
                  setNewYouth(false);
                  setNewSysAdmin(false);
                  setNewTreeId('');
                  setShowCreate(false);
                  await loadDirectory();
                  await refreshTrees();
                } else {
                  setErr(res.message);
                }
              } finally {
                setCreating(false);
              }
            }}
          >
            <div className="grid-2">
              <div className="field-group">
                <label htmlFor="adm-new-name">Full display name *</label>
                <input id="adm-new-name" className="input" required value={newName} onChange={(e) => setNewName(e.target.value)} placeholder="e.g. Mercy Kapula" />
              </div>
              <div className="field-group">
                <label htmlFor="adm-new-email">Email address *</label>
                <input id="adm-new-email" className="input" type="email" required value={newEmail} onChange={(e) => setNewEmail(e.target.value)} placeholder="relative@family.example" />
              </div>
              <div className="field-group">
                <label htmlFor="adm-new-pass">Initial password (min 8 characters) *</label>
                <input id="adm-new-pass" className="input" type="text" required minLength={8} value={newPassword} onChange={(e) => setNewPassword(e.target.value)} placeholder="Temporary password" />
              </div>
              <div className="field-group">
                <label htmlFor="adm-new-tree">Assign to Family Tree (optional)</label>
                <select id="adm-new-tree" className="select" value={newTreeId} onChange={(e) => setNewTreeId(e.target.value)}>
                  <option value="">— Do not assign yet —</option>
                  {trees.map((t) => (
                    <option key={t.id} value={t.id}>{t.name} ({t.personCount} people)</option>
                  ))}
                </select>
              </div>
              {newTreeId && (
                <div className="field-group">
                  <label htmlFor="adm-new-role">Permanent role in selected tree</label>
                  <select id="adm-new-role" className="select" value={newTreeRole} onChange={(e) => setNewTreeRole(e.target.value as TreeRole)}>
                    <option value="admin">Co-Admin (Manager)</option>
                    <option value="editor">Editor</option>
                    <option value="contributor">Contributor</option>
                    <option value="viewer">Viewer</option>
                    <option value="youth">Child / Youth</option>
                  </select>
                </div>
              )}
            </div>
            <div style={{ display: 'flex', gap: 16, flexWrap: 'wrap', marginBottom: 12 }}>
              <label style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
                <input type="checkbox" checked={newYouth} onChange={(e) => setNewYouth(e.target.checked)} />
                Child / Youth account (privacy-safe defaults)
              </label>
              <label style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
                <input type="checkbox" checked={newSysAdmin} onChange={(e) => setNewSysAdmin(e.target.checked)} />
                Grant System Administrator privileges
              </label>
            </div>
            <div style={{ display: 'flex', gap: 8 }}>
              <button type="submit" className="btn btn-primary btn-sm" disabled={creating}>
                {creating ? 'Creating…' : 'Create Account'}
              </button>
              <button type="button" className="btn btn-sm" onClick={() => setShowCreate(false)}>
                Cancel
              </button>
            </div>
          </form>
        </section>
      )}

      {/* Full System Audit Trail Tab */}
      {activeSubTab === 'audit' && (
        <section className="card" style={{ marginBottom: 14 }}>
          <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 8, flexWrap: 'wrap', marginBottom: 10 }}>
            <div>
              <h2 style={{ margin: 0, fontSize: '1.2rem' }}>Full System Audit Trail ({auditEvents.length})</h2>
              <p className="help-text" style={{ margin: '2px 0 0 0' }}>
                Complete immutable log of logins, registrations, edits, deletions, invites, exports, and admin actions across all users and trees.
              </p>
            </div>
            <button
              type="button"
              className="btn btn-sm"
              onClick={async () => {
                const qs = new URLSearchParams();
                if (auditUserId) qs.set('userId', auditUserId);
                if (auditTreeId) qs.set('treeId', auditTreeId);
                if (auditAction) qs.set('action', auditAction);
                if (auditQuery.trim()) qs.set('q', auditQuery.trim());
                const res = await apiRequest<string>(`/api/admin/audit/export/csv?${qs.toString()}`);
                if (res.success && typeof res.data === 'string') {
                  const blob = new Blob([res.data], { type: 'text/csv;charset=utf-8' });
                  const url = URL.createObjectURL(blob);
                  const a = document.createElement('a');
                  a.href = url;
                  a.download = 'kinweave-audit-trail.csv';
                  a.click();
                  URL.revokeObjectURL(url);
                  setMsg('Audit trail CSV downloaded.');
                }
              }}
            >
              Export Audit CSV
            </button>
          </div>

          <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap', marginBottom: 12 }}>
            <select
              className="select"
              style={{ flex: '1 1 150px', maxWidth: '100%' }}
              aria-label="Filter by user"
              value={auditUserId}
              onChange={(e) => {
                setAuditUserId(e.target.value);
                void loadGlobalAudit({ userId: e.target.value });
              }}
            >
              <option value="">All Users</option>
              {users.map((u) => (
                <option key={u.id} value={u.id}>
                  {u.displayName} ({u.email})
                </option>
              ))}
            </select>
            <select
              className="select"
              style={{ flex: '1 1 150px', maxWidth: '100%' }}
              aria-label="Filter by family tree"
              value={auditTreeId}
              onChange={(e) => {
                setAuditTreeId(e.target.value);
                void loadGlobalAudit({ treeId: e.target.value });
              }}
            >
              <option value="">All Family Trees</option>
              {trees.map((t) => (
                <option key={t.id} value={t.id}>{t.name}</option>
              ))}
            </select>
            <select
              className="select"
              style={{ flex: '1 1 150px', maxWidth: '100%' }}
              aria-label="Filter by action category"
              value={auditAction}
              onChange={(e) => {
                setAuditAction(e.target.value);
                void loadGlobalAudit({ action: e.target.value });
              }}
            >
              <option value="">All Action Types</option>
              <option value="account.">Account / Logins</option>
              <option value="admin.">Admin Actions</option>
              <option value="person.">People Changes</option>
              <option value="relationship.">Relationships</option>
              <option value="media.">Photos / Media</option>
              <option value="story.">Stories</option>
              <option value="invitation.">Invitations</option>
              <option value="tree.">Trees / Exports / Backups</option>
            </select>
            <input
              className="input"
              style={{ flex: '1 1 200px' }}
              placeholder="Search user, action, or details…"
              value={auditQuery}
              onChange={(e) => setAuditQuery(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === 'Enter') void loadGlobalAudit({ q: auditQuery });
              }}
            />
            <button type="button" className="btn btn-sm" onClick={() => void loadGlobalAudit()}>
              Apply
            </button>
            {(auditUserId || auditTreeId || auditAction || auditQuery) && (
              <button
                type="button"
                className="btn btn-sm"
                onClick={() => {
                  setAuditUserId('');
                  setAuditTreeId('');
                  setAuditAction('');
                  setAuditQuery('');
                  void loadGlobalAudit({ userId: '', treeId: '', action: '', q: '' });
                }}
              >
                Clear Filters
              </button>
            )}
          </div>

          {auditLoading ? (
            <p className="help-text">Loading audit trail…</p>
          ) : auditEvents.length === 0 ? (
            <p className="help-text">No audit events match the selected filters.</p>
          ) : (
            <div className="table-wrap">
              <table>
                <thead>
                  <tr>
                    <th>Timestamp</th>
                    <th>User</th>
                    <th>Action</th>
                    <th>Scope / Tree</th>
                    <th>Details</th>
                  </tr>
                </thead>
                <tbody>
                  {auditEvents.map((ev) => (
                    <tr key={ev.id}>
                      <td style={{ whiteSpace: 'nowrap', fontSize: '0.84rem' }}>
                        {new Date(ev.createdAt).toLocaleString()}
                      </td>
                      <td>
                        <strong>{ev.actorName}</strong>
                        {ev.actorEmail && <div className="help-text">{ev.actorEmail}</div>}
                      </td>
                      <td>
                        <span className="badge badge-primary">{ev.action}</span>
                        <div className="help-text">{ev.entityType}</div>
                      </td>
                      <td>{ev.treeName || <span className="help-text">Account / System</span>}</td>
                      <td style={{ maxWidth: 320 }}>
                        {(ev.beforeState || ev.afterState || (ev.metadata && Object.keys(ev.metadata).length > 0)) ? (
                          <details style={{ fontSize: '0.78rem' }}>
                            <summary style={{ cursor: 'pointer', color: 'var(--primary)' }}>Inspect details</summary>
                            <pre style={{ overflowX: 'auto', background: 'var(--surface-alt)', padding: 6, borderRadius: 6, margin: '4px 0 0 0' }}>
                              {JSON.stringify({ before: ev.beforeState, after: ev.afterState, metadata: ev.metadata }, null, 2)}
                            </pre>
                          </details>
                        ) : (
                          <span className="help-text">—</span>
                        )}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </section>
      )}

      {/* Search & Users Table */}
      {activeSubTab === 'users' && (
      <section className="card">
        <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap', marginBottom: 12 }}>
          <input
            className="input"
            style={{ flex: '1 1 240px' }}
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === 'Enter') void loadDirectory(search);
            }}
            placeholder="Search users by name, email, or family tree…"
            aria-label="Search registered users"
          />
          <button type="button" className="btn btn-sm" onClick={() => void loadDirectory(search)}>
            Search
          </button>
          {search && (
            <button
              type="button"
              className="btn btn-sm"
              onClick={() => {
                setSearch('');
                void loadDirectory('');
              }}
            >
              Clear
            </button>
          )}
        </div>

        {loading ? (
          <p className="help-text">Loading registered users…</p>
        ) : users.length === 0 ? (
          <p className="help-text">No matching user accounts found.</p>
        ) : (
          <div className="table-wrap">
            <table>
              <thead>
                <tr>
                  <th>User &amp; Status</th>
                  <th>Family Trees &amp; Roles</th>
                  <th>Sessions</th>
                  <th>Actions</th>
                </tr>
              </thead>
              <tbody>
                {users.map((u) => {
                  const isSelf = u.id === currentUser.id;
                  return (
                    <tr key={u.id}>
                      <td>
                        <div style={{ display: 'flex', alignItems: 'center', gap: 6, flexWrap: 'wrap' }}>
                          <strong>{u.displayName}</strong>
                          {isSelf && <span className="badge">You</span>}
                          {u.isSystemAdmin && <span className="badge badge-primary">System Admin</span>}
                          {u.isYouthAccount && <span className="badge">Youth</span>}
                          {u.status === 'disabled' ? (
                            <span className="badge" style={{ background: '#fee2e2', color: '#991b1b' }}>Disabled</span>
                          ) : (
                            <span className="badge" style={{ background: '#dcfce7', color: '#166534' }}>Active</span>
                          )}
                        </div>
                        <div className="help-text">{u.email}</div>
                        <div className="help-text">Joined {new Date(u.createdAt).toLocaleDateString()}</div>
                      </td>

                      <td>
                        <div style={{ display: 'flex', flexDirection: 'column', gap: 4 }}>
                          {u.memberships.length === 0 ? (
                            <span className="help-text">No family trees assigned yet</span>
                          ) : (
                            <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap' }}>
                              {u.memberships.map((m) => (
                                <span
                                  key={`${u.id}-${m.treeId}`}
                                  className="badge"
                                  style={{ display: 'inline-flex', alignItems: 'center', gap: 4 }}
                                >
                                  <span>
                                    {m.treeName}: <strong>{formatRoleLabel(m.role)}</strong>
                                  </span>
                                  {m.role !== 'owner' && (
                                    <button
                                      type="button"
                                      title={`Remove ${u.displayName} from ${m.treeName}`}
                                      aria-label={`Remove ${u.displayName} from ${m.treeName}`}
                                      style={{
                                        border: 'none',
                                        background: 'transparent',
                                        cursor: 'pointer',
                                        fontWeight: 700,
                                        padding: '0 2px',
                                        color: 'var(--danger)',
                                      }}
                                      onClick={async () => {
                                        if (!window.confirm(`Remove ${u.displayName} from "${m.treeName}"?`)) return;
                                        const res = await apiRequest(`/api/admin/users/${u.id}/trees/${m.treeId}`, {
                                          method: 'DELETE',
                                        });
                                        if (res.success) {
                                          setMsg(res.message);
                                          await loadDirectory();
                                        } else {
                                          setErr(res.message);
                                        }
                                      }}
                                    >
                                      ×
                                    </button>
                                  )}
                                </span>
                              ))}
                            </div>
                          )}
                          {trees.length > 0 && (
                            <div>
                              <button
                                type="button"
                                className="btn btn-sm"
                                onClick={() => {
                                  setAssignTarget(u);
                                  setAssignTreeId(trees[0]?.id || '');
                                  setAssignRole('admin');
                                }}
                              >
                                + Assign / Change Tree Role
                              </button>
                            </div>
                          )}
                        </div>
                      </td>

                      <td>
                        <strong>{u.activeSessions}</strong> active
                        {u.activeSessions > 0 && (
                          <div style={{ marginTop: 4 }}>
                            <button
                              type="button"
                              className="btn btn-sm"
                              onClick={async () => {
                                if (!window.confirm(`Sign out ${u.displayName} from all devices?`)) return;
                                const res = await apiRequest(`/api/admin/users/${u.id}/revoke-sessions`, {
                                  method: 'POST',
                                });
                                if (res.success) {
                                  setMsg(res.message);
                                  await loadDirectory();
                                } else {
                                  setErr(res.message);
                                }
                              }}
                            >
                              Sign Out All
                            </button>
                          </div>
                        )}
                      </td>

                      <td>
                        <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap' }}>
                          <button
                            type="button"
                            className="btn btn-sm"
                            onClick={() => {
                              setAuditUserId(u.id);
                              setActiveSubTab('audit');
                              void loadGlobalAudit({ userId: u.id });
                            }}
                          >
                            Audit Trail
                          </button>
                          <button
                            type="button"
                            className="btn btn-sm"
                            onClick={() => {
                              setEditingUser(u);
                              setEditName(u.displayName);
                              setEditEmail(u.email);
                              setEditYouth(u.isYouthAccount);
                            }}
                          >
                            Edit
                          </button>
                          <button
                            type="button"
                            className="btn btn-sm"
                            onClick={() => {
                              setResetTarget(u);
                              setResetPassword('');
                            }}
                          >
                            Reset Password
                          </button>
                          <button
                            type="button"
                            className="btn btn-sm"
                            onClick={async () => {
                              const nextAdmin = !u.isSystemAdmin;
                              const promptText = nextAdmin
                                ? `Grant full System Administrator rights to ${u.displayName}?`
                                : `Remove System Administrator rights from ${u.displayName}?`;
                              if (!window.confirm(promptText)) return;
                              const res = await apiRequest(`/api/admin/users/${u.id}`, {
                                method: 'PATCH',
                                body: { isSystemAdmin: nextAdmin },
                              });
                              if (res.success) {
                                setMsg(res.message);
                                await loadDirectory();
                              } else {
                                setErr(res.message);
                              }
                            }}
                          >
                            {u.isSystemAdmin ? 'Remove Admin' : 'Make Admin'}
                          </button>
                          {!isSelf && (
                            <button
                              type="button"
                              className={`btn btn-sm ${u.status === 'active' ? 'btn-danger' : 'btn-primary'}`}
                              onClick={async () => {
                                const nextStatus = u.status === 'active' ? 'disabled' : 'active';
                                const promptText =
                                  nextStatus === 'disabled'
                                    ? `Disable ${u.displayName}'s account? They will be signed out immediately, and their tree data will be preserved.`
                                    : `Re-enable ${u.displayName}'s account so they can sign in again?`;
                                if (!window.confirm(promptText)) return;
                                const res = await apiRequest(`/api/admin/users/${u.id}`, {
                                  method: 'PATCH',
                                  body: { status: nextStatus },
                                });
                                if (res.success) {
                                  setMsg(res.message);
                                  await loadDirectory();
                                } else {
                                  setErr(res.message);
                                }
                              }}
                            >
                              {u.status === 'active' ? 'Disable' : 'Re-enable'}
                            </button>
                          )}
                        </div>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
      </section>
      )}

      {/* Edit User Modal */}
      {editingUser && (
        <div className="modal-backdrop" role="dialog" aria-modal="true" aria-labelledby="edit-user-title">
          <div className="modal-panel">
            <h2 id="edit-user-title" style={{ marginTop: 0 }}>Edit User Account</h2>
            <form
              onSubmit={async (e) => {
                e.preventDefault();
                setErr(null);
                setMsg(null);
                const res = await apiRequest(`/api/admin/users/${editingUser.id}`, {
                  method: 'PATCH',
                  body: { displayName: editName, email: editEmail, isYouthAccount: editYouth },
                });
                if (res.success) {
                  setMsg(res.message);
                  setEditingUser(null);
                  await loadDirectory();
                } else {
                  setErr(res.message);
                }
              }}
            >
              <div className="field-group">
                <label htmlFor="eu-name">Display name *</label>
                <input id="eu-name" className="input" required value={editName} onChange={(e) => setEditName(e.target.value)} />
              </div>
              <div className="field-group">
                <label htmlFor="eu-email">Email address *</label>
                <input id="eu-email" className="input" type="email" required value={editEmail} onChange={(e) => setEditEmail(e.target.value)} />
              </div>
              <label style={{ display: 'flex', alignItems: 'center', gap: 6, marginBottom: 14 }}>
                <input type="checkbox" checked={editYouth} onChange={(e) => setEditYouth(e.target.checked)} />
                Child / Youth account
              </label>
              <div style={{ display: 'flex', justifyContent: 'flex-end', gap: 8 }}>
                <button type="button" className="btn" onClick={() => setEditingUser(null)}>Cancel</button>
                <button type="submit" className="btn btn-primary">Save Changes</button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* Reset Password Modal */}
      {resetTarget && (
        <div className="modal-backdrop" role="dialog" aria-modal="true" aria-labelledby="reset-pw-title">
          <div className="modal-panel">
            <h2 id="reset-pw-title" style={{ marginTop: 0 }}>Reset Password for {resetTarget.displayName}</h2>
            <p className="help-text">
              Enter a new password (at least 8 characters). Their existing sessions will be signed out so they can log in immediately with the new password.
            </p>
            <form
              onSubmit={async (e) => {
                e.preventDefault();
                setErr(null);
                setMsg(null);
                const res = await apiRequest(`/api/admin/users/${resetTarget.id}/reset-password`, {
                  method: 'POST',
                  body: { newPassword: resetPassword },
                });
                if (res.success) {
                  setMsg(res.message);
                  setResetTarget(null);
                  setResetPassword('');
                  await loadDirectory();
                } else {
                  setErr(res.message);
                }
              }}
            >
              <div className="field-group">
                <label htmlFor="rp-pass">New password (min 8 characters) *</label>
                <input
                  id="rp-pass"
                  className="input"
                  type="text"
                  required
                  minLength={8}
                  value={resetPassword}
                  onChange={(e) => setResetPassword(e.target.value)}
                  placeholder="Enter new temporary password"
                />
              </div>
              <div style={{ display: 'flex', justifyContent: 'flex-end', gap: 8 }}>
                <button type="button" className="btn" onClick={() => setResetTarget(null)}>Cancel</button>
                <button type="submit" className="btn btn-primary">Reset Password</button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* Assign to Family Tree Modal */}
      {assignTarget && (
        <div className="modal-backdrop" role="dialog" aria-modal="true" aria-labelledby="assign-tree-title">
          <div className="modal-panel">
            <h2 id="assign-tree-title" style={{ marginTop: 0 }}>Assign {assignTarget.displayName} to a Family Tree</h2>
            <form
              onSubmit={async (e) => {
                e.preventDefault();
                setErr(null);
                setMsg(null);
                const res = await apiRequest(`/api/admin/users/${assignTarget.id}/assign-tree`, {
                  method: 'POST',
                  body: { treeId: assignTreeId, role: assignRole },
                });
                if (res.success) {
                  setMsg(res.message);
                  setAssignTarget(null);
                  await loadDirectory();
                  await refreshTrees();
                } else {
                  setErr(res.message);
                }
              }}
            >
              <div className="field-group">
                <label htmlFor="at-tree">Family Tree *</label>
                <select id="at-tree" className="select" required value={assignTreeId} onChange={(e) => setAssignTreeId(e.target.value)}>
                  {trees.map((t) => (
                    <option key={t.id} value={t.id}>
                      {t.name} ({t.personCount} people, {t.memberCount} members)
                    </option>
                  ))}
                </select>
              </div>
              <div className="field-group">
                <label htmlFor="at-role">Permanent Role *</label>
                <select id="at-role" className="select" value={assignRole} onChange={(e) => setAssignRole(e.target.value as TreeRole)}>
                  <option value="admin">Co-Admin (Manager — full tree management)</option>
                  <option value="editor">Editor (add &amp; edit people/stories)</option>
                  <option value="contributor">Contributor (suggest-only)</option>
                  <option value="viewer">Viewer (read-only)</option>
                  <option value="youth">Child / Youth</option>
                </select>
              </div>
              <div style={{ display: 'flex', justifyContent: 'flex-end', gap: 8 }}>
                <button type="button" className="btn" onClick={() => setAssignTarget(null)}>Cancel</button>
                <button type="submit" className="btn btn-primary">Assign Permanent Access</button>
              </div>
            </form>
          </div>
        </div>
      )}
    </div>
  );
}
