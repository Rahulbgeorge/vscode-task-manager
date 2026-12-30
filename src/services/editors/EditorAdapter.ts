import type { EditorChoice, ExtensionSettings, Task } from '../../types';

export type SpawnDetachedFn = (cmd: string, args: string[]) => Promise<boolean>;
export type FileExistsFn = (filePath: string) => boolean;

export interface EditorLaunchContext {
  settings: ExtensionSettings;
  platform: NodeJS.Platform;
  spawnDetached: SpawnDetachedFn;
  fileExists: FileExistsFn;
  openInCurrentHost?: (targetPath: string) => Promise<void>;
  executeCommand?: (command: string, ...args: unknown[]) => Promise<unknown>;
}

export interface EditorOpenResult {
  ok: boolean;
  launchedAs: string;
  warning?: string;
}

export interface ChatLaunchOptions {
  task: Task;
  starterPrompt: string;
  targetPath: string;
  isCurrentHost: boolean;
  executeCommand?: (command: string, ...args: unknown[]) => Promise<unknown>;
}

export interface ChatLaunchResult {
  launched: boolean;
  hint?: string;
}

export interface EditorAdapter {
  /** Unique identifier matching EditorChoice (or any future registered editor key). */
  readonly id: string;
  /** Human-readable name displayed in UI labels and toasts. */
  readonly label: string;
  /** CLI binary names or absolute paths attempted when launching a workspace. */
  readonly cliBinaries: string[];
  /** macOS .app bundle names attempted via `open -a` if CLI launch fails. */
  readonly macAppNames: string[];
  /** Whether this editor has a built-in chat/agent environment (e.g., Antigravity, Cursor). */
  readonly supportsNativeChat: boolean;

  /** Return true when the current extension host matches this editor. */
  matchesHost(appName: string, uriScheme?: string): boolean;

  /** Open a workspace directory or `.code-workspace` file in this editor. */
  openWorkspace(targetPath: string, ctx: EditorLaunchContext): Promise<EditorOpenResult>;

  /** Optional best-effort hook to open or guide the user into the editor's native chat. */
  openChat?(opts: ChatLaunchOptions): Promise<ChatLaunchResult>;
}

export interface ResolvedEditor {
  adapter: EditorAdapter;
  source: 'auto' | 'setting' | 'fallback';
  detected?: EditorAdapter;
}

export interface EditorDescriptor {
  id: string;
  label: string;
  supportsNativeChat: boolean;
  source?: 'auto' | 'setting' | 'fallback';
  appName?: string;
}

export type ResolvedEditorChoice = EditorChoice;
