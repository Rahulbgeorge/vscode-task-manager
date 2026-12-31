export type Priority = 'P0' | 'P1' | 'P2' | 'P3';

export type LifecycleStage =
  | 'created'
  | 'in_progress'
  | 'under_completion'
  | 'completed'
  | 'pr_created'
  | 'in_production'
  | 'blocked';

export type EditorChoice = 'auto' | 'antigravity' | 'cursor' | 'code' | 'custom';

export interface EditorInfo {
  id: string;
  label: string;
  supportsNativeChat: boolean;
  source?: 'auto' | 'setting' | 'fallback';
  appName?: string;
}

export interface DiscoveredRepo {
  id: string;
  name: string;
  localPath: string;
  rootSpace: string;
  relativeGroup: string;
  baseBranch: string;
  remoteName: string;
  isWorktree: boolean;
  lastScannedAt: string;
}

export interface RepoBranchOverride {
  [repoId: string]: string;
}

export interface Project {
  id: string;
  name: string;
  description?: string;
  repoIds: string[];
  createdAt: string;
  updatedAt: string;
}

export interface WorkspaceGroupRepo {
  id: string;
  name: string;
  baseBranch: string;
  remoteName?: string;
  localPath?: string;
}

export interface SyncedWorkspaceGroup {
  id: string;
  name: string;
  description?: string;
  repoIds: string[];
  repoNames: string[];
  repos: WorkspaceGroupRepo[];
  hostDeviceId?: string;
  hostDeviceName?: string;
  createdAt: string;
  updatedAt: string;
  lastSyncedAt: string;
}

export interface HostSyncedRepo {
  id: string;
  name: string;
  baseBranch: string;
  remoteName?: string;
  relativeGroup?: string;
}

export interface HostSyncedWorkspace {
  id: string;
  name: string;
  description?: string;
  repoIds: string[];
  repoNames: string[];
}

export interface HostDevice {
  hostId: string;
  name: string;
  hostname: string;
  platform: string;
  repos: HostSyncedRepo[];
  workspaces: HostSyncedWorkspace[];
  lastSeenAt: string;
  updatedAt: string;
}

export interface RemoteTaskRequestRepo {
  id: string;
  name: string;
  baseBranch?: string;
}

export interface RemoteTaskRequest {
  id: string;
  targetHostId: string;
  targetHostName?: string;
  code: string;
  title: string;
  description: string;
  priority: Priority;
  mode: 'draft' | 'workspace';
  projectId?: string;
  repos: RemoteTaskRequestRepo[];
  launchAfterCreate?: boolean;
  status: 'queued' | 'processed' | 'failed';
  taskCode?: string;
  error?: string;
  createdAt: string;
  processedAt?: string;
}

export interface ContextAttachment {
  id: string;
  kind: 'project' | 'repo' | 'folder' | 'file';
  label: string;
  repoId?: string;
  repoName?: string;
  absolutePath: string;
  relativePath?: string;
}

export type TaskRepoMode = 'existing' | 'new_repo' | 'init_existing';

export interface TaskRepoRef {
  repoId: string;
  name: string;
  localPath: string;
  baseBranch: string;
  remoteName: string;
  mode?: TaskRepoMode;
}

export interface WorkspaceStatusFile {
  schemaVersion: 1;
  taskCode: string;
  stage: LifecycleStage;
  is_completed: boolean;
  under_completion: boolean;
  is_pr_created: boolean;
  in_production: boolean;
  progressPercent: number;
  summary: string;
  prUrls: string[];
  blockers: string[];
  updatedBy: string;
  updatedAt: string;
}

export interface Task {
  id: string;
  code: string;
  title: string;
  description: string;
  priority: Priority;
  checked: boolean;
  stage: LifecycleStage;
  projectId?: string;
  repos: TaskRepoRef[];
  workspacePath: string;
  workspaceFile: string;
  branchName: string;
  attachments: ContextAttachment[];
  prUrls: string[];
  progressPercent: number;
  statusSummary: string;
  blockers: string[];
  isDraft?: boolean;
  syncError?: string;
  archived: boolean;
  createdAt: string;
  updatedAt: string;
  lastSyncedAt?: string;
}

