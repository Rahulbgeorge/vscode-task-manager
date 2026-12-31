import React, { useEffect, useMemo, useState } from 'react';
import { onAuthStateChanged, signInWithPopup, signOut, type User } from 'firebase/auth';
import {
  collection,
  doc,
  onSnapshot,
  orderBy,
  query,
  setDoc,
  updateDoc,
} from 'firebase/firestore';
import {
  AlertTriangle,
  ArrowLeft,
  Bell,
  BookOpen,
  CheckCircle2,
  Edit3,
  ExternalLink,
  Eye,
  FileText,
  Laptop,
  LogOut,
  MessageSquare,
  Play,
  Plus,
  Save,
  Send,
} from 'lucide-react';
import {
  CreateTaskSheet,
  type HostDevice,
  type RemoteTaskRequest,
} from './CreateTaskSheet';
import {
  AttachmentStrip,
  ImageDropButton,
  ImageLightbox,
  extractImageAttachments,
  type ReplyAttachment,
} from './ImageAttachmentInput';
import { MarkdownPreview } from './MarkdownPreview';
import {
  ALL_STAGES,
  StageFilterDropdown,
  type LifecycleStage,
} from './StageFilterDropdown';
import {
  NO_WORKSPACE_KEY,
  WorkspaceFilterDropdown,
  type WorkspaceOption,
} from './WorkspaceFilterDropdown';
import {
  auth,
  db,
  getOrCreateDeviceId,
  googleProvider,
  isFirebaseConfigured,
  registerAndroidPushToken,
} from './firebase';

interface PlanExecutionState {
  status: 'approved' | 'changes_requested';
  feedback?: string;
  updatedAt: string;
  source: 'phone' | 'local';
}

interface WorkspaceGroupRepo {
  id: string;
  name: string;
  baseBranch: string;
  remoteName?: string;
  localPath?: string;
}

interface SyncedWorkspaceGroup {
  id: string;
  name: string;
  description?: string;
  repoIds: string[];
  repoNames: string[];
  repos: WorkspaceGroupRepo[];
  createdAt: string;
  updatedAt: string;
  lastSyncedAt: string;
}

interface SyncedTask {
  code: string;
  title: string;
  descriptionSummary: string;
  priority: 'P0' | 'P1' | 'P2' | 'P3';
  stage: LifecycleStage;
  checked: boolean;
  progressPercent: number;
  statusSummary: string;
  repoNames: string[];
  branchName: string;
  projectId?: string;
  workspaceGroupName?: string;
  hostDeviceId?: string;
  hostDeviceName?: string;
  isDraft?: boolean;
  prUrls: string[];
  blockers: string[];
  waitingForReply: boolean;
  openQuestionCount: number;
  lastAgentMessage?: string;
  taskContent?: string;
  taskUpdatedAt?: string;
  planContent?: string;
  planUpdatedAt?: string;
  planExecution?: PlanExecutionState;
  archived: boolean;
  updatedAt: string;
}

interface QuestionOption {
  id: string;
  label: string;
  description?: string;
}

interface AgentQuestion {
  id: string;
  taskCode: string;
  type: 'text' | 'single_choice' | 'multi_choice' | 'approval';
  prompt: string;
  contextSummary?: string;
  options?: QuestionOption[];
  priority: 'normal' | 'high' | 'urgent';
  status: 'pending' | 'answered' | 'cancelled';
  response?: {
    selectedOptionIds?: string[];
    approved?: boolean;
    text?: string;
    attachments?: ReplyAttachment[];
    attachmentPaths?: string[];
    source: 'phone' | 'local';
    answeredAt: string;
  };
  createdAt: string;
}

interface TaskEvent {
  id: string;
  kind: string;
  title: string;
  body?: string;
  actor: string;
  createdAt: string;
}

const STAGE_BADGE: Record<LifecycleStage, string> = {
  created: 'bg-slate-800 text-slate-300',
  in_progress: 'bg-sky-500/20 text-sky-300',
  under_completion: 'bg-indigo-500/20 text-indigo-300',
  completed: 'bg-emerald-500/20 text-emerald-300',
  pr_created: 'bg-violet-500/20 text-violet-300',
  in_production: 'bg-teal-500/20 text-teal-300',
  blocked: 'bg-rose-500/20 text-rose-300',
};

const STAGE_LABEL: Record<LifecycleStage, string> = {
  created: 'created',
  in_progress: 'in progress',
  under_completion: 'completed coding',
  completed: 'completed',
  pr_created: 'PR created',
  in_production: 'in production',
  blocked: 'blocked',
};

const DESCRIPTION_PREVIEW_WORDS = 100;

function truncateWords(
  text: string,
  maxWords = DESCRIPTION_PREVIEW_WORDS
): { text: string; isTruncated: boolean; wordCount: number } {
  const normalized = text.trim();
  if (!normalized) return { text: '', isTruncated: false, wordCount: 0 };
  const matches = normalized.match(/\S+/g) || [];
  const wordCount = matches.length;
  if (wordCount <= maxWords) return { text: normalized, isTruncated: false, wordCount };
  let seen = 0;
  let cutIndex = normalized.length;
  const wordRegex = /\S+/g;
  let match: RegExpExecArray | null;
  while ((match = wordRegex.exec(normalized)) !== null) {
    seen += 1;
    if (seen === maxWords) {
      cutIndex = match.index + match[0].length;
      break;
    }
  }
  return { text: `${normalized.slice(0, cutIndex)}…`, isTruncated: true, wordCount };
}

function formatTaskTimestamp(iso?: string): string {
  if (!iso) return '';
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return '';
  const now = new Date();
  const sameYear = date.getFullYear() === now.getFullYear();
  return date.toLocaleString(undefined, {
    month: 'short',
    day: 'numeric',
    ...(sameYear ? {} : { year: 'numeric' }),
    hour: '2-digit',
    minute: '2-digit',
  });
}

function getAssociationDisplay(task: Pick<SyncedTask, 'workspaceGroupName' | 'repoNames'>): {
  kind: 'workspace' | 'repos' | 'none';
  label: string;
} {
  const ws = task.workspaceGroupName?.trim();
  if (ws) return { kind: 'workspace', label: ws };
  const repos = (task.repoNames || []).map((r) => r.trim()).filter(Boolean);
  if (repos.length > 0) return { kind: 'repos', label: repos.join(', ') };
  return { kind: 'none', label: 'No repo' };
}

const STAGE_PROGRESS: Record<LifecycleStage, number> = {
  created: 0,
  in_progress: 35,
  under_completion: 75,
  pr_created: 90,
  completed: 100,
  in_production: 100,
  blocked: 0,
};

