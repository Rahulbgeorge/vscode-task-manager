import React, { useEffect, useMemo, useState } from 'react';
import { doc, setDoc } from 'firebase/firestore';
import {
  Check,
  FileEdit,
  FolderGit2,
  Laptop,
  Layers,
  Loader2,
  Rocket,
  Search,
  X,
} from 'lucide-react';
import { db } from './firebase';

export interface HostSyncedRepo {
  id: string;
  name: string;
  baseBranch: string;
  remoteName?: string;
  relativeGroup?: string;
}

export interface HostSyncedWorkspace {
  id: string;
  name: string;
  description?: string;
  repoIds: string[];
  repoNames: string[];
}

export interface HostDevice {
  hostId: string;
  name: string;
  hostname: string;
  platform: string;
  repos: HostSyncedRepo[];
  workspaces: HostSyncedWorkspace[];
  lastSeenAt: string;
  updatedAt: string;
}

export interface RemoteTaskRequest {
  id: string;
  targetHostId: string;
  targetHostName?: string;
  code: string;
  title: string;
  description: string;
  priority: 'P0' | 'P1' | 'P2' | 'P3';
  mode: 'draft' | 'workspace';
  projectId?: string;
  repos: Array<{ id: string; name: string; baseBranch?: string }>;
  launchAfterCreate?: boolean;
  status: 'queued' | 'processed' | 'failed';
  taskCode?: string;
  error?: string;
  createdAt: string;
  processedAt?: string;
}

interface CreateTaskSheetProps {
  open: boolean;
  onClose: () => void;
  hostDevices: HostDevice[];
  existingCodes: string[];
  onCreated: (request: RemoteTaskRequest) => void;
}

const CODE_REGEX = /^[A-Z0-9]{5}$/;
const PRIORITIES: Array<{ value: 'P0' | 'P1' | 'P2' | 'P3'; label: string }> = [
  { value: 'P0', label: 'P0 · Critical' },
  { value: 'P1', label: 'P1 · High' },
  { value: 'P2', label: 'P2 · Medium' },
  { value: 'P3', label: 'P3 · Low' },
];

function suggestTaskCode(title: string, existingCodes: Iterable<string>): string {
  const existing = new Set(Array.from(existingCodes, (c) => c.toUpperCase()));
  const words = title
    .toUpperCase()
    .replace(/[^A-Z0-9\s]/g, ' ')
    .split(/\s+/)
    .filter((w) => w.length > 0 && !['THE', 'AND', 'FOR', 'WITH', 'ADD', 'FIX', 'TASK'].includes(w));

  let prefix = '';
  if (words.length >= 1) prefix = words[0].slice(0, 3);
  if (prefix.length < 3 && words.length >= 2) prefix = (prefix + words[1]).slice(0, 3);
  if (prefix.length < 3) prefix = (prefix + 'TSK').slice(0, 3);

  for (let i = 1; i <= 99; i++) {
    const candidate = `${prefix}${String(i).padStart(2, '0')}`;
    if (!existing.has(candidate)) return candidate;
  }
  return 'TSK01';
}

function formatPlatform(platform: string): string {
  if (platform === 'darwin') return 'macOS';
  if (platform === 'win32') return 'Windows';
  if (platform === 'linux') return 'Linux';
  return platform || 'Desktop';
}

function isRecentlySeen(iso: string): boolean {
  const ms = Date.parse(iso);
  if (!Number.isFinite(ms)) return false;
  return Date.now() - ms < 3 * 60 * 1000;
}

