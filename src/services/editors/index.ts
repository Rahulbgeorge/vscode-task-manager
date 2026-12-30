export { AntigravityAdapter } from './AntigravityAdapter';
export { BaseEditorAdapter, defaultFileExists, defaultSpawnDetached } from './BaseEditorAdapter';
export { CursorAdapter } from './CursorAdapter';
export { CustomEditorAdapter } from './CustomEditorAdapter';
export type {
  ChatLaunchOptions,
  ChatLaunchResult,
  EditorAdapter,
  EditorDescriptor,
  EditorLaunchContext,
  EditorOpenResult,
  FileExistsFn,
  ResolvedEditor,
  SpawnDetachedFn,
} from './EditorAdapter';
export { EditorRegistry, createDefaultEditorRegistry } from './EditorRegistry';
export { VsCodeAdapter } from './VsCodeAdapter';
