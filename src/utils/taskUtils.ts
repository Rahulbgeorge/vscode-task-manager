import type { LifecycleStage, Priority, Task, WorkspaceStatusFile } from '../types';

export const TASK_CODE_REGEX = /^[A-Z0-9]{5}$/;

export const LIFECYCLE_STAGES: LifecycleStage[] = [
  'created',
  'in_progress',
  'under_completion',
  'completed',
  'pr_created',
  'in_production',
  'blocked',
];

export const STAGE_LABELS: Record<LifecycleStage, string> = {
  created: 'Created',
  in_progress: 'In Progress',
  under_completion: 'Completed Coding',
  completed: 'Completed',
  pr_created: 'PR Created',
  in_production: 'In Production',
  blocked: 'Blocked',
};

export const PIPELINE_STAGES: LifecycleStage[] = [
  'created',
  'in_progress',
  'under_completion',
  'pr_created',
  'completed',
  'in_production',
];

export const PRIORITY_LABELS: Record<Priority, string> = {
  P0: 'P0 · Critical',
  P1: 'P1 · High',
  P2: 'P2 · Medium',
  P3: 'P3 · Low',
};

export function normalizeTaskCode(input: string): string {
  return input.toUpperCase().replace(/[^A-Z0-9]/g, '').slice(0, 5);
}

export function isValidTaskCode(code: string): boolean {
  return TASK_CODE_REGEX.test(code);
}

export function suggestTaskCode(title: string, existingCodes: Iterable<string>): string {
  const existing = new Set(Array.from(existingCodes, (c) => c.toUpperCase()));
  const words = title
    .toUpperCase()
    .replace(/[^A-Z0-9\s]/g, ' ')
    .split(/\s+/)
    .filter((w) => w.length > 0 && !['THE', 'AND', 'FOR', 'WITH', 'ADD', 'FIX', 'TASK'].includes(w));

  let prefix = '';
  if (words.length >= 1) {
    prefix = words[0].slice(0, 3);
  }
  if (prefix.length < 3 && words.length >= 2) {
    prefix = (prefix + words[1]).slice(0, 3);
  }
  if (prefix.length < 3) {
    prefix = (prefix + 'TSK').slice(0, 3);
  }

  for (let i = 1; i <= 99; i++) {
    const candidate = `${prefix}${String(i).padStart(2, '0')}`;
    if (!existing.has(candidate)) {
      return candidate;
    }
  }

  // Fallback with base-36 suffix
  for (let i = 0; i < 1296; i++) {
    const suffix = i.toString(36).toUpperCase().padStart(2, '0');
    const candidate = `${prefix}${suffix}`;
    if (!existing.has(candidate)) {
      return candidate;
    }
  }

  return 'TSK01';
}

export function slugifyTitle(title: string, maxLen = 40): string {
  const slug = title
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, maxLen)
    .replace(/-+$/g, '');
  return slug || 'task';
}

export function expandTilde(inputPath: string, homeDir: string): string {
  if (!inputPath) return inputPath;
  if (inputPath === '~') return homeDir;
  if (inputPath.startsWith('~/') || inputPath.startsWith('~\\')) {
    return `${homeDir}${inputPath.slice(1)}`;
  }
  return inputPath;
}

export function isValidStage(value: unknown): value is LifecycleStage {
  return typeof value === 'string' && (LIFECYCLE_STAGES as string[]).includes(value);
}

export function stageToFlags(stage: LifecycleStage): {
  is_completed: boolean;
  under_completion: boolean;
  is_pr_created: boolean;
  in_production: boolean;
} {
  return {
    is_completed: stage === 'completed' || stage === 'in_production',
    under_completion: stage === 'under_completion',
    is_pr_created: stage === 'pr_created' || stage === 'in_production',
    in_production: stage === 'in_production',
  };
}

export function defaultProgressForStage(stage: LifecycleStage): number {
  switch (stage) {
    case 'created':
      return 0;
    case 'in_progress':
      return 35;
    case 'under_completion':
      return 75;
    case 'pr_created':
      return 90;
    case 'completed':
      return 100;
    case 'in_production':
      return 100;
    case 'blocked':
      return 0;
  }
}