export function App() {
  const [user, setUser] = useState<User | null>(null);
  const [authReady, setAuthReady] = useState(false);
  const [tasks, setTasks] = useState<SyncedTask[]>([]);
  const [workspaceGroups, setWorkspaceGroups] = useState<SyncedWorkspaceGroup[]>([]);
  const [hostDevices, setHostDevices] = useState<HostDevice[]>([]);
  const [recentRequests, setRecentRequests] = useState<RemoteTaskRequest[]>([]);
  const [createOpen, setCreateOpen] = useState(false);
  const [filter, setFilter] = useState<'all' | 'reply' | 'blocked' | 'done' | 'workspaces'>('all');
  const [selectedStages, setSelectedStages] = useState<Set<LifecycleStage>>(
    () => new Set(ALL_STAGES)
  );
  const [selectedWorkspaceIds, setSelectedWorkspaceIds] = useState<Set<string> | null>(null);
  const [selectedCode, setSelectedCode] = useState<string | null>(() => {
    const params = new URLSearchParams(window.location.search);
    return params.get('task');
  });
  const [pushStatus, setPushStatus] = useState<string>('');
  const [expandedDescCodes, setExpandedDescCodes] = useState<Set<string>>(new Set());

  useEffect(() => {
    if (!auth) {
      setAuthReady(true);
      return;
    }
    return onAuthStateChanged(auth, (u) => {
      setUser(u);
      setAuthReady(true);
    });
  }, []);

  useEffect(() => {
    if (!db || !user) return;
    const unsub = onSnapshot(collection(db, 'tasks'), (snap) => {
      const items = snap.docs
        .map((d) => d.data() as SyncedTask)
        .filter((t) => !t.archived)
        .sort((a, b) => {
          if (a.waitingForReply !== b.waitingForReply) return a.waitingForReply ? -1 : 1;
          if (a.stage === 'blocked' && b.stage !== 'blocked') return -1;
          if (b.stage === 'blocked' && a.stage !== 'blocked') return 1;
          return (b.updatedAt || '').localeCompare(a.updatedAt || '');
        });
      setTasks(items);
    });
    const unsubWg = onSnapshot(collection(db, 'workspaceGroups'), (snap) => {
      const groups = snap.docs
        .map((d) => d.data() as SyncedWorkspaceGroup)
        .sort((a, b) => (a.name || '').localeCompare(b.name || ''));
      setWorkspaceGroups(groups);
    });
    const unsubHosts = onSnapshot(collection(db, 'hostDevices'), (snap) => {
      const hosts = snap.docs
        .map((d) => d.data() as HostDevice)
        .sort((a, b) => (b.lastSeenAt || '').localeCompare(a.lastSeenAt || ''));
      setHostDevices(hosts);
    });
    return () => {
      unsub();
      unsubWg();
      unsubHosts();
    };
  }, [user]);

  useEffect(() => {
    if (!db || !user || recentRequests.length === 0) return;
    const queued = recentRequests.filter((r) => r.status === 'queued');
    if (queued.length === 0) return;
    const unsubs = queued.map((req) =>
      onSnapshot(
        doc(db!, 'hostDevices', req.targetHostId, 'taskRequests', req.id),
        (snap) => {
          if (!snap.exists()) return;
          const updated = snap.data() as RemoteTaskRequest;
          setRecentRequests((prev) =>
            prev.map((item) => (item.id === updated.id ? updated : item))
          );
        }
      )
    );
    return () => {
      for (const u of unsubs) u();
    };
  }, [user, recentRequests]);

  const stageCounts = useMemo(() => {
    const map: Record<LifecycleStage, number> = {
      created: 0,
      in_progress: 0,
      under_completion: 0,
      completed: 0,
      pr_created: 0,
      in_production: 0,
      blocked: 0,
    };
    for (const t of tasks) {
      map[t.stage] = (map[t.stage] ?? 0) + 1;
    }
    return map;
  }, [tasks]);

  const workspaceOptions = useMemo<WorkspaceOption[]>(() => {
    const byId = new Map<string, WorkspaceOption>();
    for (const g of workspaceGroups) {
      byId.set(g.id, { id: g.id, name: g.name });
    }
    // Include any workspace referenced on a task even if the group doc hasn't synced yet
    for (const t of tasks) {
      if (t.projectId && !byId.has(t.projectId)) {
        byId.set(t.projectId, {
          id: t.projectId,
          name: t.workspaceGroupName || t.projectId,
        });
      }
    }
    return Array.from(byId.values()).sort((a, b) => a.name.localeCompare(b.name));
  }, [workspaceGroups, tasks]);

  const workspaceCounts = useMemo(() => {
    const map: Record<string, number> = { [NO_WORKSPACE_KEY]: 0 };
    for (const t of tasks) {
      const key = t.projectId || NO_WORKSPACE_KEY;
      map[key] = (map[key] ?? 0) + 1;
    }
    return map;
  }, [tasks]);

  const hasActiveDropdownFilters =
    selectedStages.size !== ALL_STAGES.length || selectedWorkspaceIds !== null;

  const filteredTasks = useMemo(() => {
    return tasks.filter((t) => {
      if (filter === 'reply' && !(t.waitingForReply || t.openQuestionCount > 0)) return false;
      if (filter === 'blocked' && t.stage !== 'blocked') return false;
      if (filter === 'done' && !(t.checked || ['completed', 'in_production'].includes(t.stage))) {
        return false;
      }
      if (!selectedStages.has(t.stage)) return false;
      if (selectedWorkspaceIds !== null) {
        const wsKey = t.projectId || NO_WORKSPACE_KEY;
        if (!selectedWorkspaceIds.has(wsKey)) return false;
      }
      return true;
    });
  }, [tasks, filter, selectedStages, selectedWorkspaceIds]);

  const selectedTask = tasks.find((t) => t.code === selectedCode) ?? null;

  if (!isFirebaseConfigured) {
    return (
      <div className="min-h-screen flex items-center justify-center p-6">
        <div className="max-w-md rounded-2xl border border-slate-800 bg-slate-900 p-6 space-y-3">
          <h1 className="text-lg font-semibold">Firebase Config Required</h1>
          <p className="text-sm text-slate-400">
            Copy <code className="text-sky-300">mobile-web/.env.example</code> to{' '}
            <code className="text-sky-300">mobile-web/.env.local</code>, add your Firebase Web App
            config + VAPID key, and rebuild.
          </p>
        </div>
      </div>
    );
  }

  if (!authReady) {
    return <div className="min-h-screen flex items-center justify-center text-slate-400 text-sm">Loading…</div>;
  }

  if (!user) {
    return (
      <div className="min-h-screen flex flex-col items-center justify-center p-6 gap-6">
        <div className="text-center space-y-2">
          <div className="mx-auto w-14 h-14 rounded-2xl bg-sky-500/20 flex items-center justify-center text-sky-400">
            <MessageSquare className="w-7 h-7" />
          </div>
          <h1 className="text-2xl font-bold tracking-tight">AI Task Manager</h1>
          <p className="text-sm text-slate-400 max-w-xs">
            Live task overview and instant follow-up replies from your Android phone.
          </p>
        </div>
        <button
          onClick={() => auth && void signInWithPopup(auth, googleProvider)}
          className="px-6 py-3 rounded-xl bg-sky-500 hover:bg-sky-400 text-slate-950 font-semibold text-sm transition"
        >
          Sign in with Google
        </button>
      </div>
    );
  }

  if (selectedTask) {
    return (
      <TaskDetailView
        task={selectedTask}
        onBack={() => {
          setSelectedCode(null);
          window.history.replaceState({}, '', '/');
        }}
      />
    );
  }

  const waitingCount = tasks.filter((t) => t.waitingForReply || t.openQuestionCount > 0).length;

  return (
    <div className="min-h-screen pb-20">
      <header className="sticky top-0 z-10 backdrop-blur bg-slate-950/90 border-b border-slate-800 px-4 py-3 flex items-center justify-between">
        <div>
          <h1 className="text-base font-bold">AI Tasks</h1>
          <p className="text-xs text-slate-400">
            {tasks.length} active{waitingCount > 0 ? ` · ${waitingCount} waiting for reply` : ''}
          </p>
        </div>
        <div className="flex items-center gap-2">
          <button
            onClick={() => setCreateOpen(true)}
            className="inline-flex items-center gap-1 px-2.5 py-2 rounded-lg bg-sky-500 hover:bg-sky-400 text-slate-950 font-semibold text-xs transition"
            title="New Task"
          >
            <Plus className="w-4 h-4" />
            <span className="hidden sm:inline">New Task</span>
          </button>
          <button
            onClick={async () => {
              const res = await registerAndroidPushToken('Android Phone');
              setPushStatus(res.message);
            }}
            className="p-2 rounded-lg bg-slate-900 border border-slate-800 text-sky-400"
            title="Enable Push Notifications"
          >
            <Bell className="w-4 h-4" />
          </button>
          <button
            onClick={() => auth && void signOut(auth)}
            className="p-2 rounded-lg bg-slate-900 border border-slate-800 text-slate-400"
            title="Sign out"
          >
            <LogOut className="w-4 h-4" />
          </button>
        </div>
      </header>

      {pushStatus && (
        <div className="mx-4 mt-3 px-3 py-2 rounded-lg bg-slate-900 border border-slate-800 text-xs text-sky-300">
          {pushStatus}
        </div>
      )}

      {recentRequests.length > 0 && (
        <div className="mx-4 mt-3 space-y-2">
          {recentRequests.map((req) => (
            <div
              key={req.id}
              className={`px-3 py-2 rounded-xl border text-xs flex items-center justify-between gap-2 ${
                req.status === 'failed'
                  ? 'bg-rose-500/10 border-rose-500/40 text-rose-200'
                  : req.status === 'processed'
                  ? 'bg-emerald-500/10 border-emerald-500/40 text-emerald-200'
                  : 'bg-sky-500/10 border-sky-500/40 text-sky-200'
              }`}
            >
              <div className="min-w-0">
                <span className="font-mono font-bold mr-1.5">{req.code}</span>
                {req.status === 'queued' && (
                  <span>
                    Queued {req.mode} task on {req.targetHostName || 'device'}…
                  </span>
                )}
                {req.status === 'processed' && (
                  <span>
                    Created {req.mode} task on {req.targetHostName || 'device'}.
                  </span>
                )}
                {req.status === 'failed' && (
                  <span>Failed: {req.error || 'Unknown error'}</span>
                )}
              </div>
              {req.status !== 'queued' && (
                <button
                  onClick={() =>
                    setRecentRequests((prev) => prev.filter((item) => item.id !== req.id))
                  }
                  className="text-[11px] opacity-80 hover:opacity-100 underline shrink-0"
                >
                  Dismiss
                </button>
              )}
            </div>
          ))}
        </div>
      )}

      <CreateTaskSheet
        open={createOpen}
        onClose={() => setCreateOpen(false)}
        hostDevices={hostDevices}
        existingCodes={tasks.map((t) => t.code)}
        onCreated={(req) => setRecentRequests((prev) => [req, ...prev])}
      />

      <div className="px-4 py-3 flex gap-2 overflow-x-auto">
        {([
          ['all', 'All'],
          ['reply', `Needs Reply${waitingCount ? ` (${waitingCount})` : ''}`],
          ['blocked', 'Blocked'],
          ['done', 'Done'],
          ['workspaces', `Workspaces${workspaceGroups.length ? ` (${workspaceGroups.length})` : ''}`],
        ] as const).map(([key, label]) => (
          <button
            key={key}
            onClick={() => setFilter(key)}
            className={`px-3 py-1.5 rounded-full text-xs font-medium whitespace-nowrap transition ${
              filter === key
                ? 'bg-sky-500 text-slate-950'
                : 'bg-slate-900 text-slate-300 border border-slate-800'
            }`}
          >
            {label}
          </button>
        ))}
      </div>

      {filter !== 'workspaces' && (
        <div className="px-4 pb-3 flex flex-wrap items-center gap-2">
          <StageFilterDropdown
            selectedStages={selectedStages}
            onChange={setSelectedStages}
            counts={stageCounts}
          />
          <WorkspaceFilterDropdown
            workspaces={workspaceOptions}
            selectedWorkspaceIds={selectedWorkspaceIds}
            onChange={setSelectedWorkspaceIds}
            counts={workspaceCounts}
          />
          {hasActiveDropdownFilters && (
            <button
              type="button"
              onClick={() => {
                setSelectedStages(new Set(ALL_STAGES));
                setSelectedWorkspaceIds(null);
              }}
              className="text-xs text-sky-400 hover:text-sky-300 px-2 py-1"
            >
              Reset
            </button>
          )}
        </div>
      )}

      <main className="px-4 space-y-3">
        {filter === 'workspaces' ? (
          workspaceGroups.length === 0 ? (
            <div className="text-center py-12 text-sm text-slate-500">
              No workspace groups synced yet. Create one in the desktop extension under Workspaces.
            </div>
          ) : (
            workspaceGroups.map((group) => (
              <div
                key={group.id}
                className="rounded-2xl p-4 border bg-slate-900/70 border-slate-800 space-y-2"
              >
                <div className="flex items-center justify-between gap-2">
                  <div className="font-semibold text-sm text-slate-100">{group.name}</div>
                  <span className="text-[11px] px-2 py-0.5 rounded-full bg-purple-500/20 text-purple-300">
                    {group.repoIds.length} repo{group.repoIds.length === 1 ? '' : 's'}
                  </span>
                </div>
                {group.description && (
                  <p className="text-xs text-slate-400">{group.description}</p>
                )}
                <div className="flex flex-wrap gap-1.5 pt-1">
                  {(group.repos && group.repos.length > 0
                    ? group.repos
                    : group.repoNames.map((n) => ({ id: n, name: n, baseBranch: 'development' }))
                  ).map((repo) => (
                    <span
                      key={repo.id}
                      className="font-mono text-[11px] px-2 py-0.5 rounded-lg bg-sky-500/10 border border-sky-500/30 text-sky-300"
                    >
                      @{repo.name}
                      {repo.baseBranch ? (
                        <span className="text-slate-400 ml-1">({repo.baseBranch})</span>
                      ) : null}
                    </span>
                  ))}
                </div>
              </div>
            ))
          )
        ) : filteredTasks.length === 0 ? (
          <div className="text-center py-12 space-y-3">
            <div className="text-sm text-slate-500">No tasks match this filter yet.</div>
            {(hasActiveDropdownFilters || filter !== 'all') && (
              <button
                type="button"
                onClick={() => {
                  setFilter('all');
                  setSelectedStages(new Set(ALL_STAGES));
                  setSelectedWorkspaceIds(null);
                }}
                className="px-3 py-1.5 rounded-lg bg-slate-900 border border-slate-700 text-xs font-medium text-slate-200 hover:bg-slate-800"
              >
                Reset filters
              </button>
            )}
          </div>
        ) : (
          filteredTasks.map((task) => {
            const association = getAssociationDisplay(task);
            const ts = formatTaskTimestamp(task.updatedAt);
            const descSource = task.descriptionSummary?.trim() || '';
            const showDesc = descSource && descSource !== task.title.trim();
            const descPreview = truncateWords(descSource, DESCRIPTION_PREVIEW_WORDS);
            const descExpanded = expandedDescCodes.has(task.code);
            return (
              <div
                key={task.code}
                role="button"
                tabIndex={0}
                onClick={() => {
                  setSelectedCode(task.code);
                  window.history.replaceState({}, '', `/?task=${encodeURIComponent(task.code)}`);
                }}
                onKeyDown={(e) => {
                  if (e.key === 'Enter' || e.key === ' ') {
                    e.preventDefault();
                    setSelectedCode(task.code);
                    window.history.replaceState({}, '', `/?task=${encodeURIComponent(task.code)}`);
                  }
                }}
                className={`w-full text-left rounded-2xl p-4 border transition cursor-pointer ${
                  task.waitingForReply
                    ? 'bg-amber-500/5 border-amber-500/40'
                    : 'bg-slate-900/70 border-slate-800 hover:border-slate-700'
                }`}
              >
                <div className="flex items-center justify-between gap-2 mb-1.5">
                  <div className="flex items-center gap-2 flex-wrap">
                    <span className="font-mono text-xs font-bold text-sky-400">{task.code}</span>
                    <span className="text-[11px] px-1.5 py-0.5 rounded bg-slate-800 text-slate-300">
                      {task.priority}
                    </span>
                    {task.isDraft && (
                      <span className="text-[11px] px-2 py-0.5 rounded-full bg-amber-500/15 text-amber-300 font-medium">
                        Draft
                      </span>
                    )}
                    {association.kind === 'workspace' ? (
                      <span className="text-[11px] px-2 py-0.5 rounded-full bg-purple-500/15 text-purple-300">
                        {association.label}
                      </span>
                    ) : association.kind === 'repos' ? (
                      <span className="text-[11px] px-2 py-0.5 rounded-full bg-slate-800 text-slate-300 font-mono">
                        {association.label}
                      </span>
                    ) : (
                      <span className="text-[11px] px-2 py-0.5 rounded-full bg-slate-800/70 text-slate-400">
                        No repo
                      </span>
                    )}
                    {task.hostDeviceName && (
                      <span className="inline-flex items-center gap-1 text-[10px] px-1.5 py-0.5 rounded bg-slate-800/80 text-slate-400">
                        <Laptop className="w-2.5 h-2.5" /> {task.hostDeviceName}
                      </span>
                    )}
                    {task.waitingForReply && (
                      <span className="text-[11px] px-2 py-0.5 rounded-full bg-amber-500/20 text-amber-300 font-medium">
                        Needs Reply
                      </span>
                    )}
                  </div>
                  <div className="flex items-center gap-2 shrink-0">
                    <span className={`text-[11px] px-2 py-0.5 rounded-full ${STAGE_BADGE[task.stage]}`}>
                      {STAGE_LABEL[task.stage]}
                    </span>
                  </div>
                </div>
                <div className="flex items-baseline justify-between gap-2">
                  <div className="font-medium text-sm text-slate-100">{task.title}</div>
                  {ts && <span className="text-[10.5px] text-slate-500 shrink-0">{ts}</span>}
                </div>
                {showDesc && (
                  <div className="mt-1.5 text-xs text-slate-300/90 leading-relaxed whitespace-pre-wrap break-words">
                    <p>{descExpanded || !descPreview.isTruncated ? descSource : descPreview.text}</p>
                    {descPreview.isTruncated && (
                      <button
                        type="button"
                        onClick={(e) => {
                          e.stopPropagation();
                          setExpandedDescCodes((prev) => {
                            const next = new Set(prev);
                            if (next.has(task.code)) next.delete(task.code);
                            else next.add(task.code);
                            return next;
                          });
                        }}
                        className="mt-1 text-[11px] font-medium text-sky-400 hover:text-sky-300"
                      >
                        {descExpanded ? 'Show less' : `More (${descPreview.wordCount} words)`}
                      </button>
                    )}
                  </div>
                )}
                {task.statusSummary && (
                  <p className="text-[11px] text-slate-400 mt-1 line-clamp-2">{task.statusSummary}</p>
                )}
                <div className="mt-3 h-1.5 rounded-full bg-slate-800 overflow-hidden">
                  <div
                    className="h-full bg-sky-500 transition-all"
                    style={{ width: `${task.progressPercent}%` }}
                  />
                </div>
              </div>
            );
          })
        )}
      </main>
    </div>
  );
}

