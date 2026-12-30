import type { EditorAdapter, EditorLaunchContext, EditorOpenResult } from './EditorAdapter';

export class CustomEditorAdapter implements EditorAdapter {
  public readonly id = 'custom';
  public readonly label = 'Custom Editor';
  public readonly cliBinaries: string[] = [];
  public readonly macAppNames: string[] = [];
  public readonly supportsNativeChat = false;

  public matchesHost(): boolean {
    return false;
  }

  public async openWorkspace(targetPath: string, ctx: EditorLaunchContext): Promise<EditorOpenResult> {
    const customPath = ctx.settings.customEditorPath.trim();
    if (!customPath) {
      return {
        ok: false,
        launchedAs: '',
        warning: 'Custom editor path is empty. Falling back to current editor.',
      };
    }

    const ok = await ctx.spawnDetached(customPath, [targetPath]);
    if (ok) {
      return { ok: true, launchedAs: customPath };
    }

    return {
      ok: false,
      launchedAs: '',
      warning: `Custom editor path failed (${customPath}). Falling back to current editor.`,
    };
  }
}