export function reconcileStatusFile(raw: unknown, fallbackTaskCode: string): {
  status: WorkspaceStatusFile;
  checked: boolean;
} {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) {
    throw new Error('status.json must be a JSON object.');
  }

  const obj = raw as Record<string, unknown>;
  const inProduction = obj.in_production === true;
  const isPrCreated = obj.is_pr_created === true;
  const isCompleted = obj.is_completed === true;
  const underCompletion = obj.under_completion === true;

  let stage: LifecycleStage = isValidStage(obj.stage) ? obj.stage : 'created';

  // Precedence ensures explicit boolean flags align with canonical stage.
  // Users can mark a task completed after PR creation, so is_completed beats is_pr_created.
  if (inProduction) {
    stage = 'in_production';
  } else if (isCompleted) {
    stage = 'completed';
  } else if (isPrCreated) {
    stage = 'pr_created';
  } else if (underCompletion) {
    stage = 'under_completion';
  }

  const flags = stageToFlags(stage);
  const progressRaw = typeof obj.progressPercent === 'number' && Number.isFinite(obj.progressPercent)
    ? obj.progressPercent
    : defaultProgressForStage(stage);
  const progressPercent = Math.max(0, Math.min(100, Math.round(progressRaw)));

  const prUrls = Array.isArray(obj.prUrls)
    ? obj.prUrls.filter((u): u is string => typeof u === 'string' && u.trim().length > 0).map((u) => u.trim())
    : [];

  const blockers = Array.isArray(obj.blockers)
    ? obj.blockers.filter((b): b is string => typeof b === 'string' && b.trim().length > 0).map((b) => b.trim())
    : [];

  const status: WorkspaceStatusFile = {
    schemaVersion: 1,
    taskCode: typeof obj.taskCode === 'string' && obj.taskCode.trim() ? obj.taskCode.trim().toUpperCase() : fallbackTaskCode,
    stage,
    is_completed: flags.is_completed,
    under_completion: flags.under_completion,
    is_pr_created: flags.is_pr_created || (stage === 'completed' && isPrCreated),
    in_production: flags.in_production,
    progressPercent,
    summary: typeof obj.summary === 'string' ? obj.summary.trim() : '',
    prUrls,
    blockers,
    updatedBy: typeof obj.updatedBy === 'string' && obj.updatedBy.trim() ? obj.updatedBy.trim() : 'workspace',
    updatedAt: typeof obj.updatedAt === 'string' && obj.updatedAt.trim() ? obj.updatedAt.trim() : new Date().toISOString(),
  };

  return {
    status,
    checked: flags.is_completed,
  };
}

export function buildStatusFromTask(task: Task, updatedBy = 'task-manager'): WorkspaceStatusFile {
  const flags = stageToFlags(task.stage);
  return {
    schemaVersion: 1,
    taskCode: task.code,
    stage: task.stage,
    is_completed: task.checked || flags.is_completed,
    under_completion: flags.under_completion,
    is_pr_created: flags.is_pr_created || task.prUrls.length > 0,
    in_production: flags.in_production,
    progressPercent: task.progressPercent,
    summary: task.statusSummary,
    prUrls: task.prUrls,
    blockers: task.blockers,
    updatedBy,
    updatedAt: new Date().toISOString(),
  };
}

export function fuzzyScore(query: string, target: string): number {
  const q = query.toLowerCase().trim();
  const t = target.toLowerCase();
  if (!q) return 1;
  if (t === q) return 1000;
  if (t.startsWith(q)) return 600 - Math.min(t.length, 100);
  const idx = t.indexOf(q);
  if (idx !== -1) return 400 - idx;

  // Subsequence fuzzy match
  let qi = 0;
  let score = 0;
  let lastMatch = -2;
  for (let ti = 0; ti < t.length && qi < q.length; ti++) {
    if (t[ti] === q[qi]) {
      score += ti === lastMatch + 1 ? 15 : 5;
      lastMatch = ti;
      qi++;
    }
  }
  return qi === q.length ? score : 0;
}

export const DESCRIPTION_PREVIEW_WORDS = 100;

export function countWords(text: string): number {
  const trimmed = text.trim();
  if (!trimmed) return 0;
  return trimmed.split(/\s+/).length;
}

export function truncateWords(
  text: string,
  maxWords = DESCRIPTION_PREVIEW_WORDS
): { text: string; isTruncated: boolean; wordCount: number } {
  const normalized = text.trim();
  if (!normalized) {
    return { text: '', isTruncated: false, wordCount: 0 };
  }
  const matches = normalized.match(/\S+/g) || [];
  const wordCount = matches.length;
  if (wordCount <= maxWords) {
    return { text: normalized, isTruncated: false, wordCount };
  }

  // Slice preserving original whitespace/newlines up to the end of the maxWords-th word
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
  return {
    text: `${normalized.slice(0, cutIndex)}…`,
    isTruncated: true,
    wordCount,
  };
}

export type TaskAssociationDisplay =
  | { kind: 'workspace'; label: string }
  | { kind: 'repos'; label: string }
  | { kind: 'none'; label: string };

/**
 * Display priority for task association:
 * 1. Workspace group name (if assigned)
 * 2. Comma-separated repository names (if any)
 * 3. Subtle "No repo" label for standalone tasks
 */
export function getTaskAssociationDisplay(params: {
  workspaceName?: string;
  repoNames: string[];
}): TaskAssociationDisplay {
  const ws = params.workspaceName?.trim();
  if (ws) {
    return { kind: 'workspace', label: ws };
  }
  const cleanedRepos = params.repoNames.map((r) => r.trim()).filter(Boolean);
  if (cleanedRepos.length > 0) {
    return { kind: 'repos', label: cleanedRepos.join(', ') };
  }
  return { kind: 'none', label: 'No repo' };
}

export function formatTaskTimestamp(iso?: string): string {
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
