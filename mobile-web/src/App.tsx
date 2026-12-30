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
  CheckCircle2,
  Edit3,
  ExternalLink,
  Eye,
  FileText,
  LogOut,
  MessageSquare,
  Save,
  Send,
} from 'lucide-react';
import {
  auth,
  db,
  getOrCreateDeviceId,
  googleProvider,
  isFirebaseConfigured,
  registerAndroidPushToken,
} from './firebase';

type LifecycleStage =
  | 'created'
  | 'in_progress'
  | 'under_completion'
  | 'completed'
  | 'pr_created'
  | 'in_production'
  | 'blocked';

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
  prUrls: string[];
  blockers: string[];
  waitingForReply: boolean;
  openQuestionCount: number;
  lastAgentMessage?: string;
  planContent?: string;
  planUpdatedAt?: string;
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

export function App() {
  const [user, setUser] = useState<User | null>(null);
  const [authReady, setAuthReady] = useState(false);
  const [tasks, setTasks] = useState<SyncedTask[]>([]);
  const [filter, setFilter] = useState<'all' | 'reply' | 'blocked' | 'done'>('all');
  const [selectedCode, setSelectedCode] = useState<string | null>(() => {
    const params = new URLSearchParams(window.location.search);
    return params.get('task');
  });
  const [pushStatus, setPushStatus] = useState<string>('');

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
    return unsub;
  }, [user]);

  const filteredTasks = useMemo(() => {
    return tasks.filter((t) => {
      if (filter === 'reply') return t.waitingForReply || t.openQuestionCount > 0;
      if (filter === 'blocked') return t.stage === 'blocked';
      if (filter === 'done') return t.checked || ['completed', 'pr_created', 'in_production'].includes(t.stage);
      return true;
    });
  }, [tasks, filter]);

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

      <div className="px-4 py-3 flex gap-2 overflow-x-auto">
        {([
          ['all', 'All'],
          ['reply', `Needs Reply${waitingCount ? ` (${waitingCount})` : ''}`],
          ['blocked', 'Blocked'],
          ['done', 'Done'],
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

      <main className="px-4 space-y-3">
        {filteredTasks.length === 0 ? (
          <div className="text-center py-12 text-sm text-slate-500">No tasks match this filter yet.</div>
        ) : (
          filteredTasks.map((task) => (
            <button
              key={task.code}
              onClick={() => {
                setSelectedCode(task.code);
                window.history.replaceState({}, '', `/?task=${encodeURIComponent(task.code)}`);
              }}
              className={`w-full text-left rounded-2xl p-4 border transition ${
                task.waitingForReply
                  ? 'bg-amber-500/5 border-amber-500/40'
                  : 'bg-slate-900/70 border-slate-800 hover:border-slate-700'
              }`}
            >
              <div className="flex items-center justify-between gap-2 mb-1.5">
                <div className="flex items-center gap-2">
                  <span className="font-mono text-xs font-bold text-sky-400">{task.code}</span>
                  <span className="text-[11px] px-1.5 py-0.5 rounded bg-slate-800 text-slate-300">
                    {task.priority}
                  </span>
                  {task.waitingForReply && (
                    <span className="text-[11px] px-2 py-0.5 rounded-full bg-amber-500/20 text-amber-300 font-medium">
                      Needs Reply
                    </span>
                  )}
                </div>
                <span className={`text-[11px] px-2 py-0.5 rounded-full ${STAGE_BADGE[task.stage]}`}>
                  {task.stage.replace(/_/g, ' ')}
                </span>
              </div>
              <div className="font-medium text-sm text-slate-100">{task.title}</div>
              {task.statusSummary && (
                <p className="text-xs text-slate-400 mt-1 line-clamp-2">{task.statusSummary}</p>
              )}
              <div className="mt-3 h-1.5 rounded-full bg-slate-800 overflow-hidden">
                <div
                  className="h-full bg-sky-500 transition-all"
                  style={{ width: `${task.progressPercent}%` }}
                />
              </div>
            </button>
          ))
        )}
      </main>
    </div>
  );
}

function TaskDetailView({ task, onBack }: { task: SyncedTask; onBack: () => void }) {
  const [tab, setTab] = useState<'chat' | 'plan'>('chat');
  const [questions, setQuestions] = useState<AgentQuestion[]>([]);
  const [events, setEvents] = useState<TaskEvent[]>([]);
  const [note, setNote] = useState('');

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

  async function sendNote() {
    if (!db || !note.trim()) return;
    const id = `cmd_${Date.now()}`;
    await setDoc(doc(db, 'tasks', task.code, 'commands', id), {
      id,
      taskCode: task.code,
      kind: 'user_note',
      payload: { text: note.trim() },
      status: 'queued',
      createdAt: new Date().toISOString(),
    });
    setNote('');
  }

  return (
    <div className="min-h-screen flex flex-col">
      <header className="sticky top-0 z-10 backdrop-blur bg-slate-950/90 border-b border-slate-800 px-4 py-3 flex items-center gap-3">
        <button onClick={onBack} className="p-1.5 rounded-lg bg-slate-900 border border-slate-800">
          <ArrowLeft className="w-4 h-4" />
        </button>
        <div className="min-w-0 flex-1">
          <div className="flex items-center gap-2">
            <span className="font-mono text-xs font-bold text-sky-400">{task.code}</span>
            <span className={`text-[11px] px-2 py-0.5 rounded-full ${STAGE_BADGE[task.stage]}`}>
              {task.stage.replace(/_/g, ' ')}
            </span>
          </div>
          <h2 className="text-sm font-semibold truncate">{task.title}</h2>
        </div>
      </header>

      <div className="px-4 py-2 border-b border-slate-800 flex gap-2 bg-slate-950/70">
        <button
          onClick={() => setTab('chat')}
          className={`flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-medium transition ${
            tab === 'chat' ? 'bg-sky-500 text-slate-950' : 'bg-slate-900 text-slate-300 border border-slate-800'
          }`}
        >
          <MessageSquare className="w-3.5 h-3.5" /> Replies & Feed
        </button>
        <button
          onClick={() => setTab('plan')}
          className={`flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-medium transition ${
            tab === 'plan' ? 'bg-sky-500 text-slate-950' : 'bg-slate-900 text-slate-300 border border-slate-800'
          }`}
        >
          <FileText className="w-3.5 h-3.5" /> PLAN.md
        </button>
      </div>

      {tab === 'plan' ? (
        <PlanPreviewEditor task={task} />
      ) : (
      <main className="flex-1 p-4 space-y-4 pb-24">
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

        {questions.length > 0 && (
          <section className="space-y-3">
            <h3 className="text-xs font-semibold uppercase tracking-wider text-slate-400">
              AI Follow-up Questions
            </h3>
            {questions.map((q) => (
              <QuestionCard key={q.id} question={q} />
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
                  {e.body && <p className="text-xs text-slate-400 mt-0.5">{e.body}</p>}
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
      <footer className="fixed bottom-0 inset-x-0 bg-slate-950/95 border-t border-slate-800 p-3 flex gap-2">
        <input
          value={note}
          onChange={(e) => setNote(e.target.value)}
          placeholder="Send a note to this AI task…"
          className="flex-1 rounded-xl bg-slate-900 border border-slate-800 px-3 py-2.5 text-sm outline-none focus:border-sky-500"
        />
        <button
          onClick={() => void sendNote()}
          disabled={!note.trim()}
          className="px-4 py-2.5 rounded-xl bg-sky-500 disabled:opacity-40 text-slate-950 font-semibold"
        >
          <Send className="w-4 h-4" />
        </button>
      </footer>
      )}
    </div>
  );
}

function PlanPreviewEditor({ task }: { task: SyncedTask }) {
  const [mode, setMode] = useState<'preview' | 'edit'>('preview');
  const [draft, setDraft] = useState(task.planContent || '');
  const [saving, setSaving] = useState(false);
  const [savedMsg, setSavedMsg] = useState('');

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

function MarkdownPreview({ content }: { content: string }) {
  const lines = content.split('\n');
  const blocks: React.ReactNode[] = [];
  let inCode = false;
  let codeLines: string[] = [];

  lines.forEach((line, idx) => {
    if (line.trim().startsWith('```')) {
      if (inCode) {
        blocks.push(
          <pre key={`code-${idx}`} className="my-2 p-2.5 rounded-xl bg-slate-950 border border-slate-800 overflow-x-auto text-[11px] font-mono text-sky-200">
            <code>{codeLines.join('\n')}</code>
          </pre>
        );
        codeLines = [];
      }
      inCode = !inCode;
      return;
    }
    if (inCode) {
      codeLines.push(line);
      return;
    }
    if (line.startsWith('### ')) {
      blocks.push(<h3 key={idx} className="text-sm font-semibold text-slate-100 mt-3 mb-1">{line.slice(4)}</h3>);
    } else if (line.startsWith('## ')) {
      blocks.push(<h2 key={idx} className="text-base font-bold text-sky-300 mt-4 mb-1.5">{line.slice(3)}</h2>);
    } else if (line.startsWith('# ')) {
      blocks.push(<h1 key={idx} className="text-lg font-bold text-slate-50 mb-2">{line.slice(2)}</h1>);
    } else if (/^- \[[ xX]\] /.test(line.trim())) {
      const checked = /^- \[[xX]\] /.test(line.trim());
      blocks.push(
        <div key={idx} className="flex items-start gap-2 text-xs text-slate-200 my-1">
          <input type="checkbox" readOnly checked={checked} className="mt-0.5 accent-sky-500" />
          <span className={checked ? 'line-through text-slate-400' : ''}>{line.trim().slice(6)}</span>
        </div>
      );
    } else if (line.trim().startsWith('- ')) {
      blocks.push(<li key={idx} className="ml-4 list-disc text-xs text-slate-300 my-0.5">{line.trim().slice(2)}</li>);
    } else if (!line.trim()) {
      blocks.push(<div key={idx} className="h-2" />);
    } else {
      blocks.push(<p key={idx} className="text-xs text-slate-300 leading-relaxed">{line}</p>);
    }
  });

  return <div className="space-y-0.5">{blocks}</div>;
}

function QuestionCard({ question }: { question: AgentQuestion }) {
  const [text, setText] = useState('');
  const [selected, setSelected] = useState<string[]>([]);
  const [submitting, setSubmitting] = useState(false);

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
          answeredByDeviceId: getOrCreateDeviceId(),
          source: 'phone',
          answeredAt: now,
        },
        updatedAt: now,
      });
    } finally {
      setSubmitting(false);
    }
  }

  const isPending = question.status === 'pending';

  return (
    <div
      className={`rounded-2xl border p-4 space-y-3 ${
        isPending ? 'border-amber-500/50 bg-amber-500/5' : 'border-slate-800 bg-slate-900/50'
      }`}
    >
      <div className="space-y-1">
        <p className="text-sm font-medium text-slate-100">{question.prompt}</p>
        {question.contextSummary && (
          <p className="text-xs text-slate-400 whitespace-pre-wrap">{question.contextSummary}</p>
        )}
      </div>

      {!isPending ? (
        <div className="flex items-center gap-1.5 text-xs text-emerald-400">
          <CheckCircle2 className="w-4 h-4" />
          Answered ({question.response?.source ?? question.status}):{' '}
          {question.response?.text ||
            question.response?.selectedOptionIds?.join(', ') ||
            (question.response?.approved === true ? 'Approved' : question.response?.approved === false ? 'Rejected' : 'Done')}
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
            placeholder={question.type === 'text' ? 'Type your reply…' : 'Optional comment…'}
            className="w-full rounded-xl bg-slate-950 border border-slate-800 p-2.5 text-sm outline-none focus:border-sky-500"
          />

          <button
            disabled={submitting || (question.type === 'text' && !text.trim() && selected.length === 0)}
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
