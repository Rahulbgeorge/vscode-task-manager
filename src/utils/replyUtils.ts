import * as crypto from 'crypto';
import type {
  AgentQuestion,
  DiscoveredRepo,
  HostDevice,
  HostSyncedRepo,
  HostSyncedWorkspace,
  PlanExecutionState,
  Project,
  QuestionOption,
  QuestionResponse,
  QuestionType,
  SyncedTask,
  SyncedWorkspaceGroup,
  Task,
  WorkspaceGroupRepo,
} from '../types';

const MAX_DESCRIPTION_LEN = 2000;
const MAX_CONTEXT_LEN = 1500;
const MAX_PROMPT_LEN = 1000;
const MAX_PLAN_LEN = 50_000;
const MAX_TASK_DOC_LEN = 50_000;

export function generateId(prefix: string): string {
  const stamp = new Date().toISOString().replace(/[-:.TZ]/g, '').slice(0, 14);
  const rand = crypto.randomBytes(3).toString('hex');
  return `${prefix}_${stamp}_${rand}`;
}

export function truncateSafe(text: string, maxLen: number): string {
  const cleaned = text.replace(/\r\n/g, '\n').trim();
  if (cleaned.length <= maxLen) return cleaned;
  return `${cleaned.slice(0, maxLen - 1).trimEnd()}…`;
}

export function normalizeQuestionOptions(rawOptions?: Array<string | QuestionOption>): QuestionOption[] | undefined {
  if (!Array.isArray(rawOptions) || rawOptions.length === 0) return undefined;
  const normalized = rawOptions
    .map((opt, idx) => {
      if (typeof opt === 'string') {
        const label = opt.trim();
        if (!label) return null;
        return { id: `opt_${idx + 1}`, label } as QuestionOption;
      }
      if (opt && typeof opt.label === 'string' && opt.label.trim()) {
        return {
          id: (opt.id && opt.id.trim()) || `opt_${idx + 1}`,
          label: opt.label.trim(),
          ...(opt.description?.trim() ? { description: opt.description.trim() } : {}),
        } as QuestionOption;
      }
      return null;
    })
    .filter((o): o is QuestionOption => o !== null);
  return normalized.length > 0 ? normalized : undefined;
}

export function buildAgentQuestion(params: {
  id?: string;
  taskCode: string;
  prompt: string;
  type?: QuestionType;
  options?: Array<string | QuestionOption>;
  contextSummary?: string;
  priority?: 'normal' | 'high' | 'urgent';
  source: 'mcp' | 'cli' | 'extension';
}): AgentQuestion {
  const taskCode = params.taskCode.trim().toUpperCase();
  const prompt = truncateSafe(params.prompt, MAX_PROMPT_LEN);
  if (!taskCode) throw new Error('taskCode is required.');
  if (!prompt) throw new Error('prompt is required.');

  const type: QuestionType = params.type ?? 'text';
  const normalizedOptions = normalizeQuestionOptions(params.options);
  const now = new Date().toISOString();

  return {
    id: params.id || generateId('q'),
    taskCode,
    type,
    prompt,
    ...(params.contextSummary?.trim() ? { contextSummary: truncateSafe(params.contextSummary, MAX_CONTEXT_LEN) } : {}),
    ...(normalizedOptions ? { options: normalizedOptions } : {}),
    priority: params.priority ?? 'high',
    status: 'pending',
    source: params.source,
    createdAt: now,
    updatedAt: now,
  };
}

export function sanitizeTaskForSync(
  task: Task,
  extra?: {
    waitingForReply?: boolean;
    openQuestionCount?: number;
    lastAgentMessage?: string;
    taskContent?: string;
    taskUpdatedAt?: string;
    planContent?: string;
    planUpdatedAt?: string;
    planExecution?: PlanExecutionState;
    workspaceGroupName?: string;
    hostDeviceId?: string;
    hostDeviceName?: string;
  }
): SyncedTask {
  const now = new Date().toISOString();
  return {
    code: task.code.toUpperCase(),
    title: truncateSafe(task.title, 200),
    descriptionSummary: truncateSafe(task.description || task.title, MAX_DESCRIPTION_LEN),
    priority: task.priority,
    stage: task.stage,
    checked: task.checked,
    progressPercent: Math.max(0, Math.min(100, Math.round(task.progressPercent))),
    statusSummary: truncateSafe(task.statusSummary || '', 500),
    repoNames: task.repos.map((r) => r.name),
    branchName: task.branchName,
    ...(task.projectId ? { projectId: task.projectId } : {}),
    ...(extra?.workspaceGroupName ? { workspaceGroupName: truncateSafe(extra.workspaceGroupName, 120) } : {}),
    ...(extra?.hostDeviceId ? { hostDeviceId: extra.hostDeviceId } : {}),
    ...(extra?.hostDeviceName ? { hostDeviceName: truncateSafe(extra.hostDeviceName, 120) } : {}),
    ...(task.isDraft ? { isDraft: true } : { isDraft: false }),
    prUrls: task.prUrls,
    blockers: task.blockers.map((b) => truncateSafe(b, 500)),
    waitingForReply: extra?.waitingForReply ?? false,
    openQuestionCount: extra?.openQuestionCount ?? 0,
    ...(extra?.lastAgentMessage ? { lastAgentMessage: truncateSafe(extra.lastAgentMessage, 300) } : {}),
    ...(extra?.taskContent !== undefined ? { taskContent: truncateSafe(extra.taskContent, MAX_TASK_DOC_LEN) } : {}),
    ...(extra?.taskUpdatedAt ? { taskUpdatedAt: extra.taskUpdatedAt } : {}),
    ...(extra?.planContent !== undefined ? { planContent: truncateSafe(extra.planContent, MAX_PLAN_LEN) } : {}),
    ...(extra?.planUpdatedAt ? { planUpdatedAt: extra.planUpdatedAt } : {}),
    ...(extra?.planExecution ? { planExecution: extra.planExecution } : {}),
    archived: task.archived,
    createdAt: task.createdAt,
    updatedAt: task.updatedAt,
    lastSyncedAt: now,
  };
}

