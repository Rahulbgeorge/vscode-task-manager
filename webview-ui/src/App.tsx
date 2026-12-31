import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertTriangle,
  AtSign,
  Check,
  ChevronDown,
  ChevronRight,
  Clock,
  ExternalLink,
  FileCode2,
  Folder,
  FolderGit2,
  FolderOpen,
  GitPullRequest,
  Layers,
  Loader2,
  Maximize2,
  Play,
  Plus,
  RefreshCw,
  Rocket,
  Search,
  Settings,
  Terminal,
} from 'lucide-react';
import type {
  AppSnapshot,
  CreateTaskPayload,
  EditorChoice,
  ExtensionSettings,
  LifecycleStage,
  MentionItem,
  Priority,
  Task,
  UpdateTaskPayload,
  WorkdocFileKey,
} from '../../src/types';
import {
  DESCRIPTION_PREVIEW_WORDS,
  STAGE_LABELS,
  formatTaskTimestamp,
  getTaskAssociationDisplay,
  truncateWords,
} from '../../src/utils/taskUtils';
import { CreateTaskModal } from './components/CreateTaskModal';
import { ProjectsDrawer } from './components/ProjectsDrawer';
import { SettingsDrawer } from './components/SettingsDrawer';
import {
  ALL_STAGE_FILTER_KEYS,
  StageFilterDropdown,
  type StageFilterKey,
} from './components/StageFilterDropdown';
import {
  NO_WORKSPACE_KEY,
  WorkspaceFilterDropdown,
} from './components/WorkspaceFilterDropdown';
import { TaskDetailDrawer } from './components/TaskDetailDrawer';
import { nextRequestId, postMessage, subscribeMessages, viewMode } from './vscodeApi';

const STAGE_STYLES: Record<LifecycleStage, { bg: string; text: string; dot: string }> = {
  created: { bg: 'rgba(148,163,184,0.16)', text: '#cbd5e1', dot: '#94a3b8' },
  in_progress: { bg: 'rgba(56,189,248,0.16)', text: '#7dd3fc', dot: '#38bdf8' },
  under_completion: { bg: 'rgba(251,191,36,0.16)', text: '#fde68a', dot: '#fbbf24' },
  completed: { bg: 'rgba(52,211,153,0.16)', text: '#6ee7b7', dot: '#34d399' },
  pr_created: { bg: 'rgba(167,139,250,0.16)', text: '#c4b5fd', dot: '#a78bfa' },
  in_production: { bg: 'rgba(16,185,129,0.22)', text: '#6ee7b7', dot: '#10b981' },
  blocked: { bg: 'rgba(248,113,113,0.18)', text: '#fca5a5', dot: '#f87171' },
};

const PRIORITY_COLORS: Record<Priority, string> = {
  P0: '#f87171',
  P1: '#fb923c',
  P2: '#60a5fa',
  P3: '#94a3b8',
};

interface Toast {
  id: number;
  level: 'info' | 'warning' | 'error';
  message: string;
}

