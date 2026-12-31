import * as fs from 'fs';
import * as path from 'path';
import type {
  AgentQuestion,
  DiscoveredRepo,
  FirebaseSettings,
  LifecycleStage,
  Project,
  QuestionResponse,
  RemoteTaskRequest,
  ReplyAttachment,
  RepoBranchOverride,
  Task,
  TaskEvent,
} from '../types';
import {
  materializeResponseAttachments,
  saveAttachmentsToInbox,
} from '../utils/attachmentUtils';
import {
  buildLocalReply,
  generateId,
  sanitizeHostDeviceForSync,
  sanitizeTaskForSync,
  sanitizeWorkspaceGroupForSync,
  truncateSafe,
} from '../utils/replyUtils';
import { STAGE_LABELS, isValidStage } from '../utils/taskUtils';
import { FirebaseClient, type PushSendResult } from './FirebaseClient';

export interface HostDeviceIdentity {
  hostId: string;
  name: string;
  hostname: string;
  platform: string;
}

export interface FirebaseSyncCallbacks {
  getTasks: () => Task[];
  getProjects?: () => Project[];
  getRepos?: () => DiscoveredRepo[];
  getBranchOverrides?: () => RepoBranchOverride;
  getHostInfo?: () => HostDeviceIdentity;
  getSettings: () => FirebaseSettings;
  onPhoneReplyReceived: (task: Task, question: AgentQuestion) => void;
  onPhoneNoteReceived: (task: Task, noteText: string) => void;
  onPhonePlanUpdated?: (task: Task) => void;
  onPhoneStageUpdated?: (task: Task, stage: LifecycleStage) => void;
  onRemoteTaskRequest?: (request: RemoteTaskRequest) => Promise<{ ok: boolean; taskCode?: string; error?: string }>;
  onPlanExecutionDecision?: (task: Task, approved: boolean, feedback?: string, attachmentPaths?: string[]) => void;
  onBeforePlanWrite?: (taskId: string) => void;
  onSyncError?: (message: string) => void;
}

export class FirebaseSyncService {
  private client?: FirebaseClient;
  private loadedKeyPath?: string;
  private pollTimer?: NodeJS.Timeout;
  private polling = false;
  private lastStagePushAt = new Map<string, number>();
  private lastKnownStages = new Map<string, LifecycleStage>();
  private seenReplyIds = new Set<string>();
  private lastHostHeartbeatAt = 0;

  constructor(private readonly callbacks: FirebaseSyncCallbacks) {}

  public start(): void {
    this.reconfigure();
    if (!this.pollTimer) {
      // Gentle 8s background poll for incoming phone notes / deferred replies on active tasks
      this.pollTimer = setInterval(() => {
        void this.pollIncoming();
      }, 8000);
    }
  }

  public reconfigure(): void {
    const settings = this.callbacks.getSettings();
    if (!settings.enabled) {
      this.client = undefined;
      this.loadedKeyPath = undefined;
      return;
    }

    if (this.client && this.loadedKeyPath === settings.serviceAccountPath) {
      return;
    }

    try {
      this.client = FirebaseClient.fromFile(settings.serviceAccountPath);
      this.loadedKeyPath = settings.serviceAccountPath;
    } catch (err) {
      this.client = undefined;
      this.loadedKeyPath = undefined;
      this.callbacks.onSyncError?.(
        `Firebase sync disabled: ${err instanceof Error ? err.message : String(err)}`
      );
    }
  }

  public isActive(): boolean {
    this.reconfigure();
    return Boolean(this.client && this.callbacks.getSettings().enabled);
  }

  public getClient(): FirebaseClient | undefined {
    this.reconfigure();
    return this.client;
  }

