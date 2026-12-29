import { spawn } from 'child_process';
import * as fs from 'fs';
import * as os from 'os';
import * as vscode from 'vscode';
import type { ExtensionSettings, Task } from '../types';
import { buildStarterPrompt } from '../templates/workdocTemplates';

const MAC_APP_BINARIES: Record<'antigravity' | 'cursor' | 'code', string[]> = {
  antigravity: [
    'antigravity-ide',
    'antigravity',
    '/Applications/Antigravity IDE.app/Contents/Resources/app/bin/antigravity-ide',
    `${os.homedir()}/Applications/Antigravity IDE.app/Contents/Resources/app/bin/antigravity-ide`,
  ],
  cursor: [
    'cursor',
    '/Applications/Cursor.app/Contents/Resources/app/bin/cursor',
    `${os.homedir()}/Applications/Cursor.app/Contents/Resources/app/bin/cursor`,
  ],
  code: [
    'code',
    '/Applications/Visual Studio Code.app/Contents/Resources/app/bin/code',
    `${os.homedir()}/Applications/Visual Studio Code.app/Contents/Resources/app/bin/code`,
  ],
};

const MAC_APP_NAMES: Record<'antigravity' | 'cursor' | 'code', string[]> = {
  antigravity: ['Antigravity IDE', 'Antigravity'],
  cursor: ['Cursor'],
  code: ['Visual Studio Code'],
};

function spawnDetached(cmd: string, args: string[]): Promise<boolean> {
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
}

export class LauncherService {
  public async launchTask(
    task: Task,
    settings: ExtensionSettings,
    options: { withCli: boolean }
  ): Promise<{ launchedEditor: string; launchedCli: boolean; promptCopied: boolean; warning?: string }> {
    const targetPath = fs.existsSync(task.workspaceFile) ? task.workspaceFile : task.workspacePath;
    if (!fs.existsSync(targetPath)) {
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

    let launchedEditor = '';
    let warning: string | undefined;

    if (settings.editor === 'custom' && settings.customEditorPath.trim()) {
      const ok = await spawnDetached(settings.customEditorPath.trim(), [targetPath]);
      if (ok) {
        launchedEditor = settings.customEditorPath.trim();
      } else {
        warning = `Custom editor path failed (${settings.customEditorPath}). Falling back to vscode.openFolder.`;
      }
    } else {
      const editorKey: 'antigravity' | 'cursor' | 'code' =
        settings.editor === 'code' ? 'code' : settings.editor === 'cursor' ? 'cursor' : 'antigravity';
      const candidates = MAC_APP_BINARIES[editorKey];
      for (const bin of candidates) {
        if (bin.startsWith('/') && !fs.existsSync(bin)) continue;
        const ok = await spawnDetached(bin, [targetPath]);
        if (ok) {
          launchedEditor = editorKey;
          break;
        }
      }

      if (!launchedEditor && process.platform === 'darwin') {
        for (const appName of MAC_APP_NAMES[editorKey]) {
          const ok = await spawnDetached('open', ['-a', appName, targetPath]);
          if (ok) {
            launchedEditor = appName;
            break;
          }
        }
      }
    }

    if (!launchedEditor) {
      try {
        await vscode.commands.executeCommand('vscode.openFolder', vscode.Uri.file(targetPath), { forceNewWindow: true });
        launchedEditor = 'current editor';
      } catch (err) {
        warning = `Could not launch editor automatically: ${err instanceof Error ? err.message : String(err)}`;
      }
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

    return { launchedEditor, launchedCli, promptCopied, warning };
  }
}