function TaskDetailView({ task, onBack }: { task: SyncedTask; onBack: () => void }) {
  const [tab, setTab] = useState<'chat' | 'task' | 'plan'>('chat');
  const [questions, setQuestions] = useState<AgentQuestion[]>([]);
  const [events, setEvents] = useState<TaskEvent[]>([]);
  const [note, setNote] = useState('');
  const [noteAttachments, setNoteAttachments] = useState<ReplyAttachment[]>([]);
  const [noteDragOver, setNoteDragOver] = useState(false);
  const [noteError, setNoteError] = useState('');
  const [previewImg, setPreviewImg] = useState<ReplyAttachment | null>(null);
  const [stageUpdating, setStageUpdating] = useState(false);
  const [stageFeedback, setStageFeedback] = useState('');

  useEffect(() => {
    if (!db) return;
    const unsubQ = onSnapshot(
      query(collection(db, 'tasks', task.code, 'questions'), orderBy('createdAt', 'desc')),
      (snap) => setQuestions(snap.docs.map((d) => d.data() as AgentQuestion))
    );
    const unsubE = onSnapshot(
      query(collection(db, 'tasks', task.code, 'events'), orderBy('createdAt', 'desc')),
      (snap) => setEvents(snap.docs.map((d) => d.data() as TaskEvent))
    );
    return () => {
      unsubQ();
      unsubE();
    };
  }, [task.code]);

  const pendingApprovalQuestion = useMemo(
    () => questions.find((q) => q.status === 'pending' && q.type === 'approval') ?? null,
    [questions]
  );

  async function changeStage(nextStage: LifecycleStage) {
    if (!db || nextStage === task.stage) return;
    setStageUpdating(true);
    setStageFeedback('');
    try {
      const now = new Date().toISOString();
      const cmdId = `cmd_stage_${Date.now()}`;
      await setDoc(doc(db, 'tasks', task.code, 'commands', cmdId), {
        id: cmdId,
        taskCode: task.code,
        kind: 'update_stage',
        payload: { stage: nextStage },
        status: 'queued',
        createdAt: now,
      });
      await updateDoc(doc(db, 'tasks', task.code), {
        stage: nextStage,
        checked: nextStage === 'completed' || nextStage === 'in_production',
        progressPercent: STAGE_PROGRESS[nextStage],
        updatedAt: now,
      });
      setStageFeedback(`Status changed to ${STAGE_LABEL[nextStage]}.`);
    } finally {
      setStageUpdating(false);
    }
  }

  async function sendNote() {
    if (!db || (!note.trim() && noteAttachments.length === 0)) return;
    const id = `cmd_${Date.now()}`;
    await setDoc(doc(db, 'tasks', task.code, 'commands', id), {
      id,
      taskCode: task.code,
      kind: 'user_note',
      payload: {
        ...(note.trim() ? { text: note.trim() } : {}),
        ...(noteAttachments.length > 0 ? { attachments: noteAttachments } : {}),
      },
      status: 'queued',
      createdAt: new Date().toISOString(),
    });
    setNote('');
    setNoteAttachments([]);
    setNoteError('');
  }

  async function handleNoteFiles(files: FileList | File[]) {
    setNoteError('');
    const res = await extractImageAttachments(files, noteAttachments.length);
    if (res.added.length > 0) {
      setNoteAttachments((prev) => [...prev, ...res.added]);
    }
    if (res.error) setNoteError(res.error);
  }

  return (
    <div className="min-h-screen flex flex-col">
      <ImageLightbox attachment={previewImg} onClose={() => setPreviewImg(null)} />

      <header className="sticky top-0 z-10 backdrop-blur bg-slate-950/90 border-b border-slate-800 px-4 py-3 flex items-center gap-3">
        <button onClick={onBack} className="p-1.5 rounded-lg bg-slate-900 border border-slate-800">
          <ArrowLeft className="w-4 h-4" />
        </button>
        <div className="min-w-0 flex-1">
          <div className="flex items-center gap-2 flex-wrap">
            <span className="font-mono text-xs font-bold text-sky-400">{task.code}</span>
            <span className={`text-[11px] px-2 py-0.5 rounded-full ${STAGE_BADGE[task.stage]}`}>
              {STAGE_LABEL[task.stage]}
            </span>
            {task.isDraft && (
              <span className="text-[10px] px-1.5 py-0.5 rounded-full bg-amber-500/20 text-amber-300">
                Draft
              </span>
            )}
            {task.updatedAt && (
              <span className="text-[10.5px] text-slate-400">
                {formatTaskTimestamp(task.updatedAt)}
              </span>
            )}
          </div>
          <h2 className="text-sm font-semibold truncate">{task.title}</h2>
        </div>
      </header>

      <div className="px-4 py-2 border-b border-slate-800/80 bg-slate-900/40 flex items-center justify-between gap-2">
        <div className="flex items-center gap-2 min-w-0">
          <span className="text-[11px] text-slate-400 shrink-0">Status:</span>
          <select
            value={task.stage}
            disabled={stageUpdating}
            onChange={(e) => void changeStage(e.target.value as LifecycleStage)}
            className="rounded-lg bg-slate-900 border border-slate-700 px-2.5 py-1 text-xs font-medium text-slate-100 outline-none focus:border-sky-500 disabled:opacity-50"
          >
            {ALL_STAGES.map((stage) => (
              <option key={stage} value={stage}>
                {STAGE_LABEL[stage]}
              </option>
            ))}
          </select>
        </div>
        {stageFeedback && (
          <span className="text-[11px] text-emerald-400 truncate">{stageFeedback}</span>
        )}
      </div>

      <div className="px-4 py-2 border-b border-slate-800 flex gap-2 overflow-x-auto bg-slate-950/70">
        <button
          onClick={() => setTab('chat')}
          className={`flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-medium whitespace-nowrap transition ${
            tab === 'chat' ? 'bg-sky-500 text-slate-950' : 'bg-slate-900 text-slate-300 border border-slate-800'
          }`}
        >
          <MessageSquare className="w-3.5 h-3.5" /> Replies & Feed
        </button>
        <button
          onClick={() => setTab('task')}
          className={`flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-medium whitespace-nowrap transition ${
            tab === 'task' ? 'bg-sky-500 text-slate-950' : 'bg-slate-900 text-slate-300 border border-slate-800'
          }`}
        >
          <BookOpen className="w-3.5 h-3.5" /> TASK.md
        </button>
        <button
          onClick={() => setTab('plan')}
          className={`flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-medium whitespace-nowrap transition ${
            tab === 'plan' ? 'bg-sky-500 text-slate-950' : 'bg-slate-900 text-slate-300 border border-slate-800'
          }`}
        >
          <FileText className="w-3.5 h-3.5" /> PLAN.md
          {pendingApprovalQuestion && (
            <span className="ml-0.5 w-2 h-2 rounded-full bg-amber-400" />
          )}
        </button>
      </div>

      {tab === 'task' ? (
        <TaskDocPreview task={task} />
      ) : tab === 'plan' ? (
        <PlanPreviewEditor
          task={task}
          pendingApprovalQuestion={pendingApprovalQuestion}
          onPreviewImage={setPreviewImg}
        />
      ) : (
      <main className="flex-1 p-4 space-y-4 pb-32">
        {task.blockers.length > 0 && (
          <div className="rounded-xl border border-rose-500/40 bg-rose-500/10 p-3 space-y-1">
            <div className="flex items-center gap-1.5 text-xs font-semibold text-rose-300">
              <AlertTriangle className="w-3.5 h-3.5" /> Blockers
            </div>
            {task.blockers.map((b, i) => (
              <p key={i} className="text-xs text-rose-200">{b}</p>
            ))}
          </div>
        )}

        {task.planContent && (
          <div className="rounded-xl border border-sky-500/30 bg-sky-500/5 p-3 flex items-center justify-between gap-3">
            <div className="min-w-0">
              <div className="text-xs font-semibold text-sky-300 flex items-center gap-1.5">
                <Play className="w-3.5 h-3.5" />
                {pendingApprovalQuestion
                  ? 'Plan awaiting your confirmation'
                  : task.planExecution?.status === 'approved'
                  ? 'Plan approved for execution'
                  : task.planExecution?.status === 'changes_requested'
                  ? 'Plan changes requested'
                  : 'Implementation plan ready'}
              </div>
              <p className="text-[11px] text-slate-400 truncate mt-0.5">
                Review PLAN.md, give feedback, or confirm execution directly.
              </p>
            </div>
            <button
              onClick={() => setTab('plan')}
              className="px-3 py-1.5 rounded-lg bg-sky-500 text-slate-950 font-semibold text-xs whitespace-nowrap shrink-0"
            >
              Open Plan
            </button>
          </div>
        )}

        {questions.length > 0 && (
          <section className="space-y-3">
            <h3 className="text-xs font-semibold uppercase tracking-wider text-slate-400">
              AI Follow-up Questions
            </h3>
            {questions.map((q) => (
              <QuestionCard key={q.id} question={q} onPreviewImage={setPreviewImg} />
            ))}
          </section>
        )}

        <section className="rounded-xl border border-slate-800 bg-slate-900/60 p-3 space-y-2 text-xs">
          <div className="text-slate-400">
            Branch: <code className="text-slate-200">{task.branchName}</code>
          </div>
          <div className="text-slate-400">
            Repos: <span className="text-slate-200">{task.repoNames.join(', ') || '—'}</span>
          </div>
          {task.prUrls.length > 0 && (
            <div className="flex flex-wrap gap-2 pt-1">
              {task.prUrls.map((url, i) => (
                <a
                  key={i}
                  href={url}
                  target="_blank"
                  rel="noreferrer"
                  className="inline-flex items-center gap-1 text-sky-400 underline"
                >
                  PR #{i + 1} <ExternalLink className="w-3 h-3" />
                </a>
              ))}
            </div>
          )}
        </section>

        {events.length > 0 && (
          <section className="space-y-2">
            <h3 className="text-xs font-semibold uppercase tracking-wider text-slate-400">Timeline</h3>
            <div className="space-y-2">
              {events.map((e) => (
                <div key={e.id} className="rounded-xl border border-slate-800/80 bg-slate-900/40 p-3">
                  <div className="text-xs font-medium text-slate-200">{e.title}</div>
                  {e.body && (
                    <div className="mt-1">
                      <MarkdownPreview content={e.body} />
                    </div>
                  )}
                  <div className="text-[10px] text-slate-500 mt-1">
                    {new Date(e.createdAt).toLocaleString()}
                  </div>
                </div>
              ))}
            </div>
          </section>
        )}
      </main>
      )}

      {tab === 'chat' && (
      <footer
        onDragOver={(e) => {
          e.preventDefault();
          setNoteDragOver(true);
        }}
        onDragLeave={() => setNoteDragOver(false)}
        onDrop={(e) => {
          e.preventDefault();
          setNoteDragOver(false);
          if (e.dataTransfer.files?.length) {
            void handleNoteFiles(e.dataTransfer.files);
          }
        }}
        className={`fixed bottom-0 inset-x-0 border-t p-3 space-y-2 transition ${
          noteDragOver
            ? 'bg-sky-950/95 border-sky-400'
            : 'bg-slate-950/95 border-slate-800'
        }`}
      >
        {noteAttachments.length > 0 && (
          <AttachmentStrip
            attachments={noteAttachments}
            onRemove={(id) => setNoteAttachments((prev) => prev.filter((a) => a.id !== id))}
            onPreview={setPreviewImg}
          />
        )}
        {noteError && <p className="text-[11px] text-rose-300">{noteError}</p>}
        <div className="flex gap-2 items-center">
          <ImageDropButton
            attachments={noteAttachments}
            onChange={setNoteAttachments}
            compact
          />
          <input
            value={note}
            onChange={(e) => setNote(e.target.value)}
            onPaste={(e) => {
              const items = Array.from(e.clipboardData.files || []).filter((f) => f.type.startsWith('image/'));
              if (items.length > 0) {
                e.preventDefault();
                void handleNoteFiles(items);
              }
            }}
            onKeyDown={(e) => {
              if (e.key === 'Enter' && !e.shiftKey) {
                e.preventDefault();
                void sendNote();
              }
            }}
            placeholder={noteDragOver ? 'Drop screenshot(s) here…' : 'Send a note or drop screenshot…'}
            className="flex-1 rounded-xl bg-slate-900 border border-slate-800 px-3 py-2.5 text-sm outline-none focus:border-sky-500"
          />
          <button
            onClick={() => void sendNote()}
            disabled={!note.trim() && noteAttachments.length === 0}
            className="px-4 py-2.5 rounded-xl bg-sky-500 disabled:opacity-40 text-slate-950 font-semibold"
          >
            <Send className="w-4 h-4" />
          </button>
        </div>
      </footer>
      )}
    </div>
  );
}

