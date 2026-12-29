import React, { useState } from 'react';
import { FolderGit2, Layers, Plus, Trash2, X } from 'lucide-react';
import type { DiscoveredRepo, Project } from '../../../src/types';

interface ProjectsDrawerProps {
  projects: Project[];
  repos: DiscoveredRepo[];
  onSaveProject: (project: { id?: string; name: string; repoIds: string[] }) => void;
  onDeleteProject: (projectId: string) => void;
  onClose: () => void;
}

export const ProjectsDrawer: React.FC<ProjectsDrawerProps> = ({
  projects,
  repos,
  onSaveProject,
  onDeleteProject,
  onClose,
}) => {
  const [editingId, setEditingId] = useState<string | undefined>();
  const [name, setName] = useState('');
  const [selectedRepoIds, setSelectedRepoIds] = useState<string[]>([]);
  const [repoFilter, setRepoFilter] = useState('');

  const startNew = () => {
    setEditingId(undefined);
    setName('');
    setSelectedRepoIds([]);
  };

  const startEdit = (p: Project) => {
    setEditingId(p.id);
    setName(p.name);
    setSelectedRepoIds(p.repoIds);
  };

  const toggleRepo = (id: string) => {
    setSelectedRepoIds((prev) => (prev.includes(id) ? prev.filter((x) => x !== id) : [...prev, id]));
  };

  const handleSave = () => {
    if (!name.trim()) return;
    onSaveProject({ id: editingId, name: name.trim(), repoIds: selectedRepoIds });
    startNew();
  };

  const filteredRepos = repos.filter((r) => {
    if (!repoFilter.trim()) return true;
    const q = repoFilter.toLowerCase();
    return r.name.toLowerCase().includes(q) || r.relativeGroup.toLowerCase().includes(q);
  });

  return (
    <div className="fixed inset-0 z-40 flex justify-end bg-black/55 backdrop-blur-[1px]">
      <div
        className="w-full max-w-xl h-full flex flex-col border-l shadow-2xl"
        style={{ background: 'var(--bg-elevated)', borderColor: 'var(--border)' }}
      >
        <div className="flex items-center justify-between px-5 py-4 border-b" style={{ borderColor: 'var(--border)' }}>
          <div>
            <h2 className="text-sm font-semibold">Project Groups (Optional)</h2>
            <p className="text-[11px]" style={{ color: 'var(--fg-muted)' }}>
              Bundle discovered repos into named groups to attach them together with <code>@project</code>.
            </p>
          </div>
          <button type="button" onClick={onClose} className="p-1.5 rounded-md hover:bg-white/10">
            <X className="w-4 h-4" />
          </button>
        </div>

        <div className="flex-1 overflow-y-auto px-5 py-4 space-y-5">
          {/* Existing projects */}
          <div className="space-y-2">
            <div className="flex items-center justify-between">
              <h3 className="text-xs font-semibold uppercase tracking-wide" style={{ color: 'var(--fg-muted)' }}>
                Saved Groups ({projects.length})
              </h3>
              <button
                type="button"
                onClick={startNew}
                className="inline-flex items-center gap-1 text-[11px] text-sky-400 hover:underline"
              >
                <Plus className="w-3 h-3" />
                New Group
              </button>
            </div>
            {projects.length === 0 ? (
              <div className="text-xs py-3 rounded-lg border border-dashed text-center" style={{ borderColor: 'var(--border)', color: 'var(--fg-muted)' }}>
                No project groups yet. You can still pick repos directly via <code>@repo_name</code>.
              </div>
            ) : (
              projects.map((p) => (
                <div
                  key={p.id}
                  className="flex items-center justify-between gap-2 px-3 py-2 rounded-lg border text-xs"
                  style={{ background: 'var(--bg-card)', borderColor: 'var(--border)' }}
                >
                  <button
                    type="button"
                    onClick={() => startEdit(p)}
                    className="flex items-center gap-2 min-w-0 text-left flex-1"
                  >
                    <Layers className="w-3.5 h-3.5 text-purple-400 shrink-0" />
                    <span className="font-medium truncate">{p.name}</span>
                    <span className="text-[11px]" style={{ color: 'var(--fg-muted)' }}>
                      ({p.repoIds.length} repos)
                    </span>
                  </button>
                  <button
                    type="button"
                    onClick={() => onDeleteProject(p.id)}
                    className="p-1 rounded hover:bg-red-500/15 text-red-400"
                    title="Delete group"
                  >
                    <Trash2 className="w-3.5 h-3.5" />
                  </button>
                </div>
              ))
            )}
          </div>

          {/* Editor */}
          <div className="space-y-3 border-t pt-4" style={{ borderColor: 'var(--border)' }}>
            <h3 className="text-xs font-semibold uppercase tracking-wide" style={{ color: 'var(--fg-muted)' }}>
              {editingId ? 'Edit Group' : 'Create Group'}
            </h3>
            <input
              type="text"
              value={name}
              onChange={(e) => setName(e.target.value)}
              placeholder="e.g., Platform Security"
              className="w-full px-3 py-1.5 text-xs"
            />
            <input
              type="text"
              value={repoFilter}
              onChange={(e) => setRepoFilter(e.target.value)}
              placeholder="Filter discovered repos..."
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
            <button
              type="button"
              disabled={!name.trim()}
              onClick={handleSave}
              className="px-4 py-1.5 rounded-md text-xs font-medium"
              style={{ background: 'var(--accent)', color: 'var(--accent-fg)' }}
            >
              {editingId ? 'Update Group' : 'Save Group'}
            </button>
          </div>
        </div>
      </div>
    </div>
  );
};
