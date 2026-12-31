import * as crypto from 'crypto';
import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';
import * as vscode from 'vscode';
import { ContextIndexer } from '../services/ContextIndexer';
import { FirebaseSyncService, type HostDeviceIdentity } from '../services/FirebaseSyncService';
import { GitWorktreeService } from '../services/GitWorktreeService';
import { LauncherService } from '../services/LauncherService';
import { PullRequestService } from '../services/PullRequestService';
import { RepoDiscoveryService } from '../services/RepoDiscoveryService';
import { StatusWatcher } from '../services/StatusWatcher';
import { WorkspaceProvisioner } from '../services/WorkspaceProvisioner';
import { TaskStore } from '../store/TaskStore';
import { buildStarterPrompt } from '../templates/workdocTemplates';
import type {
  AppSnapshot,
  ClientMessage,
  CreateTaskPayload,
  EditorChoice,
  ExtensionSettings,
  HostMessage,
  LifecycleStage,
  Project,
  RemoteTaskRequest,
  Task,
  TaskRepoRef,
  WorkspaceStatusFile,
} from '../types';
import {
  STAGE_LABELS,
  buildStatusFromTask,
  defaultProgressForStage,
  expandTilde,
  isValidTaskCode,
  normalizeTaskCode,
  stageToFlags,
} from '../utils/taskUtils';
import { buildWebviewHtml } from './WebviewHtml';

export class TaskManagerController implements vscode.Disposable {
  private readonly store: TaskStore;
  private readonly discovery = new RepoDiscoveryService();
  private readonly indexer = new ContextIndexer();
  private readonly gitService = new GitWorktreeService();
  private readonly prService = new PullRequestService(this.gitService);
  private readonly provisioner = new WorkspaceProvisioner(this.gitService);
  private readonly launcher = new LauncherService();
  private readonly watcher: StatusWatcher;
  private readonly firebaseSync: FirebaseSyncService;
  private hostIdentity?: HostDeviceIdentity;

  private readonly webviews = new Set<vscode.Webview>();
  private dashboardPanel?: vscode.WebviewPanel;
  private statusBarItem: vscode.StatusBarItem;
  private scanning = false;
  private lastScanError?: string;
  private disposables: vscode.Disposable[] = [];

  constructor(private readonly context: vscode.ExtensionContext) {
    const initialSettings = this.getSettings();
    this.store = new TaskStore(initialSettings.dataDir);

    this.watcher = new StatusWatcher({
      onStatusUpdate: (taskId, status, checked) => this.handleWatchedStatus(taskId, status, checked),
      onSyncError: (taskId, error) => this.handleWatchError(taskId, error),
      onPlanUpdate: (taskId, planContent) => {
        const task = this.store.getTaskById(taskId);
        if (task && !task.archived) {
          void this.firebaseSync.syncPlanOnly(task, planContent);
        }
      },
      onTaskDocUpdate: (taskId, taskContent) => {
        const task = this.store.getTaskById(taskId);
        if (task && !task.archived) {
          void this.firebaseSync.syncTaskDocOnly(task, taskContent);
        }
      },
    });

    this.firebaseSync = new FirebaseSyncService({
      getTasks: () => this.store.getTasks(),
      getProjects: () => this.store.getProjects(),
      getRepos: () => this.store.getRepos(),
      getBranchOverrides: () => this.store.getBranchOverrides(),
      getHostInfo: () => this.getOrCreateHostIdentity(),
      getSettings: () => this.getSettings().firebase,
      onPhoneReplyReceived: (task, question) => {
        vscode.window.showInformationMessage(
          `${task.code} received a reply from your phone: ${question.response?.text || 'Option selected'}`
        );
        this.broadcast({
          type: 'toast',
          level: 'info',
          message: `${task.code}: Phone reply saved to workdoc/inbox/${question.id}.reply.json`,
        });
      },
      onPhoneNoteReceived: (task, noteText) => {
        vscode.window.showInformationMessage(`${task.code} note from phone: ${noteText.slice(0, 80)}`);
        this.broadcast({
          type: 'toast',
          level: 'info',
          message: `${task.code}: Note from phone appended to workdoc/inbox/notes.md`,
        });
      },
      onBeforePlanWrite: (taskId) => {
        this.watcher.ignorePlanBriefly(taskId);
      },
      onPhonePlanUpdated: (task) => {
        vscode.window.showInformationMessage(`${task.code}: PLAN.md updated from your phone.`);
        this.broadcast({
          type: 'toast',
          level: 'info',
          message: `${task.code}: PLAN.md updated from phone (note logged in workdoc/inbox/notes.md).`,
        });
      },
      onPhoneStageUpdated: (task, stage) => {
        this.handleRemoteStageUpdate(task, stage);
      },
      onRemoteTaskRequest: async (request) => {
        return this.handleRemoteTaskRequest(request);
      },
      onPlanExecutionDecision: (task, approved, feedback) => {
        const label = approved ? 'Plan execution approved' : 'Plan feedback received';
        const suffix = feedback ? `: ${feedback.slice(0, 80)}` : '';
        vscode.window.showInformationMessage(`${task.code}: ${label}${suffix}`);
        this.broadcast({
          type: 'toast',
          level: approved ? 'info' : 'warning',
          message: `${task.code}: ${label} (saved to workdoc/inbox/plan_execution.json).`,
        });
      },
      onSyncError: (message) => {
        this.broadcast({ type: 'toast', level: 'warning', message });
      },
    });

    this.statusBarItem = vscode.window.createStatusBarItem(vscode.StatusBarAlignment.Left, 50);
    this.statusBarItem.command = 'aiTaskManager.openDashboard';
    this.statusBarItem.show();
    this.disposables.push(this.statusBarItem);

    const unsubscribe = this.store.onChange(() => {
      this.watcher.syncWatches(this.store.getTasks());
      this.updateStatusBar();
      this.broadcastState();
      void this.firebaseSync.syncAllActiveTasks();
    });
    this.disposables.push({ dispose: unsubscribe });

    this.disposables.push(
      vscode.workspace.onDidChangeConfiguration((e) => {
        if (!e.affectsConfiguration('aiTaskManager')) return;
        const next = this.getSettings();
        this.store.setDataDir(next.dataDir);
        if (e.affectsConfiguration('aiTaskManager.repoRoots') || e.affectsConfiguration('aiTaskManager.repoScanDepth')) {
          void this.rescanRepos();
        } else {
          this.broadcastState();
        }
      })
    );

    this.watcher.syncWatches(this.store.getTasks());
    this.updateStatusBar();
    this.firebaseSync.start();
    void this.firebaseSync.syncAllActiveTasks();

    // Background repo discovery on activation if folder spaces are configured
    if (initialSettings.repoRoots.length > 0) {
      void this.rescanRepos();
    }
  }

