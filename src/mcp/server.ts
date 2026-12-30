import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';
import * as readline from 'readline';
import { FirebaseClient } from '../services/FirebaseClient';
import { TaskStore } from '../store/TaskStore';
import type { AgentQuestion, QuestionOption, QuestionResponse, QuestionType, TaskEvent } from '../types';
import { materializeResponseAttachments } from '../utils/attachmentUtils';
import {
  buildAgentQuestion,
  computePollIntervalMs,
  generateId,
  sanitizeTaskForSync,
  truncateSafe,
} from '../utils/replyUtils';
import { defaultProgressForStage, expandTilde, isValidStage, reconcileStatusFile } from '../utils/taskUtils';

interface JsonRpcRequest {
  jsonrpc: '2.0';
  id?: string | number | null;
  method: string;
  params?: Record<string, unknown>;
}

const DEFAULT_DATA_DIR = process.env.AI_TASK_MANAGER_DATA_DIR || '~/.ai-task-manager';
const DEFAULT_KEY_PATH =
  process.env.AI_TASK_MANAGER_FIREBASE_KEY || '~/.ai-task-manager/firebase-service-account.json';
const DEFAULT_PWA_URL = process.env.AI_TASK_MANAGER_PWA_URL || '';

function getFirebaseClient(): FirebaseClient {
  return FirebaseClient.fromFile(expandTilde(DEFAULT_KEY_PATH, os.homedir()));
}

function getStore(): TaskStore {
  return new TaskStore(DEFAULT_DATA_DIR);
}

function resolveTaskContext(explicitTaskCode?: string): { taskCode: string; workspacePath?: string } {
  const store = getStore();
  if (explicitTaskCode && explicitTaskCode.trim()) {
    const task = store.getTaskByCode(explicitTaskCode.trim());
    return {
      taskCode: explicitTaskCode.trim().toUpperCase(),
      workspacePath: task?.workspacePath,
    };
  }

  // Fallback: detect taskCode from current working directory name (e.g. AIR01_slug)
  const cwd = process.cwd();
  const match = path.basename(cwd).match(/^([A-Z0-9]{5})(?:_|$)/i);
  if (match) {
    const code = match[1].toUpperCase();
    const task = store.getTaskByCode(code);
    return { taskCode: code, workspacePath: task?.workspacePath ?? cwd };
  }

  // Fallback: check workdoc/status.json
  const statusPath = path.join(cwd, 'workdoc', 'status.json');
  if (fs.existsSync(statusPath)) {
    try {
      const parsed = JSON.parse(fs.readFileSync(statusPath, 'utf8')) as { taskCode?: string };
      if (parsed.taskCode) {
        const task = store.getTaskByCode(parsed.taskCode);
        return { taskCode: parsed.taskCode.toUpperCase(), workspacePath: task?.workspacePath ?? cwd };
      }
    } catch {
      // ignore
    }
  }

  throw new Error('Could not determine taskCode. Pass taskCode explicitly (e.g. "AIR01").');
}

function writeReplyFile(
  workspacePath: string | undefined,
  payload: {
    questionId: string;
    taskCode: string;
    status: 'answered' | 'cancelled';
    response?: QuestionResponse;
  }
): void {
  if (!workspacePath) return;
  const inboxDir = path.join(workspacePath, 'workdoc', 'inbox');
  fs.mkdirSync(inboxDir, { recursive: true });
  const target = path.join(inboxDir, `${payload.questionId}.reply.json`);
  const tmp = `${target}.${process.pid}.${Date.now()}.tmp`;
  fs.writeFileSync(tmp, JSON.stringify(payload, null, 2), 'utf8');
  fs.renameSync(tmp, target);
}

/**
 * Sends question to Firestore + immediate FCM push, then waits INDEFINITELY
 * until answered on the Android phone PWA OR manually answered/cancelled locally
 * via workdoc/inbox/<questionId>.reply.json.
 */
