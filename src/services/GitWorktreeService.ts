import { execFile } from 'child_process';
import * as fs from 'fs';
import * as path from 'path';
import { promisify } from 'util';
import type { TaskRepoRef } from '../types';

const execFileAsync = promisify(execFile);

export interface WorktreeCreateResult {
  repo: TaskRepoRef;
  worktreePath: string;
  startRef: string;
  warnings: string[];
}

export class GitWorktreeService {
  private async runGit(cwd: string, args: string[], timeoutMs = 30_000): Promise<string> {
    const { stdout } = await execFileAsync('git', args, {
      cwd,
      timeout: timeoutMs,
      maxBuffer: 4 * 1024 * 1024,
    });
    return stdout.trim();
  }

  public async refExists(cwd: string, ref: string): Promise<boolean> {
    try {
      await this.runGit(cwd, ['rev-parse', '--verify', ref], 5_000);
      return true;
    } catch {
      return false;
    }
  }

  public async hasUncommittedChanges(cwd: string): Promise<boolean> {
    const out = await this.runGit(cwd, ['status', '--porcelain'], 10_000);
    return out.length > 0;
  }

  public async fetchBranch(cwd: string, remoteName: string, branch: string): Promise<void> {
    await this.runGit(cwd, ['fetch', remoteName, branch], 30_000);
  }

  public async getConflictedFiles(cwd: string): Promise<string[]> {
    try {
      const out = await this.runGit(cwd, ['diff', '--name-only', '--diff-filter=U'], 10_000);
      return out
        .split('\n')
        .map((line) => line.trim())
        .filter(Boolean);
    } catch {
      return [];
    }
  }

  public async mergeBranch(
    cwd: string,
    targetRef: string
  ): Promise<{ ok: boolean; conflicts: string[]; output: string }> {
    try {
      const output = await this.runGit(cwd, ['merge', '--no-edit', targetRef], 30_000);
      return { ok: true, conflicts: [], output };
    } catch (err) {
      const conflicts = await this.getConflictedFiles(cwd);
      const message = err instanceof Error ? err.message : String(err);
      return { ok: false, conflicts, output: message };
    }
  }

  public async pushBranch(cwd: string, remoteName: string, branchName: string): Promise<void> {
    await this.runGit(cwd, ['push', '-u', remoteName, branchName], 60_000);
  }

  public async commitAllChanges(cwd: string, message: string): Promise<boolean> {
    const dirty = await this.hasUncommittedChanges(cwd);
    if (!dirty) return false;
    await this.runGit(cwd, ['add', '-A'], 15_000);
    await this.runGit(cwd, await this.getCommitArgs(cwd, message), 20_000);
    return true;
  }

  public async ensureGitRepo(repoPath: string): Promise<void> {
    if (!fs.existsSync(repoPath)) {
      throw new Error(`Repository path does not exist: ${repoPath}`);
    }
    try {
      await this.runGit(repoPath, ['rev-parse', '--is-inside-work-tree'], 5_000);
    } catch {
      throw new Error(`Not a valid git repository: ${repoPath}`);
    }
  }

  private async hasCommit(cwd: string): Promise<boolean> {
    return this.refExists(cwd, 'HEAD');
  }

  private async getCommitArgs(cwd: string, message: string): Promise<string[]> {
    let hasName = false;
    let hasEmail = false;
    try {
      hasName = Boolean(await this.runGit(cwd, ['config', 'user.name'], 5_000));
    } catch {
      hasName = false;
    }
    try {
      hasEmail = Boolean(await this.runGit(cwd, ['config', 'user.email'], 5_000));
    } catch {
      hasEmail = false;
    }

    const args: string[] = [];
    if (!hasName) args.push('-c', 'user.name=AI Task Manager');
    if (!hasEmail) args.push('-c', 'user.email=ai-task-manager@local');
    args.push('commit', '-m', message);
    return args;
  }

  public async initNewRepo(repoPath: string, baseBranch: string, description?: string): Promise<void> {
    const branch = baseBranch.trim() || 'development';
    if (fs.existsSync(repoPath)) {
      const entries = fs.readdirSync(repoPath);
      if (entries.length > 0) {
        throw new Error(
          `Folder already exists and is not empty: ${repoPath}. Use "Init Existing Folder" instead.`
        );
      }
    } else {
      fs.mkdirSync(repoPath, { recursive: true });
    }

    const repoName = path.basename(repoPath);
    fs.writeFileSync(
      path.join(repoPath, 'README.md'),
      `# ${repoName}\n\n${description?.trim() || 'Initialized by AI Task Manager.'}\n`,
      'utf8'
    );
    fs.writeFileSync(
      path.join(repoPath, '.gitignore'),
      `.DS_Store\nnode_modules/\ndist/\n.env\n`,
      'utf8'
    );

    await this.runGit(repoPath, ['init', '-b', branch], 10_000);
    await this.runGit(repoPath, ['add', '.'], 10_000);
    await this.runGit(repoPath, await this.getCommitArgs(repoPath, 'chore: initial commit'), 15_000);
  }

