import React, { useState } from 'react';
import {
  AlertCircle,
  FolderGit2,
  FolderPlus,
  GitBranch,
  Plus,
  RefreshCw,
  Save,
  Trash2,
  X,
} from 'lucide-react';
import type {
  DiscoveredRepo,
  EditorChoice,
  EditorInfo,
  ExtensionSettings,
  RepoBranchOverride,
  RootSpaceSummary,
} from '../../../src/types';

interface SettingsDrawerProps {
  settings: ExtensionSettings;
  detectedEditor?: EditorInfo;
  effectiveEditor?: EditorInfo;
  repos: DiscoveredRepo[];
  rootSummaries: RootSpaceSummary[];
  branchOverrides: RepoBranchOverride;
  scanning: boolean;
  lastScanAt?: string;
  onSaveSettings: (partial: Partial<ExtensionSettings>) => void;
  onRescanRepos: () => void;
  onPickFolder: (purpose: 'repoRoot' | 'workspacesRoot' | 'customEditor') => Promise<string | null>;
  onSetBranchOverride: (repoId: string, branch: string) => void;
  onClose: () => void;
}

export const SettingsDrawer: React.FC<SettingsDrawerProps> = ({
  settings,
  detectedEditor,
  repos,
  rootSummaries,
  branchOverrides,
  scanning,
  lastScanAt,
  onSaveSettings,
  onRescanRepos,
  onPickFolder,
  onSetBranchOverride,
  onClose,
}) => {
  const [repoRoots, setRepoRoots] = useState<string[]>(settings.repoRoots);
  const [newRoot, setNewRoot] = useState('');
  const [repoScanDepth, setRepoScanDepth] = useState(settings.repoScanDepth);
  const [defaultBaseBranch, setDefaultBaseBranch] = useState(settings.defaultBaseBranch);
  const [editor, setEditor] = useState<EditorChoice>(settings.editor);
  const [customEditorPath, setCustomEditorPath] = useState(settings.customEditorPath);
  const [workspacesRoot, setWorkspacesRoot] = useState(settings.workspacesRoot);
  const [dataDir, setDataDir] = useState(settings.dataDir);
  const [launchCommand, setLaunchCommand] = useState(settings.launchCommand);
  const [autoLaunchOnCreate, setAutoLaunchOnCreate] = useState(settings.autoLaunchOnCreate);
  const [fetchBeforeWorktree, setFetchBeforeWorktree] = useState(settings.fetchBeforeWorktree);
  const [notifyOnStageChange, setNotifyOnStageChange] = useState(settings.notifyOnStageChange);
  const [repoFilter, setRepoFilter] = useState('');

  const addRoot = (raw: string) => {
    const trimmed = raw.trim();
    if (!trimmed) return;
    setRepoRoots((prev) => (prev.includes(trimmed) ? prev : [...prev, trimmed]));
    setNewRoot('');
  };

  const handleSave = () => {
    onSaveSettings({
      repoRoots,
      repoScanDepth: Math.max(1, Math.min(8, Number(repoScanDepth) || 3)),
      defaultBaseBranch: defaultBaseBranch.trim() || 'development',
      editor,
      customEditorPath: customEditorPath.trim(),
      workspacesRoot: workspacesRoot.trim() || '~/ai-task-workspaces',
      dataDir: dataDir.trim() || '~/.ai-task-manager',
      launchCommand: launchCommand.trim(),
      autoLaunchOnCreate,
      fetchBeforeWorktree,
      notifyOnStageChange,
    });
  };

  const filteredRepos = repos.filter((r) => {
    if (!repoFilter.trim()) return true;
    const q = repoFilter.toLowerCase();
    return r.name.toLowerCase().includes(q) || r.localPath.toLowerCase().includes(q);
  });

  return (
    <div className="fixed inset-0 z-40 flex justify-end bg-black/55 backdrop-blur-[1px]">
      <div
        className="w-full max-w-2xl h-full flex flex-col border-l shadow-2xl"
        style={{ background: 'var(--bg-elevated)', borderColor: 'var(--border)' }}
      >
        <div className="flex items-center justify-between px-5 py-4 border-b" style={{ borderColor: 'var(--border)' }}>
          <div>
            <h2 className="text-sm font-semibold">Settings & Repo Folder Spaces</h2>
            <p className="text-[11px]" style={{ color: 'var(--fg-muted)' }}>
              Configure parent folders so all git repos are auto-discovered for <code>@repo_name</code> autocomplete.
            </p>
          </div>
          <button type="button" onClick={onClose} className="p-1.5 rounded-md hover:bg-white/10">
            <X className="w-4 h-4" />
          </button>
        </div>

        <div className="flex-1 overflow-y-auto px-5 py-4 space-y-6">
          {/* Repo Folder Spaces */}
          <section className="space-y-3">
            <div className="flex items-center justify-between">
              <h3 className="text-xs font-semibold uppercase tracking-wide" style={{ color: 'var(--fg-muted)' }}>
                Repo Folder Spaces ({repoRoots.length})
              </h3>
              <button
                type="button"
                disabled={scanning}
                onClick={() => {
                  onSaveSettings({ repoRoots, repoScanDepth, defaultBaseBranch });
                  onRescanRepos();
                }}
                className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded border text-[11px] hover:bg-white/5"
                style={{ borderColor: 'var(--border)' }}
              >
                <RefreshCw className={`w-3 h-3 ${scanning ? 'animate-spin' : ''}`} />
                {scanning ? 'Scanning…' : 'Rescan Now'}
              </button>
            </div>

            <div className="flex gap-2">
              <input
                type="text"
                value={newRoot}
                onChange={(e) => setNewRoot(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === 'Enter') {
                    e.preventDefault();
                    addRoot(newRoot);
                  }
                }}
                placeholder="e.g., ~/code or /Users/me/work/services"
                className="flex-1 px-3 py-1.5 text-xs font-mono"
              />
              <button
                type="button"
                onClick={() => addRoot(newRoot)}
                className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded border text-xs hover:bg-white/5"
                style={{ borderColor: 'var(--border)' }}
              >
                <Plus className="w-3.5 h-3.5" />
                Add
              </button>
              <button
                type="button"
                onClick={async () => {
                  const picked = await onPickFolder('repoRoot');
                  if (picked) addRoot(picked);
                }}
                className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded border text-xs hover:bg-white/5"
                style={{ borderColor: 'var(--border)' }}
                title="Browse folder space"
              >
                <FolderPlus className="w-3.5 h-3.5" />
                Browse
              </button>
            </div>

            {repoRoots.length === 0 ? (
              <div
                className="rounded-lg border border-dashed px-3 py-4 text-center text-xs"
                style={{ borderColor: 'var(--border)', color: 'var(--fg-muted)' }}
              >
                Add one or more folder paths containing your git repositories to enable <code>@repo_name</code> lookup.
              </div>
            ) : (
              <div className="space-y-1.5">
                {repoRoots.map((root) => {
                  const summary = rootSummaries.find((s) => s.path === root);
                  return (
                    <div
                      key={root}
                      className="flex items-center justify-between gap-2 px-3 py-2 rounded-lg border text-xs"
                      style={{ background: 'var(--bg-card)', borderColor: 'var(--border)' }}
                    >
                      <div className="min-w-0 flex items-center gap-2">
                        {summary && !summary.exists && (
                          <span title="Folder not found" className="shrink-0 inline-flex">
                            <AlertCircle className="w-3.5 h-3.5 text-amber-400" />
                          </span>
                        )}
                        <span className="font-mono truncate">{root}</span>
                      </div>
                      <div className="flex items-center gap-2 shrink-0">
                        {summary && (
                          <span
                            className="text-[11px] px-2 py-0.5 rounded-full"
                            style={{ background: 'rgba(56,189,248,0.14)', color: '#7dd3fc' }}
                          >
                            {summary.exists ? `${summary.repoCount} repos` : 'missing'}
                          </span>
                        )}
                        <button
                          type="button"
                          onClick={() => setRepoRoots((prev) => prev.filter((r) => r !== root))}
                          className="p-1 rounded hover:bg-red-500/15 text-red-400"
                          title="Remove folder space"
                        >
                          <Trash2 className="w-3.5 h-3.5" />
                        </button>
                      </div>
                    </div>
                  );
                })}
              </div>
            )}

            <div className="grid grid-cols-2 gap-3">
              <div>
                <label className="block text-[11px] mb-1" style={{ color: 'var(--fg-muted)' }}>
                  Scan Depth (1–8)
                </label>
                <input
                  type="number"
                  min={1}
                  max={8}
                  value={repoScanDepth}
                  onChange={(e) => setRepoScanDepth(Number(e.target.value))}
                  className="w-full px-2.5 py-1.5 text-xs"
                />
              </div>
              <div>
                <label className="block text-[11px] mb-1" style={{ color: 'var(--fg-muted)' }}>
                  Preferred Base Branch
                </label>
                <input
                  type="text"
                  value={defaultBaseBranch}
                  onChange={(e) => setDefaultBaseBranch(e.target.value)}
                  className="w-full px-2.5 py-1.5 text-xs font-mono"
                />
              </div>
            </div>
          </section>

          {/* Discovered Repos Preview */}
          <section className="space-y-2">
            <div className="flex items-center justify-between gap-2">
              <h3 className="text-xs font-semibold uppercase tracking-wide" style={{ color: 'var(--fg-muted)' }}>
                Discovered Repos ({repos.length})
              </h3>
              {lastScanAt && (
                <span className="text-[10px]" style={{ color: 'var(--fg-muted)' }}>
                  Last scan: {new Date(lastScanAt).toLocaleTimeString()}
                </span>
              )}
            </div>
            {repos.length > 0 && (
              <>
                <input
                  type="text"
                  value={repoFilter}
                  onChange={(e) => setRepoFilter(e.target.value)}
                  placeholder="Filter discovered repos..."
                  className="w-full px-2.5 py-1.5 text-xs"
                />
                <div className="max-h-48 overflow-y-auto space-y-1 pr-1">
                  {filteredRepos.map((r) => (
                    <div
                      key={r.id}
                      className="flex items-center justify-between gap-2 px-2.5 py-1.5 rounded border text-xs"
                      style={{ background: 'var(--bg-card)', borderColor: 'var(--border)' }}
                    >
                      <div className="flex items-center gap-2 min-w-0">
                        <FolderGit2 className="w-3.5 h-3.5 text-sky-400 shrink-0" />
                        <div className="min-w-0">
                          <div className="font-mono font-medium truncate">@{r.name}</div>
                          <div className="text-[10px] truncate" style={{ color: 'var(--fg-muted)' }}>
                            {r.localPath}
                          </div>
                        </div>
                      </div>
                      <div className="flex items-center gap-1.5 shrink-0">
                        <GitBranch className="w-3 h-3" style={{ color: 'var(--fg-muted)' }} />
                        <input
                          type="text"
                          value={branchOverrides[r.id] ?? r.baseBranch}
                          onChange={(e) => onSetBranchOverride(r.id, e.target.value)}
                          className="w-24 px-1.5 py-0.5 text-[11px] font-mono"
                          title="Override default base branch for this repo"
                        />
                      </div>
                    </div>
                  ))}
                </div>
              </>
            )}
          </section>

          {/* Editor & Launcher */}
          <section className="space-y-3 border-t pt-4" style={{ borderColor: 'var(--border)' }}>
            <h3 className="text-xs font-semibold uppercase tracking-wide" style={{ color: 'var(--fg-muted)' }}>
              Editor & Workspace Defaults
            </h3>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <div>
                <label className="block text-[11px] mb-1" style={{ color: 'var(--fg-muted)' }}>
                  Target Editor
                </label>
                <select
                  value={editor}
                  onChange={(e) => setEditor(e.target.value as EditorChoice)}
                  className="w-full px-2.5 py-1.5 text-xs"
                >
                  <option value="auto">
                    Auto-detect{detectedEditor ? ` (Current: ${detectedEditor.label})` : ''}
                  </option>
                  <option value="antigravity">Antigravity IDE</option>
                  <option value="cursor">Cursor</option>
                  <option value="code">VS Code</option>
                  <option value="custom">Custom Path</option>
                </select>
              </div>
              <div>
                <label className="block text-[11px] mb-1" style={{ color: 'var(--fg-muted)' }}>
                  AI CLI Launch Command
                </label>
                <input
                  type="text"
                  value={launchCommand}
                  onChange={(e) => setLaunchCommand(e.target.value)}
                  placeholder="agy or claude (leave blank for editor agent)"
                  className="w-full px-2.5 py-1.5 text-xs font-mono"
                />
              </div>
            </div>

            {editor === 'custom' && (
              <div className="flex gap-2">
                <input
                  type="text"
                  value={customEditorPath}
                  onChange={(e) => setCustomEditorPath(e.target.value)}
                  placeholder="/path/to/editor-binary"
                  className="flex-1 px-2.5 py-1.5 text-xs font-mono"
                />
                <button
                  type="button"
                  onClick={async () => {
                    const picked = await onPickFolder('customEditor');
                    if (picked) setCustomEditorPath(picked);
                  }}
                  className="px-2.5 py-1.5 rounded border text-xs"
                  style={{ borderColor: 'var(--border)' }}
                >
                  Browse
                </button>
              </div>
            )}

            <div>
              <label className="block text-[11px] mb-1" style={{ color: 'var(--fg-muted)' }}>
                Task Workspaces Root
              </label>
              <div className="flex gap-2">
                <input
                  type="text"
                  value={workspacesRoot}
                  onChange={(e) => setWorkspacesRoot(e.target.value)}
                  className="flex-1 px-2.5 py-1.5 text-xs font-mono"
                />
                <button
                  type="button"
                  onClick={async () => {
                    const picked = await onPickFolder('workspacesRoot');
                    if (picked) setWorkspacesRoot(picked);
                  }}
                  className="px-2.5 py-1.5 rounded border text-xs"
                  style={{ borderColor: 'var(--border)' }}
                >
                  Browse
                </button>
              </div>
            </div>

            <div>
              <label className="block text-[11px] mb-1" style={{ color: 'var(--fg-muted)' }}>
                Task Manager Data Directory
              </label>
              <input
                type="text"
                value={dataDir}
                onChange={(e) => setDataDir(e.target.value)}
                className="w-full px-2.5 py-1.5 text-xs font-mono"
              />
            </div>

            <div className="space-y-2 pt-1 text-xs">
              <label className="flex items-center gap-2 cursor-pointer">
                <input
                  type="checkbox"
                  checked={autoLaunchOnCreate}
                  onChange={(e) => setAutoLaunchOnCreate(e.target.checked)}
                />
                <span>Auto-launch workspace after creating a task</span>
              </label>
              <label className="flex items-center gap-2 cursor-pointer">
                <input
                  type="checkbox"
                  checked={fetchBeforeWorktree}
                  onChange={(e) => setFetchBeforeWorktree(e.target.checked)}
                />
                <span>Run <code>git fetch</code> before creating worktrees</span>
              </label>
              <label className="flex items-center gap-2 cursor-pointer">
                <input
                  type="checkbox"
                  checked={notifyOnStageChange}
                  onChange={(e) => setNotifyOnStageChange(e.target.checked)}
                />
                <span>Notify when a workspace changes lifecycle stage</span>
              </label>
            </div>
          </section>
        </div>

        <div
          className="px-5 py-3 border-t flex items-center justify-end gap-2"
          style={{ borderColor: 'var(--border)', background: 'var(--bg-card)' }}
        >
          <button
            type="button"
            onClick={onClose}
            className="px-3 py-1.5 rounded-md border text-xs hover:bg-white/5"
            style={{ borderColor: 'var(--border)' }}
          >
            Close
          </button>
          <button
            type="button"
            onClick={handleSave}
            className="inline-flex items-center gap-1.5 px-4 py-1.5 rounded-md text-xs font-medium"
            style={{ background: 'var(--accent)', color: 'var(--accent-fg)' }}
          >
            <Save className="w-3.5 h-3.5" />
            Save Settings
          </button>
        </div>
      </div>
    </div>
  );
};
