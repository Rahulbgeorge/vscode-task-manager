import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import * as fs from 'node:fs';
import * as os from 'node:os';
import * as path from 'node:path';
import { describe, it } from 'node:test';
import { ContextIndexer } from '../src/services/ContextIndexer';
import { GitWorktreeService } from '../src/services/GitWorktreeService';
import { RepoDiscoveryService } from '../src/services/RepoDiscoveryService';
import { StatusWatcher } from '../src/services/StatusWatcher';
import { WorkspaceProvisioner } from '../src/services/WorkspaceProvisioner';
import { TaskStore } from '../src/store/TaskStore';
import {
  buildAgentPromptMarkdown,
  buildCodeWorkspaceJson,
  buildTaskMarkdown,
} from '../src/templates/workdocTemplates';
import type { Task } from '../src/types';
import {
  fuzzyScore,
  isValidTaskCode,
  normalizeTaskCode,
  reconcileStatusFile,
  suggestTaskCode,
} from '../src/utils/taskUtils';

function initTempRepo(repoDir: string, branch = 'development'): void {
  fs.mkdirSync(repoDir, { recursive: true });
  execFileSync('git', ['init', '-b', branch], { cwd: repoDir, stdio: 'ignore' });
  execFileSync('git', ['config', 'user.email', 'test@example.com'], { cwd: repoDir, stdio: 'ignore' });
  execFileSync('git', ['config', 'user.name', 'Test User'], { cwd: repoDir, stdio: 'ignore' });
  fs.mkdirSync(path.join(repoDir, 'src'), { recursive: true });
  fs.writeFileSync(path.join(repoDir, 'src', 'index.ts'), 'export const hello = "world";\n');
  execFileSync('git', ['add', '.'], { cwd: repoDir, stdio: 'ignore' });
  execFileSync('git', ['commit', '-m', 'init'], { cwd: repoDir, stdio: 'ignore' });
}

describe('taskUtils', () => {
  it('validates and normalizes 5-character alphanumeric task codes', () => {
    assert.equal(normalizeTaskCode('sec-01!!'), 'SEC01');
    assert.equal(isValidTaskCode('SEC01'), true);
    assert.equal(isValidTaskCode('SEC1'), false);
    assert.equal(isValidTaskCode('SEC011'), false);
    assert.equal(isValidTaskCode('SEC_1'), false);
  });

  it('suggests unique 5-char task codes avoiding collisions', () => {
    const first = suggestTaskCode('Security improvement pipeline', []);
    assert.equal(first, 'SEC01');
    const second = suggestTaskCode('Security improvement pipeline', ['SEC01']);
    assert.equal(second, 'SEC02');
  });

  it('reconciles status.json boolean flags with canonical stage', () => {
    const r1 = reconcileStatusFile({ stage: 'in_progress', is_pr_created: true, prUrls: ['https://example.com/pr/1'] }, 'SEC01');
    assert.equal(r1.status.stage, 'pr_created');
    assert.equal(r1.status.is_completed, true);
    assert.equal(r1.checked, true);

    const r2 = reconcileStatusFile({ stage: 'in_progress', under_completion: true, progressPercent: 85 }, 'SEC01');
    assert.equal(r2.status.stage, 'under_completion');
    assert.equal(r2.status.under_completion, true);
    assert.equal(r2.checked, false);

    const r3 = reconcileStatusFile({ in_production: true }, 'SEC01');
    assert.equal(r3.status.stage, 'in_production');
    assert.equal(r3.status.in_production, true);
    assert.equal(r3.checked, true);
  });

  it('scores fuzzy repo matches cleanly', () => {
    assert.ok(fuzzyScore('auth', 'auth-service') > fuzzyScore('auth', 'gateway-authorization'));
    assert.equal(fuzzyScore('zzz', 'auth-service'), 0);
  });
});

