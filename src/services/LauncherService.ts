import * as vscode from 'vscode';
import type { EditorChoice, ExtensionSettings, Task } from '../types';
import { buildStarterPrompt } from '../templates/workdocTemplates';
import {
  EditorRegistry,
  createDefaultEditorRegistry,
  defaultFileExists,
  defaultSpawnDetached,
  type EditorDescriptor,
  type EditorLaunchContext,
  type FileExistsFn,
  type SpawnDetachedFn,
} from './editors';

export interface LaunchTaskOptions {
  withCli: boolean;
  /** Explicitly target a specific editor adapter (e.g. 'antigravity'), overriding settings.editor. */
  editorOverride?: EditorChoice;
  /** Attempt native chat launch / return chat hint for editors that support it (Antigravity, Cursor). */
  openChat?: boolean;
}

export interface LaunchTaskResult {
  launchedEditor: string;
  launchedEditorId: string;
  launchedCli: boolean;
  promptCopied: boolean;
  chatLaunched: boolean;
  chatHint?: string;
  warning?: string;
}

export interface HostEditorInfo {
  detectedEditor?: EditorDescriptor;
  effectiveEditor: EditorDescriptor;
}

export interface LauncherDeps {
  registry?: EditorRegistry;
  platform?: NodeJS.Platform;
  spawnDetached?: SpawnDetachedFn;
  fileExists?: FileExistsFn;
}

export class LauncherService {
  public readonly registry: EditorRegistry;
  private readonly platform: NodeJS.Platform;
  private readonly spawnDetached: SpawnDetachedFn;
  private readonly fileExists: FileExistsFn;

  constructor(deps: LauncherDeps = {}) {
    this.registry = deps.registry ?? createDefaultEditorRegistry();
    this.platform = deps.platform ?? process.platform;
    this.spawnDetached = deps.spawnDetached ?? defaultSpawnDetached;
    this.fileExists = deps.fileExists ?? defaultFileExists;
  }

  public getHostEditorInfo(settings: ExtensionSettings): HostEditorInfo {
    const appName = vscode.env.appName || '';
    const uriScheme = vscode.env.uriScheme || '';
    const resolved = this.registry.resolveTargetAdapter(settings.editor, appName, uriScheme);

    return {
      detectedEditor: resolved.detected
        ? {
            id: resolved.detected.id,
            label: resolved.detected.label,
            supportsNativeChat: resolved.detected.supportsNativeChat,
            appName,
          }
        : undefined,
      effectiveEditor: {
        id: resolved.adapter.id,
        label: resolved.adapter.label,
        supportsNativeChat: resolved.adapter.supportsNativeChat,
        source: resolved.source,
      },
    };
  }

  public async launchTask(
    task: Task,
    settings: ExtensionSettings,
    options: LaunchTaskOptions
  ): Promise<LaunchTaskResult> {
    const targetPath = this.fileExists(task.workspaceFile) ? task.workspaceFile : task.workspacePath;
    if (!this.fileExists(targetPath)) {
      throw new Error(`Workspace does not exist on disk: ${targetPath}`);
    }

    const starterPrompt = buildStarterPrompt(task);
    let promptCopied = false;
    try {
      await vscode.env.clipboard.writeText(starterPrompt);
      promptCopied = true;
    } catch {
      promptCopied = false;
    }

    const appName = vscode.env.appName || '';
    const uriScheme = vscode.env.uriScheme || '';
    const choice = options.editorOverride ?? settings.editor;
    const resolved = this.registry.resolveTargetAdapter(choice, appName, uriScheme);
    const adapter = resolved.adapter;

    const ctx: EditorLaunchContext = {
      settings,
      platform: this.platform,
      spawnDetached: this.spawnDetached,
      fileExists: this.fileExists,
      openInCurrentHost: async (p) => {
        await vscode.commands.executeCommand('vscode.openFolder', vscode.Uri.file(p), { forceNewWindow: true });
      },
      executeCommand: async (command, ...args) => vscode.commands.executeCommand(command, ...args),
    };

    const openRes = await adapter.openWorkspace(targetPath, ctx);
    let launchedEditor = openRes.launchedAs;
    let launchedEditorId = adapter.id;
    let warning = openRes.warning;

    if (!openRes.ok) {
      try {
        await vscode.commands.executeCommand('vscode.openFolder', vscode.Uri.file(targetPath), { forceNewWindow: true });
        launchedEditor = resolved.detected?.label || 'current editor';
        launchedEditorId = resolved.detected?.id || adapter.id;
      } catch (err) {
        warning = `Could not launch editor automatically: ${err instanceof Error ? err.message : String(err)}`;
      }
    }

    let chatLaunched = false;
    let chatHint: string | undefined;
    const wantsChat = Boolean(options.openChat) || (adapter.supportsNativeChat && !options.withCli);
    if (wantsChat && adapter.openChat) {
      const isCurrentHost = resolved.detected?.id === adapter.id;
      const chatRes = await adapter.openChat({
        task,
        starterPrompt,
        targetPath,
        isCurrentHost,
        executeCommand: ctx.executeCommand,
      });
      chatLaunched = chatRes.launched;
      chatHint = chatRes.hint;
    }

    let launchedCli = false;
    const cmd = settings.launchCommand.trim();
    if (options.withCli && cmd) {
      try {
        const term = vscode.window.createTerminal({
          name: `AI: ${task.code}`,
          cwd: task.workspacePath,
        });
        term.show(true);
        term.sendText(cmd, true);
        launchedCli = true;
      } catch {
        launchedCli = false;
      }
    }

    return {
      launchedEditor,
      launchedEditorId,
      launchedCli,
      promptCopied,
      chatLaunched,
      chatHint,
      warning,
    };
  }
}
