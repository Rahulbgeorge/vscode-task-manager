import React, { useState } from 'react';
import {
  AlertTriangle,
  Archive,
  CheckCircle2,
  ClipboardCopy,
  Clock,
  ExternalLink,
  FileCode2,
  FileText,
  Folder,
  FolderGit2,
  FolderOpen,
  GitBranch,
  GitPullRequest,
  Layers,
  Loader2,
  Play,
  RefreshCw,
  Rocket,
  Terminal,
  Trash2,
  X,
} from 'lucide-react';
import type {
  EditorChoice,
  EditorInfo,
  ExtensionSettings,
  LifecycleStage,
  Priority,
  Task,
  UpdateTaskPayload,
  WorkdocFileKey,
} from '../../../src/types';
import {
  DESCRIPTION_PREVIEW_WORDS,
  LIFECYCLE_STAGES,
  PIPELINE_STAGES,
  PRIORITY_LABELS,
  STAGE_LABELS,
  formatTaskTimestamp,
  truncateWords,
} from '../../../src/utils/taskUtils';

interface TaskDetailDrawerProps {
  task: Task;
  settings: ExtensionSettings;
  effectiveEditor?: EditorInfo;
  executing?: boolean;
  raisingPr?: boolean;
  onUpdate: (payload: UpdateTaskPayload) => void;
  onExecute: (taskId: string, withCli: boolean, editorOverride?: EditorChoice) => void;
  onRaisePr: (taskId: string) => void;
  onLaunch: (taskId: string, withCli: boolean, editorOverride?: EditorChoice) => void;
  onOpenWorkdocFile: (taskId: string, file: WorkdocFileKey) => void;
  onOpenWorkdocFolder: (taskId: string) => void;
  onCopyPrompt: (taskId: string) => void;
  onResync: (taskId: string) => void;
  onDelete: (taskId: string, removeWorktrees: boolean) => void;
  onClose: () => void;
}

const STEPPER_SHORT_LABELS: Partial<Record<LifecycleStage, string>> = {
  under_completion: 'Coding Done',
  pr_created: 'PR Created',
  in_production: 'Production',
};

const WORKDOC_FILES: Array<{ key: WorkdocFileKey; label: string; desc: string }> = [
  { key: 'TASK.md', label: 'TASK.md', desc: 'Spec, repos & @context' },
  { key: 'AGENT_PROMPT.md', label: 'AGENT_PROMPT.md', desc: 'AI sync instructions' },
  { key: 'PLAN.md', label: 'PLAN.md', desc: 'Implementation plan' },
  { key: 'PROGRESS.md', label: 'PROGRESS.md', desc: 'Completed work log' },
  { key: 'status.json', label: 'status.json', desc: 'Live watcher contract' },
];