export async function askUserAndWait(args: {
  taskCode?: string;
  prompt: string;
  type?: QuestionType;
  options?: Array<string | QuestionOption>;
  contextSummary?: string;
  priority?: 'normal' | 'high' | 'urgent';
  source?: 'mcp' | 'cli';
}): Promise<{
  status: 'answered' | 'cancelled';
  source: 'phone' | 'local';
  questionId: string;
  taskCode: string;
  response?: QuestionResponse;
}> {
  const { taskCode, workspacePath } = resolveTaskContext(args.taskCode);
  const client = getFirebaseClient();
  const question: AgentQuestion = buildAgentQuestion({
    taskCode,
    prompt: args.prompt,
    type: args.type,
    options: args.options,
    contextSummary: args.contextSummary,
    priority: args.priority,
    source: args.source ?? 'mcp',
  });

  // 1. Write question + event to Firestore
  await client.upsertQuestion(question);
  const event: TaskEvent = {
    id: generateId('evt'),
    taskCode,
    kind: 'question',
    title: 'AI asked a follow-up question',
    body: truncateSafe(question.prompt, 400),
    actor: 'agent',
    meta: { questionId: question.id, priority: question.priority, type: question.type },
    createdAt: question.createdAt,
  };
  await client.addEvent(event).catch(() => {});

  // Update task card metadata so PWA shows "Needs Reply" badge
  const store = getStore();
  const task = store.getTaskByCode(taskCode);
  if (task) {
    const questions = await client.listQuestions(taskCode).catch(() => [question]);
    const openCount = questions.filter((q) => q.status === 'pending').length;
    await client
      .upsertTask(
        sanitizeTaskForSync(task, {
          waitingForReply: openCount > 0,
          openQuestionCount: openCount,
          lastAgentMessage: question.prompt,
        })
      )
      .catch(() => {});
  }

  // 2. Send immediate FCM push to all registered Android devices
  await client.sendPushToDevices({
    title: `${taskCode} needs your input`,
    body: question.prompt,
    taskCode,
    type: 'question',
    priority: question.priority,
    questionId: question.id,
    pwaUrl: DEFAULT_PWA_URL,
  });

  // 3. Wait indefinitely for either local inbox reply (0ms) or phone reply (adaptive poll)
  const startedAt = Date.now();
  const inboxDir = workspacePath ? path.join(workspacePath, 'workdoc', 'inbox') : undefined;
  const replyFile = inboxDir ? path.join(inboxDir, `${question.id}.reply.json`) : undefined;

  return new Promise((resolve) => {
    let settled = false;
    let pollTimer: NodeJS.Timeout | undefined;
    let watcher: fs.FSWatcher | undefined;

    const cleanup = () => {
      if (pollTimer) clearTimeout(pollTimer);
      if (watcher) watcher.close();
    };

    const finish = (result: {
      status: 'answered' | 'cancelled';
      source: 'phone' | 'local';
      questionId: string;
      taskCode: string;
      response?: QuestionResponse;
    }) => {
      if (settled) return;
      settled = true;
      cleanup();
      resolve(result);
    };

    const checkLocalFile = (): boolean => {
      if (!replyFile || !fs.existsSync(replyFile)) return false;
      try {
        const raw = JSON.parse(fs.readFileSync(replyFile, 'utf8')) as {
          status?: 'answered' | 'cancelled';
          response?: QuestionResponse;
        };
        if (raw.status === 'answered' || raw.status === 'cancelled') {
          finish({
            status: raw.status,
            source: raw.response?.source ?? 'local',
            questionId: question.id,
            taskCode,
            response: raw.response,
          });
          return true;
        }
      } catch {
        // Ignore partial write
      }
      return false;
    };

    if (inboxDir && fs.existsSync(inboxDir)) {
      try {
        watcher = fs.watch(inboxDir, (_evt, filename) => {
          if (!filename || filename.toString() === `${question.id}.reply.json`) {
            checkLocalFile();
          }
        });
      } catch {
        // Poll continues
      }
    }

    const schedulePoll = () => {
      if (settled) return;
      const delay = computePollIntervalMs(Date.now() - startedAt);
      pollTimer = setTimeout(async () => {
        if (settled) return;
        if (checkLocalFile()) return;

        try {
          const remote = await client.getQuestion(taskCode, question.id);
          if (remote && (remote.status === 'answered' || remote.status === 'cancelled')) {
            const source: 'phone' | 'local' = remote.response?.source ?? 'phone';
            const materialized = materializeResponseAttachments(workspacePath, remote.response);
            writeReplyFile(workspacePath, {
              questionId: question.id,
              taskCode,
              status: remote.status,
              response: materialized,
            });
            // Refresh waitingForReply badge on task card
            if (task) {
              const allQ = await client.listQuestions(taskCode).catch(() => []);
              const openCount = allQ.filter((q) => q.status === 'pending').length;
              await client
                .upsertTask(
                  sanitizeTaskForSync(task, {
                    waitingForReply: openCount > 0,
                    openQuestionCount: openCount,
                  })
                )
                .catch(() => {});
            }
            finish({
              status: remote.status,
              source,
              questionId: question.id,
              taskCode,
              response: materialized,
            });
            return;
          }
        } catch {
          // Transient error — keep waiting indefinitely
        }
        schedulePoll();
      }, delay);
    };

    if (!checkLocalFile()) {
      schedulePoll();
    }
  });
}

