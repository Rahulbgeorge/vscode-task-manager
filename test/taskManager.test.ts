import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import * as fs from 'node:fs';
import * as os from 'node:os';
import * as path from 'node:path';
import { describe, it } from 'node:test';
import { ContextIndexer } from '../src/services/ContextIndexer';
import { GitWorktreeService } from '../src/services/GitWorktreeService';
import { PullRequestService } from '../src/services/PullRequestService';
import { RepoDiscoveryService } from '../src/services/RepoDiscoveryService';
import { StatusWatcher } from '../src/services/StatusWatcher';
import { WorkspaceProvisioner } from '../src/services/WorkspaceProvisioner';
import { TaskStore } from '../src/store/TaskStore';
import {
  buildAgentPromptMarkdown,
  buildCodeWorkspaceJson,
  buildPlanMarkdown,
  buildProgressMarkdown,
  buildTaskMarkdown,
} from '../src/templates/workdocTemplates';
import type { Task } from '../src/types';
import {
  DESCRIPTION_PREVIEW_WORDS,
  PIPELINE_STAGES,
  STAGE_LABELS,
  countWords,
  formatTaskTimestamp,
  fuzzyScore,
  getTaskAssociationDisplay,
  isValidTaskCode,
  normalizeTaskCode,
  reconcileStatusFile,
  suggestTaskCode,
  truncateWords,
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
    assert.equal(STAGE_LABELS.under_completion, 'Completed Coding');
    assert.deepEqual(PIPELINE_STAGES, [
      'created',
      'in_progress',
      'under_completion',
      'pr_created',
      'completed',
      'in_production',
    ]);

    const r1 = reconcileStatusFile({ stage: 'in_progress', is_pr_created: true, prUrls: ['https://example.com/pr/1'] }, 'SEC01');
    assert.equal(r1.status.stage, 'pr_created');
    assert.equal(r1.status.is_pr_created, true);
    assert.equal(r1.status.is_completed, false);
    assert.equal(r1.checked, false);

    // User can mark task completed after PR is created without reverting to pr_created
    const r1Done = reconcileStatusFile(
      { stage: 'completed', is_completed: true, is_pr_created: true, prUrls: ['https://example.com/pr/1'] },
      'SEC01'
    );
    assert.equal(r1Done.status.stage, 'completed');
    assert.equal(r1Done.status.is_completed, true);
    assert.equal(r1Done.status.is_pr_created, true);
    assert.equal(r1Done.checked, true);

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

  it('counts and truncates description words at the 100-word threshold', () => {
    assert.equal(DESCRIPTION_PREVIEW_WORDS, 100);
    assert.equal(countWords(''), 0);
    assert.equal(countWords('  one   two\nthree  '), 3);

    const exactly100 = Array.from({ length: 100 }, (_, i) => `word${i + 1}`).join(' ');
    const r100 = truncateWords(exactly100, 100);
    assert.equal(r100.isTruncated, false);
    assert.equal(r100.wordCount, 100);
    assert.equal(r100.text, exactly100);

    const over100 = Array.from({ length: 125 }, (_, i) => `word${i + 1}`).join(' ');
    const r125 = truncateWords(over100, 100);
    assert.equal(r125.isTruncated, true);
    assert.equal(r125.wordCount, 125);
    assert.ok(r125.text.endsWith('…'));
    assert.equal(countWords(r125.text.slice(0, -1)), 100);
  });

  it('prioritizes workspace name over repository names for association display', () => {
    assert.deepEqual(
      getTaskAssociationDisplay({ workspaceName: 'Core Platform', repoNames: ['api', 'web'] }),
      { kind: 'workspace', label: 'Core Platform' }
    );
    assert.deepEqual(
      getTaskAssociationDisplay({ workspaceName: '   ', repoNames: ['api', 'web'] }),
      { kind: 'repos', label: 'api, web' }
    );
    assert.deepEqual(
      getTaskAssociationDisplay({ repoNames: ['only-repo'] }),
      { kind: 'repos', label: 'only-repo' }
    );
    assert.deepEqual(
      getTaskAssociationDisplay({ repoNames: [] }),
      { kind: 'none', label: 'No repo' }
    );
  });

  it('formats valid task timestamps and handles empty/invalid values', () => {
    assert.equal(formatTaskTimestamp(undefined), '');
    assert.equal(formatTaskTimestamp('not-a-date'), '');
    const formatted = formatTaskTimestamp('2026-12-31T03:30:00.000Z');
    assert.ok(formatted.length > 0);
  });

  it('renders standalone task templates cleanly when no repos are attached', () => {
    const standaloneTask: Task = {
      id: 't-empty',
      code: 'EMP01',
      title: 'Manual checklist task',
      description: 'Standalone task with no connected repository.',
      priority: 'P2',
      checked: false,
      stage: 'created',
      repos: [],
      workspacePath: '/tmp/EMP01',
      workspaceFile: '/tmp/EMP01/EMP01.code-workspace',
      branchName: 'task/EMP01',
      attachments: [],
      prUrls: [],
      progressPercent: 0,
      statusSummary: '',
      blockers: [],
      archived: false,
      createdAt: '2026-12-31T03:30:00.000Z',
      updatedAt: '2026-12-31T03:30:00.000Z',
    };
    assert.match(buildTaskMarkdown(standaloneTask), /None attached \(standalone task\)/);
    assert.match(buildPlanMarkdown(standaloneTask), /None attached \(standalone task\)/);
    assert.match(buildProgressMarkdown(standaloneTask), /None attached \(standalone task\)/);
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

describe('PullRequestService', () => {
  it('pulls fresh base branch, pushes, and raises PR on clean worktree', async () => {
    const tmpRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'ai-tm-pr-'));
    try {
      const bareRemote = path.join(tmpRoot, 'remote.git');
      const repoPath = path.join(tmpRoot, 'app-repo');
      const workspacesRoot = path.join(tmpRoot, 'workspaces');

      execFileSync('git', ['init', '--bare', '-b', 'development', bareRemote], { stdio: 'ignore' });
      initTempRepo(repoPath, 'development');
      execFileSync('git', ['remote', 'add', 'origin', bareRemote], { cwd: repoPath, stdio: 'ignore' });
      execFileSync('git', ['push', '-u', 'origin', 'development'], { cwd: repoPath, stdio: 'ignore' });

      const git = new GitWorktreeService();
      const provisioner = new WorkspaceProvisioner(git);
      const paths = provisioner.computeWorkspacePaths(workspacesRoot, 'PR001', 'Clean PR flow');
      const task: Task = {
        id: 't-pr-1',
        code: 'PR001',
        title: 'Clean PR flow',
        description: 'Test PR flow',
        priority: 'P2',
        checked: false,
        stage: 'under_completion',
        repos: [
          {
            repoId: 'r-pr',
            name: 'app-repo',
            localPath: repoPath,
            baseBranch: 'development',
            remoteName: 'origin',
          },
        ],
        workspacePath: paths.workspacePath,
        workspaceFile: paths.workspaceFile,
        branchName: 'task/PR001',
        attachments: [],
        prUrls: [],
        progressPercent: 75,
        statusSummary: 'Coding complete',
        blockers: [],
        archived: false,
        createdAt: new Date().toISOString(),
        updatedAt: new Date().toISOString(),
      };

      await provisioner.provision(task, false);
      const wtDir = path.join(task.workspacePath, 'PR001_app-repo');

      // Advance task branch
      fs.writeFileSync(path.join(wtDir, 'src', 'feature.ts'), 'export const feature = true;\n');
      execFileSync('git', ['add', '.'], { cwd: wtDir, stdio: 'ignore' });
      execFileSync('git', ['commit', '-m', 'feat: add feature'], { cwd: wtDir, stdio: 'ignore' });

      const prService = new PullRequestService(git, async ({ baseBranch, headBranch }) => {
        assert.equal(baseBranch, 'development');
        assert.equal(headBranch, 'task/PR001');
        return 'https://github.com/example/app-repo/pull/42';
      });

      const res = await prService.raisePullRequests(task);
      assert.equal(res.ok, true);
      assert.deepEqual(res.prUrls, ['https://github.com/example/app-repo/pull/42']);
      assert.deepEqual(res.pushedRepos, ['app-repo']);
      assert.equal(res.conflicts.length, 0);

      await provisioner.cleanupWorkspace(task);
    } finally {
      fs.rmSync(tmpRoot, { recursive: true, force: true });
    }
  });

  it('auto-commits dirty working trees and detects merge conflicts before raising a PR', async () => {
    const tmpRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'ai-tm-pr-conflict-'));
    try {
      const bareRemote = path.join(tmpRoot, 'remote.git');
      const repoPath = path.join(tmpRoot, 'app-repo');
      const workspacesRoot = path.join(tmpRoot, 'workspaces');

      execFileSync('git', ['init', '--bare', '-b', 'development', bareRemote], { stdio: 'ignore' });
      initTempRepo(repoPath, 'development');
      execFileSync('git', ['remote', 'add', 'origin', bareRemote], { cwd: repoPath, stdio: 'ignore' });
      execFileSync('git', ['push', '-u', 'origin', 'development'], { cwd: repoPath, stdio: 'ignore' });

      const git = new GitWorktreeService();
      const provisioner = new WorkspaceProvisioner(git);
      const paths = provisioner.computeWorkspacePaths(workspacesRoot, 'CNF01', 'Conflict flow');
      const task: Task = {
        id: 't-pr-2',
        code: 'CNF01',
        title: 'Conflict flow',
        description: 'Test conflicts',
        priority: 'P1',
        checked: false,
        stage: 'under_completion',
        repos: [
          {
            repoId: 'r-cnf',
            name: 'app-repo',
            localPath: repoPath,
            baseBranch: 'development',
            remoteName: 'origin',
          },
        ],
        workspacePath: paths.workspacePath,
        workspaceFile: paths.workspaceFile,
        branchName: 'task/CNF01',
        attachments: [],
        prUrls: [],
        progressPercent: 75,
        statusSummary: 'Coding complete',
        blockers: [],
        archived: false,
        createdAt: new Date().toISOString(),
        updatedAt: new Date().toISOString(),
      };

      await provisioner.provision(task, false);
      const wtDir = path.join(task.workspacePath, 'CNF01_app-repo');

      const prService = new PullRequestService(git, async () => 'https://github.com/example/app-repo/pull/99');

      // 1. Upstream makes a conflicting edit on development
      fs.writeFileSync(path.join(repoPath, 'src', 'index.ts'), 'export const hello = "upstream";\n');
      execFileSync('git', ['add', '.'], { cwd: repoPath, stdio: 'ignore' });
      execFileSync('git', ['commit', '-m', 'upstream edit'], { cwd: repoPath, stdio: 'ignore' });
      execFileSync('git', ['push', 'origin', 'development'], { cwd: repoPath, stdio: 'ignore' });

      // 2. Leave uncommitted conflicting changes in worktree — raisePullRequests should auto-commit them first
      fs.writeFileSync(path.join(wtDir, 'src', 'index.ts'), 'export const hello = "dirty";\n');
      const conflictRes = await prService.raisePullRequests(task);
      assert.equal(conflictRes.ok, false);
      assert.deepEqual(conflictRes.committedRepos, ['app-repo']);
      assert.equal(conflictRes.conflicts.length, 1);
      assert.deepEqual(conflictRes.conflicts[0].files, ['src/index.ts']);
      assert.ok(fs.existsSync(path.join(task.workspacePath, 'workdoc', 'inbox', 'notes.md')));
      assert.match(conflictRes.agentPrompt || '', /src\/index\.ts/);

      await provisioner.cleanupWorkspace(task);
    } finally {
      fs.rmSync(tmpRoot, { recursive: true, force: true });
    }
  });
});
