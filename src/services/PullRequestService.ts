import { execFile } from 'child_process';
import * as fs from 'fs';
import * as path from 'path';
import { promisify } from 'util';
import type { Task, TaskRepoRef } from '../types';
import { GitWorktreeService } from './GitWorktreeService';

const execFileAsync = promisify(execFile);

export interface RepoConflictInfo {
  repoName: string;
  baseBranch: string;
  files: string[];
}

export interface PullRequestResult {
  ok: boolean;
  prUrls: string[];
  committedRepos: string[];
  pushedRepos: string[];
  conflicts: RepoConflictInfo[];
  warnings: string[];
  error?: string;
  agentPrompt?: string;
  summary?: string;
}

export type PrCreatorFn = (params: {
  cwd: string;
  baseBranch: string;
  headBranch: string;
  title: string;
  body: string;
}) => Promise<string>;

const URL_REGEX = /https?:\/\/[^\s"'<>]+/g;

function extractPrUrl(text: string): string | undefined {
  const matches = text.match(URL_REGEX);
  if (!matches || matches.length === 0) return undefined;
  return matches.find((u) => /\/pull\/\d+|\/merge_requests\/\d+/.test(u)) ?? matches[matches.length - 1];
}

export async function defaultGhPrCreator(params: {
  cwd: string;
  baseBranch: string;
  headBranch: string;
  title: string;
  body: string;
}): Promise<string> {
  try {
    const { stdout } = await execFileAsync(
      'gh',
      [
        'pr',
        'create',
        '--base',
        params.baseBranch,
        '--head',
        params.headBranch,
        '--title',
        params.title,
        '--body',
        params.body,
      ],
      { cwd: params.cwd, timeout: 60_000, maxBuffer: 2 * 1024 * 1024 }
    );
    const url = extractPrUrl(stdout.trim());
    if (url) return url;
    throw new Error('gh pr create succeeded but did not return a PR URL.');
  } catch (err) {
    const errText = err instanceof Error ? err.message : String(err);
    // If a PR already exists for this branch, fetch and reuse its URL
    if (/already exists/i.test(errText)) {
      const { stdout } = await execFileAsync(
        'gh',
        ['pr', 'view', params.headBranch, '--json', 'url', '-q', '.url'],
        { cwd: params.cwd, timeout: 30_000 }
      );
      const existingUrl = extractPrUrl(stdout.trim()) || stdout.trim();
      if (existingUrl) return existingUrl;
    }
    throw new Error(errText.split('\n')[0] || 'Failed to create pull request with gh CLI.');
  }
}

export function buildRaisePrPrompt(task: Task, conflicts: RepoConflictInfo[] = []): string {
  const repoLines = task.repos.map(
    (r) => `- \`${task.code}_${r.name}\` (base: \`${r.baseBranch}\`, branch: \`${task.branchName}\`)`
  );
  const conflictBlock =
    conflicts.length === 0
      ? ''
      : `\nMerge conflicts detected:\n${conflicts
          .map(
            (c) =>
              `- \`${task.code}_${c.repoName}\` merging \`${c.baseBranch}\`: ${
                c.files.length > 0 ? c.files.join(', ') : 'check git status'
              }`
          )
          .join('\n')}\n`;

  return [
    `Raise pull request(s) for task ${task.code}: ${task.title}.`,
    '',
    'Repositories:',
    ...repoLines,
    conflictBlock,
    'Steps:',
    '1. Commit any uncommitted changes in each task worktree.',
    '2. Take a fresh pull from each repo base branch and merge it into the task branch.',
    '3. Check for any merge conflicts, resolve them cleanly, and re-run relevant checks/tests.',
    `4. Push \`${task.branchName}\` to remote.`,
    '5. Raise the pull request(s) against each repo base branch.',
    '6. Update `workdoc/status.json` to `stage: "pr_created"`, `is_pr_created: true`, `is_completed: false`, and add the PR URL(s) to `prUrls`.',
  ].join('\n');
}

export class PullRequestService {
  constructor(
    private readonly gitService: GitWorktreeService,
    private readonly prCreator: PrCreatorFn = defaultGhPrCreator
  ) {}

  private appendInboxNote(workspacePath: string, taskCode: string, text: string): void {
    const inboxDir = path.join(workspacePath, 'workdoc', 'inbox');
    if (!fs.existsSync(path.join(workspacePath, 'workdoc'))) return;
    fs.mkdirSync(inboxDir, { recursive: true });
    const notesPath = path.join(inboxDir, 'notes.md');
    const entry = `\n## ${new Date().toISOString()} (raise-pr — ${taskCode})\n${text.trim()}\n`;
    fs.appendFileSync(notesPath, entry, 'utf8');
  }