const TOOL_DEFINITIONS = [
  {
    name: 'ask_user',
    description:
      'Send a follow-up question to the user on their Android phone via FCM + Firestore and wait indefinitely until they reply from the phone OR manually answer/cancel locally in the system.',
    inputSchema: {
      type: 'object',
      properties: {
        taskCode: { type: 'string', description: '5-character task code (e.g. AIR01). Optional if cwd is inside the task workspace.' },
        prompt: { type: 'string', description: 'Clear, concise question to show in the push notification and Android app.' },
        type: { type: 'string', enum: ['text', 'single_choice', 'multi_choice', 'approval'], default: 'text' },
        options: {
          type: 'array',
          items: { type: 'string' },
          description: 'Optional list of quick-reply choices for single_choice / multi_choice questions.',
        },
        contextSummary: { type: 'string', description: 'Optional short sanitized context (max 1500 chars, no secrets).' },
        priority: { type: 'string', enum: ['normal', 'high', 'urgent'], default: 'high' },
      },
      required: ['prompt'],
    },
  },
  {
    name: 'notify_user',
    description: 'Send a non-blocking push notification and timeline event to the user’s Android phone.',
    inputSchema: {
      type: 'object',
      properties: {
        taskCode: { type: 'string' },
        title: { type: 'string' },
        body: { type: 'string' },
        priority: { type: 'string', enum: ['normal', 'high', 'urgent'], default: 'normal' },
        kind: { type: 'string', enum: ['milestone', 'blocker', 'pr_created', 'system'], default: 'milestone' },
      },
      required: ['title', 'body'],
    },
  },
  {
    name: 'get_pending_replies',
    description: 'List all answered questions from workdoc/inbox/ or Firestore for a task.',
    inputSchema: {
      type: 'object',
      properties: { taskCode: { type: 'string' } },
    },
  },
  {
    name: 'list_task_notes',
    description: 'Read ad-hoc notes sent from the user’s Android phone for a task (workdoc/inbox/notes.md).',
    inputSchema: {
      type: 'object',
      properties: { taskCode: { type: 'string' } },
    },
  },
  {
    name: 'sync_task_status',
    description:
      'Atomically update workdoc/status.json and mirror the task update to Firestore. Always call this with stage "pr_created" and prUrls whenever raising a pull request (including manual PR requests), and "under_completion" once coding is done.',
    inputSchema: {
      type: 'object',
      properties: {
        taskCode: { type: 'string' },
        stage: {
          type: 'string',
          enum: ['created', 'in_progress', 'under_completion', 'completed', 'pr_created', 'in_production', 'blocked'],
        },
        progressPercent: { type: 'number' },
        summary: { type: 'string' },
        blockers: { type: 'array', items: { type: 'string' } },
        prUrls: { type: 'array', items: { type: 'string' } },
      },
    },
  },
];