export const CreateTaskSheet: React.FC<CreateTaskSheetProps> = ({
  open,
  onClose,
  hostDevices,
  existingCodes,
  onCreated,
}) => {
  const [selectedHostId, setSelectedHostId] = useState<string>('');
  const [mode, setMode] = useState<'draft' | 'workspace'>('workspace');
  const [title, setTitle] = useState('');
  const [code, setCode] = useState('');
  const [codeEdited, setCodeEdited] = useState(false);
  const [priority, setPriority] = useState<'P0' | 'P1' | 'P2' | 'P3'>('P2');
  const [description, setDescription] = useState('');
  const [selectedWorkspaceId, setSelectedWorkspaceId] = useState<string>('');
  const [selectedRepoIds, setSelectedRepoIds] = useState<string[]>([]);
  const [repoSearch, setRepoSearch] = useState('');
  const [launchAfterCreate, setLaunchAfterCreate] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState('');

  useEffect(() => {
    if (!open) return;
    setError('');
    if (hostDevices.length > 0 && !hostDevices.some((h) => h.hostId === selectedHostId)) {
      setSelectedHostId(hostDevices[0].hostId);
    }
  }, [open, hostDevices, selectedHostId]);

  const activeHost = useMemo(
    () => hostDevices.find((h) => h.hostId === selectedHostId) ?? null,
    [hostDevices, selectedHostId]
  );

  // Reset selected workspace/repos when switching device
  const handleSelectHost = (nextHostId: string) => {
    setSelectedHostId(nextHostId);
    setSelectedWorkspaceId('');
    setSelectedRepoIds([]);
    setRepoSearch('');
    setError('');
  };

  // Selecting a workspace group auto-selects its repos
  const handleSelectWorkspace = (workspaceId: string) => {
    setSelectedWorkspaceId(workspaceId);
    if (!workspaceId || !activeHost) return;
    const ws = activeHost.workspaces.find((w) => w.id === workspaceId);
    if (!ws) return;
    const validIds = new Set((activeHost.repos ?? []).map((r) => r.id));
    const matchedIds = ws.repoIds.filter((id) => validIds.has(id));
    setSelectedRepoIds(matchedIds);
  };

  const toggleRepo = (repoId: string) => {
    setSelectedRepoIds((prev) =>
      prev.includes(repoId) ? prev.filter((id) => id !== repoId) : [...prev, repoId]
    );
  };

  const filteredRepos = useMemo(() => {
    const list = activeHost?.repos ?? [];
    const q = repoSearch.trim().toLowerCase();
    if (!q) return list;
    return list.filter(
      (r) =>
        r.name.toLowerCase().includes(q) ||
        (r.relativeGroup || '').toLowerCase().includes(q) ||
        (r.baseBranch || '').toLowerCase().includes(q)
    );
  }, [activeHost, repoSearch]);

  const existingCodeSet = useMemo(
    () => new Set(existingCodes.map((c) => c.toUpperCase())),
    [existingCodes]
  );

  const handleTitleChange = (val: string) => {
    setTitle(val);
    if (!codeEdited && val.trim()) {
      setCode(suggestTaskCode(val, existingCodes));
    }
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError('');

    if (!db) {
      setError('Firebase is not configured.');
      return;
    }
    if (!activeHost) {
      setError('Select a connected device first.');
      return;
    }
    const trimmedTitle = title.trim();
    if (!trimmedTitle) {
      setError('Task title is required.');
      return;
    }
    const normalizedCode = code.toUpperCase().replace(/[^A-Z0-9]/g, '').slice(0, 5);
    if (!CODE_REGEX.test(normalizedCode)) {
      setError('Task code must be exactly 5 alphanumeric characters (e.g., SEC01).');
      return;
    }
    if (existingCodeSet.has(normalizedCode)) {
      setError(`Task code "${normalizedCode}" is already in use.`);
      return;
    }
    if (mode === 'workspace' && selectedRepoIds.length === 0) {
      setError('Pick at least one repository or workspace group for workspace mode.');
      return;
    }

    const repoById = new Map((activeHost.repos ?? []).map((r) => [r.id, r]));
    const requestRepos = selectedRepoIds
      .map((id) => repoById.get(id))
      .filter((r): r is HostSyncedRepo => Boolean(r))
      .map((r) => ({
        id: r.id,
        name: r.name,
        ...(r.baseBranch ? { baseBranch: r.baseBranch } : {}),
      }));

    const requestId = `req_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`;
    const now = new Date().toISOString();
    const request: RemoteTaskRequest = {
      id: requestId,
      targetHostId: activeHost.hostId,
      targetHostName: activeHost.name,
      code: normalizedCode,
      title: trimmedTitle,
      description: description.trim(),
      priority,
      mode,
      ...(selectedWorkspaceId ? { projectId: selectedWorkspaceId } : {}),
      repos: requestRepos,
      launchAfterCreate: mode === 'workspace' ? launchAfterCreate : false,
      status: 'queued',
      createdAt: now,
    };

    setSubmitting(true);
    try {
      await setDoc(
        doc(db, 'hostDevices', activeHost.hostId, 'taskRequests', requestId),
        request
      );
      onCreated(request);
      setTitle('');
      setCode('');
      setCodeEdited(false);
      setDescription('');
      setSelectedWorkspaceId('');
      setSelectedRepoIds([]);
      setRepoSearch('');
      setLaunchAfterCreate(false);
      onClose();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to queue task request.');
    } finally {
      setSubmitting(false);
    }
  };

  if (!open) return null;

  return (
    <div className="fixed inset-0 z-50 flex items-end sm:items-center justify-center bg-slate-950/80 backdrop-blur-sm">
      <div className="w-full sm:max-w-lg max-h-[92vh] flex flex-col rounded-t-3xl sm:rounded-2xl border border-slate-800 bg-slate-950 shadow-2xl overflow-hidden">
        <div className="px-4 py-3.5 border-b border-slate-800 flex items-center justify-between">
          <div>
            <h2 className="text-base font-bold text-slate-100">New Task</h2>
            <p className="text-[11px] text-slate-400">
              Send a draft or workspace task to one of your connected devices.
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="p-2 rounded-lg bg-slate-900 border border-slate-800 text-slate-400 hover:text-slate-200"
            aria-label="Close"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <form onSubmit={(e) => void handleSubmit(e)} className="flex-1 overflow-y-auto p-4 space-y-4">
          {hostDevices.length === 0 ? (
            <div className="rounded-xl border border-amber-500/40 bg-amber-500/10 p-3 text-xs text-amber-200 space-y-1">
              <div className="font-semibold">No connected devices found yet</div>
              <p className="text-amber-200/80">
                Open the AI Task Manager extension on your desktop with Firebase sync enabled so it
                registers its device, repositories, and workspace groups.
              </p>
            </div>
          ) : (
            <div className="space-y-1.5">
              <label className="text-[11px] font-semibold uppercase tracking-wider text-slate-400 flex items-center gap-1.5">
                <Laptop className="w-3.5 h-3.5 text-sky-400" /> Device
              </label>
              <div className="grid gap-2">
                {hostDevices.map((host) => {
                  const active = host.hostId === selectedHostId;
                  const online = isRecentlySeen(host.lastSeenAt);
                  return (
                    <button
                      key={host.hostId}
                      type="button"
                      onClick={() => handleSelectHost(host.hostId)}
                      className={`w-full text-left rounded-xl border p-3 transition flex items-center justify-between gap-2 ${
                        active
                          ? 'border-sky-500 bg-sky-500/10 text-slate-100'
                          : 'border-slate-800 bg-slate-900/60 text-slate-300 hover:border-slate-700'
                      }`}
                    >
                      <div className="min-w-0">
                        <div className="flex items-center gap-2">
                          <span
                            className={`w-2 h-2 rounded-full shrink-0 ${
                              online ? 'bg-emerald-400' : 'bg-slate-500'
                            }`}
                          />
                          <span className="text-sm font-semibold truncate">{host.name}</span>
                          <span className="text-[10px] px-1.5 py-0.5 rounded bg-slate-800 text-slate-400">
                            {formatPlatform(host.platform)}
                          </span>
                        </div>
                        <div className="text-[11px] text-slate-400 mt-0.5 pl-4">
                          {host.repos?.length ?? 0} repo{(host.repos?.length ?? 0) === 1 ? '' : 's'} ·{' '}
                          {host.workspaces?.length ?? 0} workspace
                          {(host.workspaces?.length ?? 0) === 1 ? '' : 's'}
                          {!online && host.lastSeenAt
                            ? ` · last seen ${new Date(host.lastSeenAt).toLocaleTimeString([], {
                                hour: '2-digit',
                                minute: '2-digit',
                              })}`
                            : ''}
                        </div>
                      </div>
                      {active && <Check className="w-4 h-4 text-sky-400 shrink-0" />}
                    </button>
                  );
                })}
              </div>
            </div>
          )}

          {/* Mode Toggle */}
          <div className="space-y-1.5">
            <label className="text-[11px] font-semibold uppercase tracking-wider text-slate-400">
              Mode
            </label>
            <div className="grid grid-cols-2 gap-2">
              <button
                type="button"
                onClick={() => setMode('workspace')}
                className={`rounded-xl border p-2.5 text-left transition ${
                  mode === 'workspace'
                    ? 'border-sky-500 bg-sky-500/15 text-sky-100'
                    : 'border-slate-800 bg-slate-900/60 text-slate-400'
                }`}
              >
                <div className="flex items-center gap-1.5 text-xs font-semibold">
                  <Rocket className="w-3.5 h-3.5" /> Workspace
                </div>
                <div className="text-[10px] opacity-80 mt-0.5">
                  Create worktrees & workdoc now
                </div>
              </button>
              <button
                type="button"
                onClick={() => setMode('draft')}
                className={`rounded-xl border p-2.5 text-left transition ${
                  mode === 'draft'
                    ? 'border-amber-500 bg-amber-500/15 text-amber-100'
                    : 'border-slate-800 bg-slate-900/60 text-slate-400'
                }`}
              >
                <div className="flex items-center gap-1.5 text-xs font-semibold">
                  <FileEdit className="w-3.5 h-3.5" /> Draft
                </div>
                <div className="text-[10px] opacity-80 mt-0.5">
                  Save for later execution
                </div>
              </button>
            </div>
          </div>

          {/* Title & Code */}
          <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
            <div className="sm:col-span-2 space-y-1">
              <label className="text-[11px] font-semibold text-slate-300">Title *</label>
              <input
                value={title}
                onChange={(e) => handleTitleChange(e.target.value)}
                placeholder="e.g. Add webhook retry logic"
                className="w-full rounded-xl bg-slate-900 border border-slate-800 px-3 py-2 text-sm text-slate-100 outline-none focus:border-sky-500"
              />
            </div>
            <div className="space-y-1">
              <label className="text-[11px] font-semibold text-slate-300">Code (5 chars) *</label>
              <input
                value={code}
                onChange={(e) => {
                  setCodeEdited(true);
                  setCode(e.target.value.toUpperCase().replace(/[^A-Z0-9]/g, '').slice(0, 5));
                }}
                placeholder="WEB01"
                maxLength={5}
                className="w-full rounded-xl bg-slate-900 border border-slate-800 px-3 py-2 font-mono text-sm uppercase text-sky-300 outline-none focus:border-sky-500"
              />
            </div>
          </div>

          {/* Priority */}
          <div className="space-y-1">
            <label className="text-[11px] font-semibold text-slate-300">Priority</label>
            <div className="grid grid-cols-4 gap-1.5">
              {PRIORITIES.map((p) => (
                <button
                  key={p.value}
                  type="button"
                  onClick={() => setPriority(p.value)}
                  className={`py-1.5 rounded-lg text-xs font-medium border transition ${
                    priority === p.value
                      ? 'bg-sky-500/20 border-sky-500 text-sky-200'
                      : 'bg-slate-900 border-slate-800 text-slate-400'
                  }`}
                >
                  {p.value}
                </button>
              ))}
            </div>
          </div>

          {/* Workspace Group Picker */}
          {activeHost && (activeHost.workspaces?.length ?? 0) > 0 && (
            <div className="space-y-1.5">
              <label className="text-[11px] font-semibold text-slate-300 flex items-center gap-1.5">
                <Layers className="w-3.5 h-3.5 text-purple-400" /> Workspace Group (optional)
              </label>
              <select
                value={selectedWorkspaceId}
                onChange={(e) => handleSelectWorkspace(e.target.value)}
                className="w-full rounded-xl bg-slate-900 border border-slate-800 px-3 py-2 text-xs text-slate-200 outline-none focus:border-purple-500"
              >
                <option value="">— None (pick repos manually) —</option>
                {activeHost.workspaces.map((ws) => (
                  <option key={ws.id} value={ws.id}>
                    {ws.name} ({ws.repoIds.length} repo{ws.repoIds.length === 1 ? '' : 's'})
                  </option>
                ))}
              </select>
            </div>
          )}

          {/* Repositories Picker */}
          {activeHost && (
            <div className="space-y-2">
              <div className="flex items-center justify-between">
                <label className="text-[11px] font-semibold text-slate-300 flex items-center gap-1.5">
                  <FolderGit2 className="w-3.5 h-3.5 text-sky-400" />
                  Repositories {mode === 'workspace' ? '*' : '(optional)'}
                </label>
                <span className="text-[11px] text-sky-300">
                  {selectedRepoIds.length} selected
                </span>
              </div>

              {(activeHost.repos?.length ?? 0) > 5 && (
                <div className="relative">
                  <Search className="w-3.5 h-3.5 text-slate-500 absolute left-3 top-1/2 -translate-y-1/2" />
                  <input
                    value={repoSearch}
                    onChange={(e) => setRepoSearch(e.target.value)}
                    placeholder="Filter repositories…"
                    className="w-full rounded-lg bg-slate-900 border border-slate-800 pl-8 pr-3 py-1.5 text-xs text-slate-200 outline-none focus:border-sky-500"
                  />
                </div>
              )}

              {filteredRepos.length === 0 ? (
                <div className="rounded-xl border border-slate-800 bg-slate-900/40 p-3 text-xs text-slate-500">
                  No repositories synced from this device.
                </div>
              ) : (
                <div className="max-h-44 overflow-y-auto rounded-xl border border-slate-800 bg-slate-900/40 divide-y divide-slate-800/80">
                  {filteredRepos.map((repo) => {
                    const checked = selectedRepoIds.includes(repo.id);
                    return (
                      <button
                        key={repo.id}
                        type="button"
                        onClick={() => toggleRepo(repo.id)}
                        className={`w-full px-3 py-2 text-left flex items-center justify-between gap-2 transition ${
                          checked ? 'bg-sky-500/10' : 'hover:bg-slate-800/50'
                        }`}
                      >
                        <div className="min-w-0">
                          <div className="font-mono text-xs text-slate-100 truncate">
                            @{repo.name}
                          </div>
                          <div className="text-[10px] text-slate-400 truncate">
                            branch: {repo.baseBranch || 'development'}
                            {repo.relativeGroup ? ` · ${repo.relativeGroup}` : ''}
                          </div>
                        </div>
                        <span
                          className={`w-4 h-4 rounded border flex items-center justify-center shrink-0 ${
                            checked
                              ? 'bg-sky-500 border-sky-500 text-slate-950'
                              : 'border-slate-600 bg-slate-950'
                          }`}
                        >
                          {checked && <Check className="w-3 h-3" />}
                        </span>
                      </button>
                    );
                  })}
                </div>
              )}
            </div>
          )}

          {/* Description */}
          <div className="space-y-1">
            <label className="text-[11px] font-semibold text-slate-300">Description</label>
            <textarea
              rows={3}
              value={description}
              onChange={(e) => setDescription(e.target.value)}
              placeholder="What should the agent do?"
              className="w-full rounded-xl bg-slate-900 border border-slate-800 px-3 py-2 text-xs text-slate-100 outline-none focus:border-sky-500"
            />
          </div>

          {mode === 'workspace' && (
            <label className="flex items-center gap-2 text-xs text-slate-300 cursor-pointer select-none">
              <input
                type="checkbox"
                checked={launchAfterCreate}
                onChange={(e) => setLaunchAfterCreate(e.target.checked)}
                className="accent-sky-500"
              />
              <span>Auto-launch editor on device after provisioning</span>
            </label>
          )}

          {error && (
            <div className="rounded-xl border border-rose-500/40 bg-rose-500/10 px-3 py-2 text-xs text-rose-200">
              {error}
            </div>
          )}

          <div className="flex gap-2 pt-1 pb-2">
            <button
              type="button"
              onClick={onClose}
              className="px-4 py-2.5 rounded-xl bg-slate-900 border border-slate-800 text-xs font-medium text-slate-300"
            >
              Cancel
            </button>
            <button
              type="submit"
              disabled={submitting || !activeHost}
              className={`flex-1 inline-flex items-center justify-center gap-1.5 py-2.5 rounded-xl font-semibold text-xs transition disabled:opacity-40 ${
                mode === 'draft'
                  ? 'bg-amber-500 hover:bg-amber-400 text-slate-950'
                  : 'bg-sky-500 hover:bg-sky-400 text-slate-950'
              }`}
            >
              {submitting && <Loader2 className="w-3.5 h-3.5 animate-spin" />}
              {mode === 'draft' ? 'Save Draft' : 'Create Workspace Task'}
            </button>
          </div>
        </form>
      </div>
    </div>
  );
};
