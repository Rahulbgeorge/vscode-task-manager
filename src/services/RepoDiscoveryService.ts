import { execFile } from 'child_process';
import * as crypto from 'crypto';
import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';
import { promisify } from 'util';
import type { DiscoveredRepo, RootSpaceSummary } from '../types';
import { expandTilde } from '../utils/taskUtils';

const execFileAsync = promisify(execFile);

const SKIP_DIRS = new Set([
  'node_modules',
  '.git',
  'dist',
  'build',
  'out',
  '.next',
  '.nuxt',
  '.cache',
  'target',
  'vendor',
  '.venv',
  'venv',
  '__pycache__',
  'Pods',
  '.gradle',
  'coverage',
  '.turbo',
]);

function stableRepoId(localPath: string): string {
  return crypto.createHash('sha1').update(localPath).digest('hex').slice(0, 12);
}

function isInsideDir(candidate: string, parent: string): boolean {
  const rel = path.relative(parent, candidate);
  return rel === '' || (!rel.startsWith('..') && !path.isAbsolute(rel));
}

async function runGit(cwd: string, args: string[]): Promise<string> {
  try {
    const { stdout } = await execFileAsync('git', args, {
      cwd,
      timeout: 5000,
      maxBuffer: 1024 * 1024,
    });
    return stdout.trim();
  } catch {
    return '';
  }
}

async function detectBaseBranch(repoPath: string, preferred: string): Promise<string> {
  const localRefsRaw = await runGit(repoPath, ['for-each-ref', '--format=%(refname:short)', 'refs/heads', 'refs/remotes']);
  const refs = new Set(
    localRefsRaw
      .split('\n')
      .map((s) => s.trim())
      .filter(Boolean)
      .map((r) => r.replace(/^[^/]+\//, ''))
  );

  const candidates = [preferred, 'development', 'develop', 'main', 'master'].filter(Boolean);
  for (const c of candidates) {
    if (refs.has(c)) return c;
  }

  const head = await runGit(repoPath, ['rev-parse', '--abbrev-ref', 'HEAD']);
  if (head && head !== 'HEAD') return head;

  return preferred || 'development';
}

async function detectRemote(repoPath: string): Promise<string> {
  const remotesRaw = await runGit(repoPath, ['remote']);
  const remotes = remotesRaw.split('\n').map((s) => s.trim()).filter(Boolean);
  if (remotes.includes('origin')) return 'origin';
  return remotes[0] || 'origin';
}

export class RepoDiscoveryService {
  public async scan(params: {
    repoRoots: string[];
    maxDepth: number;
    defaultBaseBranch: string;
    workspacesRoot: string;
  }): Promise<{ repos: DiscoveredRepo[]; summaries: RootSpaceSummary[]; scannedAt: string }> {
    const home = os.homedir();
    const resolvedWorkspacesRoot = path.resolve(expandTilde(params.workspacesRoot, home));
    const maxDepth = Math.max(1, Math.min(8, Math.floor(params.maxDepth || 3)));
    const seenRealPaths = new Set<string>();
    const discoveredPaths: Array<{ repoPath: string; rootSpace: string; isWorktree: boolean }> = [];
    const summaries: RootSpaceSummary[] = [];

    for (const rawRoot of params.repoRoots) {
      const trimmed = rawRoot.trim();
      if (!trimmed) continue;
      const expanded = path.resolve(expandTilde(trimmed, home));
      const exists = fs.existsSync(expanded) && this.isDir(expanded);
      let countForRoot = 0;

      if (exists) {
        const found = await this.walkForRepos(expanded, 0, maxDepth, resolvedWorkspacesRoot);
        for (const item of found) {
          let realPath = item.repoPath;
          try {
            realPath = fs.realpathSync(item.repoPath);
          } catch {
            // keep original path
          }
          if (seenRealPaths.has(realPath)) continue;
          seenRealPaths.add(realPath);
          discoveredPaths.push({
            repoPath: realPath,
            rootSpace: expanded,
            isWorktree: item.isWorktree,
          });
          countForRoot++;
        }
      }

      summaries.push({
        path: trimmed,
        exists,
        repoCount: countForRoot,
      });
    }

    const scannedAt = new Date().toISOString();
    const repos: DiscoveredRepo[] = [];

    // Resolve git metadata with gentle concurrency
    const concurrency = 8;
    for (let i = 0; i < discoveredPaths.length; i += concurrency) {
      const batch = discoveredPaths.slice(i, i + concurrency);
      const resolved = await Promise.all(
        batch.map(async (entry) => {
          const [baseBranch, remoteName] = await Promise.all([
            detectBaseBranch(entry.repoPath, params.defaultBaseBranch),
            detectRemote(entry.repoPath),
          ]);
          const parent = path.dirname(entry.repoPath);
          const relGroupRaw = path.relative(entry.rootSpace, parent);
          const relativeGroup = relGroupRaw === '' || relGroupRaw === '.' ? '' : relGroupRaw;
          return {
            id: stableRepoId(entry.repoPath),
            name: path.basename(entry.repoPath),
            localPath: entry.repoPath,
            rootSpace: entry.rootSpace,
            relativeGroup,
            baseBranch,
            remoteName,
            isWorktree: entry.isWorktree,
            lastScannedAt: scannedAt,
          } satisfies DiscoveredRepo;
        })
      );
      repos.push(...resolved);
    }

    repos.sort((a, b) => a.name.localeCompare(b.name) || a.localPath.localeCompare(b.localPath));

    return { repos, summaries, scannedAt };
  }

  public summarizeRoots(repoRoots: string[], repos: DiscoveredRepo[]): RootSpaceSummary[] {
    const home = os.homedir();
    return repoRoots
      .map((r) => r.trim())
      .filter(Boolean)
      .map((raw) => {
        const resolved = path.resolve(expandTilde(raw, home));
        const exists = fs.existsSync(resolved) && this.isDir(resolved);
        const repoCount = repos.filter((repo) => repo.rootSpace === resolved || isInsideDir(repo.localPath, resolved)).length;
        return { path: raw, exists, repoCount };
      });
  }

  private isDir(p: string): boolean {
    try {
      return fs.statSync(p).isDirectory();
    } catch {
      return false;
    }
  }

  private async walkForRepos(
    currentDir: string,
    depth: number,
    maxDepth: number,
    workspacesRoot: string
  ): Promise<Array<{ repoPath: string; isWorktree: boolean }>> {
    if (isInsideDir(currentDir, workspacesRoot)) {
      return [];
    }

    const gitEntry = path.join(currentDir, '.git');
    if (fs.existsSync(gitEntry)) {
      let isWorktree = false;
      try {
        isWorktree = fs.statSync(gitEntry).isFile();
      } catch {
        isWorktree = false;
      }
      // Exclude nested git worktrees inside repos discovery by default only if they live under workspacesRoot (already handled above)
      return [{ repoPath: currentDir, isWorktree }];
    }

    if (depth >= maxDepth) {
      return [];
    }

    let entries: fs.Dirent[];
    try {
      entries = await fs.promises.readdir(currentDir, { withFileTypes: true });
    } catch {
      return [];
    }

    const results: Array<{ repoPath: string; isWorktree: boolean }> = [];
    for (const entry of entries) {
      if (!entry.isDirectory()) continue;
      if (entry.name.startsWith('.') && entry.name !== '.config') continue;
      if (SKIP_DIRS.has(entry.name)) continue;

      const child = path.join(currentDir, entry.name);
      const found = await this.walkForRepos(child, depth + 1, maxDepth, workspacesRoot);
      results.push(...found);
    }
    return results;
  }
}