async function handleToolCall(name: string, args: Record<string, unknown>): Promise<unknown> {
  switch (name) {
    case 'ask_user': {
      return askUserAndWait({
        taskCode: typeof args.taskCode === 'string' ? args.taskCode : undefined,
        prompt: String(args.prompt ?? ''),
        type: (args.type as QuestionType | undefined) ?? 'text',
        options: Array.isArray(args.options) ? (args.options as string[]) : undefined,
        contextSummary: typeof args.contextSummary === 'string' ? args.contextSummary : undefined,
        priority: (args.priority as 'normal' | 'high' | 'urgent' | undefined) ?? 'high',
        source: 'mcp',
      });
    }

    case 'notify_user': {
      const { taskCode } = resolveTaskContext(typeof args.taskCode === 'string' ? args.taskCode : undefined);
      const client = getFirebaseClient();
      const event: TaskEvent = {
        id: generateId('evt'),
        taskCode,
        kind: (args.kind as TaskEvent['kind'] | undefined) ?? 'milestone',
        title: String(args.title ?? ''),
        body: String(args.body ?? ''),
        actor: 'agent',
        createdAt: new Date().toISOString(),
      };
      await client.addEvent(event);
      const push = await client.sendPushToDevices({
        title: event.title,
        body: event.body || '',
        taskCode,
        type: event.kind === 'blocker' ? 'blocker' : 'milestone',
        priority: (args.priority as 'normal' | 'high' | 'urgent' | undefined) ?? 'normal',
        pwaUrl: DEFAULT_PWA_URL,
      });
      return { ok: true, eventId: event.id, sentToDevices: push.sent, failed: push.failed };
    }

    case 'get_pending_replies': {
      const { taskCode, workspacePath } = resolveTaskContext(typeof args.taskCode === 'string' ? args.taskCode : undefined);
      const replies: unknown[] = [];
      if (workspacePath) {
        const inboxDir = path.join(workspacePath, 'workdoc', 'inbox');
        if (fs.existsSync(inboxDir)) {
          for (const file of fs.readdirSync(inboxDir)) {
            if (!file.endsWith('.reply.json')) continue;
            try {
              replies.push(JSON.parse(fs.readFileSync(path.join(inboxDir, file), 'utf8')));
            } catch {
              // ignore
            }
          }
        }
      }
      return { taskCode, replies };
    }

    case 'list_task_notes': {
      const { taskCode, workspacePath } = resolveTaskContext(typeof args.taskCode === 'string' ? args.taskCode : undefined);
      const notesPath = workspacePath ? path.join(workspacePath, 'workdoc', 'inbox', 'notes.md') : undefined;
      const content = notesPath && fs.existsSync(notesPath) ? fs.readFileSync(notesPath, 'utf8') : '';
      return { taskCode, notes: content };
    }

    case 'sync_task_status': {
      const { taskCode, workspacePath } = resolveTaskContext(typeof args.taskCode === 'string' ? args.taskCode : undefined);
      if (!workspacePath) throw new Error(`Workspace path not found for task ${taskCode}.`);
      const statusPath = path.join(workspacePath, 'workdoc', 'status.json');
      const existing = fs.existsSync(statusPath) ? JSON.parse(fs.readFileSync(statusPath, 'utf8')) : {};
      const nextStage = isValidStage(args.stage) ? args.stage : existing.stage || 'in_progress';
      const merged = {
        ...existing,
        taskCode,
        stage: nextStage,
        progressPercent: typeof args.progressPercent === 'number' ? args.progressPercent : (existing.progressPercent ?? defaultProgressForStage(nextStage)),
        summary: typeof args.summary === 'string' ? args.summary : (existing.summary ?? ''),
        blockers: Array.isArray(args.blockers) ? args.blockers : (existing.blockers ?? []),
        prUrls: Array.isArray(args.prUrls) ? args.prUrls : (existing.prUrls ?? []),
        updatedBy: 'mcp',
        updatedAt: new Date().toISOString(),
      };
      const { status } = reconcileStatusFile(merged, taskCode);
      const tmp = `${statusPath}.${process.pid}.${Date.now()}.tmp`;
      fs.writeFileSync(tmp, JSON.stringify(status, null, 2), 'utf8');
      fs.renameSync(tmp, statusPath);
      return { ok: true, status };
    }

    default:
      throw new Error(`Unknown tool: ${name}`);
  }
}

function sendResponse(id: string | number | null | undefined, result: unknown): void {
  if (id === undefined) return;
  process.stdout.write(`${JSON.stringify({ jsonrpc: '2.0', id, result })}\n`);
}

function sendError(id: string | number | null | undefined, code: number, message: string): void {
  if (id === undefined) return;
  process.stdout.write(`${JSON.stringify({ jsonrpc: '2.0', id, error: { code, message } })}\n`);
}

function startStdioServer(): void {
  const rl = readline.createInterface({ input: process.stdin, crlfDelay: Infinity });
  rl.on('line', async (line) => {
    const trimmed = line.trim();
    if (!trimmed) return;
    let req: JsonRpcRequest;
    try {
      req = JSON.parse(trimmed) as JsonRpcRequest;
    } catch {
      sendError(null, -32700, 'Parse error');
      return;
    }

    if (req.method === 'initialize') {
      sendResponse(req.id, {
        protocolVersion: '2024-11-05',
        capabilities: { tools: {} },
        serverInfo: { name: 'ai-task-manager-mcp', version: '0.1.0' },
      });
      return;
    }

    if (req.method === 'notifications/initialized') {
      return;
    }

    if (req.method === 'ping') {
      sendResponse(req.id, {});
      return;
    }

    if (req.method === 'tools/list') {
      sendResponse(req.id, { tools: TOOL_DEFINITIONS });
      return;
    }

    if (req.method === 'tools/call') {
      const name = String(req.params?.name ?? '');
      const args = (req.params?.arguments ?? {}) as Record<string, unknown>;
      try {
        const output = await handleToolCall(name, args);
        sendResponse(req.id, {
          content: [{ type: 'text', text: JSON.stringify(output, null, 2) }],
        });
      } catch (err) {
        sendResponse(req.id, {
          isError: true,
          content: [{ type: 'text', text: err instanceof Error ? err.message : String(err) }],
        });
      }
      return;
    }

    sendError(req.id, -32601, `Method not found: ${req.method}`);
  });
}

if (require.main === module) {
  startStdioServer();
}