describe('RepoDiscoveryService & ContextIndexer', () => {
  it('discovers git repos across folder spaces and skips workspacesRoot & node_modules', async () => {
    const tmpRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'ai-tm-disc-'));
    try {
      const spaceA = path.join(tmpRoot, 'space-a');
      const workspaces = path.join(tmpRoot, 'workspaces');
      initTempRepo(path.join(spaceA, 'services', 'auth-service'), 'development');
      initTempRepo(path.join(spaceA, 'web-app'), 'main');
      initTempRepo(path.join(workspaces, 'SEC01_auth-service'), 'task/SEC01');
      fs.mkdirSync(path.join(spaceA, 'node_modules', 'fake-pkg', '.git'), { recursive: true });

      const disc = new RepoDiscoveryService();
      const { repos } = await disc.scan({
        repoRoots: [spaceA, workspaces],
        maxDepth: 3,
        defaultBaseBranch: 'development',
        workspacesRoot: workspaces,
      });

      const names = repos.map((r) => r.name);
      assert.deepEqual(names, ['auth-service', 'web-app']);
      assert.equal(repos.find((r) => r.name === 'auth-service')?.baseBranch, 'development');
      assert.equal(repos.find((r) => r.name === 'web-app')?.baseBranch, 'main');

      const indexer = new ContextIndexer();
      const repoMatches = await indexer.search({ query: '@auth', repos, projects: [], branchOverrides: {} });
      assert.equal(repoMatches[0]?.kind, 'repo');
      assert.equal(repoMatches[0]?.label, 'auth-service');

      const fileMatches = await indexer.search({ query: '@auth-service/src/', repos, projects: [], branchOverrides: {} });
      assert.ok(fileMatches.some((m) => m.label === 'auth-service/src/index.ts'));
    } finally {
      fs.rmSync(tmpRoot, { recursive: true, force: true });
    }
  });
});