  public async syncAllActiveTasks(): Promise<void> {
    if (!this.isActive() || !this.client) return;
    await this.syncHostDevice().catch(() => {});
    await this.syncAllWorkspaceGroups().catch(() => {});
    const tasks = this.callbacks.getTasks().filter((t) => !t.archived);
    for (const task of tasks) {
      await this.syncTask(task, false).catch(() => {});
    }
  }

  public async syncHostDevice(): Promise<void> {
    if (!this.isActive() || !this.client) return;
    const hostInfo = this.callbacks.getHostInfo?.();
    if (!hostInfo) return;
    const hostDoc = sanitizeHostDeviceForSync({
      hostId: hostInfo.hostId,
      name: hostInfo.name,
      hostname: hostInfo.hostname,
      platform: hostInfo.platform,
      repos: this.callbacks.getRepos?.() ?? [],
      projects: this.callbacks.getProjects?.() ?? [],
      branchOverrides: this.callbacks.getBranchOverrides?.() ?? {},
    });
    await this.client.upsertHostDevice(hostDoc);
    this.lastHostHeartbeatAt = Date.now();
  }

  public async syncAllWorkspaceGroups(): Promise<void> {
    if (!this.isActive() || !this.client) return;
    const projects = this.callbacks.getProjects?.() ?? [];
    for (const project of projects) {
      await this.syncWorkspaceGroup(project).catch(() => {});
    }
  }

  public async syncWorkspaceGroup(project: Project): Promise<void> {
    if (!this.isActive() || !this.client) return;
    const repos = this.callbacks.getRepos?.() ?? [];
    const branchOverrides = this.callbacks.getBranchOverrides?.() ?? {};
    const hostInfo = this.callbacks.getHostInfo?.();
    const synced = sanitizeWorkspaceGroupForSync(
      project,
      repos,
      branchOverrides,
      hostInfo ? { hostId: hostInfo.hostId, name: hostInfo.name } : undefined
    );
    await this.client.upsertWorkspaceGroup(synced);
  }

  public async deleteWorkspaceGroup(projectId: string): Promise<void> {
    if (!this.isActive() || !this.client) return;
    await this.client.deleteWorkspaceGroup(projectId).catch(() => {});
  }

  public async syncTask(task: Task, checkStagePush = true): Promise<void> {
    if (!this.isActive() || !this.client) return;
    const settings = this.callbacks.getSettings();

    let openQuestionCount = 0;
    try {
      const questions = await this.client.listQuestions(task.code);
      openQuestionCount = questions.filter((q) => q.status === 'pending').length;
    } catch {
      // Continue syncing task metadata even if questions subcollection fails
    }

    const { content: taskContent, updatedAt: taskUpdatedAt } = this.readWorkdocFile(task.workspacePath, 'TASK.md');
    const { content: planContent, updatedAt: planUpdatedAt } = this.readWorkdocFile(task.workspacePath, 'PLAN.md');
    const workspaceGroupName = task.projectId
      ? this.callbacks.getProjects?.().find((p) => p.id === task.projectId)?.name
      : undefined;
    const hostInfo = this.callbacks.getHostInfo?.();
    const synced = sanitizeTaskForSync(task, {
      waitingForReply: openQuestionCount > 0,
      openQuestionCount,
      taskContent,
      taskUpdatedAt,
      planContent,
      planUpdatedAt,
      workspaceGroupName,
      ...(hostInfo ? { hostDeviceId: hostInfo.hostId, hostDeviceName: hostInfo.name } : {}),
    });
    await this.client.upsertTask(synced);

    const prevStage = this.lastKnownStages.get(task.code);
    this.lastKnownStages.set(task.code, task.stage);

    if (checkStagePush && prevStage && prevStage !== task.stage) {
      const event: TaskEvent = {
        id: generateId('evt'),
        taskCode: task.code,
        kind: task.stage === 'blocked' ? 'blocker' : task.stage === 'pr_created' ? 'pr_created' : 'stage_change',
        title: `Stage changed: ${STAGE_LABELS[task.stage]}`,
        ...(task.statusSummary ? { body: truncateSafe(task.statusSummary, 400) } : {}),
        actor: 'task-manager',
        meta: { from: prevStage, to: task.stage, progressPercent: task.progressPercent },
        createdAt: new Date().toISOString(),
      };
      await this.client.addEvent(event).catch(() => {});

      const shouldNotify = settings.notifyOnStages.includes(task.stage);
      const isUrgent = task.stage === 'blocked';
      const lastPush = this.lastStagePushAt.get(task.code) ?? 0;
      if (shouldNotify && (isUrgent || Date.now() - lastPush > 30_000)) {
        this.lastStagePushAt.set(task.code, Date.now());
        const pushType = isUrgent ? 'blocker' : 'milestone';
        const body = isUrgent && task.blockers.length > 0
          ? task.blockers[0]
          : (task.statusSummary || `${task.title} (${task.progressPercent}%)`);
        await this.client.sendPushToDevices({
          title: `${task.code}: ${STAGE_LABELS[task.stage]}`,
          body,
          taskCode: task.code,
          type: pushType,
          priority: isUrgent ? 'urgent' : 'normal',
          pwaUrl: settings.pwaUrl,
        }).catch(() => {});
      }
    }
  }