function TaskDocPreview({ task }: { task: SyncedTask }) {
  return (
    <main className="flex-1 p-4 space-y-3 pb-10">
      <div className="text-xs text-slate-400">
        {task.taskUpdatedAt
          ? `Updated ${new Date(task.taskUpdatedAt).toLocaleString()}`
          : 'Synced from workdoc/TASK.md'}
      </div>
      <div className="rounded-2xl border border-slate-800 bg-slate-900/60 p-4">
        {task.taskContent ? (
          <MarkdownPreview content={task.taskContent} />
        ) : (
          <div className="space-y-2">
            <p className="text-xs text-slate-400">
              Full <code className="md-inline-code">TASK.md</code> has not synced yet. Showing summary:
            </p>
            <MarkdownPreview content={task.descriptionSummary || task.title} />
          </div>
        )}
      </div>
    </main>
  );
}

function PlanPreviewEditor({
  task,
  pendingApprovalQuestion,
  onPreviewImage,
}: {
  task: SyncedTask;
  pendingApprovalQuestion: AgentQuestion | null;
  onPreviewImage: (att: ReplyAttachment) => void;
}) {
  const [mode, setMode] = useState<'preview' | 'edit'>('preview');
  const [draft, setDraft] = useState(task.planContent || '');
  const [saving, setSaving] = useState(false);
  const [savedMsg, setSavedMsg] = useState('');

  // Execute Plan / feedback state
  const [feedback, setFeedback] = useState('');
  const [execAttachments, setExecAttachments] = useState<ReplyAttachment[]>([]);
  const [execDragOver, setExecDragOver] = useState(false);
  const [execBusy, setExecBusy] = useState(false);
  const [execMsg, setExecMsg] = useState('');
  const [execError, setExecError] = useState('');

  useEffect(() => {
    if (mode === 'preview') {
      setDraft(task.planContent || '');
    }
  }, [task.planContent, mode]);

  async function savePlan() {
    if (!db) return;
    setSaving(true);
    setSavedMsg('');
    try {
      const id = `cmd_plan_${Date.now()}`;
      const now = new Date().toISOString();
      await setDoc(doc(db, 'tasks', task.code, 'commands', id), {
        id,
        taskCode: task.code,
        kind: 'update_plan',
        payload: { text: draft },
        status: 'queued',
        createdAt: now,
      });
      await updateDoc(doc(db, 'tasks', task.code), {
        planContent: draft,
        planUpdatedAt: now,
      });
      setMode('preview');
      setSavedMsg('Saved! Syncing back to workdoc/PLAN.md on your Mac.');
    } finally {
      setSaving(false);
    }
  }

  async function submitPlanExecution(approved: boolean) {
    if (!db) return;
    if (!approved && !feedback.trim() && execAttachments.length === 0) {
      setExecError('Add feedback or a screenshot when requesting changes.');
      return;
    }
    setExecBusy(true);
    setExecMsg('');
    setExecError('');
    try {
      const now = new Date().toISOString();
      const trimmedFeedback = feedback.trim();

      // 1. Always dispatch a plan_execution command so the Mac extension host writes
      //    workdoc/inbox/plan_execution.json, saves images, and notifies the user immediately.
      const cmdId = `cmd_exec_${Date.now()}`;
      await setDoc(doc(db, 'tasks', task.code, 'commands', cmdId), {
        id: cmdId,
        taskCode: task.code,
        kind: 'plan_execution',
        payload: {
          approved,
          ...(trimmedFeedback ? { text: trimmedFeedback } : {}),
          ...(execAttachments.length > 0 ? { attachments: execAttachments } : {}),
        },
        status: 'queued',
        createdAt: now,
      });

      // 2. If there is a pending approval question from ask_user, answer it directly so
      //    the listening agent process wakes up immediately!
      if (pendingApprovalQuestion) {
        await updateDoc(doc(db, 'tasks', task.code, 'questions', pendingApprovalQuestion.id), {
          status: 'answered',
          response: {
            approved,
            text: trimmedFeedback || (approved ? 'Approved — execute plan' : 'Changes requested'),
            ...(execAttachments.length > 0 ? { attachments: execAttachments } : {}),
            answeredByDeviceId: getOrCreateDeviceId(),
            source: 'phone',
            answeredAt: now,
          },
          updatedAt: now,
        });
      }

      // 3. Mirror state onto task doc for instant UI feedback
      await updateDoc(doc(db, 'tasks', task.code), {
        planExecution: {
          status: approved ? 'approved' : 'changes_requested',
          ...(trimmedFeedback ? { feedback: trimmedFeedback } : {}),
          updatedAt: now,
          source: 'phone',
        },
      });

      setFeedback('');
      setExecAttachments([]);
      setExecMsg(
        approved
          ? 'Plan execution confirmed! Your device has been notified.'
          : 'Feedback sent! Your device has been notified to update the plan.'
      );
    } finally {
      setExecBusy(false);
    }
  }

  async function handleExecFiles(files: FileList | File[]) {
    setExecError('');
    const res = await extractImageAttachments(files, execAttachments.length);
    if (res.added.length > 0) {
      setExecAttachments((prev) => [...prev, ...res.added]);
    }
    if (res.error) setExecError(res.error);
  }

  return (
    <main className="flex-1 p-4 space-y-3 pb-10">
      <div className="flex items-center justify-between gap-2">
        <div className="text-xs text-slate-400">
          {task.planUpdatedAt
            ? `Updated ${new Date(task.planUpdatedAt).toLocaleString()}`
            : 'Waiting for initial PLAN.md sync'}
        </div>
        <div className="flex items-center gap-1.5">
          <button
            onClick={() => setMode(mode === 'preview' ? 'edit' : 'preview')}
            className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg bg-slate-900 border border-slate-800 text-xs text-slate-200"
          >
            {mode === 'preview' ? <><Edit3 className="w-3.5 h-3.5" /> Edit</> : <><Eye className="w-3.5 h-3.5" /> Preview</>}
          </button>
          {mode === 'edit' && (
            <button
              disabled={saving}
              onClick={() => void savePlan()}
              className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg bg-sky-500 text-slate-950 font-semibold text-xs disabled:opacity-40"
            >
              <Save className="w-3.5 h-3.5" /> {saving ? 'Saving…' : 'Save'}
            </button>
          )}
        </div>
      </div>

      {/* Execute Plan Confirmation & Feedback Panel */}
      <section
        onDragOver={(e) => {
          e.preventDefault();
          setExecDragOver(true);
        }}
        onDragLeave={() => setExecDragOver(false)}
        onDrop={(e) => {
          e.preventDefault();
          setExecDragOver(false);
          if (e.dataTransfer.files?.length) {
            void handleExecFiles(e.dataTransfer.files);
          }
        }}
        className={`rounded-2xl border p-3.5 space-y-2.5 transition ${
          execDragOver
            ? 'border-sky-400 bg-sky-500/10'
            : pendingApprovalQuestion
            ? 'border-amber-500/50 bg-amber-500/5'
            : 'border-slate-800 bg-slate-900/70'
        }`}
      >
        <div className="flex items-center justify-between gap-2">
          <div className="text-xs font-semibold text-slate-100 flex items-center gap-1.5">
            <Play className="w-3.5 h-3.5 text-emerald-400" />
            Execute Plan & Feedback
          </div>
          {task.planExecution && (
            <span
              className={`text-[10px] px-2 py-0.5 rounded-full font-medium ${
                task.planExecution.status === 'approved'
                  ? 'bg-emerald-500/20 text-emerald-300'
                  : 'bg-amber-500/20 text-amber-300'
              }`}
            >
              {task.planExecution.status === 'approved' ? 'Approved' : 'Changes requested'}
            </span>
          )}
        </div>

        {pendingApprovalQuestion && (
          <div className="rounded-lg border border-amber-500/30 bg-slate-950/50 p-2.5">
            <div className="text-[11px] font-medium text-amber-300 mb-1">Agent waiting for approval:</div>
            <MarkdownPreview content={pendingApprovalQuestion.prompt} />
          </div>
        )}

        <textarea
          rows={2}
          value={feedback}
          onChange={(e) => setFeedback(e.target.value)}
          onPaste={(e) => {
            const items = Array.from(e.clipboardData.files || []).filter((f) => f.type.startsWith('image/'));
            if (items.length > 0) {
              e.preventDefault();
              void handleExecFiles(items);
            }
          }}
          placeholder="Optional feedback, constraints, or instructions before executing…"
          className="w-full rounded-xl bg-slate-950 border border-slate-800 p-2.5 text-xs outline-none focus:border-sky-500"
        />

        {execAttachments.length > 0 && (
          <AttachmentStrip
            attachments={execAttachments}
            onRemove={(id) => setExecAttachments((prev) => prev.filter((a) => a.id !== id))}
            onPreview={onPreviewImage}
          />
        )}

        <ImageDropButton
          attachments={execAttachments}
          onChange={setExecAttachments}
          label="Attach reference screenshot"
        />

        {execError && <p className="text-[11px] text-rose-300">{execError}</p>}
        {execMsg && <p className="text-[11px] text-emerald-300">{execMsg}</p>}

        <div className="flex gap-2">
          <button
            disabled={execBusy}
            onClick={() => void submitPlanExecution(true)}
            className="flex-1 inline-flex items-center justify-center gap-1.5 py-2.5 rounded-xl bg-emerald-500 hover:bg-emerald-400 disabled:opacity-40 text-slate-950 font-semibold text-xs transition"
          >
            <Play className="w-3.5 h-3.5" /> Execute Plan
          </button>
          <button
            disabled={execBusy}
            onClick={() => void submitPlanExecution(false)}
            className="flex-1 inline-flex items-center justify-center gap-1.5 py-2.5 rounded-xl bg-slate-800 hover:bg-slate-700 border border-slate-700 disabled:opacity-40 text-slate-100 font-semibold text-xs transition"
          >
            Request Changes
          </button>
        </div>
      </section>

      {savedMsg && (
        <div className="px-3 py-2 rounded-lg bg-emerald-500/10 border border-emerald-500/30 text-xs text-emerald-300">
          {savedMsg}
        </div>
      )}

      {mode === 'edit' ? (
        <textarea
          value={draft}
          onChange={(e) => setDraft(e.target.value)}
          rows={18}
          placeholder="# Implementation Plan…"
          className="w-full rounded-2xl bg-slate-900 border border-slate-800 p-3 font-mono text-xs text-slate-100 leading-relaxed outline-none focus:border-sky-500"
        />
      ) : (
        <div className="rounded-2xl border border-slate-800 bg-slate-900/60 p-4">
          {task.planContent ? (
            <MarkdownPreview content={task.planContent} />
          ) : (
            <p className="text-xs text-slate-500">No PLAN.md synced yet for {task.code}.</p>
          )}
        </div>
      )}
    </main>
  );
}