export interface FirebaseSettings {
  enabled: boolean;
  serviceAccountPath: string;
  pwaUrl: string;
  ownerEmail: string;
  notifyOnStages: LifecycleStage[];
  waitIndefinitely: boolean;
}

export interface ExtensionSettings {
  repoRoots: string[];
  repoScanDepth: number;
  defaultBaseBranch: string;
  editor: EditorChoice;
  customEditorPath: string;
  workspacesRoot: string;
  dataDir: string;
  launchCommand: string;
  autoLaunchOnCreate: boolean;
  fetchBeforeWorktree: boolean;
  notifyOnStageChange: boolean;
  firebase: FirebaseSettings;
}

export type QuestionType = 'text' | 'single_choice' | 'multi_choice' | 'approval';
export type QuestionStatus = 'pending' | 'answered' | 'cancelled';

export interface QuestionOption {
  id: string;
  label: string;
  description?: string;
}

export interface ReplyAttachment {
  id: string;
  name: string;
  mimeType: string;
  dataUrl?: string;
  sizeBytes?: number;
  localPath?: string;
}

export interface PlanExecutionState {
  status: 'approved' | 'changes_requested';
  feedback?: string;
  updatedAt: string;
  source: 'phone' | 'local';
}

export interface QuestionResponse {
  selectedOptionIds?: string[];
  approved?: boolean;
  text?: string;
  attachments?: ReplyAttachment[];
  attachmentPaths?: string[];
  answeredByDeviceId: string;
  source: 'phone' | 'local';
  answeredAt: string;
}

export interface AgentQuestion {
  id: string;
  taskCode: string;
  type: QuestionType;
  prompt: string;
  contextSummary?: string;
  options?: QuestionOption[];
  priority: 'normal' | 'high' | 'urgent';
  status: QuestionStatus;
  response?: QuestionResponse;
  source: 'mcp' | 'cli' | 'extension';
  createdAt: string;
  updatedAt: string;
}

export interface SyncedTask {
  code: string;
  title: string;
  descriptionSummary: string;
  priority: Priority;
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
  createdAt: string;
  updatedAt: string;
  lastSyncedAt: string;
}

export interface TaskEvent {
  id: string;
  taskCode: string;
  kind: 'stage_change' | 'milestone' | 'blocker' | 'pr_created' | 'question' | 'reply' | 'user_note' | 'system';
  title: string;
  body?: string;
  actor: 'agent' | 'user' | 'task-manager';
  meta?: Record<string, string | number | boolean>;
  createdAt: string;
}

export interface TaskCommand {
  id: string;
  taskCode: string;
  kind: 'user_note' | 'update_plan' | 'plan_execution' | 'cancel_question' | 'request_status_refresh' | 'update_stage';
  payload: {
    text?: string;
    questionId?: string;
    stage?: LifecycleStage;
    approved?: boolean;
    attachments?: ReplyAttachment[];
  };
  status: 'queued' | 'processed' | 'failed';
  createdAt: string;
  processedAt?: string;
}

export interface RegisteredDevice {
  deviceId: string;
  label: string;
  platform: 'android' | 'ios_pwa' | 'desktop_web';
  fcmToken: string;
  enabled: boolean;
  lastSeenAt: string;
  createdAt: string;
}

export interface MentionItem {
  id: string;
  kind: 'project' | 'repo' | 'folder' | 'file';
  token: string;
  label: string;
  subtitle: string;
  repoId?: string;
  repoName?: string;
  absolutePath: string;
  relativePath?: string;
  baseBranch?: string;
  remoteName?: string;
  projectRepoIds?: string[];
}

export interface RootSpaceSummary {
  path: string;
  exists: boolean;
  repoCount: number;
}