export const App: React.FC = () => {
  const [snapshot, setSnapshot] = useState<AppSnapshot | null>(null);
  const [search, setSearch] = useState('');
  const [selectedStages, setSelectedStages] = useState<Set<StageFilterKey>>(
    () => new Set(ALL_STAGE_FILTER_KEYS)
  );
  const [priorityFilter, setPriorityFilter] = useState<Priority | 'all'>('all');
  const [selectedWorkspaceIds, setSelectedWorkspaceIds] = useState<Set<string> | null>(null);
  const [showArchived, setShowArchived] = useState(false);
  const [expandedIds, setExpandedIds] = useState<Set<string>>(new Set());
  const [expandedDescIds, setExpandedDescIds] = useState<Set<string>>(new Set());
  const [executingIds, setExecutingIds] = useState<Set<string>>(new Set());
  const [raisingPrIds, setRaisingPrIds] = useState<Set<string>>(new Set());

  const [createOpen, setCreateOpen] = useState(false);
  const [createSubmitting, setCreateSubmitting] = useState(false);
  const [createError, setCreateError] = useState<string | undefined>();
  const [detailTaskId, setDetailTaskId] = useState<string | null>(null);
  const [settingsOpen, setSettingsOpen] = useState(false);
  const [projectsOpen, setProjectsOpen] = useState(false);
  const [toasts, setToasts] = useState<Toast[]>([]);

  const pendingMentions = useRef(new Map<string, (items: MentionItem[]) => void>());
  const pendingFolders = useRef(new Map<string, (path: string | null) => void>());
  const pendingActions = useRef(new Map<string, (ok: boolean, error?: string, message?: string) => void>());
  const toastSeq = useRef(0);

  const pushToast = useCallback((level: Toast['level'], message: string) => {
    const id = ++toastSeq.current;
    setToasts((prev) => [...prev.slice(-3), { id, level, message }]);
    setTimeout(() => {
      setToasts((prev) => prev.filter((t) => t.id !== id));
    }, 4500);
  }, []);

  useEffect(() => {
    const unsubscribe = subscribeMessages((msg) => {
      switch (msg.type) {
        case 'state':
          setSnapshot(msg.snapshot);
          break;
        case 'mentionsResult': {
          const resolve = pendingMentions.current.get(msg.requestId);
          if (resolve) {
            pendingMentions.current.delete(msg.requestId);
            resolve(msg.items);
          }
          break;
        }
        case 'folderPicked': {
          const resolve = pendingFolders.current.get(msg.requestId);
          if (resolve) {
            pendingFolders.current.delete(msg.requestId);
            resolve(msg.path);
          }
          break;
        }
        case 'actionResult': {
          const cb = pendingActions.current.get(msg.requestId);
          if (cb) {
            pendingActions.current.delete(msg.requestId);
            cb(msg.ok, msg.error, msg.message);
          } else if (msg.ok && msg.message) {
            pushToast('info', msg.message);
          } else if (!msg.ok && msg.error) {
            pushToast('error', msg.error);
          }
          break;
        }
        case 'navigate':
          if (msg.view === 'newTask') {
            setCreateError(undefined);
            setCreateOpen(true);
          } else if (msg.view === 'settings') {
            setSettingsOpen(true);
          } else if (msg.view === 'projects') {
            setProjectsOpen(true);
          }
          break;
        case 'toast':
          pushToast(msg.level, msg.message);
          break;
      }
    });

    postMessage({ type: 'ready' });
    return unsubscribe;
  }, [pushToast]);

  const searchMentions = useCallback((query: string): Promise<MentionItem[]> => {
    const requestId = nextRequestId('mention');
    return new Promise((resolve) => {
      pendingMentions.current.set(requestId, resolve);
      postMessage({ type: 'searchMentions', requestId, query });
      setTimeout(() => {
        if (pendingMentions.current.has(requestId)) {
          pendingMentions.current.delete(requestId);
          resolve([]);
        }
      }, 5000);
    });
  }, []);

  const pickFolder = useCallback(
    (purpose: 'repoRoot' | 'workspacesRoot' | 'customEditor' | 'existingFolder'): Promise<string | null> => {
      const requestId = nextRequestId('folder');
      return new Promise((resolve) => {
        pendingFolders.current.set(requestId, resolve);
        postMessage({ type: 'pickFolder', requestId, purpose });
      });
    },
    []
  );

  const handleCreateTask = useCallback(
    (payload: CreateTaskPayload) => {
      const requestId = nextRequestId(payload.isDraft ? 'draft' : 'create');
      setCreateSubmitting(true);
      setCreateError(undefined);
      pendingActions.current.set(requestId, (ok, error, message) => {
        setCreateSubmitting(false);
        if (ok) {
          setCreateOpen(false);
          if (message) pushToast('info', message);
        } else {
          setCreateError(error || (payload.isDraft ? 'Failed to save draft.' : 'Failed to create task.'));
        }
      });
      if (payload.isDraft) {
        postMessage({ type: 'createDraft', requestId, payload });
      } else {
        postMessage({ type: 'createTask', requestId, payload });
      }
    },
    [pushToast]
  );

  const handleExecuteTask = useCallback(
    (taskId: string, withCli = false, editorOverride?: EditorChoice) => {
      const requestId = nextRequestId('exec');
      setExecutingIds((prev) => new Set(prev).add(taskId));
      pendingActions.current.set(requestId, (ok, error, message) => {
        setExecutingIds((prev) => {
          const next = new Set(prev);
          next.delete(taskId);
          return next;
        });
        if (ok && message) pushToast('info', message);
        else if (!ok && error) pushToast('error', error);
      });
      postMessage({ type: 'executeTask', requestId, taskId, withCli, editorOverride });
    },
    [pushToast]
  );

  const handleRaisePullRequest = useCallback(
    (taskId: string) => {
      const requestId = nextRequestId('pr');
      setRaisingPrIds((prev) => new Set(prev).add(taskId));
      pendingActions.current.set(requestId, (ok, error, message) => {
        setRaisingPrIds((prev) => {
          const next = new Set(prev);
          next.delete(taskId);
          return next;
        });
        if (ok && message) pushToast('info', message);
        else if (!ok && error) pushToast('error', error);
      });
      postMessage({ type: 'raisePullRequest', requestId, taskId });
    },
    [pushToast]
  );

  const handleUpdateTask = useCallback((payload: UpdateTaskPayload) => {
    postMessage({ type: 'updateTask', requestId: nextRequestId('upd'), payload });
  }, []);

  const handleDeleteTask = useCallback((taskId: string, removeWorktrees: boolean) => {
    postMessage({ type: 'deleteTask', requestId: nextRequestId('del'), taskId, removeWorktrees });
  }, []);

  const handleLaunchTask = useCallback((taskId: string, withCli: boolean, editorOverride?: EditorChoice) => {
    postMessage({ type: 'launchTask', requestId: nextRequestId('launch'), taskId, withCli, editorOverride });
  }, []);

  const handleOpenWorkdocFile = useCallback((taskId: string, file: WorkdocFileKey) => {
    postMessage({ type: 'openWorkdocFile', taskId, file });
  }, []);

  const handleOpenWorkdocFolder = useCallback((taskId: string) => {
    postMessage({ type: 'openWorkdocFolder', taskId });
  }, []);

  const handleCopyPrompt = useCallback((taskId: string) => {
    postMessage({ type: 'copyStarterPrompt', taskId });
  }, []);

  const handleResync = useCallback((taskId: string) => {
    postMessage({ type: 'resyncTaskStatus', taskId });
  }, []);

  const handleSaveSettings = useCallback((partial: Partial<ExtensionSettings>) => {
    postMessage({ type: 'saveSettings', requestId: nextRequestId('settings'), settings: partial });
  }, []);

  const toggleExpand = (id: string) => {
    setExpandedIds((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  };

  const toggleDescExpand = (id: string) => {
    setExpandedDescIds((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  };

  const activeTasks = useMemo(() => (snapshot?.tasks ?? []).filter((t) => !t.archived), [snapshot]);

  const counts = useMemo(() => {
    const map: Record<string, number> = {
      total: activeTasks.length,
      draft: 0,
      created: 0,
      in_progress: 0,
      under_completion: 0,
      completed: 0,
      pr_created: 0,
      in_production: 0,
      blocked: 0,
    };
    for (const t of activeTasks) {
      if (t.isDraft) map.draft += 1;
      map[t.stage] = (map[t.stage] || 0) + 1;
    }
    return map;
  }, [activeTasks]);

  const workspaceCounts = useMemo(() => {
    const map: Record<string, number> = { [NO_WORKSPACE_KEY]: 0 };
    const source = showArchived ? (snapshot?.tasks ?? []) : activeTasks;
    for (const t of source) {
      const key = t.projectId || NO_WORKSPACE_KEY;
      map[key] = (map[key] || 0) + 1;
    }
    return map;
  }, [activeTasks, showArchived, snapshot]);

  const filteredTasks = useMemo(() => {
    if (!snapshot) return [];
    const q = search.trim().toLowerCase();
    return snapshot.tasks.filter((t) => {
      if (!showArchived && t.archived) return false;
      if (t.isDraft) {
        if (!selectedStages.has('draft')) return false;
      } else if (!selectedStages.has(t.stage)) {
        return false;
      }
      if (priorityFilter !== 'all' && t.priority !== priorityFilter) return false;
      if (selectedWorkspaceIds !== null) {
        const wsKey = t.projectId || NO_WORKSPACE_KEY;
        if (!selectedWorkspaceIds.has(wsKey)) return false;
      }
      if (!q) return true;
      const inRepos = t.repos.some((r) => r.name.toLowerCase().includes(q));
      return (
        t.code.toLowerCase().includes(q) ||
        t.title.toLowerCase().includes(q) ||
        t.description.toLowerCase().includes(q) ||
        inRepos
      );
    });
  }, [snapshot, search, selectedStages, priorityFilter, selectedWorkspaceIds, showArchived]);

  const detailTask: Task | undefined = useMemo(
    () => (detailTaskId ? snapshot?.tasks.find((t) => t.id === detailTaskId) : undefined),
    [detailTaskId, snapshot]
  );

  if (!snapshot) {
    return (
      <div className="flex items-center justify-center min-h-screen text-xs" style={{ color: 'var(--fg-muted)' }}>
        Loading AI Task Manager…
      </div>
    );
  }

  const isSidebar = viewMode === 'sidebar';

  return (
    <div className={`min-h-screen flex flex-col ${isSidebar ? 'px-2.5 py-2.5' : 'max-w-7xl mx-auto px-5 py-5'}`}>
      {/* Top Header */}
      <header className="flex flex-wrap items-center justify-between gap-2 pb-3 mb-3 border-b" style={{ borderColor: 'var(--border)' }}>
        <div className="flex items-center gap-2.5 min-w-0">
          <div
            className="w-7 h-7 rounded-lg flex items-center justify-center shrink-0"
            style={{ background: 'linear-gradient(135deg, #2563eb, #0ea5e9)' }}
          >
            <Check className="w-4 h-4 text-white stroke-[2.5]" />
          </div>
          <div className="min-w-0">
            <h1 className="text-sm font-semibold leading-tight truncate">AI Task Manager</h1>
            {!isSidebar && (
              <div className="flex items-center gap-2 text-[11px]" style={{ color: 'var(--fg-muted)' }}>
                <span>{snapshot.repos.length} repos discovered across {snapshot.settings.repoRoots.length} folder space{snapshot.settings.repoRoots.length === 1 ? '' : 's'}</span>
                <span>·</span>
                <span>
                  Editor: {snapshot.effectiveEditor?.label ?? snapshot.settings.editor}
                  {snapshot.effectiveEditor?.source === 'auto' ? ' (auto)' : ''}
                </span>
              </div>
            )}
          </div>
        </div>

        <div className="flex items-center gap-1.5">
          {isSidebar && (
            <button
              type="button"
              onClick={() => postMessage({ type: 'openDashboard' })}
              className="p-1.5 rounded-md border hover:bg-white/5"
              style={{ borderColor: 'var(--border)' }}
              title="Open Full Dashboard"
            >
              <Maximize2 className="w-3.5 h-3.5" />
            </button>
          )}
          <button
            type="button"
            onClick={() => postMessage({ type: 'rescanRepos' })}
            className="p-1.5 rounded-md border hover:bg-white/5"
            style={{ borderColor: 'var(--border)' }}
            title="Rescan repo folder spaces"
            disabled={snapshot.scanning}
          >
            <RefreshCw className={`w-3.5 h-3.5 ${snapshot.scanning ? 'animate-spin' : ''}`} />
          </button>
          <button
            type="button"
            onClick={() => setProjectsOpen(true)}
            className="inline-flex items-center gap-1.5 px-2 py-1.5 rounded-md border text-xs hover:bg-white/5"
            style={{ borderColor: 'var(--border)' }}
            title="Manage Workspace Groups (repo bundles)"
          >
            <Layers className="w-3.5 h-3.5 text-purple-300" />
            {!isSidebar && 'Workspaces'}
          </button>
          <button
            type="button"
            onClick={() => setSettingsOpen(true)}
            className="inline-flex items-center gap-1.5 px-2 py-1.5 rounded-md border text-xs hover:bg-white/5"
            style={{ borderColor: 'var(--border)' }}
            title="Settings & Repo Folder Spaces"
          >
            <Settings className="w-3.5 h-3.5" />
            {!isSidebar && 'Settings'}
          </button>
          <button
            type="button"
            onClick={() => {
              setCreateError(undefined);
              setCreateOpen(true);
            }}
            className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-md text-xs font-medium transition-opacity hover:opacity-90"
            style={{ background: 'var(--accent)', color: 'var(--accent-fg)' }}
          >
            <Plus className="w-3.5 h-3.5" />
            {isSidebar ? 'New' : 'New Task'}
          </button>
        </div>
      </header>

      {/* Onboarding hint if no folder spaces configured */}
      {snapshot.settings.repoRoots.length === 0 && (
        <div
          className="mb-3 rounded-lg border px-3 py-2.5 flex items-center justify-between gap-2 text-xs"
          style={{
            background: 'rgba(56,189,248,0.08)',
            borderColor: 'rgba(56,189,248,0.35)',
          }}
        >
          <div className="min-w-0">
            <div className="font-medium text-sky-300">Connect your repo folder spaces</div>
            <div className="text-[11px]" style={{ color: 'var(--fg-muted)' }}>
              Add parent directories in Settings to enable instant <code>@repo_name</code> autocomplete.
            </div>
          </div>
          <button
            type="button"
            onClick={() => setSettingsOpen(true)}
            className="px-2.5 py-1 rounded bg-sky-500/20 hover:bg-sky-500/30 text-sky-200 font-medium shrink-0"
          >
            Configure
          </button>
        </div>
      )}

      {/* Overview KPI Strip (Dashboard mode) */}
      {!isSidebar && (
        <section className="grid grid-cols-2 sm:grid-cols-4 lg:grid-cols-8 gap-2 mb-4">
          {[
            { key: 'all' as const, label: 'Total', value: counts.total, color: '#e5e7eb' },
            { key: 'draft' as const, label: 'Drafts', value: counts.draft, color: '#fbbf24' },
            { key: 'in_progress' as const, label: 'In Progress', value: counts.in_progress, color: '#38bdf8' },
            { key: 'under_completion' as const, label: 'Completed Coding', value: counts.under_completion, color: '#f59e0b' },
            { key: 'pr_created' as const, label: 'PR Created', value: counts.pr_created, color: '#a78bfa' },
            { key: 'completed' as const, label: 'Completed', value: counts.completed, color: '#34d399' },
            { key: 'in_production' as const, label: 'In Production', value: counts.in_production, color: '#10b981' },
            { key: 'blocked' as const, label: 'Blocked', value: counts.blocked, color: '#f87171' },
          ].map((card) => {
            const allSelected = selectedStages.size === ALL_STAGE_FILTER_KEYS.length;
            const active = card.key === 'all'
              ? allSelected
              : !allSelected && selectedStages.has(card.key);
            return (
              <button
                key={card.key}
                type="button"
                onClick={() => {
                  if (card.key === 'all') {
                    setSelectedStages(new Set(ALL_STAGE_FILTER_KEYS));
                  } else if (selectedStages.size === 1 && selectedStages.has(card.key)) {
                    setSelectedStages(new Set(ALL_STAGE_FILTER_KEYS));
                  } else {
                    setSelectedStages(new Set([card.key]));
                  }
                }}
                className="rounded-lg border px-3 py-2.5 text-left transition-all hover:bg-white/5"
                style={{
                  background: active ? 'rgba(56,189,248,0.1)' : 'var(--bg-card)',
                  borderColor: active ? 'var(--border-strong)' : 'var(--border)',
                }}
              >
                <div className="text-[11px] truncate" style={{ color: 'var(--fg-muted)' }}>
                  {card.label}
                </div>
                <div className="text-xl font-semibold mt-0.5 tabular-nums" style={{ color: card.color }}>
                  {card.value}
                </div>
              </button>
            );
          })}
        </section>
      )}

      {/* Search & Filters */}
      <div className="flex flex-wrap items-center gap-2 mb-3">
        <div className="relative flex-1 min-w-[160px]">
          <Search
            className="w-3.5 h-3.5 absolute left-2.5 top-1/2 -translate-y-1/2 pointer-events-none"
            style={{ color: 'var(--fg-muted)' }}
          />
          <input
            type="text"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder="Search code, title, @repo..."
            className="w-full pl-8 pr-3 py-1.5 text-xs"
          />
        </div>

        <select
          value={priorityFilter}
          onChange={(e) => setPriorityFilter(e.target.value as Priority | 'all')}
          className="px-2 py-1.5 text-xs"
        >
          <option value="all">All Priorities</option>
          <option value="P0">P0 · Critical</option>
          <option value="P1">P1 · High</option>
          <option value="P2">P2 · Medium</option>
          <option value="P3">P3 · Low</option>
        </select>

        <StageFilterDropdown
          selectedStages={selectedStages}
          onChange={setSelectedStages}
          counts={counts}
          stageStyles={STAGE_STYLES}
        />

        <WorkspaceFilterDropdown
          projects={snapshot.projects}
          selectedWorkspaceIds={selectedWorkspaceIds}
          onChange={setSelectedWorkspaceIds}
          counts={workspaceCounts}
        />

        {!isSidebar && (
          <label className="inline-flex items-center gap-1.5 text-[11px] cursor-pointer ml-auto" style={{ color: 'var(--fg-muted)' }}>
            <input
              type="checkbox"
              checked={showArchived}
              onChange={(e) => setShowArchived(e.target.checked)}
            />
            Show archived
          </label>
        )}
      </div>

      {/* Checklist Task List */}
      <main className="flex-1 space-y-2">
        {filteredTasks.length === 0 ? (
          <div
            className="rounded-xl border border-dashed px-6 py-12 text-center"
            style={{ borderColor: 'var(--border)' }}
          >
            <div className="text-sm font-medium mb-1">
              {snapshot.tasks.length === 0 ? 'No tasks yet' : 'No tasks match your filters'}
            </div>
            <p className="text-xs mb-4" style={{ color: 'var(--fg-muted)' }}>
              {snapshot.tasks.length === 0
                ? 'Create a task to spin up isolated repo worktrees, a workdoc/ space, and launch your editor.'
                : 'Try clearing your search or changing the stage, priority, or workspace filter.'}
            </p>
            {snapshot.tasks.length > 0 && (
              <button
                type="button"
                onClick={() => {
                  setSearch('');
                  setPriorityFilter('all');
                  setSelectedStages(new Set(ALL_STAGE_FILTER_KEYS));
                  setSelectedWorkspaceIds(null);
                }}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-md border text-xs font-medium hover:bg-white/5"
                style={{ borderColor: 'var(--border)' }}
              >
                Reset Filters
              </button>
            )}
            {snapshot.tasks.length === 0 && (
              <button
                type="button"
                onClick={() => {
                  setCreateError(undefined);
                  setCreateOpen(true);
                }}
                className="inline-flex items-center gap-1.5 px-3.5 py-1.5 rounded-md text-xs font-medium"
                style={{ background: 'var(--accent)', color: 'var(--accent-fg)' }}
              >
                <Plus className="w-3.5 h-3.5" />
                Create First Task
              </button>
            )}
          </div>
        ) : (
          filteredTasks.map((task) => {
            const expanded = expandedIds.has(task.id);
            const descExpanded = expandedDescIds.has(task.id);
            const stageStyle = STAGE_STYLES[task.stage];
            const projectName = task.projectId
              ? snapshot.projects.find((p) => p.id === task.projectId)?.name
              : undefined;
            const isStandalone = task.repos.length === 0;
            const association = getTaskAssociationDisplay({
              workspaceName: projectName,
              repoNames: task.repos.map((r) => r.name),
            });
            const statusTimestampIso = task.lastSyncedAt || task.updatedAt || task.createdAt;
            const statusTimestamp = formatTaskTimestamp(statusTimestampIso);
            const createdTimestamp = formatTaskTimestamp(task.createdAt);
            const descPreview = truncateWords(task.description || '', DESCRIPTION_PREVIEW_WORDS);

            return (
              <div
                key={task.id}
                className="rounded-lg border transition-colors"
                style={{
                  background: 'var(--bg-card)',
                  borderColor: task.syncError ? 'rgba(248,113,113,0.45)' : 'var(--border)',
                  opacity: task.archived ? 0.65 : 1,
                }}
              >
                <div className="flex items-start gap-2.5 px-3 py-2.5">
                  {/* Checkbox */}
                  <button
                    type="button"
                    onClick={() => handleUpdateTask({ id: task.id, checked: !task.checked })}
                    className="mt-0.5 w-4 h-4 rounded border flex items-center justify-center shrink-0 transition-colors"
                    style={{
                      borderColor: task.checked ? '#34d399' : 'var(--border)',
                      background: task.checked ? '#34d399' : 'transparent',
                    }}
                    title={task.checked ? 'Mark incomplete' : 'Mark completed'}
                  >
                    {task.checked && <Check className="w-3 h-3 text-slate-950 stroke-[3]" />}
                  </button>

                  {/* Content */}
                  <div className="flex-1 min-w-0">
                    <div className="flex flex-wrap items-center gap-2">
                      <button
                        type="button"
                        onClick={() => toggleExpand(task.id)}
                        className="inline-flex items-center gap-1 min-w-0 text-left group"
                      >
                        {expanded ? (
                          <ChevronDown className="w-3.5 h-3.5 shrink-0" style={{ color: 'var(--fg-muted)' }} />
                        ) : (
                          <ChevronRight className="w-3.5 h-3.5 shrink-0" style={{ color: 'var(--fg-muted)' }} />
                        )}
                        <span className="font-mono text-[10.5px] font-semibold px-1.5 py-0.5 rounded bg-sky-500/15 text-sky-300 border border-sky-500/30 shrink-0">
                          {task.code}
                        </span>
                        <span
                          className={`text-[13px] font-medium truncate group-hover:text-sky-300 transition-colors ${
                            task.checked ? 'line-through opacity-70' : ''
                          }`}
                        >
                          {task.title}
                        </span>
                      </button>

                      {/* Stage / Draft pill */}
                      {task.isDraft ? (
                        <span
                          className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[10.5px] font-medium shrink-0 border"
                          style={{
                            background: 'rgba(251,191,36,0.12)',
                            color: '#fde68a',
                            borderColor: 'rgba(251,191,36,0.35)',
                          }}
                        >
                          <Clock className="w-3 h-3" />
                          Draft · Delayed
                        </span>
                      ) : (
                        <span
                          className="inline-flex items-center gap-1.5 px-2 py-0.5 rounded-full text-[10.5px] font-medium shrink-0"
                          style={{ background: stageStyle.bg, color: stageStyle.text }}
                        >
                          <span className="w-1.5 h-1.5 rounded-full" style={{ background: stageStyle.dot }} />
                          {STAGE_LABELS[task.stage]}
                        </span>
                      )}

                      {statusTimestamp && (
                        <span
                          className="inline-flex items-center gap-1 text-[10.5px] shrink-0"
                          style={{ color: 'var(--fg-muted)' }}
                          title={`Status updated: ${new Date(statusTimestampIso).toLocaleString()}${createdTimestamp ? `\nCreated: ${new Date(task.createdAt).toLocaleString()}` : ''}`}
                        >
                          <Clock className="w-3 h-3 opacity-75" />
                          {statusTimestamp}
                        </span>
                      )}

                      {task.syncError && (
                        <span className="inline-flex items-center gap-1 text-[10.5px] text-red-400" title={task.syncError}>
                          <AlertTriangle className="w-3.5 h-3.5" />
                          Sync Error
                        </span>
                      )}
                    </div>

                    {/* Meta row: Workspace first, else list of repo names */}
                    <div className="flex flex-wrap items-center gap-x-3 gap-y-1 mt-1.5 text-[11px]" style={{ color: 'var(--fg-muted)' }}>
                      {association.kind === 'workspace' && (
                        <span
                          className="inline-flex items-center gap-1 text-purple-300"
                          title={task.repos.length > 0 ? `Repos: ${task.repos.map((r) => r.name).join(', ')}` : 'Workspace group'}
                        >
                          <Layers className="w-3 h-3 text-purple-400" />
                          {association.label}
                        </span>
                      )}
                      {association.kind === 'repos' && (
                        <span className="inline-flex items-center gap-1">
                          <FolderGit2 className="w-3 h-3" />
                          {association.label}
                        </span>
                      )}
                      {association.kind === 'none' && (
                        <span className="inline-flex items-center gap-1 opacity-75">
                          <FolderGit2 className="w-3 h-3" />
                          No repo
                        </span>
                      )}
                      {task.attachments.length > 0 && (
                        <span className="inline-flex items-center gap-1">
                          <AtSign className="w-3 h-3" />
                          {task.attachments.length}
                        </span>
                      )}
                      {task.prUrls.length > 0 && (
                        <span className="inline-flex items-center gap-1 text-purple-300">
                          <ExternalLink className="w-3 h-3" />
                          {task.prUrls.length} PR{task.prUrls.length === 1 ? '' : 's'}
                        </span>
                      )}
                      {!isSidebar && task.statusSummary && (
                        <span className="truncate max-w-md opacity-85">— {task.statusSummary}</span>
                      )}
                    </div>

                    {/* Description preview with More / Show less toggle (>100 words) */}
                    {task.description && (
                      <div className="mt-1.5 text-xs leading-relaxed" style={{ color: 'var(--fg)', opacity: 0.9 }}>
                        <p className="whitespace-pre-wrap break-words">
                          {descExpanded || !descPreview.isTruncated ? task.description.trim() : descPreview.text}
                        </p>
                        {descPreview.isTruncated && (
                          <button
                            type="button"
                            onClick={() => toggleDescExpand(task.id)}
                            className="mt-1 text-[11px] font-medium text-sky-400 hover:text-sky-300 hover:underline"
                          >
                            {descExpanded ? 'Show less' : `More (${descPreview.wordCount} words)`}
                          </button>
                        )}
                      </div>
                    )}

                    {/* Thin Progress bar */}
                    <div className="mt-2 h-1 w-full rounded-full overflow-hidden" style={{ background: 'rgba(148,163,184,0.12)' }}>
                      <div
                        className="h-full rounded-full transition-all duration-300"
                        style={{
                          width: `${task.progressPercent}%`,
                          background: stageStyle.dot,
                        }}
                      />
                    </div>

                    {/* Expanded details */}
                    {expanded && (
                      <div className="mt-2.5 pt-2.5 border-t space-y-2 text-xs" style={{ borderColor: 'var(--border)' }}>
                        <div className="flex flex-wrap gap-x-4 gap-y-1 text-[11px]" style={{ color: 'var(--fg-muted)' }}>
                          {createdTimestamp && <span>Created: {createdTimestamp}</span>}
                          {statusTimestamp && <span>Updated: {statusTimestamp}</span>}
                          {association.kind === 'workspace' && task.repos.length > 0 && (
                            <span>Repos: {task.repos.map((r) => r.name).join(', ')}</span>
                          )}
                        </div>
                        {!task.description && (
                          <p className="italic" style={{ color: 'var(--fg-muted)' }}>
                            No description provided.
                          </p>
                        )}
                        {task.attachments.length > 0 && (
                          <div className="flex flex-wrap gap-1.5">
                            {task.attachments.map((att) => (
                              <span
                                key={att.id}
                                className="inline-flex items-center gap-1 px-2 py-0.5 rounded border text-[10.5px]"
                                style={{ borderColor: 'var(--border)', background: 'var(--bg-elevated)' }}
                              >
                                {att.kind === 'folder' && <Folder className="w-3 h-3 text-amber-400" />}
                                {att.kind === 'file' && <FileCode2 className="w-3 h-3 text-emerald-400" />}
                                {att.kind === 'repo' && <FolderGit2 className="w-3 h-3 text-sky-400" />}
                                {att.kind === 'project' && <Layers className="w-3 h-3 text-purple-400" />}
                                @{att.label}
                              </span>
                            ))}
                          </div>
                        )}
                      </div>
                    )}
                  </div>

                  {/* Right Controls */}
                  <div className="flex items-center gap-1.5 shrink-0">
                    <select
                      value={task.priority}
                      onChange={(e) => handleUpdateTask({ id: task.id, priority: e.target.value as Priority })}
                      className="px-1.5 py-1 text-[11px] font-semibold"
                      style={{ color: PRIORITY_COLORS[task.priority] }}
                      title="Priority"
                    >
                      <option value="P0">P0</option>
                      <option value="P1">P1</option>
                      <option value="P2">P2</option>
                      <option value="P3">P3</option>
                    </select>

                    {task.isDraft ? (
                      <button
                        type="button"
                        disabled={executingIds.has(task.id)}
                        onClick={() => handleExecuteTask(task.id, Boolean(snapshot.settings.launchCommand))}
                        className="inline-flex items-center gap-1 px-2 py-1 rounded text-[11px] font-medium bg-emerald-600 hover:bg-emerald-500 text-white disabled:opacity-60 transition-colors"
                        title="Provision workspace and execute task now"
                      >
                        {executingIds.has(task.id) ? (
                          <Loader2 className="w-3 h-3 animate-spin" />
                        ) : (
                          <Play className="w-3 h-3" />
                        )}
                        {isSidebar ? 'Run' : 'Execute Task'}
                      </button>
                    ) : isStandalone ? (
                      !task.checked && (
                        <button
                          type="button"
                          onClick={() => handleUpdateTask({ id: task.id, stage: 'completed', checked: true })}
                          className="inline-flex items-center gap-1 px-2 py-1 rounded text-[11px] font-medium bg-emerald-600 hover:bg-emerald-500 text-white transition-colors"
                          title="Mark task as completed"
                        >
                          <Check className="w-3 h-3" />
                          {isSidebar ? 'Done' : 'Complete'}
                        </button>
                      )
                    ) : (
                      <>
                        {task.stage === 'under_completion' && (
                          <button
                            type="button"
                            disabled={raisingPrIds.has(task.id)}
                            onClick={() => handleRaisePullRequest(task.id)}
                            className="inline-flex items-center gap-1 px-2 py-1 rounded text-[11px] font-medium bg-violet-600 hover:bg-violet-500 text-white disabled:opacity-60 transition-colors"
                            title="Commit changes, pull latest base branch, check conflicts, push, and raise PR"
                          >
                            {raisingPrIds.has(task.id) ? (
                              <Loader2 className="w-3 h-3 animate-spin" />
                            ) : (
                              <GitPullRequest className="w-3 h-3" />
                            )}
                            {isSidebar ? 'PR' : 'Raise PR'}
                          </button>
                        )}

                        {task.stage === 'pr_created' && (
                          <button
                            type="button"
                            onClick={() => handleUpdateTask({ id: task.id, stage: 'completed', checked: true })}
                            className="inline-flex items-center gap-1 px-2 py-1 rounded text-[11px] font-medium bg-emerald-600 hover:bg-emerald-500 text-white transition-colors"
                            title="Mark task as completed"
                          >
                            <Check className="w-3 h-3" />
                            {isSidebar ? 'Done' : 'Complete'}
                          </button>
                        )}

                        <button
                          type="button"
                          onClick={() => handleLaunchTask(task.id, false)}
                          className="p-1.5 rounded border hover:bg-white/10"
                          style={{ borderColor: 'var(--border)' }}
                          title={`Open in ${snapshot.effectiveEditor?.label ?? snapshot.settings.editor}`}
                        >
                          <Rocket className="w-3.5 h-3.5 text-sky-400" />
                        </button>

                        {!isSidebar && (snapshot.effectiveEditor?.id ?? snapshot.settings.editor) !== 'antigravity' && (
                          <button
                            type="button"
                            onClick={() => handleLaunchTask(task.id, false, 'antigravity')}
                            className="px-1.5 py-1 rounded border text-[10.5px] font-medium text-sky-300 hover:bg-white/10"
                            style={{ borderColor: 'var(--border)' }}
                            title="Open in Antigravity IDE"
                          >
                            AGY
                          </button>
                        )}

                        {!isSidebar && snapshot.settings.launchCommand && (
                          <button
                            type="button"
                            onClick={() => handleLaunchTask(task.id, true)}
                            className="p-1.5 rounded border hover:bg-white/10"
                            style={{ borderColor: 'var(--border)' }}
                            title={`Launch ${snapshot.settings.launchCommand === 'claude' ? 'Claude Code' : snapshot.settings.launchCommand}`}
                          >
                            <Terminal className="w-3.5 h-3.5 text-emerald-400" />
                          </button>
                        )}

                        {!isSidebar && (
                          <button
                            type="button"
                            onClick={() => handleOpenWorkdocFile(task.id, 'status.json')}
                            className="p-1.5 rounded border hover:bg-white/10"
                            style={{ borderColor: 'var(--border)' }}
                            title="Open workdoc/status.json"
                          >
                            <FolderOpen className="w-3.5 h-3.5" />
                          </button>
                        )}
                      </>
                    )}

                    <button
                      type="button"
                      onClick={() => setDetailTaskId(task.id)}
                      className="px-2 py-1 rounded border text-[11px] hover:bg-white/10"
                      style={{ borderColor: 'var(--border)' }}
                    >
                      Details
                    </button>
                  </div>
                </div>
              </div>
            );
          })
        )}
      </main>

      {/* Modals & Drawers */}
      {createOpen && (
        <CreateTaskModal
          tasks={snapshot.tasks}
          repos={snapshot.repos}
          projects={snapshot.projects}
          branchOverrides={snapshot.branchOverrides}
          settings={snapshot.settings}
          effectiveEditor={snapshot.effectiveEditor}
          submitting={createSubmitting}
          error={createError}
          onSearchMentions={searchMentions}
          onPickFolder={pickFolder}
          onSubmit={handleCreateTask}
          onOpenSettings={() => setSettingsOpen(true)}
          onOpenProjects={() => setProjectsOpen(true)}
          onClose={() => setCreateOpen(false)}
        />
      )}

      {detailTask && (
        <TaskDetailDrawer
          task={detailTask}
          settings={snapshot.settings}
          effectiveEditor={snapshot.effectiveEditor}
          executing={executingIds.has(detailTask.id)}
          raisingPr={raisingPrIds.has(detailTask.id)}
          onUpdate={handleUpdateTask}
          onExecute={handleExecuteTask}
          onRaisePr={handleRaisePullRequest}
          onLaunch={handleLaunchTask}
          onOpenWorkdocFile={handleOpenWorkdocFile}
          onOpenWorkdocFolder={handleOpenWorkdocFolder}
          onCopyPrompt={handleCopyPrompt}
          onResync={handleResync}
          onDelete={handleDeleteTask}
          onClose={() => setDetailTaskId(null)}
        />
      )}

      {settingsOpen && (
        <SettingsDrawer
          settings={snapshot.settings}
          detectedEditor={snapshot.detectedEditor}
          effectiveEditor={snapshot.effectiveEditor}
          repos={snapshot.repos}
          rootSummaries={snapshot.rootSummaries}
          branchOverrides={snapshot.branchOverrides}
          scanning={snapshot.scanning}
          lastScanAt={snapshot.lastScanAt}
          onSaveSettings={handleSaveSettings}
          onRescanRepos={() => postMessage({ type: 'rescanRepos' })}
          onPickFolder={pickFolder}
          onSetBranchOverride={(repoId, branch) => postMessage({ type: 'setRepoBranchOverride', repoId, branch })}
          onClose={() => setSettingsOpen(false)}
        />
      )}

      {projectsOpen && (
        <ProjectsDrawer
          projects={snapshot.projects}
          repos={snapshot.repos}
          firebaseEnabled={snapshot.settings.firebase.enabled}
          onSaveProject={(project) => postMessage({ type: 'saveProject', requestId: nextRequestId('proj'), project })}
          onDeleteProject={(projectId) => postMessage({ type: 'deleteProject', requestId: nextRequestId('delproj'), projectId })}
          onClose={() => setProjectsOpen(false)}
        />
      )}

      {/* Toasts */}
      {toasts.length > 0 && (
        <div className="fixed bottom-4 right-4 z-50 flex flex-col gap-2 max-w-sm">
          {toasts.map((t) => (
            <div
              key={t.id}
              className="px-3 py-2 rounded-lg border shadow-lg text-xs"
              style={{
                background: 'var(--bg-card)',
                borderColor:
                  t.level === 'error'
                    ? 'rgba(248,113,113,0.5)'
                    : t.level === 'warning'
                      ? 'rgba(251,191,36,0.5)'
                      : 'var(--border-strong)',
              }}
            >
              {t.message}
            </div>
          ))}
        </div>
      )}
    </div>
  );
};
