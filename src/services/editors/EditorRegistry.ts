import type { EditorChoice } from '../../types';
import { AntigravityAdapter } from './AntigravityAdapter';
import { CursorAdapter } from './CursorAdapter';
import { CustomEditorAdapter } from './CustomEditorAdapter';
import type { EditorAdapter, ResolvedEditor } from './EditorAdapter';
import { VsCodeAdapter } from './VsCodeAdapter';

/**
 * Central registry for editor adapters.
 * Registering a new editor only requires implementing `EditorAdapter`
 * and calling `registry.register(new MyEditorAdapter())`.
 *
 * Detection runs in registration order, so forks like Antigravity and Cursor
 * are registered before VS Code.
 */
export class EditorRegistry {
  private readonly adapters: EditorAdapter[] = [];
  private readonly byId = new Map<string, EditorAdapter>();
  private readonly fallbackId: string;

  constructor(initialAdapters?: EditorAdapter[], fallbackId = 'antigravity') {
    this.fallbackId = fallbackId;
    const list = initialAdapters ?? [
      new AntigravityAdapter(),
      new CursorAdapter(),
      new VsCodeAdapter(),
      new CustomEditorAdapter(),
    ];
    for (const adapter of list) {
      this.register(adapter);
    }
  }

  public register(adapter: EditorAdapter, position: 'append' | 'prepend' = 'append'): void {
    const existingIdx = this.adapters.findIndex((a) => a.id === adapter.id);
    if (existingIdx !== -1) {
      this.adapters.splice(existingIdx, 1);
    }
    if (position === 'prepend') {
      this.adapters.unshift(adapter);
    } else {
      this.adapters.push(adapter);
    }
    this.byId.set(adapter.id, adapter);
  }

  public get(id: string): EditorAdapter | undefined {
    return this.byId.get(id);
  }

  public list(): EditorAdapter[] {
    return [...this.adapters];
  }

  public detectCurrentEditor(appName: string, uriScheme = ''): EditorAdapter | undefined {
    return this.adapters.find((adapter) => adapter.matchesHost(appName, uriScheme));
  }

  public resolveTargetAdapter(
    choice: EditorChoice | string,
    appName: string,
    uriScheme = ''
  ): ResolvedEditor {
    const detected = this.detectCurrentEditor(appName, uriScheme);

    if (choice === 'auto') {
      if (detected) {
        return { adapter: detected, source: 'auto', detected };
      }
      const fallback = this.byId.get(this.fallbackId) ?? this.adapters[0];
      return { adapter: fallback, source: 'fallback', detected: undefined };
    }

    const explicit = this.byId.get(choice);
    if (explicit) {
      return { adapter: explicit, source: 'setting', detected };
    }

    if (detected) {
      return { adapter: detected, source: 'fallback', detected };
    }

    const fallback = this.byId.get(this.fallbackId) ?? this.adapters[0];
    return { adapter: fallback, source: 'fallback', detected: undefined };
  }
}

export function createDefaultEditorRegistry(): EditorRegistry {
  return new EditorRegistry();
}
