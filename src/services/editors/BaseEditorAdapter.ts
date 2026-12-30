import { spawn } from 'child_process';
import * as fs from 'fs';
import type {
  ChatLaunchOptions,
  ChatLaunchResult,
  EditorAdapter,
  EditorLaunchContext,
  EditorOpenResult,
  SpawnDetachedFn,
} from './EditorAdapter';

export const defaultSpawnDetached: SpawnDetachedFn = (cmd: string, args: string[]): Promise<boolean> => {
  return new Promise((resolve) => {
    try {
      const child = spawn(cmd, args, {
        detached: true,
        stdio: 'ignore',
      });
      child.once('error', () => resolve(false));
      child.once('spawn', () => {
        child.unref();
        resolve(true);
      });
    } catch {
      resolve(false);
    }
  });
};

export const defaultFileExists = (filePath: string): boolean => fs.existsSync(filePath);

export abstract class BaseEditorAdapter implements EditorAdapter {
  public abstract readonly id: string;
  public abstract readonly label: string;
  public abstract readonly cliBinaries: string[];
  public abstract readonly macAppNames: string[];
  public readonly supportsNativeChat: boolean = false;

  public abstract matchesHost(appName: string, uriScheme?: string): boolean;

  public async openWorkspace(targetPath: string, ctx: EditorLaunchContext): Promise<EditorOpenResult> {
    for (const bin of this.cliBinaries) {
      if (bin.startsWith('/') && !ctx.fileExists(bin)) continue;
      const ok = await ctx.spawnDetached(bin, [targetPath]);
      if (ok) {
        return { ok: true, launchedAs: this.label };
      }
    }

    if (ctx.platform === 'darwin') {
      for (const appName of this.macAppNames) {
        const ok = await ctx.spawnDetached('open', ['-a', appName, targetPath]);
        if (ok) {
          return { ok: true, launchedAs: appName };
        }
      }
    }

    return { ok: false, launchedAs: '' };
  }

  public async openChat?(_opts: ChatLaunchOptions): Promise<ChatLaunchResult> {
    return { launched: false };
  }
}
