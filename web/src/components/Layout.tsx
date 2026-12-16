import React, { useEffect, useState } from 'react';
import { en } from '@shared/i18n/en';
import { useAuth } from '../context/AuthContext.tsx';
import { useTree } from '../context/TreeContext.tsx';
import { FamilyAssistantWidget } from './FamilyAssistantWidget.tsx';

export type NavTab = 'tree' | 'people' | 'stories' | 'discover' | 'activity' | 'settings' | 'users';

interface BeforeInstallPromptEvent extends Event {
  prompt: () => Promise<void>;
  userChoice: Promise<{ outcome: 'accepted' | 'dismissed' }>;
}

export function Layout({
  activeTab,
  onTabChange,
  onOpenNewTree,
  children,
}: {
  activeTab: NavTab;
  onTabChange: (tab: NavTab) => void;
  onOpenNewTree: () => void;
  children: React.ReactNode;
}) {
  const { user, logout } = useAuth();
  const {
    trees,
    activeTree,
    selectTree,
    isOnline,
    syncState,
    pendingOps,
    conflicts,
    contributions,
    availableUpdate,
    applyAppUpdate,
    syncNow,
    lastUndo,
    runUndo,
  } = useTree();

  // Collapsible sidebar (desktop) & slide-over drawer (mobile) & Full-Screen Tree Focus Mode
  const [sidebarCollapsed, setSidebarCollapsed] = useState<boolean>(
    () => localStorage.getItem('kw_sidebar_collapsed') === 'true'
  );
  const [mobileDrawerOpen, setMobileDrawerOpen] = useState<boolean>(false);
  const [focusMode, setFocusMode] = useState<boolean>(false);

  const toggleSidebar = () => {
    if (typeof window !== 'undefined' && window.innerWidth <= 860) {
      setMobileDrawerOpen((prev) => !prev);
      return;
    }
    setSidebarCollapsed((prev) => {
      const next = !prev;
      localStorage.setItem('kw_sidebar_collapsed', next ? 'true' : 'false');
      return next;
    });
  };

  const handleNavClick = (tab: NavTab) => {
    onTabChange(tab);
    setMobileDrawerOpen(false);
  };

  // Categorized collapsible sidebar groups
  const [openGroups, setOpenGroups] = useState<Record<string, boolean>>({
    explore: true,
    preserve: true,
    collaborate: true,
    manage: true,
  });

  const [installPrompt, setInstallPrompt] = useState<BeforeInstallPromptEvent | null>(null);

  useEffect(() => {
    const handler = (e: Event) => {
      e.preventDefault();
      setInstallPrompt(e as BeforeInstallPromptEvent);
    };
    window.addEventListener('beforeinstallprompt', handler);
    return () => window.removeEventListener('beforeinstallprompt', handler);
  }, []);

  const toggleGroup = (key: string) => setOpenGroups((g) => ({ ...g, [key]: !g[key] }));

  const pendingSuggestions = contributions.filter((c) => c.status === 'pending').length;

  const syncClass =
    syncState === 'conflict' ? 'danger' : syncState === 'synchronized' && isOnline ? 'ok' : 'warn';

  return (
    <div className={`app-shell ${sidebarCollapsed ? 'sidebar-collapsed' : ''} ${focusMode ? 'focus-mode' : ''}`}>
      {focusMode && (
        <div className="focus-exit-bar" role="region" aria-label="Full view controls">
          <button
            type="button"
            className="btn btn-primary btn-sm"
            onClick={() => setFocusMode(false)}
          >
            ✕ Show Menu &amp; Top Bar
          </button>
        </div>
      )}
      {mobileDrawerOpen && (
        <div
          className="mobile-drawer-backdrop"
          aria-hidden="true"
          onClick={() => setMobileDrawerOpen(false)}
        />
      )}
      <aside className={`sidebar ${mobileDrawerOpen ? 'mobile-open' : ''}`} aria-label="Primary navigation">
        <div className="brand-header" style={{ justifyContent: 'space-between' }}>
          <div style={{ display: 'flex', alignItems: 'center', gap: 10, minWidth: 0 }}>
            <div className="brand-mark" aria-hidden="true">KW</div>
            <div>
              <div className="brand-title">{en.appName}</div>
              <div className="brand-sub">{user?.displayName}</div>
            </div>
          </div>
          <button
            type="button"
            className="btn btn-sm"
            title="Collapse sidebar to widen the workspace"
            aria-label="Collapse sidebar"
            onClick={toggleSidebar}
            style={{ padding: '4px 8px' }}
          >
            «
          </button>
        </div>

        <div className="field-group" style={{ marginBottom: 4 }}>
          <label htmlFor="tree-switcher">Active Family Tree</label>
          <select
            id="tree-switcher"
            className="select"
            value={activeTree?.id || ''}
            onChange={(e) => selectTree(e.target.value)}
            aria-label="Select active family tree"
          >
            {trees.length === 0 && <option value="">No trees yet</option>}
            {trees.map((t) => (
              <option key={t.id} value={t.id}>
                {t.name} ({t.role})
              </option>
            ))}
          </select>
          <button
            type="button"
            className="btn btn-sm"
            onClick={() => {
              setMobileDrawerOpen(false);
              onOpenNewTree();
            }}
            style={{ marginTop: 4 }}
          >
            + New Family Tree
          </button>
        </div>

        {/* Group 1: Explore */}
        <div className="nav-group">
          <button
            type="button"
            className="nav-group-toggle"
            aria-expanded={openGroups.explore}
            onClick={() => toggleGroup('explore')}
          >
            <span>{en.nav.groupExplore}</span>
            <span aria-hidden="true">{openGroups.explore ? '▾' : '▸'}</span>
          </button>
          {openGroups.explore && (
            <div>
              <button
                type="button"
                className={`nav-item ${activeTab === 'tree' ? 'active' : ''}`}
                onClick={() => handleNavClick('tree')}
              >
                <span>{en.nav.tree}</span>
              </button>
              <button
                type="button"
                className={`nav-item ${activeTab === 'people' ? 'active' : ''}`}
                onClick={() => handleNavClick('people')}
              >
                <span>{en.nav.people}</span>
              </button>
            </div>
          )}
        </div>

        {/* Group 2: Preserve */}
        <div className="nav-group">
          <button
            type="button"
            className="nav-group-toggle"
            aria-expanded={openGroups.preserve}
            onClick={() => toggleGroup('preserve')}
          >
            <span>{en.nav.groupPreserve}</span>
            <span aria-hidden="true">{openGroups.preserve ? '▾' : '▸'}</span>
          </button>
          {openGroups.preserve && (
            <div>
              <button
                type="button"
                className={`nav-item ${activeTab === 'stories' ? 'active' : ''}`}
                onClick={() => handleNavClick('stories')}
              >
                <span>{en.nav.stories}</span>
              </button>
              <button
                type="button"
                className={`nav-item ${activeTab === 'discover' ? 'active' : ''}`}
                onClick={() => handleNavClick('discover')}
              >
                <span>{en.nav.discover}</span>
              </button>
            </div>
          )}
        </div>

        {/* Group 3: Collaborate */}
        <div className="nav-group">
          <button
            type="button"
            className="nav-group-toggle"
            aria-expanded={openGroups.collaborate}
            onClick={() => toggleGroup('collaborate')}
          >
            <span>{en.nav.groupCollaborate}</span>
            <span aria-hidden="true">{openGroups.collaborate ? '▾' : '▸'}</span>
          </button>
          {openGroups.collaborate && (
            <div>
              <button
                type="button"
                className={`nav-item ${activeTab === 'activity' ? 'active' : ''}`}
                onClick={() => handleNavClick('activity')}
              >
                <span>{en.nav.activity}</span>
                {(pendingSuggestions > 0 || conflicts.length > 0) && (
                  <span className="badge badge-accent">{pendingSuggestions + conflicts.length}</span>
                )}
              </button>
            </div>
          )}
        </div>

        {/* Group 4: Administration */}
        <div className="nav-group" style={{ borderBottom: 'none' }}>
          <button
            type="button"
            className="nav-group-toggle"
            aria-expanded={openGroups.manage}
            onClick={() => toggleGroup('manage')}
          >
            <span>{en.nav.groupManage}</span>
            <span aria-hidden="true">{openGroups.manage ? '▾' : '▸'}</span>
          </button>
          {openGroups.manage && (
            <div>
              {user?.isSystemAdmin && (
                <button
                  type="button"
                  className={`nav-item ${activeTab === 'users' ? 'active' : ''}`}
                  onClick={() => handleNavClick('users')}
                >
                  <span>User Management</span>
                  <span className="badge badge-primary">Admin</span>
                </button>
              )}
              <button
                type="button"
                className={`nav-item ${activeTab === 'settings' ? 'active' : ''}`}
                onClick={() => handleNavClick('settings')}
              >
                <span>{en.nav.settings}</span>
              </button>
            </div>
          )}
        </div>

        <div style={{ marginTop: 'auto', display: 'flex', flexDirection: 'column', gap: 6 }}>
          {installPrompt && (
            <button
              type="button"
              className="btn btn-primary btn-sm"
              onClick={async () => {
                await installPrompt.prompt();
                setInstallPrompt(null);
              }}
            >
              Install App (PWA)
            </button>
          )}
          <button type="button" className="btn btn-sm" onClick={() => void logout()}>
            Sign out
          </button>
        </div>
      </aside>

      <div className="main-area">
        <header className="topbar">
          <div className="topbar-left" style={{ display: 'flex', alignItems: 'center', gap: 10, flexWrap: 'wrap' }}>
            <button
              type="button"
              className="btn btn-sm"
              aria-expanded={!sidebarCollapsed}
              title={sidebarCollapsed ? 'Show navigation sidebar' : 'Hide navigation sidebar for more tree space'}
              onClick={toggleSidebar}
            >
              {sidebarCollapsed ? '☰' : '«'} <span className="hide-on-mobile">{sidebarCollapsed ? 'Menu' : 'Hide Menu'}</span>
            </button>
            <strong className="topbar-tree-title" style={{ fontSize: '1.05rem' }}>
              {activeTree ? activeTree.name : 'Welcome to KinWeave'}
            </strong>
            {activeTree?.role && <span className="badge badge-primary hide-on-mobile">Role: {activeTree.role}</span>}
            {activeTree && <span className="badge hide-on-mobile">Private Tree</span>}
          </div>

          <div className="topbar-right" style={{ display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap' }}>
            {activeTab === 'tree' && (
              <button
                type="button"
                className="btn btn-sm"
                title="Hide sidebar and top bar for maximum full-screen tree viewing"
                onClick={() => setFocusMode(true)}
              >
                ⛶ <span className="hide-on-mobile">Full Tree View</span>
              </button>
            )}
            {lastUndo && (
              <button type="button" className="btn btn-sm btn-accent" onClick={() => void runUndo()}>
                Undo: {lastUndo.label}
              </button>
            )}
            <span className={`status-pill ${syncClass}`} role="status" aria-live="polite">
              {!isOnline ? en.sync.offline : en.sync[syncState]}
              {pendingOps.length > 0 ? ` (${pendingOps.length})` : ''}
            </span>
            {(pendingOps.length > 0 || conflicts.length > 0) && (
              <button
                type="button"
                className="btn btn-sm"
                onClick={() => (conflicts.length > 0 ? onTabChange('activity') : void syncNow())}
              >
                {conflicts.length > 0 ? `Resolve ${conflicts.length} Conflict(s)` : 'Sync Now'}
              </button>
            )}
          </div>
        </header>

        <main className="content-body" id="main-content">
          {availableUpdate && (
            <div
              className="banner banner-success"
              role="status"
              style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 10, flexWrap: 'wrap' }}
            >
              <span>
                <strong>App Update Ready (v{availableUpdate.version}):</strong> {availableUpdate.notes} — no need to reinstall.
              </span>
              <button type="button" className="btn btn-primary btn-sm" onClick={() => void applyAppUpdate()}>
                Update Now
              </button>
            </div>
          )}
          {children}
        </main>
      </div>

      {/* Mobile bottom navigation */}
      <nav className="mobile-nav" aria-label="Mobile navigation">
        {([
          { id: 'tree', icon: '🌳', label: 'Tree' },
          { id: 'people', icon: '👥', label: 'People' },
          { id: 'stories', icon: '📖', label: 'Stories' },
          { id: 'discover', icon: '🧭', label: 'Discover' },
          { id: 'activity', icon: '🔄', label: 'Sync' },
          ...(user?.isSystemAdmin ? [{ id: 'users', icon: '🛡️', label: 'Admin' }] : []),
          { id: 'settings', icon: '⚙️', label: 'Settings' },
        ] as Array<{ id: NavTab; icon: string; label: string }>).map((item) => (
          <button
            key={item.id}
            type="button"
            className={activeTab === item.id ? 'active' : ''}
            onClick={() => handleNavClick(item.id)}
          >
            <span className="mobile-nav-icon" aria-hidden="true">{item.icon}</span>
            <span>{item.label}</span>
          </button>
        ))}
      </nav>

      {/* Offline-capable Family History AI Assistant */}
      <FamilyAssistantWidget />
    </div>
  );
}