export interface AppSnapshot {
  tasks: Task[];
  projects: Project[];
  repos: DiscoveredRepo[];
  branchOverrides: RepoBranchOverride;
  settings: ExtensionSettings;
  rootSummaries: RootSpaceSummary[];
  scanning: boolean;
  lastScanAt?: string;
  lastScanError?: string;
  detectedEditor?: EditorInfo;
  effectiveEditor?: EditorInfo;
}

export interface CreateTaskPayload {
  code: string;
  title: string;
  description: string;
  priority: Priority;
  projectId?: string;
  repos: TaskRepoRef[];
  attachments: ContextAttachment[];
  launchAfterCreate: boolean;
  isDraft?: boolean;
}

export interface UpdateTaskPayload {
  id: string;
  title?: string;
  description?: string;
  priority?: Priority;
  checked?: boolean;
  stage?: LifecycleStage;
  projectId?: string | null;
  attachments?: ContextAttachment[];
  prUrls?: string[];
  statusSummary?: string;
  progressPercent?: number;
  archived?: boolean;
}

export type WorkdocFileKey = 'TASK.md' | 'AGENT_PROMPT.md' | 'PLAN.md' | 'PROGRESS.md' | 'status.json';

// Webview -> Extension Host messages
export type ClientMessage =
  | { type: 'ready' }
  | { type: 'refresh' }
  | { type: 'rescanRepos' }
  | { type: 'searchMentions'; requestId: string; query: string }
  | { type: 'createTask'; requestId: string; payload: CreateTaskPayload }
  | { type: 'createDraft'; requestId: string; payload: CreateTaskPayload }
  | { type: 'executeTask'; requestId: string; taskId: string; withCli?: boolean; editorOverride?: EditorChoice; openChat?: boolean }
  | { type: 'raisePullRequest'; requestId: string; taskId: string }
  | { type: 'updateTask'; requestId: string; payload: UpdateTaskPayload }
  | { type: 'deleteTask'; requestId: string; taskId: string; removeWorktrees: boolean }
  | { type: 'launchTask'; requestId: string; taskId: string; withCli: boolean; editorOverride?: EditorChoice; openChat?: boolean }
  | { type: 'openWorkdocFile'; taskId: string; file: WorkdocFileKey }
  | { type: 'openWorkdocFolder'; taskId: string }
  | { type: 'copyStarterPrompt'; taskId: string }
  | { type: 'resyncTaskStatus'; taskId: string }
  | { type: 'saveSettings'; requestId: string; settings: Partial<ExtensionSettings> }
  | { type: 'pickFolder'; requestId: string; purpose: 'repoRoot' | 'workspacesRoot' | 'customEditor' | 'existingFolder' }
  | { type: 'setRepoBranchOverride'; repoId: string; branch: string }
  | { type: 'saveProject'; requestId: string; project: { id?: string; name: string; description?: string; repoIds: string[] } }
  | { type: 'deleteProject'; requestId: string; projectId: string }
  | { type: 'answerQuestionLocally'; requestId: string; taskCode: string; questionId: string; text: string; selectedOptionIds?: string[]; approved?: boolean }
  | { type: 'cancelQuestionLocally'; requestId: string; taskCode: string; questionId: string }
  | { type: 'sendTestPush'; requestId: string }
  | { type: 'openDashboard' };

// Extension Host -> Webview messages
export type HostMessage =
  | { type: 'state'; snapshot: AppSnapshot }
  | { type: 'mentionsResult'; requestId: string; items: MentionItem[] }
  | { type: 'actionResult'; requestId: string; ok: boolean; message?: string; error?: string; data?: unknown }
  | { type: 'folderPicked'; requestId: string; path: string | null }
  | { type: 'navigate'; view: 'tasks' | 'newTask' | 'settings' | 'projects' }
  | { type: 'toast'; level: 'info' | 'warning' | 'error'; message: string };