  public async answerQuestionLocally(params: {
    task: Task;
    questionId: string;
    text?: string;
    selectedOptionIds?: string[];
    approved?: boolean;
  }): Promise<QuestionResponse> {
    const response = buildLocalReply({
      text: params.text,
      selectedOptionIds: params.selectedOptionIds,
      approved: params.approved,
    });

    // 1. Always write local inbox file first so any waiting MCP server resolves immediately (0ms)
    this.writeLocalReplyFile(params.task.workspacePath, {
      questionId: params.questionId,
      taskCode: params.task.code,
      status: 'answered',
      response,
    });

    // 2. Sync to Firestore so the Android phone PWA clears the pending badge immediately
    if (this.isActive() && this.client) {
      const now = new Date().toISOString();
      await this.client.setDoc(
        `tasks/${params.task.code}/questions/${params.questionId}`,
        {
          status: 'answered',
          response,
          updatedAt: now,
        },
        true
      );
      await this.client.addEvent({
        id: generateId('evt'),
        taskCode: params.task.code,
        kind: 'reply',
        title: 'Answered locally from system',
        ...(response.text ? { body: truncateSafe(response.text, 400) } : {}),
        actor: 'user',
        meta: { questionId: params.questionId, source: 'local' },
        createdAt: now,
      }).catch(() => {});
      await this.syncTask(params.task, false).catch(() => {});
    }

    return response;
  }

  public async cancelQuestionLocally(task: Task, questionId: string): Promise<void> {
    const now = new Date().toISOString();
    this.writeLocalReplyFile(task.workspacePath, {
      questionId,
      taskCode: task.code,
      status: 'cancelled',
      response: {
        answeredByDeviceId: 'local-system',
        source: 'local',
        answeredAt: now,
      },
    });

    if (this.isActive() && this.client) {
      await this.client.setDoc(
        `tasks/${task.code}/questions/${questionId}`,
        {
          status: 'cancelled',
          updatedAt: now,
        },
        true
      );
      await this.syncTask(task, false).catch(() => {});
    }
  }

  public async sendTestPush(): Promise<PushSendResult> {
    const client = this.getClient();
    if (!client) {
      throw new Error('Firebase sync is not enabled or service account key is missing.');
    }
    const settings = this.callbacks.getSettings();
    return client.sendPushToDevices({
      title: 'AI Task Manager Connected',
      body: 'Your Android phone is ready to receive AI follow-up questions.',
      taskCode: 'TEST',
      type: 'test',
      priority: 'high',
      pwaUrl: settings.pwaUrl,
    });
  }