export function sanitizeWorkspaceGroupForSync(
  project: Project,
  discoveredRepos: DiscoveredRepo[],
  branchOverrides: Record<string, string> = {},
  hostInfo?: { hostId: string; name: string }
): SyncedWorkspaceGroup {
  const repoById = new Map(discoveredRepos.map((r) => [r.id, r]));
  const repos: WorkspaceGroupRepo[] = [];
  const repoNames: string[] = [];

  for (const repoId of project.repoIds) {
    const found = repoById.get(repoId);
    if (found) {
      const effectiveBranch = branchOverrides[found.id] || found.baseBranch;
      repos.push({
        id: found.id,
        name: found.name,
        baseBranch: effectiveBranch,
        ...(found.remoteName ? { remoteName: found.remoteName } : {}),
        localPath: found.localPath,
      });
      repoNames.push(found.name);
    } else {
      const fallbackName = repoId.split(/[/\\]/).filter(Boolean).pop() || repoId;
      repos.push({
        id: repoId,
        name: fallbackName,
        baseBranch: branchOverrides[repoId] || 'development',
      });
      repoNames.push(fallbackName);
    }
  }

  return {
    id: project.id,
    name: truncateSafe(project.name, 120),
    ...(project.description?.trim() ? { description: truncateSafe(project.description, 500) } : {}),
    repoIds: [...project.repoIds],
    repoNames,
    repos,
    ...(hostInfo?.hostId ? { hostDeviceId: hostInfo.hostId } : {}),
    ...(hostInfo?.name ? { hostDeviceName: truncateSafe(hostInfo.name, 120) } : {}),
    createdAt: project.createdAt,
    updatedAt: project.updatedAt,
    lastSyncedAt: new Date().toISOString(),
  };
}

export function sanitizeHostDeviceForSync(params: {
  hostId: string;
  name: string;
  hostname: string;
  platform: string;
  repos: DiscoveredRepo[];
  projects: Project[];
  branchOverrides?: Record<string, string>;
}): HostDevice {
  const overrides = params.branchOverrides ?? {};
  const repoById = new Map(params.repos.map((r) => [r.id, r]));
  const now = new Date().toISOString();

  const syncedRepos: HostSyncedRepo[] = params.repos.map((r) => ({
    id: r.id,
    name: r.name,
    baseBranch: overrides[r.id] || r.baseBranch,
    ...(r.remoteName ? { remoteName: r.remoteName } : {}),
    ...(r.relativeGroup ? { relativeGroup: r.relativeGroup } : {}),
  }));

  const syncedWorkspaces: HostSyncedWorkspace[] = params.projects.map((p) => {
    const repoNames = p.repoIds.map((rid) => {
      const found = repoById.get(rid);
      if (found) return found.name;
      return rid.split(/[/\\]/).filter(Boolean).pop() || rid;
    });
    return {
      id: p.id,
      name: truncateSafe(p.name, 120),
      ...(p.description?.trim() ? { description: truncateSafe(p.description, 500) } : {}),
      repoIds: [...p.repoIds],
      repoNames,
    };
  });

  return {
    hostId: params.hostId,
    name: truncateSafe(params.name, 120),
    hostname: truncateSafe(params.hostname, 120),
    platform: params.platform,
    repos: syncedRepos,
    workspaces: syncedWorkspaces,
    lastSeenAt: now,
    updatedAt: now,
  };
}

