import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertCircle,
  AtSign,
  Clock,
  FileCode2,
  Folder,
  FolderGit2,
  FolderPlus,
  GitBranch,
  Layers,
  Loader2,
  Plus,
  Rocket,
  X,
} from 'lucide-react';
import type {
  ContextAttachment,
  CreateTaskPayload,
  DiscoveredRepo,
  EditorInfo,
  ExtensionSettings,
  MentionItem,
  Priority,
  Project,
  RepoBranchOverride,
  Task,
  TaskRepoRef,
} from '../../../src/types';
import {
  PRIORITY_LABELS,
  isValidTaskCode,
  normalizeTaskCode,
  suggestTaskCode,
} from '../../../src/utils/taskUtils';
import { MentionPicker } from './MentionPicker';

interface CreateTaskModalProps {
  tasks: Task[];
  repos: DiscoveredRepo[];
  projects: Project[];
  branchOverrides: RepoBranchOverride;
  settings: ExtensionSettings;
  effectiveEditor?: EditorInfo;
  submitting: boolean;
  error?: string;
  onSearchMentions: (query: string) => Promise<MentionItem[]>;
  onPickFolder: (purpose: 'repoRoot' | 'workspacesRoot' | 'customEditor' | 'existingFolder') => Promise<string | null>;
  onSubmit: (payload: CreateTaskPayload) => void;
  onOpenSettings: () => void;
  onOpenProjects: () => void;
  onClose: () => void;
}