  public async raisePullRequests(task: Task): Promise<PullRequestResult> {
    const warnings: string[] = [];
    const prUrls: string[] = [];
    const committedRepos: string[] = [];
    const pushedRepos: string[] = [];
    const conflicts: RepoConflictInfo[] = [];

    if (!task.repos || task.repos.length === 0) {
      return {
        ok: false,
        prUrls,
        committedRepos,
        pushedRepos,
        conflicts,
        warnings,
        error: 'Task has no repositories configured.',
      };
    }

    // 1. Validate worktrees exist and auto-commit any uncommitted changes
    for (const repo of task.repos) {
      const worktreePath = path.join(task.workspacePath, `${task.code}_${repo.name}`);
      if (!fs.existsSync(worktreePath)) {
        return {
          ok: false,
          prUrls,
          committedRepos,
          pushedRepos,
          conflicts,
          warnings,
          error: `Worktree not found for ${repo.name}: ${worktreePath}`,
        };
      }
      try {
        const committed = await this.gitService.commitAllChanges(
          worktreePath,
          `${task.code}: ${task.title}`
        );
        if (committed) {
          committedRepos.push(repo.name);
        }
      } catch (err) {
        return {
          ok: false,
          prUrls,
          committedRepos,
          pushedRepos,
          conflicts,
          warnings,
          error: `Failed to commit changes in ${repo.name}: ${
            err instanceof Error ? err.message.split('\n')[0] : String(err)
          }`,
          agentPrompt: buildRaisePrPrompt(task),
        };
      }
    }

    if (committedRepos.length > 0) {
      warnings.push(`Committed pending changes in: ${committedRepos.join(', ')}.`);
    }

    // 2. Fetch fresh base branch & merge into task branch for each repo
    for (const repo of task.repos) {
      const worktreePath = path.join(task.workspacePath, `${task.code}_${repo.name}`);
      const baseBranch = repo.baseBranch || 'development';
      const remoteName = repo.remoteName || 'origin';
      const remoteRef = `${remoteName}/${baseBranch}`;

      if (remoteName) {
        try {
          await this.gitService.fetchBranch(worktreePath, remoteName, baseBranch);
        } catch (err) {
          warnings.push(
            `Skipped fetch for ${repo.name} (${remoteRef}): ${
              err instanceof Error ? err.message.split('\n')[0] : 'fetch failed'
            }`
          );
        }
      }

      let mergeTarget = '';
      if (remoteName && (await this.gitService.refExists(worktreePath, remoteRef))) {
        mergeTarget = remoteRef;
      } else if (await this.gitService.refExists(worktreePath, `refs/heads/${baseBranch}`)) {
        mergeTarget = baseBranch;
      }

      if (mergeTarget) {
        const mergeRes = await this.gitService.mergeBranch(worktreePath, mergeTarget);
        if (!mergeRes.ok) {
          conflicts.push({
            repoName: repo.name,
            baseBranch: mergeTarget,
            files: mergeRes.conflicts,
          });
        }
      } else {
        warnings.push(`Base branch "${baseBranch}" not found in ${repo.name}; skipped merge.`);
      }
    }

    if (conflicts.length > 0) {
      const prompt = buildRaisePrPrompt(task, conflicts);
      this.appendInboxNote(task.workspacePath, task.code, prompt);
      const summary = conflicts
        .map((c) => `${c.repoName} (${c.files.length > 0 ? c.files.join(', ') : 'merge conflict'})`)
        .join('; ');
      return {
        ok: false,
        prUrls,
        committedRepos,
        pushedRepos,
        conflicts,
        warnings,
        error: `Merge conflicts while pulling latest base branch: ${summary}. Prompt copied to clipboard and logged to workdoc/inbox/notes.md.`,
        agentPrompt: prompt,
      };
    }

    // 3. Push branch and raise PR for each repo
    for (const repo of task.repos) {
      const worktreePath = path.join(task.workspacePath, `${task.code}_${repo.name}`);
      const baseBranch = repo.baseBranch || 'development';
      const remoteName = repo.remoteName || 'origin';

      try {
        await this.gitService.pushBranch(worktreePath, remoteName, task.branchName);
        pushedRepos.push(repo.name);
      } catch (err) {
        const prompt = buildRaisePrPrompt(task);
        return {
          ok: false,
          prUrls,
          committedRepos,
          pushedRepos,
          conflicts,
          warnings,
          error: `Failed to push ${task.branchName} in ${repo.name}: ${
            err instanceof Error ? err.message.split('\n')[0] : String(err)
          }`,
          agentPrompt: prompt,
        };
      }

      try {
        const url = await this.prCreator({
          cwd: worktreePath,
          baseBranch,
          headBranch: task.branchName,
          title: `${task.code}: ${task.title}`,
          body: this.buildPrBody(task, repo),
        });
        prUrls.push(url);
      } catch (err) {
        const prompt = buildRaisePrPrompt(task);
        return {
          ok: false,
          prUrls,
          committedRepos,
          pushedRepos,
          conflicts,
          warnings,
          error: `Branch pushed, but failed to raise PR for ${repo.name}: ${
            err instanceof Error ? err.message.split('\n')[0] : String(err)
          }`,
          agentPrompt: prompt,
        };
      }
    }

    const dedupedUrls = Array.from(new Set([...task.prUrls, ...prUrls]));
    const repoNames = task.repos.map((r) => r.name).join(', ');
    const commitNote = committedRepos.length > 0 ? ` (committed changes in ${committedRepos.join(', ')})` : '';
    return {
      ok: true,
      prUrls: dedupedUrls,
      committedRepos,
      pushedRepos,
      conflicts: [],
      warnings,
      summary: `PR raised for ${repoNames}${commitNote} (${task.branchName} → ${task.repos.map((r) => r.baseBranch).join(', ')}).`,
    };
  }

  private buildPrBody(task: Task, repo: TaskRepoRef): string {
    const parts = [
      `## ${task.code}: ${task.title}`,
      '',
      task.description.trim() || task.title,
      '',
      `- Task code: \`${task.code}\``,
      `- Branch: \`${task.branchName}\` → \`${repo.baseBranch}\``,
    ];
    if (task.statusSummary.trim()) {
      parts.push(`- Summary: ${task.statusSummary.trim()}`);
    }
    return parts.join('\n');
  }
}
