import React, { useEffect, useState } from 'react';
import type {
  ContactVisibility,
  CustomFieldScope,
  CustomFieldType,
  SessionInfo,
  TreeInvitation,
  TreeMembership,
  TreeRole,
  UserContactProfile,
} from '@shared/types';
import { apiRequest, detectPlatform, getServerUrl, setServerUrl } from '../api/client.ts';
import { useAuth } from '../context/AuthContext.tsx';
import { useTree } from '../context/TreeContext.tsx';
import { useA11y } from '../context/A11yContext.tsx';
import { PlaceSelect } from '../components/PlaceSelect.tsx';

export function SettingsView() {
  const { user, logout, refreshUser } = useAuth();
  const {
    activeTree,
    customFields,
    liveSyncConnected,
    lastSyncedAt,
    checkForAppUpdate,
    applyAppUpdate,
    syncNow,
    downloadAllForOffline,
    refreshTrees,
    refreshTreeData,
    selectTree,
  } = useTree();
  const {
    highContrast,
    largeText,
    reducedMotion,
    lowBandwidthMode,
    setHighContrast,
    setLargeText,
    setReducedMotion,
    setLowBandwidthMode,
  } = useA11y();

  const [serverUrlInput, setServerUrlInput] = useState(() => getServerUrl() || window.location.origin);
  const [downloadingOffline, setDownloadingOffline] = useState(false);
  const [updateNotes, setUpdateNotes] = useState('');
  const currentPlatform = detectPlatform();

  const [members, setMembers] = useState<TreeMembership[]>([]);
  const [invitations, setInvitations] = useState<TreeInvitation[]>([]);
  const [sessions, setSessions] = useState<SessionInfo[]>([]);
  const [backups, setBackups] = useState<Array<{ id: string; label: string; createdAt: string }>>([]);
  const [familyContacts, setFamilyContacts] = useState<UserContactProfile[]>([]);

  // My Contact Details & Address
  const [contactPhone, setContactPhone] = useState('');
  const [contactSecondaryPhone, setContactSecondaryPhone] = useState('');
  const [contactEmail, setContactEmail] = useState('');
  const [contactStreet, setContactStreet] = useState('');
  const [contactPlace, setContactPlace] = useState('');
  const [contactPostal, setContactPostal] = useState('');
  const [contactVisibility, setContactVisibility] = useState<ContactVisibility>('private');
  const [contactSharedIds, setContactSharedIds] = useState<string[]>([]);
  const [savingContact, setSavingContact] = useState(false);

  // Tree rename / edit
  const [treeName, setTreeName] = useState(activeTree?.name || '');
  const [treeDesc, setTreeDesc] = useState(activeTree?.description || '');
  const [treeLocale, setTreeLocale] = useState(activeTree?.locale || 'en');

  // Redesigned Access & Member Management
  const [inviteEmail, setInviteEmail] = useState('');
  const [inviteRole, setInviteRole] = useState<TreeRole>('editor');
  const [inviteExpiryHours, setInviteExpiryHours] = useState<number>(168);
  const [latestInvite, setLatestInvite] = useState<TreeInvitation | null>(null);
  const [joinCodeInput, setJoinCodeInput] = useState('');
  const [joinPreview, setJoinPreview] = useState<{ treeName: string; role: string } | null>(null);

  // Custom field form
  const [cfLabel, setCfLabel] = useState('');
  const [cfHelp, setCfHelp] = useState('');
  const [cfScope, setCfScope] = useState<CustomFieldScope>('person');
  const [cfType, setCfType] = useState<CustomFieldType>('short_text');
  const [cfOptions, setCfOptions] = useState('');

  // GEDCOM & CSV & JSON import preview
  const [gedcomText, setGedcomText] = useState('');
  const [gedcomPreview, setGedcomPreview] = useState<
    Array<{ displayName: string; birthDate?: string; duplicateWarning: boolean; matchedName?: string }> | null
  >(null);
  const [csvText, setCsvText] = useState('');
  const [csvPreview, setCsvPreview] = useState<
    Array<{ displayName: string; birthDate?: string; birthPlace?: string; duplicateWarning: boolean; matchedName?: string }> | null
  >(null);
  const [importingJson, setImportingJson] = useState(false);

  const [msg, setMsg] = useState<string | null>(null);
  const [err, setErr] = useState<string | null>(null);

  const isOwner = activeTree?.role === 'owner';
  const canManageAccess = activeTree?.role === 'owner' || activeTree?.role === 'admin';

  const notifPrefs = user?.notificationPrefs || {
    invitations: true,
    approvals: true,
    mentions: true,
    questReminders: false,
    hideSensitiveOnLockScreen: true,
  };

  const updateNotifPref = async (patch: Partial<typeof notifPrefs>) => {
    const next = { ...notifPrefs, ...patch };
    const res = await apiRequest('/api/auth/me', {
      method: 'PATCH',
      body: { notificationPrefs: next },
    });
    if (res.success) {
      setMsg('Notification preferences updated.');
      await refreshUser();
    }
  };

  const loadSettingsData = async () => {
    const [sesRes, myContactRes] = await Promise.all([
      apiRequest<{ sessions: SessionInfo[] }>('/api/auth/sessions'),
      apiRequest<{ contact: UserContactProfile }>('/api/auth/contact'),
    ]);
    if (sesRes.success && sesRes.data) setSessions(sesRes.data.sessions);
    if (myContactRes.success && myContactRes.data?.contact) {
      const c = myContactRes.data.contact;
      setContactPhone(c.phone || '');
      setContactSecondaryPhone(c.secondaryPhone || '');
      setContactEmail(c.contactEmail || '');
      setContactStreet(c.streetAddress || '');
      setContactPlace(c.placeSummary || '');
      setContactPostal(c.postalCode || '');
      setContactVisibility(c.visibility || 'private');
      setContactSharedIds(Array.isArray(c.sharedUserIds) ? c.sharedUserIds : []);
    }

    if (!activeTree) return;
    const [memRes, contactsRes] = await Promise.all([
      apiRequest<{ members: TreeMembership[] }>(`/api/trees/${activeTree.id}/members`),
      apiRequest<{ contacts: UserContactProfile[] }>(`/api/trees/${activeTree.id}/contacts`),
    ]);
    if (memRes.success && memRes.data) setMembers(memRes.data.members);
    if (contactsRes.success && contactsRes.data) setFamilyContacts(contactsRes.data.contacts);

    if (canManageAccess) {
      const [invRes, bkpRes] = await Promise.all([
        apiRequest<{ invitations: TreeInvitation[] }>(`/api/trees/${activeTree.id}/invitations`),
        isOwner
          ? apiRequest<{ backups: Array<{ id: string; label: string; createdAt: string }> }>(
              `/api/trees/${activeTree.id}/backups`
            )
          : Promise.resolve({ success: true, message: '', data: { backups: [] } }),
      ]);
      if (invRes.success && invRes.data) setInvitations(invRes.data.invitations);
      if (bkpRes.success && bkpRes.data) setBackups(bkpRes.data.backups);
    }
  };

  useEffect(() => {
    setTreeName(activeTree?.name || '');
    setTreeDesc(activeTree?.description || '');
    setTreeLocale(activeTree?.locale || 'en');
    void loadSettingsData();
  }, [activeTree?.id, activeTree?.name, activeTree?.description, activeTree?.locale, canManageAccess, isOwner]);

  const downloadBlob = (content: string, filename: string, mime: string) => {
    const blob = new Blob([content], { type: mime });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = filename;
    a.click();
    URL.revokeObjectURL(url);
  };

  const baseShareOrigin = window.location.protocol.startsWith('http')
    ? window.location.origin
    : 'https://familytree.lamtoninvestments.com';

  return (
    <div>
      {msg && <div className="banner banner-success" role="status">{msg}</div>}
      {err && <div className="banner banner-error" role="alert">{err}</div>}

      {/* Connected Platforms & Cross-Device Sync */}
      <section className="card" style={{ marginBottom: 14 }}>
        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: 10 }}>
          <div>
            <h1 style={{ margin: 0, fontSize: '1.2rem' }}>Connected Platforms &amp; Cross-Device Sync</h1>
            <p className="help-text" style={{ margin: '4px 0 0 0' }}>
              Web / PWA, Windows Desktop, and Android all sync in real time through the same KinWeave server with full offline access.
            </p>
          </div>
          <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap' }}>
            <span className="badge badge-primary">
              This device: {currentPlatform === 'windows' ? 'Windows Desktop' : currentPlatform === 'android' ? 'Android App' : 'Web / PWA'}
            </span>
            <span className={`badge ${liveSyncConnected ? 'badge-primary' : ''}`}>
              {liveSyncConnected ? 'Live Sync Connected' : 'Offline / Standby'}
            </span>
          </div>
        </div>

        <div className="grid-2" style={{ marginTop: 12 }}>
          <div className="field-group" style={{ marginBottom: 0 }}>
            <label htmlFor="sync-server-url">Shared Sync Server URL</label>
            <div style={{ display: 'flex', gap: 6 }}>
              <input
                id="sync-server-url"
                className="input"
                value={serverUrlInput}
                onChange={(e) => setServerUrlInput(e.target.value)}
                placeholder="https://familytree.lamtoninvestments.com"
              />
              <button
                type="button"
                className="btn btn-sm"
                onClick={() => {
                  const normalized = serverUrlInput.trim();
                  setServerUrl(normalized === window.location.origin ? '' : normalized);
                  setMsg(`Sync server linked to ${normalized || window.location.origin}.`);
                }}
              >
                Save URL
              </button>
            </div>
            <span className="help-text">
              {lastSyncedAt ? `Last synchronized: ${new Date(lastSyncedAt).toLocaleString()}` : 'Ready to sync'}
            </span>
          </div>

          <div style={{ display: 'flex', flexDirection: 'column', justifyContent: 'flex-end', gap: 8 }}>
            <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
              <button type="button" className="btn btn-primary btn-sm" onClick={() => void syncNow()}>
                Sync Across Devices Now
              </button>
              <button
                type="button"
                className="btn btn-sm"
                disabled={downloadingOffline || !activeTree}
                onClick={async () => {
                  setDownloadingOffline(true);
                  try {
                    const res = await downloadAllForOffline();
                    setMsg(`Full family tree records and ${res.cachedMediaCount} photo(s) cached for offline access.`);
                  } finally {
                    setDownloadingOffline(false);
                  }
                }}
              >
                {downloadingOffline ? 'Caching…' : 'Download Full Tree & Photos Offline'}
              </button>
              <button
                type="button"
                className="btn btn-sm"
                onClick={async () => {
                  const found = await checkForAppUpdate();
                  setMsg(
                    found
                      ? 'A newer app update is ready! Click "Update Now" in the top banner.'
                      : 'You are already running the latest version.'
                  );
                }}
              >
                Check for App Updates
              </button>
              <button type="button" className="btn btn-sm" onClick={() => void applyAppUpdate()}>
                Refresh App Bundle Now
              </button>
            </div>
            {isOwner && (
              <div style={{ display: 'flex', gap: 6, marginTop: 4 }}>
                <input
                  className="input"
                  value={updateNotes}
                  onChange={(e) => setUpdateNotes(e.target.value)}
                  placeholder="Optional update message for all connected devices…"
                />
                <button
                  type="button"
                  className="btn btn-sm btn-accent"
                  onClick={async () => {
                    const res = await apiRequest('/api/app-update/notify', {
                      method: 'POST',
                      body: { notes: updateNotes || 'New KinWeave update available — click Update Now.' },
                    });
                    setMsg(res.message);
                    setUpdateNotes('');
                  }}
                >
                  Push Update to All Apps
                </button>
              </div>
            )}
          </div>
        </div>
      </section>

      {/* Redesigned Family Access, Co-Admins & Member Management */}
      {activeTree && (
        <section className="card" style={{ marginBottom: 14 }}>
          <h2 style={{ marginTop: 0, fontSize: '1.2rem' }}>Family Access, Co-Admins &amp; Member Management</h2>
          <p className="help-text" style={{ marginTop: 0 }}>
            Once a relative joins, their access is <strong>permanent</strong> until changed or revoked. Assign <strong>Co-Admin (Manager)</strong> to grant permanent administrative management (add members, set roles, custom fields, and edit records) without giving up your Owner rights.
          </p>

          <div className="table-wrap" style={{ marginBottom: 14 }}>
            <table>
              <thead>
                <tr>
                  <th>Member</th>
                  <th>Email</th>
                  <th>Permanent Role</th>
                  {canManageAccess && <th>Manage Access</th>}
                </tr>
              </thead>
              <tbody>
                {members.map((m) => (
                  <tr key={m.id}>
                    <td><strong>{m.displayName}</strong></td>
                    <td>{m.email}</td>
                    <td>
                      <span className="badge badge-primary">
                        {m.role === 'admin' ? 'Co-Admin (Manager)' : m.role}
                      </span>
                    </td>
                    {canManageAccess && (
                      <td>
                        {m.role !== 'owner' && (
                          <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap' }}>
                            <select
                              className="select"
                              style={{ width: 'auto', minHeight: 32 }}
                              aria-label={`Role for ${m.displayName}`}
                              value={m.role}
                              onChange={async (e) => {
                                const res = await apiRequest(`/api/trees/${activeTree.id}/members/${m.userId}`, {
                                  method: 'PATCH',
                                  body: { role: e.target.value },
                                });
                                setMsg(res.message);
                                await loadSettingsData();
                              }}
                            >
                              <option value="admin">Co-Admin (Manager — permanent admin)</option>
                              <option value="editor">Editor (permanent edit)</option>
                              <option value="contributor">Contributor (suggest-only)</option>
                              <option value="viewer">Viewer (read-only)</option>
                              <option value="youth">Child / Youth</option>
                            </select>
                            {isOwner && (
                              <button
                                type="button"
                                className="btn btn-sm"
                                onClick={async () => {
                                  if (!window.confirm(`Transfer primary Owner rights to ${m.displayName}? You will become an Editor.`)) return;
                                  const res = await apiRequest(`/api/trees/${activeTree.id}/transfer-ownership`, {
                                    method: 'POST',
                                    body: { newOwnerId: m.userId },
                                  });
                                  setMsg(res.message);
                                  await refreshTrees();
                                  await loadSettingsData();
                                }}
                              >
                                Transfer Ownership
                              </button>
                            )}
                            <button
                              type="button"
                              className="btn btn-sm btn-danger"
                              onClick={async () => {
                                if (!window.confirm(`Revoke ${m.displayName}'s access to ${activeTree.name}?`)) return;
                                await apiRequest(`/api/trees/${activeTree.id}/members/${m.userId}`, { method: 'DELETE' });
                                await loadSettingsData();
                              }}
                            >
                              Revoke
                            </button>
                          </div>
                        )}
                      </td>
                    )}
                  </tr>
                ))}
              </tbody>
            </table>
          </div>

          {canManageAccess && (
            <div className="card" style={{ background: 'var(--surface-alt)', marginBottom: 14 }}>
              <strong style={{ display: 'block', marginBottom: 6 }}>Add a Family Member Directly or Share an Invite</strong>
              <p className="help-text" style={{ marginTop: 0 }}>
                Enter a relative&rsquo;s email to grant <strong>instant permanent access</strong> if they already have an account, or create a shareable link &amp; short <strong>Join Code</strong> to send via WhatsApp or Email.
              </p>

              <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap', alignItems: 'flex-end' }}>
                <div className="field-group" style={{ marginBottom: 0, flex: '1 1 210px' }}>
                  <label htmlFor="inv-email">Relative&rsquo;s email (optional for shareable link)</label>
                  <input
                    id="inv-email"
                    className="input"
                    type="email"
                    value={inviteEmail}
                    onChange={(e) => setInviteEmail(e.target.value)}
                    placeholder="relative@family.example"
                  />
                </div>
                <div className="field-group" style={{ marginBottom: 0 }}>
                  <label htmlFor="inv-role">Permanent role</label>
                  <select id="inv-role" className="select" value={inviteRole} onChange={(e) => setInviteRole(e.target.value as TreeRole)}>
                    <option value="admin">Co-Admin (Manager — full tree management)</option>
                    <option value="editor">Editor (add &amp; edit people/stories)</option>
                    <option value="contributor">Contributor (suggest-only)</option>
                    <option value="viewer">Viewer (read-only)</option>
                    <option value="youth">Child / Youth</option>
                  </select>
                </div>
                <div className="field-group" style={{ marginBottom: 0 }}>
                  <label htmlFor="inv-exp">Invite expires in</label>
                  <select id="inv-exp" className="select" value={inviteExpiryHours} onChange={(e) => setInviteExpiryHours(Number(e.target.value))}>
                    <option value={24}>24 hours</option>
                    <option value={168}>7 days</option>
                    <option value={720}>30 days</option>
                  </select>
                </div>

                {inviteEmail.trim() ? (
                  <button
                    type="button"
                    className="btn btn-primary"
                    onClick={async () => {
                      setErr(null);
                      setMsg(null);
                      const res = await apiRequest<{ mode: string; invitation?: TreeInvitation }>(
                        `/api/trees/${activeTree.id}/members/direct`,
                        { method: 'POST', body: { email: inviteEmail, role: inviteRole, expiresInHours: inviteExpiryHours } }
                      );
                      if (res.success) {
                        setMsg(res.message);
                        setInviteEmail('');
                        if (res.data?.invitation) setLatestInvite(res.data.invitation);
                        await loadSettingsData();
                      } else {
                        setErr(res.message);
                      }
                    }}
                  >
                    Add Directly / Invite
                  </button>
                ) : (
                  <button
                    type="button"
                    className="btn btn-primary"
                    onClick={async () => {
                      setErr(null);
                      setMsg(null);
                      const res = await apiRequest<{ invitation: TreeInvitation }>(
                        `/api/trees/${activeTree.id}/invitations`,
                        { method: 'POST', body: { email: null, role: inviteRole, expiresInHours: inviteExpiryHours } }
                      );
                      if (res.success && res.data?.invitation) {
                        setLatestInvite(res.data.invitation);
                        setMsg('Shareable invite link and Join Code created! Share via WhatsApp, Email, or Copy below.');
                        await loadSettingsData();
                      } else {
                        setErr(res.message);
                      }
                    }}
                  >
                    Create Shareable Link &amp; Code
                  </button>
                )}
              </div>

              {latestInvite && (() => {
                const link = `${baseShareOrigin}/?invite=${latestInvite.token}`;
                const roleName = latestInvite.role === 'admin' ? 'Co-Admin (Manager)' : latestInvite.role;
                const shareText = `You are invited to join our private "${activeTree.name}" family tree on KinWeave with permanent ${roleName} access!\n\nOpen link: ${link}\nOr in the Android/Windows app, enter Join Code: ${latestInvite.joinCode || latestInvite.token}`;
                const waUrl = `https://wa.me/?text=${encodeURIComponent(shareText)}`;
                const mailUrl = `mailto:${encodeURIComponent(latestInvite.invitedEmail || '')}?subject=${encodeURIComponent(`Invitation to join ${activeTree.name} on KinWeave`)}&body=${encodeURIComponent(shareText)}`;
                return (
                  <div className="banner banner-success" style={{ marginTop: 12 }}>
                    <div style={{ marginBottom: 6 }}>
                      <strong>Ready to Share!</strong> Join Code:{' '}
                      <code style={{ fontSize: '1.05rem', fontWeight: 800 }}>{latestInvite.joinCode || latestInvite.token}</code>
                    </div>
                    <div className="help-text" style={{ wordBreak: 'break-all', marginBottom: 8 }}>{link}</div>
                    <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
                      <a className="btn btn-sm btn-primary" href={waUrl} target="_blank" rel="noreferrer">
                        Share via WhatsApp
                      </a>
                      <a className="btn btn-sm" href={mailUrl}>
                        Share via Email
                      </a>
                      <button
                        type="button"
                        className="btn btn-sm"
                        onClick={async () => {
                          try {
                            await navigator.clipboard.writeText(shareText);
                            setMsg('Invite link & Join Code copied to clipboard!');
                          } catch {
                            setMsg(`Copy this Join Code: ${latestInvite.joinCode || link}`);
                          }
                        }}
                      >
                        Copy Link &amp; Code
                      </button>
                    </div>
                  </div>
                );
              })()}
            </div>
          )}

          {canManageAccess && invitations.length > 0 && (
            <div style={{ marginTop: 10 }}>
              <strong>Pending &amp; Recent Invitations</strong>
              {invitations.slice(0, 8).map((inv) => {
                const active = !inv.revokedAt && !inv.acceptedAt && new Date(inv.expiresAt).getTime() > Date.now();
                const link = `${baseShareOrigin}/?invite=${inv.token}`;
                const shareText = `Join "${activeTree.name}" on KinWeave (${inv.role}): ${link} | Join Code: ${inv.joinCode || inv.token}`;
                return (
                  <div key={inv.id} style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', padding: '8px 0', borderBottom: '1px solid var(--surface-alt)', gap: 8, flexWrap: 'wrap' }}>
                    <span className="help-text">
                      <strong>{inv.role === 'admin' ? 'Co-Admin' : inv.role}</strong> · {inv.invitedEmail || 'Shareable link'} ·{' '}
                      {inv.joinCode && <>Code: <code>{inv.joinCode}</code> · </>}
                      {inv.revokedAt ? 'Revoked' : inv.acceptedAt ? 'Joined (Permanent)' : `Expires ${new Date(inv.expiresAt).toLocaleDateString()}`}
                    </span>
                    {active && (
                      <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap' }}>
                        <a className="btn btn-sm" href={`https://wa.me/?text=${encodeURIComponent(shareText)}`} target="_blank" rel="noreferrer">
                          WhatsApp
                        </a>
                        <button
                          type="button"
                          className="btn btn-sm"
                          onClick={async () => {
                            try {
                              await navigator.clipboard.writeText(shareText);
                              setMsg('Invite copied!');
                            } catch {
                              setMsg(shareText);
                            }
                          }}
                        >
                          Copy
                        </button>
                        <button
                          type="button"
                          className="btn btn-sm btn-danger"
                          onClick={async () => {
                            await apiRequest(`/api/trees/${activeTree.id}/invitations/${inv.id}`, { method: 'DELETE' });
                            await loadSettingsData();
                          }}
                        >
                          Revoke
                        </button>
                      </div>
                    )}
                  </div>
                );
              })}
            </div>
          )}

          {/* Join Another Family Tree via Code */}
          <div style={{ marginTop: 14, paddingTop: 12, borderTop: '1px solid var(--border)' }}>
            <strong style={{ display: 'block', marginBottom: 4 }}>Join Another Family Tree with an Invite Code</strong>
            <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
              <input
                className="input"
                style={{ flex: '1 1 220px' }}
                value={joinCodeInput}
                onChange={(e) => {
                  setJoinCodeInput(e.target.value);
                  setJoinPreview(null);
                }}
                placeholder="Enter Join Code (KW-XXXX-XXXX) or paste invite link…"
              />
              <button
                type="button"
                className="btn btn-sm"
                onClick={async () => {
                  if (!joinCodeInput.trim()) return;
                  const res = await apiRequest<{ treeName: string; role: string }>(
                    `/api/trees/invitations/preview/${encodeURIComponent(joinCodeInput.trim())}`
                  );
                  if (res.success && res.data) setJoinPreview(res.data);
                  else setErr(res.message);
                }}
              >
                Preview Invite
              </button>
            </div>
            {joinPreview && (
              <div className="banner banner-success" style={{ marginTop: 8, display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 8, flexWrap: 'wrap' }}>
                <span>
                  Join <strong>{joinPreview.treeName}</strong> with permanent <strong>{joinPreview.role}</strong> access?
                </span>
                <button
                  type="button"
                  className="btn btn-primary btn-sm"
                  onClick={async () => {
                    const res = await apiRequest(`/api/trees/invitations/accept/${encodeURIComponent(joinCodeInput.trim())}`, {
                      method: 'POST',
                    });
                    if (res.success) {
                      setMsg('Joined family tree!');
                      setJoinCodeInput('');
                      setJoinPreview(null);
                      await refreshTrees();
                    } else {
                      setErr(res.message);
                    }
                  }}
                >
                  Accept &amp; Join
                </button>
              </div>
            )}
          </div>
        </section>
      )}

      {/* My Contact Details & Address */}
      <section className="card" style={{ marginBottom: 14 }}>
        <h2 style={{ marginTop: 0, fontSize: '1.2rem' }}>My Contact Details &amp; Address</h2>
        <p className="help-text">
          Private by default. Choose whether your phone, email, and address stay private, are shared with specific family members, shared with all tree members, or made public.
        </p>

        <form
          onSubmit={async (e) => {
            e.preventDefault();
            setSavingContact(true);
            setErr(null);
            setMsg(null);
            try {
              const res = await apiRequest('/api/auth/contact', {
                method: 'PUT',
                body: {
                  phone: contactPhone,
                  secondaryPhone: contactSecondaryPhone,
                  contactEmail,
                  streetAddress: contactStreet,
                  placeSummary: contactPlace,
                  postalCode: contactPostal,
                  visibility: contactVisibility,
                  sharedUserIds: contactVisibility === 'specific_members' ? contactSharedIds : [],
                },
              });
              if (res.success) {
                setMsg(res.message);
                await loadSettingsData();
              } else {
                setErr(res.message);
              }
            } finally {
              setSavingContact(false);
            }
          }}
        >
          <div className="grid-3">
            <div className="field-group">
              <label htmlFor="mc-phone">Phone number</label>
              <input id="mc-phone" className="input" type="tel" value={contactPhone} onChange={(e) => setContactPhone(e.target.value)} placeholder="e.g. +260 97 ..." />
            </div>
            <div className="field-group">
              <label htmlFor="mc-phone2">WhatsApp / Alternate phone</label>
              <input id="mc-phone2" className="input" type="tel" value={contactSecondaryPhone} onChange={(e) => setContactSecondaryPhone(e.target.value)} placeholder="Optional" />
            </div>
            <div className="field-group">
              <label htmlFor="mc-email">Contact email</label>
              <input id="mc-email" className="input" type="email" value={contactEmail} onChange={(e) => setContactEmail(e.target.value)} placeholder="Optional" />
            </div>
          </div>

          <div className="grid-2">
            <div className="field-group">
              <label htmlFor="mc-street">Street address / House / Plot</label>
              <input id="mc-street" className="input" value={contactStreet} onChange={(e) => setContactStreet(e.target.value)} placeholder="e.g. Plot 42, Independence Ave" />
            </div>
            <div className="field-group">
              <label htmlFor="mc-postal">Postal / ZIP code</label>
              <input id="mc-postal" className="input" value={contactPostal} onChange={(e) => setContactPostal(e.target.value)} placeholder="Optional" />
            </div>
          </div>

          <PlaceSelect id="mc-place" label="Country / Province / City" value={contactPlace} onChange={setContactPlace} />

          <div className="field-group">
            <label htmlFor="mc-vis">Who can see my contact details &amp; address?</label>
            <select
              id="mc-vis"
              className="select"
              value={contactVisibility}
              onChange={(e) => setContactVisibility(e.target.value as ContactVisibility)}
            >
              <option value="private">Private — Only me</option>
              <option value="specific_members">Specific family members only (choose below)</option>
              <option value="tree_members">All active members of my family trees</option>
              <option value="public">Public — Anyone with my public contact link</option>
            </select>
          </div>

          {contactVisibility === 'specific_members' && (
            <div className="card" style={{ background: 'var(--surface-alt)', marginBottom: 12 }}>
              <strong style={{ display: 'block', marginBottom: 6 }}>Select specific members who may view your contact details:</strong>
              {members.filter((m) => m.userId !== user?.id).length === 0 ? (
                <span className="help-text">Invite other family members to this tree first to share selectively with them.</span>
              ) : (
                <div style={{ display: 'flex', gap: 12, flexWrap: 'wrap' }}>
                  {members
                    .filter((m) => m.userId !== user?.id)
                    .map((m) => {
                      const checked = contactSharedIds.includes(m.userId);
                      return (
                        <label key={m.userId} style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
                          <input
                            type="checkbox"
                            checked={checked}
                            onChange={(e) => {
                              setContactSharedIds((prev) =>
                                e.target.checked ? [...prev, m.userId] : prev.filter((id) => id !== m.userId)
                              );
                            }}
                          />
                          {m.displayName} ({m.role})
                        </label>
                      );
                    })}
                </div>
              )}
            </div>
          )}

          {contactVisibility === 'public' && user && (
            <div className="banner banner-error" role="note">
              <strong>Public Visibility Warning:</strong> Your contact details and address will be accessible at:{' '}
              <code>{baseShareOrigin}/api/auth/public-contact/{user.id}</code>
            </div>
          )}

          <button type="submit" className="btn btn-primary btn-sm" disabled={savingContact}>
            {savingContact ? 'Saving…' : 'Save Contact Details & Privacy'}
          </button>
        </form>

        {activeTree && familyContacts.length > 0 && (
          <div style={{ marginTop: 16, paddingTop: 12, borderTop: '1px solid var(--border)' }}>
            <h3 style={{ margin: '0 0 8px 0', fontSize: '1.02rem' }}>Shared Family Contact Directory ({familyContacts.length})</h3>
            <div className="grid-2">
              {familyContacts.map((fc) => (
                <div key={fc.userId} className="card" style={{ background: 'var(--surface-alt)' }}>
                  <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 6 }}>
                    <strong>{fc.displayName || 'Family Member'}</strong>
                    <span className="badge">{fc.visibility.replace(/_/g, ' ')}</span>
                  </div>
                  {fc.phone && <div className="help-text">Phone: {fc.phone}</div>}
                  {fc.secondaryPhone && <div className="help-text">Alt / WhatsApp: {fc.secondaryPhone}</div>}
                  {fc.contactEmail && <div className="help-text">Email: {fc.contactEmail}</div>}
                  {(fc.streetAddress || fc.placeSummary || fc.postalCode) && (
                    <div className="help-text">
                      Address: {[fc.streetAddress, fc.placeSummary, fc.postalCode].filter(Boolean).join(', ')}
                    </div>
                  )}
                </div>
              ))}
            </div>
          </div>
        )}
      </section>

      <div className="grid-2">
        <section className="card">
          <h2 style={{ marginTop: 0, fontSize: '1.2rem' }}>Accessibility &amp; Offline Preferences</h2>
          <label style={{ display: 'flex', alignItems: 'center', gap: 8, marginBottom: 10 }}>
            <input type="checkbox" checked={highContrast} onChange={(e) => setHighContrast(e.target.checked)} />
            High contrast mode (WCAG 2.2 AA+)
          </label>
          <label style={{ display: 'flex', alignItems: 'center', gap: 8, marginBottom: 10 }}>
            <input type="checkbox" checked={largeText} onChange={(e) => setLargeText(e.target.checked)} />
            Larger scalable text
          </label>
          <label style={{ display: 'flex', alignItems: 'center', gap: 8, marginBottom: 10 }}>
            <input type="checkbox" checked={reducedMotion} onChange={(e) => setReducedMotion(e.target.checked)} />
            Reduced motion
          </label>
          <label style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
            <input type="checkbox" checked={lowBandwidthMode} onChange={(e) => setLowBandwidthMode(e.target.checked)} />
            Low-bandwidth mode (sync tree records &amp; text before large photos)
          </label>
        </section>

        <section className="card">
          <h2 style={{ marginTop: 0, fontSize: '1.2rem' }}>Notifications &amp; Lock-Screen Privacy</h2>
          <label style={{ display: 'flex', alignItems: 'center', gap: 8, marginBottom: 8 }}>
            <input type="checkbox" checked={notifPrefs.invitations} onChange={(e) => void updateNotifPref({ invitations: e.target.checked })} />
            Family tree invitations
          </label>
          <label style={{ display: 'flex', alignItems: 'center', gap: 8, marginBottom: 8 }}>
            <input type="checkbox" checked={notifPrefs.approvals} onChange={(e) => void updateNotifPref({ approvals: e.target.checked })} />
            Suggestion reviews &amp; approvals
          </label>
          <label style={{ display: 'flex', alignItems: 'center', gap: 8, marginBottom: 8 }}>
            <input type="checkbox" checked={notifPrefs.mentions} onChange={(e) => void updateNotifPref({ mentions: e.target.checked })} />
            Story &amp; photo mentions
          </label>
          <label style={{ display: 'flex', alignItems: 'center', gap: 8, marginBottom: 8 }}>
            <input type="checkbox" checked={notifPrefs.questReminders} onChange={(e) => void updateNotifPref({ questReminders: e.target.checked })} />
            Gentle optional quest reminders
          </label>
          <label style={{ display: 'flex', alignItems: 'center', gap: 8, fontWeight: 600 }}>
            <input type="checkbox" checked={notifPrefs.hideSensitiveOnLockScreen} onChange={(e) => void updateNotifPref({ hideSensitiveOnLockScreen: e.target.checked })} />
            Hide names &amp; sensitive family details on lock screens (recommended)
          </label>
        </section>

        <section className="card">
          <h2 style={{ marginTop: 0, fontSize: '1.2rem' }}>Active Sessions &amp; Devices</h2>
          {sessions.map((s) => (
            <div key={s.id} style={{ display: 'flex', justifyContent: 'space-between', padding: '6px 0', borderBottom: '1px solid var(--border)', gap: 8 }}>
              <div>
                <strong>{s.deviceLabel.slice(0, 48)}</strong> {s.isCurrent && <span className="badge badge-primary">Current</span>}
                <div className="help-text">Expires {new Date(s.expiresAt).toLocaleDateString()}</div>
              </div>
              {!s.isCurrent && (
                <button
                  type="button"
                  className="btn btn-sm"
                  onClick={async () => {
                    await apiRequest(`/api/auth/sessions/${s.id}`, { method: 'DELETE' });
                    await loadSettingsData();
                  }}
                >
                  Revoke
                </button>
              )}
            </div>
          ))}
        </section>
      </div>

      {activeTree && (
        <>
          {isOwner && (
            <section className="card" style={{ marginTop: 14 }}>
              <h2 style={{ marginTop: 0, fontSize: '1.2rem' }}>Rename &amp; Edit Family Tree</h2>
              <form
                onSubmit={async (e) => {
                  e.preventDefault();
                  setErr(null);
                  setMsg(null);
                  const res = await apiRequest(`/api/trees/${activeTree.id}`, {
                    method: 'PATCH',
                    body: { name: treeName, description: treeDesc, locale: treeLocale },
                  });
                  if (res.success) {
                    setMsg('Family tree details updated.');
                    await refreshTrees();
                  } else {
                    setErr(res.message);
                  }
                }}
              >
                <div className="grid-2">
                  <div className="field-group">
                    <label htmlFor="set-tree-name">Family tree name *</label>
                    <input id="set-tree-name" className="input" required value={treeName} onChange={(e) => setTreeName(e.target.value)} />
                  </div>
                  <div className="field-group">
                    <label htmlFor="set-tree-locale">Language / Locale</label>
                    <select id="set-tree-locale" className="select" value={treeLocale} onChange={(e) => setTreeLocale(e.target.value)}>
                      <option value="en">English (en)</option>
                      <option value="pt">Portuguese (pt)</option>
                      <option value="fr">French (fr)</option>
                      <option value="sw">Swahili (sw)</option>
                    </select>
                  </div>
                </div>
                <div className="field-group">
                  <label htmlFor="set-tree-desc">Description</label>
                  <textarea id="set-tree-desc" className="textarea" value={treeDesc} onChange={(e) => setTreeDesc(e.target.value)} />
                </div>
                <button type="submit" className="btn btn-primary btn-sm">Save Tree Changes</button>
              </form>
            </section>
          )}

          {canManageAccess && (
            <section className="card" style={{ marginTop: 14 }}>
              <h2 style={{ marginTop: 0, fontSize: '1.2rem' }}>Family-Specific Custom Fields</h2>
              <p className="help-text">
                Define optional details meaningful to your family (e.g., clan, village/home area, traditional name, language, occupation). Retiring a field preserves all existing values as readable and exportable.
              </p>

              <form
                onSubmit={async (e) => {
                  e.preventDefault();
                  const res = await apiRequest(`/api/trees/${activeTree.id}/custom-fields`, {
                    method: 'POST',
                    body: {
                      label: cfLabel,
                      helpText: cfHelp,
                      targetScope: cfScope,
                      fieldType: cfType,
                      options: cfOptions.split(',').map((s) => s.trim()).filter(Boolean),
                    },
                  });
                  if (res.success) {
                    setCfLabel('');
                    setCfHelp('');
                    setCfOptions('');
                    setMsg('Custom field created.');
                    await refreshTreeData();
                  } else {
                    setErr(res.message);
                  }
                }}
              >
                <div className="grid-3">
                  <div className="field-group">
                    <label htmlFor="cfd-label">Field label</label>
                    <input id="cfd-label" className="input" required value={cfLabel} onChange={(e) => setCfLabel(e.target.value)} placeholder="e.g. Home Village or Clan" />
                  </div>
                  <div className="field-group">
                    <label htmlFor="cfd-scope">Applies to</label>
                    <select id="cfd-scope" className="select" value={cfScope} onChange={(e) => setCfScope(e.target.value as CustomFieldScope)}>
                      <option value="person">Person</option>
                      <option value="event">Life Event</option>
                      <option value="relationship">Relationship</option>
                    </select>
                  </div>
                  <div className="field-group">
                    <label htmlFor="cfd-type">Field type</label>
                    <select id="cfd-type" className="select" value={cfType} onChange={(e) => setCfType(e.target.value as CustomFieldType)}>
                      <option value="short_text">Short text</option>
                      <option value="long_text">Long text</option>
                      <option value="number">Number</option>
                      <option value="date">Date (with uncertainty)</option>
                      <option value="single_select">Single choice</option>
                      <option value="multi_select">Multiple choice</option>
                      <option value="boolean">Yes / No</option>
                    </select>
                  </div>
                </div>
                <div className="grid-2">
                  <div className="field-group">
                    <label htmlFor="cfd-help">Help text (optional)</label>
                    <input id="cfd-help" className="input" value={cfHelp} onChange={(e) => setCfHelp(e.target.value)} />
                  </div>
                  {(cfType === 'single_select' || cfType === 'multi_select') && (
                    <div className="field-group">
                      <label htmlFor="cfd-opts">Choice options (comma-separated)</label>
                      <input id="cfd-opts" className="input" value={cfOptions} onChange={(e) => setCfOptions(e.target.value)} placeholder="Option A, Option B" />
                    </div>
                  )}
                </div>
                <button type="submit" className="btn btn-primary btn-sm">Add Custom Field</button>
              </form>

              {customFields.length > 0 && (
                <div style={{ marginTop: 12 }}>
                  {customFields.map((cf) => (
                    <div key={cf.id} style={{ display: 'flex', justifyContent: 'space-between', padding: '6px 0', borderBottom: '1px solid var(--surface-alt)', gap: 8 }}>
                      <span>
                        <strong>{cf.label}</strong> ({cf.targetScope} · {cf.fieldType}){' '}
                        {cf.retired && <span className="badge">Retired (preserved)</span>}
                      </span>
                      <button
                        type="button"
                        className="btn btn-sm"
                        onClick={async () => {
                          await apiRequest(`/api/trees/${activeTree.id}/custom-fields/${cf.id}`, {
                            method: 'PATCH',
                            body: { retired: !cf.retired },
                          });
                          await refreshTreeData();
                        }}
                      >
                        {cf.retired ? 'Reactivate' : 'Retire Field'}
                      </button>
                    </div>
                  ))}
                </div>
              )}
            </section>
          )}

          {canManageAccess && (
            <section className="card" style={{ marginTop: 14 }}>
              <h2 style={{ marginTop: 0, fontSize: '1.2rem' }}>Import &amp; Export Family Tree Data (JSON, GEDCOM 5.5.1, CSV &amp; Backups)</h2>
              <p className="help-text" style={{ marginTop: 0 }}>
                Export your family tree for backup, sharing, or Excel spreadsheets, or import data from KinWeave JSON, GEDCOM 5.5.1 (<code>.ged</code>), or CSV spreadsheets. All imports check for duplicates and never wipe existing records.
              </p>

              {/* Export & Backup Row */}
              <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap', marginBottom: 14 }}>
                <button
                  type="button"
                  className="btn btn-primary btn-sm"
                  onClick={async () => {
                    setErr(null);
                    const res = await apiRequest(`/api/trees/${activeTree.id}/export/json`);
                    if (res.success) {
                      downloadBlob(JSON.stringify(res.data, null, 2), `${activeTree.name}-export.json`, 'application/json');
                      setMsg('Full KinWeave JSON export downloaded.');
                    } else {
                      setErr(res.message);
                    }
                  }}
                >
                  Export Full JSON
                </button>
                <button
                  type="button"
                  className="btn btn-sm"
                  onClick={async () => {
                    setErr(null);
                    const res = await apiRequest<string>(`/api/trees/${activeTree.id}/export/gedcom`);
                    if (res.success && typeof res.data === 'string') {
                      downloadBlob(res.data, `${activeTree.name}.ged`, 'text/plain');
                      setMsg('GEDCOM 5.5.1 (.ged) file downloaded.');
                    } else {
                      setErr(res.message);
                    }
                  }}
                >
                  Export GEDCOM 5.5.1 (.ged)
                </button>
                <button
                  type="button"
                  className="btn btn-sm"
                  onClick={async () => {
                    setErr(null);
                    const res = await apiRequest<string>(`/api/trees/${activeTree.id}/export/csv`);
                    if (res.success && typeof res.data === 'string') {
                      downloadBlob(res.data, `${activeTree.name}-people.csv`, 'text/csv');
                      setMsg('People spreadsheet (.csv) downloaded.');
                    } else {
                      setErr(res.message);
                    }
                  }}
                >
                  Export People CSV (.csv)
                </button>
                {isOwner && (
                  <button
                    type="button"
                    className="btn btn-sm"
                    onClick={async () => {
                      const res = await apiRequest(`/api/trees/${activeTree.id}/backups`, { method: 'POST', body: {} });
                      if (res.success) {
                        setMsg('Backup snapshot saved.');
                        await loadSettingsData();
                      }
                    }}
                  >
                    Create Backup Snapshot
                  </button>
                )}
              </div>

              {/* KinWeave JSON Import (New Tree or Merge into Active Tree) */}
              <div className="card" style={{ background: 'var(--surface-alt)', marginBottom: 14 }}>
                <strong style={{ display: 'block', marginBottom: 4 }}>Import KinWeave JSON File (.json)</strong>
                <p className="help-text" style={{ margin: '0 0 8px 0' }}>
                  Restore a previously exported KinWeave JSON file either as a <strong>brand-new family tree</strong> or <strong>safely merged into &ldquo;{activeTree.name}&rdquo;</strong> (existing people are matched and preserved).
                </p>
                <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
                  <label className="btn btn-primary btn-sm" style={{ cursor: importingJson ? 'wait' : 'pointer' }}>
                    {importingJson ? 'Importing…' : 'Import JSON as New Tree'}
                    <input
                      type="file"
                      accept="application/json,.json"
                      disabled={importingJson}
                      style={{ display: 'none' }}
                      onChange={async (e) => {
                        const file = e.target.files?.[0];
                        if (!file) return;
                        setErr(null);
                        setMsg(null);
                        setImportingJson(true);
                        try {
                          const parsed = JSON.parse(await file.text());
                          const res = await apiRequest<{ treeId: string }>('/api/trees/import/json', {
                            method: 'POST',
                            body: { exportData: parsed },
                          });
                          if (res.success && res.data?.treeId) {
                            setMsg(res.message);
                            await refreshTrees();
                            selectTree(res.data.treeId);
                            await refreshTreeData(res.data.treeId);
                          } else {
                            setErr(res.message || 'JSON import failed.');
                          }
                        } catch {
                          setErr('Invalid JSON file selected.');
                        } finally {
                          setImportingJson(false);
                          e.target.value = '';
                        }
                      }}
                    />
                  </label>
                  <label className="btn btn-sm" style={{ cursor: importingJson ? 'wait' : 'pointer' }}>
                    {importingJson ? 'Merging…' : `Merge JSON into "${activeTree.name}"`}
                    <input
                      type="file"
                      accept="application/json,.json"
                      disabled={importingJson}
                      style={{ display: 'none' }}
                      onChange={async (e) => {
                        const file = e.target.files?.[0];
                        if (!file) return;
                        setErr(null);
                        setMsg(null);
                        setImportingJson(true);
                        try {
                          const parsed = JSON.parse(await file.text());
                          const res = await apiRequest(`/api/trees/${activeTree.id}/import/json-merge`, {
                            method: 'POST',
                            body: { exportData: parsed },
                          });
                          if (res.success) {
                            setMsg(res.message);
                            await refreshTreeData();
                          } else {
                            setErr(res.message || 'JSON merge failed.');
                          }
                        } catch {
                          setErr('Invalid JSON file selected.');
                        } finally {
                          setImportingJson(false);
                          e.target.value = '';
                        }
                      }}
                    />
                  </label>
                </div>
              </div>

              {isOwner && backups.length > 0 && (
                <div style={{ marginBottom: 14 }}>
                  <strong style={{ display: 'block', marginBottom: 6 }}>Saved Backup Snapshots (One-Click Restore):</strong>
                  {backups.map((b) => (
                    <div key={b.id} style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', padding: '6px 0', borderBottom: '1px solid var(--surface-alt)', gap: 8, flexWrap: 'wrap' }}>
                      <span>
                        <strong>{b.label}</strong> <span className="help-text">({new Date(b.createdAt).toLocaleString()})</span>
                      </span>
                      <button
                        type="button"
                        className="btn btn-sm"
                        onClick={async () => {
                          if (!window.confirm(`Restore "${b.label}"? An automatic safety backup of your current tree will be saved first.`)) return;
                          const res = await apiRequest(`/api/trees/${activeTree.id}/backups/${b.id}/restore`, {
                            method: 'POST',
                            body: { confirm: 'RESTORE_BACKUP' },
                          });
                          if (res.success) {
                            setMsg(res.message);
                            await refreshTreeData();
                            await loadSettingsData();
                          } else {
                            setErr(res.message);
                          }
                        }}
                      >
                        Restore Snapshot
                      </button>
                    </div>
                  ))}
                </div>
              )}

              {/* GEDCOM 5.5.1 Import */}
              <div className="field-group">
                <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 8, flexWrap: 'wrap', marginBottom: 4 }}>
                  <label htmlFor="ged-in" style={{ marginBottom: 0 }}>Import GEDCOM 5.5.1 (Upload .ged file or paste text)</label>
                  <label className="btn btn-sm" style={{ cursor: 'pointer' }}>
                    Choose .ged File
                    <input
                      type="file"
                      accept=".ged,.gedcom,.txt,text/plain"
                      style={{ display: 'none' }}
                      onChange={async (e) => {
                        const file = e.target.files?.[0];
                        if (!file) return;
                        setGedcomText(await file.text());
                        setGedcomPreview(null);
                        e.target.value = '';
                      }}
                    />
                  </label>
                </div>
                <textarea id="ged-in" className="textarea" value={gedcomText} onChange={(e) => setGedcomText(e.target.value)} placeholder="Upload a .ged file above or paste GEDCOM 5.5.1 text here…" />
                <div style={{ display: 'flex', gap: 8, marginTop: 6 }}>
                  <button
                    type="button"
                    className="btn btn-sm"
                    onClick={async () => {
                      setErr(null);
                      const res = await apiRequest<{
                        preview: Array<{ displayName: string; birthDate?: string; duplicateWarning: boolean; matchedName?: string }>;
                      }>(`/api/trees/${activeTree.id}/import/gedcom-preview`, {
                        method: 'POST',
                        body: { gedcomText, commit: false },
                      });
                      if (res.success && res.data) {
                        setGedcomPreview(res.data.preview);
                        setMsg(res.message);
                      } else {
                        setErr(res.message);
                      }
                    }}
                  >
                    Preview GEDCOM Import
                  </button>
                  {gedcomPreview && gedcomPreview.length > 0 && (
                    <button
                      type="button"
                      className="btn btn-sm btn-primary"
                      onClick={async () => {
                        const res = await apiRequest(`/api/trees/${activeTree.id}/import/gedcom-preview`, {
                          method: 'POST',
                          body: { gedcomText, commit: true },
                        });
                        if (res.success) {
                          setMsg(res.message);
                          setGedcomPreview(null);
                          setGedcomText('');
                          await refreshTreeData();
                        } else {
                          setErr(res.message || 'GEDCOM import failed.');
                        }
                      }}
                    >
                      Confirm &amp; Import Non-Duplicates
                    </button>
                  )}
                </div>
                {gedcomPreview && (
                  <div className="banner" style={{ marginTop: 8 }}>
                    {gedcomPreview.map((p, i) => (
                      <div key={i}>
                        {p.displayName} {p.birthDate ? `(${p.birthDate})` : ''}{' '}
                        {p.duplicateWarning && (
                          <span className="badge badge-accent">
                            Potential duplicate{p.matchedName ? ` of ${p.matchedName}` : ''} — will skip
                          </span>
                        )}
                      </div>
                    ))}
                  </div>
                )}
              </div>

              {/* CSV People Import */}
              <div className="field-group" style={{ marginTop: 14, paddingTop: 12, borderTop: '1px solid var(--border)' }}>
                <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 8, flexWrap: 'wrap', marginBottom: 4 }}>
                  <label htmlFor="csv-in" style={{ marginBottom: 0 }}>Import People from CSV Spreadsheet (Upload .csv or paste)</label>
                  <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap' }}>
                    <button
                      type="button"
                      className="btn btn-sm"
                      onClick={() => {
                        const templateCsv = [
                          'Display Name,Given Name,Middle Name,Other Names,Surname,Gender,Life Status,Birth Date,Birth Place,Death Date,Death Place,NRC Number,Notes',
                          'Kapula Senior,Kapula,,,Kapula,Male,deceased,1935,"Moxico, Angola",1998,"Solwezi, North-Western Province, Zambia",,"Founding elder"',
                          'Chanda Kapula,Chanda,Grace,,Kapula,Female,living,1992-04-15,"Lusaka, Lusaka Province, Zambia",,,234567/10/1,"Living family member example"',
                        ].join('\n');
                        downloadBlob(templateCsv, 'kinweave-family-members-import-template-v1.0.csv', 'text/csv');
                        setMsg('CSV import template downloaded. Fill it in Excel/Sheets and upload it here.');
                      }}
                    >
                      Download CSV Template (.csv)
                    </button>
                    <label className="btn btn-sm" style={{ cursor: 'pointer' }}>
                      Choose .csv File
                      <input
                        type="file"
                        accept=".csv,text/csv"
                        style={{ display: 'none' }}
                        onChange={async (e) => {
                          const file = e.target.files?.[0];
                          if (!file) return;
                          setCsvText(await file.text());
                          setCsvPreview(null);
                          e.target.value = '';
                        }}
                      />
                    </label>
                  </div>
                </div>
                <textarea
                  id="csv-in"
                  className="textarea"
                  value={csvText}
                  onChange={(e) => setCsvText(e.target.value)}
                  placeholder="Display Name,Gender,Life Status,Birth Date,Birth Place,Notes&#10;Chanda Kapula,Female,living,1992-04-15,Lusaka,Zambia"
                />
                <div style={{ display: 'flex', gap: 8, marginTop: 6 }}>
                  <button
                    type="button"
                    className="btn btn-sm"
                    onClick={async () => {
                      setErr(null);
                      const res = await apiRequest<{
                        preview: Array<{ displayName: string; birthDate?: string; birthPlace?: string; duplicateWarning: boolean; matchedName?: string }>;
                      }>(`/api/trees/${activeTree.id}/import/csv`, {
                        method: 'POST',
                        body: { csvText, commit: false },
                      });
                      if (res.success && res.data) {
                        setCsvPreview(res.data.preview);
                        setMsg(res.message);
                      } else {
                        setErr(res.message);
                      }
                    }}
                  >
                    Preview CSV Import
                  </button>
                  {csvPreview && csvPreview.length > 0 && (
                    <button
                      type="button"
                      className="btn btn-sm btn-primary"
                      onClick={async () => {
                        const res = await apiRequest(`/api/trees/${activeTree.id}/import/csv`, {
                          method: 'POST',
                          body: { csvText, commit: true },
                        });
                        if (res.success) {
                          setMsg(res.message);
                          setCsvPreview(null);
                          setCsvText('');
                          await refreshTreeData();
                        } else {
                          setErr(res.message || 'CSV import failed.');
                        }
                      }}
                    >
                      Confirm &amp; Import CSV Non-Duplicates
                    </button>
                  )}
                </div>
                {csvPreview && (
                  <div className="banner" style={{ marginTop: 8 }}>
                    {csvPreview.map((p, i) => (
                      <div key={i}>
                        {p.displayName} {p.birthDate ? `(${p.birthDate})` : ''} {p.birthPlace ? `· ${p.birthPlace}` : ''}{' '}
                        {p.duplicateWarning && (
                          <span className="badge badge-accent">
                            Potential duplicate{p.matchedName ? ` of ${p.matchedName}` : ''} — will skip
                          </span>
                        )}
                      </div>
                    ))}
                  </div>
                )}
              </div>
            </section>
          )}

          <section className="card" style={{ marginTop: 14, borderColor: 'var(--danger)' }}>
            <h2 style={{ marginTop: 0, fontSize: '1.15rem', color: 'var(--danger)' }}>Admin Data Controls &amp; Deletion</h2>
            <p className="help-text">
              Export your family data first. Clearing all tree data automatically saves a safety backup snapshot first.
            </p>
            <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
              {isOwner && (
                <button
                  type="button"
                  className="btn btn-danger btn-sm"
                  onClick={async () => {
                    const typed = window.prompt(
                      `Type CLEAR to clear ALL people, relationships, stories, photos, and sources from "${activeTree.name}" (an automatic safety backup will be saved first):`
                    );
                    if (typed !== 'CLEAR') return;
                    const res = await apiRequest(`/api/trees/${activeTree.id}/clear-data`, {
                      method: 'POST',
                      body: { confirm: 'CLEAR_TREE_DATA' },
                    });
                    if (res.success) {
                      setMsg(res.message);
                      await refreshTreeData();
                      await loadSettingsData();
                    } else {
                      setErr(res.message);
                    }
                  }}
                >
                  Clear All Tree Data
                </button>
              )}
              {isOwner && (
                <button
                  type="button"
                  className="btn btn-danger btn-sm"
                  onClick={async () => {
                    if (!window.confirm(`Delete "${activeTree.name}"? Export your data first if you wish to keep a copy.`)) return;
                    const res = await apiRequest(`/api/trees/${activeTree.id}`, {
                      method: 'DELETE',
                      body: { confirm: 'DELETE_TREE' },
                    });
                    setMsg(res.message);
                    await refreshTrees();
                  }}
                >
                  Delete This Tree
                </button>
              )}
              <button
                type="button"
                className="btn btn-danger btn-sm"
                onClick={async () => {
                  if (!window.confirm('Delete your account? You must transfer or delete owned trees first.')) return;
                  const res = await apiRequest('/api/auth/account', {
                    method: 'DELETE',
                    body: { confirm: 'DELETE_MY_ACCOUNT' },
                  });
                  if (res.success) await logout();
                  else setErr(res.message);
                }}
              >
                Delete My Account
              </button>
            </div>
          </section>
        </>
      )}

      {!activeTree && (
        <section className="card" style={{ marginTop: 14 }}>
          <h2 style={{ marginTop: 0, fontSize: '1.15rem' }}>Import a Family Tree from KinWeave JSON (.json)</h2>
          <p className="help-text" style={{ marginTop: 0 }}>
            Have a previously exported KinWeave JSON file? Upload it below to restore your entire family tree into this account.
          </p>
          <label className="btn btn-primary btn-sm" style={{ cursor: importingJson ? 'wait' : 'pointer' }}>
            {importingJson ? 'Importing…' : 'Import KinWeave JSON File'}
            <input
              type="file"
              accept="application/json,.json"
              disabled={importingJson}
              style={{ display: 'none' }}
              onChange={async (e) => {
                const file = e.target.files?.[0];
                if (!file) return;
                setErr(null);
                setMsg(null);
                setImportingJson(true);
                try {
                  const parsed = JSON.parse(await file.text());
                  const res = await apiRequest<{ treeId: string }>('/api/trees/import/json', {
                    method: 'POST',
                    body: { exportData: parsed },
                  });
                  if (res.success && res.data?.treeId) {
                    setMsg(res.message);
                    await refreshTrees();
                    selectTree(res.data.treeId);
                    await refreshTreeData(res.data.treeId);
                  } else {
                    setErr(res.message || 'JSON import failed.');
                  }
                } catch {
                  setErr('Invalid JSON file selected.');
                } finally {
                  setImportingJson(false);
                  e.target.value = '';
                }
              }}
            />
          </label>
        </section>
      )}
    </div>
  );
}