export const CreateTaskModal: React.FC<CreateTaskModalProps> = ({
  tasks,
  repos,
  projects,
  branchOverrides,
  settings,
  effectiveEditor,
  submitting,
  error,
  onSearchMentions,
  onPickFolder,
  onSubmit,
  onOpenSettings,
  onOpenProjects,
  onClose,
}) => {
  const existingCodes = useMemo(() => new Set(tasks.map((t) => t.code.toUpperCase())), [tasks]);

  const [title, setTitle] = useState('');
  const [code, setCode] = useState('');
  const [codeTouched, setCodeTouched] = useState(false);
  const [description, setDescription] = useState('');
  const [priority, setPriority] = useState<Priority>('P2');
  const [projectId, setProjectId] = useState('');
  const [selectedRepos, setSelectedRepos] = useState<TaskRepoRef[]>([]);
  const [attachments, setAttachments] = useState<ContextAttachment[]>([]);
  const [launchAfterCreate, setLaunchAfterCreate] = useState(settings.autoLaunchOnCreate);

  // @repo_name picker for mandatory workspace repos
  const [repoQuery, setRepoQuery] = useState('');
  const [repoPickerOpen, setRepoPickerOpen] = useState(false);
  const [repoSuggestions, setRepoSuggestions] = useState<MentionItem[]>([]);
  const [repoLoading, setRepoLoading] = useState(false);

  // Create fresh git repo inline form
  const [newRepoOpen, setNewRepoOpen] = useState(false);
  const [newRepoName, setNewRepoName] = useState('');
  const [newRepoParent, setNewRepoParent] = useState(
    settings.repoRoots[0] || settings.workspacesRoot || '~/ai-task-workspaces'
  );
  const [newRepoBranch, setNewRepoBranch] = useState(settings.defaultBaseBranch || 'development');
  const [newRepoError, setNewRepoError] = useState('');

  // @mention picker for description / context attachments
  const [ctxPickerOpen, setCtxPickerOpen] = useState(false);
  const [ctxQuery, setCtxQuery] = useState('');
  const [ctxSuggestions, setCtxSuggestions] = useState<MentionItem[]>([]);
  const [ctxLoading, setCtxLoading] = useState(false);
  const [mentionSpan, setMentionSpan] = useState<{ start: number; end: number } | null>(null);
  const descRef = useRef<HTMLTextAreaElement>(null);

  useEffect(() => {
    if (!codeTouched && title.trim()) {
      setCode(suggestTaskCode(title, existingCodes));
    }
  }, [title, codeTouched, existingCodes]);

  // Query repo suggestions
  useEffect(() => {
    if (!repoPickerOpen) return;
    let active = true;
    setRepoLoading(true);
    const cleaned = repoQuery.replace(/^@+/, '');
    const timer = setTimeout(() => {
      onSearchMentions(cleaned).then((items) => {
        if (!active) return;
        setRepoSuggestions(items.filter((i) => i.kind === 'repo' || i.kind === 'project'));
        setRepoLoading(false);
      });
    }, 80);
    return () => {
      active = false;
      clearTimeout(timer);
    };
  }, [repoQuery, repoPickerOpen, onSearchMentions]);

  // Query context attachment suggestions
  useEffect(() => {
    if (!ctxPickerOpen) return;
    let active = true;
    setCtxLoading(true);
    const timer = setTimeout(() => {
      onSearchMentions(ctxQuery).then((items) => {
        if (!active) return;
        setCtxSuggestions(items);
        setCtxLoading(false);
      });
    }, 80);
    return () => {
      active = false;
      clearTimeout(timer);
    };
  }, [ctxQuery, ctxPickerOpen, onSearchMentions]);

  const codeValid = isValidTaskCode(code);
  const codeDuplicate = existingCodes.has(code);

  const addRepoById = (repo: DiscoveredRepo) => {
    setSelectedRepos((prev) => {
      if (prev.some((r) => r.repoId === repo.id)) return prev;
      return [
        ...prev,
        {
          repoId: repo.id,
          name: repo.name,
          localPath: repo.localPath,
          baseBranch: branchOverrides[repo.id] || repo.baseBranch,
          remoteName: repo.remoteName,
        },
      ];
    });
  };

  const handleAddNewRepo = () => {
    const cleanedName = newRepoName.trim().replace(/[^a-zA-Z0-9._-]/g, '-').replace(/^-+|-+$/g, '');
    const parent = newRepoParent.trim().replace(/[/\\]+$/, '');
    if (!cleanedName) {
      setNewRepoError('Enter a repository name (letters, numbers, -, _, .).');
      return;
    }
    if (!parent) {
      setNewRepoError('Choose a parent folder space for the new repo.');
      return;
    }
    const localPath = `${parent}/${cleanedName}`;
    const repoId = `new:${localPath}`;
    if (selectedRepos.some((r) => r.localPath === localPath)) {
      setNewRepoError('That repo path is already added to this task.');
      return;
    }
    setSelectedRepos((prev) => [
      ...prev,
      {
        repoId,
        name: cleanedName,
        localPath,
        baseBranch: newRepoBranch.trim() || settings.defaultBaseBranch || 'development',
        remoteName: '',
        mode: 'new_repo',
      },
    ]);
    setNewRepoName('');
    setNewRepoError('');
    setNewRepoOpen(false);
  };

  const handleInitExistingFolder = async () => {
    const picked = await onPickFolder('existingFolder');
    if (!picked) return;
    const cleanPath = picked.replace(/[/\\]+$/, '');
    const folderName = cleanPath.split(/[/\\]/).filter(Boolean).pop() || 'project';
    const repoId = `init:${cleanPath}`;
    setSelectedRepos((prev) => {
      if (prev.some((r) => r.localPath === cleanPath)) return prev;
      return [
        ...prev,
        {
          repoId,
          name: folderName,
          localPath: cleanPath,
          baseBranch: settings.defaultBaseBranch || 'development',
          remoteName: '',
          mode: 'init_existing',
        },
      ];
    });
  };

  const handleSelectRepoItem = (item: MentionItem) => {
    if (item.kind === 'project' && item.projectRepoIds) {
      for (const rid of item.projectRepoIds) {
        const found = repos.find((r) => r.id === rid);
        if (found) addRepoById(found);
      }
      const matchedProject = projects.find((p) => `project:${p.id}` === item.id);
      if (matchedProject && !projectId) {
        setProjectId(matchedProject.id);
      }
    } else if (item.kind === 'repo' && item.repoId) {
      const found = repos.find((r) => r.id === item.repoId);
      if (found) addRepoById(found);
    }
    setRepoQuery('');
    setRepoPickerOpen(false);
  };

  const handleSelectContextItem = (item: MentionItem) => {
    const newAtt: ContextAttachment = {
      id: item.id,
      kind: item.kind,
      label: item.label,
      repoId: item.repoId,
      repoName: item.repoName,
      absolutePath: item.absolutePath,
      relativePath: item.relativePath,
    };
    setAttachments((prev) => (prev.some((a) => a.id === newAtt.id) ? prev : [...prev, newAtt]));

    // Also auto-add repo to workspace repos if user explicitly @mentions a repo
    if (item.kind === 'repo' && item.repoId) {
      const found = repos.find((r) => r.id === item.repoId);
      if (found) addRepoById(found);
    }

    if (mentionSpan) {
      const before = description.slice(0, mentionSpan.start);
      const after = description.slice(mentionSpan.end);
      setDescription(`${before}${item.token} ${after}`);
    }
    setMentionSpan(null);
    setCtxPickerOpen(false);
    setCtxQuery('');
  };

  const handleDescriptionChange = (e: React.ChangeEvent<HTMLTextAreaElement>) => {
    const value = e.target.value;
    const caret = e.target.selectionStart ?? value.length;
    setDescription(value);

    const beforeCaret = value.slice(0, caret);
    const match = beforeCaret.match(/(^|\s)@([^\s@]*)$/);
    if (match) {
      const start = caret - match[2].length - 1;
      setMentionSpan({ start, end: caret });
      setCtxQuery(match[2]);
      setCtxPickerOpen(true);
    } else {
      setMentionSpan(null);
      setCtxPickerOpen(false);
    }
  };

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    if (!title.trim() || !codeValid || codeDuplicate) return;
    onSubmit({
      code,
      title: title.trim(),
      description,
      priority,
      projectId: projectId || undefined,
      repos: selectedRepos,
      attachments,
      launchAfterCreate: selectedRepos.length > 0 ? launchAfterCreate : false,
      isDraft: false,
    });
  };

  const handleSaveDraft = () => {
    if (!title.trim() || !codeValid || codeDuplicate || submitting) return;
    onSubmit({
      code,
      title: title.trim(),
      description,
      priority,
      projectId: projectId || undefined,
      repos: selectedRepos,
      attachments,
      launchAfterCreate: false,
      isDraft: true,
    });
  };

  const canSaveDraft = Boolean(title.trim()) && codeValid && !codeDuplicate && !submitting;
  const canSubmit = canSaveDraft;
  const isStandalone = selectedRepos.length === 0;

  return (
    <div className="fixed inset-0 z-40 flex items-center justify-center bg-black/60 backdrop-blur-[2px] p-4">
      <div
        className="w-full max-w-2xl max-h-[90vh] flex flex-col rounded-xl border shadow-2xl overflow-hidden"
        style={{ background: 'var(--bg-elevated)', borderColor: 'var(--border)' }}
      >
        <div
          className="flex items-center justify-between px-5 py-3.5 border-b"
          style={{ borderColor: 'var(--border)' }}
        >
          <div>
            <h2 className="text-sm font-semibold">{isStandalone ? 'New Task' : 'New Task & Dedicated Workspace'}</h2>
            <p className="text-[11px]" style={{ color: 'var(--fg-muted)' }}>
              {isStandalone
                ? 'Creates a standalone task you can track and mark completed manually (no repo required).'
                : (
                  <>
                    Creates isolated git worktrees (<code>{code || 'CODE'}_&lt;repo&gt;</code>) and <code>workdoc/</code> sync files.
                  </>
                )}
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="p-1.5 rounded-md hover:bg-white/10 transition-colors"
            title="Close"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <form onSubmit={handleSubmit} className="flex-1 overflow-y-auto px-5 py-4 space-y-4">
          {error && (
            <div className="flex items-start gap-2 rounded-lg border border-red-500/40 bg-red-500/10 px-3 py-2 text-xs text-red-300">
              <AlertCircle className="w-4 h-4 shrink-0 mt-0.5" />
              <span>{error}</span>
            </div>
          )}

          {repos.length === 0 && (
            <div className="flex items-center justify-between gap-3 rounded-lg border border-sky-500/35 bg-sky-500/10 px-3 py-2 text-xs text-sky-200">
              <span>No existing repos scanned yet — use <strong>+ New Repo</strong> or <strong>+ Init Folder</strong> below, or add folder spaces in Settings.</span>
              <button
                type="button"
                onClick={() => {
                  onClose();
                  onOpenSettings();
                }}
                className="px-2.5 py-1 rounded bg-sky-500/20 hover:bg-sky-500/30 font-medium shrink-0"
              >
                Settings
              </button>
            </div>
          )}

          {/* Title */}
          <div>
            <label className="block text-xs font-medium mb-1">Task Title *</label>
            <input
              type="text"
              value={title}
              onChange={(e) => setTitle(e.target.value)}
              placeholder="e.g., Security improvement pipeline"
              className="w-full px-3 py-2"
              autoFocus
            />
          </div>

          {/* Code + Priority + Project */}
          <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
            <div>
              <label className="block text-xs font-medium mb-1">
                Task Code (5 chars) *
              </label>
              <input
                type="text"
                value={code}
                onChange={(e) => {
                  setCodeTouched(true);
                  setCode(normalizeTaskCode(e.target.value));
                }}
                placeholder="SEC01"
                maxLength={5}
                className="w-full px-3 py-2 font-mono uppercase tracking-wider"
              />
              {code && !codeValid && (
                <p className="text-[11px] text-red-400 mt-1">Must be exactly 5 letters/digits.</p>
              )}
              {codeValid && codeDuplicate && (
                <p className="text-[11px] text-red-400 mt-1">Code already exists.</p>
              )}
            </div>

            <div>
              <label className="block text-xs font-medium mb-1">Priority</label>
              <select
                value={priority}
                onChange={(e) => setPriority(e.target.value as Priority)}
                className="w-full px-2.5 py-2"
              >
                {(['P0', 'P1', 'P2', 'P3'] as Priority[]).map((p) => (
                  <option key={p} value={p}>
                    {PRIORITY_LABELS[p]}
                  </option>
                ))}
              </select>
            </div>

            <div>
              <div className="flex items-center justify-between mb-1">
                <label className="block text-xs font-medium">Workspace Group (optional)</label>
                <button
                  type="button"
                  onClick={onOpenProjects}
                  className="text-[10.5px] text-purple-300 hover:underline"
                >
                  + Manage
                </button>
              </div>
              <select
                value={projectId}
                onChange={(e) => {
                  const nextId = e.target.value;
                  setProjectId(nextId);
                  if (nextId) {
                    const proj = projects.find((p) => p.id === nextId);
                    if (proj) {
                      for (const rid of proj.repoIds) {
                        const found = repos.find((r) => r.id === rid);
                        if (found) addRepoById(found);
                      }
                    }
                  }
                }}
                className="w-full px-2.5 py-2"
              >
                <option value="">None (pick repos manually)</option>
                {projects.map((p) => (
                  <option key={p.id} value={p.id}>
                    {p.name} ({p.repoIds.length})
                  </option>
                ))}
              </select>
            </div>
          </div>

          {/* Mandatory Repos via @repo_name or Create Fresh / Init Existing */}
          <div className="relative">
            <div className="flex flex-wrap items-center justify-between gap-2 mb-1">
              <label className="text-xs font-medium">
                Workspace Repos (optional){' '}
                <span style={{ color: 'var(--fg-muted)' }}>(@repo_name, new repo, or leave empty for a standalone task)</span>
              </label>
              <div className="flex items-center gap-1.5">
                <button
                  type="button"
                  onClick={() => {
                    setNewRepoError('');
                    setNewRepoOpen((prev) => !prev);
                  }}
                  className="inline-flex items-center gap-1 text-[11px] px-2 py-0.5 rounded border hover:bg-white/5 text-emerald-300"
                  style={{ borderColor: 'rgba(52,211,153,0.4)' }}
                >
                  <Plus className="w-3 h-3" />
                  New Repo
                </button>
                <button
                  type="button"
                  onClick={() => void handleInitExistingFolder()}
                  className="inline-flex items-center gap-1 text-[11px] px-2 py-0.5 rounded border hover:bg-white/5 text-amber-300"
                  style={{ borderColor: 'rgba(251,191,36,0.4)' }}
                  title="Pick an existing folder and initialize git if needed"
                >
                  <FolderPlus className="w-3 h-3" />
                  Init Folder
                </button>
              </div>
            </div>

            {newRepoOpen && (
              <div
                className="mb-2 rounded-lg border p-3 space-y-2.5 text-xs"
                style={{ background: 'var(--bg-card)', borderColor: 'rgba(52,211,153,0.35)' }}
              >
                <div className="flex items-center justify-between">
                  <span className="font-medium text-emerald-300">Create Fresh Git Repository</span>
                  <button
                    type="button"
                    onClick={() => setNewRepoOpen(false)}
                    className="p-0.5 rounded hover:bg-white/10"
                  >
                    <X className="w-3.5 h-3.5" />
                  </button>
                </div>
                {newRepoError && <div className="text-[11px] text-red-400">{newRepoError}</div>}
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                  <div>
                    <label className="block text-[10.5px] mb-1" style={{ color: 'var(--fg-muted)' }}>
                      Repo Name *
                    </label>
                    <input
                      type="text"
                      value={newRepoName}
                      onChange={(e) => {
                        setNewRepoName(e.target.value);
                        setNewRepoError('');
                      }}
                      placeholder="e.g., billing-api"
                      className="w-full px-2.5 py-1.5 font-mono text-xs"
                    />
                  </div>
                  <div>
                    <label className="block text-[10.5px] mb-1" style={{ color: 'var(--fg-muted)' }}>
                      Initial Branch
                    </label>
                    <input
                      type="text"
                      value={newRepoBranch}
                      onChange={(e) => setNewRepoBranch(e.target.value)}
                      placeholder="development"
                      className="w-full px-2.5 py-1.5 font-mono text-xs"
                    />
                  </div>
                </div>
                <div>
                  <label className="block text-[10.5px] mb-1" style={{ color: 'var(--fg-muted)' }}>
                    Parent Folder Space
                  </label>
                  <div className="flex gap-1.5">
                    <input
                      type="text"
                      list="repo-parent-options"
                      value={newRepoParent}
                      onChange={(e) => setNewRepoParent(e.target.value)}
                      placeholder="~/code"
                      className="flex-1 px-2.5 py-1.5 font-mono text-xs"
                    />
                    <datalist id="repo-parent-options">
                      {settings.repoRoots.map((root) => (
                        <option key={root} value={root} />
                      ))}
                      <option value={settings.workspacesRoot} />
                    </datalist>
                    <button
                      type="button"
                      onClick={async () => {
                        const picked = await onPickFolder('repoRoot');
                        if (picked) setNewRepoParent(picked);
                      }}
                      className="px-2 py-1 rounded border text-[11px] hover:bg-white/5"
                      style={{ borderColor: 'var(--border)' }}
                    >
                      Browse
                    </button>
                  </div>
                </div>
                <div className="flex items-center justify-between pt-1">
                  <span className="text-[10.5px] font-mono truncate" style={{ color: 'var(--fg-muted)' }}>
                    {newRepoName.trim() ? `${newRepoParent.replace(/[/\\]+$/, '')}/${newRepoName.trim()}` : 'Creates git init + initial commit on workspace creation'}
                  </span>
                  <button
                    type="button"
                    onClick={handleAddNewRepo}
                    className="px-3 py-1 rounded bg-emerald-600 hover:bg-emerald-500 text-white text-[11px] font-medium shrink-0"
                  >
                    Add New Repo
                  </button>
                </div>
              </div>
            )}

            <div className="flex items-center gap-2">
              <div className="relative flex-1">
                <AtSign
                  className="w-3.5 h-3.5 absolute left-2.5 top-1/2 -translate-y-1/2 pointer-events-none"
                  style={{ color: 'var(--fg-muted)' }}
                />
                <input
                  type="text"
                  value={repoQuery}
                  onFocus={() => setRepoPickerOpen(true)}
                  onBlur={() => setTimeout(() => setRepoPickerOpen(false), 150)}
                  onChange={(e) => {
                    setRepoQuery(e.target.value);
                    setRepoPickerOpen(true);
                  }}
                  placeholder="Type @repo_name or project name..."
                  className="w-full pl-8 pr-3 py-2"
                />
              </div>
            </div>

            {repoPickerOpen && (
              <div className="absolute left-0 right-0 mt-1 z-50">
                <MentionPicker
                  items={repoSuggestions}
                  loading={repoLoading}
                  emptyHint={
                    repos.length === 0
                      ? 'Add folder spaces in Settings, or use + New Repo / + Init Folder.'
                      : 'No matching repos found.'
                  }
                  onSelect={handleSelectRepoItem}
                  onClose={() => setRepoPickerOpen(false)}
                />
              </div>
            )}

            {selectedRepos.length > 0 && (
              <div className="mt-2 space-y-1.5">
                {selectedRepos.map((r) => (
                  <div
                    key={r.repoId}
                    className="flex items-center justify-between gap-2 px-2.5 py-1.5 rounded-lg border text-xs"
                    style={{ background: 'var(--bg-card)', borderColor: 'var(--border)' }}
                  >
                    <div className="flex items-center gap-2 min-w-0">
                      <FolderGit2 className="w-3.5 h-3.5 text-sky-400 shrink-0" />
                      <div className="min-w-0">
                        <div className="flex items-center gap-1.5">
                          <span className="font-mono font-medium truncate">
                            {code || 'CODE'}_{r.name}
                          </span>
                          {r.mode === 'new_repo' && (
                            <span className="text-[9.5px] font-semibold px-1.5 py-0.5 rounded bg-emerald-500/20 text-emerald-300 border border-emerald-500/30 shrink-0">
                              NEW REPO
                            </span>
                          )}
                          {r.mode === 'init_existing' && (
                            <span className="text-[9.5px] font-semibold px-1.5 py-0.5 rounded bg-amber-500/20 text-amber-300 border border-amber-500/30 shrink-0">
                              INIT GIT
                            </span>
                          )}
                        </div>
                        {(r.mode === 'new_repo' || r.mode === 'init_existing') && (
                          <div className="text-[10px] font-mono truncate" style={{ color: 'var(--fg-muted)' }}>
                            {r.localPath}
                          </div>
                        )}
                      </div>
                    </div>
                    <div className="flex items-center gap-2 shrink-0">
                      <span className="flex items-center gap-1 text-[11px]" style={{ color: 'var(--fg-muted)' }}>
                        <GitBranch className="w-3 h-3" />
                        base:
                      </span>
                      <input
                        type="text"
                        value={r.baseBranch}
                        onChange={(e) => {
                          const nextBranch = e.target.value;
                          setSelectedRepos((prev) =>
                            prev.map((item) => (item.repoId === r.repoId ? { ...item, baseBranch: nextBranch } : item))
                          );
                        }}
                        className="w-28 px-2 py-0.5 text-[11px] font-mono"
                      />
                      <button
                        type="button"
                        onClick={() => setSelectedRepos((prev) => prev.filter((item) => item.repoId !== r.repoId))}
                        className="p-0.5 rounded hover:bg-white/10"
                        title="Remove repo"
                      >
                        <X className="w-3.5 h-3.5" />
                      </button>
                    </div>
                  </div>
                ))}
              </div>
            )}
          </div>

          {/* Description + inline @mention context */}
          <div className="relative">
            <div className="flex items-center justify-between mb-1">
              <label className="text-xs font-medium">
                Description & Context{' '}
                <span style={{ color: 'var(--fg-muted)' }}>(supports @repo or @repo/path)</span>
              </label>
              <button
                type="button"
                onClick={() => {
                  setMentionSpan(null);
                  setCtxQuery('');
                  setCtxPickerOpen((prev) => !prev);
                }}
                className="inline-flex items-center gap-1 text-[11px] px-2 py-0.5 rounded border hover:bg-white/5"
                style={{ borderColor: 'var(--border)', color: 'var(--fg-muted)' }}
              >
                <AtSign className="w-3 h-3" />
                Attach Context
              </button>
            </div>
            <textarea
              ref={descRef}
              value={description}
              onChange={handleDescriptionChange}
              rows={4}
              placeholder="Describe the task goals, constraints, or acceptance criteria. Type @repo_name/path to reference specific files or folders..."
              className="w-full px-3 py-2 resize-y"
            />

            {ctxPickerOpen && (
              <div className="mt-1 space-y-1">
                {!mentionSpan && (
                  <input
                    type="text"
                    value={ctxQuery}
                    onChange={(e) => setCtxQuery(e.target.value)}
                    placeholder="Filter @repo_name or @repo_name/src/..."
                    className="w-full px-2.5 py-1.5 text-xs"
                    autoFocus
                  />
                )}
                <MentionPicker
                  items={ctxSuggestions}
                  loading={ctxLoading}
                  onSelect={handleSelectContextItem}
                  onClose={() => {
                    setCtxPickerOpen(false);
                    setMentionSpan(null);
                  }}
                />
              </div>
            )}

            {attachments.length > 0 && (
              <div className="flex flex-wrap gap-1.5 mt-2">
                {attachments.map((att) => (
                  <span
                    key={att.id}
                    className="inline-flex items-center gap-1.5 px-2 py-0.5 rounded-full border text-[11px]"
                    style={{ background: 'var(--bg-card)', borderColor: 'var(--border)' }}
                  >
                    {att.kind === 'project' && <Layers className="w-3 h-3 text-purple-400" />}
                    {att.kind === 'repo' && <FolderGit2 className="w-3 h-3 text-sky-400" />}
                    {att.kind === 'folder' && <Folder className="w-3 h-3 text-amber-400" />}
                    {att.kind === 'file' && <FileCode2 className="w-3 h-3 text-emerald-400" />}
                    <span className="truncate max-w-[220px]">@{att.label}</span>
                    <button
                      type="button"
                      onClick={() => setAttachments((prev) => prev.filter((a) => a.id !== att.id))}
                      className="hover:text-red-400"
                    >
                      <X className="w-3 h-3" />
                    </button>
                  </span>
                ))}
              </div>
            )}
          </div>

          {/* Auto-launch toggle */}
          {!isStandalone ? (
            <label className="flex items-center gap-2 text-xs select-none cursor-pointer">
              <input
                type="checkbox"
                checked={launchAfterCreate}
                onChange={(e) => setLaunchAfterCreate(e.target.checked)}
                className="rounded accent-blue-500"
              />
              <span>
                Launch workspace in{' '}
                <strong>
                  {effectiveEditor
                    ? `${effectiveEditor.label}${effectiveEditor.source === 'auto' ? ' (auto)' : ''}`
                    : settings.editor}
                </strong>
                {settings.launchCommand ? (
                  <>
                    {' '}
                    and run <code>{settings.launchCommand}</code>
                  </>
                ) : null}{' '}
                after creation
              </span>
            </label>
          ) : (
            <p className="text-[11px]" style={{ color: 'var(--fg-muted)' }}>
              No repository attached — this task will be created without git worktrees and can be manually marked as completed.
            </p>
          )}
        </form>

        <div
          className="flex items-center justify-between gap-2 px-5 py-3 border-t"
          style={{ borderColor: 'var(--border)', background: 'var(--bg-card)' }}
        >
          <span className="text-[11px] hidden sm:inline" style={{ color: 'var(--fg-muted)' }}>
            Save as draft to delay worktree creation until you click Execute Task.
          </span>
          <div className="flex items-center gap-2 ml-auto">
            <button
              type="button"
              onClick={onClose}
              className="px-3 py-1.5 rounded-md border text-xs hover:bg-white/5"
              style={{ borderColor: 'var(--border)' }}
            >
              Cancel
            </button>
            <button
              type="button"
              disabled={!canSaveDraft}
              onClick={handleSaveDraft}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-md border text-xs font-medium hover:bg-amber-500/15 disabled:opacity-45 transition-colors text-amber-300"
              style={{ borderColor: 'rgba(251,191,36,0.45)' }}
              title="Save task as a draft without creating worktrees or launching yet"
            >
              <Clock className="w-3.5 h-3.5" />
              Save Draft (Delay)
            </button>
            <button
              type="button"
              disabled={!canSubmit}
              onClick={handleSubmit}
              className="inline-flex items-center gap-1.5 px-4 py-1.5 rounded-md text-xs font-medium transition-colors"
              style={{ background: 'var(--accent)', color: 'var(--accent-fg)' }}
            >
              {submitting ? (
                <>
                  <Loader2 className="w-3.5 h-3.5 animate-spin" />
                  {isStandalone ? 'Creating…' : 'Provisioning…'}
                </>
              ) : (
                <>
                  <Rocket className="w-3.5 h-3.5" />
                  {isStandalone ? 'Create Task' : 'Create Workspace'}
                </>
              )}
            </button>
          </div>
        </div>
      </div>
    </div>
  );
};
