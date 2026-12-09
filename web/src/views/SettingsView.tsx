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
  } = useTree();
  const [updateNotes, setUpdateNotes] = useState('');
  const [serverUrlInput, setServerUrlInput] = useState(() => getServerUrl() || window.location.origin);
  const [downloadingOffline, setDownloadingOffline] = useState(false);
  const currentPlatform = detectPlatform();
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

  const [members, setMembers] = useState<TreeMembership[]>([]);
  const [invitations, setInvitations] = useState<TreeInvitation[]>([]);
  const [sessions, setSessions] = useState<SessionInfo[]>([]);
  const [backups, setBackups] = useState<Array<{ id: string; label: string; createdAt: string }>>([]);
  const [familyContacts, setFamilyContacts] = useState<UserContactProfile[]>([]);

  // My Contact Details & Address form
  const [contactPhone, setContactPhone] = useState('');
  const [contactSecondaryPhone, setContactSecondaryPhone] = useState('');
  const [contactEmail, setContactEmail] = useState('');
  const [contactStreet, setContactStreet] = useState('');
  const [contactPlace, setContactPlace] = useState('');
  const [contactPostal, setContactPostal] = useState('');
  const [contactVisibility, setContactVisibility] = useState<ContactVisibility>('private');
  const [contactSharedIds, setContactSharedIds] = useState<string[]>([]);
  const [savingContact, setSavingContact] = useState(false);

  // Notification Preferences (NOTIF-01)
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

  // Tree rename / edit form
  const [treeName, setTreeName] = useState(activeTree?.name || '');
  const [treeDesc, setTreeDesc] = useState(activeTree?.description || '');
  const [treeLocale, setTreeLocale] = useState(activeTree?.locale || 'en');

  // Invite form
  const [inviteEmail, setInviteEmail] = useState('');
  const [inviteRole, setInviteRole] = useState<TreeRole>('contributor');

  // Custom field form
  const [cfLabel, setCfLabel] = useState('');
  const [cfHelp, setCfHelp] = useState('');
  const [cfScope, setCfScope] = useState<CustomFieldScope>('person');
  const [cfType, setCfType] = useState<CustomFieldType>('short_text');
  const [cfOptions, setCfOptions] = useState('');

  // GEDCOM import preview
  const [gedcomText, setGedcomText] = useState('');
  const [gedcomPreview, setGedcomPreview] = useState<Array<{ displayName: string; birthDate?: string; duplicateWarning: boolean }> | null>(null);

  const [msg, setMsg] = useState<string | null>(null);
  const [err, setErr] = useState<string | null>(null);

  const isOwner = activeTree?.role === 'owner';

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

    if (isOwner) {
      const [invRes, bkpRes] = await Promise.all([
        apiRequest<{ invitations: TreeInvitation[] }>(`/api/trees/${activeTree.id}/invitations`),
        apiRequest<{ backups: Array<{ id: string; label: string; createdAt: string }> }>(`/api/trees/${activeTree.id}/backups`),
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
  }, [activeTree?.id, activeTree?.name, activeTree?.description, activeTree?.locale, isOwner]);

  const downloadBlob = (content: string, filename: string, mime: string) => {
    const blob = new Blob([content], { type: mime });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = filename;
    a.click();
    URL.revokeObjectURL(url);
  };

  return (
    <div>
      {msg && <div className="banner banner-success" role="status">{msg}</div>}
      {err && <div className="banner banner-error" role="alert">{err}</div>}

      {/* Connected Platforms & Cross-Device Sync (Web Â· Windows Â· Android) */}
      <section className="card" style={{ marginBottom: 14 }}>
        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: 10 }}>
          <div>
            <h1 style={{ margin: 0, fontSize: '1.2rem' }}>Connected Platforms &amp; Cross-Device Sync</h1>
            <p className="help-text" style={{ margin: '4px 0 0 0' }}>
              All three clients (<strong>Web / PWA</strong>, <strong>Windows Desktop</strong>, and <strong>Android</strong>) connect to the same KinWeave account and synchronize changes automatically in real time â€” with full offline access anytime.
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
            <label htmlFor="sync-server-url">Shared Sync Server URL (use the same URL on Web, Windows &amp; Android)</label>
            <div style={{ display: 'flex', gap: 6 }}>
              <input
                id="sync-server-url"
                className="input"
                value={serverUrlInput}
                onChange={(e) => setServerUrlInput(e.target.value)}
                placeholder="https://your-family-server.example or http://192.168.x.x:3000"
              />
              <button
                type="button"
                className="btn btn-sm"
                onClick={() => {
                  const normalized = serverUrlInput.trim();
                  setServerUrl(normalized === window.location.origin ? '' : normalized);
                  setMsg(`Sync server linked to ${normalized || window.location.origin}. Reload if switching servers.`);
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
                    setMsg(`Full family tree records and ${res.cachedMediaCount} photo(s) cached for anytime offline access.`);
                  } finally {
                    setDownloadingOffline(false);
                  }
                }}
              >
                {downloadingOffline ? 'Caching for Offlineâ€¦' : 'Download Full Tree & Photos Offline'}
              </button>
              <button
                type="button"
                className="btn btn-sm"
                onClick={async () => {
                  const found = await checkForAppUpdate();
                  if (found) {
                    setMsg('A newer app update is ready! Click "Update Now" in the banner above to apply without reinstalling.');
                  } else {
                    setMsg('You are already running the latest version across Web, Windows & Android.');
                  }
                }}
              >
                Check for App Updates
              </button>
              <button
                type="button"
                className="btn btn-sm"
                onClick={() => void applyAppUpdate()}
              >
                Refresh App Bundle Now
              </button>
            </div>
            {isOwner && (
              <div style={{ display: 'flex', gap: 6, marginTop: 4 }}>
                <input
                  className="input"
                  value={updateNotes}
                  onChange={(e) => setUpdateNotes(e.target.value)}
                  placeholder="Optional update message for all connected devicesâ€¦"
                />
                <button
                  type="button"
                  className="btn btn-sm btn-accent"
                  onClick={async () => {
                    const res = await apiRequest('/api/app-update/notify', {
                      method: 'POST',
                      body: { notes: updateNotes || 'New KinWeave update available â€” click Update Now.' },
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

      {/* My Contact Details & Address (Granular Privacy Controls) */}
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

          <PlaceSelect
            id="mc-place"
            label="Country / Province / City"
            value={contactPlace}
            onChange={setContactPlace}
          />

          <div className="field-group">
            <label htmlFor="mc-vis">Who can see my contact details &amp; address?</label>
            <select
              id="mc-vis"
              className="select"
              value={contactVisibility}
              onChange={(e) => setContactVisibility(e.target.value as ContactVisibility)}
            >
              <option value="private">Private â€” Only me</option>
              <option value="specific_members">Specific family members only (choose below)</option>
              <option value="tree_members">All active members of my family trees</option>
              <option value="public">Public â€” Anyone with my public contact link</option>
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
              <strong>Public Visibility Warning:</strong> Your contact details and address will be accessible to anyone who visits your public contact card URL:{' '}
              <code>{window.location.origin}/api/auth/public-contact/{user.id}</code>
            </div>
          )}

          <button type="submit" className="btn btn-primary btn-sm" disabled={savingContact}>
            {savingContact ? 'Savingâ€¦' : 'Save Contact Details & Privacy'}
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

      {/* My Contact Details & Address (Granular Privacy Controls) */}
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

          <PlaceSelect
            id="mc-place"
            label="Country / Province / City"
            value={contactPlace}
            onChange={setContactPlace}
          />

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
              <strong>Public Visibility Warning:</strong> Your contact details and address will be accessible to anyone who visits your public contact card URL:{' '}
              <code>{window.location.origin}/api/auth/public-contact/{user.id}</code>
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
        {/* Accessibility & Bandwidth */}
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

        {/* Notification Preferences & Lock-Screen Privacy (NOTIF-01) */}
        <section className="card">
          <h2 style={{ marginTop: 0, fontSize: '1.2rem' }}>Notifications &amp; Lock-Screen Privacy</h2>
          <label style={{ display: 'flex', alignItems: 'center', gap: 8, marginBottom: 8 }}>
            <input
              type="checkbox"
              checked={notifPrefs.invitations}
              onChange={(e) => void updateNotifPref({ invitations: e.target.checked })}
            />
            Family tree invitations
          </label>
          <label style={{ display: 'flex', alignItems: 'center', gap: 8, marginBottom: 8 }}>
            <input
              type="checkbox"
              checked={notifPrefs.approvals}
              onChange={(e) => void updateNotifPref({ approvals: e.target.checked })}
            />
            Suggestion reviews &amp; approvals
          </label>
          <label style={{ display: 'flex', alignItems: 'center', gap: 8, marginBottom: 8 }}>
            <input
              type="checkbox"
              checked={notifPrefs.mentions}
              onChange={(e) => void updateNotifPref({ mentions: e.target.checked })}
            />
            Story &amp; photo mentions
          </label>
          <label style={{ display: 'flex', alignItems: 'center', gap: 8, marginBottom: 8 }}>
            <input
              type="checkbox"
              checked={notifPrefs.questReminders}
              onChange={(e) => void updateNotifPref({ questReminders: e.target.checked })}
            />
            Gentle optional quest reminders
          </label>
          <label style={{ display: 'flex', alignItems: 'center', gap: 8, fontWeight: 600 }}>
            <input
              type="checkbox"
              checked={notifPrefs.hideSensitiveOnLockScreen}
              onChange={(e) => void updateNotifPref({ hideSensitiveOnLockScreen: e.target.checked })}
            />
            Hide names &amp; sensitive family details on lock screens (recommended)
          </label>
        </section>

        {/* Active Sessions */}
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
          {/* Rename / Update / Edit Family Tree */}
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
                {/* My Contact Details & Address (Granular Privacy Controls) */}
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

          <PlaceSelect
            id="mc-place"
            label="Country / Province / City"
            value={contactPlace}
            onChange={setContactPlace}
          />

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
              <strong>Public Visibility Warning:</strong> Your contact details and address will be accessible to anyone who visits your public contact card URL:{' '}
              <code>{window.location.origin}/api/auth/public-contact/{user.id}</code>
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
                  <div className="field-group">
                    <label htmlFor="set-tree-name">Family tree name *</label>
                    <input
                      id="set-tree-name"
                      className="input"
                      required
                      value={treeName}
                      onChange={(e) => setTreeName(e.target.value)}
                    />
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
                  <textarea
                    id="set-tree-desc"
                    className="textarea"
                    value={treeDesc}
                    onChange={(e) => setTreeDesc(e.target.value)}
                    placeholder="Notes about this family tree"
                  />
                </div>
                <button type="submit" className="btn btn-primary btn-sm">Save Tree Changes</button>
              </form>
            </section>
          )}

          {/* Invitations & Roles */}
          <section className="card" style={{ marginTop: 14 }}>
            <h2 style={{ marginTop: 0, fontSize: '1.2rem' }}>Family Access, Roles &amp; Expiring Invitations</h2>
            <div className="table-wrap" style={{ marginBottom: 12 }}>
              <table>
                <thead>
                  <tr>
                    <th>Member</th>
                    <th>Email</th>
                    <th>Role</th>
                    {isOwner && <th>Actions</th>}
                  </tr>
                </thead>
                <tbody>
                  {members.map((m) => (
                    <tr key={m.id}>
                      <td><strong>{m.displayName}</strong></td>
                      <td>{m.email}</td>
                      <td><span className="badge badge-primary">{m.role}</span></td>
                      {isOwner && (
                        <td>
                          {m.role !== 'owner' && (
                            <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap' }}>
                              <select
                                className="select"
                                style={{ width: 'auto', minHeight: 32 }}
                                value={m.role}
                                onChange={async (e) => {
                                  await apiRequest(`/api/trees/${activeTree.id}/members/${m.userId}`, {
                                    method: 'PATCH',
                                    body: { role: e.target.value },
                                  });
                                  await loadSettingsData();
                                }}
                              >
                                <option value="editor">Editor</option>
                                <option value="contributor">Contributor</option>
                                <option value="viewer">Viewer</option>
                                <option value="youth">Child / Youth</option>
                              </select>
                              <button
                                type="button"
                                className="btn btn-sm"
                                onClick={async () => {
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
                              <button
                                type="button"
                                className="btn btn-sm btn-danger"
                                onClick={async () => {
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

            {isOwner && (
              <form
                onSubmit={async (e) => {
                  e.preventDefault();
                  const res = await apiRequest<{ invitation: TreeInvitation }>(`/api/trees/${activeTree.id}/invitations`, {
                    method: 'POST',
                    body: { email: inviteEmail || null, role: inviteRole, expiresInHours: 72 },
                  });
                  if (res.success && res.data) {
                    const link = `${window.location.origin}/?invite=${res.data.invitation.token}`;
                    setMsg(`Expiring invite link created: ${link}`);
                    setInviteEmail('');
                    await loadSettingsData();
                  }
                }}
              >
                <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap', alignItems: 'flex-end' }}>
                  <div className="field-group" style={{ marginBottom: 0, flex: '1 1 200px' }}>
                    <label htmlFor="inv-email">Email (optional â€” leave blank for shareable link)</label>
                    <input id="inv-email" className="input" type="email" value={inviteEmail} onChange={(e) => setInviteEmail(e.target.value)} placeholder="relative@family.example" />
                  </div>
                  <div className="field-group" style={{ marginBottom: 0 }}>
                    <label htmlFor="inv-role">Access role</label>
                    <select id="inv-role" className="select" value={inviteRole} onChange={(e) => setInviteRole(e.target.value as TreeRole)}>
                      <option value="editor">Editor</option>
                      <option value="contributor">Contributor (suggest-only)</option>
                      <option value="viewer">Viewer</option>
                      <option value="youth">Child / Youth</option>
                    </select>
                  </div>
                  <button type="submit" className="btn btn-primary">Create 72h Invite Link</button>
                </div>
              </form>
            )}

            {isOwner && invitations.length > 0 && (
              <div style={{ marginTop: 12 }}>
                <strong>Recent Invitations</strong>
                {invitations.slice(0, 5).map((inv) => (
                  <div key={inv.id} style={{ display: 'flex', justifyContent: 'space-between', padding: '6px 0', borderBottom: '1px solid var(--surface-alt)', gap: 8, flexWrap: 'wrap' }}>
                    <span className="help-text">
                      Role: <strong>{inv.role}</strong> Â· {inv.invitedEmail || 'Link invite'} Â·{' '}
                      {inv.revokedAt ? 'Revoked' : inv.acceptedAt ? 'Accepted' : `Expires ${new Date(inv.expiresAt).toLocaleDateString()}`}
                      {!inv.revokedAt && !inv.acceptedAt && (
                        <code> {window.location.origin}/?invite={inv.token}</code>
                      )}
                    </span>
                    {!inv.revokedAt && !inv.acceptedAt && (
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
                    )}
                  </div>
                ))}
              </div>
            )}
          </section>

          {/* Family-Specific Custom Fields Designer */}
          {isOwner && (
            <section className="card" style={{ marginTop: 14 }}>
              <h2 style={{ marginTop: 0, fontSize: '1.2rem' }}>Family-Specific Custom Fields</h2>
              <p className="help-text">
                Define optional details meaningful to your family (e.g., clan, village/home area, traditional name, language, occupation, or community role). Retiring a field preserves all existing values as readable and exportable.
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
                {/* My Contact Details & Address (Granular Privacy Controls) */}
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

          <PlaceSelect
            id="mc-place"
            label="Country / Province / City"
            value={contactPlace}
            onChange={setContactPlace}
          />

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
              <strong>Public Visibility Warning:</strong> Your contact details and address will be accessible to anyone who visits your public contact card URL:{' '}
              <code>{window.location.origin}/api/auth/public-contact/{user.id}</code>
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
                        <strong>{cf.label}</strong> ({cf.targetScope} Â· {cf.fieldType}){' '}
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

          {/* Export, GEDCOM & Backups */}
          {isOwner && (
            <section className="card" style={{ marginTop: 14 }}>
              <h2 style={{ marginTop: 0, fontSize: '1.2rem' }}>Data Portability, GEDCOM 5.5.1 &amp; Backups</h2>
              <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap', marginBottom: 14 }}>
                <button
                  type="button"
                  className="btn btn-primary btn-sm"
                  onClick={async () => {
                    const res = await apiRequest(`/api/trees/${activeTree.id}/export/json`);
                    if (res.success) {
                      downloadBlob(JSON.stringify(res.data, null, 2), `${activeTree.name}-export.json`, 'application/json');
                      setMsg('Full JSON export downloaded (action logged in audit history).');
                    }
                  }}
                >
                  Export Full JSON
                </button>
                <button
                  type="button"
                  className="btn btn-sm"
                  onClick={async () => {
                    const res = await apiRequest<string>(`/api/trees/${activeTree.id}/export/gedcom`);
                    if (res.success && typeof res.data === 'string') {
                      downloadBlob(res.data, `${activeTree.name}.ged`, 'text/plain');
                      setMsg('GEDCOM 5.5.1 file downloaded.');
                    }
                  }}
                >
                  Export GEDCOM 5.5.1
                </button>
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
              </div>

              {backups.length > 0 && (
                <div style={{ marginBottom: 14 }}>
                  <strong style={{ display: 'block', marginBottom: 6 }}>Saved Backup Snapshots (One-Click Restore):</strong>
                  {backups.map((b) => (
                    <div
                      key={b.id}
                      style={{
                        display: 'flex',
                        justifyContent: 'space-between',
                        alignItems: 'center',
                        padding: '6px 0',
                        borderBottom: '1px solid var(--surface-alt)',
                        gap: 8,
                        flexWrap: 'wrap',
                      }}
                    >
                      <span>
                        <strong>{b.label}</strong>{' '}
                        <span className="help-text">({new Date(b.createdAt).toLocaleString()})</span>
                      </span>
                      <button
                        type="button"
                        className="btn btn-sm"
                        onClick={async () => {
                          if (
                            !window.confirm(
                              `Restore "${b.label}"? An automatic safety backup of your current tree will be saved first.`
                            )
                          ) {
                            return;
                          }
                          setErr(null);
                          setMsg(null);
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

              <div className="field-group">
                <label htmlFor="ged-in">Import GEDCOM 5.5.1 (Preview with duplicate check first)</label>
                <textarea
                  id="ged-in"
                  className="textarea"
                  value={gedcomText}
                  onChange={(e) => setGedcomText(e.target.value)}
                  placeholder="Paste GEDCOM 5.5.1 text hereâ€¦"
                />
                <div style={{ display: 'flex', gap: 8, marginTop: 6 }}>
                  <button
                    type="button"
                    className="btn btn-sm"
                    onClick={async () => {
                      const res = await apiRequest<{ preview: Array<{ displayName: string; birthDate?: string; duplicateWarning: boolean }> }>(
                        `/api/trees/${activeTree.id}/import/gedcom-preview`,
                        { method: 'POST', body: { gedcomText, commit: false } }
                      );
                      if (res.success && res.data) {
                        setGedcomPreview(res.data.preview);
                        setMsg(res.message);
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
                        setMsg(res.message);
                        setGedcomPreview(null);
                        setGedcomText('');
                        await refreshTreeData();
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
                        {p.duplicateWarning && <span className="badge badge-accent">Potential duplicate â€” will skip</span>}
                      </div>
                    ))}
                  </div>
                )}
              </div>
            </section>
          )}

          {/* Danger Zone: Admin Clear Data & Tree / Account Deletion */}
          <section className="card" style={{ marginTop: 14, borderColor: 'var(--danger)' }}>
            <h2 style={{ marginTop: 0, fontSize: '1.15rem', color: 'var(--danger)' }}>Admin Data Controls &amp; Deletion</h2>
            <p className="help-text">
              Export your family data first. Clearing all tree data removes all people, relationships, stories, sources, events, media, and custom fields from this tree while automatically saving a safety backup snapshot first.
            </p>
            <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
              {isOwner && (
                <button
                  type="button"
                  className="btn btn-danger btn-sm"
                  onClick={async () => {
                    const typed = window.prompt(
                      `Type CLEAR to permanently clear ALL people, relationships, stories, photos, and sources from "${activeTree.name}" (an automatic safety backup will be saved first):`
                    );
                    if (typed !== 'CLEAR') return;
                    setErr(null);
                    setMsg(null);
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
    </div>
  );
}
