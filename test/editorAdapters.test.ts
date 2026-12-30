import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import {
  AntigravityAdapter,
  BaseEditorAdapter,
  CursorAdapter,
  CustomEditorAdapter,
  EditorRegistry,
  VsCodeAdapter,
  createDefaultEditorRegistry,
  type EditorLaunchContext,
} from '../src/services/editors';
import type { ExtensionSettings, Task } from '../src/types';

function makeSettings(overrides: Partial<ExtensionSettings> = {}): ExtensionSettings {
  return {
    repoRoots: [],
    repoScanDepth: 3,
    defaultBaseBranch: 'development',
    editor: 'auto',
    customEditorPath: '',
    workspacesRoot: '~/ai-task-workspaces',
    dataDir: '~/.ai-task-manager',
    launchCommand: 'claude',
    autoLaunchOnCreate: true,
    fetchBeforeWorktree: true,
    notifyOnStageChange: true,
    firebase: {
      enabled: false,
      serviceAccountPath: '',
      pwaUrl: '',
      ownerEmail: '',
      notifyOnStages: [],
      waitIndefinitely: true,
    },
    ...overrides,
  };
}

function makeTask(): Task {
  return {
    id: 't-1',
    code: 'EDI01',
    title: 'Editor autodetection',
    description: 'Detect active editor using adapter pattern',
    priority: 'P2',
    checked: false,
    stage: 'in_progress',
    repos: [],
    workspacePath: '/tmp/EDI01_ws',
    workspaceFile: '/tmp/EDI01_ws/EDI01.code-workspace',
    branchName: 'task/EDI01',
    attachments: [],
    prUrls: [],
    progressPercent: 50,
    statusSummary: '',
    blockers: [],
    archived: false,
    createdAt: '2026-12-30T00:00:00.000Z',
    updatedAt: '2026-12-30T00:00:00.000Z',
  };
}

function makeCtx(overrides: Partial<EditorLaunchContext> = {}): EditorLaunchContext {
  return {
    settings: makeSettings(),
    platform: 'darwin',
    spawnDetached: async () => true,
    fileExists: () => true,
    ...overrides,
  };
}