export const TaskDetailDrawer: React.FC<TaskDetailDrawerProps> = ({
  task,
  settings,
  effectiveEditor,
  executing = false,
  raisingPr = false,
  onUpdate,
  onExecute,
  onRaisePr,
  onLaunch,
  onOpenWorkdocFile,
  onOpenWorkdocFolder,
  onCopyPrompt,
  onResync,
  onDelete,
  onClose,
}) => {
  const effectiveLabel = effectiveEditor?.label || settings.editor;
  const effectiveId = effectiveEditor?.id || settings.editor;
  const cliLabel = settings.launchCommand === 'claude' ? 'Claude Code' : settings.launchCommand;
  const [confirmDelete, setConfirmDelete] = useState(false);
  const [removeWorktrees, setRemoveWorktrees] = useState(false);
  const [newPrUrl, setNewPrUrl] = useState('');
  const [editingDesc, setEditingDesc] = useState(false);
  const [descDraft, setDescDraft] = useState(task.description);
  const [descExpanded, setDescExpanded] = useState(false);

  const stageIdx = PIPELINE_STAGES.indexOf(task.stage);
  const isStandalone = task.repos.length === 0;
  const descPreview = truncateWords(task.description || '', DESCRIPTION_PREVIEW_WORDS);
  const updatedTs = formatTaskTimestamp(task.lastSyncedAt || task.updatedAt || task.createdAt);
  const createdTs = formatTaskTimestamp(task.createdAt);

  const handleAddPrUrl = () => {
    const trimmed = newPrUrl.trim();
    if (!trimmed) return;
    const nextUrls = Array.from(new Set([...task.prUrls, trimmed]));
    onUpdate({
      id: task.id,
      prUrls: nextUrls,
      stage: task.stage === 'in_production' ? 'in_production' : 'pr_created',
    });
    setNewPrUrl('');
  };

  return (
    <div className="fixed inset-0 z-40 flex justify-end bg-black/50 backdrop-blur-[1px]">
      <div
        className="w-full max-w-xl h-full flex flex-col border-l shadow-2xl"
        style={{ background: 'var(--bg-elevated)', borderColor: 'var(--border)' }}
      >
        {/* Header */}
        <div className="flex items-start justify-between gap-3 px-5 py-4 border-b" style={{ borderColor: 'var(--border)' }}>
          <div className="min-w-0">
            <div className="flex items-center gap-2 mb-1">
              <span className="font-mono text-[11px] font-semibold px-2 py-0.5 rounded bg-sky-500/15 text-sky-300 border border-sky-500/30">
                {task.code}
              </span>
              {task.isDraft && (
                <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[10.5px] font-medium bg-amber-500/15 text-amber-300 border border-amber-500/35">
                  <Clock className="w-3 h-3" />
                  Draft · Delayed
                </span>
              )}
              <select
                value={task.priority}
                onChange={(e) => onUpdate({ id: task.id, priority: e.target.value as Priority })}
                className="text-[11px] px-2 py-0.5"
              >
                {(['P0', 'P1', 'P2', 'P3'] as Priority[]).map((p) => (
                  <option key={p} value={p}>
                    {PRIORITY_LABELS[p]}
                  </option>
                ))}
              </select>
            </div>
            <h2 className="text-base font-semibold leading-snug">{task.title}</h2>
          </div>
          <button type="button" onClick={onClose} className="p-1.5 rounded-md hover:bg-white/10">
            <X className="w-4 h-4" />
          </button>
        </div>

        {/* Body */}
        <div className="flex-1 overflow-y-auto px-5 py-4 space-y-5">
          {/* Draft Banner */}
          {task.isDraft && (
            <div
              className="rounded-lg border px-3.5 py-3 flex flex-col gap-2.5 text-xs"
              style={{
                background: 'rgba(251,191,36,0.08)',
                borderColor: 'rgba(251,191,36,0.35)',
              }}
            >
              <div className="flex items-start gap-2">
                <Clock className="w-4 h-4 text-amber-300 shrink-0 mt-0.5" />
                <div>
                  <div className="font-medium text-amber-200">Delayed Draft — Workspace Not Provisioned Yet</div>
                  <div className="text-[11px] mt-0.5" style={{ color: 'var(--fg-muted)' }}>
                    No git worktree or editor session has been started for this task. Click <strong>Execute Task</strong> when you are ready to run it.
                  </div>
                </div>
              </div>
              <div className="flex flex-wrap gap-2">
                <button
                  type="button"
                  disabled={executing}
                  onClick={() => onExecute(task.id, false)}
                  className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-md text-xs font-medium bg-emerald-600 hover:bg-emerald-500 text-white disabled:opacity-60"
                >
                  {executing ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Play className="w-3.5 h-3.5" />}
                  {executing ? 'Executing…' : `Execute in ${effectiveLabel}`}
                </button>
                {effectiveId !== 'antigravity' && (
                  <button
                    type="button"
                    disabled={executing}
                    onClick={() => onExecute(task.id, false, 'antigravity')}
                    className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-md border text-xs hover:bg-white/5 disabled:opacity-60"
                    style={{ borderColor: 'var(--border)' }}
                  >
                    <Rocket className="w-3.5 h-3.5 text-sky-400" />
                    Execute in Antigravity IDE
                  </button>
                )}
                {settings.launchCommand && (
                  <button
                    type="button"
                    disabled={executing}
                    onClick={() => onExecute(task.id, true)}
                    className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-md border text-xs hover:bg-white/5 disabled:opacity-60"
                    style={{ borderColor: 'var(--border)' }}
                  >
                    <Terminal className="w-3.5 h-3.5 text-emerald-400" />
                    Execute + {cliLabel}
                  </button>
                )}
              </div>
            </div>
          )}

          {/* Completed Coding / PR Created Actions */}
          {!task.isDraft && task.stage === 'under_completion' && (
            <div
              className="rounded-lg border px-3.5 py-3 flex flex-col gap-2.5 text-xs"
              style={{
                background: 'rgba(167,139,250,0.08)',
                borderColor: 'rgba(167,139,250,0.35)',
              }}
            >
              <div className="flex items-start gap-2">
                <GitPullRequest className="w-4 h-4 text-violet-300 shrink-0 mt-0.5" />
                <div>
                  <div className="font-medium text-violet-200">Completed Coding — Ready for Pull Request</div>
                  <div className="text-[11px] mt-0.5" style={{ color: 'var(--fg-muted)' }}>
                    Raise PR will commit pending changes, pull latest changes from each repo&apos;s base branch, check for merge issues, push the branch, create the PR, and move status to <strong>PR Created</strong>. You can also mark this task completed directly.
                  </div>
                </div>
              </div>
              <div className="flex flex-wrap gap-2">
                <button
                  type="button"
                  disabled={raisingPr}
                  onClick={() => onRaisePr(task.id)}
                  className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-md text-xs font-medium bg-violet-600 hover:bg-violet-500 text-white disabled:opacity-60"
                >
                  {raisingPr ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <GitPullRequest className="w-3.5 h-3.5" />}
                  {raisingPr ? 'Raising PR…' : 'Raise Pull Request'}
                </button>
                <button
                  type="button"
                  onClick={() => onUpdate({ id: task.id, stage: 'completed', checked: true })}
                  className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-md border text-xs hover:bg-white/5"
                  style={{ borderColor: 'var(--border)' }}
                >
                  <CheckCircle2 className="w-3.5 h-3.5 text-emerald-400" />
                  Mark as Completed
                </button>
              </div>
            </div>
          )}

          {!task.isDraft && task.stage === 'pr_created' && (
            <div
              className="rounded-lg border px-3.5 py-3 flex items-center justify-between gap-3 text-xs"
              style={{
                background: 'rgba(52,211,153,0.08)',
                borderColor: 'rgba(52,211,153,0.35)',
              }}
            >
              <div className="flex items-start gap-2">
                <CheckCircle2 className="w-4 h-4 text-emerald-300 shrink-0 mt-0.5" />
                <div>
                  <div className="font-medium text-emerald-200">PR Created — Ready to Complete</div>
                  <div className="text-[11px] mt-0.5" style={{ color: 'var(--fg-muted)' }}>
                    Once reviewed or merged, mark this task as completed.
                  </div>
                </div>
              </div>
              <button
                type="button"
                onClick={() => onUpdate({ id: task.id, stage: 'completed', checked: true })}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-md text-xs font-medium bg-emerald-600 hover:bg-emerald-500 text-white shrink-0"
              >
                <CheckCircle2 className="w-3.5 h-3.5" />
                Mark as Completed
              </button>
            </div>
          )}

          {/* Quick Actions */}
          {!task.isDraft && isStandalone && !task.checked && (
            <div className="flex flex-wrap gap-2">
              <button
                type="button"
                onClick={() => onUpdate({ id: task.id, stage: 'completed', checked: true })}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-md text-xs font-medium bg-emerald-600 hover:bg-emerald-500 text-white"
              >
                <CheckCircle2 className="w-3.5 h-3.5" />
                Mark as Completed
              </button>
            </div>
          )}

          {!task.isDraft && !isStandalone && (
            <div className="flex flex-wrap gap-2">
              <button
                type="button"
                onClick={() => onLaunch(task.id, false)}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-md text-xs font-medium"
                style={{ background: 'var(--accent)', color: 'var(--accent-fg)' }}
              >
                <Rocket className="w-3.5 h-3.5" />
                Open in {effectiveLabel}
              </button>
              {effectiveId !== 'antigravity' && (
                <button
                  type="button"
                  onClick={() => onLaunch(task.id, false, 'antigravity')}
                  className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-md border text-xs hover:bg-white/5"
                  style={{ borderColor: 'var(--border)' }}
                >
                  <Rocket className="w-3.5 h-3.5 text-sky-400" />
                  Open in Antigravity IDE
                </button>
              )}
              {settings.launchCommand && (
                <button
                  type="button"
                  onClick={() => onLaunch(task.id, true)}
                  className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-md border text-xs hover:bg-white/5"
                  style={{ borderColor: 'var(--border)' }}
                >
                  <Terminal className="w-3.5 h-3.5 text-emerald-400" />
                  Launch {cliLabel}
                </button>
              )}
              <button
                type="button"
                onClick={() => onCopyPrompt(task.id)}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-md border text-xs hover:bg-white/5"
                style={{ borderColor: 'var(--border)' }}
              >
                <ClipboardCopy className="w-3.5 h-3.5" />
                Copy Prompt
              </button>
              <button
                type="button"
                onClick={() => onResync(task.id)}
                className="inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-md border text-xs hover:bg-white/5"
                style={{ borderColor: 'var(--border)' }}
                title="Re-read workdoc/status.json"
              >
                <RefreshCw className="w-3.5 h-3.5" />
              </button>
            </div>
          )}

          {/* Sync error warning */}
          {task.syncError && (
            <div className="flex items-start gap-2 rounded-lg border border-red-500/40 bg-red-500/10 px-3 py-2 text-xs text-red-300">
              <AlertTriangle className="w-4 h-4 shrink-0 mt-0.5" />
              <div>
                <div className="font-medium">status.json sync error</div>
                <div className="opacity-90">{task.syncError}</div>
              </div>
            </div>
          )}

          {/* Lifecycle Pipeline */}
          <section className="rounded-lg border p-3.5 space-y-3" style={{ background: 'var(--bg-card)', borderColor: 'var(--border)' }}>
            <div className="flex items-center justify-between">
              <h3 className="text-xs font-semibold uppercase tracking-wide" style={{ color: 'var(--fg-muted)' }}>
                Lifecycle Stage
              </h3>
              <select
                value={task.stage}
                onChange={(e) => onUpdate({ id: task.id, stage: e.target.value as LifecycleStage })}
                className="text-xs px-2 py-1"
              >
                {LIFECYCLE_STAGES.map((st) => (
                  <option key={st} value={st}>
                    {STAGE_LABELS[st]}
                  </option>
                ))}
              </select>
            </div>

            <div className="grid grid-cols-6 gap-1">
              {PIPELINE_STAGES.map((st, idx) => {
                const reached = stageIdx >= idx && task.stage !== 'blocked';
                const current = task.stage === st;
                return (
                  <button
                    key={st}
                    type="button"
                    onClick={() => onUpdate({ id: task.id, stage: st })}
                    className="group text-left"
                    title={`Set stage to ${STAGE_LABELS[st]}`}
                  >
                    <div
                      className="h-1.5 rounded-full transition-colors"
                      style={{
                        background: current
                          ? '#38bdf8'
                          : reached
                            ? '#34d399'
                            : 'rgba(148,163,184,0.2)',
                      }}
                    />
                    <div
                      className="text-[10px] mt-1 truncate"
                      style={{ color: current ? 'var(--fg)' : 'var(--fg-muted)' }}
                    >
                      {STEPPER_SHORT_LABELS[st] ?? STAGE_LABELS[st]}
                    </div>
                  </button>
                );
              })}
            </div>

            <div className="flex flex-wrap items-center justify-between gap-2 text-[11px] pt-1" style={{ color: 'var(--fg-muted)' }}>
              <span>Progress: {task.progressPercent}%</span>
              <span
                title={`Updated: ${new Date(task.lastSyncedAt || task.updatedAt || task.createdAt).toLocaleString()}${createdTs ? `\nCreated: ${new Date(task.createdAt).toLocaleString()}` : ''}`}
              >
                {task.lastSyncedAt ? `Synced ${updatedTs}` : `Updated ${updatedTs}`}
                {createdTs ? ` · Created ${createdTs}` : ''}
              </span>
            </div>

            {task.statusSummary && (
              <p className="text-xs border-t pt-2" style={{ borderColor: 'var(--border)' }}>
                {task.statusSummary}
              </p>
            )}

            {task.blockers.length > 0 && (
              <div className="border-t pt-2 space-y-1" style={{ borderColor: 'var(--border)' }}>
                <div className="text-[11px] font-medium text-amber-300">Blockers</div>
                {task.blockers.map((b, i) => (
                  <div key={i} className="text-xs text-amber-200/90">
                    • {b}
                  </div>
                ))}
              </div>
            )}
          </section>

          {/* Description */}
          <section className="space-y-2">
            <div className="flex items-center justify-between">
              <h3 className="text-xs font-semibold uppercase tracking-wide" style={{ color: 'var(--fg-muted)' }}>
                Description
              </h3>
              {!editingDesc ? (
                <button
                  type="button"
                  onClick={() => {
                    setDescDraft(task.description);
                    setEditingDesc(true);
                  }}
                  className="text-[11px] hover:underline"
                  style={{ color: '#60a5fa' }}
                >
                  Edit
                </button>
              ) : (
                <div className="flex gap-2">
                  <button
                    type="button"
                    onClick={() => setEditingDesc(false)}
                    className="text-[11px]"
                    style={{ color: 'var(--fg-muted)' }}
                  >
                    Cancel
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      onUpdate({ id: task.id, description: descDraft });
                      setEditingDesc(false);
                    }}
                    className="text-[11px] font-medium text-sky-400"
                  >
                    Save
                  </button>
                </div>
              )}
            </div>
            {editingDesc ? (
              <textarea
                value={descDraft}
                onChange={(e) => setDescDraft(e.target.value)}
                rows={4}
                className="w-full px-3 py-2 text-xs"
              />
            ) : (
              <div>
                <p className="text-xs leading-relaxed whitespace-pre-wrap break-words" style={{ color: task.description ? 'var(--fg)' : 'var(--fg-muted)' }}>
                  {task.description
                    ? descExpanded || !descPreview.isTruncated
                      ? task.description.trim()
                      : descPreview.text
                    : 'No extended description provided.'}
                </p>
                {task.description && descPreview.isTruncated && (
                  <button
                    type="button"
                    onClick={() => setDescExpanded((prev) => !prev)}
                    className="mt-1.5 text-[11px] font-medium text-sky-400 hover:text-sky-300 hover:underline"
                  >
                    {descExpanded ? 'Show less' : `More (${descPreview.wordCount} words)`}
                  </button>
                )}
              </div>
            )}
          </section>

          {/* Workspace Repos */}
          <section className="space-y-2">
            <h3 className="text-xs font-semibold uppercase tracking-wide" style={{ color: 'var(--fg-muted)' }}>
              Workspace Repositories ({task.repos.length})
            </h3>
            {isStandalone ? (
              <div
                className="rounded-lg border border-dashed px-3 py-2.5 text-[11px]"
                style={{ borderColor: 'var(--border)', color: 'var(--fg-muted)' }}
              >
                Standalone task — no repositories attached.
              </div>
            ) : (
              <>
                <div className="space-y-1.5">
                  {task.repos.map((r) => (
                    <div
                      key={r.repoId}
                      className="flex items-center justify-between px-3 py-2 rounded-lg border text-xs"
                      style={{ background: 'var(--bg-card)', borderColor: 'var(--border)' }}
                    >
                      <div className="flex items-center gap-2 min-w-0">
                        <FolderGit2 className="w-3.5 h-3.5 text-sky-400 shrink-0" />
                        <span className="font-mono truncate">{task.code}_{r.name}</span>
                      </div>
                      <span className="flex items-center gap-1 text-[11px] font-mono shrink-0" style={{ color: 'var(--fg-muted)' }}>
                        <GitBranch className="w-3 h-3" />
                        {r.baseBranch} → {task.branchName}
                      </span>
                    </div>
                  ))}
                </div>
                <div className="text-[11px] font-mono truncate" style={{ color: 'var(--fg-muted)' }} title={task.workspacePath}>
                  {task.workspacePath}
                </div>
              </>
            )}
          </section>

          {/* Context Attachments */}
          {task.attachments.length > 0 && (
            <section className="space-y-2">
              <h3 className="text-xs font-semibold uppercase tracking-wide" style={{ color: 'var(--fg-muted)' }}>
                Attached Context ({task.attachments.length})
              </h3>
              <div className="flex flex-wrap gap-1.5">
                {task.attachments.map((att) => (
                  <span
                    key={att.id}
                    className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-md border text-[11px]"
                    style={{ background: 'var(--bg-card)', borderColor: 'var(--border)' }}
                  >
                    {att.kind === 'project' && <Layers className="w-3 h-3 text-purple-400" />}
                    {att.kind === 'repo' && <FolderGit2 className="w-3 h-3 text-sky-400" />}
                    {att.kind === 'folder' && <Folder className="w-3 h-3 text-amber-400" />}
                    {att.kind === 'file' && <FileCode2 className="w-3 h-3 text-emerald-400" />}
                    @{att.label}
                  </span>
                ))}
              </div>
            </section>
          )}

          {/* PR Links */}
          <section className="space-y-2">
            <h3 className="text-xs font-semibold uppercase tracking-wide" style={{ color: 'var(--fg-muted)' }}>
              Pull Requests
            </h3>
            {task.prUrls.length > 0 && (
              <ul className="space-y-1">
                {task.prUrls.map((url, idx) => (
                  <li key={idx}>
                    <a
                      href={url}
                      target="_blank"
                      rel="noreferrer"
                      className="inline-flex items-center gap-1.5 text-xs text-sky-400 hover:underline break-all"
                    >
                      <ExternalLink className="w-3 h-3 shrink-0" />
                      {url}
                    </a>
                  </li>
                ))}
              </ul>
            )}
            <div className="flex gap-2">
              <input
                type="text"
                value={newPrUrl}
                onChange={(e) => setNewPrUrl(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === 'Enter') {
                    e.preventDefault();
                    handleAddPrUrl();
                  }
                }}
                placeholder="Paste PR URL and press Enter..."
                className="flex-1 px-2.5 py-1.5 text-xs"
              />
              <button
                type="button"
                onClick={handleAddPrUrl}
                className="px-3 py-1.5 rounded-md border text-xs hover:bg-white/5"
                style={{ borderColor: 'var(--border)' }}
              >
                Add PR
              </button>
            </div>
          </section>

          {/* workdoc/ files */}
          {!isStandalone && (
          <section className="space-y-2">
            <div className="flex items-center justify-between">
              <h3 className="text-xs font-semibold uppercase tracking-wide" style={{ color: 'var(--fg-muted)' }}>
                workdoc/ Files
              </h3>
              {!task.isDraft && (
                <button
                  type="button"
                  onClick={() => onOpenWorkdocFolder(task.id)}
                  className="inline-flex items-center gap-1 text-[11px] text-sky-400 hover:underline"
                >
                  <FolderOpen className="w-3 h-3" />
                  Reveal Folder
                </button>
              )}
            </div>
            {task.isDraft ? (
              <div
                className="rounded-lg border border-dashed px-3 py-3 text-[11px]"
                style={{ borderColor: 'var(--border)', color: 'var(--fg-muted)' }}
              >
                <code>workdoc/</code> files and git worktrees will be generated when you click <strong>Execute Task</strong>.
              </div>
            ) : (
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-1.5">
                {WORKDOC_FILES.map((f) => (
                  <button
                    key={f.key}
                    type="button"
                    onClick={() => onOpenWorkdocFile(task.id, f.key)}
                    className="flex items-center gap-2 px-3 py-2 rounded-lg border text-left hover:bg-white/5 transition-colors"
                    style={{ background: 'var(--bg-card)', borderColor: 'var(--border)' }}
                  >
                    <FileText className="w-3.5 h-3.5 text-sky-400 shrink-0" />
                    <div className="min-w-0">
                      <div className="text-xs font-mono font-medium">{f.label}</div>
                      <div className="text-[10px]" style={{ color: 'var(--fg-muted)' }}>
                        {f.desc}
                      </div>
                    </div>
                  </button>
                ))}
              </div>
            )}
          </section>
          )}
        </div>

        {/* Footer */}
        <div
          className="px-5 py-3 border-t flex items-center justify-between gap-2"
          style={{ borderColor: 'var(--border)', background: 'var(--bg-card)' }}
        >
          <button
            type="button"
            onClick={() => onUpdate({ id: task.id, archived: !task.archived })}
            className="inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-md border text-xs hover:bg-white/5"
            style={{ borderColor: 'var(--border)' }}
          >
            {task.archived ? <CheckCircle2 className="w-3.5 h-3.5" /> : <Archive className="w-3.5 h-3.5" />}
            {task.archived ? 'Restore' : 'Archive'}
          </button>

          {!confirmDelete ? (
            <button
              type="button"
              onClick={() => setConfirmDelete(true)}
              className="inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-md border border-red-500/40 text-red-400 text-xs hover:bg-red-500/10"
            >
              <Trash2 className="w-3.5 h-3.5" />
              Delete
            </button>
          ) : (
            <div className="flex items-center gap-2 text-xs">
              <label className="inline-flex items-center gap-1.5 cursor-pointer" style={{ color: 'var(--fg-muted)' }}>
                <input
                  type="checkbox"
                  checked={removeWorktrees}
                  onChange={(e) => setRemoveWorktrees(e.target.checked)}
                />
                Remove worktrees
              </label>
              <button
                type="button"
                onClick={() => setConfirmDelete(false)}
                className="px-2 py-1 rounded border"
                style={{ borderColor: 'var(--border)' }}
              >
                Cancel
              </button>
              <button
                type="button"
                onClick={() => {
                  onDelete(task.id, removeWorktrees);
                  onClose();
                }}
                className="px-2.5 py-1 rounded bg-red-600 hover:bg-red-500 text-white font-medium"
              >
                Confirm
              </button>
            </div>
          )}
        </div>
      </div>
    </div>
  );
};