function QuestionCard({
  question,
  onPreviewImage,
}: {
  question: AgentQuestion;
  onPreviewImage: (att: ReplyAttachment) => void;
}) {
  const [text, setText] = useState('');
  const [selected, setSelected] = useState<string[]>([]);
  const [attachments, setAttachments] = useState<ReplyAttachment[]>([]);
  const [dragOver, setDragOver] = useState(false);
  const [attachError, setAttachError] = useState('');
  const [submitting, setSubmitting] = useState(false);

  async function handleFiles(files: FileList | File[]) {
    setAttachError('');
    const res = await extractImageAttachments(files, attachments.length);
    if (res.added.length > 0) {
      setAttachments((prev) => [...prev, ...res.added]);
    }
    if (res.error) setAttachError(res.error);
  }

  async function submitReply(payload: {
    replyText?: string;
    selectedOptionIds?: string[];
    approved?: boolean;
  }) {
    if (!db) return;
    setSubmitting(true);
    try {
      const now = new Date().toISOString();
      await updateDoc(doc(db, 'tasks', question.taskCode, 'questions', question.id), {
        status: 'answered',
        response: {
          ...(payload.replyText?.trim() ? { text: payload.replyText.trim() } : {}),
          ...(payload.selectedOptionIds?.length ? { selectedOptionIds: payload.selectedOptionIds } : {}),
          ...(typeof payload.approved === 'boolean' ? { approved: payload.approved } : {}),
          ...(attachments.length > 0 ? { attachments } : {}),
          answeredByDeviceId: getOrCreateDeviceId(),
          source: 'phone',
          answeredAt: now,
        },
        updatedAt: now,
      });
      setText('');
      setAttachments([]);
      setAttachError('');
    } finally {
      setSubmitting(false);
    }
  }

  const isPending = question.status === 'pending';

  return (
    <div
      onDragOver={(e) => {
        if (!isPending) return;
        e.preventDefault();
        setDragOver(true);
      }}
      onDragLeave={() => setDragOver(false)}
      onDrop={(e) => {
        if (!isPending) return;
        e.preventDefault();
        setDragOver(false);
        if (e.dataTransfer.files?.length) {
          void handleFiles(e.dataTransfer.files);
        }
      }}
      className={`rounded-2xl border p-4 space-y-3 transition ${
        dragOver
          ? 'border-sky-400 bg-sky-500/10'
          : isPending
          ? 'border-amber-500/50 bg-amber-500/5'
          : 'border-slate-800 bg-slate-900/50'
      }`}
    >
      <div className="space-y-1.5">
        <div className="text-sm font-medium text-slate-100">
          <MarkdownPreview content={question.prompt} />
        </div>
        {question.contextSummary && (
          <div className="pt-1 border-t border-slate-800/70">
            <MarkdownPreview content={question.contextSummary} />
          </div>
        )}
      </div>

      {!isPending ? (
        <div className="space-y-2">
          <div className="flex items-start gap-1.5 text-xs text-emerald-400">
            <CheckCircle2 className="w-4 h-4 shrink-0 mt-0.5" />
            <span>
              Answered ({question.response?.source ?? question.status}):{' '}
              {question.response?.text ||
                question.response?.selectedOptionIds?.join(', ') ||
                (question.response?.approved === true ? 'Approved' : question.response?.approved === false ? 'Rejected' : 'Done')}
            </span>
          </div>
          {question.response?.attachments && question.response.attachments.length > 0 && (
            <AttachmentStrip
              attachments={question.response.attachments}
              onPreview={onPreviewImage}
            />
          )}
        </div>
      ) : (
        <div className="space-y-2.5">
          {question.type === 'approval' && (
            <div className="flex gap-2">
              <button
                disabled={submitting}
                onClick={() => void submitReply({ approved: true, replyText: text || 'Approved' })}
                className="flex-1 py-2.5 rounded-xl bg-emerald-500 text-slate-950 font-semibold text-xs"
              >
                Approve
              </button>
              <button
                disabled={submitting}
                onClick={() => void submitReply({ approved: false, replyText: text || 'Rejected' })}
                className="flex-1 py-2.5 rounded-xl bg-rose-500 text-slate-950 font-semibold text-xs"
              >
                Reject
              </button>
            </div>
          )}

          {(question.type === 'single_choice' || question.type === 'multi_choice') &&
            question.options && (
              <div className="space-y-1.5">
                {question.options.map((opt) => {
                  const active = selected.includes(opt.id);
                  return (
                    <button
                      key={opt.id}
                      onClick={() => {
                        if (question.type === 'single_choice') {
                          setSelected([opt.id]);
                        } else {
                          setSelected((prev) =>
                            prev.includes(opt.id) ? prev.filter((id) => id !== opt.id) : [...prev, opt.id]
                          );
                        }
                      }}
                      className={`w-full text-left px-3 py-2 rounded-xl border text-xs transition ${
                        active
                          ? 'border-sky-500 bg-sky-500/20 text-sky-200'
                          : 'border-slate-800 bg-slate-900 text-slate-300'
                      }`}
                    >
                      <div className="font-medium">{opt.label}</div>
                      {opt.description && <div className="text-slate-400 mt-0.5">{opt.description}</div>}
                    </button>
                  );
                })}
              </div>
            )}

          <textarea
            rows={2}
            value={text}
            onChange={(e) => setText(e.target.value)}
            onPaste={(e) => {
              const items = Array.from(e.clipboardData.files || []).filter((f) => f.type.startsWith('image/'));
              if (items.length > 0) {
                e.preventDefault();
                void handleFiles(items);
              }
            }}
            placeholder={
              dragOver
                ? 'Drop screenshot(s) here…'
                : question.type === 'text'
                ? 'Type your reply or paste/drop screenshots…'
                : 'Optional comment or screenshot…'
            }
            className="w-full rounded-xl bg-slate-950 border border-slate-800 p-2.5 text-sm outline-none focus:border-sky-500"
          />

          {attachments.length > 0 && (
            <AttachmentStrip
              attachments={attachments}
              onRemove={(id) => setAttachments((prev) => prev.filter((a) => a.id !== id))}
              onPreview={onPreviewImage}
            />
          )}

          <ImageDropButton
            attachments={attachments}
            onChange={setAttachments}
            label="Add reference screenshot"
          />

          {attachError && <p className="text-[11px] text-rose-300">{attachError}</p>}

          <button
            disabled={
              submitting ||
              (question.type === 'text' && !text.trim() && selected.length === 0 && attachments.length === 0)
            }
            onClick={() =>
              void submitReply({
                replyText: text,
                selectedOptionIds: selected.length > 0 ? selected : undefined,
              })
            }
            className="w-full py-2.5 rounded-xl bg-sky-500 disabled:opacity-40 text-slate-950 font-semibold text-sm"
          >
            Send Reply
          </button>
        </div>
      )}
    </div>
  );
}