  public getSettings(): ExtensionSettings {
    const cfg = vscode.workspace.getConfiguration('aiTaskManager');
    return {
      repoRoots: cfg.get<string[]>('repoRoots', []),
      repoScanDepth: cfg.get<number>('repoScanDepth', 3),
      defaultBaseBranch: cfg.get<string>('defaultBaseBranch', 'development'),
      editor: cfg.get<EditorChoice>('editor', 'auto'),
      customEditorPath: cfg.get<string>('customEditorPath', ''),
      workspacesRoot: cfg.get<string>('workspacesRoot', '~/ai-task-workspaces'),
      dataDir: cfg.get<string>('dataDir', '~/.ai-task-manager'),
      launchCommand: cfg.get<string>('launchCommand', 'claude'),
      autoLaunchOnCreate: cfg.get<boolean>('autoLaunchOnCreate', true),
      fetchBeforeWorktree: cfg.get<boolean>('fetchBeforeWorktree', true),
      notifyOnStageChange: cfg.get<boolean>('notifyOnStageChange', true),
      firebase: {
        enabled: cfg.get<boolean>('firebase.enabled', false),
        serviceAccountPath: cfg.get<string>('firebase.serviceAccountPath', '~/.ai-task-manager/firebase-service-account.json'),
        pwaUrl: cfg.get<string>('firebase.pwaUrl', ''),
        ownerEmail: cfg.get<string>('firebase.ownerEmail', ''),
        notifyOnStages: cfg.get<Task['stage'][]>('firebase.notifyOnStages', [
          'blocked',
          'under_completion',
          'completed',
          'pr_created',
          'in_production',
        ]),
        waitIndefinitely: cfg.get<boolean>('firebase.waitIndefinitely', true),
      },
    };
  }

  public attachSidebarView(webviewView: vscode.WebviewView): void {
    webviewView.webview.options = {
      enableScripts: true,
      localResourceRoots: [vscode.Uri.file(path.join(this.context.extensionUri.fsPath, 'dist', 'webview'))],
    };
    webviewView.webview.html = buildWebviewHtml(webviewView.webview, this.context.extensionUri, 'sidebar');
    this.registerWebview(webviewView.webview);

    webviewView.onDidDispose(() => {
      this.webviews.delete(webviewView.webview);
    });
  }

  public openDashboard(navigate?: 'tasks' | 'newTask' | 'settings' | 'projects'): void {
    if (this.dashboardPanel) {
      this.dashboardPanel.reveal(vscode.ViewColumn.One);
      if (navigate) {
        this.post(this.dashboardPanel.webview, { type: 'navigate', view: navigate });
      }
      return;
    }

    const panel = vscode.window.createWebviewPanel(
      'aiTaskManager.dashboard',
      'AI Task Manager',
      vscode.ViewColumn.One,
      {
        enableScripts: true,
        retainContextWhenHidden: true,
        localResourceRoots: [vscode.Uri.file(path.join(this.context.extensionUri.fsPath, 'dist', 'webview'))],
      }
    );

    panel.iconPath = vscode.Uri.file(path.join(this.context.extensionUri.fsPath, 'media', 'icon.svg'));
    panel.webview.html = buildWebviewHtml(panel.webview, this.context.extensionUri, 'dashboard');
    this.dashboardPanel = panel;
    this.registerWebview(panel.webview);

    if (navigate) {
      setTimeout(() => {
        this.post(panel.webview, { type: 'navigate', view: navigate });
      }, 250);
    }

    panel.onDidDispose(() => {
      this.webviews.delete(panel.webview);
      this.dashboardPanel = undefined;
    });
  }

  private registerWebview(webview: vscode.Webview): void {
    this.webviews.add(webview);
    const sub = webview.onDidReceiveMessage((msg: ClientMessage) => {
      void this.handleMessage(webview, msg);
    });
    this.disposables.push(sub);
  }

  private post(webview: vscode.Webview, msg: HostMessage): void {
    void webview.postMessage(msg);
  }

  private broadcast(msg: HostMessage): void {
    for (const wv of this.webviews) {
      this.post(wv, msg);
    }
  }

  private getSnapshot(): AppSnapshot {
    const settings = this.getSettings();
    const repos = this.store.getRepos();
    const editorInfo = this.launcher.getHostEditorInfo(settings);
    return {
      tasks: this.store.getTasks(),
      projects: this.store.getProjects(),
      repos,
      branchOverrides: this.store.getBranchOverrides(),
      settings,
      rootSummaries: this.discovery.summarizeRoots(settings.repoRoots, repos),
      scanning: this.scanning,
      lastScanAt: this.store.getLastScanAt(),
      lastScanError: this.lastScanError,
      detectedEditor: editorInfo.detectedEditor,
      effectiveEditor: editorInfo.effectiveEditor,
    };
  }