describe('EditorRegistry & Adapters', () => {
  it('auto-detects Antigravity IDE, Cursor, and VS Code in priority order', () => {
    const registry = createDefaultEditorRegistry();

    assert.equal(registry.detectCurrentEditor('Antigravity IDE', 'antigravity')?.id, 'antigravity');
    assert.equal(registry.detectCurrentEditor('Visual Studio Code - Antigravity', 'vscode')?.id, 'antigravity');
    assert.equal(registry.detectCurrentEditor('Cursor', 'cursor')?.id, 'cursor');
    assert.equal(registry.detectCurrentEditor('Visual Studio Code', 'vscode')?.id, 'code');
    assert.equal(registry.detectCurrentEditor('Visual Studio Code - Insiders', 'vscode-insiders')?.id, 'code');
    assert.equal(registry.detectCurrentEditor('Unknown Editor', 'unknown'), undefined);
  });

  it('resolves auto vs explicit editor overrides cleanly', () => {
    const registry = createDefaultEditorRegistry();

    // Auto mode uses detected host
    const autoCursor = registry.resolveTargetAdapter('auto', 'Cursor', 'cursor');
    assert.equal(autoCursor.adapter.id, 'cursor');
    assert.equal(autoCursor.source, 'auto');
    assert.equal(autoCursor.detected?.id, 'cursor');

    // Explicit override (e.g., launching Antigravity while working in Cursor)
    const overrideAgy = registry.resolveTargetAdapter('antigravity', 'Cursor', 'cursor');
    assert.equal(overrideAgy.adapter.id, 'antigravity');
    assert.equal(overrideAgy.source, 'setting');
    assert.equal(overrideAgy.detected?.id, 'cursor');

    // Unknown host in auto mode falls back cleanly
    const fallback = registry.resolveTargetAdapter('auto', 'SomeOtherIDE', 'other');
    assert.equal(fallback.adapter.id, 'antigravity');
    assert.equal(fallback.source, 'fallback');
    assert.equal(fallback.detected, undefined);
  });

  it('allows extending supported editors by registering a new EditorAdapter', async () => {
    class WindsurfAdapter extends BaseEditorAdapter {
      public readonly id = 'windsurf';
      public readonly label = 'Windsurf';
      public readonly cliBinaries = ['windsurf'];
      public readonly macAppNames = ['Windsurf'];
      public override readonly supportsNativeChat = true;
      public matchesHost(appName: string, uriScheme = ''): boolean {
        return `${appName} ${uriScheme}`.toLowerCase().includes('windsurf');
      }
    }

    const registry = new EditorRegistry([new AntigravityAdapter(), new CursorAdapter(), new VsCodeAdapter()]);
    registry.register(new WindsurfAdapter(), 'prepend');

    const resolved = registry.resolveTargetAdapter('auto', 'Windsurf', 'windsurf');
    assert.equal(resolved.adapter.id, 'windsurf');
    assert.equal(resolved.adapter.label, 'Windsurf');
    assert.equal(resolved.source, 'auto');

    const spawned: Array<{ cmd: string; args: string[] }> = [];
    const openRes = await resolved.adapter.openWorkspace(
      '/tmp/EDI01_ws/EDI01.code-workspace',
      makeCtx({
        spawnDetached: async (cmd, args) => {
          spawned.push({ cmd, args });
          return true;
        },
      })
    );
    assert.equal(openRes.ok, true);
    assert.equal(openRes.launchedAs, 'Windsurf');
    assert.deepEqual(spawned[0], { cmd: 'windsurf', args: ['/tmp/EDI01_ws/EDI01.code-workspace'] });
  });

  it('falls back from CLI binaries to macOS `open -a` in BaseEditorAdapter', async () => {
    const adapter = new CursorAdapter();
    const attempts: Array<{ cmd: string; args: string[] }> = [];

    const res = await adapter.openWorkspace(
      '/tmp/ws.code-workspace',
      makeCtx({
        platform: 'darwin',
        fileExists: () => false,
        spawnDetached: async (cmd, args) => {
          attempts.push({ cmd, args });
          return cmd === 'open';
        },
      })
    );

    assert.equal(res.ok, true);
    assert.equal(res.launchedAs, 'Cursor');
    assert.deepEqual(attempts, [
      { cmd: 'cursor', args: ['/tmp/ws.code-workspace'] },
      { cmd: 'open', args: ['-a', 'Cursor', '/tmp/ws.code-workspace'] },
    ]);
  });

  it('handles CustomEditorAdapter empty path and spawn failure gracefully', async () => {
    const adapter = new CustomEditorAdapter();

    const emptyRes = await adapter.openWorkspace('/tmp/ws', makeCtx({ settings: makeSettings({ customEditorPath: '' }) }));
    assert.equal(emptyRes.ok, false);
    assert.match(emptyRes.warning || '', /empty/i);

    const failRes = await adapter.openWorkspace(
      '/tmp/ws',
      makeCtx({
        settings: makeSettings({ customEditorPath: '/usr/local/bin/my-ide' }),
        spawnDetached: async () => false,
      })
    );
    assert.equal(failRes.ok, false);
    assert.match(failRes.warning || '', /my-ide/);

    const okRes = await adapter.openWorkspace(
      '/tmp/ws',
      makeCtx({
        settings: makeSettings({ customEditorPath: '/usr/local/bin/my-ide' }),
        spawnDetached: async () => true,
      })
    );
    assert.equal(okRes.ok, true);
    assert.equal(okRes.launchedAs, '/usr/local/bin/my-ide');
  });

  it('provides native chat hooks with graceful hints for Antigravity and Cursor', async () => {
    const task = makeTask();
    const agy = new AntigravityAdapter();
    const agyChat = await agy.openChat({
      task,
      starterPrompt: 'Start task',
      targetPath: task.workspaceFile,
      isCurrentHost: true,
    });
    assert.equal(agyChat.launched, false);
    assert.match(agyChat.hint || '', /Antigravity IDE chat/);

    const cursor = new CursorAdapter();
    const calls: string[] = [];
    const cursorChatOk = await cursor.openChat({
      task,
      starterPrompt: 'Start task',
      targetPath: task.workspaceFile,
      isCurrentHost: true,
      executeCommand: async (cmd) => {
        calls.push(cmd);
      },
    });
    assert.equal(cursorChatOk.launched, true);
    assert.deepEqual(calls, ['composer.startComposerPrompt']);

    const cursorChatFallback = await cursor.openChat({
      task,
      starterPrompt: 'Start task',
      targetPath: task.workspaceFile,
      isCurrentHost: false,
    });
    assert.equal(cursorChatFallback.launched, false);
    assert.match(cursorChatFallback.hint || '', /Cursor chat/);
  });
});