  public async initExistingFolderRepo(repoPath: string, baseBranch: string): Promise<{ resolvedBranch: string; initialized: boolean }> {
    if (!fs.existsSync(repoPath) || !fs.statSync(repoPath).isDirectory()) {
      throw new Error(`Existing folder does not exist: ${repoPath}`);
    }

    const branch = baseBranch.trim() || 'development';
    let initialized = false;
    const isRepo = fs.existsSync(path.join(repoPath, '.git'));
    if (!isRepo) {
      await this.runGit(repoPath, ['init', '-b', branch], 10_000);
      initialized = true;
    }

    const alreadyHasCommit = await this.hasCommit(repoPath);
    if (!alreadyHasCommit) {
      const entries = fs.readdirSync(repoPath).filter((e) => e !== '.git');
      if (entries.length === 0) {
        fs.writeFileSync(path.join(repoPath, 'README.md'), `# ${path.basename(repoPath)}\n`, 'utf8');
      }
      await this.runGit(repoPath, ['add', '-A'], 15_000);
      await this.runGit(repoPath, await this.getCommitArgs(repoPath, 'chore: initial commit'), 15_000);
      initialized = true;
    }

    let resolvedBranch = branch;
    try {
      const headBranch = await this.runGit(repoPath, ['rev-parse', '--abbrev-ref', 'HEAD'], 5_000);
      if (headBranch && headBranch !== 'HEAD') {
        resolvedBranch = headBranch;
      }
    } catch {
      // keep requested branch
    }

    return { resolvedBranch, initialized };
  }

  public async addWorktree(params: {
    repo: TaskRepoRef;
    worktreePath: string;
    branchName: string;
    fetchBeforeWorktree: boolean;
  }): Promise<WorktreeCreateResult> {
    const { repo, worktreePath, branchName, fetchBeforeWorktree } = params;
    const warnings: string[] = [];

    await this.ensureGitRepo(repo.localPath);

    if (fs.existsSync(worktreePath)) {
      throw new Error(`Target worktree folder already exists: ${worktreePath}`);
    }

    if (fetchBeforeWorktree && repo.remoteName && repo.baseBranch) {
      try {
        await this.runGit(repo.localPath, ['fetch', repo.remoteName, repo.baseBranch], 20_000);
      } catch (err) {
        warnings.push(
          `Skipped git fetch for ${repo.name} (${repo.remoteName}/${repo.baseBranch}): ${
            err instanceof Error ? err.message.split('\n')[0] : 'network/remote unavailable'
          }`
        );
      }
    }

    // Choose best available start ref
    let startRef = 'HEAD';
    const remoteRef = repo.remoteName && repo.baseBranch ? `${repo.remoteName}/${repo.baseBranch}` : '';
    if (remoteRef && (await this.refExists(repo.localPath, remoteRef))) {
      startRef = remoteRef;
    } else if (repo.baseBranch && (await this.refExists(repo.localPath, `refs/heads/${repo.baseBranch}`))) {
      startRef = repo.baseBranch;
    } else {
      warnings.push(`Base branch "${repo.baseBranch}" not found in ${repo.name}; branched from HEAD.`);
    }

    const branchExists = await this.refExists(repo.localPath, `refs/heads/${branchName}`);
    if (branchExists) {
      warnings.push(`Branch "${branchName}" already existed in ${repo.name}; reused existing branch.`);
      await this.runGit(repo.localPath, ['worktree', 'add', worktreePath, branchName], 30_000);
    } else {
      await this.runGit(repo.localPath, ['worktree', 'add', '-b', branchName, worktreePath, startRef], 30_000);
    }

    return {
      repo,
      worktreePath,
      startRef,
      warnings,
    };
  }

  public async removeWorktree(repoLocalPath: string, worktreePath: string): Promise<void> {
    if (!fs.existsSync(repoLocalPath)) return;
    try {
      await this.runGit(repoLocalPath, ['worktree', 'remove', '--force', worktreePath], 20_000);
    } catch {
      // Fallback: remove directory if still present and prune
      if (fs.existsSync(worktreePath)) {
        fs.rmSync(worktreePath, { recursive: true, force: true });
      }
    }
    try {
      await this.runGit(repoLocalPath, ['worktree', 'prune'], 10_000);
    } catch {
      // ignore prune errors
    }
  }
}