  private broadcastState(): void {
    this.broadcast({ type: 'state', snapshot: this.getSnapshot() });
  }

  private updateStatusBar(): void {
    const active = this.store.getTasks().filter((t) => !t.archived);
    const done = active.filter((t) => t.checked || t.stage === 'completed' || t.stage === 'in_production').length;
    const drafts = active.filter((t) => t.isDraft).length;
    const blocked = active.filter((t) => t.stage === 'blocked' || Boolean(t.syncError)).length;
    const draftSuffix = drafts > 0 ? ` · ${drafts} draft` : '';
    const suffix = blocked > 0 ? ` · ${blocked}⚠` : '';
    this.statusBarItem.text = `$(checklist) Tasks: ${done}/${active.length}${draftSuffix}${suffix}`;
    this.statusBarItem.tooltip = 'Open AI Task Manager Dashboard';
  }

  public async rescanRepos(): Promise<void> {
    if (this.scanning) return;
    const settings = this.getSettings();
    this.scanning = true;
    this.lastScanError = undefined;
    this.broadcastState();

    try {
      const result = await this.discovery.scan({
        repoRoots: settings.repoRoots,
        maxDepth: settings.repoScanDepth,
        defaultBaseBranch: settings.defaultBaseBranch,
        workspacesRoot: settings.workspacesRoot,
      });
      this.indexer.invalidate();
      this.store.setDiscoveredRepos(result.repos, result.scannedAt);
    } catch (err) {
      this.lastScanError = err instanceof Error ? err.message : String(err);
      vscode.window.showErrorMessage(`Repo scan failed: ${this.lastScanError}`);
    } finally {
      this.scanning = false;
      this.broadcastState();
    }
  }

  private handleWatchedStatus(taskId: string, status: WorkspaceStatusFile, checked: boolean): void {
    const prev = this.store.getTaskById(taskId);
    if (!prev) return;

    const stageChanged = prev.stage !== status.stage;
    const next = this.store.updateTask(taskId, (t) => ({
      ...t,
      stage: status.stage,
      checked,
      progressPercent: status.progressPercent,
      statusSummary: status.summary,
      prUrls: status.prUrls,
      blockers: status.blockers,
      syncError: undefined,
      lastSyncedAt: new Date().toISOString(),
      updatedAt: status.updatedAt || new Date().toISOString(),
    }));

    if (next && stageChanged && this.getSettings().notifyOnStageChange) {
      vscode.window.showInformationMessage(
        `${next.code} moved to ${STAGE_LABELS[next.stage]}${next.statusSummary ? ` — ${next.statusSummary}` : ''}`
      );
    }
    if (next) {
      void this.firebaseSync.syncTask(next, true);
    }
  }

  private handleWatchError(taskId: string, errorMessage: string): void {
    this.store.updateTask(taskId, (t) => ({
      ...t,
      syncError: errorMessage,
      lastSyncedAt: new Date().toISOString(),
    }));
  }