  private async pollIncoming(): Promise<void> {
    if (this.polling || !this.isActive() || !this.client) return;
    this.polling = true;

    try {
      // Refresh host heartbeat every 60s so mobile web knows this device is online
      if (Date.now() - this.lastHostHeartbeatAt > 60_000) {
        await this.syncHostDevice().catch(() => {});
      }

      // Poll incoming create-task requests targeted at this host machine
      await this.pollHostTaskRequests();

      const activeTasks = this.callbacks.getTasks().filter((t) => !t.archived);
      for (const task of activeTasks) {
        await this.pollTaskCommands(task);
        await this.pollTaskReplies(task);
      }
    } catch {
      // Transient network failures are ignored until next poll cycle
    } finally {
      this.polling = false;
    }
  }

  private async pollHostTaskRequests(): Promise<void> {
    if (!this.client || !this.callbacks.onRemoteTaskRequest) return;
    const hostInfo = this.callbacks.getHostInfo?.();
    if (!hostInfo) return;

    const requests = await this.client.listTaskRequests(hostInfo.hostId);
    for (const req of requests) {
      if (req.status !== 'queued') continue;
      try {
        const result = await this.callbacks.onRemoteTaskRequest(req);
        await this.client.updateTaskRequest(hostInfo.hostId, req.id, {
          status: result.ok ? 'processed' : 'failed',
          ...(result.taskCode ? { taskCode: result.taskCode } : {}),
          ...(result.error ? { error: truncateSafe(result.error, 500) } : {}),
          processedAt: new Date().toISOString(),
        });
      } catch (err) {
        await this.client.updateTaskRequest(hostInfo.hostId, req.id, {
          status: 'failed',
          error: truncateSafe(err instanceof Error ? err.message : String(err), 500),
          processedAt: new Date().toISOString(),
        }).catch(() => {});
      }
    }
  }

  public async syncPlanOnly(task: Task, planContent: string): Promise<void> {
    if (!this.isActive() || !this.client) return;
    await this.client.setDoc(
      `tasks/${task.code}`,
      {
        planContent: truncateSafe(planContent, 50_000),
        planUpdatedAt: new Date().toISOString(),
        lastSyncedAt: new Date().toISOString(),
      },
      true
    );
  }

  public async syncTaskDocOnly(task: Task, taskContent: string): Promise<void> {
    if (!this.isActive() || !this.client) return;
    await this.client.setDoc(
      `tasks/${task.code}`,
      {
        taskContent: truncateSafe(taskContent, 50_000),
        taskUpdatedAt: new Date().toISOString(),
        lastSyncedAt: new Date().toISOString(),
      },
      true
    );
  }

  private readWorkdocFile(workspacePath: string, fileName: string): { content?: string; updatedAt?: string } {
    const filePath = path.join(workspacePath, 'workdoc', fileName);
    if (!fs.existsSync(filePath)) return {};
    try {
      const stat = fs.statSync(filePath);
      const content = fs.readFileSync(filePath, 'utf8');
      return { content, updatedAt: stat.mtime.toISOString() };
    } catch {
      return {};
    }
  }

  private writePlanFileAtomic(workspacePath: string, content: string): void {
    const workdocDir = path.join(workspacePath, 'workdoc');
    fs.mkdirSync(workdocDir, { recursive: true });
    const planPath = path.join(workdocDir, 'PLAN.md');
    const tmp = `${planPath}.${process.pid}.${Date.now()}.tmp`;
    fs.writeFileSync(tmp, content, 'utf8');
    fs.renameSync(tmp, planPath);
  }

