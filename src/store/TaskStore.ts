import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';
import type { DiscoveredRepo, Project, RepoBranchOverride, Task } from '../types';
import { expandTilde } from '../utils/taskUtils';

interface RepoIndexFile {
  repos: DiscoveredRepo[];
  branchOverrides: RepoBranchOverride;
  lastScanAt?: string;
}

export class TaskStore {
  private tasks: Task[] = [];
  private projects: Project[] = [];
  private repos: DiscoveredRepo[] = [];
  private branchOverrides: RepoBranchOverride = {};
  private lastScanAt?: string;
  private dataDir: string;
  private listeners = new Set<() => void>();

  constructor(dataDir: string) {
    this.dataDir = expandTilde(dataDir, os.homedir());
    this.ensureLoaded();
  }

  public getDataDir(): string {
    return this.dataDir;
  }

  public setDataDir(newDir: string): void {
    const resolved = expandTilde(newDir, os.homedir());
    if (resolved !== this.dataDir) {
      this.dataDir = resolved;
      this.ensureLoaded();
      this.emit();
    }
  }

  public onChange(listener: () => void): () => void {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  }

  private emit(): void {
    for (const listener of this.listeners) {
      try {
        listener();
      } catch {
        // ignore listener errors
      }
    }
  }

  private filePath(name: string): string {
    return path.join(this.dataDir, name);
  }

  private ensureDir(): void {
    fs.mkdirSync(this.dataDir, { recursive: true });
  }

  private readJson<T>(name: string, fallback: T): T {
    const target = this.filePath(name);
    if (!fs.existsSync(target)) return fallback;
    try {
      const content = fs.readFileSync(target, 'utf8');
      return JSON.parse(content) as T;
    } catch {
      return fallback;
    }
  }

  private writeJsonAtomic(name: string, data: unknown): void {
    this.ensureDir();
    const target = this.filePath(name);
    const tmp = `${target}.${process.pid}.${Date.now()}.tmp`;
    fs.writeFileSync(tmp, JSON.stringify(data, null, 2), 'utf8');
    fs.renameSync(tmp, target);
  }

  private ensureLoaded(): void {
    this.ensureDir();
    this.tasks = this.readJson<Task[]>('tasks.json', []);
    this.projects = this.readJson<Project[]>('projects.json', []);
    const repoIndex = this.readJson<RepoIndexFile>('repo-index.json', {
      repos: [],
      branchOverrides: {},
    });
    this.repos = Array.isArray(repoIndex.repos) ? repoIndex.repos : [];
    this.branchOverrides = repoIndex.branchOverrides && typeof repoIndex.branchOverrides === 'object'
      ? repoIndex.branchOverrides
      : {};
    this.lastScanAt = repoIndex.lastScanAt;
  }

  public getTasks(): Task[] {
    return [...this.tasks];
  }

  public getTaskById(id: string): Task | undefined {
    return this.tasks.find((t) => t.id === id);
  }

  public getTaskByCode(code: string): Task | undefined {
    const upper = code.toUpperCase();
    return this.tasks.find((t) => t.code.toUpperCase() === upper);
  }

  public addTask(task: Task): void {
    this.tasks.unshift(task);
    this.writeJsonAtomic('tasks.json', this.tasks);
    this.emit();
  }

  public updateTask(id: string, updater: (prev: Task) => Task): Task | undefined {
    const idx = this.tasks.findIndex((t) => t.id === id);
    if (idx === -1) return undefined;
    const next = updater(this.tasks[idx]);
    this.tasks[idx] = next;
    this.writeJsonAtomic('tasks.json', this.tasks);
    this.emit();
    return next;
  }

  public deleteTask(id: string): Task | undefined {
    const idx = this.tasks.findIndex((t) => t.id === id);
    if (idx === -1) return undefined;
    const [removed] = this.tasks.splice(idx, 1);
    this.writeJsonAtomic('tasks.json', this.tasks);
    this.emit();
    return removed;
  }

  public getProjects(): Project[] {
    return [...this.projects];
  }

  public saveProject(project: Project): void {
    const idx = this.projects.findIndex((p) => p.id === project.id);
    if (idx === -1) {
      this.projects.push(project);
    } else {
      this.projects[idx] = project;
    }
    this.writeJsonAtomic('projects.json', this.projects);
    this.emit();
  }

  public deleteProject(id: string): void {
    this.projects = this.projects.filter((p) => p.id !== id);
    this.writeJsonAtomic('projects.json', this.projects);
    this.emit();
  }

  public getRepos(): DiscoveredRepo[] {
    return [...this.repos];
  }

  public getBranchOverrides(): RepoBranchOverride {
    return { ...this.branchOverrides };
  }

  public getLastScanAt(): string | undefined {
    return this.lastScanAt;
  }

  public setDiscoveredRepos(repos: DiscoveredRepo[], scannedAt: string): void {
    this.repos = repos;
    this.lastScanAt = scannedAt;
    this.writeJsonAtomic('repo-index.json', {
      repos: this.repos,
      branchOverrides: this.branchOverrides,
      lastScanAt: this.lastScanAt,
    });
    this.emit();
  }

  public setBranchOverride(repoId: string, branch: string): void {
    const trimmed = branch.trim();
    if (!trimmed) {
      delete this.branchOverrides[repoId];
    } else {
      this.branchOverrides[repoId] = trimmed;
    }
    this.writeJsonAtomic('repo-index.json', {
      repos: this.repos,
      branchOverrides: this.branchOverrides,
      lastScanAt: this.lastScanAt,
    });
    this.emit();
  }
}