  private async handleMessage(webview: vscode.Webview, msg: ClientMessage): Promise<void> {
    switch (msg.type) {
      case 'ready':
      case 'refresh': {
        this.post(webview, { type: 'state', snapshot: this.getSnapshot() });
        return;
      }

      case 'openDashboard': {
        this.openDashboard();
        return;
      }

      case 'rescanRepos': {
        await this.rescanRepos();
        return;
      }

      case 'searchMentions': {
        const items = await this.indexer.search({
          query: msg.query,
          repos: this.store.getRepos(),
          projects: this.store.getProjects(),
          branchOverrides: this.store.getBranchOverrides(),
          limit: 30,
        });
        this.post(webview, { type: 'mentionsResult', requestId: msg.requestId, items });
        return;
      }

      case 'createTask': {
        await this.handleCreateTask(webview, msg.requestId, msg.payload, Boolean(msg.payload.isDraft));
        return;
      }

      case 'createDraft': {
        await this.handleCreateTask(webview, msg.requestId, msg.payload, true);
        return;
      }

      case 'executeTask': {
        await this.handleExecuteTask(webview, msg.requestId, msg.taskId, Boolean(msg.withCli), msg.editorOverride, msg.openChat);
        return;
      }

      case 'raisePullRequest': {
        await this.handleRaisePullRequest(webview, msg.requestId, msg.taskId);
        return;
      }

      case 'updateTask': {
        this.handleUpdateTask(webview, msg);
        return;
      }

      case 'deleteTask': {
        await this.handleDeleteTask(webview, msg);
        return;
      }

      case 'launchTask': {
        await this.handleLaunchTask(webview, msg);
        return;
      }

      case 'openWorkdocFile': {
        const task = this.store.getTaskById(msg.taskId);
        if (!task) return;
        const target = path.join(task.workspacePath, 'workdoc', msg.file);
        if (!fs.existsSync(target)) {
          vscode.window.showWarningMessage(`File not found: ${target}`);
          return;
        }
        const doc = await vscode.workspace.openTextDocument(vscode.Uri.file(target));
        await vscode.window.showTextDocument(doc, { preview: false });
        return;
      }

      case 'openWorkdocFolder': {
        const task = this.store.getTaskById(msg.taskId);
        if (!task) return;
        const dir = path.join(task.workspacePath, 'workdoc');
        if (fs.existsSync(dir)) {
          await vscode.env.openExternal(vscode.Uri.file(dir));
        }
        return;
      }

      case 'copyStarterPrompt': {
        const task = this.store.getTaskById(msg.taskId);
        if (!task) return;
        await vscode.env.clipboard.writeText(buildStarterPrompt(task));
        this.post(webview, { type: 'toast', level: 'info', message: `Copied starter prompt for ${task.code}.` });
        return;
      }

      case 'resyncTaskStatus': {
        const task = this.store.getTaskById(msg.taskId);
        if (!task) return;
        this.watcher.resyncTask(task);
        this.post(webview, { type: 'toast', level: 'info', message: `Resynced status for ${task.code}.` });
        return;
      }

      case 'saveSettings': {
        await this.handleSaveSettings(webview, msg.requestId, msg.settings);
        return;
      }

      case 'pickFolder': {
        const picked = await vscode.window.showOpenDialog({
          canSelectFolders: msg.purpose !== 'customEditor',
          canSelectFiles: msg.purpose === 'customEditor',
          canSelectMany: false,
          openLabel:
            msg.purpose === 'repoRoot'
              ? 'Select Repo Folder Space'
              : msg.purpose === 'existingFolder'
                ? 'Select Existing Folder'
                : 'Select',
        });
        this.post(webview, {
          type: 'folderPicked',
          requestId: msg.requestId,
          path: picked && picked[0] ? picked[0].fsPath : null,
        });
        return;
      }

      case 'setRepoBranchOverride': {
        this.store.setBranchOverride(msg.repoId, msg.branch);
        return;
      }

      case 'answerQuestionLocally': {
        const task = this.store.getTaskByCode(msg.taskCode);
        if (!task) {
          this.post(webview, { type: 'actionResult', requestId: msg.requestId, ok: false, error: `Task ${msg.taskCode} not found.` });
          return;
        }
        try {
          await this.firebaseSync.answerQuestionLocally({
            task,
            questionId: msg.questionId,
            text: msg.text,
            selectedOptionIds: msg.selectedOptionIds,
            approved: msg.approved,
          });
          this.post(webview, { type: 'actionResult', requestId: msg.requestId, ok: true, message: `Answered ${msg.questionId} locally.` });
        } catch (err) {
          this.post(webview, {
            type: 'actionResult',
            requestId: msg.requestId,
            ok: false,
            error: err instanceof Error ? err.message : String(err),
          });
        }
        return;
      }

      case 'cancelQuestionLocally': {
        const task = this.store.getTaskByCode(msg.taskCode);
        if (!task) {
          this.post(webview, { type: 'actionResult', requestId: msg.requestId, ok: false, error: `Task ${msg.taskCode} not found.` });
          return;
        }
        try {
          await this.firebaseSync.cancelQuestionLocally(task, msg.questionId);
          this.post(webview, { type: 'actionResult', requestId: msg.requestId, ok: true, message: `Cancelled ${msg.questionId}.` });
        } catch (err) {
          this.post(webview, {
            type: 'actionResult',
            requestId: msg.requestId,
            ok: false,
            error: err instanceof Error ? err.message : String(err),
          });
        }
        return;
      }

      case 'sendTestPush': {
        try {
          const res = await this.firebaseSync.sendTestPush();
          this.post(webview, {
            type: 'actionResult',
            requestId: msg.requestId,
            ok: res.failed === 0 && res.sent > 0,
            message: `Test push sent to ${res.sent} device(s)${res.failed > 0 ? `, ${res.failed} failed` : ''}.`,
            error: res.errors.join('; ') || (res.sent === 0 ? 'No enabled devices registered yet.' : undefined),
          });
        } catch (err) {
          this.post(webview, {
            type: 'actionResult',
            requestId: msg.requestId,
            ok: false,
            error: err instanceof Error ? err.message : String(err),
          });
        }
        return;
      }

      case 'saveProject': {
        const name = msg.project.name.trim();
        if (!name) {
          this.post(webview, { type: 'actionResult', requestId: msg.requestId, ok: false, error: 'Workspace group name is required.' });
          return;
        }
        const now = new Date().toISOString();
        const existing = msg.project.id ? this.store.getProjects().find((p) => p.id === msg.project.id) : undefined;
        const description = msg.project.description?.trim();
        const project: Project = {
          id: existing?.id || crypto.randomUUID(),
          name,
          ...(description ? { description } : {}),
          repoIds: Array.from(new Set(msg.project.repoIds)),
          createdAt: existing?.createdAt || now,
          updatedAt: now,
        };
        this.store.saveProject(project);
        void this.firebaseSync.syncWorkspaceGroup(project);
        this.post(webview, { type: 'actionResult', requestId: msg.requestId, ok: true, message: `Saved workspace group "${project.name}".` });
        return;
      }

      case 'deleteProject': {
        this.store.deleteProject(msg.projectId);
        void this.firebaseSync.deleteWorkspaceGroup(msg.projectId);
        this.post(webview, { type: 'actionResult', requestId: msg.requestId, ok: true, message: 'Workspace group deleted.' });
        return;
      }
    }
  }

