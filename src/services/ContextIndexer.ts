import * as fs from 'fs';
import * as path from 'path';
import type { DiscoveredRepo, MentionItem, Project, RepoBranchOverride } from '../types';
import { fuzzyScore } from '../utils/taskUtils';

const IGNORE_NAMES = new Set([
  '.git',
  'node_modules',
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
  '.DS_Store',
  'coverage',
  '.turbo',
]);

interface CachedEntry {
  relativePath: string;
  absolutePath: string;
  kind: 'folder' | 'file';
}

export class ContextIndexer {
  private repoEntriesCache = new Map<string, { entries: CachedEntry[]; cachedAt: number }>();
  private readonly cacheTtlMs = 60_000;
  private readonly maxEntriesPerRepo = 2500;

  public invalidate(repoPath?: string): void {
    if (repoPath) {
      this.repoEntriesCache.delete(repoPath);
    } else {
      this.repoEntriesCache.clear();
    }
  }

  public async search(params: {
    query: string;
    repos: DiscoveredRepo[];
    projects: Project[];
    branchOverrides: RepoBranchOverride;
    limit?: number;
  }): Promise<MentionItem[]> {
    const limit = params.limit ?? 30;
    const raw = params.query.replace(/^@+/, '').trim();

    // If query contains "/", drill into files/folders inside the matching discovered repo(s)
    const slashIdx = raw.indexOf('/');
    if (slashIdx > 0) {
      const repoToken = raw.slice(0, slashIdx).toLowerCase();
      const subQuery = raw.slice(slashIdx + 1);

      const exactRepos = params.repos.filter((r) => r.name.toLowerCase() === repoToken);
      const targetRepos = exactRepos.length > 0
        ? exactRepos
        : params.repos.filter((r) => r.name.toLowerCase().includes(repoToken)).slice(0, 3);

      const items: Array<{ score: number; item: MentionItem }> = [];
      for (const repo of targetRepos) {
        const entries = await this.getRepoEntries(repo.localPath);
        for (const entry of entries) {
          const score = subQuery ? fuzzyScore(subQuery, entry.relativePath) : (entry.kind === 'folder' ? 10 : 5);
          if (score <= 0) continue;
          items.push({
            score: score + (entry.kind === 'folder' ? 2 : 0),
            item: {
              id: `${entry.kind}:${repo.id}:${entry.relativePath}`,
              kind: entry.kind,
              token: `@${repo.name}/${entry.relativePath}`,
              label: `${repo.name}/${entry.relativePath}`,
              subtitle: entry.kind === 'folder' ? `Folder in ${repo.name}` : `File in ${repo.name}`,
              repoId: repo.id,
              repoName: repo.name,
              absolutePath: entry.absolutePath,
              relativePath: entry.relativePath,
              baseBranch: params.branchOverrides[repo.id] || repo.baseBranch,
              remoteName: repo.remoteName,
            },
          });
        }
      }

      items.sort((a, b) => b.score - a.score || a.item.label.localeCompare(b.item.label));
      return items.slice(0, limit).map((x) => x.item);
    }

    // Otherwise search projects and discovered repos by name / group
    const candidates: Array<{ score: number; item: MentionItem }> = [];

    for (const project of params.projects) {
      const score = raw ? fuzzyScore(raw, project.name) : 50;
      if (score <= 0) continue;
      candidates.push({
        score: score + 20,
        item: {
          id: `project:${project.id}`,
          kind: 'project',
          token: `@${project.name.replace(/\s+/g, '-')}`,
          label: project.name,
          subtitle: `Project · ${project.repoIds.length} repo${project.repoIds.length === 1 ? '' : 's'}`,
          absolutePath: '',
          projectRepoIds: project.repoIds,
        },
      });
    }

    for (const repo of params.repos) {
      const nameScore = raw ? fuzzyScore(raw, repo.name) : 40;
      const groupScore = raw && repo.relativeGroup ? fuzzyScore(raw, `${repo.relativeGroup}/${repo.name}`) * 0.7 : 0;
      const score = Math.max(nameScore, groupScore);
      if (score <= 0) continue;
      const effectiveBranch = params.branchOverrides[repo.id] || repo.baseBranch;
      const spaceLabel = repo.relativeGroup ? `${path.basename(repo.rootSpace)}/${repo.relativeGroup}` : path.basename(repo.rootSpace);
      candidates.push({
        score,
        item: {
          id: `repo:${repo.id}`,
          kind: 'repo',
          token: `@${repo.name}`,
          label: repo.name,
          subtitle: `${spaceLabel} · ${effectiveBranch}`,
          repoId: repo.id,
          repoName: repo.name,
          absolutePath: repo.localPath,
          baseBranch: effectiveBranch,
          remoteName: repo.remoteName,
        },
      });
    }

    candidates.sort((a, b) => b.score - a.score || a.item.label.localeCompare(b.item.label));
    return candidates.slice(0, limit).map((c) => c.item);
  }

  private async getRepoEntries(repoPath: string): Promise<CachedEntry[]> {
    const now = Date.now();
    const cached = this.repoEntriesCache.get(repoPath);
    if (cached && now - cached.cachedAt < this.cacheTtlMs) {
      return cached.entries;
    }

    const entries: CachedEntry[] = [];
    const queue: Array<{ dir: string; depth: number }> = [{ dir: repoPath, depth: 0 }];

    while (queue.length > 0 && entries.length < this.maxEntriesPerRepo) {
      const current = queue.shift()!;
      let dirents: fs.Dirent[];
      try {
        dirents = await fs.promises.readdir(current.dir, { withFileTypes: true });
      } catch {
        continue;
      }

      for (const d of dirents) {
        if (entries.length >= this.maxEntriesPerRepo) break;
        if (IGNORE_NAMES.has(d.name)) continue;
        const abs = path.join(current.dir, d.name);
        const rel = path.relative(repoPath, abs).split(path.sep).join('/');
        if (d.isDirectory()) {
          entries.push({ relativePath: rel, absolutePath: abs, kind: 'folder' });
          if (current.depth < 6) {
            queue.push({ dir: abs, depth: current.depth + 1 });
          }
        } else if (d.isFile()) {
          entries.push({ relativePath: rel, absolutePath: abs, kind: 'file' });
        }
      }
    }

    this.repoEntriesCache.set(repoPath, { entries, cachedAt: now });
    return entries;
  }
}