export function buildLocalReply(params: {
  text?: string;
  selectedOptionIds?: string[];
  approved?: boolean;
}): QuestionResponse {
  return {
    ...(params.text?.trim() ? { text: params.text.trim() } : {}),
    ...(params.selectedOptionIds && params.selectedOptionIds.length > 0
      ? { selectedOptionIds: params.selectedOptionIds }
      : {}),
    ...(typeof params.approved === 'boolean' ? { approved: params.approved } : {}),
    answeredByDeviceId: 'local-system',
    source: 'local',
    answeredAt: new Date().toISOString(),
  };
}

/**
 * Adaptive polling interval to keep latency fast while staying comfortably
 * inside the Firebase Spark free tier (50k Firestore reads/day).
 */
export function computePollIntervalMs(elapsedMs: number): number {
  if (elapsedMs < 2 * 60 * 1000) return 3000;   // first 2 min: 3s
  if (elapsedMs < 12 * 60 * 1000) return 5000;  // next 10 min: 5s
  return 10000;                                 // long wait: 10s
}

// ---------------------------------------------------------------------------
// Firestore REST Value Encoding / Decoding
// ---------------------------------------------------------------------------

export type FirestoreValue =
  | { nullValue: null }
  | { booleanValue: boolean }
  | { integerValue: string }
  | { doubleValue: number }
  | { stringValue: string }
  | { arrayValue: { values?: FirestoreValue[] } }
  | { mapValue: { fields?: Record<string, FirestoreValue> } };

export function encodeFirestoreValue(value: unknown): FirestoreValue {
  if (value === null || value === undefined) return { nullValue: null };
  if (typeof value === 'boolean') return { booleanValue: value };
  if (typeof value === 'number') {
    if (Number.isInteger(value)) return { integerValue: String(value) };
    return { doubleValue: value };
  }
  if (typeof value === 'string') return { stringValue: value };
  if (Array.isArray(value)) {
    return {
      arrayValue: {
        values: value.map((item) => encodeFirestoreValue(item)),
      },
    };
  }
  if (typeof value === 'object') {
    const fields: Record<string, FirestoreValue> = {};
    for (const [k, v] of Object.entries(value as Record<string, unknown>)) {
      if (v !== undefined) {
        fields[k] = encodeFirestoreValue(v);
      }
    }
    return { mapValue: { fields } };
  }
  return { stringValue: String(value) };
}

export function encodeFirestoreFields(obj: Record<string, unknown>): Record<string, FirestoreValue> {
  const fields: Record<string, FirestoreValue> = {};
  for (const [k, v] of Object.entries(obj)) {
    if (v !== undefined) {
      fields[k] = encodeFirestoreValue(v);
    }
  }
  return fields;
}

export function decodeFirestoreValue(val: FirestoreValue): unknown {
  if ('nullValue' in val) return null;
  if ('booleanValue' in val) return val.booleanValue;
  if ('integerValue' in val) return Number(val.integerValue);
  if ('doubleValue' in val) return val.doubleValue;
  if ('stringValue' in val) return val.stringValue;
  if ('arrayValue' in val) {
    return (val.arrayValue.values ?? []).map((item) => decodeFirestoreValue(item));
  }
  if ('mapValue' in val) {
    return decodeFirestoreFields(val.mapValue.fields ?? {});
  }
  return null;
}

export function decodeFirestoreFields<T = Record<string, unknown>>(
  fields?: Record<string, FirestoreValue>
): T {
  const out: Record<string, unknown> = {};
  if (!fields) return out as T;
  for (const [k, v] of Object.entries(fields)) {
    out[k] = decodeFirestoreValue(v);
  }
  return out as T;
}

export function buildFcmNotificationPayload(params: {
  token: string;
  title: string;
  body: string;
  taskCode: string;
  type: 'question' | 'milestone' | 'blocker' | 'test';
  priority: 'normal' | 'high' | 'urgent';
  questionId?: string;
  pwaUrl?: string;
}): Record<string, unknown> {
  const query = params.questionId
    ? `/?task=${encodeURIComponent(params.taskCode)}&q=${encodeURIComponent(params.questionId)}`
    : `/?task=${encodeURIComponent(params.taskCode)}`;
  const link = params.pwaUrl ? `${params.pwaUrl.replace(/\/+$/, '')}${query}` : undefined;
  const tag = params.questionId ? `${params.taskCode}:${params.questionId}` : `${params.taskCode}:${params.type}`;

  return {
    message: {
      token: params.token,
      notification: {
        title: truncateSafe(params.title, 120),
        body: truncateSafe(params.body, 300),
      },
      data: {
        taskCode: params.taskCode,
        type: params.type,
        priority: params.priority,
        ...(params.questionId ? { questionId: params.questionId } : {}),
        deepLink: query,
      },
      webpush: {
        headers: {
          Urgency: params.priority === 'normal' ? 'normal' : 'high',
          TTL: '3600',
        },
        notification: {
          tag,
          renotify: true,
          requireInteraction: params.type === 'question' || params.type === 'blocker',
        },
        ...(link ? { fcm_options: { link } } : {}),
      },
    },
  };
}