  private getOrCreateHostIdentity(): HostDeviceIdentity {
    if (this.hostIdentity) return this.hostIdentity;
    const identityFile = path.join(this.store.getDataDir(), 'host-device.json');
    const hostname = os.hostname() || 'desktop';
    const platform = process.platform;
    try {
      if (fs.existsSync(identityFile)) {
        const parsed = JSON.parse(fs.readFileSync(identityFile, 'utf8')) as Partial<HostDeviceIdentity>;
        if (parsed.hostId && typeof parsed.hostId === 'string') {
          this.hostIdentity = {
            hostId: parsed.hostId,
            name: parsed.name?.trim() || hostname,
            hostname: parsed.hostname?.trim() || hostname,
            platform: parsed.platform?.trim() || platform,
          };
          return this.hostIdentity;
        }
      }
    } catch {
      // Regenerate below if file is unreadable/corrupt
    }

    const safeSlug = hostname.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 24) || 'host';
    const hostId = `${safeSlug}-${crypto.randomBytes(4).toString('hex')}`;
    const identity: HostDeviceIdentity = {
      hostId,
      name: hostname,
      hostname,
      platform,
    };
    try {
      fs.mkdirSync(this.store.getDataDir(), { recursive: true });
      fs.writeFileSync(identityFile, JSON.stringify(identity, null, 2), 'utf8');
    } catch {
      // Keep in-memory identity if disk write fails
    }
    this.hostIdentity = identity;
    return identity;
  }

  private handleRemoteStageUpdate(task: Task, stage: LifecycleStage): void {
    const existing = this.store.getTaskById(task.id);
    if (!existing || existing.stage === stage) return;

    const flags = stageToFlags(stage);
    const updated = this.store.updateTask(existing.id, (t) => ({
      ...t,
      stage,
      checked: flags.is_completed,
      progressPercent: defaultProgressForStage(stage),
      updatedAt: new Date().toISOString(),
    }));

    if (updated && !updated.isDraft) {
      this.watcher.ignoreBriefly(updated.id);
      try {
        this.provisioner.writeStatusFile(updated.workspacePath, buildStatusFromTask(updated, 'mobile-web'));
      } catch {
        // ignore if workspace moved/deleted
      }
    }

    if (updated) {
      void this.firebaseSync.syncTask(updated, false);
      vscode.window.showInformationMessage(`${updated.code}: Status changed to ${STAGE_LABELS[stage]} from Web UI.`);
      this.broadcast({
        type: 'toast',
        level: 'info',
        message: `${updated.code}: Status updated to ${STAGE_LABELS[stage]} from Web UI.`,
      });
    }
  }

  private async handleRemoteTaskRequest(
    request: RemoteTaskRequest
  ): Promise<{ ok: boolean; taskCode?: string; error?: string }> {
    const settings = this.getSettings();
    const discovered = this.store.getRepos();
    const overrides = this.store.getBranchOverrides();
    const repoById = new Map(discovered.map((r) => [r.id, r]));

    const resolvedRepos: TaskRepoRef[] = [];
    const seenIds = new Set<string>();

    const addRepoById = (repoId: string, requestedBranch?: string) => {
      if (seenIds.has(repoId)) return;
      const found = repoById.get(repoId);
      if (!found) return;
      seenIds.add(repoId);
      resolvedRepos.push({
        repoId: found.id,
        name: found.name,
        localPath: found.localPath,
        baseBranch: requestedBranch?.trim() || overrides[found.id] || found.baseBranch || settings.defaultBaseBranch || 'development',
        remoteName: found.remoteName || 'origin',
        mode: 'existing',
      });
    };

    for (const reqRepo of request.repos ?? []) {
      addRepoById(reqRepo.id, reqRepo.baseBranch);
    }

    const isDraft = request.mode === 'draft';
    const result = await this.createTaskInternal(
      {
        code: request.code,
        title: request.title,
        description: request.description || '',
        priority: request.priority || 'P2',
        projectId: request.projectId || undefined,
        repos: resolvedRepos,
        attachments: [],
        launchAfterCreate: Boolean(request.launchAfterCreate && !isDraft),
        isDraft,
      },
      isDraft
    );

    if (result.ok) {
      vscode.window.showInformationMessage(
        `${result.taskCode}: ${isDraft ? 'Draft' : 'Workspace task'} created from Web UI.`
      );
      this.broadcast({
        type: 'toast',
        level: 'info',
        message: result.message || `Created ${result.taskCode} from Web UI.`,
      });
    } else {
      vscode.window.showWarningMessage(`Web UI task request failed: ${result.error}`);
    }

    return {
      ok: result.ok,
      taskCode: result.taskCode,
      error: result.error,
    };
  }

  private async handleCreateTask(
    webview: vscode.Webview,
    requestId: string,
    payload: CreateTaskPayload,
    isDraft: boolean
  ): Promise<void> {
    const result = await this.createTaskInternal(payload, isDraft);
    this.post(webview, {
      type: 'actionResult',
      requestId,
      ok: result.ok,
      ...(result.message ? { message: result.message } : {}),
      ...(result.error ? { error: result.error } : {}),
      ...(result.taskId ? { data: { taskId: result.taskId } } : {}),
    });
  }

  private async createTaskInternal(
    payload: CreateTaskPayload,
    isDraft: boolean
  ): Promise<{ ok: boolean; taskId?: string; taskCode?: string; message?: string; error?: string }> {
    const title = payload.title.trim();
    const code = normalizeTaskCode(payload.code);

    if (!title) {
      return { ok: false, error: 'Task title is required.' };
    }
    if (!isValidTaskCode(code)) {
      return {
        ok: false,
        error: 'Task code must be exactly 5 alphanumeric characters (e.g., SEC01).',
      };
    }
    if (this.store.getTaskByCode(code)) {
      return {
        ok: false,
        error: `Task code "${code}" is already in use.`,
      };
    }
    const settings = this.getSettings();
    const { workspacePath, workspaceFile } = this.provisioner.computeWorkspacePaths(
      settings.workspacesRoot,
      code,
      title
    );
    const now = new Date().toISOString();
    const resolvedRepos = (payload.repos || []).map((r) => ({
      ...r,
      localPath: path.resolve(expandTilde(r.localPath, os.homedir())),
      name: r.name.trim(),
      baseBranch: r.baseBranch.trim() || settings.defaultBaseBranch || 'development',
    }));
    const hadNewOrInitRepo = resolvedRepos.some((r) => r.mode === 'new_repo' || r.mode === 'init_existing');
    const isStandalone = resolvedRepos.length === 0;

    const task: Task = {
      id: crypto.randomUUID(),
      code,
      title,
      description: payload.description.trim(),
      priority: payload.priority,
      checked: false,
      stage: 'created',
      projectId: payload.projectId || undefined,
      repos: resolvedRepos,
      workspacePath,
      workspaceFile,
      branchName: `task/${code}`,
      attachments: payload.attachments,
      prUrls: [],
      progressPercent: 0,
      statusSummary: isDraft
        ? 'Draft saved — click Execute Task to provision workspace and start.'
        : isStandalone
          ? 'Standalone task (no repo attached) — mark completed when done.'
          : 'Workspace provisioned and ready to start.',
      blockers: [],
      isDraft,
      archived: false,
      createdAt: now,
      updatedAt: now,
    };

    if (isDraft) {
      this.store.addTask(task);
      return {
        ok: true,
        taskId: task.id,
        taskCode: code,
        message: `Saved draft ${code}. Click Execute Task when you are ready to run it.`,
      };
    }

    if (isStandalone) {
      this.store.addTask(task);
      return {
        ok: true,
        taskId: task.id,
        taskCode: code,
        message: `Created task ${code} without a repository.`,
      };
    }

    try {
      const provResult = await this.provisioner.provision(task, settings.fetchBeforeWorktree);
      this.store.addTask(task);

      // Re-index discovered repos so any newly initialized repo immediately appears in @repo_name lookup
      if (hadNewOrInitRepo && settings.repoRoots.length > 0) {
        void this.rescanRepos();
      }

      let launchMsg = '';
      if (payload.launchAfterCreate) {
        try {
          const launchRes = await this.launcher.launchTask(task, settings, {
            withCli: Boolean(settings.launchCommand.trim()),
          });
          launchMsg = ` Launched in ${launchRes.launchedEditor}${launchRes.launchedCli ? ` + ${settings.launchCommand}` : ''}.`;
          if (launchRes.warning) {
            vscode.window.showWarningMessage(launchRes.warning);
          }
        } catch (launchErr) {
          vscode.window.showWarningMessage(
            `Task created, but launch failed: ${launchErr instanceof Error ? launchErr.message : String(launchErr)}`
          );
        }
      }

      if (provResult.warnings.length > 0) {
        vscode.window.showWarningMessage(`${code}: ${provResult.warnings.join(' | ')}`);
      }

      return {
        ok: true,
        taskId: task.id,
        taskCode: code,
        message: `Created ${code} with ${task.repos.length} repo worktree${task.repos.length === 1 ? '' : 's'}.${launchMsg}`,
      };
    } catch (err) {
      return {
        ok: false,
        error: err instanceof Error ? err.message : String(err),
      };
    }
  }

  private async handleExecuteTask(
    webview: vscode.Webview,
    requestId: string,
    taskId: string,
    withCli: boolean,
    editorOverride?: EditorChoice,
    openChat?: boolean
  ): Promise<void> {
    const existing = this.store.getTaskById(taskId);
    if (!existing) {
      this.post(webview, { type: 'actionResult', requestId, ok: false, error: 'Task not found.' });
      return;
    }

    if (!existing.isDraft) {
      await this.handleLaunchTask(webview, { type: 'launchTask', requestId, taskId, withCli, editorOverride, openChat });
      return;
    }

    if (!existing.repos || existing.repos.length === 0) {
      this.post(webview, {
        type: 'actionResult',
        requestId,
        ok: false,
        error: `Draft ${existing.code} has no repositories attached. Add at least one repository before executing.`,
      });
      return;
    }

    const settings = this.getSettings();
    const taskCopy: Task = {
      ...existing,
      repos: existing.repos.map((r) => ({ ...r })),
    };
    const hadNewOrInitRepo = taskCopy.repos.some((r) => r.mode === 'new_repo' || r.mode === 'init_existing');

    try {
      const provResult = await this.provisioner.provision(taskCopy, settings.fetchBeforeWorktree);
      const updated = this.store.updateTask(taskId, (t) => ({
        ...t,
        repos: taskCopy.repos,
        isDraft: false,
        statusSummary: 'Workspace provisioned and ready to start.',
        syncError: undefined,
        updatedAt: new Date().toISOString(),
      }));

      if (hadNewOrInitRepo && settings.repoRoots.length > 0) {
        void this.rescanRepos();
      }

      if (provResult.warnings.length > 0) {
        vscode.window.showWarningMessage(`${taskCopy.code}: ${provResult.warnings.join(' | ')}`);
      }

      const targetTask = updated ?? { ...taskCopy, isDraft: false };
      let launchMsg = '';
      try {
        const launchRes = await this.launcher.launchTask(targetTask, settings, {
          withCli,
          editorOverride,
          openChat,
        });
        const chatSuffix = launchRes.chatLaunched ? ' (chat opened)' : launchRes.chatHint ? ` — ${launchRes.chatHint}` : launchRes.promptCopied ? ' (starter prompt copied)' : '';
        launchMsg = ` Launched in ${launchRes.launchedEditor}${launchRes.launchedCli ? ` + ${settings.launchCommand}` : ''}${chatSuffix}.`;
        if (launchRes.warning) {
          this.post(webview, { type: 'toast', level: 'warning', message: launchRes.warning });
        }
      } catch (launchErr) {
        this.post(webview, {
          type: 'toast',
          level: 'warning',
          message: `Workspace provisioned for ${taskCopy.code}, but launch failed: ${launchErr instanceof Error ? launchErr.message : String(launchErr)}`,
        });
      }

      this.post(webview, {
        type: 'actionResult',
        requestId,
        ok: true,
        message: `Executed ${taskCopy.code} with ${taskCopy.repos.length} repo worktree${taskCopy.repos.length === 1 ? '' : 's'}.${launchMsg}`,
      });
    } catch (err) {
      this.post(webview, {
        type: 'actionResult',
        requestId,
        ok: false,
        error: err instanceof Error ? err.message : String(err),
      });
    }
  }

  private async handleRaisePullRequest(
    webview: vscode.Webview,
    requestId: string,
    taskId: string
  ): Promise<void> {
    const task = this.store.getTaskById(taskId);
    if (!task) {
      this.post(webview, { type: 'actionResult', requestId, ok: false, error: 'Task not found.' });
      return;
    }
    if (task.isDraft) {
      this.post(webview, {
        type: 'actionResult',
        requestId,
        ok: false,
        error: `Draft ${task.code} has no workspace yet. Execute the task first.`,
      });
      return;
    }
    if (!task.repos || task.repos.length === 0) {
      this.post(webview, {
        type: 'actionResult',
        requestId,
        ok: false,
        error: `Task ${task.code} has no repositories attached to raise a pull request from.`,
      });
      return;
    }

    try {
      const result = await this.prService.raisePullRequests(task);
      for (const warn of result.warnings) {
        this.post(webview, { type: 'toast', level: 'warning', message: `${task.code}: ${warn}` });
      }

      if (!result.ok) {
        if (result.agentPrompt) {
          try {
            await vscode.env.clipboard.writeText(result.agentPrompt);
          } catch {
            // ignore clipboard failure
          }
        }
        this.post(webview, {
          type: 'actionResult',
          requestId,
          ok: false,
          error: result.error || 'Failed to raise pull request.',
        });
        return;
      }

      const now = new Date().toISOString();
      const summary = result.summary || `Pull request raised for ${task.code}.`;
      const updated = this.store.updateTask(taskId, (t) => ({
        ...t,
        stage: t.stage === 'in_production' ? 'in_production' : 'pr_created',
        checked: t.stage === 'in_production',
        progressPercent: t.stage === 'in_production' ? 100 : defaultProgressForStage('pr_created'),
        prUrls: result.prUrls,
        blockers: [],
        statusSummary: summary,
        syncError: undefined,
        updatedAt: now,
      }));

      if (updated) {
        this.watcher.ignoreBriefly(updated.id);
        try {
          this.provisioner.writeStatusFile(updated.workspacePath, buildStatusFromTask(updated, 'task-manager'));
        } catch {
          // ignore if workspace was moved/deleted
        }

        try {
          const progressPath = path.join(updated.workspacePath, 'workdoc', 'PROGRESS.md');
          if (fs.existsSync(progressPath)) {
            const urlLines = result.prUrls.map((u) => `  - ${u}`).join('\n');
            fs.appendFileSync(
              progressPath,
              `\n## ${now.slice(0, 10)}\n- Raised pull request(s) via AI Task Manager:\n${urlLines}\n`,
              'utf8'
            );
          }
        } catch {
          // ignore progress log write failure
        }

        void this.firebaseSync.syncTask(updated, true);
      }

      const firstUrl = result.prUrls[result.prUrls.length - 1];
      this.post(webview, {
        type: 'actionResult',
        requestId,
        ok: true,
        message: `PR raised for ${task.code}${firstUrl ? `: ${firstUrl}` : ''}. Status updated to PR Created.`,
      });
    } catch (err) {
      this.post(webview, {
        type: 'actionResult',
        requestId,
        ok: false,
        error: err instanceof Error ? err.message : String(err),
      });
    }
  }

  private handleUpdateTask(
    webview: vscode.Webview,
    msg: Extract<ClientMessage, { type: 'updateTask' }>
  ): void {
    const { payload } = msg;
    const prev = this.store.getTaskById(payload.id);
    if (!prev) {
      this.post(webview, { type: 'actionResult', requestId: msg.requestId, ok: false, error: 'Task not found.' });
      return;
    }

    let nextStage = payload.stage ?? prev.stage;
    let nextChecked = payload.checked ?? prev.checked;

    if (payload.checked !== undefined && payload.stage === undefined) {
      if (payload.checked && !stageToFlags(prev.stage).is_completed) {
        nextStage = 'completed';
      } else if (!payload.checked && (prev.stage === 'completed' || prev.stage === 'in_production')) {
        nextStage = 'in_progress';
      }
    } else if (payload.stage !== undefined && payload.checked === undefined) {
      nextChecked = stageToFlags(payload.stage).is_completed;
    }

    const nextProgress = payload.progressPercent !== undefined
      ? Math.max(0, Math.min(100, Math.round(payload.progressPercent)))
      : payload.stage !== undefined && payload.stage !== prev.stage
        ? defaultProgressForStage(nextStage)
        : prev.progressPercent;

    const updated = this.store.updateTask(payload.id, (t) => ({
      ...t,
      title: payload.title !== undefined ? payload.title.trim() || t.title : t.title,
      description: payload.description !== undefined ? payload.description : t.description,
      priority: payload.priority ?? t.priority,
      checked: nextChecked,
      stage: nextStage,
      projectId: payload.projectId === null ? undefined : payload.projectId ?? t.projectId,
      attachments: payload.attachments ?? t.attachments,
      prUrls: payload.prUrls ?? t.prUrls,
      statusSummary: payload.statusSummary ?? t.statusSummary,
      progressPercent: nextProgress,
      archived: payload.archived ?? t.archived,
      updatedAt: new Date().toISOString(),
    }));

    if (updated && !updated.isDraft) {
      // Sync stage/checkbox/summary back to workdoc/status.json so both sides stay aligned
      if (
        payload.stage !== undefined ||
        payload.checked !== undefined ||
        payload.statusSummary !== undefined ||
        payload.prUrls !== undefined ||
        payload.progressPercent !== undefined
      ) {
        this.watcher.ignoreBriefly(updated.id);
        try {
          this.provisioner.writeStatusFile(updated.workspacePath, buildStatusFromTask(updated, 'task-manager'));
        } catch {
          // ignore if workspace was moved/deleted
        }
      }
      if (payload.title !== undefined || payload.description !== undefined || payload.attachments !== undefined || payload.priority !== undefined) {
        try {
          this.provisioner.updateTaskMarkdown(updated);
        } catch {
          // ignore if workspace was moved/deleted
        }
      }
    }

    this.post(webview, { type: 'actionResult', requestId: msg.requestId, ok: true });
  }

  private async handleDeleteTask(
    webview: vscode.Webview,
    msg: Extract<ClientMessage, { type: 'deleteTask' }>
  ): Promise<void> {
    const task = this.store.getTaskById(msg.taskId);
    if (!task) {
      this.post(webview, { type: 'actionResult', requestId: msg.requestId, ok: false, error: 'Task not found.' });
      return;
    }

    try {
      if (msg.removeWorktrees && !task.isDraft) {
        await this.provisioner.cleanupWorkspace(task);
      }
      this.store.deleteTask(task.id);
      this.post(webview, {
        type: 'actionResult',
        requestId: msg.requestId,
        ok: true,
        message: msg.removeWorktrees && !task.isDraft ? `Deleted ${task.code} and removed its worktrees.` : `Removed ${task.code} from Task Manager.`,
      });
    } catch (err) {
      this.post(webview, {
        type: 'actionResult',
        requestId: msg.requestId,
        ok: false,
        error: err instanceof Error ? err.message : String(err),
      });
    }
  }

  private async handleLaunchTask(
    webview: vscode.Webview,
    msg: Extract<ClientMessage, { type: 'launchTask' }>
  ): Promise<void> {
    const task = this.store.getTaskById(msg.taskId);
    if (!task) {
      this.post(webview, { type: 'actionResult', requestId: msg.requestId, ok: false, error: 'Task not found.' });
      return;
    }

    if (task.isDraft) {
      await this.handleExecuteTask(webview, msg.requestId, msg.taskId, msg.withCli, msg.editorOverride, msg.openChat);
      return;
    }
    if (!task.repos || task.repos.length === 0) {
      this.post(webview, {
        type: 'actionResult',
        requestId: msg.requestId,
        ok: false,
        error: `Task ${task.code} is a standalone task with no repository workspace to open.`,
      });
      return;
    }

    try {
      const settings = this.getSettings();
      const res = await this.launcher.launchTask(task, settings, {
        withCli: msg.withCli,
        editorOverride: msg.editorOverride,
        openChat: msg.openChat,
      });
      if (res.warning) {
        this.post(webview, { type: 'toast', level: 'warning', message: res.warning });
      }
      const chatSuffix = res.chatLaunched ? ' (chat opened)' : res.chatHint ? ` — ${res.chatHint}` : res.promptCopied ? ' (starter prompt copied)' : '';
      this.post(webview, {
        type: 'actionResult',
        requestId: msg.requestId,
        ok: true,
        message: `Opened ${task.code} in ${res.launchedEditor}${res.launchedCli ? ` + ${settings.launchCommand}` : ''}${chatSuffix}.`,
      });
    } catch (err) {
      this.post(webview, {
        type: 'actionResult',
        requestId: msg.requestId,
        ok: false,
        error: err instanceof Error ? err.message : String(err),
      });
    }
  }

  private async handleSaveSettings(
    webview: vscode.Webview,
    requestId: string,
    partial: Partial<ExtensionSettings>
  ): Promise<void> {
    const cfg = vscode.workspace.getConfiguration('aiTaskManager');
    const entries = Object.entries(partial) as Array<[keyof ExtensionSettings, ExtensionSettings[keyof ExtensionSettings]]>;
    try {
      for (const [key, value] of entries) {
        if (value === undefined || key === 'firebase') continue;
        await cfg.update(key, value, vscode.ConfigurationTarget.Global);
      }
      if (partial.dataDir) {
        this.store.setDataDir(partial.dataDir);
      }
      if (partial.firebase) {
        for (const [fk, fv] of Object.entries(partial.firebase)) {
          if (fv !== undefined) {
            await cfg.update(`firebase.${fk}`, fv, vscode.ConfigurationTarget.Global);
          }
        }
        this.firebaseSync.reconfigure();
        void this.firebaseSync.syncAllActiveTasks();
      }
      if (partial.repoRoots || partial.repoScanDepth !== undefined || partial.defaultBaseBranch) {
        void this.rescanRepos();
      } else {
        this.broadcastState();
      }
      this.post(webview, { type: 'actionResult', requestId, ok: true, message: 'Settings saved.' });
    } catch (err) {
      this.post(webview, {
        type: 'actionResult',
        requestId,
        ok: false,
        error: err instanceof Error ? err.message : String(err),
      });
    }
  }

  public dispose(): void {
    this.watcher.dispose();
    this.firebaseSync.dispose();
    this.dashboardPanel?.dispose();
    for (const d of this.disposables) {
      d.dispose();
    }
  }
}
