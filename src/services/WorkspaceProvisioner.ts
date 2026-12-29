import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';
import type { Task, WorkspaceStatusFile } from '../types';
import {
  buildAgentPromptMarkdown,
  buildAgentsPointerMarkdown,
  buildClaudePointerMarkdown,
  buildCodeWorkspaceJson,
  buildCursorRuleMdc,
  buildInitialStatus,
  buildPlanMarkdown,
  buildProgressMarkdown,
  buildTaskMarkdown,
} from '../templates/workdocTemplates';
import { expandTilde, slugifyTitle } from '../utils/taskUtils';
import { GitWorktreeService } from './GitWorktreeService';

export interface ProvisionResult {
  workspacePath: string;
  workspaceFile: string;
  warnings: string[];
}

export class WorkspaceProvisioner {
  constructor(private readonly gitService: GitWorktreeService) {}

  public computeWorkspacePaths(workspacesRoot: string, code: string, title: string): {
    workspacePath: string;
    workspaceFile: string;
  } {
    const resolvedRoot = path.resolve(expandTilde(workspacesRoot, os.homedir()));
    const slug = slugifyTitle(title);
    const workspacePath = path.join(resolvedRoot, `${code}_${slug}`);
    const workspaceFile = path.join(workspacePath, `${code}.code-workspace`);
    return { workspacePath, workspaceFile };
  }

  public async provision(task: Task, fetchBeforeWorktree: boolean): Promise<ProvisionResult> {
    const warnings: string[] = [];
    const createdWorktrees: Array<{ repoLocalPath: string; worktreePath: string }> = [];
    const createdNewRepoDirs: string[] = [];

    fs.mkdirSync(task.workspacePath, { recursive: true });

    try {
      for (const repo of task.repos) {
        if (repo.mode === 'new_repo') {
          await this.gitService.initNewRepo(repo.localPath, repo.baseBranch, task.description || task.title);
          createdNewRepoDirs.push(repo.localPath);
          repo.mode = 'existing';
          warnings.push(`Created fresh git repo "${repo.name}" on branch "${repo.baseBranch}".`);
        } else if (repo.mode === 'init_existing') {
          const initRes = await this.gitService.initExistingFolderRepo(repo.localPath, repo.baseBranch);
          repo.baseBranch = initRes.resolvedBranch;
          repo.mode = 'existing';
          if (initRes.initialized) {
            warnings.push(`Initialized git repo in existing folder "${repo.name}" on branch "${repo.baseBranch}".`);
          }
        }

        const dest = path.join(task.workspacePath, `${task.code}_${repo.name}`);
        const res = await this.gitService.addWorktree({
          repo,
          worktreePath: dest,
          branchName: task.branchName,
          fetchBeforeWorktree: fetchBeforeWorktree && Boolean(repo.remoteName),
        });
        createdWorktrees.push({ repoLocalPath: repo.localPath, worktreePath: dest });
        warnings.push(...res.warnings);
      }
    } catch (err) {
      // Roll back newly created worktrees and any brand-new repos created during this attempt
      for (const wt of createdWorktrees) {
        await this.gitService.removeWorktree(wt.repoLocalPath, wt.worktreePath);
      }
      for (const newDir of createdNewRepoDirs) {
        try {
          fs.rmSync(newDir, { recursive: true, force: true });
        } catch {
          // ignore cleanup error
        }
      }
      try {
        fs.rmSync(task.workspacePath, { recursive: true, force: true });
      } catch {
        // ignore cleanup error
      }
      throw err;
    }

    // Write multi-root workspace file
    fs.writeFileSync(task.workspaceFile, buildCodeWorkspaceJson(task), 'utf8');

    // Write workdoc/ templates
    const workdocDir = path.join(task.workspacePath, 'workdoc');
    fs.mkdirSync(workdocDir, { recursive: true });
    fs.writeFileSync(path.join(workdocDir, 'TASK.md'), buildTaskMarkdown(task), 'utf8');
    fs.writeFileSync(path.join(workdocDir, 'AGENT_PROMPT.md'), buildAgentPromptMarkdown(task), 'utf8');
    fs.writeFileSync(path.join(workdocDir, 'PLAN.md'), buildPlanMarkdown(task), 'utf8');
    fs.writeFileSync(path.join(workdocDir, 'PROGRESS.md'), buildProgressMarkdown(task), 'utf8');
    this.writeStatusFile(task.workspacePath, buildInitialStatus(task));

    // Write thin auto-load pointers for Antigravity (AGENTS.md), Claude Code (CLAUDE.md), and Cursor
    fs.writeFileSync(path.join(task.workspacePath, 'AGENTS.md'), buildAgentsPointerMarkdown(task), 'utf8');
    fs.writeFileSync(path.join(task.workspacePath, 'CLAUDE.md'), buildClaudePointerMarkdown(task), 'utf8');
    const cursorRulesDir = path.join(task.workspacePath, '.cursor', 'rules');
    fs.mkdirSync(cursorRulesDir, { recursive: true });
    fs.writeFileSync(path.join(cursorRulesDir, 'task-manager.mdc'), buildCursorRuleMdc(task), 'utf8');

    return {
      workspacePath: task.workspacePath,
      workspaceFile: task.workspaceFile,
      warnings,
    };
  }

  public writeStatusFile(workspacePath: string, status: WorkspaceStatusFile): void {
    const workdocDir = path.join(workspacePath, 'workdoc');
    if (!fs.existsSync(workdocDir)) return;
    const statusPath = path.join(workdocDir, 'status.json');
    const tmp = `${statusPath}.${process.pid}.${Date.now()}.tmp`;
    fs.writeFileSync(tmp, JSON.stringify(status, null, 2), 'utf8');
    fs.renameSync(tmp, statusPath);
  }

  public updateTaskMarkdown(task: Task): void {
    const workdocDir = path.join(task.workspacePath, 'workdoc');
    if (!fs.existsSync(workdocDir)) return;
    fs.writeFileSync(path.join(workdocDir, 'TASK.md'), buildTaskMarkdown(task), 'utf8');
  }

  public async cleanupWorkspace(task: Task): Promise<void> {
    for (const repo of task.repos) {
      const wtPath = path.join(task.workspacePath, `${task.code}_${repo.name}`);
      await this.gitService.removeWorktree(repo.localPath, wtPath);
    }
    if (fs.existsSync(task.workspacePath)) {
      fs.rmSync(task.workspacePath, { recursive: true, force: true });
    }
  }
}