  private async pollTaskCommands(task: Task): Promise<void> {
    if (!this.client) return;
    const commands = await this.client.listCommands(task.code);
    for (const cmd of commands) {
      if (cmd.status !== 'queued') continue;
      try {
        if (cmd.kind === 'user_note' && (cmd.payload?.text || (cmd.payload?.attachments && cmd.payload.attachments.length > 0))) {
          const savedAttachments = saveAttachmentsToInbox(task.workspacePath, cmd.payload.attachments);
          const attachmentPaths = savedAttachments.map((a) => a.localPath).filter((p): p is string => Boolean(p));
          const noteText = cmd.payload.text?.trim() || 'Attached reference screenshot(s).';
          this.appendNoteFile(task.workspacePath, task.code, noteText, savedAttachments);
          await this.client.addEvent({
            id: generateId('evt'),
            taskCode: task.code,
            kind: 'user_note',
            title: 'Note from phone',
            body: truncateSafe(
              attachmentPaths.length > 0 ? `${noteText}\n\n(${attachmentPaths.length} image attachment${attachmentPaths.length === 1 ? '' : 's'})` : noteText,
              500
            ),
            actor: 'user',
            createdAt: new Date().toISOString(),
          });
          this.callbacks.onPhoneNoteReceived(task, noteText);
        } else if (cmd.kind === 'plan_execution') {
          const approved = Boolean(cmd.payload?.approved);
          const feedback = cmd.payload?.text?.trim() || undefined;
          const savedAttachments = saveAttachmentsToInbox(task.workspacePath, cmd.payload?.attachments);
          const attachmentPaths = savedAttachments.map((a) => a.localPath).filter((p): p is string => Boolean(p));
          const now = new Date().toISOString();

          this.writePlanExecutionFile(task.workspacePath, {
            taskCode: task.code,
            status: approved ? 'approved' : 'changes_requested',
            approved,
            ...(feedback ? { feedback } : {}),
            ...(attachmentPaths.length > 0 ? { attachmentPaths } : {}),
            source: 'phone',
            updatedAt: now,
          });

          const noteHeader = approved ? 'PLAN EXECUTION APPROVED from Web UI' : 'PLAN FEEDBACK / CHANGES REQUESTED from Web UI';
          const noteBody = feedback ? `${noteHeader}\n${feedback}` : noteHeader;
          this.appendNoteFile(task.workspacePath, task.code, noteBody, savedAttachments);

          await this.client.setDoc(
            `tasks/${task.code}`,
            {
              planExecution: {
                status: approved ? 'approved' : 'changes_requested',
                ...(feedback ? { feedback: truncateSafe(feedback, 1000) } : {}),
                updatedAt: now,
                source: 'phone',
              },
            },
            true
          );

          await this.client.addEvent({
            id: generateId('evt'),
            taskCode: task.code,
            kind: 'milestone',
            title: approved ? 'Plan execution approved from Web UI' : 'Plan feedback from Web UI',
            ...(feedback ? { body: truncateSafe(feedback, 500) } : {}),
            actor: 'user',
            meta: { approved, attachmentCount: attachmentPaths.length },
            createdAt: now,
          });

          this.callbacks.onPlanExecutionDecision?.(task, approved, feedback, attachmentPaths);
        } else if (cmd.kind === 'update_plan' && typeof cmd.payload?.text === 'string') {
          this.callbacks.onBeforePlanWrite?.(task.id);
          this.writePlanFileAtomic(task.workspacePath, cmd.payload.text);
          this.appendNoteFile(
            task.workspacePath,
            task.code,
            'PLAN.md was updated remotely from your Android phone. Please re-read workdoc/PLAN.md before proceeding.'
          );
          await this.client.setDoc(
            `tasks/${task.code}`,
            {
              planContent: truncateSafe(cmd.payload.text, 50_000),
              planUpdatedAt: new Date().toISOString(),
            },
            true
          );
          await this.client.addEvent({
            id: generateId('evt'),
            taskCode: task.code,
            kind: 'milestone',
            title: 'PLAN.md updated from phone',
            actor: 'user',
            createdAt: new Date().toISOString(),
          });
          this.callbacks.onPhonePlanUpdated?.(task);
        } else if (cmd.kind === 'cancel_question' && cmd.payload?.questionId) {
          await this.cancelQuestionLocally(task, cmd.payload.questionId);
        } else if (cmd.kind === 'update_stage' && isValidStage(cmd.payload?.stage)) {
          this.callbacks.onPhoneStageUpdated?.(task, cmd.payload.stage);
        }
        await this.client.markCommandProcessed(task.code, cmd.id, 'processed');
      } catch {
        await this.client.markCommandProcessed(task.code, cmd.id, 'failed').catch(() => {});
      }
    }
  }