describe('WorkspaceProvisioner & StatusWatcher', () => {
  it('provisions isolated git worktrees, workdoc files, and watches status.json updates', async () => {
    const tmpRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'ai-tm-prov-'));
    try {
      const repoPath = path.join(tmpRoot, 'auth-service');
      const workspacesRoot = path.join(tmpRoot, 'workspaces');
      initTempRepo(repoPath, 'development');

      const git = new GitWorktreeService();
      const provisioner = new WorkspaceProvisioner(git);
      const paths = provisioner.computeWorkspacePaths(workspacesRoot, 'SEC01', 'Security pipeline');

      const task: Task = {
        id: 't-1',
        code: 'SEC01',
        title: 'Security pipeline',
        description: 'Harden auth middleware',
        priority: 'P1',
        checked: false,
        stage: 'created',
        repos: [
          {
            repoId: 'r-1',
            name: 'auth-service',
            localPath: repoPath,
            baseBranch: 'development',
            remoteName: 'origin',
          },
        ],
        workspacePath: paths.workspacePath,
        workspaceFile: paths.workspaceFile,
        branchName: 'task/SEC01',
        attachments: [
          {
            id: 'file:r-1:src/index.ts',
            kind: 'file',
            label: 'auth-service/src/index.ts',
            repoId: 'r-1',
            repoName: 'auth-service',
            absolutePath: path.join(repoPath, 'src', 'index.ts'),
            relativePath: 'src/index.ts',
          },
        ],
        prUrls: [],
        progressPercent: 0,
        statusSummary: '',
        blockers: [],
        archived: false,
        createdAt: new Date().toISOString(),
        updatedAt: new Date().toISOString(),
      };

      const prov = await provisioner.provision(task, false);
      assert.ok(fs.existsSync(prov.workspaceFile));
      assert.ok(fs.existsSync(path.join(prov.workspacePath, 'SEC01_auth-service', 'src', 'index.ts')));
      assert.ok(fs.existsSync(path.join(prov.workspacePath, 'workdoc', 'AGENT_PROMPT.md')));
      assert.ok(fs.existsSync(path.join(prov.workspacePath, 'workdoc', 'status.json')));
      assert.ok(fs.existsSync(path.join(prov.workspacePath, 'AGENTS.md')));
      assert.ok(fs.existsSync(path.join(prov.workspacePath, 'CLAUDE.md')));
      assert.ok(fs.existsSync(path.join(prov.workspacePath, '.cursor', 'rules', 'task-manager.mdc')));

      const taskMd = buildTaskMarkdown(task);
      assert.match(taskMd, /\.\.\/SEC01_auth-service\/src\/index\.ts/);
      assert.match(taskMd, /ask_user/);
      assert.match(taskMd, /Firebase \(FCM \+ Firestore\)/);
      assert.match(taskMd, /plan_execution\.json/);
      assert.match(buildAgentPromptMarkdown(task), /workdoc\/status\.json/);
      const wsJson = JSON.parse(buildCodeWorkspaceJson(task));
      assert.equal(wsJson.folders.length, 2);

      // Verify StatusWatcher catches atomic update and malformed JSON error
      const seenStages: string[] = [];
      let seenError = '';
      const watcher = new StatusWatcher({
        onStatusUpdate: (_id, status) => {
          seenStages.push(status.stage);
        },
        onSyncError: (_id, err) => {
          seenError = err;
        },
      });

      watcher.syncWatches([task]);
      const statusFile = path.join(prov.workspacePath, 'workdoc', 'status.json');
      const tmpFile = `${statusFile}.tmp`;
      fs.writeFileSync(
        tmpFile,
        JSON.stringify({ stage: 'under_completion', under_completion: true, progressPercent: 80, summary: 'Reviewing' })
      );
      fs.renameSync(tmpFile, statusFile);

      await new Promise((r) => setTimeout(r, 500));
      assert.ok(seenStages.includes('under_completion'));

      fs.writeFileSync(statusFile, '{not valid json');
      await new Promise((r) => setTimeout(r, 500));
      assert.match(seenError, /Invalid status\.json/);

      watcher.dispose();
      await provisioner.cleanupWorkspace(task);
      assert.equal(fs.existsSync(prov.workspacePath), false);
    } finally {
      fs.rmSync(tmpRoot, { recursive: true, force: true });
    }
  });

  it('creates a brand-new git repo and initializes git on an existing non-git folder', async () => {
    const tmpRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'ai-tm-newrepo-'));
    try {
      const spaceDir = path.join(tmpRoot, 'space');
      const workspacesRoot = path.join(tmpRoot, 'workspaces');
      const newRepoDir = path.join(spaceDir, 'fresh-service');
      const existingFolder = path.join(spaceDir, 'legacy-notes');

      fs.mkdirSync(existingFolder, { recursive: true });
      fs.writeFileSync(path.join(existingFolder, 'notes.txt'), 'existing content\n');

      const git = new GitWorktreeService();
      const provisioner = new WorkspaceProvisioner(git);
      const paths = provisioner.computeWorkspacePaths(workspacesRoot, 'NEW01', 'Fresh project kickoff');

      const task: Task = {
        id: 't-new',
        code: 'NEW01',
        title: 'Fresh project kickoff',
        description: 'Bootstrap fresh-service and version legacy-notes',
        priority: 'P1',
        checked: false,
        stage: 'created',
        repos: [
          {
            repoId: `new:${newRepoDir}`,
            name: 'fresh-service',
            localPath: newRepoDir,
            baseBranch: 'development',
            remoteName: '',
            mode: 'new_repo',
          },
          {
            repoId: `init:${existingFolder}`,
            name: 'legacy-notes',
            localPath: existingFolder,
            baseBranch: 'development',
            remoteName: '',
            mode: 'init_existing',
          },
        ],
        workspacePath: paths.workspacePath,
        workspaceFile: paths.workspaceFile,
        branchName: 'task/NEW01',
        attachments: [],
        prUrls: [],
        progressPercent: 0,
        statusSummary: '',
        blockers: [],
        archived: false,
        createdAt: new Date().toISOString(),
        updatedAt: new Date().toISOString(),
      };

      const prov = await provisioner.provision(task, false);
      assert.ok(fs.existsSync(path.join(newRepoDir, '.git')));
      assert.ok(fs.existsSync(path.join(prov.workspacePath, 'NEW01_fresh-service', 'README.md')));
      assert.ok(fs.existsSync(path.join(existingFolder, '.git')));
      assert.ok(fs.existsSync(path.join(prov.workspacePath, 'NEW01_legacy-notes', 'notes.txt')));
      assert.equal(task.repos[0].mode, 'existing');
      assert.equal(task.repos[1].mode, 'existing');

      // Now discoverable by RepoDiscoveryService
      const disc = new RepoDiscoveryService();
      const { repos } = await disc.scan({
        repoRoots: [spaceDir],
        maxDepth: 2,
        defaultBaseBranch: 'development',
        workspacesRoot,
      });
      assert.deepEqual(repos.map((r) => r.name), ['fresh-service', 'legacy-notes']);

      await provisioner.cleanupWorkspace(task);
    } finally {
      fs.rmSync(tmpRoot, { recursive: true, force: true });
    }
  });

  it('stores draft tasks without provisioning worktrees and ignores them in StatusWatcher until executed', async () => {
    const tmpRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'ai-tm-draft-'));
    try {
      const repoPath = path.join(tmpRoot, 'shared-repo');
      const workspacesRoot = path.join(tmpRoot, 'workspaces');
      const dataDir = path.join(tmpRoot, 'data');
      initTempRepo(repoPath, 'development');

      const store = new TaskStore(dataDir);
      const git = new GitWorktreeService();
      const provisioner = new WorkspaceProvisioner(git);
      const pathsA = provisioner.computeWorkspacePaths(workspacesRoot, 'DRF01', 'First draft on shared repo');
      const pathsB = provisioner.computeWorkspacePaths(workspacesRoot, 'DRF02', 'Second draft on shared repo');

      const makeDraft = (id: string, code: string, title: string, p: { workspacePath: string; workspaceFile: string }): Task => ({
        id,
        code,
        title,
        description: 'Delayed task',
        priority: 'P2',
        checked: false,
        stage: 'created',
        repos: [
          {
            repoId: 'r-shared',
            name: 'shared-repo',
            localPath: repoPath,
            baseBranch: 'development',
            remoteName: '',
          },
        ],
        workspacePath: p.workspacePath,
        workspaceFile: p.workspaceFile,
        branchName: `task/${code}`,
        attachments: [],
        prUrls: [],
        progressPercent: 0,
        statusSummary: 'Draft saved — click Execute Task to provision workspace and start.',
        blockers: [],
        isDraft: true,
        archived: false,
        createdAt: new Date().toISOString(),
        updatedAt: new Date().toISOString(),
      });

      const draftA = makeDraft('d-1', 'DRF01', 'First draft on shared repo', pathsA);
      const draftB = makeDraft('d-2', 'DRF02', 'Second draft on shared repo', pathsB);
      store.addTask(draftA);
      store.addTask(draftB);

      assert.equal(fs.existsSync(pathsA.workspacePath), false);
      assert.equal(fs.existsSync(pathsB.workspacePath), false);
      assert.equal(store.getTaskByCode('DRF01')?.isDraft, true);
      assert.equal(store.getTaskByCode('DRF02')?.isDraft, true);

      const syncErrors: string[] = [];
      const watcher = new StatusWatcher({
        onStatusUpdate: () => {},
        onSyncError: (_id, err) => syncErrors.push(err),
      });
      watcher.syncWatches(store.getTasks());
      assert.equal(syncErrors.length, 0);

      // Execute only the first draft
      await provisioner.provision(draftA, false);
      store.updateTask(draftA.id, (t) => ({ ...t, isDraft: false }));
      assert.equal(fs.existsSync(pathsA.workspaceFile), true);
      assert.equal(fs.existsSync(pathsB.workspacePath), false);
      assert.equal(store.getTaskByCode('DRF01')?.isDraft, false);
      assert.equal(store.getTaskByCode('DRF02')?.isDraft, true);

      watcher.dispose();
      await provisioner.cleanupWorkspace(draftA);
    } finally {
      fs.rmSync(tmpRoot, { recursive: true, force: true });
    }
  });
});
