import React, { useMemo, useState } from 'react';
import { FolderGit2, Layers, Plus, Trash2, X } from 'lucide-react';
import type { DiscoveredRepo, Project } from '../../../src/types';

interface ProjectsDrawerProps {
  projects: Project[];
  repos: DiscoveredRepo[];
  firebaseEnabled?: boolean;
  onSaveProject: (project: { id?: string; name: string; description?: string; repoIds: string[] }) => void;
  onDeleteProject: (projectId: string) => void;
  onClose: () => void;
}

export const ProjectsDrawer: React.FC<ProjectsDrawerProps> = ({
  projects,
  repos,
  firebaseEnabled,
  onSaveProject,
  onDeleteProject,
  onClose,
}) => {
  const [editingId, setEditingId] = useState<string | undefined>();
  const [name, setName] = useState('');
  const [description, setDescription] = useState('');
  const [selectedRepoIds, setSelectedRepoIds] = useState<string[]>([]);
  const [repoFilter, setRepoFilter] = useState('');

  const repoById = useMemo(() => new Map(repos.map((r) => [r.id, r])), [repos]);

  const startNew = () => {
    setEditingId(undefined);
    setName('');
    setDescription('');
    setSelectedRepoIds([]);
  };

  const startEdit = (p: Project) => {
    setEditingId(p.id);
    setName(p.name);
    setDescription(p.description || '');
    setSelectedRepoIds(p.repoIds);
  };

  const toggleRepo = (id: string) => {
    setSelectedRepoIds((prev) => (prev.includes(id) ? prev.filter((x) => x !== id) : [...prev, id]));
  };

  const handleSave = () => {
    if (!name.trim()) return;
    onSaveProject({
      id: editingId,
      name: name.trim(),
      description: description.trim() || undefined,
      repoIds: selectedRepoIds,
    });
    startNew();
  };

  const filteredRepos = repos.filter((r) => {
    if (!repoFilter.trim()) return true;
    const q = repoFilter.toLowerCase();
    return r.name.toLowerCase().includes(q) || r.relativeGroup.toLowerCase().includes(q);
  });

  return (
    <div className="fixed inset-0 z-50 flex justify-end bg-black/55 backdrop-blur-[1px]">
      <div
        className="w-full max-w-xl h-full flex flex-col border-l shadow-2xl"
        style={{ background: 'var(--bg-elevated)', borderColor: 'var(--border)' }}
      >
        <div className="flex items-center justify-between px-5 py-4 border-b" style={{ borderColor: 'var(--border)' }}>
          <div>
            <div className="flex items-center gap-2">
              <h2 className="text-sm font-semibold">Workspace Groups</h2>
              {firebaseEnabled && (
                <span className="text-[10px] px-1.5 py-0.5 rounded bg-emerald-500/15 text-emerald-300 border border-emerald-500/30">
                  Firebase Sync On
                </span>
              )}
            </div>
            <p className="text-[11px]" style={{ color: 'var(--fg-muted)' }}>
              Group repos (e.g., frontend + backend) into reusable workspaces. Every task gets individual worktrees for each attached repo.
            </p>
          </div>
          <button type="button" onClick={onClose} className="p-1.5 rounded-md hover:bg-white/10">
            <X className="w-4 h-4" />
          </button>
        </div>

        <div className="flex-1 overflow-y-auto px-5 py-4 space-y-5">
          {/* Existing workspace groups */}
          <div className="space-y-2">
            <div className="flex items-center justify-between">
              <h3 className="text-xs font-semibold uppercase tracking-wide" style={{ color: 'var(--fg-muted)' }}>
                Saved Workspace Groups ({projects.length})
              </h3>
              <button
                type="button"
                onClick={startNew}
                className="inline-flex items-center gap-1 text-[11px] text-sky-400 hover:underline"
              >
                <Plus className="w-3 h-3" />
                New Workspace Group
              </button>
            </div>
            {projects.length === 0 ? (
              <div
                className="text-xs py-4 px-3 rounded-lg border border-dashed text-center"
                style={{ borderColor: 'var(--border)', color: 'var(--fg-muted)' }}
              >
                No workspace groups yet. Create one below (e.g., <code>Fullstack App</code> with frontend &amp; backend repos).
              </div>
            ) : (
              projects.map((p) => {
                const isEditing = editingId === p.id;
                return (
                  <div
                    key={p.id}
                    className="px-3 py-2.5 rounded-lg border text-xs transition-colors"
                    style={{
                      background: isEditing ? 'rgba(167,139,250,0.08)' : 'var(--bg-card)',
                      borderColor: isEditing ? 'rgba(167,139,250,0.45)' : 'var(--border)',
                    }}
                  >
                    <div className="flex items-center justify-between gap-2">
                      <button
                        type="button"
                        onClick={() => startEdit(p)}
                        className="flex items-center gap-2 min-w-0 text-left flex-1"
                      >
                        <Layers className="w-3.5 h-3.5 text-purple-400 shrink-0" />
                        <span className="font-medium truncate">{p.name}</span>
                        <span className="text-[11px] shrink-0" style={{ color: 'var(--fg-muted)' }}>
                          ({p.repoIds.length} repo{p.repoIds.length === 1 ? '' : 's'})
                        </span>
                      </button>
                      <button
                        type="button"
                        onClick={() => onDeleteProject(p.id)}
                        className="p-1 rounded hover:bg-red-500/15 text-red-400"
                        title="Delete workspace group"
                      >
                        <Trash2 className="w-3.5 h-3.5" />
                      </button>
                    </div>
                    {p.description && (
                      <p className="text-[11px] mt-1 pl-5.5" style={{ color: 'var(--fg-muted)' }}>
                        {p.description}
                      </p>
                    )}
                    {p.repoIds.length > 0 && (
                      <div className="flex flex-wrap gap-1.5 mt-2 pl-5.5">
                        {p.repoIds.map((rid) => {
                          const found = repoById.get(rid);
                          const label = found ? found.name : rid.split(/[/\\]/).filter(Boolean).pop() || rid;
                          return (
                            <span
                              key={rid}
                              className="inline-flex items-center gap-1 px-1.5 py-0.5 rounded border font-mono text-[10.5px]"
                              style={{
                                background: found ? 'rgba(56,189,248,0.08)' : 'rgba(251,191,36,0.08)',
                                borderColor: found ? 'rgba(56,189,248,0.28)' : 'rgba(251,191,36,0.35)',
                                color: found ? '#7dd3fc' : '#fde68a',
                              }}
                              title={found ? found.localPath : 'Repo not found in current scan'}
                            >
                              <FolderGit2 className="w-2.5 h-2.5 shrink-0" />
                              @{label}
                            </span>
                          );
                        })}
                      </div>
                    )}
                  </div>
                );
              })
            )}
          </div>

          {/* Editor */}
          <div className="space-y-3 border-t pt-4" style={{ borderColor: 'var(--border)' }}>
            <div className="flex items-center justify-between">
              <h3 className="text-xs font-semibold uppercase tracking-wide" style={{ color: 'var(--fg-muted)' }}>
                {editingId ? 'Edit Workspace Group' : 'Create Workspace Group'}
              </h3>
              {selectedRepoIds.length > 0 && (
                <span className="text-[11px] text-purple-300">
                  {selectedRepoIds.length} repo{selectedRepoIds.length === 1 ? '' : 's'} attached
                </span>
              )}
            </div>
            <input
              type="text"
              value={name}
              onChange={(e) => setName(e.target.value)}
              placeholder="e.g., Fullstack App (Frontend + Backend)"
              className="w-full px-3 py-1.5 text-xs"
            />
            <input
              type="text"
              value={description}
              onChange={(e) => setDescription(e.target.value)}
              placeholder="Optional description (e.g., Web client, API server, shared types)"
              className="w-full px-3 py-1.5 text-xs"
            />
            <input
              type="text"
              value={repoFilter}
              onChange={(e) => setRepoFilter(e.target.value)}
              placeholder="Filter discovered repos to attach..."
              className="w-full px-2.5 py-1.5 text-xs"
            />
            <div className="max-h-60 overflow-y-auto space-y-1">
              {filteredRepos.length === 0 ? (
                <div className="text-xs py-2" style={{ color: 'var(--fg-muted)' }}>
                  No discovered repos. Add folder spaces in Settings first.
                </div>
              ) : (
                filteredRepos.map((r) => {
                  const checked = selectedRepoIds.includes(r.id);
                  return (
                    <label
                      key={r.id}
                      className="flex items-center gap-2 px-2.5 py-1.5 rounded border text-xs cursor-pointer hover:bg-white/5"
                      style={{ background: checked ? 'rgba(56,189,248,0.08)' : 'var(--bg-card)', borderColor: 'var(--border)' }}
                    >
                      <input type="checkbox" checked={checked} onChange={() => toggleRepo(r.id)} />
                      <FolderGit2 className="w-3.5 h-3.5 text-sky-400 shrink-0" />
                      <span className="font-mono truncate">@{r.name}</span>
                      {r.relativeGroup && (
                        <span className="text-[10px] truncate ml-auto" style={{ color: 'var(--fg-muted)' }}>
                          {r.relativeGroup}
                        </span>
                      )}
                    </label>
                  );
                })
              )}
            </div>
            <div className="flex items-center gap-2">
              <button
                type="button"
                disabled={!name.trim()}
                onClick={handleSave}
                className="px-4 py-1.5 rounded-md text-xs font-medium disabled:opacity-45"
                style={{ background: 'var(--accent)', color: 'var(--accent-fg)' }}
              >
                {editingId ? 'Update Workspace Group' : 'Save Workspace Group'}
              </button>
              {editingId && (
                <button
                  type="button"
                  onClick={startNew}
                  className="px-3 py-1.5 rounded-md border text-xs hover:bg-white/5"
                  style={{ borderColor: 'var(--border)' }}
                >
                  Cancel Edit
                </button>
              )}
            </div>
          </div>
        </div>
      </div>
    </div>
  );
};