  private async pollTaskReplies(task: Task): Promise<void> {
    if (!this.client) return;
    const questions = await this.client.listQuestions(task.code);
    for (const q of questions) {
      if (q.status !== 'answered' || !q.response || q.response.source !== 'phone') continue;
      if (this.seenReplyIds.has(q.id)) continue;

      const replyPath = path.join(task.workspacePath, 'workdoc', 'inbox', `${q.id}.reply.json`);
      if (fs.existsSync(replyPath)) {
        this.seenReplyIds.add(q.id);
        continue;
      }

      this.seenReplyIds.add(q.id);
      const materialized = materializeResponseAttachments(task.workspacePath, q.response) ?? q.response;
      this.writeLocalReplyFile(task.workspacePath, {
        questionId: q.id,
        taskCode: task.code,
        status: 'answered',
        response: materialized,
      });
      this.callbacks.onPhoneReplyReceived(task, { ...q, response: materialized });
    }
  }

  private writePlanExecutionFile(
    workspacePath: string,
    payload: {
      taskCode: string;
      status: 'approved' | 'changes_requested';
      approved: boolean;
      feedback?: string;
      attachmentPaths?: string[];
      source: 'phone' | 'local';
      updatedAt: string;
    }
  ): void {
    const inboxDir = path.join(workspacePath, 'workdoc', 'inbox');
    fs.mkdirSync(inboxDir, { recursive: true });
    const target = path.join(inboxDir, 'plan_execution.json');
    const tmp = `${target}.${process.pid}.${Date.now()}.tmp`;
    fs.writeFileSync(tmp, JSON.stringify(payload, null, 2), 'utf8');
    fs.renameSync(tmp, target);
  }

  private writeLocalReplyFile(
    workspacePath: string,
    payload: {
      questionId: string;
      taskCode: string;
      status: 'answered' | 'cancelled';
      response: QuestionResponse;
    }
  ): void {
    const inboxDir = path.join(workspacePath, 'workdoc', 'inbox');
    fs.mkdirSync(inboxDir, { recursive: true });
    const target = path.join(inboxDir, `${payload.questionId}.reply.json`);
    const tmp = `${target}.${process.pid}.${Date.now()}.tmp`;
    fs.writeFileSync(tmp, JSON.stringify(payload, null, 2), 'utf8');
    fs.renameSync(tmp, target);
  }

  private appendNoteFile(
    workspacePath: string,
    taskCode: string,
    text: string,
    attachments?: ReplyAttachment[]
  ): void {
    const inboxDir = path.join(workspacePath, 'workdoc', 'inbox');
    fs.mkdirSync(inboxDir, { recursive: true });
    const notesPath = path.join(inboxDir, 'notes.md');
    const stamp = new Date().toISOString();
    const attachLines = (attachments ?? [])
      .filter((a) => a.localPath)
      .map((a) => `- Attachment: \`${a.localPath}\` (${a.name})`);
    const attachBlock = attachLines.length > 0 ? `\n${attachLines.join('\n')}` : '';
    const entry = `\n## ${stamp} (from phone — ${taskCode})\n${text.trim()}${attachBlock}\n`;
    fs.appendFileSync(notesPath, entry, 'utf8');
  }

  public dispose(): void {
    if (this.pollTimer) {
      clearInterval(this.pollTimer);
      this.pollTimer = undefined;
    }
  }
}
