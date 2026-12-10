import React, { useState } from 'react';
import { AuthProvider, useAuth } from './context/AuthContext.tsx';
import { A11yProvider } from './context/A11yContext.tsx';
import { TreeProvider, useTree } from './context/TreeContext.tsx';
import { AuthScreen } from './components/AuthScreen.tsx';
import { Layout, type NavTab } from './components/Layout.tsx';
import { TreeView } from './views/TreeView.tsx';
import { PeopleView } from './views/PeopleView.tsx';
import { StoriesMediaView } from './views/StoriesMediaView.tsx';
import { DiscoverView } from './views/DiscoverView.tsx';
import { ActivityView } from './views/ActivityView.tsx';
import { SettingsView } from './views/SettingsView.tsx';
import { AdminUsersView } from './views/AdminUsersView.tsx';
import { apiRequest } from './api/client.ts';

function NewTreeModal({ onClose }: { onClose: () => void }) {
  const { refreshTrees, selectTree } = useTree();
  const [name, setName] = useState('');
  const [description, setDescription] = useState('');
  const [startingPersonName, setStartingPersonName] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    setSaving(true);
    try {
      const res = await apiRequest<{ tree: { id: string } }>('/api/trees', {
        method: 'POST',
        body: { name, description, startingPersonName },
      });
      if (res.success && res.data?.tree?.id) {
        await refreshTrees();
        selectTree(res.data.tree.id);
        onClose();
      } else {
        setError(res.message || 'Could not create tree.');
      }
    } finally {
      setSaving(false);
    }
  };

  return (
    <div className="modal-backdrop" role="dialog" aria-modal="true" aria-labelledby="new-tree-title">
      <div className="modal-panel">
        <h2 id="new-tree-title" style={{ marginTop: 0 }}>Create a Private Family Tree</h2>
        <p className="help-text">
          Trees are private by default. Only relatives you invite can view or contribute.
        </p>
        {error && <div className="banner banner-error" role="alert">{error}</div>}
        <form onSubmit={handleSubmit}>
          <div className="field-group">
            <label htmlFor="nt-name">Family tree name *</label>
            <input
              id="nt-name"
              className="input"
              required
              value={name}
              onChange={(e) => setName(e.target.value)}
              placeholder="e.g. Okafor & Mensah Family"
            />
          </div>
          <div className="field-group">
            <label htmlFor="nt-desc">Short description (optional)</label>
            <input
              id="nt-desc"
              className="input"
              value={description}
              onChange={(e) => setDescription(e.target.value)}
              placeholder="Shared stories, lineage, and photographs"
            />
          </div>
          <div className="field-group">
            <label htmlFor="nt-start">Starting person’s name (optional — e.g. yourself or a grandparent)</label>
            <input
              id="nt-start"
              className="input"
              value={startingPersonName}
              onChange={(e) => setStartingPersonName(e.target.value)}
              placeholder="e.g. Amara Okafor"
            />
          </div>
          <div style={{ display: 'flex', justifyContent: 'flex-end', gap: 8 }}>
            <button type="button" className="btn" onClick={onClose}>Cancel</button>
            <button type="submit" className="btn btn-primary" disabled={saving}>
              {saving ? 'Creating…' : 'Create Private Tree'}
            </button>
          </div>
        </form>
      </div>
    </div>
  );
}

function AuthenticatedApp() {
  const { user, loading } = useAuth();
  const [activeTab, setActiveTab] = useState<NavTab>(() => {
    const t = new URLSearchParams(window.location.search).get('tab');
    if (t && ['tree', 'people', 'stories', 'discover', 'activity', 'settings', 'users'].includes(t)) {
      return t as NavTab;
    }
    return 'tree';
  });
  const [newTreeOpen, setNewTreeOpen] = useState(false);

  if (loading) {
    return (
      <main className="auth-page" id="main-content">
        <div className="card">Loading KinWeave…</div>
      </main>
    );
  }

  if (!user) {
    return <AuthScreen />;
  }

  return (
    <TreeProvider>
      <Layout
        activeTab={activeTab}
        onTabChange={setActiveTab}
        onOpenNewTree={() => setNewTreeOpen(true)}
      >
        {activeTab === 'tree' && <TreeView onOpenNewTree={() => setNewTreeOpen(true)} />}
        {activeTab === 'people' && <PeopleView />}
        {activeTab === 'stories' && <StoriesMediaView />}
        {activeTab === 'discover' && <DiscoverView onNavigate={setActiveTab} />}
        {activeTab === 'activity' && <ActivityView />}
        {activeTab === 'settings' && <SettingsView />}
        {activeTab === 'users' && <AdminUsersView />}
      </Layout>
      {newTreeOpen && <NewTreeModal onClose={() => setNewTreeOpen(false)} />}
    </TreeProvider>
  );
}

export function App() {
  return (
    <A11yProvider>
      <AuthProvider>
        <AuthenticatedApp />
      </AuthProvider>
    </A11yProvider>
  );
}
